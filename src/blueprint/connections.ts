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
 *   (`5.3`), belt-to-port (`16`, or `28` for OilExtractor), sorter-to-belt (`5`), and strict
 *   joint/yaw alignment for stacked buildings (including the mandatory 90-degree yaw offset of
 *   `DepotMkII` stacked onto `BattlefieldAnalysisBase`).
 * - Sorter slot snapping: when importing `SlotToSorter` or `SorterToSlot`, snaps the sorter
 *   endpoint onto the exact computed world-grid slot pose so round-tripped blueprints stay
 *   within DSP's slot-coincidence tolerance.
 */
import type { BlueprintBuilding } from "@dspws/blueprint";
import { computeSlotWorldGridPosition } from "../buildings/connections.js";
import { getStackJointLocal } from "../buildings/stacking.js";
import { BUILDING_SPECS, type BuildingItemId } from "../catalog.js";
import { FactoryError } from "../engine/error.js";
import {
  BUILDING_FLAGS,
  connectEdgeDirect,
  EDGE_KIND,
  type FactoryStore,
  KIND_CODE,
  stackDirect,
} from "../engine/factory-store.js";
import { localOffsetToWorld } from "../math/planet.js";
import { toWorld, type Vector3, vec3DistanceSq } from "../math/vec3.js";
import { invalidBlueprint } from "./settings.js";

const BELT_CONNECTION_MAX_DIST_SQ = Math.fround(5.3);
const PORT_CONNECTION_MAX_DIST_SQ = Math.fround(16);
const OIL_EXTRACTOR_PORT_CONNECTION_MAX_DIST_SQ = Math.fround(28);
const SORTER_BELT_MAX_DIST_SQ = Math.fround(5);
const STACK_POS_TOLERANCE_WORLD_SQ = Math.fround(1e-4);
const STACK_YAW_TOLERANCE_DEG = Math.fround(1e-4);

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

function yawDeltaDegrees(upperYaw: number, lowerYaw: number): number {
  let delta = Math.fround((upperYaw - lowerYaw) % 360);
  if (delta > 180) delta -= 360;
  else if (delta < -180) delta += 360;
  return Math.abs(delta);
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
    (topKind === KIND_CODE.AutomaticPiler && bottomKind === KIND_CODE.AutomaticPiler);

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
  const topYaw = store.yaw[topSlot] ?? 0;
  if (isBattleBaseDepotPair) {
    if (Math.abs(yawDeltaDegrees(topYaw, bottomYaw) - 90) > STACK_YAW_TOLERANCE_DEG) {
      throw invalidBlueprint(
        `Stacked Depot Mk.II (${edge.fromIdx} -> ${edge.toIdx}) must be rotated 90 degrees relative to Battlefield Analysis Base.`,
      );
    }
    // Splitters permit arbitrary yaw differences when stacked in DSP.
  } else if (!isSplitterPair && yawDeltaDegrees(topYaw, bottomYaw) > STACK_YAW_TOLERANCE_DEG) {
    throw invalidBlueprint(
      `Stacked building (${edge.fromIdx} -> ${edge.toIdx}) yaw differs from underlying building.`,
    );
  }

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
    const syncMask = BUILDING_FLAGS.RESEARCH_MODE | BUILDING_FLAGS.FORCE_ACCELERATION;
    if (
      (store.recipeId[topSlot] ?? 0) !== (store.recipeId[bottomSlot] ?? 0) ||
      ((store.flags[topSlot] ?? 0) & syncMask) !== ((store.flags[bottomSlot] ?? 0) & syncMask)
    ) {
      throw invalidBlueprint(
        `Conflicting Lab recipe/mode settings in stack (${edge.fromIdx} -> ${edge.toIdx}).`,
      );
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
      const worldSlot = computeSlotWorldGridPosition(store, fromSlot, edge.fromSlot);
      store.posX[toSlot] = worldSlot.x;
      store.posY[toSlot] = worldSlot.y;
      store.posZ[toSlot] = worldSlot.z;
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
      const worldSlot = computeSlotWorldGridPosition(store, toSlot, edge.toSlot);
      store.endPosX[fromSlot] = worldSlot.x;
      store.endPosY[fromSlot] = worldSlot.y;
      store.endPosZ[fromSlot] = worldSlot.z;
      connectEdgeDirect(store, EDGE_KIND.SorterToSlot, fromSlot, 0, toSlot, edge.toSlot, 0);
    }, `Invalid sorter-to-slot connection (${edge.fromIdx} -> ${edge.toIdx}:${edge.toSlot})`);
    return;
  }

  const fromStride = getPortStride(store, fromSlot);
  if (fromStride > 0 && toKind === KIND_CODE.ConveyorBelt) {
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
 * Deduplicates and restores all native blueprint stacking links (`15 -> 14`) and cargo connections.
 */
export function importConnectionsAndStacks(
  store: FactoryStore,
  records: readonly BlueprintBuilding[],
  slotByIndex: Int32Array,
): void {
  const seen = new Set<string>();
  const stacks: RawNativeEdge[] = [];
  const edges: RawNativeEdge[] = [];

  const enqueue = (fromIdx: number, fromSlot: number, toIdx: number, toSlot: number): void => {
    if (
      !Number.isInteger(fromIdx) ||
      !Number.isInteger(toIdx) ||
      !Number.isInteger(fromSlot) ||
      !Number.isInteger(toSlot) ||
      fromIdx < 0 ||
      fromIdx >= records.length ||
      toIdx < 0 ||
      toIdx >= records.length
    ) {
      throw invalidBlueprint(`Invalid blueprint connection reference (${fromIdx} -> ${toIdx}).`);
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
