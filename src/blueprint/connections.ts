/**
 * Native DSP blueprint connection and vertical stacking projection (`import` / `export`).
 *
 * Game-protocol alignment:
 * - Native blueprints may serialize the same link on either or both endpoints (`outputObjIndex`
 *   on the upstream record and/or `inputObjIndex` on the downstream record). `importConnectionsAndStacks`
 *   deduplicates all links via a canonical key before applying stacks first, then cargo edges.
 * - Stacking slot conventions match DSP's `BuildTool_BlueprintPaste`: standard multi-level
 *   buildings link via `15 -> 14` (upper `inputObjIndex = lower`, `inputFromSlot = 15`,
 *   `inputToSlot = 14`), whereas `LogisticsDistributor` mounts on a depot via `13 -> 0`.
 * - Geometry validation on import: enforces DSP's squared-metre distance caps for belt-to-belt
 *   (`5.3`), belt-to-port (`16`, or `28` for OilExtractor), sorter-to-belt (`5`), and vertical
 *   joint position tolerance for stacked buildings (allowing arbitrary upper-layer yaw on import).
 * - Sorter slot snapping: when importing `SlotToSorter` or `SorterToSlot`, snaps the sorter
 *   endpoint onto the exact computed world-grid slot pose (with opposite belt-end lateral slide or
 *   free-end reposition) so round-tripped blueprints stay within DSP's slot-coincidence tolerance.
 */
import type { BlueprintArea, BlueprintBuilding } from "@dspws/blueprint";
import { getStackJointLocal } from "../buildings/stacking.js";
import {
  BUILDING_SPECS,
  type BuildingItemId,
  SPLITTER_MODEL_PORTS,
  type SplitterModelIndex,
} from "../catalog.js";
import { FactoryError } from "../engine/error.js";
import {
  BUILDING_FLAGS,
  connectEdgeDirect,
  EDGE_KIND,
  type FactoryStore,
  KIND_CODE,
  stackDirect,
} from "../engine/factory-store.js";
import {
  calcLocalGridSize,
  localDirectionToWorld,
  localOffsetToWorld,
  MAX_BUILDABLE_ROW,
  sphericalBuildingQuat,
  sphericalLocalQuatToWorld,
  worldQuatToFactoryLocal,
  worldToPlanetGrid,
  wrapLongitude,
} from "../math/planet.js";
import {
  type Quaternion,
  quatMultiply,
  quatNormalize,
  quatToEulerYawPitchTilt,
  toWorld,
  transformVec3ByQuat,
  type Vector3,
  vec3Add,
  vec3Cross,
  vec3DistanceSq,
  vec3Dot,
  vec3LengthSq,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
  yawQuaternion,
} from "../math/vec3.js";
import { invalidBlueprint } from "./settings.js";

const BELT_CONNECTION_MAX_DIST_SQ = Math.fround(5.3);
const PORT_CONNECTION_MAX_DIST_SQ = Math.fround(16);
const OIL_EXTRACTOR_PORT_CONNECTION_MAX_DIST_SQ = Math.fround(28);
const SORTER_BELT_MAX_DIST_SQ = Math.fround(5);
const STACK_POS_TOLERANCE_WORLD_SQ = Math.fround(1e-4);
const UNIT_Z: Vector3 = { x: 0, y: 0, z: 1 };
const QUAT_Y_180: Quaternion = { x: 0, y: 1, z: 0, w: 0 };
const QUAT_Y_90: Quaternion = yawQuaternion(90);

function isPoleWorld(w: Vector3): boolean {
  return w.x * w.x + w.z * w.z < 5e-7;
}

function clampBuildableRow(y: number): number {
  return Math.max(-MAX_BUILDABLE_ROW, Math.min(MAX_BUILDABLE_ROW, Math.fround(y)));
}

function isNonStationPortKind(kindCode: number): boolean {
  return (
    kindCode === KIND_CODE.RayReceiver ||
    kindCode === KIND_CODE.Fractionator ||
    kindCode === KIND_CODE.EnergyExchanger ||
    kindCode === KIND_CODE.StorageTank ||
    kindCode === KIND_CODE.Splitter ||
    kindCode === KIND_CODE.AutomaticPiler ||
    kindCode === KIND_CODE.MiningMachine ||
    kindCode === KIND_CODE.WaterPump ||
    kindCode === KIND_CODE.OilExtractor
  );
}

function getFacilityPoseForwardWorld(
  store: FactoryStore,
  facSlot: number,
  slotIndex: number,
): Vector3 | null {
  const itemId = (store.itemId[facSlot] ?? 0) as BuildingItemId;
  const spec = BUILDING_SPECS[itemId];
  if (spec === undefined || slotIndex < 0) return null;
  const facPos = readSlotPos(store, facSlot);
  const facYaw = store.yaw[facSlot] ?? 0;
  if (slotIndex < spec.slotPoses.length) {
    const slotPose = spec.slotPoses[slotIndex]!;
    const worldRot = quatMultiply(sphericalBuildingQuat(facPos, facYaw), slotPose.rotation);
    return vec3Normalize(transformVec3ByQuat(UNIT_Z, worldRot));
  }
  const kindCode = store.kind[facSlot] ?? 0;
  const portSpecs =
    kindCode === KIND_CODE.Splitter
      ? SPLITTER_MODEL_PORTS[(38 + (store.variant[facSlot] ?? 0)) as SplitterModelIndex].portPoses
      : spec.portPoses;
  if (slotIndex < portSpecs.length) {
    return localDirectionToWorld(facPos, facYaw, portSpecs[slotIndex]!.forward);
  }
  return null;
}

function alignPolarFacilityYaw(
  store: FactoryStore,
  facSlot: number,
  slotIndex: number,
  refFwdWorld: Vector3,
): void {
  const facWorld = toWorld(readSlotPos(store, facSlot));
  if (!isPoleWorld(facWorld)) return;
  const slotFwd = getFacilityPoseForwardWorld(store, facSlot, slotIndex);
  if (slotFwd === null) return;
  const sign = facWorld.y >= 0 ? 1 : -1;
  const val = Math.max(-1, Math.min(1, vec3Dot(refFwdWorld, slotFwd)));
  const cross = vec3Cross(refFwdWorld, { x: 0, y: sign, z: 0 });
  // Match C# Mathf.Sign(0f) == +1 so 180-degree opposite ports rotate cleanly instead of stalling at 0.
  const dirSign = vec3Dot(cross, slotFwd) >= 0 ? 1 : -1;
  const angleDeg = ((Math.acos(val) * 180) / Math.PI) * dirSign;
  const delta = Math.round(angleDeg / 18) * 18;
  if (delta !== 0) {
    store.yaw[facSlot] = Math.fround((store.yaw[facSlot] ?? 0) + delta);
  }
}

function getBeltWorldRot(store: FactoryStore, beltSlot: number): Quaternion {
  const pos = readSlotPos(store, beltSlot);
  const yaw = store.yaw[beltSlot] ?? 0;
  const tilt = store.tilt[beltSlot] ?? 0;
  const base = sphericalBuildingQuat(pos, yaw);
  if (tilt === 0) return base;
  const half = (tilt * Math.PI) / 360;
  return quatNormalize(quatMultiply(base, { x: 0, y: 0, z: Math.sin(half), w: Math.cos(half) }));
}

function copyBeltWorldRotToPole(
  store: FactoryStore,
  dstPoleSlot: number,
  srcBeltSlot: number,
): void {
  const worldRot = getBeltWorldRot(store, srcBeltSlot);
  const localRot = worldQuatToFactoryLocal(readSlotPos(store, dstPoleSlot), worldRot);
  const euler = quatToEulerYawPitchTilt(localRot);
  store.yaw[dstPoleSlot] = euler.yaw;
  store.tilt[dstPoleSlot] = euler.tilt;
}

function writeSorterInPose(
  store: FactoryStore,
  sorterSlot: number,
  pos: Vector3,
  worldRot: Quaternion,
): void {
  store.posX[sorterSlot] = pos.x;
  store.posY[sorterSlot] = pos.y;
  store.posZ[sorterSlot] = pos.z;
  const sIdx = store.sparseIndex[sorterSlot] ?? -1;
  if (sIdx >= 0) {
    const localRot = worldQuatToFactoryLocal(pos, worldRot);
    store.sorterPool.inRotX[sIdx] = localRot.x;
    store.sorterPool.inRotY[sIdx] = localRot.y;
    store.sorterPool.inRotZ[sIdx] = localRot.z;
    store.sorterPool.inRotW[sIdx] = localRot.w;
  }
}

function writeSorterOutPose(
  store: FactoryStore,
  sorterSlot: number,
  pos: Vector3,
  worldRot: Quaternion,
): void {
  store.endPosX[sorterSlot] = pos.x;
  store.endPosY[sorterSlot] = pos.y;
  store.endPosZ[sorterSlot] = pos.z;
  const sIdx = store.sparseIndex[sorterSlot] ?? -1;
  if (sIdx >= 0) {
    const localRot = worldQuatToFactoryLocal(pos, worldRot);
    store.sorterPool.outRotX[sIdx] = localRot.x;
    store.sorterPool.outRotY[sIdx] = localRot.y;
    store.sorterPool.outRotZ[sIdx] = localRot.z;
    store.sorterPool.outRotW[sIdx] = localRot.w;
  }
}

function getPortConnectionMaxDistSq(kindCode: number): number {
  return kindCode === KIND_CODE.OilExtractor
    ? OIL_EXTRACTOR_PORT_CONNECTION_MAX_DIST_SQ
    : PORT_CONNECTION_MAX_DIST_SQ;
}

interface RawNativeEdge {
  readonly fromIdx: number;
  readonly fromSlot: number;
  readonly toIdx: number;
  readonly toSlot: number;
}

function readSlotPos(store: FactoryStore, slot: number): Vector3 {
  return {
    x: store.posX[slot] ?? 0,
    y: store.posY[slot] ?? 0,
    z: store.posZ[slot] ?? 0,
  };
}

function readSorterEndPos(store: FactoryStore, slot: number, end: "in" | "out"): Vector3 {
  return end === "in"
    ? readSlotPos(store, slot)
    : {
        x: store.endPosX[slot] ?? 0,
        y: store.endPosY[slot] ?? 0,
        z: store.endPosZ[slot] ?? 0,
      };
}

function getPortStride(store: FactoryStore, slot: number): number {
  const itemId = (store.itemId[slot] ?? 0) as BuildingItemId;
  return BUILDING_SPECS[itemId]?.portPoses.length ?? 0;
}

function hasSlots(store: FactoryStore, slot: number): boolean {
  const itemId = (store.itemId[slot] ?? 0) as BuildingItemId;
  return (BUILDING_SPECS[itemId]?.slotPoses.length ?? 0) > 0;
}

function validateOffsetInt8(offset: number, index: number, label: string): number {
  if (!Number.isInteger(offset) || offset < -128 || offset > 127) {
    throw invalidBlueprint(`Native building ${index}: ${label} (${offset}) out of [-128..127].`);
  }
  return offset;
}

function wrapDirectOp(fn: () => void, context: string): void {
  try {
    fn();
  } catch (error) {
    if (error instanceof FactoryError) {
      throw invalidBlueprint(`${context}: ${error.message}`);
    }
    throw error;
  }
}

function applyStackLink(
  store: FactoryStore,
  bottomSlot: number,
  topSlot: number,
  edge: RawNativeEdge,
): void {
  const bottomKind = store.kind[bottomSlot] ?? 0;
  const topKind = store.kind[topSlot] ?? 0;
  const isDistributorPair =
    topKind === KIND_CODE.LogisticsDistributor &&
    (bottomKind === KIND_CODE.DepotMkI || bottomKind === KIND_CODE.DepotMkII);
  const isSplitterPair = topKind === KIND_CODE.Splitter && bottomKind === KIND_CODE.Splitter;
  const isBattleBaseDepotPair =
    topKind === KIND_CODE.DepotMkII && bottomKind === KIND_CODE.BattlefieldAnalysisBase;
  const isSupportedPair =
    isDistributorPair ||
    isSplitterPair ||
    isBattleBaseDepotPair ||
    (topKind === KIND_CODE.Lab && bottomKind === KIND_CODE.Lab) ||
    (topKind === KIND_CODE.DepotMkI &&
      (bottomKind === KIND_CODE.DepotMkI || bottomKind === KIND_CODE.Splitter)) ||
    (topKind === KIND_CODE.DepotMkII && bottomKind === KIND_CODE.DepotMkII) ||
    (topKind === KIND_CODE.StorageTank && bottomKind === KIND_CODE.StorageTank) ||
    (topKind === KIND_CODE.AutomaticPiler && bottomKind === KIND_CODE.AutomaticPiler) ||
    (topKind === KIND_CODE.SprayCoater && bottomKind === KIND_CODE.SprayCoater);

  if (!isSupportedPair) {
    throw invalidBlueprint(`Unsupported stacking pair (${edge.fromIdx} -> ${edge.toIdx}).`);
  }
  if (isDistributorPair && (edge.fromSlot !== 13 || edge.toSlot !== 0)) {
    throw invalidBlueprint(
      `Invalid logistics distributor mount slots (${edge.fromIdx}:${edge.fromSlot} -> ${edge.toIdx}:${edge.toSlot}).`,
    );
  }
  if (!isDistributorPair && (edge.fromSlot !== 15 || edge.toSlot !== 14)) {
    throw invalidBlueprint(
      `Invalid multi-level stacking slots (${edge.fromIdx}:${edge.fromSlot} -> ${edge.toIdx}:${edge.toSlot}).`,
    );
  }

  const bottomYaw = store.yaw[bottomSlot] ?? 0;
  // Why: DSP's blueprint paste applies stacked buildings without rejecting upper-layer yaw
  // differences (e.g. opposite-direction AutomaticPiler stacks), so import only validates the
  // vertical joint position.
  const expectedWorld = localOffsetToWorld(
    readSlotPos(store, bottomSlot),
    bottomYaw,
    getStackJointLocal(topKind, store.itemId[bottomSlot] ?? 0),
  );
  if (
    vec3DistanceSq(toWorld(readSlotPos(store, topSlot)), expectedWorld) >
    STACK_POS_TOLERANCE_WORLD_SQ
  ) {
    throw invalidBlueprint(
      `Stacked building (${edge.fromIdx} -> ${edge.toIdx}) is outside the native stacking joint tolerance.`,
    );
  }

  if (topKind === KIND_CODE.Lab) {
    // Match DSP FindLabFunctionsForBuild: if the base Lab is idle while an upper Lab carries an
    // active recipe or research mode, promote the upper setting onto the base before syncing.
    let baseBottom = bottomSlot;
    while (true) {
      const nextBottom = store.stackBottomSlot[baseBottom] ?? -1;
      if (nextBottom < 0) break;
      baseBottom = nextBottom;
    }
    const baseRecipe = store.recipeId[baseBottom] ?? 0;
    const baseFlags = store.flags[baseBottom] ?? 0;
    const baseIdle = baseRecipe === 0 && (baseFlags & BUILDING_FLAGS.RESEARCH_MODE) === 0;
    const topRecipe = store.recipeId[topSlot] ?? 0;
    const topFlags = store.flags[topSlot] ?? 0;
    const topActive = topRecipe !== 0 || (topFlags & BUILDING_FLAGS.RESEARCH_MODE) !== 0;
    if (baseIdle && topActive) {
      const syncMask = BUILDING_FLAGS.RESEARCH_MODE | BUILDING_FLAGS.FORCE_ACCELERATION;
      // Walk the entire bottom chain (not just baseBottom) so 3+ layer stacks keep intermediate
      // idle layers synchronized before stackDirect propagates upward from topSlot.
      let syncCursor = baseBottom;
      while (syncCursor >= 0) {
        const curFlags = store.flags[syncCursor] ?? 0;
        store.recipeId[syncCursor] = topRecipe;
        store.flags[syncCursor] = (curFlags & ~syncMask) | (topFlags & syncMask);
        if (syncCursor === bottomSlot) break;
        syncCursor = store.stackTopSlot[syncCursor] ?? -1;
      }
    }
  }

  wrapDirectOp(
    () => stackDirect(store, topSlot, bottomSlot),
    `Invalid stacking link (${edge.fromIdx} -> ${edge.toIdx})`,
  );
}

function applyNonStackEdge(
  store: FactoryStore,
  records: readonly BlueprintBuilding[],
  slotByIndex: Int32Array,
  edge: RawNativeEdge,
): void {
  const fromSlot = slotByIndex[edge.fromIdx] ?? -1;
  const toSlot = slotByIndex[edge.toIdx] ?? -1;
  const fromKind = store.kind[fromSlot] ?? 0;
  const toKind = store.kind[toSlot] ?? 0;

  if (fromKind === KIND_CODE.ConveyorBelt && toKind === KIND_CODE.ConveyorBelt) {
    if (
      edge.fromSlot !== 0 ||
      !Number.isInteger(edge.toSlot) ||
      edge.toSlot < 1 ||
      edge.toSlot > 3
    ) {
      throw invalidBlueprint(
        `Invalid belt-to-belt edge slots (${edge.fromIdx}:${edge.fromSlot} -> ${edge.toIdx}:${edge.toSlot}).`,
      );
    }
    const distSq = vec3DistanceSq(
      toWorld(readSlotPos(store, fromSlot)),
      toWorld(readSlotPos(store, toSlot)),
    );
    if (distSq > BELT_CONNECTION_MAX_DIST_SQ) {
      throw invalidBlueprint(
        `Belt connection (${edge.fromIdx} -> ${edge.toIdx}) exceeds native placement distance.`,
      );
    }
    wrapDirectOp(
      () =>
        connectEdgeDirect(
          store,
          EDGE_KIND.BeltToBelt,
          fromSlot,
          0,
          toSlot,
          edge.toSlot,
          0,
          edge.toSlot,
        ),
      `Invalid belt connection (${edge.fromIdx} -> ${edge.toIdx})`,
    );
    return;
  }

  if (fromKind === KIND_CODE.ConveyorBelt && toKind === KIND_CODE.Sorter) {
    if (edge.toSlot !== 1 || !Number.isInteger(edge.fromSlot) || edge.fromSlot < -1) {
      throw invalidBlueprint(
        `Invalid belt-to-sorter edge slots (${edge.fromIdx}:${edge.fromSlot} -> ${edge.toIdx}:${edge.toSlot}).`,
      );
    }
    const sorterRec = records[edge.toIdx];
    if (sorterRec === undefined) {
      throw invalidBlueprint(`Missing sorter record ${edge.toIdx}.`);
    }
    const inOffset = validateOffsetInt8(sorterRec.inputOffset, edge.toIdx, "inputOffset");
    const distSq = vec3DistanceSq(
      toWorld(readSorterEndPos(store, toSlot, "in")),
      toWorld(readSlotPos(store, fromSlot)),
    );
    if (distSq > SORTER_BELT_MAX_DIST_SQ) {
      throw invalidBlueprint(
        `Sorter input (${edge.fromIdx} -> ${edge.toIdx}) exceeds belt attachment distance.`,
      );
    }
    wrapDirectOp(
      () => connectEdgeDirect(store, EDGE_KIND.BeltToSorter, fromSlot, 0, toSlot, 1, inOffset),
      `Invalid belt-to-sorter connection (${edge.fromIdx} -> ${edge.toIdx})`,
    );
    return;
  }

  if (fromKind === KIND_CODE.Sorter && toKind === KIND_CODE.ConveyorBelt) {
    if (edge.fromSlot !== 0 || !Number.isInteger(edge.toSlot) || edge.toSlot < -1) {
      throw invalidBlueprint(
        `Invalid sorter-to-belt edge slots (${edge.fromIdx}:${edge.fromSlot} -> ${edge.toIdx}:${edge.toSlot}).`,
      );
    }
    const sorterRec = records[edge.fromIdx];
    if (sorterRec === undefined) {
      throw invalidBlueprint(`Missing sorter record ${edge.fromIdx}.`);
    }
    const outOffset = validateOffsetInt8(sorterRec.outputOffset, edge.fromIdx, "outputOffset");
    const distSq = vec3DistanceSq(
      toWorld(readSorterEndPos(store, fromSlot, "out")),
      toWorld(readSlotPos(store, toSlot)),
    );
    if (distSq > SORTER_BELT_MAX_DIST_SQ) {
      throw invalidBlueprint(
        `Sorter output (${edge.fromIdx} -> ${edge.toIdx}) exceeds belt attachment distance.`,
      );
    }
    wrapDirectOp(
      () => connectEdgeDirect(store, EDGE_KIND.SorterToBelt, fromSlot, 0, toSlot, 0, outOffset),
      `Invalid sorter-to-belt connection (${edge.fromIdx} -> ${edge.toIdx})`,
    );
    return;
  }

  if (
    hasSlots(store, fromSlot) &&
    toKind === KIND_CODE.Sorter &&
    edge.toSlot === 1 &&
    Number.isInteger(edge.fromSlot)
  ) {
    wrapDirectOp(() => {
      connectEdgeDirect(store, EDGE_KIND.SlotToSorter, fromSlot, edge.fromSlot, toSlot, 1, 0);
    }, `Invalid slot-to-sorter connection (${edge.fromIdx}:${edge.fromSlot} -> ${edge.toIdx})`);
    return;
  }

  if (
    fromKind === KIND_CODE.Sorter &&
    hasSlots(store, toSlot) &&
    edge.fromSlot === 0 &&
    Number.isInteger(edge.toSlot)
  ) {
    wrapDirectOp(() => {
      connectEdgeDirect(store, EDGE_KIND.SorterToSlot, fromSlot, 0, toSlot, edge.toSlot, 0);
    }, `Invalid sorter-to-slot connection (${edge.fromIdx} -> ${edge.toIdx}:${edge.toSlot})`);
    return;
  }

  const fromStride = getPortStride(store, fromSlot);
  if (fromStride > 0 && toKind === KIND_CODE.ConveyorBelt) {
    // DSP's cover-paste loop can write out-of-range port slots (< 16) on non-station buildings;
    // components ignore those inert slots at runtime.
    if (
      edge.toSlot === 1 &&
      Number.isInteger(edge.fromSlot) &&
      edge.fromSlot >= fromStride &&
      edge.fromSlot < 16 &&
      isNonStationPortKind(fromKind)
    ) {
      return;
    }
    if (
      !Number.isInteger(edge.fromSlot) ||
      edge.fromSlot < 0 ||
      edge.fromSlot >= fromStride ||
      edge.toSlot !== 1
    ) {
      throw invalidBlueprint(
        `Invalid port-to-belt edge slots (${edge.fromIdx}:${edge.fromSlot} -> ${edge.toIdx}:${edge.toSlot}).`,
      );
    }
    const distSq = vec3DistanceSq(
      toWorld(readSlotPos(store, fromSlot)),
      toWorld(readSlotPos(store, toSlot)),
    );
    if (distSq > getPortConnectionMaxDistSq(fromKind)) {
      throw invalidBlueprint(
        `Port-to-belt connection (${edge.fromIdx} -> ${edge.toIdx}) exceeds native distance.`,
      );
    }
    wrapDirectOp(
      () => connectEdgeDirect(store, EDGE_KIND.PortToBelt, fromSlot, edge.fromSlot, toSlot, 1, 0),
      `Invalid port-to-belt connection (${edge.fromIdx}:${edge.fromSlot} -> ${edge.toIdx})`,
    );
    return;
  }

  const toStride = getPortStride(store, toSlot);
  if (fromKind === KIND_CODE.ConveyorBelt && toStride > 0) {
    if (
      edge.fromSlot === 0 &&
      Number.isInteger(edge.toSlot) &&
      edge.toSlot >= toStride &&
      edge.toSlot < 16 &&
      isNonStationPortKind(toKind)
    ) {
      return;
    }
    if (
      edge.fromSlot !== 0 ||
      !Number.isInteger(edge.toSlot) ||
      edge.toSlot < 0 ||
      edge.toSlot >= toStride
    ) {
      throw invalidBlueprint(
        `Invalid belt-to-port edge slots (${edge.fromIdx}:${edge.fromSlot} -> ${edge.toIdx}:${edge.toSlot}).`,
      );
    }
    const distSq = vec3DistanceSq(
      toWorld(readSlotPos(store, fromSlot)),
      toWorld(readSlotPos(store, toSlot)),
    );
    if (distSq > getPortConnectionMaxDistSq(toKind)) {
      throw invalidBlueprint(
        `Belt-to-port connection (${edge.fromIdx} -> ${edge.toIdx}) exceeds native distance.`,
      );
    }
    wrapDirectOp(
      () => connectEdgeDirect(store, EDGE_KIND.BeltToPort, fromSlot, 0, toSlot, edge.toSlot, 0),
      `Invalid belt-to-port connection (${edge.fromIdx} -> ${edge.toIdx}:${edge.toSlot})`,
    );
    return;
  }

  throw invalidBlueprint(
    `Unsupported native connection (${edge.fromIdx}:${edge.fromSlot} -> ${edge.toIdx}:${edge.toSlot}).`,
  );
}

/**
 * Deduplicates and restores all native blueprint stacking links (`15 -> 14`), polar `18°`
 * alignments, sorter slot-snapping/lateral slides, and cargo connections.
 */
export function importConnectionsAndStacks(
  store: FactoryStore,
  records: readonly BlueprintBuilding[],
  slotByIndex: Int32Array,
  areas: readonly BlueprintArea[] = [],
  wrapX = false,
  recordRedirect: Int32Array | null = null,
): void {
  const seen = new Set<string>();
  const stacks: RawNativeEdge[] = [];
  const edges: RawNativeEdge[] = [];

  const enqueue = (
    rawFromIdx: number,
    fromSlot: number,
    rawToIdx: number,
    toSlot: number,
  ): void => {
    if (
      !Number.isInteger(rawFromIdx) ||
      !Number.isInteger(rawToIdx) ||
      !Number.isInteger(fromSlot) ||
      !Number.isInteger(toSlot) ||
      rawFromIdx < 0 ||
      rawFromIdx >= records.length ||
      rawToIdx < 0 ||
      rawToIdx >= records.length
    ) {
      throw invalidBlueprint(
        `Invalid blueprint connection reference (${rawFromIdx} -> ${rawToIdx}).`,
      );
    }
    let fromIdx = rawFromIdx;
    let toIdx = rawToIdx;
    if (recordRedirect !== null) {
      for (let hop = 0; hop < 8; hop += 1) {
        const next = recordRedirect[fromIdx] ?? fromIdx;
        if (next === fromIdx) break;
        fromIdx = next;
      }
      for (let hop = 0; hop < 8; hop += 1) {
        const next = recordRedirect[toIdx] ?? toIdx;
        if (next === toIdx) break;
        toIdx = next;
      }
      if (fromIdx === toIdx) {
        return;
      }
    }
    let keyFromSlot = fromSlot;
    let keyToSlot = toSlot;
    const fromSlotIdx = slotByIndex[fromIdx] ?? -1;
    const toSlotIdx = slotByIndex[toIdx] ?? -1;
    const fromKind = fromSlotIdx >= 0 ? (store.kind[fromSlotIdx] ?? -1) : -1;
    const toKind = toSlotIdx >= 0 ? (store.kind[toSlotIdx] ?? -1) : -1;
    // Normalize belt-side slot to `-1` when deduplicating belt–sorter pairs because DSP blueprints
    // may encode either `-1` or an explicit belt endpoint index on the belt side.
    if (
      fromKind === KIND_CODE.ConveyorBelt &&
      toKind === KIND_CODE.Sorter &&
      toSlot === 1 &&
      fromSlot >= -1
    ) {
      keyFromSlot = -1;
    } else if (
      fromKind === KIND_CODE.Sorter &&
      toKind === KIND_CODE.ConveyorBelt &&
      fromSlot === 0 &&
      toSlot >= -1
    ) {
      keyToSlot = -1;
    }

    const key = `${fromIdx},${keyFromSlot},${toIdx},${keyToSlot}`;
    if (seen.has(key)) return;
    seen.add(key);
    const entry: RawNativeEdge = { fromIdx, fromSlot, toIdx, toSlot };
    if (
      (fromSlot === 15 && toSlot === 14) ||
      (fromSlot === 13 && toSlot === 0 && toKind === KIND_CODE.LogisticsDistributor)
    ) {
      stacks.push(entry);
    } else {
      edges.push(entry);
    }
  };

  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    if (rec === undefined) continue;
    if (rec.outputObjIndex !== -1) {
      enqueue(i, rec.outputFromSlot, rec.outputObjIndex, rec.outputToSlot);
    }
    if (rec.inputObjIndex !== -1) {
      enqueue(rec.inputObjIndex, rec.inputFromSlot, i, rec.inputToSlot);
    }
  }

  // Apply stacks before edges so upper Labs already know their base Lab when edge checks run.
  for (let i = 0; i < stacks.length; i += 1) {
    const st = stacks[i];
    if (st === undefined) continue;
    const bottomSlot = slotByIndex[st.fromIdx] ?? -1;
    const topSlot = slotByIndex[st.toIdx] ?? -1;
    applyStackLink(store, bottomSlot, topSlot, st);
  }

  // Build quick per-slot edge lookups for polar alignment and sorter slot-snapping passes.
  const hasPolarArea = areas.some((a) => a.areaSegments === 4);
  const inEdgeBySorter = new Map<number, RawNativeEdge>();
  const outEdgeBySorter = new Map<number, RawNativeEdge>();
  const inEdgeByBelt = hasPolarArea ? new Map<number, RawNativeEdge>() : null;
  const outEdgeByBelt = hasPolarArea ? new Map<number, RawNativeEdge>() : null;

  for (let i = 0; i < edges.length; i += 1) {
    const edge = edges[i]!;
    const fromSlot = slotByIndex[edge.fromIdx] ?? -1;
    const toSlot = slotByIndex[edge.toIdx] ?? -1;
    const fromKind = fromSlot >= 0 ? (store.kind[fromSlot] ?? -1) : -1;
    const toKind = toSlot >= 0 ? (store.kind[toSlot] ?? -1) : -1;
    if (toKind === KIND_CODE.Sorter && edge.toSlot === 1 && !inEdgeBySorter.has(toSlot)) {
      inEdgeBySorter.set(toSlot, edge);
    }
    if (fromKind === KIND_CODE.Sorter && edge.fromSlot === 0 && !outEdgeBySorter.has(fromSlot)) {
      outEdgeBySorter.set(fromSlot, edge);
    }
    if (inEdgeByBelt !== null && outEdgeByBelt !== null) {
      const fromIsPolar = areas[records[edge.fromIdx]?.areaIndex ?? -1]?.areaSegments === 4;
      const toIsPolar = areas[records[edge.toIdx]?.areaIndex ?? -1]?.areaSegments === 4;
      if (fromIsPolar || toIsPolar) {
        if (toKind === KIND_CODE.ConveyorBelt && !inEdgeByBelt.has(toSlot)) {
          inEdgeByBelt.set(toSlot, edge);
        }
        if (fromKind === KIND_CODE.ConveyorBelt && !outEdgeByBelt.has(fromSlot)) {
          outEdgeByBelt.set(fromSlot, edge);
        }
      }
    }
  }

  // Pass 1: Polar (areaSegments === 4) facility 18-degree yaw realignment BEFORE sorter slot-snap
  // so sorters snap onto the realigned polar facility slots rather than stale pre-rotation slots.
  if (hasPolarArea && inEdgeByBelt !== null && outEdgeByBelt !== null) {
    for (let i = 0; i < records.length; i += 1) {
      const rec = records[i];
      if (rec === undefined || (recordRedirect !== null && recordRedirect[i] !== i)) continue;
      if (areas[rec.areaIndex]?.areaSegments !== 4) continue;
      const s = slotByIndex[i] ?? -1;
      if (s < 0) continue;
      const k = store.kind[s] ?? -1;
      if (k === KIND_CODE.ConveyorBelt) {
        const beltFwd = localDirectionToWorld(readSlotPos(store, s), store.yaw[s] ?? 0, UNIT_Z);
        const inEdge = inEdgeByBelt.get(s);
        if (inEdge !== undefined) {
          const inSlot = slotByIndex[inEdge.fromIdx] ?? -1;
          const inKind = inSlot >= 0 ? (store.kind[inSlot] ?? -1) : -1;
          if (inSlot >= 0 && inKind !== KIND_CODE.ConveyorBelt && inKind !== KIND_CODE.Sorter) {
            alignPolarFacilityYaw(store, inSlot, inEdge.fromSlot, beltFwd);
          }
        }
        const outEdge = outEdgeByBelt.get(s);
        if (outEdge !== undefined) {
          const outSlot = slotByIndex[outEdge.toIdx] ?? -1;
          const outKind = outSlot >= 0 ? (store.kind[outSlot] ?? -1) : -1;
          if (outSlot >= 0 && outKind !== KIND_CODE.ConveyorBelt && outKind !== KIND_CODE.Sorter) {
            alignPolarFacilityYaw(store, outSlot, outEdge.toSlot, vec3Scale(beltFwd, -1));
          }
        }
      } else if (k === KIND_CODE.Sorter) {
        const sIdx = store.sparseIndex[s] ?? -1;
        if (sIdx < 0) continue;
        const inRotLocal: Quaternion = {
          x: store.sorterPool.inRotX[sIdx] ?? 0,
          y: store.sorterPool.inRotY[sIdx] ?? 0,
          z: store.sorterPool.inRotZ[sIdx] ?? 0,
          w: store.sorterPool.inRotW[sIdx] ?? 1,
        };
        const sorterFwd = transformVec3ByQuat(
          UNIT_Z,
          sphericalLocalQuatToWorld(readSlotPos(store, s), inRotLocal),
        );
        const inEdge = inEdgeBySorter.get(s);
        if (inEdge !== undefined) {
          const inSlot = slotByIndex[inEdge.fromIdx] ?? -1;
          if (inSlot >= 0 && (store.kind[inSlot] ?? -1) !== KIND_CODE.ConveyorBelt) {
            alignPolarFacilityYaw(store, inSlot, inEdge.fromSlot, sorterFwd);
          }
        }
        const outEdge = outEdgeBySorter.get(s);
        if (outEdge !== undefined) {
          const outSlot = slotByIndex[outEdge.toIdx] ?? -1;
          if (outSlot >= 0 && (store.kind[outSlot] ?? -1) !== KIND_CODE.ConveyorBelt) {
            alignPolarFacilityYaw(store, outSlot, outEdge.toSlot, vec3Scale(sorterFwd, -1));
          }
        }
      }
    }
  }

  // Pass 2: Sorter slot-snap, rotation alignment, opposite belt-end lateral slide & free-end
  // reposition (DSP BlueprintUtils.RefreshBuildPreview).
  for (let i = 0; i < records.length; i += 1) {
    const sorterSlot = slotByIndex[i] ?? -1;
    if (sorterSlot < 0 || (store.kind[sorterSlot] ?? -1) !== KIND_CODE.Sorter) continue;
    const sIdx = store.sparseIndex[sorterSlot] ?? -1;
    if (sIdx < 0) continue;
    const sp = store.sorterPool;
    const span = sp.nativeSpan[sIdx] || 1;
    const inEdge = inEdgeBySorter.get(sorterSlot);
    const outEdge = outEdgeBySorter.get(sorterSlot);

    // Input slot-snap
    if (inEdge !== undefined && inEdge.toSlot === 1) {
      const inFacSlot = slotByIndex[inEdge.fromIdx] ?? -1;
      const inFacItemId = (store.itemId[inFacSlot] ?? 0) as BuildingItemId;
      const inFacSpec = inFacSlot >= 0 ? BUILDING_SPECS[inFacItemId] : undefined;
      const inSlotPose =
        inFacSpec !== undefined &&
        (store.kind[inFacSlot] ?? -1) !== KIND_CODE.ConveyorBelt &&
        inEdge.fromSlot >= 0 &&
        inEdge.fromSlot < inFacSpec.slotPoses.length
          ? inFacSpec.slotPoses[inEdge.fromSlot]
          : undefined;
      if (inSlotPose !== undefined) {
        const facPos = readSlotPos(store, inFacSlot);
        const facYaw = store.yaw[inFacSlot] ?? 0;
        const facWorld = toWorld(facPos);
        const facQuat = sphericalBuildingQuat(facPos, facYaw);
        const slotWorld = vec3Add(facWorld, transformVec3ByQuat(inSlotPose.position, facQuat));
        const slotRotWorld = quatNormalize(quatMultiply(facQuat, inSlotPose.rotation));
        const slotFwdWorld = vec3Normalize(transformVec3ByQuat(UNIT_Z, slotRotWorld));
        const oldInWorld = toWorld(readSlotPos(store, sorterSlot));
        const slotDeltaWorld = vec3Sub(slotWorld, oldInWorld);

        const rawSnappedIn = worldToPlanetGrid(slotWorld, facPos.x);
        const snappedIn: Vector3 = {
          x: wrapX ? wrapLongitude(rawSnappedIn.x) : rawSnappedIn.x,
          y: clampBuildableRow(rawSnappedIn.y),
          z: rawSnappedIn.z,
        };
        writeSorterInPose(store, sorterSlot, snappedIn, slotRotWorld);

        if (outEdge !== undefined) {
          const outTargetSlot = slotByIndex[outEdge.toIdx] ?? -1;
          if (outTargetSlot >= 0 && (store.kind[outTargetSlot] ?? -1) === KIND_CODE.ConveyorBelt) {
            const outPos = readSorterEndPos(store, sorterSlot, "out");
            const outWorld = toWorld(outPos);
            const spanVec = vec3Sub(outWorld, slotWorld);
            const beltFwd = localDirectionToWorld(
              readSlotPos(store, outTargetSlot),
              store.yaw[outTargetSlot] ?? 0,
              UNIT_Z,
            );
            if (
              vec3LengthSq(spanVec) > 1e-10 &&
              Math.abs(vec3Dot(vec3Normalize(spanVec), beltFwd)) < 0.5
            ) {
              const outRotLocal: Quaternion = {
                x: sp.outRotX[sIdx] ?? 0,
                y: sp.outRotY[sIdx] ?? 0,
                z: sp.outRotZ[sIdx] ?? 0,
                w: sp.outRotW[sIdx] ?? 1,
              };
              const outRotWorld = sphericalLocalQuatToWorld(outPos, outRotLocal);
              const outFwdWorld = vec3Normalize(transformVec3ByQuat(UNIT_Z, outRotWorld));
              const shift = vec3Sub(
                slotDeltaWorld,
                vec3Scale(outFwdWorld, vec3Dot(slotDeltaWorld, outFwdWorld)),
              );
              const newOutWorld = vec3Add(outWorld, shift);
              const rawNewOut = worldToPlanetGrid(newOutWorld, outPos.x);
              const newOut: Vector3 = {
                x: wrapX ? wrapLongitude(rawNewOut.x) : rawNewOut.x,
                y: clampBuildableRow(rawNewOut.y),
                z: rawNewOut.z,
              };
              writeSorterOutPose(store, sorterSlot, newOut, outRotWorld);
            }
          }
        } else {
          const localGridSize = calcLocalGridSize(facWorld, slotFwdWorld);
          const newOutWorld = vec3Add(slotWorld, vec3Scale(slotFwdWorld, localGridSize * span));
          const rawNewOut = worldToPlanetGrid(newOutWorld, snappedIn.x);
          const newOut: Vector3 = {
            x: wrapX ? wrapLongitude(rawNewOut.x) : rawNewOut.x,
            y: clampBuildableRow(rawNewOut.y),
            z: rawNewOut.z,
          };
          writeSorterOutPose(store, sorterSlot, newOut, slotRotWorld);
        }
      }
    }

    // Output slot-snap
    if (outEdge !== undefined && outEdge.fromSlot === 0) {
      const outFacSlot = slotByIndex[outEdge.toIdx] ?? -1;
      const outFacItemId = (store.itemId[outFacSlot] ?? 0) as BuildingItemId;
      const outFacSpec = outFacSlot >= 0 ? BUILDING_SPECS[outFacItemId] : undefined;
      const outSlotPose =
        outFacSpec !== undefined &&
        (store.kind[outFacSlot] ?? -1) !== KIND_CODE.ConveyorBelt &&
        outEdge.toSlot >= 0 &&
        outEdge.toSlot < outFacSpec.slotPoses.length
          ? outFacSpec.slotPoses[outEdge.toSlot]
          : undefined;
      if (outSlotPose !== undefined) {
        const facPos = readSlotPos(store, outFacSlot);
        const facYaw = store.yaw[outFacSlot] ?? 0;
        const facWorld = toWorld(facPos);
        const facQuat = sphericalBuildingQuat(facPos, facYaw);
        const slotWorld = vec3Add(facWorld, transformVec3ByQuat(outSlotPose.position, facQuat));
        const slotRotWorld = quatNormalize(quatMultiply(facQuat, outSlotPose.rotation));
        const slotRotFlipped = quatNormalize(quatMultiply(slotRotWorld, QUAT_Y_180));
        const slotFwdWorld = vec3Normalize(transformVec3ByQuat(UNIT_Z, slotRotWorld));
        const oldOutWorld = toWorld(readSorterEndPos(store, sorterSlot, "out"));
        const slotDeltaWorld = vec3Sub(slotWorld, oldOutWorld);

        const rawSnappedOut = worldToPlanetGrid(slotWorld, facPos.x);
        const snappedOut: Vector3 = {
          x: wrapX ? wrapLongitude(rawSnappedOut.x) : rawSnappedOut.x,
          y: clampBuildableRow(rawSnappedOut.y),
          z: rawSnappedOut.z,
        };
        writeSorterOutPose(store, sorterSlot, snappedOut, slotRotFlipped);

        if (inEdge !== undefined) {
          const inTargetSlot = slotByIndex[inEdge.fromIdx] ?? -1;
          if (inTargetSlot >= 0 && (store.kind[inTargetSlot] ?? -1) === KIND_CODE.ConveyorBelt) {
            const inPos = readSlotPos(store, sorterSlot);
            const inWorld = toWorld(inPos);
            const spanVec = vec3Sub(slotWorld, inWorld);
            const beltFwd = localDirectionToWorld(
              readSlotPos(store, inTargetSlot),
              store.yaw[inTargetSlot] ?? 0,
              UNIT_Z,
            );
            if (
              vec3LengthSq(spanVec) > 1e-10 &&
              Math.abs(vec3Dot(vec3Normalize(spanVec), beltFwd)) < 0.5
            ) {
              const inRotLocal: Quaternion = {
                x: sp.inRotX[sIdx] ?? 0,
                y: sp.inRotY[sIdx] ?? 0,
                z: sp.inRotZ[sIdx] ?? 0,
                w: sp.inRotW[sIdx] ?? 1,
              };
              const inRotWorld = sphericalLocalQuatToWorld(inPos, inRotLocal);
              const inFwdWorld = vec3Normalize(transformVec3ByQuat(UNIT_Z, inRotWorld));
              const shift = vec3Sub(
                slotDeltaWorld,
                vec3Scale(inFwdWorld, vec3Dot(slotDeltaWorld, inFwdWorld)),
              );
              const newInWorld = vec3Add(inWorld, shift);
              const rawNewIn = worldToPlanetGrid(newInWorld, inPos.x);
              const newIn: Vector3 = {
                x: wrapX ? wrapLongitude(rawNewIn.x) : rawNewIn.x,
                y: clampBuildableRow(rawNewIn.y),
                z: rawNewIn.z,
              };
              writeSorterInPose(store, sorterSlot, newIn, inRotWorld);
            }
          }
        } else {
          const localGridSize = calcLocalGridSize(facWorld, slotFwdWorld);
          const newInWorld = vec3Add(slotWorld, vec3Scale(slotFwdWorld, localGridSize * span));
          const rawNewIn = worldToPlanetGrid(newInWorld, snappedOut.x);
          const newIn: Vector3 = {
            x: wrapX ? wrapLongitude(rawNewIn.x) : rawNewIn.x,
            y: clampBuildableRow(rawNewIn.y),
            z: rawNewIn.z,
          };
          writeSorterInPose(store, sorterSlot, newIn, slotRotFlipped);
        }
      }
    }
  }

  // Pass 3a: Polar belt-to-belt world rotation sync (BlueprintUtils.RefreshBuildPreview).
  // Runs completely before Pass 3b so sorters always observe post-sync pole belt orientations.
  if (hasPolarArea && outEdgeByBelt !== null) {
    for (let i = 0; i < records.length; i += 1) {
      const rec = records[i];
      if (rec === undefined || (recordRedirect !== null && recordRedirect[i] !== i)) continue;
      if (areas[rec.areaIndex]?.areaSegments !== 4) continue;
      const s = slotByIndex[i] ?? -1;
      if (s < 0 || (store.kind[s] ?? -1) !== KIND_CODE.ConveyorBelt) continue;
      const outEdge = outEdgeByBelt.get(s);
      if (outEdge !== undefined) {
        const outSlot = slotByIndex[outEdge.toIdx] ?? -1;
        if (outSlot >= 0 && (store.kind[outSlot] ?? -1) === KIND_CODE.ConveyorBelt) {
          if (isPoleWorld(toWorld(readSlotPos(store, s)))) {
            copyBeltWorldRotToPole(store, s, outSlot);
          }
          if (isPoleWorld(toWorld(readSlotPos(store, outSlot)))) {
            copyBeltWorldRotToPole(store, outSlot, s);
          }
        }
      }
    }

    // Pass 3b: Polar belt-to-sorter rotation sync (BlueprintUtils.RefreshBuildPreview).
    for (let i = 0; i < records.length; i += 1) {
      const rec = records[i];
      if (rec === undefined || (recordRedirect !== null && recordRedirect[i] !== i)) continue;
      if (areas[rec.areaIndex]?.areaSegments !== 4) continue;
      const s = slotByIndex[i] ?? -1;
      if (s < 0 || (store.kind[s] ?? -1) !== KIND_CODE.Sorter) continue;
      const inEdge = inEdgeBySorter.get(s);
      if (inEdge !== undefined) {
        const inSlot = slotByIndex[inEdge.fromIdx] ?? -1;
        if (
          inSlot >= 0 &&
          (store.kind[inSlot] ?? -1) === KIND_CODE.ConveyorBelt &&
          isPoleWorld(toWorld(readSlotPos(store, inSlot)))
        ) {
          writeSorterInPose(
            store,
            s,
            readSlotPos(store, s),
            quatMultiply(getBeltWorldRot(store, inSlot), QUAT_Y_90),
          );
        }
      }
      const outEdge = outEdgeBySorter.get(s);
      if (outEdge !== undefined) {
        const outSlot = slotByIndex[outEdge.toIdx] ?? -1;
        if (
          outSlot >= 0 &&
          (store.kind[outSlot] ?? -1) === KIND_CODE.ConveyorBelt &&
          isPoleWorld(toWorld(readSlotPos(store, outSlot)))
        ) {
          writeSorterOutPose(
            store,
            s,
            readSorterEndPos(store, s, "out"),
            quatMultiply(getBeltWorldRot(store, outSlot), QUAT_Y_90),
          );
        }
      }
    }
  }

  for (let i = 0; i < edges.length; i += 1) {
    const edge = edges[i];
    if (edge !== undefined) {
      applyNonStackEdge(store, records, slotByIndex, edge);
    }
  }
}

/**
 * Populates blueprint-owned `outputObjIndex`/`inputObjIndex` link fields on exported records.
 * Each DSP `BlueprintBuilding` owns at most one outgoing and one incoming link slot.
 */
export function exportConnectionsAndStacks(
  store: FactoryStore,
  records: BlueprintBuilding[],
): void {
  for (let slot = 0; slot < store.count; slot += 1) {
    const bottom = store.stackBottomSlot[slot] ?? -1;
    if (bottom >= 0) {
      const rec = records[slot];
      if (rec !== undefined) {
        rec.inputObjIndex = bottom;
        if ((store.kind[slot] ?? 0) === KIND_CODE.LogisticsDistributor) {
          rec.inputFromSlot = 13;
          rec.inputToSlot = 0;
        } else {
          rec.inputFromSlot = 15;
          rec.inputToSlot = 14;
        }
      }
    }
  }

  for (let e = 0; e < store.edgeCount; e += 1) {
    const kind = store.edgeKind[e] ?? 0;
    const fromSlot = store.edgeFromSlot[e] ?? -1;
    const toSlot = store.edgeToSlot[e] ?? -1;
    const fromIdx = store.edgeFromIndex[e] ?? 0;
    const toIdx = store.edgeToIndex[e] ?? 0;
    const offset = store.edgeOffset[e] ?? 0;

    switch (kind) {
      case EDGE_KIND.BeltToBelt: {
        const fromRec = records[fromSlot];
        if (fromRec !== undefined) {
          fromRec.outputObjIndex = toSlot;
          fromRec.outputFromSlot = 0;
          fromRec.outputToSlot = toIdx;
        }
        break;
      }
      case EDGE_KIND.BeltToPort: {
        const fromRec = records[fromSlot];
        if (fromRec !== undefined) {
          fromRec.outputObjIndex = toSlot;
          fromRec.outputFromSlot = 0;
          fromRec.outputToSlot = toIdx;
        }
        break;
      }
      case EDGE_KIND.PortToBelt: {
        const toRec = records[toSlot];
        if (toRec !== undefined) {
          toRec.inputObjIndex = fromSlot;
          toRec.inputFromSlot = fromIdx;
          toRec.inputToSlot = 1;
        }
        break;
      }
      case EDGE_KIND.BeltToSorter: {
        const toRec = records[toSlot];
        if (toRec !== undefined) {
          toRec.inputObjIndex = fromSlot;
          toRec.inputFromSlot = -1;
          toRec.inputToSlot = 1;
          toRec.inputOffset = offset;
        }
        break;
      }
      case EDGE_KIND.SlotToSorter: {
        const toRec = records[toSlot];
        if (toRec !== undefined) {
          toRec.inputObjIndex = fromSlot;
          toRec.inputFromSlot = fromIdx;
          toRec.inputToSlot = 1;
          toRec.inputOffset = 0;
        }
        break;
      }
      case EDGE_KIND.SorterToBelt: {
        const fromRec = records[fromSlot];
        if (fromRec !== undefined) {
          fromRec.outputObjIndex = toSlot;
          fromRec.outputFromSlot = 0;
          fromRec.outputToSlot = -1;
          fromRec.outputOffset = offset;
        }
        break;
      }
      case EDGE_KIND.SorterToSlot: {
        const fromRec = records[fromSlot];
        if (fromRec !== undefined) {
          fromRec.outputObjIndex = toSlot;
          fromRec.outputFromSlot = 0;
          fromRec.outputToSlot = toIdx;
          fromRec.outputOffset = 0;
        }
        break;
      }
    }
  }
}
