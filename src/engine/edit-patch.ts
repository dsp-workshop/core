import { BUILDING_SPECS, type BuildingItemId } from "../generated/catalog.js";
import { type Pose, type Vector3, validateFiniteAngle, validateFiniteVec3 } from "../math/vec3.js";
import { FactoryError, FactoryErrorCode } from "./error.js";
import {
  addBuildingDirect,
  type BuildingAddInput,
  type BuildingSnapshot,
  captureBuildingSnapshot,
  collectEdgeIdsForSlot,
  connectEdgeDirect,
  disconnectEdgeDirect,
  EDGE_KIND,
  type EdgeKind,
  ensureBeltPoolEntry,
  type FactoryStore,
  KIND_CODE,
  recomputeBeltDerivedState,
  removeBuildingSlotDirect,
  requireSlot,
  restoreBuildingSnapshotAtSlot,
  setDerivedAddonBeltLink,
  slotOf,
  stackDirect,
  unstackDirect,
} from "./factory-store.js";

/** Opaque non-empty incremental delta patch produced by {@link runEdit} and {@link applyPatch}. */
export interface FactoryPatch {
  /** Approximate memory footprint of this incremental patch in bytes. */
  readonly byteLength: number;
}

export type DenseNumberField =
  | "itemId"
  | "variant"
  | "posX"
  | "posY"
  | "posZ"
  | "endPosX"
  | "endPosY"
  | "endPosZ"
  | "yaw"
  | "tilt"
  | "flags"
  | "recipeId"
  | "filterId"
  | "beltExplicitYaw";

export type MonitorNumericField =
  | "offset"
  | "targetCargoBytes"
  | "periodTicks"
  | "comparison"
  | "warningTrigger"
  | "speakerTrigger"
  | "passColor"
  | "failColor"
  | "toneId"
  | "volume"
  | "soundPitch"
  | "repeatSound"
  | "soundLength"
  | "warningIconId"
  | "innerFalloff"
  | "outerFalloff"
  | "sandboxMode"
  | "digitalSignalChannel";

type PatchOp =
  | {
      readonly op: "removeBuilding";
      readonly buildingId: number;
      readonly prevNextId: number | null;
    }
  | {
      readonly op: "restoreBuilding";
      readonly snapshot: BuildingSnapshot;
      readonly targetSlot: number;
      readonly nextNextId: number | null;
    }
  | {
      readonly op: "setDenseField";
      readonly buildingId: number;
      readonly field: DenseNumberField;
      readonly value: number;
    }
  | {
      readonly op: "setBeltSignal";
      readonly buildingId: number;
      readonly iconId: number;
      readonly number: number;
    }
  | {
      readonly op: "setSorterPose";
      readonly buildingId: number;
      readonly end: "in" | "out";
      readonly posX: number;
      readonly posY: number;
      readonly posZ: number;
      readonly rotX: number;
      readonly rotY: number;
      readonly rotZ: number;
      readonly rotW: number;
    }
  | {
      readonly op: "setSorterSpan";
      readonly buildingId: number;
      readonly nativeSpan: number;
    }
  | {
      readonly op: "setSplitterPriority";
      readonly buildingId: number;
      readonly priorityInputPort: number;
      readonly priorityOutputPort: number;
      readonly priorityFilterId: number;
      readonly priorityPresets: number;
      readonly priorityFilterPresetId: number;
    }
  | {
      readonly op: "setMonitorField";
      readonly buildingId: number;
      readonly field: MonitorNumericField;
      readonly value: number;
    }
  | {
      readonly op: "setDepotBannedCount";
      readonly buildingId: number;
      readonly bannedCount: number;
    }
  | {
      readonly op: "setDepotCellFilter";
      readonly buildingId: number;
      readonly cellIndex: number;
      readonly filterId: number;
    }
  | {
      readonly op: "setAddonBeltLink";
      readonly addonId: number;
      readonly role: "monitor" | "cargo" | "proliferator";
      readonly beltId: number;
    }
  | {
      readonly op: "connectEdge";
      readonly edgeKind: EdgeKind;
      readonly fromId: number;
      readonly fromIndex: number;
      readonly toId: number;
      readonly toIndex: number;
      readonly offset: number;
      readonly preferredBeltEndpoint: number | undefined;
    }
  | {
      readonly op: "disconnectEdge";
      readonly edgeKind: EdgeKind;
      readonly fromId: number;
      readonly fromIndex: number;
      readonly toId: number;
      readonly toIndex: number;
      readonly offset: number;
      readonly preferredBeltEndpoint: number | undefined;
    }
  | {
      readonly op: "stackLink";
      readonly topId: number;
      readonly bottomId: number;
    }
  | {
      readonly op: "unstackLink";
      readonly topId: number;
      readonly bottomId: number;
    };

interface FactoryPatchData {
  readonly factoryToken: symbol;
  readonly expectedStateVersion: number;
  readonly ops: readonly PatchOp[];
  readonly dirtyGeometry: boolean;
  readonly dirtyTopology: boolean;
}

const PATCH_DATA = new WeakMap<FactoryPatch, FactoryPatchData>();

function estimateOpBytes(op: PatchOp): number {
  switch (op.op) {
    case "removeBuilding":
      return 24;
    case "restoreBuilding":
      return 128 + (op.snapshot.depotCellFilters ? op.snapshot.depotCellFilters.byteLength : 0);
    case "setDenseField":
    case "setMonitorField":
    case "setDepotBannedCount":
    case "setDepotCellFilter":
    case "setSorterSpan":
    case "setAddonBeltLink":
    case "stackLink":
    case "unstackLink":
      return 32;
    case "setBeltSignal":
    case "setSplitterPriority":
      return 48;
    case "setSorterPose":
    case "connectEdge":
    case "disconnectEdge":
      return 64;
  }
}

function estimatePatchBytes(ops: readonly PatchOp[]): number {
  let total = 32;
  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i];
    if (op !== undefined) {
      total += estimateOpBytes(op);
    }
  }
  return total;
}

function readDenseField(store: FactoryStore, slot: number, field: DenseNumberField): number {
  switch (field) {
    case "itemId":
      return store.itemId[slot] ?? 0;
    case "variant":
      return store.variant[slot] ?? 0;
    case "posX":
      return store.posX[slot] ?? 0;
    case "posY":
      return store.posY[slot] ?? 0;
    case "posZ":
      return store.posZ[slot] ?? 0;
    case "endPosX":
      return store.endPosX[slot] ?? 0;
    case "endPosY":
      return store.endPosY[slot] ?? 0;
    case "endPosZ":
      return store.endPosZ[slot] ?? 0;
    case "yaw":
      return store.yaw[slot] ?? 0;
    case "tilt":
      return store.tilt[slot] ?? 0;
    case "flags":
      return store.flags[slot] ?? 0;
    case "recipeId":
      return store.recipeId[slot] ?? 0;
    case "filterId":
      return store.filterId[slot] ?? 0;
    case "beltExplicitYaw":
      return store.beltExplicitYaw[slot] ?? Number.NaN;
  }
}

function writeDenseField(
  store: FactoryStore,
  slot: number,
  field: DenseNumberField,
  value: number,
): void {
  switch (field) {
    case "itemId":
      store.itemId[slot] = value;
      return;
    case "variant":
      store.variant[slot] = value;
      return;
    case "posX":
      store.posX[slot] = value;
      return;
    case "posY":
      store.posY[slot] = value;
      return;
    case "posZ":
      store.posZ[slot] = value;
      return;
    case "endPosX":
      store.endPosX[slot] = value;
      return;
    case "endPosY":
      store.endPosY[slot] = value;
      return;
    case "endPosZ":
      store.endPosZ[slot] = value;
      return;
    case "yaw":
      store.yaw[slot] = value;
      return;
    case "tilt":
      store.tilt[slot] = value;
      return;
    case "flags":
      store.flags[slot] = value;
      return;
    case "recipeId":
      store.recipeId[slot] = value;
      return;
    case "filterId":
      store.filterId[slot] = value;
      return;
    case "beltExplicitYaw":
      store.beltExplicitYaw[slot] = value;
      return;
  }
}

function readMonitorField(store: FactoryStore, mIdx: number, field: MonitorNumericField): number {
  const mp = store.monitorPool;
  switch (field) {
    case "offset":
      return mp.offset[mIdx] ?? 0;
    case "targetCargoBytes":
      return mp.targetCargoBytes[mIdx] ?? 0;
    case "periodTicks":
      return mp.periodTicks[mIdx] ?? 360;
    case "comparison":
      return mp.comparison[mIdx] ?? 5;
    case "warningTrigger":
      return mp.warningTrigger[mIdx] ?? 0;
    case "speakerTrigger":
      return mp.speakerTrigger[mIdx] ?? 0;
    case "passColor":
      return mp.passColor[mIdx] ?? 113;
    case "failColor":
      return mp.failColor[mIdx] ?? 13;
    case "toneId":
      return mp.toneId[mIdx] ?? 20;
    case "volume":
      return mp.volume[mIdx] ?? 80;
    case "soundPitch":
      return mp.soundPitch[mIdx] ?? 35;
    case "repeatSound":
      return mp.repeatSound[mIdx] ?? 1;
    case "soundLength":
      return mp.soundLength[mIdx] ?? 40000;
    case "warningIconId":
      return mp.warningIconId[mIdx] ?? 402;
    case "innerFalloff":
      return mp.innerFalloff[mIdx] ?? 240;
    case "outerFalloff":
      return mp.outerFalloff[mIdx] ?? 720;
    case "sandboxMode":
      return mp.sandboxMode[mIdx] ?? 0;
    case "digitalSignalChannel":
      return mp.digitalSignalChannel[mIdx] ?? 0;
  }
}

function writeMonitorField(
  store: FactoryStore,
  mIdx: number,
  field: MonitorNumericField,
  value: number,
): void {
  const mp = store.monitorPool;
  switch (field) {
    case "offset":
      mp.offset[mIdx] = value;
      return;
    case "targetCargoBytes":
      mp.targetCargoBytes[mIdx] = value;
      return;
    case "periodTicks":
      mp.periodTicks[mIdx] = value;
      return;
    case "comparison":
      mp.comparison[mIdx] = value;
      return;
    case "warningTrigger":
      mp.warningTrigger[mIdx] = value;
      return;
    case "speakerTrigger":
      mp.speakerTrigger[mIdx] = value;
      return;
    case "passColor":
      mp.passColor[mIdx] = value;
      return;
    case "failColor":
      mp.failColor[mIdx] = value;
      return;
    case "toneId":
      mp.toneId[mIdx] = value;
      return;
    case "volume":
      mp.volume[mIdx] = value;
      return;
    case "soundPitch":
      mp.soundPitch[mIdx] = value;
      return;
    case "repeatSound":
      mp.repeatSound[mIdx] = value;
      return;
    case "soundLength":
      mp.soundLength[mIdx] = value;
      return;
    case "warningIconId":
      mp.warningIconId[mIdx] = value;
      return;
    case "innerFalloff":
      mp.innerFalloff[mIdx] = value;
      return;
    case "outerFalloff":
      mp.outerFalloff[mIdx] = value;
      return;
    case "sandboxMode":
      mp.sandboxMode[mIdx] = value;
      return;
    case "digitalSignalChannel":
      mp.digitalSignalChannel[mIdx] = value;
      return;
  }
}

function findEdgeId(
  store: FactoryStore,
  edgeKind: EdgeKind,
  fromSlot: number,
  fromIndex: number,
  toSlot: number,
  toIndex: number,
): number {
  for (let i = 0; i < store.edgeCount; i += 1) {
    if (
      store.edgeKind[i] === edgeKind &&
      store.edgeFromSlot[i] === fromSlot &&
      store.edgeToSlot[i] === toSlot &&
      store.edgeFromIndex[i] === fromIndex &&
      store.edgeToIndex[i] === toIndex
    ) {
      return i;
    }
  }
  return -1;
}

function applyOp(
  store: FactoryStore,
  op: PatchOp,
  inverseOut: PatchOp[] | null,
  removedIdsOut?: number[],
): void {
  switch (op.op) {
    case "removeBuilding": {
      const slot = requireSlot(store, op.buildingId);
      if (inverseOut !== null) {
        const snapshot = captureBuildingSnapshot(store, slot);
        const curNextId = store.nextId;
        inverseOut.push({
          op: "restoreBuilding",
          snapshot,
          targetSlot: slot,
          nextNextId: op.prevNextId !== null ? curNextId : null,
        });
      }
      removeBuildingSlotDirect(store, slot);
      if (removedIdsOut !== undefined) {
        removedIdsOut.push(op.buildingId);
      }
      if (op.prevNextId !== null) {
        store.nextId = op.prevNextId;
      }
      return;
    }

    case "restoreBuilding": {
      const curNextId = store.nextId;
      if (inverseOut !== null) {
        inverseOut.push({
          op: "removeBuilding",
          buildingId: op.snapshot.buildingId,
          prevNextId: op.nextNextId !== null ? curNextId : null,
        });
      }
      restoreBuildingSnapshotAtSlot(store, op.snapshot, op.targetSlot);
      if (op.nextNextId !== null) {
        store.nextId = op.nextNextId;
      } else if (store.nextId <= op.snapshot.buildingId) {
        store.nextId = op.snapshot.buildingId + 1;
      }
      return;
    }

    case "setDenseField": {
      const slot = requireSlot(store, op.buildingId);
      const prev = readDenseField(store, slot, op.field);
      if (inverseOut !== null) {
        inverseOut.push({
          op: "setDenseField",
          buildingId: op.buildingId,
          field: op.field,
          value: prev,
        });
      }
      writeDenseField(store, slot, op.field, op.value);
      if ((store.kind[slot] ?? 0) === KIND_CODE.ConveyorBelt) {
        if (
          op.field === "posX" ||
          op.field === "posY" ||
          op.field === "posZ" ||
          op.field === "tilt" ||
          op.field === "beltExplicitYaw"
        ) {
          recomputeBeltDerivedState(store, slot);
          const outSlot = store.beltOutSlot[slot] ?? -1;
          if (outSlot >= 0) {
            recomputeBeltDerivedState(store, outSlot);
          }
        }
      }
      return;
    }

    case "setBeltSignal": {
      const slot = requireSlot(store, op.buildingId);
      const existingIdx = store.sparseIndex[slot] ?? -1;
      const prevIcon = existingIdx >= 0 ? (store.beltPool.signalIconId[existingIdx] ?? 0) : 0;
      const prevNum = existingIdx >= 0 ? (store.beltPool.signalNumber[existingIdx] ?? 0) : 0;
      if (inverseOut !== null) {
        inverseOut.push({
          op: "setBeltSignal",
          buildingId: op.buildingId,
          iconId: prevIcon,
          number: prevNum,
        });
      }
      if (op.iconId === 0) {
        if (existingIdx >= 0) {
          store.beltPool.signalIconId[existingIdx] = 0;
          store.beltPool.signalNumber[existingIdx] = 0;
        }
      } else {
        const bIdx = ensureBeltPoolEntry(store, slot);
        store.beltPool.signalIconId[bIdx] = op.iconId;
        store.beltPool.signalNumber[bIdx] = op.number;
      }
      return;
    }

    case "setSorterPose": {
      const slot = requireSlot(store, op.buildingId);
      const sIdx = store.sparseIndex[slot] ?? -1;
      if (sIdx < 0) {
        throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Sorter state missing.");
      }
      const sp = store.sorterPool;
      if (inverseOut !== null) {
        inverseOut.push({
          op: "setSorterPose",
          buildingId: op.buildingId,
          end: op.end,
          posX: op.end === "in" ? (store.posX[slot] ?? 0) : (store.endPosX[slot] ?? 0),
          posY: op.end === "in" ? (store.posY[slot] ?? 0) : (store.endPosY[slot] ?? 0),
          posZ: op.end === "in" ? (store.posZ[slot] ?? 0) : (store.endPosZ[slot] ?? 0),
          rotX: op.end === "in" ? (sp.inRotX[sIdx] ?? 0) : (sp.outRotX[sIdx] ?? 0),
          rotY: op.end === "in" ? (sp.inRotY[sIdx] ?? 0) : (sp.outRotY[sIdx] ?? 0),
          rotZ: op.end === "in" ? (sp.inRotZ[sIdx] ?? 0) : (sp.outRotZ[sIdx] ?? 0),
          rotW: op.end === "in" ? (sp.inRotW[sIdx] ?? 1) : (sp.outRotW[sIdx] ?? 1),
        });
      }
      if (op.end === "in") {
        store.posX[slot] = op.posX;
        store.posY[slot] = op.posY;
        store.posZ[slot] = op.posZ;
        sp.inRotX[sIdx] = op.rotX;
        sp.inRotY[sIdx] = op.rotY;
        sp.inRotZ[sIdx] = op.rotZ;
        sp.inRotW[sIdx] = op.rotW;
      } else {
        store.endPosX[slot] = op.posX;
        store.endPosY[slot] = op.posY;
        store.endPosZ[slot] = op.posZ;
        sp.outRotX[sIdx] = op.rotX;
        sp.outRotY[sIdx] = op.rotY;
        sp.outRotZ[sIdx] = op.rotZ;
        sp.outRotW[sIdx] = op.rotW;
      }
      return;
    }

    case "setSorterSpan": {
      const slot = requireSlot(store, op.buildingId);
      const sIdx = store.sparseIndex[slot] ?? -1;
      if (sIdx < 0) return;
      if (inverseOut !== null) {
        inverseOut.push({
          op: "setSorterSpan",
          buildingId: op.buildingId,
          nativeSpan: store.sorterPool.nativeSpan[sIdx] ?? 0,
        });
      }
      store.sorterPool.nativeSpan[sIdx] = op.nativeSpan;
      return;
    }

    case "setSplitterPriority": {
      const slot = requireSlot(store, op.buildingId);
      const sIdx = store.sparseIndex[slot] ?? -1;
      if (sIdx < 0) return;
      const sp = store.splitterPool;
      if (inverseOut !== null) {
        inverseOut.push({
          op: "setSplitterPriority",
          buildingId: op.buildingId,
          priorityInputPort: sp.priorityInputPort[sIdx] ?? -1,
          priorityOutputPort: sp.priorityOutputPort[sIdx] ?? -1,
          priorityFilterId: store.filterId[slot] ?? 0,
          priorityPresets: sp.priorityPresets[sIdx] ?? 0,
          priorityFilterPresetId: sp.priorityFilterPresetId[sIdx] ?? 0,
        });
      }
      sp.priorityInputPort[sIdx] = op.priorityInputPort;
      sp.priorityOutputPort[sIdx] = op.priorityOutputPort;
      store.filterId[slot] = op.priorityFilterId;
      sp.priorityPresets[sIdx] = op.priorityPresets;
      sp.priorityFilterPresetId[sIdx] = op.priorityFilterPresetId;
      return;
    }

    case "setMonitorField": {
      const slot = requireSlot(store, op.buildingId);
      const mIdx = store.sparseIndex[slot] ?? -1;
      if (mIdx < 0) return;
      if (inverseOut !== null) {
        inverseOut.push({
          op: "setMonitorField",
          buildingId: op.buildingId,
          field: op.field,
          value: readMonitorField(store, mIdx, op.field),
        });
      }
      writeMonitorField(store, mIdx, op.field, op.value);
      return;
    }

    case "setDepotBannedCount": {
      const slot = requireSlot(store, op.buildingId);
      const dIdx = store.sparseIndex[slot] ?? -1;
      if (dIdx < 0) return;
      if (inverseOut !== null) {
        inverseOut.push({
          op: "setDepotBannedCount",
          buildingId: op.buildingId,
          bannedCount: store.depotPool.bannedCount[dIdx] ?? 0,
        });
      }
      store.depotPool.bannedCount[dIdx] = op.bannedCount;
      return;
    }

    case "setDepotCellFilter": {
      const slot = requireSlot(store, op.buildingId);
      const dIdx = store.sparseIndex[slot] ?? -1;
      if (dIdx < 0) return;
      const offset = dIdx * 60 + op.cellIndex;
      if (inverseOut !== null) {
        inverseOut.push({
          op: "setDepotCellFilter",
          buildingId: op.buildingId,
          cellIndex: op.cellIndex,
          filterId: store.depotPool.cellFilters[offset] ?? 0,
        });
      }
      store.depotPool.cellFilters[offset] = op.filterId;
      return;
    }

    case "setAddonBeltLink": {
      const addonSlot = requireSlot(store, op.addonId);
      const beltSlot = op.beltId > 0 ? requireSlot(store, op.beltId) : -1;
      if (inverseOut !== null) {
        let prevBeltSlot = -1;
        const sIdx = store.sparseIndex[addonSlot] ?? -1;
        if (sIdx >= 0) {
          if (op.role === "monitor") {
            prevBeltSlot = store.monitorPool.targetBeltSlot[sIdx] ?? -1;
          } else if (op.role === "cargo") {
            prevBeltSlot = store.sprayCoaterPool.cargoBeltSlot[sIdx] ?? -1;
          } else {
            prevBeltSlot = store.sprayCoaterPool.proliferatorBeltSlot[sIdx] ?? -1;
          }
        }
        const prevBeltId = prevBeltSlot >= 0 ? (store.buildingId[prevBeltSlot] ?? 0) : 0;
        inverseOut.push({
          op: "setAddonBeltLink",
          addonId: op.addonId,
          role: op.role,
          beltId: prevBeltId,
        });
      }
      setDerivedAddonBeltLink(store, addonSlot, op.role, beltSlot);
      return;
    }

    case "connectEdge": {
      const fromSlot = requireSlot(store, op.fromId);
      const toSlot = requireSlot(store, op.toId);
      const res = connectEdgeDirect(
        store,
        op.edgeKind,
        fromSlot,
        op.fromIndex,
        toSlot,
        op.toIndex,
        op.offset,
        op.preferredBeltEndpoint,
      );
      if (inverseOut !== null) {
        let preferred: number | undefined;
        if (op.edgeKind === EDGE_KIND.BeltToBelt || op.edgeKind === EDGE_KIND.SorterToBelt) {
          preferred = res.toIndex;
        } else if (op.edgeKind === EDGE_KIND.BeltToSorter) {
          preferred = res.fromIndex;
        }
        inverseOut.push({
          op: "disconnectEdge",
          edgeKind: op.edgeKind,
          fromId: op.fromId,
          fromIndex: res.fromIndex,
          toId: op.toId,
          toIndex: res.toIndex,
          offset: op.offset,
          preferredBeltEndpoint: preferred,
        });
      }
      return;
    }

    case "disconnectEdge": {
      const fromSlot = requireSlot(store, op.fromId);
      const toSlot = requireSlot(store, op.toId);
      const edgeId = findEdgeId(store, op.edgeKind, fromSlot, op.fromIndex, toSlot, op.toIndex);
      if (edgeId < 0) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_PATCH,
          "Edge referenced by patch no longer exists.",
        );
      }
      if (inverseOut !== null) {
        inverseOut.push({
          op: "connectEdge",
          edgeKind: op.edgeKind,
          fromId: op.fromId,
          fromIndex: op.fromIndex,
          toId: op.toId,
          toIndex: op.toIndex,
          offset: op.offset,
          preferredBeltEndpoint: op.preferredBeltEndpoint,
        });
      }
      disconnectEdgeDirect(store, edgeId);
      return;
    }

    case "stackLink": {
      const topSlot = requireSlot(store, op.topId);
      const bottomSlot = requireSlot(store, op.bottomId);
      if (inverseOut !== null) {
        inverseOut.push({
          op: "unstackLink",
          topId: op.topId,
          bottomId: op.bottomId,
        });
      }
      store.stackBottomSlot[topSlot] = bottomSlot;
      store.stackTopSlot[bottomSlot] = topSlot;
      return;
    }

    case "unstackLink": {
      const topSlot = requireSlot(store, op.topId);
      const bottomSlot = requireSlot(store, op.bottomId);
      if (inverseOut !== null) {
        inverseOut.push({
          op: "stackLink",
          topId: op.topId,
          bottomId: op.bottomId,
        });
      }
      if (store.stackBottomSlot[topSlot] === bottomSlot) {
        store.stackBottomSlot[topSlot] = -1;
      }
      if (store.stackTopSlot[bottomSlot] === topSlot) {
        store.stackTopSlot[bottomSlot] = -1;
      }
      return;
    }
  }
}

/**
 * Low-level scoped mutable edit session wrapping a {@link FactoryStore}.
 * Records reversible LIFO `PatchOp` entries for every mutation and supports full rollback.
 */
export class EditSession {
  readonly store: FactoryStore;
  readonly undoOps: PatchOp[] = [];
  readonly removedIds: number[] = [];
  closed = false;
  dirtyGeometry = false;
  dirtyTopology = false;

  constructor(store: FactoryStore) {
    this.store = store;
  }

  assertOpen(): void {
    if (this.closed) {
      throw new FactoryError(
        FactoryErrorCode.DRAFT_CLOSED,
        "Cannot mutate a factory after its edit session has closed.",
      );
    }
  }

  add(options: BuildingAddInput): { readonly slot: number; readonly id: number } {
    this.assertOpen();
    const prevNextId = this.store.nextId;
    const result = addBuildingDirect(this.store, options);
    this.undoOps.push({
      op: "removeBuilding",
      buildingId: result.id,
      prevNextId,
    });
    this.dirtyGeometry = true;
    this.dirtyTopology = true;
    return result;
  }

  remove(buildingId: number): boolean {
    this.assertOpen();
    const slot = slotOf(this.store, buildingId);
    if (slot < 0) {
      return false;
    }

    // Validate before touching derived addon links so failure leaves zero side effects
    if (
      (this.store.stackBottomSlot[slot] ?? -1) >= 0 ||
      (this.store.stackTopSlot[slot] ?? -1) >= 0
    ) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_STATE,
        "Unstack the building before removing it.",
      );
    }
    if (
      (this.store.kind[slot] ?? 0) === KIND_CODE.ConveyorBelt &&
      ((this.store.beltOutSlot[slot] ?? -1) >= 0 ||
        ((this.store.sparseIndex[slot] ?? -1) >= 0 &&
          this.store.beltPool.occupiedEndpoints[this.store.sparseIndex[slot] ?? 0] !== 0))
    ) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_STATE,
        "Disconnect all explicit connections before removing the building.",
      );
    }
    if (collectEdgeIdsForSlot(this.store, slot).length > 0) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_STATE,
        "Disconnect all explicit connections before removing the building.",
      );
    }

    this.recordDerivedAddonsCleared(slot);
    const snapshot = captureBuildingSnapshot(this.store, slot);
    removeBuildingSlotDirect(this.store, slot);
    this.removedIds.push(buildingId);
    this.undoOps.push({
      op: "restoreBuilding",
      snapshot,
      targetSlot: slot,
      nextNextId: null,
    });
    this.dirtyGeometry = true;
    this.dirtyTopology = true;
    return true;
  }

  private recordDerivedAddonsCleared(slot: number): void {
    const kindCode = this.store.kind[slot] ?? 0;
    const sIdx = this.store.sparseIndex[slot] ?? -1;
    if (sIdx < 0) return;

    if (kindCode === KIND_CODE.ConveyorBelt) {
      const aux = this.store.beltPool.aux[sIdx];
      if (!aux) return;
      const beltId = this.store.buildingId[slot] ?? 0;
      for (const monSlot of aux.trafficMonitorSlots) {
        const monId = this.store.buildingId[monSlot] ?? 0;
        this.undoOps.push({
          op: "setAddonBeltLink",
          addonId: monId,
          role: "monitor",
          beltId,
        });
      }
      for (const scSlot of aux.cargoSprayCoaterSlots) {
        const scId = this.store.buildingId[scSlot] ?? 0;
        this.undoOps.push({
          op: "setAddonBeltLink",
          addonId: scId,
          role: "cargo",
          beltId,
        });
      }
      for (const scSlot of aux.proliferatorSprayCoaterSlots) {
        const scId = this.store.buildingId[scSlot] ?? 0;
        this.undoOps.push({
          op: "setAddonBeltLink",
          addonId: scId,
          role: "proliferator",
          beltId,
        });
      }
      return;
    }

    if (kindCode === KIND_CODE.TrafficMonitor) {
      const beltSlot = this.store.monitorPool.targetBeltSlot[sIdx] ?? -1;
      if (beltSlot >= 0) {
        this.undoOps.push({
          op: "setAddonBeltLink",
          addonId: this.store.buildingId[slot] ?? 0,
          role: "monitor",
          beltId: this.store.buildingId[beltSlot] ?? 0,
        });
      }
      return;
    }

    if (kindCode === KIND_CODE.SprayCoater) {
      const cargoBelt = this.store.sprayCoaterPool.cargoBeltSlot[sIdx] ?? -1;
      if (cargoBelt >= 0) {
        this.undoOps.push({
          op: "setAddonBeltLink",
          addonId: this.store.buildingId[slot] ?? 0,
          role: "cargo",
          beltId: this.store.buildingId[cargoBelt] ?? 0,
        });
      }
      const prolifBelt = this.store.sprayCoaterPool.proliferatorBeltSlot[sIdx] ?? -1;
      if (prolifBelt >= 0) {
        this.undoOps.push({
          op: "setAddonBeltLink",
          addonId: this.store.buildingId[slot] ?? 0,
          role: "proliferator",
          beltId: this.store.buildingId[prolifBelt] ?? 0,
        });
      }
    }
  }

  setDenseField(
    buildingId: number,
    field: DenseNumberField,
    nextValue: number,
    markGeometry = false,
  ): void {
    this.assertOpen();
    const slot = requireSlot(this.store, buildingId);
    const prev = readDenseField(this.store, slot, field);
    if (Object.is(prev, nextValue)) {
      return;
    }
    this.undoOps.push({
      op: "setDenseField",
      buildingId,
      field,
      value: prev,
    });
    writeDenseField(this.store, slot, field, nextValue);
    if (markGeometry) {
      this.dirtyGeometry = true;
    }
  }

  setBeltSignal(buildingId: number, iconId: number, valueNumber: number): void {
    this.assertOpen();
    const slot = requireSlot(this.store, buildingId);
    if ((this.store.kind[slot] ?? 0) !== KIND_CODE.ConveyorBelt) {
      throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Building is not a conveyor belt.");
    }
    const existingIdx = this.store.sparseIndex[slot] ?? -1;
    const prevIcon = existingIdx >= 0 ? (this.store.beltPool.signalIconId[existingIdx] ?? 0) : 0;
    const prevNum = existingIdx >= 0 ? (this.store.beltPool.signalNumber[existingIdx] ?? 0) : 0;
    const normNum = iconId === 0 ? 0 : validateFiniteAngle(valueNumber, "signal.number");
    if (prevIcon === iconId && Object.is(prevNum, normNum)) {
      return;
    }
    this.undoOps.push({
      op: "setBeltSignal",
      buildingId,
      iconId: prevIcon,
      number: prevNum,
    });
    if (iconId === 0) {
      if (existingIdx >= 0) {
        this.store.beltPool.signalIconId[existingIdx] = 0;
        this.store.beltPool.signalNumber[existingIdx] = 0;
      }
    } else {
      const bIdx = ensureBeltPoolEntry(this.store, slot);
      this.store.beltPool.signalIconId[bIdx] = iconId;
      this.store.beltPool.signalNumber[bIdx] = normNum;
    }
  }

  setBeltPosition(buildingId: number, position: Vector3): void {
    this.assertOpen();
    const slot = requireSlot(this.store, buildingId);
    const pos = validateFiniteVec3(position, "position");
    this.setDenseField(buildingId, "posX", pos.x, true);
    this.setDenseField(buildingId, "posY", pos.y, true);
    this.setDenseField(buildingId, "posZ", pos.z, true);
    this.setDenseField(buildingId, "endPosX", pos.x, true);
    this.setDenseField(buildingId, "endPosY", pos.y, true);
    this.setDenseField(buildingId, "endPosZ", pos.z, true);
    if ((this.store.kind[slot] ?? 0) === KIND_CODE.ConveyorBelt) {
      const prevYaw = this.store.yaw[slot] ?? 0;
      if (recomputeBeltDerivedState(this.store, slot)) {
        this.undoOps.push({
          op: "setDenseField",
          buildingId,
          field: "yaw",
          value: prevYaw,
        });
        this.dirtyGeometry = true;
      }
    }
  }

  setSorterPose(buildingId: number, end: "in" | "out", pose: Pose): void {
    this.assertOpen();
    const slot = requireSlot(this.store, buildingId);
    if ((this.store.kind[slot] ?? 0) !== KIND_CODE.Sorter) {
      throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Building is not a sorter.");
    }
    const sIdx = this.store.sparseIndex[slot] ?? -1;
    const sp = this.store.sorterPool;
    const curPx = end === "in" ? (this.store.posX[slot] ?? 0) : (this.store.endPosX[slot] ?? 0);
    const curPy = end === "in" ? (this.store.posY[slot] ?? 0) : (this.store.endPosY[slot] ?? 0);
    const curPz = end === "in" ? (this.store.posZ[slot] ?? 0) : (this.store.endPosZ[slot] ?? 0);
    const curRx = end === "in" ? (sp.inRotX[sIdx] ?? 0) : (sp.outRotX[sIdx] ?? 0);
    const curRy = end === "in" ? (sp.inRotY[sIdx] ?? 0) : (sp.outRotY[sIdx] ?? 0);
    const curRz = end === "in" ? (sp.inRotZ[sIdx] ?? 0) : (sp.outRotZ[sIdx] ?? 0);
    const curRw = end === "in" ? (sp.inRotW[sIdx] ?? 1) : (sp.outRotW[sIdx] ?? 1);
    if (
      Object.is(curPx, pose.position.x) &&
      Object.is(curPy, pose.position.y) &&
      Object.is(curPz, pose.position.z) &&
      Object.is(curRx, pose.rotation.x) &&
      Object.is(curRy, pose.rotation.y) &&
      Object.is(curRz, pose.rotation.z) &&
      Object.is(curRw, pose.rotation.w)
    ) {
      return;
    }
    this.undoOps.push({
      op: "setSorterPose",
      buildingId,
      end,
      posX: curPx,
      posY: curPy,
      posZ: curPz,
      rotX: curRx,
      rotY: curRy,
      rotZ: curRz,
      rotW: curRw,
    });
    if (end === "in") {
      this.store.posX[slot] = pose.position.x;
      this.store.posY[slot] = pose.position.y;
      this.store.posZ[slot] = pose.position.z;
      sp.inRotX[sIdx] = pose.rotation.x;
      sp.inRotY[sIdx] = pose.rotation.y;
      sp.inRotZ[sIdx] = pose.rotation.z;
      sp.inRotW[sIdx] = pose.rotation.w;
    } else {
      this.store.endPosX[slot] = pose.position.x;
      this.store.endPosY[slot] = pose.position.y;
      this.store.endPosZ[slot] = pose.position.z;
      sp.outRotX[sIdx] = pose.rotation.x;
      sp.outRotY[sIdx] = pose.rotation.y;
      sp.outRotZ[sIdx] = pose.rotation.z;
      sp.outRotW[sIdx] = pose.rotation.w;
    }
    this.dirtyGeometry = true;
  }

  setSplitterPriority(
    buildingId: number,
    next: {
      readonly priorityInputPort: number;
      readonly priorityOutputPort: number;
      readonly priorityFilterId: number;
      readonly priorityPresets: number;
      readonly priorityFilterPresetId: number;
    },
  ): void {
    this.assertOpen();
    const slot = requireSlot(this.store, buildingId);
    if ((this.store.kind[slot] ?? 0) !== KIND_CODE.Splitter) {
      throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Building is not a splitter.");
    }
    const sIdx = this.store.sparseIndex[slot] ?? -1;
    const sp = this.store.splitterPool;
    const curIn = sp.priorityInputPort[sIdx] ?? -1;
    const curOut = sp.priorityOutputPort[sIdx] ?? -1;
    const curFilter = this.store.filterId[slot] ?? 0;
    const curPresets = sp.priorityPresets[sIdx] ?? 0;
    const curPresetFilter = sp.priorityFilterPresetId[sIdx] ?? 0;
    if (
      curIn === next.priorityInputPort &&
      curOut === next.priorityOutputPort &&
      curFilter === next.priorityFilterId &&
      curPresets === next.priorityPresets &&
      curPresetFilter === next.priorityFilterPresetId
    ) {
      return;
    }
    this.undoOps.push({
      op: "setSplitterPriority",
      buildingId,
      priorityInputPort: curIn,
      priorityOutputPort: curOut,
      priorityFilterId: curFilter,
      priorityPresets: curPresets,
      priorityFilterPresetId: curPresetFilter,
    });
    sp.priorityInputPort[sIdx] = next.priorityInputPort;
    sp.priorityOutputPort[sIdx] = next.priorityOutputPort;
    this.store.filterId[slot] = next.priorityFilterId;
    sp.priorityPresets[sIdx] = next.priorityPresets;
    sp.priorityFilterPresetId[sIdx] = next.priorityFilterPresetId;
  }

  setMonitorField(buildingId: number, field: MonitorNumericField, nextValue: number): void {
    this.assertOpen();
    const slot = requireSlot(this.store, buildingId);
    if ((this.store.kind[slot] ?? 0) !== KIND_CODE.TrafficMonitor) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_ARGUMENT,
        "Building is not a traffic monitor.",
      );
    }
    const mIdx = this.store.sparseIndex[slot] ?? -1;
    const prev = readMonitorField(this.store, mIdx, field);
    if (Object.is(prev, nextValue)) {
      return;
    }
    this.undoOps.push({
      op: "setMonitorField",
      buildingId,
      field,
      value: prev,
    });
    writeMonitorField(this.store, mIdx, field, nextValue);
  }

  setDepotBannedCount(buildingId: number, bannedCount: number): void {
    this.assertOpen();
    const slot = requireSlot(this.store, buildingId);
    const kindCode = this.store.kind[slot] ?? 0;
    if (kindCode !== KIND_CODE.DepotMkI && kindCode !== KIND_CODE.DepotMkII) {
      throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Building is not a storage depot.");
    }
    const dIdx = this.store.sparseIndex[slot] ?? -1;
    const cellCount = this.store.depotPool.cellCount[dIdx] ?? 30;
    if (!Number.isInteger(bannedCount) || bannedCount < 0 || bannedCount > cellCount) {
      throw new FactoryError(
        FactoryErrorCode.OUT_OF_RANGE,
        `bannedCount ${bannedCount} out of range [0..${cellCount}].`,
      );
    }
    const prev = this.store.depotPool.bannedCount[dIdx] ?? 0;
    if (prev === bannedCount) {
      return;
    }
    this.undoOps.push({
      op: "setDepotBannedCount",
      buildingId,
      bannedCount: prev,
    });
    this.store.depotPool.bannedCount[dIdx] = bannedCount;
  }

  setDepotCellFilter(buildingId: number, cellIndex: number, filterId: number): void {
    this.assertOpen();
    const slot = requireSlot(this.store, buildingId);
    const kindCode = this.store.kind[slot] ?? 0;
    if (kindCode !== KIND_CODE.DepotMkI && kindCode !== KIND_CODE.DepotMkII) {
      throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Building is not a storage depot.");
    }
    const dIdx = this.store.sparseIndex[slot] ?? -1;
    const cellCount = this.store.depotPool.cellCount[dIdx] ?? 30;
    if (!Number.isInteger(cellIndex) || cellIndex < 0 || cellIndex >= cellCount) {
      throw new FactoryError(
        FactoryErrorCode.OUT_OF_RANGE,
        `Cell index ${cellIndex} out of range [0..${cellCount - 1}].`,
      );
    }
    const off = dIdx * 60 + cellIndex;
    const prev = this.store.depotPool.cellFilters[off] ?? 0;
    if (prev === filterId) {
      return;
    }
    this.undoOps.push({
      op: "setDepotCellFilter",
      buildingId,
      cellIndex,
      filterId: prev,
    });
    this.store.depotPool.cellFilters[off] = filterId;
  }

  setAddonBeltLink(
    addonId: number,
    role: "monitor" | "cargo" | "proliferator",
    beltId: number,
  ): void {
    this.assertOpen();
    const addonSlot = requireSlot(this.store, addonId);
    const beltSlot = beltId > 0 ? requireSlot(this.store, beltId) : -1;
    const sIdx = this.store.sparseIndex[addonSlot] ?? -1;
    if (sIdx < 0) return;

    let prevBeltSlot = -1;
    if (role === "monitor") {
      prevBeltSlot = this.store.monitorPool.targetBeltSlot[sIdx] ?? -1;
    } else if (role === "cargo") {
      prevBeltSlot = this.store.sprayCoaterPool.cargoBeltSlot[sIdx] ?? -1;
    } else {
      prevBeltSlot = this.store.sprayCoaterPool.proliferatorBeltSlot[sIdx] ?? -1;
    }
    if (prevBeltSlot === beltSlot) {
      return;
    }
    const prevBeltId = prevBeltSlot >= 0 ? (this.store.buildingId[prevBeltSlot] ?? 0) : 0;
    this.undoOps.push({
      op: "setAddonBeltLink",
      addonId,
      role,
      beltId: prevBeltId,
    });
    setDerivedAddonBeltLink(this.store, addonSlot, role, beltSlot);
  }

  connect(
    edgeKind: EdgeKind,
    fromId: number,
    fromIndex: number,
    toId: number,
    toIndex: number,
    offset = 0,
  ): void {
    this.assertOpen();
    const fromSlot = requireSlot(this.store, fromId);
    const toSlot = requireSlot(this.store, toId);

    // Check idempotency when connecting already identically connected pair
    if (edgeKind === EDGE_KIND.BeltToBelt) {
      if (this.store.beltOutSlot[fromSlot] === toSlot) return;
    }

    const splitterSnapshot = this.captureSplitterPrioritySnapshotIfPort(edgeKind, fromSlot, toSlot);

    const res = connectEdgeDirect(
      this.store,
      edgeKind,
      fromSlot,
      fromIndex,
      toSlot,
      toIndex,
      offset,
    );
    let preferred: number | undefined;
    if (edgeKind === EDGE_KIND.BeltToBelt || edgeKind === EDGE_KIND.SorterToBelt) {
      preferred = res.toIndex;
    } else if (edgeKind === EDGE_KIND.BeltToSorter) {
      preferred = res.fromIndex;
    }
    this.undoOps.push({
      op: "disconnectEdge",
      edgeKind,
      fromId,
      fromIndex: res.fromIndex,
      toId,
      toIndex: res.toIndex,
      offset,
      preferredBeltEndpoint: preferred,
    });

    if (splitterSnapshot !== null) {
      this.undoOps.push(splitterSnapshot);
    }
    if (res.yawChanged) {
      this.dirtyGeometry = true;
    }
    this.dirtyTopology = true;
  }

  disconnect(
    edgeKind: EdgeKind,
    fromId: number,
    fromIndex: number,
    toId: number,
    toIndex: number,
  ): boolean {
    this.assertOpen();
    const fromSlot = slotOf(this.store, fromId);
    const toSlot = slotOf(this.store, toId);
    if (fromSlot < 0 || toSlot < 0) {
      return false;
    }
    const edgeId = findEdgeId(this.store, edgeKind, fromSlot, fromIndex, toSlot, toIndex);
    if (edgeId < 0) {
      return false;
    }
    return this.disconnectByEdgeId(edgeId);
  }

  disconnectByEdgeId(edgeId: number): boolean {
    this.assertOpen();
    if (edgeId < 0 || edgeId >= this.store.edgeCount) {
      return false;
    }
    const edgeKind = (this.store.edgeKind[edgeId] ?? 0) as EdgeKind;
    const fromSlot = this.store.edgeFromSlot[edgeId] ?? -1;
    const toSlot = this.store.edgeToSlot[edgeId] ?? -1;
    const fromIndex = this.store.edgeFromIndex[edgeId] ?? 0;
    const toIndex = this.store.edgeToIndex[edgeId] ?? 0;
    const offset = this.store.edgeOffset[edgeId] ?? 0;
    const fromId = this.store.buildingId[fromSlot] ?? 0;
    const toId = this.store.buildingId[toSlot] ?? 0;

    const splitterSnapshot = this.captureSplitterPrioritySnapshotIfPort(edgeKind, fromSlot, toSlot);
    const yawChanged = disconnectEdgeDirect(this.store, edgeId);

    let preferred: number | undefined;
    if (edgeKind === EDGE_KIND.BeltToBelt || edgeKind === EDGE_KIND.SorterToBelt) {
      preferred = toIndex;
    } else if (edgeKind === EDGE_KIND.BeltToSorter) {
      preferred = fromIndex;
    }

    if (splitterSnapshot !== null) {
      this.undoOps.push(splitterSnapshot);
    }
    this.undoOps.push({
      op: "connectEdge",
      edgeKind,
      fromId,
      fromIndex,
      toId,
      toIndex,
      offset,
      preferredBeltEndpoint: preferred,
    });
    if (yawChanged) {
      this.dirtyGeometry = true;
    }
    this.dirtyTopology = true;
    return true;
  }

  disconnectAll(buildingId: number): void {
    this.assertOpen();
    const slot = slotOf(this.store, buildingId);
    if (slot < 0) {
      return;
    }
    const edgeIds = collectEdgeIdsForSlot(this.store, slot);
    if (edgeIds.length === 0) {
      return;
    }
    const descriptors = edgeIds.map((e) => ({
      edgeKind: (this.store.edgeKind[e] ?? 0) as EdgeKind,
      fromId: this.store.buildingId[this.store.edgeFromSlot[e] ?? 0] ?? 0,
      fromIndex: this.store.edgeFromIndex[e] ?? 0,
      toId: this.store.buildingId[this.store.edgeToSlot[e] ?? 0] ?? 0,
      toIndex: this.store.edgeToIndex[e] ?? 0,
    }));
    for (const d of descriptors) {
      this.disconnect(d.edgeKind, d.fromId, d.fromIndex, d.toId, d.toIndex);
    }
  }

  stack(topId: number, bottomId: number): void {
    this.assertOpen();
    const topSlot = requireSlot(this.store, topId);
    const bottomSlot = requireSlot(this.store, bottomId);
    if (this.store.stackBottomSlot[topSlot] === bottomSlot) {
      return;
    }

    // Capture pre-stack Lab settings along top's upward chain before stackDirect synchronizes them
    const labSnapshots: { id: number; recipeId: number; flags: number }[] = [];
    if ((this.store.kind[topSlot] ?? 0) === KIND_CODE.Lab) {
      let cur = topSlot;
      while (cur >= 0) {
        labSnapshots.push({
          id: this.store.buildingId[cur] ?? 0,
          recipeId: this.store.recipeId[cur] ?? 0,
          flags: this.store.flags[cur] ?? 0,
        });
        cur = this.store.stackTopSlot[cur] ?? -1;
      }
    }

    stackDirect(this.store, topSlot, bottomSlot);

    this.undoOps.push({
      op: "unstackLink",
      topId,
      bottomId,
    });
    for (const snap of labSnapshots) {
      const s = slotOf(this.store, snap.id);
      if (s >= 0) {
        if ((this.store.recipeId[s] ?? 0) !== snap.recipeId) {
          this.undoOps.push({
            op: "setDenseField",
            buildingId: snap.id,
            field: "recipeId",
            value: snap.recipeId,
          });
        }
        if ((this.store.flags[s] ?? 0) !== snap.flags) {
          this.undoOps.push({
            op: "setDenseField",
            buildingId: snap.id,
            field: "flags",
            value: snap.flags,
          });
        }
      }
    }
    this.dirtyGeometry = true;
  }

  unstack(topId: number): void {
    this.assertOpen();
    const topSlot = requireSlot(this.store, topId);
    const bottomSlot = unstackDirect(this.store, topSlot);
    if (bottomSlot < 0) {
      return;
    }
    const bottomId = this.store.buildingId[bottomSlot] ?? 0;
    this.undoOps.push({
      op: "stackLink",
      topId,
      bottomId,
    });
    this.dirtyGeometry = true;
  }

  /** Helper returning slot count for a building item ID. */
  slotCountForItemId(itemId: number): number {
    return BUILDING_SPECS[itemId as BuildingItemId].slotPoses.length;
  }

  private captureSplitterPrioritySnapshotIfPort(
    edgeKind: EdgeKind,
    fromSlot: number,
    toSlot: number,
  ): PatchOp | null {
    let splitterSlot = -1;
    if (
      edgeKind === EDGE_KIND.BeltToPort &&
      (this.store.kind[toSlot] ?? 0) === KIND_CODE.Splitter
    ) {
      splitterSlot = toSlot;
    } else if (
      edgeKind === EDGE_KIND.PortToBelt &&
      (this.store.kind[fromSlot] ?? 0) === KIND_CODE.Splitter
    ) {
      splitterSlot = fromSlot;
    }
    if (splitterSlot < 0) {
      return null;
    }
    const sIdx = this.store.sparseIndex[splitterSlot] ?? -1;
    if (sIdx < 0) return null;
    const sp = this.store.splitterPool;
    return {
      op: "setSplitterPriority",
      buildingId: this.store.buildingId[splitterSlot] ?? 0,
      priorityInputPort: sp.priorityInputPort[sIdx] ?? -1,
      priorityOutputPort: sp.priorityOutputPort[sIdx] ?? -1,
      priorityFilterId: this.store.filterId[splitterSlot] ?? 0,
      priorityPresets: sp.priorityPresets[sIdx] ?? 0,
      priorityFilterPresetId: sp.priorityFilterPresetId[sIdx] ?? 0,
    };
  }
}

/**
 * Executes an atomic scoped editing session on `store`.
 * Returns `undefined` when no observable state changes occurred, or an incremental inverse {@link FactoryPatch}.
 */
export function runEdit(
  store: FactoryStore,
  fn: (session: EditSession) => void,
): FactoryPatch | undefined {
  if (store.activeEdit !== null) {
    throw new FactoryError(
      FactoryErrorCode.EDIT_ACTIVE,
      "A factory edit session is already active.",
    );
  }
  if (typeof fn !== "function") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Edit callback must be a function.");
  }

  const session = new EditSession(store);
  store.activeEdit = session;

  const preNextId = store.nextId;
  const preStateVersion = store.stateVersion;
  const preRevision = store.revision;
  const preGeometryRevision = store.geometryRevision;
  const preTopologyRevision = store.topologyRevision;

  try {
    fn(session);
  } catch (error) {
    session.closed = true;
    try {
      for (let i = session.undoOps.length - 1; i >= 0; i -= 1) {
        const op = session.undoOps[i];
        if (op !== undefined) {
          applyOp(store, op, null);
        }
      }
    } finally {
      store.nextId = preNextId;
      store.stateVersion = preStateVersion;
      store.revision = preRevision;
      store.geometryRevision = preGeometryRevision;
      store.topologyRevision = preTopologyRevision;
      store.activeEdit = null;
    }
    throw error;
  }

  session.closed = true;
  store.activeEdit = null;

  if (session.undoOps.length === 0) {
    return undefined;
  }

  store.revision += 1;
  if (session.dirtyGeometry) {
    store.geometryRevision += 1;
  }
  if (session.dirtyTopology) {
    store.topologyRevision += 1;
  }
  store.stateVersion += 1;

  const patchOps = session.undoOps.slice().reverse();
  const patch: FactoryPatch = Object.freeze({
    byteLength: estimatePatchBytes(patchOps),
  });
  PATCH_DATA.set(patch, {
    factoryToken: store.token,
    expectedStateVersion: store.stateVersion,
    ops: patchOps,
    dirtyGeometry: session.dirtyGeometry,
    dirtyTopology: session.dirtyTopology,
  });
  return patch;
}

/**
 * Replays an incremental {@link FactoryPatch} against `store` in `O(Δ)` time, returning its symmetric inverse patch.
 */
export function applyPatch(
  store: FactoryStore,
  patch: FactoryPatch,
  removedIdsOut?: number[],
): FactoryPatch {
  if (store.activeEdit !== null) {
    throw new FactoryError(
      FactoryErrorCode.EDIT_ACTIVE,
      "Cannot apply a patch while an edit session is active.",
    );
  }
  if (patch === null || typeof patch !== "object") {
    throw new FactoryError(FactoryErrorCode.INVALID_PATCH, "Invalid factory patch.");
  }
  const data = PATCH_DATA.get(patch);
  if (
    data === undefined ||
    data.factoryToken !== store.token ||
    data.expectedStateVersion !== store.stateVersion
  ) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_PATCH,
      "Patch does not belong to this factory or its current state version.",
    );
  }

  const inverseOps: PatchOp[] = [];
  for (let i = 0; i < data.ops.length; i += 1) {
    const op = data.ops[i];
    if (op !== undefined) {
      applyOp(store, op, inverseOps, removedIdsOut);
    }
  }

  store.revision += 1;
  if (data.dirtyGeometry) {
    store.geometryRevision += 1;
  }
  if (data.dirtyTopology) {
    store.topologyRevision += 1;
  }
  store.stateVersion += 1;

  const reversedInverse = inverseOps.reverse();
  const inversePatch: FactoryPatch = Object.freeze({
    byteLength: estimatePatchBytes(reversedInverse),
  });
  PATCH_DATA.set(inversePatch, {
    factoryToken: store.token,
    expectedStateVersion: store.stateVersion,
    ops: reversedInverse,
    dirtyGeometry: data.dirtyGeometry,
    dirtyTopology: data.dirtyTopology,
  });
  return inversePatch;
}
