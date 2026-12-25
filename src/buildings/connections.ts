/**
 * Explicit cargo-topology validation and connection/disconnection rules for belts, ports,
 * facility slots, sorters, and splitter priority routing.
 *
 * Game-rule fidelity:
 * - Native squared-metre placement limits are enforced at edit time: belt-to-belt (`<= 5.3`),
 *   belt-to-port / port-to-belt (`<= 16`, or `<= 28` for OilExtractor due to its wider base),
 *   sorter-to-belt (`<= 5`), and strict slot coincidence (`<= 1e-4 m²` in 3D world metres,
 *   i.e. `0.01 m` radius) for sorters attached to facility slots.
 * - Edit-time vs diagnostics boundary: this module enforces hard topological and placement-reach
 *   invariants immediately during edits, while soft blueprint-paste rules (collisions, belt overlap,
 *   sorter skew, spacing, height/latitude bounds) are evaluated later by `diagnostics/index.ts`.
 * - Capacity invariants: a conveyor belt supports at most 1 outgoing link, 3 merging incoming
 *   belts (`BELT_INPUT_CAPACITY`), and 8 sorter endpoints (`BELT_SORTER_CAPACITY`). Each belt node
 *   takes a single port-link role (either port-fed or port-draining) and cannot mix port links
 *   with conflicting belt links on the same end.
 * - Sorter endpoint sub-indices: `0` is output, `1` is input (`connectBeltToSorter` uses `1`,
 *   `connectSorterToBelt` uses `0`, matching `SORTER_ENDPOINT`).
 * - Native DSP allows any building port to attach a belt in either direction (input or output),
 *   so `connectBeltToPort`, `connectPortToBelt`, and `reverseBeltChain` intentionally do not
 *   enforce fixed-direction ports.
 * - Multi-level Lab rule: only the bottom layer of a Lab stack (`stackBottomSlot < 0`) may
 *   connect sorters to its slots; upper layers inherit items vertically from below.
 * - Idempotency & transactionality: connecting an already-identical edge is a no-op, whereas
 *   conflicting endpoints throw `INVALID_STATE` or `OUT_OF_RANGE` before mutating `EditSession`.
 */
import { resolveMainInputSlot } from "../analysis/belt-inputs.js";
import { BUILDING_SPECS, type BuildingItemId } from "../catalog.js";
import type { EditSession } from "../engine/edit-patch.js";
import { FactoryError, FactoryErrorCode } from "../engine/error.js";
import {
  BELT_FIRST_SORTER_ENDPOINT,
  BELT_INPUT_CAPACITY,
  BELT_SORTER_CAPACITY,
  EDGE_KIND,
  type FactoryStore,
  getPortPoolForKind,
  getSlotPoolForKind,
  isValidItemId,
  KIND_CODE,
  PORT_DIR,
  requireSlot,
  SLOT_DIR,
  SORTER_TARGET_KIND,
  slotOf,
} from "../engine/factory-store.js";
import {
  computePlanetaryBearingYaw,
  computeSphericalSlotGrid,
  computeSphericalSlotWorld,
} from "../math/planet.js";
import {
  exchangeRotation,
  type Quaternion,
  quatMultiply,
  toWorld,
  type Vector3,
  vec3DistanceSq,
} from "../math/vec3.js";

const BELT_CONNECTION_MAX_DIST_SQ = Math.fround(5.3);
const PORT_CONNECTION_MAX_DIST_SQ = Math.fround(16);
const OIL_EXTRACTOR_PORT_CONNECTION_MAX_DIST_SQ = Math.fround(28);
const SORTER_BELT_MAX_DIST_SQ = Math.fround(5);
const SORTER_SLOT_COINCIDENCE_MAX_WORLD_DIST_SQ = Math.fround(1e-4);

function getPortConnectionMaxDistSq(kindCode: number): number {
  return kindCode === KIND_CODE.OilExtractor
    ? OIL_EXTRACTOR_PORT_CONNECTION_MAX_DIST_SQ
    : PORT_CONNECTION_MAX_DIST_SQ;
}

function readSlotPos(store: FactoryStore, slot: number): Vector3 {
  return {
    x: store.posX[slot] ?? 0,
    y: store.posY[slot] ?? 0,
    z: store.posZ[slot] ?? 0,
  };
}

function readSorterEndPos(store: FactoryStore, slot: number, end: "in" | "out"): Vector3 {
  if (end === "in") {
    return {
      x: store.posX[slot] ?? 0,
      y: store.posY[slot] ?? 0,
      z: store.posZ[slot] ?? 0,
    };
  }
  return {
    x: store.endPosX[slot] ?? 0,
    y: store.endPosY[slot] ?? 0,
    z: store.endPosZ[slot] ?? 0,
  };
}

/** Computes unified planetary grid coordinates of a building's slot at `slotIndex`. */
export function computeSlotWorldGridPosition(
  store: FactoryStore,
  buildingSlot: number,
  slotIndex: number,
): Vector3 {
  const itemId = (store.itemId[buildingSlot] ?? 0) as BuildingItemId;
  const spec = BUILDING_SPECS[itemId];
  const slotPose = spec?.slotPoses[slotIndex];
  if (slotPose === undefined) {
    throw new FactoryError(FactoryErrorCode.OUT_OF_RANGE, `Slot index ${slotIndex} out of range.`);
  }
  const buildingPos = readSlotPos(store, buildingSlot);
  return computeSphericalSlotGrid(buildingPos, store.yaw[buildingSlot] ?? 0, slotPose.position);
}

function hasAvailableBeltSorterEndpoint(store: FactoryStore, beltSlot: number): boolean {
  const bIdx = store.sparseIndex[beltSlot] ?? -1;
  if (bIdx < 0) {
    return true;
  }
  const occupied = store.beltPool.occupiedEndpoints[bIdx] ?? 0;
  const mask = ((1 << BELT_SORTER_CAPACITY) - 1) << BELT_FIRST_SORTER_ENDPOINT;
  return (occupied & mask) !== mask;
}

function getPortCountForSlot(store: FactoryStore, slot: number): number {
  const itemId = (store.itemId[slot] ?? 0) as BuildingItemId;
  return BUILDING_SPECS[itemId]?.portPoses.length ?? 0;
}

function readPortState(
  store: FactoryStore,
  buildingSlot: number,
  portIndex: number,
): { readonly beltSlot: number; readonly dir: number; readonly edgeId: number } {
  const kindCode = store.kind[buildingSlot] ?? 0;
  const sIdx = store.sparseIndex[buildingSlot] ?? -1;
  if (sIdx < 0) {
    return { beltSlot: -1, dir: PORT_DIR.None, edgeId: -1 };
  }
  const pool = getPortPoolForKind(store, kindCode);
  const maxPorts = getPortCountForSlot(store, buildingSlot);
  if (pool === null || !Number.isInteger(portIndex) || portIndex < 0 || portIndex >= maxPorts) {
    throw new FactoryError(FactoryErrorCode.OUT_OF_RANGE, `Port index ${portIndex} out of range.`);
  }
  const off = sIdx * pool.stride + portIndex;
  return {
    beltSlot: pool.portBeltSlots[off] ?? -1,
    dir: pool.portDirs[off] ?? PORT_DIR.None,
    edgeId: pool.portEdges[off] ?? -1,
  };
}

function readSlotState(
  store: FactoryStore,
  buildingSlot: number,
  slotIndex: number,
): { readonly sorterSlot: number; readonly dir: number; readonly edgeId: number } {
  const kindCode = store.kind[buildingSlot] ?? 0;
  const sIdx = store.sparseIndex[buildingSlot] ?? -1;
  if (sIdx < 0) {
    return { sorterSlot: -1, dir: SLOT_DIR.None, edgeId: -1 };
  }
  const pool = getSlotPoolForKind(store, kindCode);
  const maxSlots =
    BUILDING_SPECS[(store.itemId[buildingSlot] ?? 0) as BuildingItemId].slotPoses.length;
  if (pool === null || !Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= maxSlots) {
    throw new FactoryError(FactoryErrorCode.OUT_OF_RANGE, `Slot index ${slotIndex} out of range.`);
  }
  const off = sIdx * 12 + slotIndex;
  return {
    sorterSlot: pool.slotSorterSlots[off] ?? -1,
    dir: pool.slotDirs[off] ?? SLOT_DIR.None,
    edgeId: pool.slotEdges[off] ?? -1,
  };
}

function validateBeltOffset(offset: number): number {
  if (typeof offset !== "number") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Belt offset must be a number.");
  }
  if (!Number.isInteger(offset) || offset < -128 || offset > 127) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      `Belt offset ${offset} must be an integer in [-128..127].`,
    );
  }
  return offset;
}

/** Connects `fromBeltId` output into `toBeltId` upstream input list (`<= 3`, distSq <= 5.3). */
export function connectBeltToBelt(
  session: EditSession,
  fromBeltId: number,
  toBeltId: number,
): void {
  session.assertOpen();
  const store = session.store;
  const fromSlot = requireSlot(store, fromBeltId);
  const toSlot = requireSlot(store, toBeltId);
  if (fromSlot === toSlot) {
    throw new FactoryError(FactoryErrorCode.INVALID_STATE, "A building cannot connect to itself.");
  }
  if (store.beltOutSlot[fromSlot] === toSlot) {
    return;
  }

  const fromB = store.sparseIndex[fromSlot] ?? -1;
  const toB = store.sparseIndex[toSlot] ?? -1;
  if (
    (store.beltOutSlot[fromSlot] ?? -1) >= 0 ||
    (fromB >= 0 && (store.beltPool.outPortBuildingSlot[fromB] ?? -1) >= 0)
  ) {
    throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Belt output is already connected.");
  }
  if (
    toB >= 0 &&
    ((store.beltPool.inPortBuildingSlot[toB] ?? -1) >= 0 ||
      (store.beltPool.inBeltCount[toB] ?? 0) >= BELT_INPUT_CAPACITY)
  ) {
    throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Target belt has no available input.");
  }

  const distSq = vec3DistanceSq(
    toWorld(readSlotPos(store, fromSlot)),
    toWorld(readSlotPos(store, toSlot)),
  );
  if (distSq > BELT_CONNECTION_MAX_DIST_SQ) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      "Belt connection exceeds maximum native placement distance.",
    );
  }

  session.connect(EDGE_KIND.BeltToBelt, fromBeltId, 0, toBeltId, 0);
}

/** Connects `beltId` output into `portBuildingId` port `portIndex` (distSq <= 16.0, or <= 28.0 for OilExtractor). */
export function connectBeltToPort(
  session: EditSession,
  beltId: number,
  portBuildingId: number,
  portIndex: number,
): void {
  session.assertOpen();
  const store = session.store;
  const beltSlot = requireSlot(store, beltId);
  const portSlot = requireSlot(store, portBuildingId);
  if (beltSlot === portSlot) {
    throw new FactoryError(FactoryErrorCode.INVALID_STATE, "A building cannot connect to itself.");
  }

  const stride = getPortCountForSlot(store, portSlot);
  if (stride === 0 || !Number.isInteger(portIndex) || portIndex < 0 || portIndex >= stride) {
    throw new FactoryError(FactoryErrorCode.OUT_OF_RANGE, `Port index ${portIndex} out of range.`);
  }

  const beltB = store.sparseIndex[beltSlot] ?? -1;
  if (
    beltB >= 0 &&
    store.beltPool.outPortBuildingSlot[beltB] === portSlot &&
    store.beltPool.outPortIndex[beltB] === portIndex
  ) {
    return;
  }

  if (
    (store.beltOutSlot[beltSlot] ?? -1) >= 0 ||
    (beltB >= 0 &&
      ((store.beltPool.outPortBuildingSlot[beltB] ?? -1) >= 0 ||
        (store.beltPool.inPortBuildingSlot[beltB] ?? -1) >= 0))
  ) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "Belt already has a conflicting output or port connection.",
    );
  }

  const portState = readPortState(store, portSlot, portIndex);
  if (portState.dir !== PORT_DIR.None) {
    throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Port is already connected.");
  }

  const distSq = vec3DistanceSq(
    toWorld(readSlotPos(store, beltSlot)),
    toWorld(readSlotPos(store, portSlot)),
  );
  if (distSq > getPortConnectionMaxDistSq(store.kind[portSlot] ?? 0)) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      "Belt-to-port connection exceeds maximum native placement distance.",
    );
  }

  session.connect(EDGE_KIND.BeltToPort, beltId, 0, portBuildingId, portIndex);
}

/** Connects `portBuildingId` port `portIndex` into `beltId` input (distSq <= 16.0, or <= 28.0 for OilExtractor). */
export function connectPortToBelt(
  session: EditSession,
  portBuildingId: number,
  portIndex: number,
  beltId: number,
): void {
  session.assertOpen();
  const store = session.store;
  const portSlot = requireSlot(store, portBuildingId);
  const beltSlot = requireSlot(store, beltId);
  if (portSlot === beltSlot) {
    throw new FactoryError(FactoryErrorCode.INVALID_STATE, "A building cannot connect to itself.");
  }

  const stride = getPortCountForSlot(store, portSlot);
  if (stride === 0 || !Number.isInteger(portIndex) || portIndex < 0 || portIndex >= stride) {
    throw new FactoryError(FactoryErrorCode.OUT_OF_RANGE, `Port index ${portIndex} out of range.`);
  }

  const beltB = store.sparseIndex[beltSlot] ?? -1;
  if (
    beltB >= 0 &&
    store.beltPool.inPortBuildingSlot[beltB] === portSlot &&
    store.beltPool.inPortIndex[beltB] === portIndex
  ) {
    return;
  }

  const portState = readPortState(store, portSlot, portIndex);
  if (portState.dir !== PORT_DIR.None) {
    throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Port is already connected.");
  }

  if (
    beltB >= 0 &&
    ((store.beltPool.inPortBuildingSlot[beltB] ?? -1) >= 0 ||
      (store.beltPool.outPortBuildingSlot[beltB] ?? -1) >= 0 ||
      (store.beltPool.inBeltCount[beltB] ?? 0) > 0)
  ) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "Belt already has a conflicting input or port connection.",
    );
  }

  const distSq = vec3DistanceSq(
    toWorld(readSlotPos(store, beltSlot)),
    toWorld(readSlotPos(store, portSlot)),
  );
  if (distSq > getPortConnectionMaxDistSq(store.kind[portSlot] ?? 0)) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      "Port-to-belt connection exceeds maximum native placement distance.",
    );
  }

  session.connect(EDGE_KIND.PortToBelt, portBuildingId, portIndex, beltId, 0);
}

/** Connects `beltId` to `sorterId`'s input endpoint at signed tick `offset` (distSq <= 5.0). */
export function connectBeltToSorter(
  session: EditSession,
  beltId: number,
  sorterId: number,
  offset = 0,
): void {
  session.assertOpen();
  const validOffset = validateBeltOffset(offset);
  const store = session.store;
  const beltSlot = requireSlot(store, beltId);
  const sorterSlot = requireSlot(store, sorterId);
  if (beltSlot === sorterSlot) {
    throw new FactoryError(FactoryErrorCode.INVALID_STATE, "A building cannot connect to itself.");
  }

  const sIdx = store.sparseIndex[sorterSlot] ?? -1;
  if (sIdx < 0) {
    throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Sorter state missing.");
  }
  const sp = store.sorterPool;
  if (sp.inTargetKind[sIdx] === SORTER_TARGET_KIND.Belt && sp.inTargetSlot[sIdx] === beltSlot) {
    if (sp.inOffset[sIdx] === validOffset) {
      return;
    }
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "Disconnect the sorter end before changing its belt offset.",
    );
  }
  if (sp.inTargetKind[sIdx] !== SORTER_TARGET_KIND.None) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "Sorter input endpoint is already connected.",
    );
  }
  if (sp.outTargetKind[sIdx] !== SORTER_TARGET_KIND.None && sp.outTargetSlot[sIdx] === beltSlot) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "A sorter's two ends must connect to different buildings.",
    );
  }
  if (!hasAvailableBeltSorterEndpoint(store, beltSlot)) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "Belt already has the maximum of 8 sorter endpoints.",
    );
  }

  const distSq = vec3DistanceSq(
    toWorld(readSorterEndPos(store, sorterSlot, "in")),
    toWorld(readSlotPos(store, beltSlot)),
  );
  if (distSq > SORTER_BELT_MAX_DIST_SQ) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      "Sorter input endpoint exceeds maximum belt attachment distance.",
    );
  }

  session.connect(EDGE_KIND.BeltToSorter, beltId, 0, sorterId, 1, validOffset);
}

/** Connects `sorterId`'s output endpoint (sub-index `0`) to `beltId` at signed tick `offset` (distSq <= 5.0). */
export function connectSorterToBelt(
  session: EditSession,
  sorterId: number,
  beltId: number,
  offset = 0,
): void {
  session.assertOpen();
  const validOffset = validateBeltOffset(offset);
  const store = session.store;
  const sorterSlot = requireSlot(store, sorterId);
  const beltSlot = requireSlot(store, beltId);
  if (sorterSlot === beltSlot) {
    throw new FactoryError(FactoryErrorCode.INVALID_STATE, "A building cannot connect to itself.");
  }

  const sIdx = store.sparseIndex[sorterSlot] ?? -1;
  if (sIdx < 0) {
    throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Sorter state missing.");
  }
  const sp = store.sorterPool;
  if (sp.outTargetKind[sIdx] === SORTER_TARGET_KIND.Belt && sp.outTargetSlot[sIdx] === beltSlot) {
    if (sp.outOffset[sIdx] === validOffset) {
      return;
    }
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "Disconnect the sorter end before changing its belt offset.",
    );
  }
  if (sp.outTargetKind[sIdx] !== SORTER_TARGET_KIND.None) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "Sorter output endpoint is already connected.",
    );
  }
  if (sp.inTargetKind[sIdx] !== SORTER_TARGET_KIND.None && sp.inTargetSlot[sIdx] === beltSlot) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "A sorter's two ends must connect to different buildings.",
    );
  }
  if (!hasAvailableBeltSorterEndpoint(store, beltSlot)) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "Belt already has the maximum of 8 sorter endpoints.",
    );
  }

  const distSq = vec3DistanceSq(
    toWorld(readSorterEndPos(store, sorterSlot, "out")),
    toWorld(readSlotPos(store, beltSlot)),
  );
  if (distSq > SORTER_BELT_MAX_DIST_SQ) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      "Sorter output endpoint exceeds maximum belt attachment distance.",
    );
  }

  session.connect(EDGE_KIND.SorterToBelt, sorterId, 0, beltId, 0, validOffset);
}

/** Connects `slotBuildingId` slot `slotIndex` to `sorterId` input endpoint (distSq <= 1e-4 m², 0.01 m radius). */
export function connectSlotToSorter(
  session: EditSession,
  slotBuildingId: number,
  slotIndex: number,
  sorterId: number,
): void {
  session.assertOpen();
  const store = session.store;
  const buildingSlot = requireSlot(store, slotBuildingId);
  const sorterSlot = requireSlot(store, sorterId);
  if (buildingSlot === sorterSlot) {
    throw new FactoryError(FactoryErrorCode.INVALID_STATE, "A building cannot connect to itself.");
  }

  if (
    (store.kind[buildingSlot] ?? 0) === KIND_CODE.Lab &&
    (store.stackBottomSlot[buildingSlot] ?? -1) >= 0
  ) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "Only the bottom lab layer can connect sorter slots.",
    );
  }

  const slotState = readSlotState(store, buildingSlot, slotIndex);
  const sIdx = store.sparseIndex[sorterSlot] ?? -1;
  if (sIdx < 0) {
    throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Sorter state missing.");
  }
  const sp = store.sorterPool;
  if (
    sp.inTargetKind[sIdx] === SORTER_TARGET_KIND.Slot &&
    sp.inTargetSlot[sIdx] === buildingSlot &&
    sp.inTargetSubIndex[sIdx] === slotIndex
  ) {
    return;
  }
  if (slotState.dir !== SLOT_DIR.None) {
    throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Facility slot is already connected.");
  }
  if (sp.inTargetKind[sIdx] !== SORTER_TARGET_KIND.None) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "Sorter input endpoint is already connected.",
    );
  }
  if (
    sp.outTargetKind[sIdx] !== SORTER_TARGET_KIND.None &&
    sp.outTargetSlot[sIdx] === buildingSlot
  ) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "A sorter's two ends must connect to different buildings.",
    );
  }

  const slotPose =
    BUILDING_SPECS[(store.itemId[buildingSlot] ?? 0) as BuildingItemId].slotPoses[slotIndex];
  if (slotPose === undefined) {
    throw new FactoryError(FactoryErrorCode.OUT_OF_RANGE, `Slot index ${slotIndex} out of range.`);
  }
  const slotWorld = computeSphericalSlotWorld(
    readSlotPos(store, buildingSlot),
    store.yaw[buildingSlot] ?? 0,
    slotPose.position,
  );
  const endWorld = toWorld(readSorterEndPos(store, sorterSlot, "in"));
  if (vec3DistanceSq(endWorld, slotWorld) > SORTER_SLOT_COINCIDENCE_MAX_WORLD_DIST_SQ) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      "Sorter input endpoint must coincide with the facility slot.",
    );
  }

  session.connect(EDGE_KIND.SlotToSorter, slotBuildingId, slotIndex, sorterId, 1);
}

/** Connects `sorterId` output endpoint to `slotBuildingId` slot `slotIndex` (distSq <= 1e-8). */
export function connectSorterToSlot(
  session: EditSession,
  sorterId: number,
  slotBuildingId: number,
  slotIndex: number,
): void {
  session.assertOpen();
  const store = session.store;
  const sorterSlot = requireSlot(store, sorterId);
  const buildingSlot = requireSlot(store, slotBuildingId);
  if (sorterSlot === buildingSlot) {
    throw new FactoryError(FactoryErrorCode.INVALID_STATE, "A building cannot connect to itself.");
  }

  if (
    (store.kind[buildingSlot] ?? 0) === KIND_CODE.Lab &&
    (store.stackBottomSlot[buildingSlot] ?? -1) >= 0
  ) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "Only the bottom lab layer can connect sorter slots.",
    );
  }

  const slotState = readSlotState(store, buildingSlot, slotIndex);
  const sIdx = store.sparseIndex[sorterSlot] ?? -1;
  if (sIdx < 0) {
    throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Sorter state missing.");
  }
  const sp = store.sorterPool;
  if (
    sp.outTargetKind[sIdx] === SORTER_TARGET_KIND.Slot &&
    sp.outTargetSlot[sIdx] === buildingSlot &&
    sp.outTargetSubIndex[sIdx] === slotIndex
  ) {
    return;
  }
  if (slotState.dir !== SLOT_DIR.None) {
    throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Facility slot is already connected.");
  }
  if (sp.outTargetKind[sIdx] !== SORTER_TARGET_KIND.None) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "Sorter output endpoint is already connected.",
    );
  }
  if (sp.inTargetKind[sIdx] !== SORTER_TARGET_KIND.None && sp.inTargetSlot[sIdx] === buildingSlot) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "A sorter's two ends must connect to different buildings.",
    );
  }

  const slotPose =
    BUILDING_SPECS[(store.itemId[buildingSlot] ?? 0) as BuildingItemId].slotPoses[slotIndex];
  if (slotPose === undefined) {
    throw new FactoryError(FactoryErrorCode.OUT_OF_RANGE, `Slot index ${slotIndex} out of range.`);
  }
  const slotWorld = computeSphericalSlotWorld(
    readSlotPos(store, buildingSlot),
    store.yaw[buildingSlot] ?? 0,
    slotPose.position,
  );
  const endWorld = toWorld(readSorterEndPos(store, sorterSlot, "out"));
  if (vec3DistanceSq(endWorld, slotWorld) > SORTER_SLOT_COINCIDENCE_MAX_WORLD_DIST_SQ) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      "Sorter output endpoint must coincide with the facility slot.",
    );
  }

  session.connect(EDGE_KIND.SorterToSlot, sorterId, 0, slotBuildingId, slotIndex);
}

/** Disconnects a single-connection Port endpoint (no-op if unconnected). */
export function disconnectPortEndpoint(
  session: EditSession,
  buildingId: number,
  portIndex: number,
): void {
  session.assertOpen();
  const buildingSlot = requireSlot(session.store, buildingId);
  const state = readPortState(session.store, buildingSlot, portIndex);
  if (state.edgeId >= 0) {
    session.disconnectByEdgeId(state.edgeId);
  }
}

/** Disconnects a single-connection Slot endpoint (no-op if unconnected). */
export function disconnectSlotEndpoint(
  session: EditSession,
  buildingId: number,
  slotIndex: number,
): void {
  session.assertOpen();
  const buildingSlot = requireSlot(session.store, buildingId);
  const state = readSlotState(session.store, buildingSlot, slotIndex);
  if (state.edgeId >= 0) {
    session.disconnectByEdgeId(state.edgeId);
  }
}

/** Disconnects a single SorterEndpoint (`"in"` or `"out"`, no-op if unconnected). */
export function disconnectSorterEndpoint(
  session: EditSession,
  sorterId: number,
  end: "in" | "out",
): void {
  session.assertOpen();
  const sorterSlot = requireSlot(session.store, sorterId);
  const sIdx = session.store.sparseIndex[sorterSlot] ?? -1;
  if (sIdx < 0) return;
  const edgeId =
    end === "in"
      ? (session.store.sorterPool.inEdgeId[sIdx] ?? -1)
      : (session.store.sorterPool.outEdgeId[sIdx] ?? -1);
  if (edgeId >= 0) {
    session.disconnectByEdgeId(edgeId);
  }
}

/** Disconnects `fromBeltId`'s tail output from `toBeltId` if connected. */
export function disconnectBeltToBelt(
  session: EditSession,
  fromBeltId: number,
  toBeltId: number,
): void {
  session.assertOpen();
  const fromSlot = requireSlot(session.store, fromBeltId);
  const toSlot = requireSlot(session.store, toBeltId);
  if (session.store.beltOutSlot[fromSlot] !== toSlot) return;
  const fromB = session.store.sparseIndex[fromSlot] ?? -1;
  const edgeId = fromB >= 0 ? (session.store.beltPool.outEdgeId[fromB] ?? -1) : -1;
  if (edgeId >= 0) {
    session.disconnectByEdgeId(edgeId);
  }
}

/** Disconnects `beltId`'s output from `portBuildingId` port `portIndex` if connected. */
export function disconnectBeltToPort(
  session: EditSession,
  beltId: number,
  portBuildingId: number,
  portIndex: number,
): void {
  session.assertOpen();
  const beltSlot = requireSlot(session.store, beltId);
  const portSlot = requireSlot(session.store, portBuildingId);
  const beltB = session.store.sparseIndex[beltSlot] ?? -1;
  if (beltB < 0) return;
  const bp = session.store.beltPool;
  if (bp.outPortBuildingSlot[beltB] !== portSlot || bp.outPortIndex[beltB] !== portIndex) {
    return;
  }
  const edgeId = bp.outPortEdgeId[beltB] ?? -1;
  if (edgeId >= 0) {
    session.disconnectByEdgeId(edgeId);
  }
}

/** Disconnects `portBuildingId` port `portIndex` from `beltId` if connected. */
export function disconnectPortToBelt(
  session: EditSession,
  portBuildingId: number,
  portIndex: number,
  beltId: number,
): void {
  session.assertOpen();
  const portSlot = requireSlot(session.store, portBuildingId);
  const beltSlot = requireSlot(session.store, beltId);
  const beltB = session.store.sparseIndex[beltSlot] ?? -1;
  if (beltB < 0) return;
  const bp = session.store.beltPool;
  if (bp.inPortBuildingSlot[beltB] !== portSlot || bp.inPortIndex[beltB] !== portIndex) {
    return;
  }
  const edgeId = bp.inPortEdgeId[beltB] ?? -1;
  if (edgeId >= 0) {
    session.disconnectByEdgeId(edgeId);
  }
}

/** Disconnects `beltId` from `sorterId`'s input endpoint if connected. */
export function disconnectBeltToSorter(
  session: EditSession,
  beltId: number,
  sorterId: number,
): void {
  session.assertOpen();
  const beltSlot = requireSlot(session.store, beltId);
  const sorterSlot = requireSlot(session.store, sorterId);
  const sIdx = session.store.sparseIndex[sorterSlot] ?? -1;
  if (sIdx < 0) return;
  const sp = session.store.sorterPool;
  if (sp.inTargetKind[sIdx] !== SORTER_TARGET_KIND.Belt || sp.inTargetSlot[sIdx] !== beltSlot) {
    return;
  }
  const edgeId = sp.inEdgeId[sIdx] ?? -1;
  if (edgeId >= 0) {
    session.disconnectByEdgeId(edgeId);
  }
}

/** Disconnects `sorterId`'s output endpoint from `beltId` if connected. */
export function disconnectSorterToBelt(
  session: EditSession,
  sorterId: number,
  beltId: number,
): void {
  session.assertOpen();
  const sorterSlot = requireSlot(session.store, sorterId);
  const beltSlot = requireSlot(session.store, beltId);
  const sIdx = session.store.sparseIndex[sorterSlot] ?? -1;
  if (sIdx < 0) return;
  const sp = session.store.sorterPool;
  if (sp.outTargetKind[sIdx] !== SORTER_TARGET_KIND.Belt || sp.outTargetSlot[sIdx] !== beltSlot) {
    return;
  }
  const edgeId = sp.outEdgeId[sIdx] ?? -1;
  if (edgeId >= 0) {
    session.disconnectByEdgeId(edgeId);
  }
}

/** Disconnects `slotBuildingId` slot `slotIndex` from `sorterId`'s input endpoint if connected. */
export function disconnectSlotToSorter(
  session: EditSession,
  slotBuildingId: number,
  slotIndex: number,
  sorterId: number,
): void {
  session.assertOpen();
  const buildingSlot = requireSlot(session.store, slotBuildingId);
  const sorterSlot = requireSlot(session.store, sorterId);
  const sIdx = session.store.sparseIndex[sorterSlot] ?? -1;
  if (sIdx < 0) return;
  const sp = session.store.sorterPool;
  if (
    sp.inTargetKind[sIdx] !== SORTER_TARGET_KIND.Slot ||
    sp.inTargetSlot[sIdx] !== buildingSlot ||
    sp.inTargetSubIndex[sIdx] !== slotIndex
  ) {
    return;
  }
  const edgeId = sp.inEdgeId[sIdx] ?? -1;
  if (edgeId >= 0) {
    session.disconnectByEdgeId(edgeId);
  }
}

/** Disconnects `sorterId`'s output endpoint from `slotBuildingId` slot `slotIndex` if connected. */
export function disconnectSorterToSlot(
  session: EditSession,
  sorterId: number,
  slotBuildingId: number,
  slotIndex: number,
): void {
  session.assertOpen();
  const sorterSlot = requireSlot(session.store, sorterId);
  const buildingSlot = requireSlot(session.store, slotBuildingId);
  const sIdx = session.store.sparseIndex[sorterSlot] ?? -1;
  if (sIdx < 0) return;
  const sp = session.store.sorterPool;
  if (
    sp.outTargetKind[sIdx] !== SORTER_TARGET_KIND.Slot ||
    sp.outTargetSlot[sIdx] !== buildingSlot ||
    sp.outTargetSubIndex[sIdx] !== slotIndex
  ) {
    return;
  }
  const edgeId = sp.outEdgeId[sIdx] ?? -1;
  if (edgeId >= 0) {
    session.disconnectByEdgeId(edgeId);
  }
}

/** Disconnects all explicit connections on `buildingId` if present (no-op if missing). */
export function disconnectAllConnections(session: EditSession, buildingId: number): void {
  session.assertOpen();
  if (slotOf(session.store, buildingId) < 0) {
    return;
  }
  session.disconnectAll(buildingId);
}

/** Sets or clears a `Splitter`'s `priorityInput` port. */
export function setSplitterPriorityInput(
  session: EditSession,
  splitterId: number,
  portRef: { readonly buildingId: number; readonly portIndex: number } | undefined,
): void {
  session.assertOpen();
  const store = session.store;
  const splitterSlot = requireSlot(store, splitterId);
  if ((store.kind[splitterSlot] ?? 0) !== KIND_CODE.Splitter) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Building is not a splitter.");
  }
  const sIdx = store.sparseIndex[splitterSlot] ?? -1;
  if (sIdx < 0) return;
  const sp = store.splitterPool;

  let nextInPort = -1;
  if (portRef !== undefined) {
    if (portRef.buildingId !== splitterId) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_STATE,
        "Priority input must be a connected input port of this splitter.",
      );
    }
    const pState = readPortState(store, splitterSlot, portRef.portIndex);
    if (pState.dir !== PORT_DIR.Input) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_STATE,
        "Priority input must be a connected input port of this splitter.",
      );
    }
    nextInPort = portRef.portIndex;
  }

  session.setSplitterPriority(splitterId, {
    priorityInputPort: nextInPort,
    priorityOutputPort: sp.priorityOutputPort[sIdx] ?? -1,
    priorityFilterId: store.filterId[splitterSlot] ?? 0,
    priorityPresets: sp.priorityPresets[sIdx] ?? 0,
    priorityFilterPresetId: sp.priorityFilterPresetId[sIdx] ?? 0,
  });
}

/** Sets or clears a `Splitter`'s `priorityOutput` port (clearing also clears `priorityFilterId`). */
export function setSplitterPriorityOutput(
  session: EditSession,
  splitterId: number,
  portRef: { readonly buildingId: number; readonly portIndex: number } | undefined,
): void {
  session.assertOpen();
  const store = session.store;
  const splitterSlot = requireSlot(store, splitterId);
  if ((store.kind[splitterSlot] ?? 0) !== KIND_CODE.Splitter) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Building is not a splitter.");
  }
  const sIdx = store.sparseIndex[splitterSlot] ?? -1;
  if (sIdx < 0) return;
  const sp = store.splitterPool;

  let nextOutPort = -1;
  if (portRef !== undefined) {
    if (portRef.buildingId !== splitterId) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_STATE,
        "Priority output must be a connected output port of this splitter.",
      );
    }
    const pState = readPortState(store, splitterSlot, portRef.portIndex);
    if (pState.dir !== PORT_DIR.Output) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_STATE,
        "Priority output must be a connected output port of this splitter.",
      );
    }
    nextOutPort = portRef.portIndex;
  }

  const nextFilterId = nextOutPort >= 0 ? (store.filterId[splitterSlot] ?? 0) : 0;
  session.setSplitterPriority(splitterId, {
    priorityInputPort: sp.priorityInputPort[sIdx] ?? -1,
    priorityOutputPort: nextOutPort,
    priorityFilterId: nextFilterId,
    priorityPresets: sp.priorityPresets[sIdx] ?? 0,
    priorityFilterPresetId: sp.priorityFilterPresetId[sIdx] ?? 0,
  });
}

/** Sets or clears a `Splitter`'s `priorityFilterId` (requires active `priorityOutput`). */
export function setSplitterPriorityFilterId(
  session: EditSession,
  splitterId: number,
  filterId: number | undefined,
): void {
  session.assertOpen();
  const store = session.store;
  const splitterSlot = requireSlot(store, splitterId);
  if ((store.kind[splitterSlot] ?? 0) !== KIND_CODE.Splitter) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Building is not a splitter.");
  }
  const sIdx = store.sparseIndex[splitterSlot] ?? -1;
  if (sIdx < 0) return;
  const sp = store.splitterPool;

  let nextFilterId = 0;
  if (filterId !== undefined) {
    if (typeof filterId !== "number" || !Number.isInteger(filterId) || !isValidItemId(filterId)) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_ARGUMENT,
        `Unknown item filterId: ${String(filterId)}.`,
      );
    }
    if ((sp.priorityOutputPort[sIdx] ?? -1) < 0) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_STATE,
        "A splitter filter requires a priority output.",
      );
    }
    nextFilterId = filterId;
  }

  session.setSplitterPriority(splitterId, {
    priorityInputPort: sp.priorityInputPort[sIdx] ?? -1,
    priorityOutputPort: sp.priorityOutputPort[sIdx] ?? -1,
    priorityFilterId: nextFilterId,
    priorityPresets: sp.priorityPresets[sIdx] ?? 0,
    priorityFilterPresetId: sp.priorityFilterPresetId[sIdx] ?? 0,
  });
}

function flipSorterEndpointRotation(q: Quaternion): Quaternion {
  const unity = exchangeRotation(q);
  return exchangeRotation(quatMultiply(unity, { x: 0, y: 1, z: 0, w: 0 }));
}

/**
 * Reverses cargo flow direction in place along the entire main conveyor belt chain containing
 * `startBeltId`, preserving stable building IDs, positions, tiers, signals, attached sorters
 * (with cargo tick offsets), spatial addons, closed loops, and side-branch T-merges.
 */
export function reverseBeltChain(session: EditSession, startBeltId: number): void {
  session.assertOpen();
  const store = session.store;
  const startSlot = requireSlot(store, startBeltId);
  if ((store.kind[startSlot] ?? 0) !== KIND_CODE.ConveyorBelt) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Building is not a conveyor belt.");
  }

  // 1. Collect ordered main belt chain slots (`head -> ... -> tail`) following main inputs only.
  const visited = new Set<number>([startSlot]);
  const upstream: number[] = [];
  let isLoop = false;

  let up = startSlot;
  while (true) {
    const mainIn = resolveMainInputSlot(store, up);
    if (mainIn < 0) break;
    if (visited.has(mainIn)) {
      if (mainIn === startSlot) isLoop = true;
      break;
    }
    visited.add(mainIn);
    upstream.push(mainIn);
    up = mainIn;
  }

  const downstream: number[] = [];
  let down = startSlot;
  while (true) {
    const outSlot = store.beltOutSlot[down] ?? -1;
    if (outSlot < 0) break;
    // Stop at side branches or symmetric Y-junctions where this belt is not the downstream node's main input.
    if (resolveMainInputSlot(store, outSlot) !== down) break;
    if (visited.has(outSlot)) {
      const headSlot =
        upstream.length > 0 ? (upstream[upstream.length - 1] ?? startSlot) : startSlot;
      if (outSlot === headSlot) isLoop = true;
      break;
    }
    visited.add(outSlot);
    downstream.push(outSlot);
    down = outSlot;
  }

  upstream.reverse();
  const orderedSlots = [...upstream, startSlot, ...downstream];
  const n = orderedSlots.length;
  const orderedIds: number[] = [];
  const chainIdSet = new Set<number>();
  for (let i = 0; i < n; i += 1) {
    const id = store.buildingId[orderedSlots[i] ?? -1] ?? 0;
    orderedIds.push(id);
    chainIdSet.add(id);
  }

  const headSlot = orderedSlots[0] ?? startSlot;
  const tailSlot = orderedSlots[n - 1] ?? startSlot;
  const headId = orderedIds[0] ?? startBeltId;
  const tailId = orderedIds[n - 1] ?? startBeltId;

  // Capture endpoint facility ports and any external downstream merge BEFORE disconnecting.
  const headBIdx = store.sparseIndex[headSlot] ?? -1;
  const tailBIdx = store.sparseIndex[tailSlot] ?? -1;
  const oldHeadPortHostSlot =
    !isLoop && headBIdx >= 0 ? (store.beltPool.inPortBuildingSlot[headBIdx] ?? -1) : -1;
  const oldHeadPort =
    oldHeadPortHostSlot >= 0
      ? {
          hostId: store.buildingId[oldHeadPortHostSlot] ?? 0,
          portIndex: store.beltPool.inPortIndex[headBIdx] ?? -1,
        }
      : null;
  const oldTailPortHostSlot =
    !isLoop && tailBIdx >= 0 ? (store.beltPool.outPortBuildingSlot[tailBIdx] ?? -1) : -1;
  const oldTailPort =
    oldTailPortHostSlot >= 0
      ? {
          hostId: store.buildingId[oldTailPortHostSlot] ?? 0,
          portIndex: store.beltPool.outPortIndex[tailBIdx] ?? -1,
        }
      : null;

  const rawTailOutSlot = !isLoop ? (store.beltOutSlot[tailSlot] ?? -1) : -1;
  // Disconnect any non-loop tail outgoing edge, including lasso or symmetric-Y back-edges into
  // `visited` nodes that were not traversed as part of the reversed main chain.
  const extDownstreamId = rawTailOutSlot >= 0 ? (store.buildingId[rawTailOutSlot] ?? 0) : 0;

  // 2. Targeted disconnects ONLY on this chain's internal links, endpoint ports, and external tail merge.
  for (let i = 0; i < n - 1; i += 1) {
    const aId = orderedIds[i];
    const bId = orderedIds[i + 1];
    if (aId !== undefined && bId !== undefined) {
      disconnectBeltToBelt(session, aId, bId);
    }
  }
  if (isLoop && n >= 2) {
    disconnectBeltToBelt(session, tailId, headId);
  }
  if (extDownstreamId > 0) {
    disconnectBeltToBelt(session, tailId, extDownstreamId);
  }
  if (oldHeadPort && oldHeadPort.hostId > 0 && oldHeadPort.portIndex >= 0) {
    disconnectPortToBelt(session, oldHeadPort.hostId, oldHeadPort.portIndex, headId);
  }
  if (oldTailPort && oldTailPort.hostId > 0 && oldTailPort.portIndex >= 0) {
    disconnectBeltToPort(session, tailId, oldTailPort.hostId, oldTailPort.portIndex);
  }

  // 3. Reconnect internal chain links in reverse order (`tailId -> ... -> headId`).
  const reversedIds = [...orderedIds].reverse();
  for (let i = 0; i < n - 1; i += 1) {
    const aId = reversedIds[i];
    const bId = reversedIds[i + 1];
    if (aId !== undefined && bId !== undefined) {
      connectBeltToBelt(session, aId, bId);
    }
  }
  if (isLoop && n >= 2) {
    connectBeltToBelt(session, headId, tailId);
  }

  // 4. Reconnect flipped endpoint facility ports (native DSP allows any port to flip direction).
  if (oldTailPort && oldTailPort.hostId > 0 && oldTailPort.portIndex >= 0) {
    try {
      connectPortToBelt(session, oldTailPort.hostId, oldTailPort.portIndex, tailId);
    } catch {
      // Side-branch junction conflict (belt already has an incoming merge): leave cleanly disconnected.
    }
  }
  if (oldHeadPort && oldHeadPort.hostId > 0 && oldHeadPort.portIndex >= 0) {
    try {
      connectBeltToPort(session, headId, oldHeadPort.hostId, oldHeadPort.portIndex);
    } catch {
      // Conflicting outgoing/port link on the endpoint belt: leave cleanly disconnected.
    }
  }

  // 5. Recompute horizontal `yaw` along reversed flow and negate non-zero bank `tilt` in place.
  const reversedPos: {
    readonly x: number;
    readonly y: number;
    readonly yaw: number;
    readonly tilt: number;
  }[] = [];
  for (let i = 0; i < n; i += 1) {
    const id = reversedIds[i] ?? 0;
    const slot = requireSlot(store, id);
    reversedPos.push({
      x: store.posX[slot] ?? 0,
      y: store.posY[slot] ?? 0,
      yaw: store.yaw[slot] ?? 0,
      tilt: store.tilt[slot] ?? 0,
    });
  }

  for (let i = 0; i < n; i += 1) {
    const id = reversedIds[i];
    const cur = reversedPos[i];
    if (id === undefined || !cur) continue;
    const prev = i > 0 ? reversedPos[i - 1] : isLoop ? reversedPos[n - 1] : undefined;
    const next = i < n - 1 ? reversedPos[i + 1] : isLoop ? reversedPos[0] : undefined;

    let newYaw = (((cur.yaw + 180) % 360) + 360) % 360;
    if (n > 1) {
      const fwdYaw = next ? computePlanetaryBearingYaw(cur.x, cur.y, next.x, next.y) : null;
      if (fwdYaw !== null) {
        newYaw = ((Math.round(fwdYaw) % 360) + 360) % 360;
      } else if (prev) {
        const backYaw = computePlanetaryBearingYaw(prev.x, prev.y, cur.x, cur.y);
        if (backYaw !== null) {
          newYaw = ((Math.round(backYaw) % 360) + 360) % 360;
        }
      }
    }

    // Preserve flat (0°) and inverted (±180°) tilt values; negate only non-zero bank angles.
    const newTilt = Math.abs(cur.tilt) > 1e-4 && Math.abs(cur.tilt) < 179.99 ? -cur.tilt : cur.tilt;

    session.setDenseField(id, "yaw", newYaw, true);
    session.setDenseField(id, "tilt", newTilt, true);
  }
}

/**
 * Reverses cargo transfer direction (`input <-> output`) of `sorterId` in place while preserving
 * its stable building ID, tier, item filter, and swapped belt/slot connections.
 */
export function reverseSorter(session: EditSession, sorterId: number): void {
  session.assertOpen();
  const store = session.store;
  const slot = requireSlot(store, sorterId);
  if ((store.kind[slot] ?? 0) !== KIND_CODE.Sorter) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Building is not a sorter.");
  }
  const sIdx = store.sparseIndex[slot] ?? -1;
  if (sIdx < 0) return;

  const sp = store.sorterPool;
  const oldInPosX = store.posX[slot] ?? 0;
  const oldInPosY = store.posY[slot] ?? 0;
  const oldInPosZ = store.posZ[slot] ?? 0;
  const oldOutPosX = store.endPosX[slot] ?? 0;
  const oldOutPosY = store.endPosY[slot] ?? 0;
  const oldOutPosZ = store.endPosZ[slot] ?? 0;

  const oldInRot: Quaternion = {
    x: sp.inRotX[sIdx] ?? 0,
    y: sp.inRotY[sIdx] ?? 0,
    z: sp.inRotZ[sIdx] ?? 0,
    w: sp.inRotW[sIdx] ?? 1,
  };
  const oldOutRot: Quaternion = {
    x: sp.outRotX[sIdx] ?? 0,
    y: sp.outRotY[sIdx] ?? 0,
    z: sp.outRotZ[sIdx] ?? 0,
    w: sp.outRotW[sIdx] ?? 1,
  };

  const oldInKind = sp.inTargetKind[sIdx] ?? SORTER_TARGET_KIND.None;
  const oldInTargetSlot = sp.inTargetSlot[sIdx] ?? -1;
  const oldInTargetId = oldInTargetSlot >= 0 ? (store.buildingId[oldInTargetSlot] ?? 0) : 0;
  const oldInSubIdx = sp.inTargetSubIndex[sIdx] ?? 0;
  const oldInOffset = sp.inOffset[sIdx] ?? 0;
  const oldInEdgeId = sp.inEdgeId[sIdx] ?? -1;

  const oldOutKind = sp.outTargetKind[sIdx] ?? SORTER_TARGET_KIND.None;
  const oldOutTargetSlot = sp.outTargetSlot[sIdx] ?? -1;
  const oldOutTargetId = oldOutTargetSlot >= 0 ? (store.buildingId[oldOutTargetSlot] ?? 0) : 0;
  const oldOutSubIdx = sp.outTargetSubIndex[sIdx] ?? 0;
  const oldOutOffset = sp.outOffset[sIdx] ?? 0;
  const oldOutEdgeId = sp.outEdgeId[sIdx] ?? -1;

  // 1. Disconnect existing endpoint edges before swapping poses and reattaching (re-reading
  //    live edge IDs in case swap-pop shifted the second edge).
  if (oldInEdgeId >= 0) {
    disconnectSorterEndpoint(session, sorterId, "in");
  }
  if (oldOutEdgeId >= 0) {
    disconnectSorterEndpoint(session, sorterId, "out");
  }

  // 2. Swap endpoint positions and flip both endpoint rotations 180° around Unity local +Y (up).
  const nextInRot = flipSorterEndpointRotation(oldOutRot);
  const nextOutRot = flipSorterEndpointRotation(oldInRot);
  session.setSorterPoses(sorterId, {
    inPosX: oldOutPosX,
    inPosY: oldOutPosY,
    inPosZ: oldOutPosZ,
    inRotX: nextInRot.x,
    inRotY: nextInRot.y,
    inRotZ: nextInRot.z,
    inRotW: nextInRot.w,
    outPosX: oldInPosX,
    outPosY: oldInPosY,
    outPosZ: oldInPosZ,
    outRotX: nextOutRot.x,
    outRotY: nextOutRot.y,
    outRotZ: nextOutRot.z,
    outRotW: nextOutRot.w,
  });

  // 3. Reattach swapped endpoints: old output becomes new input, old input becomes new output.
  if (oldOutKind === SORTER_TARGET_KIND.Belt && oldOutTargetId > 0) {
    connectBeltToSorter(session, oldOutTargetId, sorterId, oldOutOffset);
  } else if (oldOutKind === SORTER_TARGET_KIND.Slot && oldOutTargetId > 0) {
    connectSlotToSorter(session, oldOutTargetId, oldOutSubIdx, sorterId);
  }

  if (oldInKind === SORTER_TARGET_KIND.Belt && oldInTargetId > 0) {
    connectSorterToBelt(session, sorterId, oldInTargetId, oldInOffset);
  } else if (oldInKind === SORTER_TARGET_KIND.Slot && oldInTargetId > 0) {
    connectSorterToSlot(session, sorterId, oldInTargetId, oldInSubIdx);
  }
}
