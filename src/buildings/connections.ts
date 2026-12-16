/**
 * Explicit cargo-topology validation and connection/disconnection rules for belts, ports,
 * facility slots, sorters, and splitter priority routing.
 *
 * Game-rule fidelity:
 * - Native squared-metre placement limits are enforced at edit time: belt-to-belt (`<= 5.3`),
 *   belt-to-port / port-to-belt (`<= 16`, or `<= 28` for OilExtractor due to its wider base),
 *   sorter-to-belt (`<= 5`), and strict slot coincidence (`<= 1e-8` grid squared) for sorters
 *   attached to facility slots.
 * - Capacity invariants: a conveyor belt supports at most 1 outgoing link, 3 merging incoming
 *   belts (`BELT_INPUT_CAPACITY`), and 8 sorter endpoints (`BELT_SORTER_CAPACITY`), and cannot
 *   mix port links with conflicting belt links on the same end.
 * - Multi-level Lab rule: only the bottom layer of a Lab stack (`stackBottomSlot < 0`) may
 *   connect sorters to its slots; upper layers inherit items vertically from below.
 * - Idempotency & transactionality: connecting an already-identical edge is a no-op, whereas
 *   conflicting endpoints throw `INVALID_STATE` or `OUT_OF_RANGE` before mutating `EditSession`.
 */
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
  toGrid,
  toWorld,
  transformVec3ByQuat,
  type Vector3,
  vec3Add,
  vec3DistanceSq,
  yawQuaternion,
} from "../math/vec3.js";

const BELT_CONNECTION_MAX_DIST_SQ = Math.fround(5.3);
const PORT_CONNECTION_MAX_DIST_SQ = Math.fround(16);
const OIL_EXTRACTOR_PORT_CONNECTION_MAX_DIST_SQ = Math.fround(28);
const SORTER_BELT_MAX_DIST_SQ = Math.fround(5);
const SORTER_SLOT_COINCIDENCE_MAX_DIST_SQ = Math.fround(1e-8);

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

/** Computes world-grid coordinates of a building's slot at `slotIndex`. */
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
  const yawQuat = yawQuaternion(store.yaw[buildingSlot] ?? 0);
  return vec3Add(buildingPos, toGrid(transformVec3ByQuat(slotPose.position, yawQuat)));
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

/** Connects `beltId` output into `portBuildingId` port `portIndex` (distSq <= 16.0). */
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

/** Connects `portBuildingId` port `portIndex` into `beltId` input (distSq <= 16.0). */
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

/** Connects `sorterId`'s output endpoint to `beltId` at signed tick `offset` (distSq <= 5.0). */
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

/** Connects `slotBuildingId` slot `slotIndex` to `sorterId` input endpoint (distSq <= 1e-8). */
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

  const slotPos = computeSlotWorldGridPosition(store, buildingSlot, slotIndex);
  const endPos = readSorterEndPos(store, sorterSlot, "in");
  if (vec3DistanceSq(endPos, slotPos) > SORTER_SLOT_COINCIDENCE_MAX_DIST_SQ) {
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

  const slotPos = computeSlotWorldGridPosition(store, buildingSlot, slotIndex);
  const endPos = readSorterEndPos(store, sorterSlot, "out");
  if (vec3DistanceSq(endPos, slotPos) > SORTER_SLOT_COINCIDENCE_MAX_DIST_SQ) {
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
