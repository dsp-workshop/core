import { validateFiniteAngle } from "../math/vec3.js";
import { FactoryError, FactoryErrorCode } from "./error.js";
import {
  addBuildingDirect,
  type BuildingAddInput,
  type BuildingSnapshot,
  type CommitDelta,
  captureBuildingSnapshot,
  collectEdgeIdsForSlot,
  connectEdgeDirect,
  disconnectEdgeDirect,
  EDGE_KIND,
  type EdgeKind,
  ensureBeltPoolEntry,
  type FactoryStore,
  hasExplicitConnections,
  KIND_CODE,
  notifyCommit,
  removeBuildingSlotDirect,
  requireSlot,
  restoreBuildingSnapshotAtSlot,
  slotOf,
  stackDirect,
  unstackDirect,
} from "./factory-store.js";

/** Opaque non-empty incremental delta patch produced by {@link runEdit} and {@link applyPatch}. */
export interface FactoryPatch {
  /** Approximate memory footprint of this incremental patch in bytes. */
  readonly byteLength: number;
}

export type DenseNumberField = "itemId" | "variant" | "flags" | "recipeId" | "filterId";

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
    case "stackLink":
    case "unstackLink":
      return 32;
    case "setBeltSignal":
    case "setSplitterPriority":
      return 48;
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
    case "flags":
      return store.flags[slot] ?? 0;
    case "recipeId":
      return store.recipeId[slot] ?? 0;
    case "filterId":
      return store.filterId[slot] ?? 0;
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
    case "flags":
      store.flags[slot] = value;
      return;
    case "recipeId":
      store.recipeId[slot] = value;
      return;
    case "filterId":
      store.filterId[slot] = value;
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
  let candidate = -1;
  switch (edgeKind) {
    case EDGE_KIND.BeltToBelt: {
      const fromB = store.sparseIndex[fromSlot] ?? -1;
      if (fromB >= 0) {
        candidate = store.beltPool.outEdgeId[fromB] ?? -1;
      }
      break;
    }
    case EDGE_KIND.BeltToPort: {
      const fromB = store.sparseIndex[fromSlot] ?? -1;
      if (fromB >= 0) {
        candidate = store.beltPool.outPortEdgeId[fromB] ?? -1;
      }
      break;
    }
    case EDGE_KIND.PortToBelt: {
      const toB = store.sparseIndex[toSlot] ?? -1;
      if (toB >= 0) {
        candidate = store.beltPool.inPortEdgeId[toB] ?? -1;
      }
      break;
    }
    case EDGE_KIND.BeltToSorter:
    case EDGE_KIND.SlotToSorter: {
      const sIdx = store.sparseIndex[toSlot] ?? -1;
      if (sIdx >= 0) {
        candidate = store.sorterPool.inEdgeId[sIdx] ?? -1;
      }
      break;
    }
    case EDGE_KIND.SorterToBelt:
    case EDGE_KIND.SorterToSlot: {
      const sIdx = store.sparseIndex[fromSlot] ?? -1;
      if (sIdx >= 0) {
        candidate = store.sorterPool.outEdgeId[sIdx] ?? -1;
      }
      break;
    }
  }
  if (
    candidate >= 0 &&
    candidate < store.edgeCount &&
    store.edgeKind[candidate] === edgeKind &&
    store.edgeFromSlot[candidate] === fromSlot &&
    store.edgeToSlot[candidate] === toSlot &&
    store.edgeFromIndex[candidate] === fromIndex &&
    store.edgeToIndex[candidate] === toIndex
  ) {
    return candidate;
  }
  return -1;
}

/** Tracks net building ID additions, removals, and updates within a committed edit or replay. */
export class DeltaTracker {
  private readonly added = new Set<number>();
  private readonly removed = new Set<number>();
  private readonly updated = new Set<number>();

  onAdd(id: number): void {
    this.removed.delete(id);
    this.updated.delete(id);
    this.added.add(id);
  }

  onRemove(id: number): void {
    if (this.added.has(id)) {
      this.added.delete(id);
      this.updated.delete(id);
    } else {
      this.updated.delete(id);
      this.removed.add(id);
    }
  }

  onUpdate(id: number): void {
    if (!this.added.has(id) && !this.removed.has(id)) {
      this.updated.add(id);
    }
  }

  toDelta(): CommitDelta {
    return {
      addedIds: [...this.added],
      removedIds: [...this.removed],
      updatedIds: [...this.updated],
    };
  }
}

function applyOp(
  store: FactoryStore,
  op: PatchOp,
  inverseOut: PatchOp[] | null,
  removedIdsOut?: number[],
  deltaOut?: DeltaTracker,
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
      deltaOut?.onRemove(op.buildingId);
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
      deltaOut?.onAdd(op.snapshot.buildingId);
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
      deltaOut?.onUpdate(op.buildingId);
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
      deltaOut?.onUpdate(op.buildingId);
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
      deltaOut?.onUpdate(op.buildingId);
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
      deltaOut?.onUpdate(op.buildingId);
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
      deltaOut?.onUpdate(op.buildingId);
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
      deltaOut?.onUpdate(op.buildingId);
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
      deltaOut?.onUpdate(op.fromId);
      deltaOut?.onUpdate(op.toId);
      return;
    }

    case "disconnectEdge": {
      const fromSlot = requireSlot(store, op.fromId);
      const toSlot = requireSlot(store, op.toId);
      const edgeId = findEdgeId(store, op.edgeKind, fromSlot, op.fromIndex, toSlot, op.toIndex);
      if (edgeId < 0) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_STATE,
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
      deltaOut?.onUpdate(op.fromId);
      deltaOut?.onUpdate(op.toId);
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
      deltaOut?.onUpdate(op.topId);
      deltaOut?.onUpdate(op.bottomId);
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
      deltaOut?.onUpdate(op.topId);
      deltaOut?.onUpdate(op.bottomId);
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
  readonly delta = new DeltaTracker();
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
    this.delta.onAdd(result.id);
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

    if (
      (this.store.stackBottomSlot[slot] ?? -1) >= 0 ||
      (this.store.stackTopSlot[slot] ?? -1) >= 0
    ) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_STATE,
        "Unstack the building before removing it.",
      );
    }
    if (hasExplicitConnections(this.store, slot)) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_STATE,
        "Disconnect all explicit connections before removing the building.",
      );
    }

    const snapshot = captureBuildingSnapshot(this.store, slot);
    removeBuildingSlotDirect(this.store, slot);
    this.removedIds.push(buildingId);
    this.delta.onRemove(buildingId);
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
    this.delta.onUpdate(buildingId);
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
    this.delta.onUpdate(buildingId);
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
    this.delta.onUpdate(buildingId);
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
    this.delta.onUpdate(buildingId);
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
    this.delta.onUpdate(buildingId);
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
    this.delta.onUpdate(buildingId);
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
    this.delta.onUpdate(fromId);
    this.delta.onUpdate(toId);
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
    disconnectEdgeDirect(this.store, edgeId);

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
    this.delta.onUpdate(fromId);
    this.delta.onUpdate(toId);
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
          this.delta.onUpdate(snap.id);
        }
        if ((this.store.flags[s] ?? 0) !== snap.flags) {
          this.undoOps.push({
            op: "setDenseField",
            buildingId: snap.id,
            field: "flags",
            value: snap.flags,
          });
          this.delta.onUpdate(snap.id);
        }
      }
    }
    this.delta.onUpdate(topId);
    this.delta.onUpdate(bottomId);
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
    this.delta.onUpdate(topId);
    this.delta.onUpdate(bottomId);
    this.dirtyGeometry = true;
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

/** Result of a scoped edit session with return value and optional inverse patch. */
export interface EditResult<T> {
  readonly result: T;
  readonly patch: FactoryPatch | undefined;
}

/**
 * Executes an atomic scoped editing session on `store`, returning the callback value and optional inverse patch.
 */
export function runEditWithResult<T>(
  store: FactoryStore,
  fn: (session: EditSession) => T,
): EditResult<T> {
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

  let result: T;
  try {
    result = fn(session);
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
    return { result, patch: undefined };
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
  notifyCommit(store, patch, "edit", session.delta.toDelta());
  return { result, patch };
}

/**
 * Executes an atomic scoped editing session on `store`.
 * Returns `undefined` when no observable state changes occurred, or an incremental inverse {@link FactoryPatch}.
 */
export function runEdit(
  store: FactoryStore,
  fn: (session: EditSession) => void,
): FactoryPatch | undefined {
  return runEditWithResult(store, fn).patch;
}

/**
 * Replays an incremental {@link FactoryPatch} against `store` in `O(Δ)` time, returning its symmetric inverse patch.
 */
export function applyPatch(
  store: FactoryStore,
  patch: FactoryPatch,
  removedIdsOut?: number[],
  skipVersionCheck = false,
): FactoryPatch {
  if (store.activeEdit !== null) {
    throw new FactoryError(
      FactoryErrorCode.EDIT_ACTIVE,
      "Cannot apply a patch while an edit session is active.",
    );
  }
  if (patch === null || typeof patch !== "object") {
    throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Invalid factory patch.");
  }
  const data = PATCH_DATA.get(patch);
  if (
    data === undefined ||
    data.factoryToken !== store.token ||
    (!skipVersionCheck && data.expectedStateVersion !== store.stateVersion)
  ) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "Patch does not belong to this factory or its current state version.",
    );
  }

  const inverseOps: PatchOp[] = [];
  const delta = new DeltaTracker();
  for (let i = 0; i < data.ops.length; i += 1) {
    const op = data.ops[i];
    if (op !== undefined) {
      applyOp(store, op, inverseOps, removedIdsOut, delta);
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
  notifyCommit(store, inversePatch, "replay", delta.toDelta());
  return inversePatch;
}
