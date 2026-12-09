import {
  type BlueprintExportOptions,
  blueprintToFactoryStore,
  factoryStoreToBlueprint,
} from "./blueprint/projection.js";
import { getBeltPath } from "./buildings/belt-path.js";
import {
  connectBeltToBelt,
  connectBeltToPort,
  connectBeltToSorter,
  connectPortToBelt,
  connectSlotToSorter,
  connectSorterToBelt,
  connectSorterToSlot,
  disconnectAllConnections,
  disconnectBeltToBelt,
  disconnectBeltToPort,
  disconnectBeltToSorter,
  disconnectPortEndpoint,
  disconnectPortToBelt,
  disconnectSlotEndpoint,
  disconnectSlotToSorter,
  disconnectSorterEndpoint,
  disconnectSorterToBelt,
  disconnectSorterToSlot,
  setSplitterPriorityFilterId,
  setSplitterPriorityInput,
  setSplitterPriorityOutput,
} from "./buildings/connections.js";
import {
  captureAddonRemovalInfo,
  commitAddonIndex,
  getConnectedPowerNodeIds,
  getCoveredBuildingIds,
  invalidateAddonIndex,
  syncAddonIndexAfterAdd,
  syncAddonIndexAfterRemove,
} from "./buildings/spatial-indexes.js";
import { stackBuildings, unstackBuilding } from "./buildings/stacking.js";
import {
  readMonitorPeriodSeconds,
  readMonitorSoundFalloff,
  readMonitorSoundLengthSeconds,
  readMonitorTargetItemsPerMinute,
  setConveyorBeltItemId,
  setConveyorBeltSignal,
  setDepotBannedCount,
  setDepotCellFilter,
  setFacilityForceAcceleration,
  setFacilityRecipeId,
  setLabResearchMode,
  setMonitorComparison,
  setMonitorDigitalSignalChannel,
  setMonitorFailColor,
  setMonitorFilterId,
  setMonitorOffset,
  setMonitorPassColor,
  setMonitorPeriodSeconds,
  setMonitorRepeatSound,
  setMonitorSandboxMode,
  setMonitorSoundFalloff,
  setMonitorSoundLengthSeconds,
  setMonitorSoundPitch,
  setMonitorSpeakerTrigger,
  setMonitorTargetItemsPerMinute,
  setMonitorToneId,
  setMonitorVolume,
  setMonitorWarningIconId,
  setMonitorWarningTrigger,
  setProductionItemId,
  setSorterFilterId,
  setSorterItemId,
  setTankInputEnabled,
  setTankOutputEnabled,
} from "./buildings/validators.js";
import type {
  AnyBuilding,
  AnyBuildingDraft,
  Building,
  BuildingInitOptions,
  CanPower,
  CanStack,
  ConveyorBelt,
  ConveyorBeltSignal,
  DepotMkI,
  DepotMkII,
  Factory,
  FactoryDraft,
  HasPorts,
  HasSlots,
  Lab,
  Port,
  Slot,
  Sorter,
  SorterEndpoint,
  Splitter,
  SplitterLayout,
  SprayCoater,
  StorageTank,
  TrafficMonitor,
  TrafficMonitorComparison,
  TrafficMonitorSandboxMode,
  TrafficMonitorSoundFalloff,
  TrafficMonitorTrigger,
} from "./contracts.js";
import { cloneFactoryStore, cloneFactoryStoreSelection } from "./engine/clone.js";
import { createFactoryColumns } from "./engine/columns-view.js";
import { applyPatch, type EditSession, type FactoryPatch, runEdit } from "./engine/edit-patch.js";
import { FactoryError, FactoryErrorCode } from "./engine/error.js";
import {
  BUILDING_FLAGS,
  BuildingKind,
  CODE_TO_KIND,
  createFactoryStore,
  type FactoryStore,
  KIND_CODE,
  PORT_DIR,
  requireSlot,
  SLOT_DIR,
  SORTER_TARGET_KIND,
  slotOf,
} from "./engine/factory-store.js";
import {
  BUILDING_SPECS,
  type BuildingItemId,
  type ItemId,
  type LabRecipeId,
  type SignalIconId,
  type ToneId,
} from "./generated/catalog.js";
import type { Quaternion, Vector3 } from "./math/vec3.js";
import { decodeFactoryStoreV1, encodeFactoryStoreV1 } from "./snapshot/codec-v1.js";

interface BuildingMeta {
  readonly store: FactoryStore;
  readonly id: number;
  readonly kind: BuildingKind;
  rolledBack: boolean;
}

interface PortMeta {
  readonly owner: BuildingMeta;
  readonly portIndex: number;
}

interface SlotMeta {
  readonly owner: BuildingMeta;
  readonly slotIndex: number;
}

interface SorterEndpointMeta {
  readonly owner: BuildingMeta;
  readonly end: "in" | "out";
}

const FACTORY_STORE = new WeakMap<Factory, FactoryStore>();
const DRAFT_SESSION = new WeakMap<FactoryDraft, EditSession>();
const BUILDING_META = new WeakMap<object, BuildingMeta>();
const PORT_META = new WeakMap<object, PortMeta>();
const SLOT_META = new WeakMap<object, SlotMeta>();
const SORTER_END_META = new WeakMap<object, SorterEndpointMeta>();

const READ_HANDLE_CACHE = new WeakMap<FactoryStore, Map<number, AnyBuilding>>();
const READ_PORTS_CACHE = new WeakMap<BuildingMeta, readonly Port[]>();
const READ_SLOTS_CACHE = new WeakMap<BuildingMeta, readonly Slot[]>();
const READ_SORTER_ENDS_CACHE = new WeakMap<
  BuildingMeta,
  { readonly input: SorterEndpoint; readonly output: SorterEndpoint }
>();

const EMPTY_SLOTS: readonly Slot[] = Object.freeze([]);

function requireFactoryStore(factory: Factory): FactoryStore {
  if (factory === null || typeof factory !== "object") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Expected a Factory instance.");
  }
  const store = FACTORY_STORE.get(factory);
  if (store === undefined) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Expected a valid Factory instance.");
  }
  return store;
}

function isRemovedMeta(meta: BuildingMeta): boolean {
  return meta.rolledBack || slotOf(meta.store, meta.id) < 0;
}

function requireLiveSlot(meta: BuildingMeta): number {
  if (meta.rolledBack) {
    throw new FactoryError(
      FactoryErrorCode.BUILDING_REMOVED,
      `Building ${meta.id} has been removed or rolled back.`,
    );
  }
  return requireSlot(meta.store, meta.id);
}

function requireSameStoreBuilding(
  building: unknown,
  store: FactoryStore,
  allowRemoved = false,
): BuildingMeta {
  if (building === null || typeof building !== "object") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Expected a building handle.");
  }
  const meta = BUILDING_META.get(building);
  if (meta === undefined || meta.store !== store) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Building handle does not belong to this factory.",
    );
  }
  if (!allowRemoved) {
    requireLiveSlot(meta);
  }
  return meta;
}

function freezeVec3(x: number, y: number, z: number): Vector3 {
  return Object.freeze({ x, y, z });
}

function freezeQuat(x: number, y: number, z: number, w: number): Quaternion {
  return Object.freeze({ x, y, z, w });
}

function getPortArray(meta: BuildingMeta, count: number): readonly Port[] {
  let cached = READ_PORTS_CACHE.get(meta);
  if (cached !== undefined) {
    return cached;
  }
  const ownerHandle = getReadHandle(meta.store, meta.id) as AnyBuilding & HasPorts;
  const arr: Port[] = new Array(count);
  for (let i = 0; i < count; i += 1) {
    const port: Port = Object.freeze({
      get building() {
        return ownerHandle;
      },
      get index() {
        return i;
      },
      get inputBelt() {
        const slot = requireLiveSlot(meta);
        const sIdx = meta.store.sparseIndex[slot] ?? -1;
        if (sIdx < 0) return undefined;
        const kindCode = meta.store.kind[slot] ?? 0;
        const pool =
          kindCode === KIND_CODE.Splitter
            ? meta.store.splitterPool
            : kindCode === KIND_CODE.StorageTank
              ? meta.store.tankPool
              : meta.store.fractionatorPool;
        const off = sIdx * pool.stride + i;
        if (pool.portDirs[off] !== PORT_DIR.Input) return undefined;
        const beltSlot = pool.portBeltSlots[off] ?? -1;
        return beltSlot >= 0
          ? (getReadHandleBySlot(meta.store, beltSlot) as ConveyorBelt)
          : undefined;
      },
      get outputBelt() {
        const slot = requireLiveSlot(meta);
        const sIdx = meta.store.sparseIndex[slot] ?? -1;
        if (sIdx < 0) return undefined;
        const kindCode = meta.store.kind[slot] ?? 0;
        const pool =
          kindCode === KIND_CODE.Splitter
            ? meta.store.splitterPool
            : kindCode === KIND_CODE.StorageTank
              ? meta.store.tankPool
              : meta.store.fractionatorPool;
        const off = sIdx * pool.stride + i;
        if (pool.portDirs[off] !== PORT_DIR.Output) return undefined;
        const beltSlot = pool.portBeltSlots[off] ?? -1;
        return beltSlot >= 0
          ? (getReadHandleBySlot(meta.store, beltSlot) as ConveyorBelt)
          : undefined;
      },
    });
    PORT_META.set(port, { owner: meta, portIndex: i });
    arr[i] = port;
  }
  cached = Object.freeze(arr);
  READ_PORTS_CACHE.set(meta, cached);
  return cached;
}

function getSlotArray(meta: BuildingMeta, count: number): readonly Slot[] {
  let cached = READ_SLOTS_CACHE.get(meta);
  if (cached !== undefined) {
    return cached;
  }
  const ownerHandle = getReadHandle(meta.store, meta.id) as AnyBuilding & HasSlots;
  const arr: Slot[] = new Array(count);
  for (let i = 0; i < count; i += 1) {
    const slotObj: Slot = Object.freeze({
      get building() {
        return ownerHandle;
      },
      get index() {
        return i;
      },
      get inputSorter() {
        const slot = requireLiveSlot(meta);
        const sIdx = meta.store.sparseIndex[slot] ?? -1;
        if (sIdx < 0) return undefined;
        const kindCode = meta.store.kind[slot] ?? 0;
        const pool =
          kindCode === KIND_CODE.Lab
            ? meta.store.labPool
            : kindCode === KIND_CODE.DepotMkI || kindCode === KIND_CODE.DepotMkII
              ? meta.store.depotPool
              : meta.store.productionPool;
        const off = sIdx * 12 + i;
        if (pool.slotDirs[off] !== SLOT_DIR.Input) return undefined;
        const sorterSlot = pool.slotSorterSlots[off] ?? -1;
        return sorterSlot >= 0
          ? (getReadHandleBySlot(meta.store, sorterSlot) as Sorter)
          : undefined;
      },
      get outputSorter() {
        const slot = requireLiveSlot(meta);
        const sIdx = meta.store.sparseIndex[slot] ?? -1;
        if (sIdx < 0) return undefined;
        const kindCode = meta.store.kind[slot] ?? 0;
        const pool =
          kindCode === KIND_CODE.Lab
            ? meta.store.labPool
            : kindCode === KIND_CODE.DepotMkI || kindCode === KIND_CODE.DepotMkII
              ? meta.store.depotPool
              : meta.store.productionPool;
        const off = sIdx * 12 + i;
        if (pool.slotDirs[off] !== SLOT_DIR.Output) return undefined;
        const sorterSlot = pool.slotSorterSlots[off] ?? -1;
        return sorterSlot >= 0
          ? (getReadHandleBySlot(meta.store, sorterSlot) as Sorter)
          : undefined;
      },
    });
    SLOT_META.set(slotObj, { owner: meta, slotIndex: i });
    arr[i] = slotObj;
  }
  cached = Object.freeze(arr);
  READ_SLOTS_CACHE.set(meta, cached);
  return cached;
}

function getSorterEndpoints(meta: BuildingMeta): {
  readonly input: SorterEndpoint;
  readonly output: SorterEndpoint;
} {
  let cached = READ_SORTER_ENDS_CACHE.get(meta);
  if (cached !== undefined) {
    return cached;
  }
  const ownerHandle = getReadHandle(meta.store, meta.id) as Sorter;

  const makeEnd = (end: "in" | "out"): SorterEndpoint => {
    const endpoint: SorterEndpoint = Object.freeze({
      get building() {
        return ownerHandle;
      },
      get position() {
        const slot = requireLiveSlot(meta);
        return end === "in"
          ? freezeVec3(
              meta.store.posX[slot] ?? 0,
              meta.store.posY[slot] ?? 0,
              meta.store.posZ[slot] ?? 0,
            )
          : freezeVec3(
              meta.store.endPosX[slot] ?? 0,
              meta.store.endPosY[slot] ?? 0,
              meta.store.endPosZ[slot] ?? 0,
            );
      },
      get rotation() {
        const slot = requireLiveSlot(meta);
        const sIdx = meta.store.sparseIndex[slot] ?? -1;
        const sp = meta.store.sorterPool;
        return end === "in"
          ? freezeQuat(
              sp.inRotX[sIdx] ?? 0,
              sp.inRotY[sIdx] ?? 0,
              sp.inRotZ[sIdx] ?? 0,
              sp.inRotW[sIdx] ?? 1,
            )
          : freezeQuat(
              sp.outRotX[sIdx] ?? 0,
              sp.outRotY[sIdx] ?? 0,
              sp.outRotZ[sIdx] ?? 0,
              sp.outRotW[sIdx] ?? 1,
            );
      },
      get offset() {
        const slot = requireLiveSlot(meta);
        const sIdx = meta.store.sparseIndex[slot] ?? -1;
        const sp = meta.store.sorterPool;
        const targetKind =
          end === "in" ? (sp.inTargetKind[sIdx] ?? 0) : (sp.outTargetKind[sIdx] ?? 0);
        if (targetKind !== SORTER_TARGET_KIND.Belt) {
          return undefined;
        }
        return end === "in" ? (sp.inOffset[sIdx] ?? 0) : (sp.outOffset[sIdx] ?? 0);
      },
      get belt() {
        const slot = requireLiveSlot(meta);
        const sIdx = meta.store.sparseIndex[slot] ?? -1;
        const sp = meta.store.sorterPool;
        const targetKind =
          end === "in" ? (sp.inTargetKind[sIdx] ?? 0) : (sp.outTargetKind[sIdx] ?? 0);
        if (targetKind !== SORTER_TARGET_KIND.Belt) {
          return undefined;
        }
        const targetSlot =
          end === "in" ? (sp.inTargetSlot[sIdx] ?? -1) : (sp.outTargetSlot[sIdx] ?? -1);
        return targetSlot >= 0
          ? (getReadHandleBySlot(meta.store, targetSlot) as ConveyorBelt)
          : undefined;
      },
      get slot() {
        const slot = requireLiveSlot(meta);
        const sIdx = meta.store.sparseIndex[slot] ?? -1;
        const sp = meta.store.sorterPool;
        const targetKind =
          end === "in" ? (sp.inTargetKind[sIdx] ?? 0) : (sp.outTargetKind[sIdx] ?? 0);
        if (targetKind !== SORTER_TARGET_KIND.Slot) {
          return undefined;
        }
        const targetSlot =
          end === "in" ? (sp.inTargetSlot[sIdx] ?? -1) : (sp.outTargetSlot[sIdx] ?? -1);
        const subIndex =
          end === "in" ? (sp.inTargetSubIndex[sIdx] ?? 0) : (sp.outTargetSubIndex[sIdx] ?? 0);
        if (targetSlot < 0) return undefined;
        const targetHandle = getReadHandleBySlot(meta.store, targetSlot) as AnyBuilding & HasSlots;
        return targetHandle.slots[subIndex];
      },
    });
    SORTER_END_META.set(endpoint, { owner: meta, end });
    return endpoint;
  };

  cached = Object.freeze({
    input: makeEnd("in"),
    output: makeEnd("out"),
  });
  READ_SORTER_ENDS_CACHE.set(meta, cached);
  return cached;
}

function getSlotReadHandleCount(store: FactoryStore, slot: number): number {
  const itemId = (store.itemId[slot] ?? 0) as BuildingItemId;
  return BUILDING_SPECS[itemId].slotPoses.length;
}

function defineBaseProps(target: Record<string, unknown>, meta: BuildingMeta): void {
  Object.defineProperties(target, {
    isRemoved: {
      enumerable: true,
      get: () => isRemovedMeta(meta),
    },
    id: {
      enumerable: true,
      get: () => meta.id,
    },
    kind: {
      enumerable: true,
      get: () => meta.kind,
    },
  });
}

function defineUprightReadProps(
  target: Record<string, unknown>,
  meta: BuildingMeta,
  session?: EditSession,
  allowItemIdWrite = false,
): void {
  defineBaseProps(target, meta);
  Object.defineProperties(target, {
    itemId:
      allowItemIdWrite && session
        ? {
            enumerable: true,
            get: () => {
              const slot = requireLiveSlot(meta);
              return meta.store.itemId[slot] as BuildingItemId;
            },
            set: (v: BuildingItemId) => {
              if (meta.kind === BuildingKind.ConveyorBelt) {
                setConveyorBeltItemId(session, meta.id, v);
              } else {
                setProductionItemId(session, meta.id, v);
              }
            },
          }
        : {
            enumerable: true,
            get: () => {
              const slot = requireLiveSlot(meta);
              return meta.store.itemId[slot] as BuildingItemId;
            },
          },
    position: {
      enumerable: true,
      get: () => {
        const slot = requireLiveSlot(meta);
        return freezeVec3(
          meta.store.posX[slot] ?? 0,
          meta.store.posY[slot] ?? 0,
          meta.store.posZ[slot] ?? 0,
        );
      },
    },
    yaw: {
      enumerable: true,
      get: () => {
        const slot = requireLiveSlot(meta);
        return meta.store.yaw[slot] ?? 0;
      },
    },
  });
}

function createBuildingHandle(
  store: FactoryStore,
  id: number,
  kind: BuildingKind,
  session?: EditSession,
  readMetaForEndpoints?: BuildingMeta,
): AnyBuilding | AnyBuildingDraft {
  const meta: BuildingMeta = { store, id, kind, rolledBack: false };
  const endpointOwnerMeta = readMetaForEndpoints ?? meta;
  const obj: Record<string, unknown> = {};

  switch (kind) {
    case BuildingKind.ConveyorBelt: {
      defineUprightReadProps(obj, meta, session, true);
      const signalDesc: PropertyDescriptor = {
        enumerable: true,
        get: (): ConveyorBeltSignal | undefined => {
          const slot = requireLiveSlot(meta);
          const bIdx = store.sparseIndex[slot] ?? -1;
          if (bIdx < 0) return undefined;
          const iconId = store.beltPool.signalIconId[bIdx] ?? 0;
          if (iconId === 0) return undefined;
          return Object.freeze({
            iconId: iconId as SignalIconId,
            number: store.beltPool.signalNumber[bIdx] ?? 0,
          });
        },
      };
      if (session) {
        signalDesc.set = (v: ConveyorBeltSignal | undefined) => {
          setConveyorBeltSignal(session, id, v);
        };
      }
      Object.defineProperties(obj, {
        signal: signalDesc,
        path: {
          enumerable: true,
          get: () => getBeltPath(store, requireLiveSlot(meta)),
        },
        tilt: {
          enumerable: true,
          get: () => store.tilt[requireLiveSlot(meta)] ?? 0,
        },
        inputBelts: {
          enumerable: true,
          get: () => {
            const slot = requireLiveSlot(meta);
            const bIdx = store.sparseIndex[slot] ?? -1;
            if (bIdx < 0) return Object.freeze([]);
            const count = store.beltPool.inBeltCount[bIdx] ?? 0;
            if (count === 0) return Object.freeze([]);
            const base3 = bIdx * 3;
            const out: ConveyorBelt[] = [];
            for (let i = 0; i < count; i += 1) {
              const s = store.beltPool.inBeltSlots[base3 + i] ?? -1;
              if (s >= 0) out.push(getReadHandleBySlot(store, s) as ConveyorBelt);
            }
            return Object.freeze(out);
          },
        },
        mainInputBelt: {
          enumerable: true,
          get: () => {
            const slot = requireLiveSlot(meta);
            const s = store.beltMainInSlot[slot] ?? -1;
            return s >= 0 ? (getReadHandleBySlot(store, s) as ConveyorBelt) : undefined;
          },
        },
        outputBelt: {
          enumerable: true,
          get: () => {
            const slot = requireLiveSlot(meta);
            const s = store.beltOutSlot[slot] ?? -1;
            return s >= 0 ? (getReadHandleBySlot(store, s) as ConveyorBelt) : undefined;
          },
        },
        inputPort: {
          enumerable: true,
          get: () => {
            const slot = requireLiveSlot(meta);
            const bIdx = store.sparseIndex[slot] ?? -1;
            if (bIdx < 0) return undefined;
            const bSlot = store.beltPool.inPortBuildingSlot[bIdx] ?? -1;
            const pIdx = store.beltPool.inPortIndex[bIdx] ?? -1;
            if (bSlot < 0 || pIdx < 0) return undefined;
            return (getReadHandleBySlot(store, bSlot) as AnyBuilding & HasPorts).ports[pIdx];
          },
        },
        outputPort: {
          enumerable: true,
          get: () => {
            const slot = requireLiveSlot(meta);
            const bIdx = store.sparseIndex[slot] ?? -1;
            if (bIdx < 0) return undefined;
            const bSlot = store.beltPool.outPortBuildingSlot[bIdx] ?? -1;
            const pIdx = store.beltPool.outPortIndex[bIdx] ?? -1;
            if (bSlot < 0 || pIdx < 0) return undefined;
            return (getReadHandleBySlot(store, bSlot) as AnyBuilding & HasPorts).ports[pIdx];
          },
        },
        inputSorters: {
          enumerable: true,
          get: () => {
            const slot = requireLiveSlot(meta);
            const bIdx = store.sparseIndex[slot] ?? -1;
            const aux = bIdx >= 0 ? store.beltPool.aux[bIdx] : undefined;
            if (aux === undefined || aux.inputSorterSlots.length === 0) {
              return Object.freeze([]);
            }
            return Object.freeze(
              aux.inputSorterSlots.map((s) => getReadHandleBySlot(store, s) as Sorter),
            );
          },
        },
        outputSorters: {
          enumerable: true,
          get: () => {
            const slot = requireLiveSlot(meta);
            const bIdx = store.sparseIndex[slot] ?? -1;
            const aux = bIdx >= 0 ? store.beltPool.aux[bIdx] : undefined;
            if (aux === undefined || aux.outputSorterSlots.length === 0) {
              return Object.freeze([]);
            }
            return Object.freeze(
              aux.outputSorterSlots.map((s) => getReadHandleBySlot(store, s) as Sorter),
            );
          },
        },
        trafficMonitors: {
          enumerable: true,
          get: () => {
            const slot = requireLiveSlot(meta);
            const bIdx = store.sparseIndex[slot] ?? -1;
            const aux = bIdx >= 0 ? store.beltPool.aux[bIdx] : undefined;
            if (aux === undefined || aux.trafficMonitorSlots.length === 0) {
              return Object.freeze([]);
            }
            return Object.freeze(
              aux.trafficMonitorSlots.map((s) => getReadHandleBySlot(store, s) as TrafficMonitor),
            );
          },
        },
        cargoSprayCoaters: {
          enumerable: true,
          get: () => {
            const slot = requireLiveSlot(meta);
            const bIdx = store.sparseIndex[slot] ?? -1;
            const aux = bIdx >= 0 ? store.beltPool.aux[bIdx] : undefined;
            if (aux === undefined || aux.cargoSprayCoaterSlots.length === 0) {
              return Object.freeze([]);
            }
            return Object.freeze(
              aux.cargoSprayCoaterSlots.map((s) => getReadHandleBySlot(store, s) as SprayCoater),
            );
          },
        },
        proliferatorSprayCoaters: {
          enumerable: true,
          get: () => {
            const slot = requireLiveSlot(meta);
            const bIdx = store.sparseIndex[slot] ?? -1;
            const aux = bIdx >= 0 ? store.beltPool.aux[bIdx] : undefined;
            if (aux === undefined || aux.proliferatorSprayCoaterSlots.length === 0) {
              return Object.freeze([]);
            }
            return Object.freeze(
              aux.proliferatorSprayCoaterSlots.map(
                (s) => getReadHandleBySlot(store, s) as SprayCoater,
              ),
            );
          },
        },
      });
      break;
    }

    case BuildingKind.Sorter: {
      defineBaseProps(obj, meta);
      const itemDesc: PropertyDescriptor = {
        enumerable: true,
        get: () => store.itemId[requireLiveSlot(meta)],
      };
      if (session) {
        itemDesc.set = (v: number) => setSorterItemId(session, id, v);
      }
      const filterDesc: PropertyDescriptor = {
        enumerable: true,
        get: (): ItemId | undefined => {
          const slot = requireLiveSlot(meta);
          const f = store.filterId[slot] ?? 0;
          return f === 0 ? undefined : (f as ItemId);
        },
      };
      if (session) {
        filterDesc.set = (v: ItemId | undefined) => setSorterFilterId(session, id, v);
      }
      Object.defineProperties(obj, {
        itemId: itemDesc,
        input: {
          enumerable: true,
          get: () => {
            requireLiveSlot(meta);
            return getSorterEndpoints(endpointOwnerMeta).input;
          },
        },
        output: {
          enumerable: true,
          get: () => {
            requireLiveSlot(meta);
            return getSorterEndpoints(endpointOwnerMeta).output;
          },
        },
        filterId: filterDesc,
      });
      break;
    }

    case BuildingKind.Splitter: {
      defineUprightReadProps(obj, meta);
      const getPriorityPort = (isInput: boolean): Port | undefined => {
        const slot = requireLiveSlot(meta);
        const sIdx = store.sparseIndex[slot] ?? -1;
        if (sIdx < 0) return undefined;
        const pIdx = isInput
          ? (store.splitterPool.priorityInputPort[sIdx] ?? -1)
          : (store.splitterPool.priorityOutputPort[sIdx] ?? -1);
        return pIdx >= 0 ? getPortArray(endpointOwnerMeta, 4)[pIdx] : undefined;
      };
      const priorityInputDesc: PropertyDescriptor = {
        enumerable: true,
        get: () => getPriorityPort(true),
      };
      const priorityOutputDesc: PropertyDescriptor = {
        enumerable: true,
        get: () => getPriorityPort(false),
      };
      const priorityFilterDesc: PropertyDescriptor = {
        enumerable: true,
        get: (): ItemId | undefined => {
          const slot = requireLiveSlot(meta);
          const f = store.filterId[slot] ?? 0;
          return f === 0 ? undefined : (f as ItemId);
        },
      };
      if (session) {
        priorityInputDesc.set = (port: Port | undefined) => {
          session.assertOpen();
          requireLiveSlot(meta);
          if (port === undefined) {
            setSplitterPriorityInput(session, id, undefined);
            return;
          }
          if (port === null || typeof port !== "object") {
            throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Expected a Port handle.");
          }
          const pMeta = PORT_META.get(port);
          if (pMeta === undefined || pMeta.owner.store !== store) {
            throw new FactoryError(
              FactoryErrorCode.INVALID_ARGUMENT,
              "Port handle does not belong to this factory.",
            );
          }
          requireLiveSlot(pMeta.owner);
          setSplitterPriorityInput(session, id, {
            buildingId: pMeta.owner.id,
            portIndex: pMeta.portIndex,
          });
        };
        priorityOutputDesc.set = (port: Port | undefined) => {
          session.assertOpen();
          requireLiveSlot(meta);
          if (port === undefined) {
            setSplitterPriorityOutput(session, id, undefined);
            return;
          }
          if (port === null || typeof port !== "object") {
            throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Expected a Port handle.");
          }
          const pMeta = PORT_META.get(port);
          if (pMeta === undefined || pMeta.owner.store !== store) {
            throw new FactoryError(
              FactoryErrorCode.INVALID_ARGUMENT,
              "Port handle does not belong to this factory.",
            );
          }
          requireLiveSlot(pMeta.owner);
          setSplitterPriorityOutput(session, id, {
            buildingId: pMeta.owner.id,
            portIndex: pMeta.portIndex,
          });
        };
        priorityFilterDesc.set = (v: ItemId | undefined) =>
          setSplitterPriorityFilterId(session, id, v);
      }
      Object.defineProperties(obj, {
        layout: {
          enumerable: true,
          get: () => (store.variant[requireLiveSlot(meta)] ?? 0) as SplitterLayout,
        },
        ports: {
          enumerable: true,
          get: () => {
            requireLiveSlot(meta);
            return getPortArray(endpointOwnerMeta, 4);
          },
        },
        priorityInput: priorityInputDesc,
        priorityOutput: priorityOutputDesc,
        priorityFilterId: priorityFilterDesc,
        stackBottom: {
          enumerable: true,
          get: () => {
            const bottom = store.stackBottomSlot[requireLiveSlot(meta)] ?? -1;
            return bottom >= 0 ? (getReadHandleBySlot(store, bottom) as Splitter) : undefined;
          },
        },
        stackTop: {
          enumerable: true,
          get: () => {
            const top = store.stackTopSlot[requireLiveSlot(meta)] ?? -1;
            return top >= 0 ? (getReadHandleBySlot(store, top) as Splitter | DepotMkI) : undefined;
          },
        },
      });
      break;
    }

    case BuildingKind.TrafficMonitor: {
      defineUprightReadProps(obj, meta);
      const readMonIdx = (): number => {
        const slot = requireLiveSlot(meta);
        return store.sparseIndex[slot] ?? -1;
      };
      const makeDesc = (
        getter: (slot: number, mIdx: number) => unknown,
        setter?: (v: never) => void,
      ): PropertyDescriptor => {
        const d: PropertyDescriptor = {
          enumerable: true,
          get: () => {
            const slot = requireLiveSlot(meta);
            const mIdx = store.sparseIndex[slot] ?? -1;
            return getter(slot, mIdx);
          },
        };
        if (session && setter) {
          d.set = setter;
        }
        return d;
      };
      Object.defineProperties(obj, {
        targetBelt: {
          enumerable: true,
          get: () => {
            const mIdx = readMonIdx();
            const beltSlot = mIdx >= 0 ? (store.monitorPool.targetBeltSlot[mIdx] ?? -1) : -1;
            return beltSlot >= 0
              ? (getReadHandleBySlot(store, beltSlot) as ConveyorBelt)
              : undefined;
          },
        },
        offset: makeDesc(
          (_s, mIdx) => (mIdx >= 0 ? (store.monitorPool.offset[mIdx] ?? 0) : 0),
          (v: number) => setMonitorOffset(session as EditSession, id, v),
        ),
        filterId: makeDesc(
          (slot) => {
            const f = store.filterId[slot] ?? 0;
            return f === 0 ? undefined : (f as ItemId);
          },
          (v: ItemId | undefined) => setMonitorFilterId(session as EditSession, id, v),
        ),
        targetItemsPerMinute: makeDesc(
          (_s, mIdx) => (mIdx >= 0 ? readMonitorTargetItemsPerMinute(store, mIdx) : 0),
          (v: number) => setMonitorTargetItemsPerMinute(session as EditSession, id, v),
        ),
        periodSeconds: makeDesc(
          (_s, mIdx) => (mIdx >= 0 ? readMonitorPeriodSeconds(store, mIdx) : 6),
          (v: number) => setMonitorPeriodSeconds(session as EditSession, id, v),
        ),
        comparison: makeDesc(
          (_s, mIdx) =>
            (mIdx >= 0 ? (store.monitorPool.comparison[mIdx] ?? 5) : 5) as TrafficMonitorComparison,
          (v: TrafficMonitorComparison) => setMonitorComparison(session as EditSession, id, v),
        ),
        warningTrigger: makeDesc(
          (_s, mIdx) =>
            (mIdx >= 0
              ? (store.monitorPool.warningTrigger[mIdx] ?? 0)
              : 0) as TrafficMonitorTrigger,
          (v: TrafficMonitorTrigger) => setMonitorWarningTrigger(session as EditSession, id, v),
        ),
        speakerTrigger: makeDesc(
          (_s, mIdx) =>
            (mIdx >= 0
              ? (store.monitorPool.speakerTrigger[mIdx] ?? 0)
              : 0) as TrafficMonitorTrigger,
          (v: TrafficMonitorTrigger) => setMonitorSpeakerTrigger(session as EditSession, id, v),
        ),
        passColor: makeDesc(
          (_s, mIdx) => (mIdx >= 0 ? (store.monitorPool.passColor[mIdx] ?? 113) : 113),
          (v: number) => setMonitorPassColor(session as EditSession, id, v),
        ),
        failColor: makeDesc(
          (_s, mIdx) => (mIdx >= 0 ? (store.monitorPool.failColor[mIdx] ?? 13) : 13),
          (v: number) => setMonitorFailColor(session as EditSession, id, v),
        ),
        toneId: makeDesc(
          (_s, mIdx) => (mIdx >= 0 ? (store.monitorPool.toneId[mIdx] ?? 20) : 20) as ToneId,
          (v: ToneId) => setMonitorToneId(session as EditSession, id, v),
        ),
        volume: makeDesc(
          (_s, mIdx) => (mIdx >= 0 ? (store.monitorPool.volume[mIdx] ?? 80) : 80),
          (v: number) => setMonitorVolume(session as EditSession, id, v),
        ),
        soundPitch: makeDesc(
          (_s, mIdx) => (mIdx >= 0 ? (store.monitorPool.soundPitch[mIdx] ?? 35) : 35),
          (v: number) => setMonitorSoundPitch(session as EditSession, id, v),
        ),
        repeatSound: makeDesc(
          (_s, mIdx) => (mIdx >= 0 ? (store.monitorPool.repeatSound[mIdx] ?? 1) !== 0 : true),
          (v: boolean) => setMonitorRepeatSound(session as EditSession, id, v),
        ),
        soundLengthSeconds: makeDesc(
          (_s, mIdx) => (mIdx >= 0 ? readMonitorSoundLengthSeconds(store, mIdx) : 4),
          (v: number) => setMonitorSoundLengthSeconds(session as EditSession, id, v),
        ),
        warningIconId: makeDesc(
          (_s, mIdx) => {
            const icon = mIdx >= 0 ? (store.monitorPool.warningIconId[mIdx] ?? 402) : 402;
            return icon === 0 ? undefined : (icon as SignalIconId);
          },
          (v: SignalIconId | undefined) => setMonitorWarningIconId(session as EditSession, id, v),
        ),
        soundFalloff: makeDesc(
          (_s, mIdx) =>
            mIdx >= 0
              ? readMonitorSoundFalloff(store, mIdx)
              : Object.freeze({ innerMeters: 24, outerMeters: 72 }),
          (v: TrafficMonitorSoundFalloff) => setMonitorSoundFalloff(session as EditSession, id, v),
        ),
        sandboxMode: makeDesc(
          (_s, mIdx) =>
            (mIdx >= 0
              ? (store.monitorPool.sandboxMode[mIdx] ?? 0)
              : 0) as TrafficMonitorSandboxMode,
          (v: TrafficMonitorSandboxMode) => setMonitorSandboxMode(session as EditSession, id, v),
        ),
        digitalSignalChannel: makeDesc(
          (_s, mIdx) => (mIdx >= 0 ? (store.monitorPool.digitalSignalChannel[mIdx] ?? 0) : 0),
          (v: number) => setMonitorDigitalSignalChannel(session as EditSession, id, v),
        ),
      });
      break;
    }

    case BuildingKind.SprayCoater: {
      defineUprightReadProps(obj, meta);
      Object.defineProperties(obj, {
        cargoBelt: {
          enumerable: true,
          get: () => {
            const slot = requireLiveSlot(meta);
            const sIdx = store.sparseIndex[slot] ?? -1;
            const beltSlot = sIdx >= 0 ? (store.sprayCoaterPool.cargoBeltSlot[sIdx] ?? -1) : -1;
            return beltSlot >= 0
              ? (getReadHandleBySlot(store, beltSlot) as ConveyorBelt)
              : undefined;
          },
        },
        proliferatorBelt: {
          enumerable: true,
          get: () => {
            const slot = requireLiveSlot(meta);
            const sIdx = store.sparseIndex[slot] ?? -1;
            const beltSlot =
              sIdx >= 0 ? (store.sprayCoaterPool.proliferatorBeltSlot[sIdx] ?? -1) : -1;
            return beltSlot >= 0
              ? (getReadHandleBySlot(store, beltSlot) as ConveyorBelt)
              : undefined;
          },
        },
      });
      break;
    }

    case BuildingKind.Fractionator: {
      defineUprightReadProps(obj, meta);
      Object.defineProperty(obj, "ports", {
        enumerable: true,
        get: () => {
          requireLiveSlot(meta);
          return getPortArray(endpointOwnerMeta, 3);
        },
      });
      break;
    }

    case BuildingKind.AssemblingMachine:
    case BuildingKind.Smelter:
    case BuildingKind.ChemicalPlant:
    case BuildingKind.OilRefinery:
    case BuildingKind.MiniatureParticleCollider: {
      const canUpgrade =
        kind === BuildingKind.AssemblingMachine ||
        kind === BuildingKind.Smelter ||
        kind === BuildingKind.ChemicalPlant;
      defineUprightReadProps(obj, meta, session, canUpgrade);
      const recipeDesc: PropertyDescriptor = {
        enumerable: true,
        get: () => {
          const r = store.recipeId[requireLiveSlot(meta)] ?? 0;
          return r === 0 ? undefined : r;
        },
      };
      const forceDesc: PropertyDescriptor = {
        enumerable: true,
        get: () =>
          ((store.flags[requireLiveSlot(meta)] ?? 0) & BUILDING_FLAGS.FORCE_ACCELERATION) !== 0,
      };
      if (session) {
        recipeDesc.set = (v: number | undefined) => setFacilityRecipeId(session, id, v);
        forceDesc.set = (v: boolean) => setFacilityForceAcceleration(session, id, v);
      }
      Object.defineProperties(obj, {
        slots: {
          enumerable: true,
          get: () => {
            const slot = requireLiveSlot(meta);
            return getSlotArray(endpointOwnerMeta, getSlotReadHandleCount(store, slot));
          },
        },
        recipeId: recipeDesc,
        forceAcceleration: forceDesc,
      });
      break;
    }

    case BuildingKind.Lab: {
      defineUprightReadProps(obj, meta, session, true);
      const researchDesc: PropertyDescriptor = {
        enumerable: true,
        get: () => ((store.flags[requireLiveSlot(meta)] ?? 0) & BUILDING_FLAGS.RESEARCH_MODE) !== 0,
      };
      const recipeDesc: PropertyDescriptor = {
        enumerable: true,
        get: (): LabRecipeId | undefined => {
          const r = store.recipeId[requireLiveSlot(meta)] ?? 0;
          return r === 0 ? undefined : (r as LabRecipeId);
        },
      };
      const forceDesc: PropertyDescriptor = {
        enumerable: true,
        get: () =>
          ((store.flags[requireLiveSlot(meta)] ?? 0) & BUILDING_FLAGS.FORCE_ACCELERATION) !== 0,
      };
      if (session) {
        researchDesc.set = (v: boolean) => setLabResearchMode(session, id, v);
        recipeDesc.set = (v: LabRecipeId | undefined) => setFacilityRecipeId(session, id, v);
        forceDesc.set = (v: boolean) => setFacilityForceAcceleration(session, id, v);
      }
      Object.defineProperties(obj, {
        slots: {
          enumerable: true,
          get: () => {
            const slot = requireLiveSlot(meta);
            if ((store.stackBottomSlot[slot] ?? -1) >= 0) {
              return EMPTY_SLOTS;
            }
            return getSlotArray(endpointOwnerMeta, 12);
          },
        },
        researchMode: researchDesc,
        recipeId: recipeDesc,
        forceAcceleration: forceDesc,
        stackBottom: {
          enumerable: true,
          get: () => {
            const bottom = store.stackBottomSlot[requireLiveSlot(meta)] ?? -1;
            return bottom >= 0 ? (getReadHandleBySlot(store, bottom) as Lab) : undefined;
          },
        },
        stackTop: {
          enumerable: true,
          get: () => {
            const top = store.stackTopSlot[requireLiveSlot(meta)] ?? -1;
            return top >= 0 ? (getReadHandleBySlot(store, top) as Lab) : undefined;
          },
        },
      });
      break;
    }

    case BuildingKind.TeslaTower:
    case BuildingKind.WirelessPowerTower:
    case BuildingKind.SatelliteSubstation: {
      defineUprightReadProps(obj, meta);
      Object.defineProperties(obj, {
        connectedNodes: {
          enumerable: true,
          get: () => {
            const slot = requireLiveSlot(meta);
            const ids = getConnectedPowerNodeIds(store, slot);
            if (ids.length === 0) return Object.freeze([]);
            return Object.freeze(
              ids.map((nId) => getReadHandle(store, nId) as AnyBuilding & CanPower),
            );
          },
        },
        coveredBuildings: {
          enumerable: true,
          get: () => {
            const slot = requireLiveSlot(meta);
            const ids = getCoveredBuildingIds(store, slot);
            if (ids.length === 0) return Object.freeze([]);
            return Object.freeze(ids.map((bId) => getReadHandle(store, bId)));
          },
        },
      });
      break;
    }

    case BuildingKind.DepotMkI:
    case BuildingKind.DepotMkII: {
      defineUprightReadProps(obj, meta);
      const bannedDesc: PropertyDescriptor = {
        enumerable: true,
        get: () => {
          const slot = requireLiveSlot(meta);
          const dIdx = store.sparseIndex[slot] ?? -1;
          return dIdx >= 0 ? (store.depotPool.bannedCount[dIdx] ?? 0) : 0;
        },
      };
      if (session) {
        bannedDesc.set = (v: number) => setDepotBannedCount(session, id, v);
      }
      Object.defineProperties(obj, {
        slots: {
          enumerable: true,
          get: () => {
            requireLiveSlot(meta);
            return getSlotArray(endpointOwnerMeta, 12);
          },
        },
        bannedCount: bannedDesc,
        filterIds: {
          enumerable: true,
          get: (): readonly (ItemId | undefined)[] => {
            const slot = requireLiveSlot(meta);
            const dIdx = store.sparseIndex[slot] ?? -1;
            const cells = kind === BuildingKind.DepotMkI ? 30 : 60;
            const out: (ItemId | undefined)[] = new Array(cells);
            const base60 = dIdx * 60;
            for (let i = 0; i < cells; i += 1) {
              const f = dIdx >= 0 ? (store.depotPool.cellFilters[base60 + i] ?? 0) : 0;
              out[i] = f === 0 ? undefined : (f as ItemId);
            }
            return Object.freeze(out);
          },
        },
        stackBottom: {
          enumerable: true,
          get: () => {
            const bottom = store.stackBottomSlot[requireLiveSlot(meta)] ?? -1;
            return bottom >= 0
              ? (getReadHandleBySlot(store, bottom) as DepotMkI | DepotMkII | Splitter)
              : undefined;
          },
        },
        stackTop: {
          enumerable: true,
          get: () => {
            const top = store.stackTopSlot[requireLiveSlot(meta)] ?? -1;
            return top >= 0 ? (getReadHandleBySlot(store, top) as DepotMkI | DepotMkII) : undefined;
          },
        },
      });
      if (session) {
        Object.defineProperty(obj, "setFilter", {
          enumerable: true,
          value: (index: number, filterId: ItemId | undefined) => {
            setDepotCellFilter(session, id, index, filterId);
          },
        });
      }
      break;
    }

    case BuildingKind.StorageTank: {
      defineUprightReadProps(obj, meta);
      const inDesc: PropertyDescriptor = {
        enumerable: true,
        get: () =>
          ((store.flags[requireLiveSlot(meta)] ?? 0) & BUILDING_FLAGS.TANK_INPUT_ENABLED) !== 0,
      };
      const outDesc: PropertyDescriptor = {
        enumerable: true,
        get: () =>
          ((store.flags[requireLiveSlot(meta)] ?? 0) & BUILDING_FLAGS.TANK_OUTPUT_ENABLED) !== 0,
      };
      if (session) {
        inDesc.set = (v: boolean) => setTankInputEnabled(session, id, v);
        outDesc.set = (v: boolean) => setTankOutputEnabled(session, id, v);
      }
      Object.defineProperties(obj, {
        ports: {
          enumerable: true,
          get: () => {
            requireLiveSlot(meta);
            return getPortArray(endpointOwnerMeta, 4);
          },
        },
        inputEnabled: inDesc,
        outputEnabled: outDesc,
        stackBottom: {
          enumerable: true,
          get: () => {
            const bottom = store.stackBottomSlot[requireLiveSlot(meta)] ?? -1;
            return bottom >= 0 ? (getReadHandleBySlot(store, bottom) as StorageTank) : undefined;
          },
        },
        stackTop: {
          enumerable: true,
          get: () => {
            const top = store.stackTopSlot[requireLiveSlot(meta)] ?? -1;
            return top >= 0 ? (getReadHandleBySlot(store, top) as StorageTank) : undefined;
          },
        },
      });
      break;
    }
  }

  Object.freeze(obj);
  BUILDING_META.set(obj, meta);
  return obj as unknown as AnyBuilding | AnyBuildingDraft;
}

function getReadHandle(store: FactoryStore, buildingId: number): AnyBuilding {
  let cache = READ_HANDLE_CACHE.get(store);
  if (cache === undefined) {
    cache = new Map();
    READ_HANDLE_CACHE.set(store, cache);
  }
  const existing = cache.get(buildingId);
  if (existing !== undefined) {
    return existing;
  }
  const slot = requireSlot(store, buildingId);
  const kind = CODE_TO_KIND[store.kind[slot] ?? 0] ?? BuildingKind.ConveyorBelt;
  const handle = createBuildingHandle(store, buildingId, kind) as AnyBuilding;
  cache.set(buildingId, handle);
  return handle;
}

function getReadHandleBySlot(store: FactoryStore, slot: number): AnyBuilding {
  const id = store.buildingId[slot] ?? 0;
  return getReadHandle(store, id);
}

function requireEndpointMeta(
  endpoint: unknown,
  store: FactoryStore,
):
  | { readonly kind: "port"; readonly meta: PortMeta }
  | { readonly kind: "slot"; readonly meta: SlotMeta }
  | { readonly kind: "sorter"; readonly meta: SorterEndpointMeta } {
  if (endpoint !== null && typeof endpoint === "object") {
    const pMeta = PORT_META.get(endpoint);
    if (pMeta !== undefined) {
      if (pMeta.owner.store !== store) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_ARGUMENT,
          "Port handle does not belong to this factory.",
        );
      }
      requireLiveSlot(pMeta.owner);
      return { kind: "port", meta: pMeta };
    }
    const sMeta = SLOT_META.get(endpoint);
    if (sMeta !== undefined) {
      if (sMeta.owner.store !== store) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_ARGUMENT,
          "Slot handle does not belong to this factory.",
        );
      }
      requireLiveSlot(sMeta.owner);
      return { kind: "slot", meta: sMeta };
    }
    const seMeta = SORTER_END_META.get(endpoint);
    if (seMeta !== undefined) {
      if (seMeta.owner.store !== store) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_ARGUMENT,
          "Sorter endpoint does not belong to this factory.",
        );
      }
      requireLiveSlot(seMeta.owner);
      return { kind: "sorter", meta: seMeta };
    }
  }
  throw new FactoryError(
    FactoryErrorCode.INVALID_ARGUMENT,
    "Expected a valid Port, Slot, or SorterEndpoint handle.",
  );
}

function createDraftWrapper(
  session: EditSession,
  addedIds: Set<number>,
  draftHandleCache: Map<number, AnyBuildingDraft>,
): FactoryDraft {
  const store = session.store;

  const getDraftHandle = (id: number, kind: BuildingKind): AnyBuildingDraft => {
    const cached = draftHandleCache.get(id);
    if (cached !== undefined) {
      return cached;
    }
    const readHandle = getReadHandle(store, id);
    const readMeta = BUILDING_META.get(readHandle);
    const draftHandle = createBuildingHandle(
      store,
      id,
      kind,
      session,
      readMeta,
    ) as AnyBuildingDraft;
    draftHandleCache.set(id, draftHandle);
    return draftHandle;
  };

  const getDraftHandleBySlot = (slot: number): AnyBuildingDraft => {
    const id = store.buildingId[slot] ?? 0;
    const kind = CODE_TO_KIND[store.kind[slot] ?? 0] ?? BuildingKind.ConveyorBelt;
    return getDraftHandle(id, kind);
  };

  const draft: Record<string, unknown> = {
    getBuilding(id: number): AnyBuildingDraft | undefined {
      const slot = slotOf(store, id);
      return slot >= 0 ? getDraftHandleBySlot(slot) : undefined;
    },

    add(options: BuildingInitOptions): AnyBuildingDraft {
      session.assertOpen();
      const result = session.add(options);
      addedIds.add(result.id);
      syncAddonIndexAfterAdd(session, result.slot);
      return getDraftHandleBySlot(result.slot);
    },

    remove(building: Building | number): boolean {
      session.assertOpen();
      let id: number;
      if (typeof building === "number") {
        if (!Number.isInteger(building) || building < 1) {
          throw new FactoryError(
            FactoryErrorCode.INVALID_ARGUMENT,
            `Invalid building ID: ${building}.`,
          );
        }
        id = building;
      } else {
        const meta = requireSameStoreBuilding(building, store, true);
        if (meta.rolledBack) {
          return false;
        }
        id = meta.id;
      }
      const slot = slotOf(store, id);
      if (slot < 0) {
        return false;
      }
      const removalInfo = captureAddonRemovalInfo(store, slot);
      const removed = session.remove(id);
      if (removed) {
        syncAddonIndexAfterRemove(session, removalInfo);
      }
      return removed;
    },

    connect(a: unknown, b: unknown, offset = 0): void {
      session.assertOpen();
      if (a !== null && typeof a === "object" && PORT_META.has(a)) {
        const ep = requireEndpointMeta(a, store);
        const target = requireSameStoreBuilding(b, store);
        if (ep.kind !== "port" || target.kind !== BuildingKind.ConveyorBelt) {
          throw new FactoryError(
            FactoryErrorCode.INVALID_ARGUMENT,
            "Port output must connect to a conveyor belt.",
          );
        }
        connectPortToBelt(session, ep.meta.owner.id, ep.meta.portIndex, target.id);
        return;
      }
      if (a !== null && typeof a === "object" && SLOT_META.has(a)) {
        const ep = requireEndpointMeta(a, store);
        const target = requireSameStoreBuilding(b, store);
        if (ep.kind !== "slot" || target.kind !== BuildingKind.Sorter) {
          throw new FactoryError(
            FactoryErrorCode.INVALID_ARGUMENT,
            "Facility slot must connect to a sorter.",
          );
        }
        connectSlotToSorter(session, ep.meta.owner.id, ep.meta.slotIndex, target.id);
        return;
      }

      const source = requireSameStoreBuilding(a, store);
      if (b !== null && typeof b === "object" && PORT_META.has(b)) {
        const ep = requireEndpointMeta(b, store);
        if (ep.kind !== "port" || source.kind !== BuildingKind.ConveyorBelt) {
          throw new FactoryError(
            FactoryErrorCode.INVALID_ARGUMENT,
            "Only a conveyor belt can connect into a port.",
          );
        }
        connectBeltToPort(session, source.id, ep.meta.owner.id, ep.meta.portIndex);
        return;
      }
      if (b !== null && typeof b === "object" && SLOT_META.has(b)) {
        const ep = requireEndpointMeta(b, store);
        if (ep.kind !== "slot" || source.kind !== BuildingKind.Sorter) {
          throw new FactoryError(
            FactoryErrorCode.INVALID_ARGUMENT,
            "Only a sorter can connect into a facility slot.",
          );
        }
        connectSorterToSlot(session, source.id, ep.meta.owner.id, ep.meta.slotIndex);
        return;
      }

      const target = requireSameStoreBuilding(b, store);
      if (source.kind === BuildingKind.ConveyorBelt && target.kind === BuildingKind.ConveyorBelt) {
        connectBeltToBelt(session, source.id, target.id);
        return;
      }
      if (source.kind === BuildingKind.ConveyorBelt && target.kind === BuildingKind.Sorter) {
        connectBeltToSorter(session, source.id, target.id, offset);
        return;
      }
      if (source.kind === BuildingKind.Sorter && target.kind === BuildingKind.ConveyorBelt) {
        connectSorterToBelt(session, source.id, target.id, offset);
        return;
      }

      throw new FactoryError(
        FactoryErrorCode.INVALID_ARGUMENT,
        "Unsupported building connection pair.",
      );
    },

    disconnect(a: unknown, b?: unknown): void {
      session.assertOpen();
      if (b === undefined) {
        const ep = requireEndpointMeta(a, store);
        if (ep.kind === "port") {
          disconnectPortEndpoint(session, ep.meta.owner.id, ep.meta.portIndex);
          return;
        }
        if (ep.kind === "slot") {
          disconnectSlotEndpoint(session, ep.meta.owner.id, ep.meta.slotIndex);
          return;
        }
        disconnectSorterEndpoint(session, ep.meta.owner.id, ep.meta.end);
        return;
      }

      if (a !== null && typeof a === "object" && PORT_META.has(a)) {
        const ep = requireEndpointMeta(a, store);
        const target = requireSameStoreBuilding(b, store);
        if (ep.kind !== "port" || target.kind !== BuildingKind.ConveyorBelt) {
          throw new FactoryError(
            FactoryErrorCode.INVALID_ARGUMENT,
            "Port disconnect pair requires a conveyor belt target.",
          );
        }
        disconnectPortToBelt(session, ep.meta.owner.id, ep.meta.portIndex, target.id);
        return;
      }
      if (a !== null && typeof a === "object" && SLOT_META.has(a)) {
        const ep = requireEndpointMeta(a, store);
        const target = requireSameStoreBuilding(b, store);
        if (ep.kind !== "slot" || target.kind !== BuildingKind.Sorter) {
          throw new FactoryError(
            FactoryErrorCode.INVALID_ARGUMENT,
            "Slot disconnect pair requires a sorter target.",
          );
        }
        disconnectSlotToSorter(session, ep.meta.owner.id, ep.meta.slotIndex, target.id);
        return;
      }

      const source = requireSameStoreBuilding(a, store);
      if (b !== null && typeof b === "object" && PORT_META.has(b)) {
        const ep = requireEndpointMeta(b, store);
        if (ep.kind !== "port" || source.kind !== BuildingKind.ConveyorBelt) {
          throw new FactoryError(
            FactoryErrorCode.INVALID_ARGUMENT,
            "Belt-to-port disconnect pair requires a conveyor belt source.",
          );
        }
        disconnectBeltToPort(session, source.id, ep.meta.owner.id, ep.meta.portIndex);
        return;
      }
      if (b !== null && typeof b === "object" && SLOT_META.has(b)) {
        const ep = requireEndpointMeta(b, store);
        if (ep.kind !== "slot" || source.kind !== BuildingKind.Sorter) {
          throw new FactoryError(
            FactoryErrorCode.INVALID_ARGUMENT,
            "Sorter-to-slot disconnect pair requires a sorter source.",
          );
        }
        disconnectSorterToSlot(session, source.id, ep.meta.owner.id, ep.meta.slotIndex);
        return;
      }

      const target = requireSameStoreBuilding(b, store);
      if (source.kind === BuildingKind.ConveyorBelt && target.kind === BuildingKind.ConveyorBelt) {
        disconnectBeltToBelt(session, source.id, target.id);
        return;
      }
      if (source.kind === BuildingKind.ConveyorBelt && target.kind === BuildingKind.Sorter) {
        disconnectBeltToSorter(session, source.id, target.id);
        return;
      }
      if (source.kind === BuildingKind.Sorter && target.kind === BuildingKind.ConveyorBelt) {
        disconnectSorterToBelt(session, source.id, target.id);
        return;
      }

      throw new FactoryError(
        FactoryErrorCode.INVALID_ARGUMENT,
        "Unsupported building disconnection pair.",
      );
    },

    disconnectAll(building: Building | number): void {
      session.assertOpen();
      let id: number;
      if (typeof building === "number") {
        if (!Number.isInteger(building)) {
          throw new FactoryError(
            FactoryErrorCode.INVALID_ARGUMENT,
            `Invalid building ID: ${building}.`,
          );
        }
        id = building;
      } else {
        const meta = requireSameStoreBuilding(building, store, true);
        if (meta.rolledBack) {
          return;
        }
        id = meta.id;
      }
      disconnectAllConnections(session, id);
    },

    stack(top: unknown, bottom: unknown): void {
      session.assertOpen();
      const topMeta = requireSameStoreBuilding(top, store);
      const bottomMeta = requireSameStoreBuilding(bottom, store);
      stackBuildings(session, topMeta.id, bottomMeta.id);
    },

    unstack(building: CanStack): void {
      session.assertOpen();
      const meta = requireSameStoreBuilding(building, store);
      if (
        meta.kind !== BuildingKind.Splitter &&
        meta.kind !== BuildingKind.Lab &&
        meta.kind !== BuildingKind.DepotMkI &&
        meta.kind !== BuildingKind.DepotMkII &&
        meta.kind !== BuildingKind.StorageTank
      ) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_ARGUMENT,
          "Building kind does not support stacking.",
        );
      }
      unstackBuilding(session, meta.id);
    },
  };

  Object.defineProperty(draft, "buildings", {
    enumerable: true,
    get: (): readonly AnyBuildingDraft[] => {
      const list: AnyBuildingDraft[] = new Array(store.count);
      for (let i = 0; i < store.count; i += 1) {
        list[i] = getDraftHandleBySlot(i);
      }
      return Object.freeze(list);
    },
  });

  Object.freeze(draft);
  const typedDraft = draft as unknown as FactoryDraft;
  DRAFT_SESSION.set(typedDraft, session);
  return typedDraft;
}

/** Wraps an internal {@link FactoryStore} inside a strictly read-only {@link Factory} handle. */
export function wrapFactoryStore(store: FactoryStore): Factory {
  const columns = createFactoryColumns(store);
  Object.freeze(columns);

  const factoryObj: Record<string, unknown> = {
    getBuilding(id: number): AnyBuilding | undefined {
      const slot = slotOf(store, id);
      return slot >= 0 ? getReadHandleBySlot(store, slot) : undefined;
    },

    edit(fn: (draft: FactoryDraft) => void): FactoryPatch | undefined {
      if (typeof fn !== "function") {
        throw new FactoryError(
          FactoryErrorCode.INVALID_ARGUMENT,
          "Edit callback must be a function.",
        );
      }
      const addedIds = new Set<number>();
      const draftHandleCache = new Map<number, AnyBuildingDraft>();
      try {
        const patch = runEdit(store, (session) => {
          const draft = createDraftWrapper(session, addedIds, draftHandleCache);
          fn(draft);
        });
        commitAddonIndex(store);
        const readCache = READ_HANDLE_CACHE.get(store);
        if (readCache !== undefined) {
          for (const cachedId of readCache.keys()) {
            if (slotOf(store, cachedId) < 0) {
              readCache.delete(cachedId);
            }
          }
        }
        return patch;
      } catch (error) {
        invalidateAddonIndex(store);
        const readCache = READ_HANDLE_CACHE.get(store);
        for (const addedId of addedIds) {
          const draftHandle = draftHandleCache.get(addedId);
          if (draftHandle !== undefined) {
            const meta = BUILDING_META.get(draftHandle);
            if (meta !== undefined) {
              meta.rolledBack = true;
            }
          }
          const readHandle = readCache?.get(addedId);
          if (readHandle !== undefined) {
            const rMeta = BUILDING_META.get(readHandle);
            if (rMeta !== undefined) {
              rMeta.rolledBack = true;
            }
            readCache?.delete(addedId);
          }
        }
        throw error;
      }
    },

    apply(patch: FactoryPatch): FactoryPatch {
      const inverse = applyPatch(store, patch);
      invalidateAddonIndex(store);
      const readCache = READ_HANDLE_CACHE.get(store);
      if (readCache !== undefined) {
        for (const cachedId of readCache.keys()) {
          if (slotOf(store, cachedId) < 0) {
            readCache.delete(cachedId);
          }
        }
      }
      return inverse;
    },

    clone(selection?: readonly (Building | number)[]): Factory {
      if (selection === undefined) {
        return wrapFactoryStore(cloneFactoryStore(store));
      }
      if (!Array.isArray(selection)) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_ARGUMENT,
          "Clone selection must be an array of building handles or IDs.",
        );
      }
      const ids: number[] = new Array(selection.length);
      for (let i = 0; i < selection.length; i += 1) {
        const entry = selection[i];
        if (typeof entry === "number") {
          ids[i] = entry;
        } else {
          const meta = requireSameStoreBuilding(entry, store);
          ids[i] = meta.id;
        }
      }
      return wrapFactoryStore(cloneFactoryStoreSelection(store, ids));
    },
  };

  Object.defineProperties(factoryObj, {
    columns: {
      enumerable: true,
      get: () => columns,
    },
    buildings: {
      enumerable: true,
      get: (): readonly AnyBuilding[] => {
        const list: AnyBuilding[] = new Array(store.count);
        for (let i = 0; i < store.count; i += 1) {
          list[i] = getReadHandleBySlot(store, i);
        }
        return Object.freeze(list);
      },
    },
  });

  Object.freeze(factoryObj);
  const typedFactory = factoryObj as unknown as Factory;
  FACTORY_STORE.set(typedFactory, store);
  return typedFactory;
}

/** Creates a new empty {@link Factory}. */
export function createFactory(): Factory {
  return wrapFactoryStore(createFactoryStore());
}

/** Encodes a {@link Factory} into uncompressed v1 binary format (`"DSPW"` + CRC32). */
export function encodeFactorySnapshot(factory: Factory): Uint8Array {
  return encodeFactoryStoreV1(requireFactoryStore(factory));
}

/** Decodes an independent {@link Factory} from uncompressed v1 binary bytes. */
export function decodeFactorySnapshot(bytes: Uint8Array): Factory {
  return wrapFactoryStore(decodeFactoryStoreV1(bytes));
}

/** Projects a {@link Factory} into a native DSP blueprint. */
export function projectFactoryToBlueprint(factory: Factory, options?: BlueprintExportOptions) {
  return factoryStoreToBlueprint(requireFactoryStore(factory), options);
}

/** Projects a decoded native DSP blueprint into a new {@link Factory}. */
export function projectBlueprintToFactory(
  blueprint: Parameters<typeof blueprintToFactoryStore>[0],
): Factory {
  return wrapFactoryStore(blueprintToFactoryStore(blueprint));
}
