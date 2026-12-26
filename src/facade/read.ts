/**
 * Read-only building handle hierarchy, view-scoped traversal caches, and `Factory`/`FactoryView`
 * wrappers for `@dspws/core`.
 *
 * Intentionally decoupled from draft mutation validators, connection mutators, binary snapshots,
 * and native blueprint projection so read-only consumers and diagnostics workers tree-shake them.
 */
import {
  resolveAmmoBelt,
  resolveAttachedSprayCoaters,
  resolveAttachedTrafficMonitors,
  resolveAttachedTurrets,
  resolveCargoBelt,
  resolveMonitoredBelt,
  resolveProliferatorBelt,
} from "../analysis/addons.js";
import { resolveBeltPath, resolveMainInputBelt } from "../analysis/belt-path.js";
import {
  resolveAdvancedMiningMachineArea,
  resolveMiningMachineArea,
  resolveWaterPumpIntakes,
} from "../analysis/extraction.js";
import {
  resolveConnectedPowerNodes,
  resolvePoweredBuildings,
  resolvePowerPlug,
  resolvePowerSuppliers,
  resolvePowerTerminal,
} from "../analysis/power.js";
import { resolveSorterSpeed } from "../analysis/sorter.js";
import {
  BUILDING_SPECS,
  type BuildingItemId,
  type GroundCombatDroneItemId,
  type ItemId,
  type LabRecipeId,
  type SignalIconId,
  type ToneId,
} from "../catalog.js";
import type {
  AmmoTurret,
  AnyBuilding,
  AutomaticPiler,
  BuildingCollection,
  ConstructionDronePriority,
  ConveyorBelt,
  ConveyorBeltPath,
  ConveyorBeltSignal,
  DepotMkI,
  DepotMkII,
  DistributorDeliveryMode,
  EnergyExchangerMode,
  Factory,
  FactoryBuildingCollection,
  FactoryView,
  HasPorts,
  HasSlots,
  HoloBeaconDetailLevel,
  HoloBeaconVisibility,
  Lab,
  PlayerDeliveryMode,
  Port,
  PowerConsumer,
  PowerNode,
  PowerSupplier,
  RayReceiverMode,
  Slot,
  Sorter,
  SorterEndpoint,
  SorterSpeed,
  Splitter,
  SplitterLayout,
  SprayCoater,
  SprayCoaterBeltRole,
  StationStore,
  StationStoreSandboxMode,
  StorageTank,
  TrafficMonitor,
  TrafficMonitorComparison,
  TrafficMonitorSandboxMode,
  TrafficMonitorSoundFalloff,
  TrafficMonitorTrigger,
  TransportMode,
  TurretTargetPriority,
} from "../contracts.js";
import { cloneFactoryStoreView } from "../engine/clone.js";
import { createBuildingColumns } from "../engine/columns-view.js";
import type { EditSession } from "../engine/edit-patch.js";
import { FactoryError, FactoryErrorCode } from "../engine/error.js";
import {
  BATTLE_BASE_DEFAULT_DRONE_MASK,
  BATTLE_BASE_DRONE_CODE_TO_ID,
  BATTLE_BASE_DRONE_SLOT_COUNT,
  type BeltAux,
  BUILDING_FLAGS,
  BuildingKind,
  CODE_TO_KIND,
  createFactoryStore,
  type FactoryStore,
  getPortPoolForKind,
  getSlotPoolForKind,
  HOLO_BEACON_DEFAULT_COLOR,
  HOLO_BEACON_DEFAULT_DETAIL_LEVEL,
  HOLO_BEACON_DEFAULT_HEIGHT_CM,
  HOLO_BEACON_DEFAULT_RADIUS_CM,
  HOLO_BEACON_DEFAULT_VISIBILITY,
  PORT_DIR,
  requireSlot,
  SLOT_DIR,
  SORTER_TARGET_KIND,
  STATION_PORT_STRIDE,
  STATION_STORAGE_STRIDE,
  slotOf,
  subscribeCommit,
} from "../engine/factory-store.js";
import {
  type BuildingSelector,
  createFilteredViewBinding,
  createRootViewBinding,
  type FactoryViewBinding,
  registerFactoryViewBinding,
  requireFactoryViewBinding,
} from "../engine/view.js";
import type { CircularSector, OrientedRect, Quaternion, Vector3 } from "../math/vec3.js";
import {
  assertNotEditing,
  ROOT_FACTORY_STORE,
  ROOT_FACTORY_VIEW,
  VIEW_READ_HANDLE_CACHE,
} from "./registry.js";

// Native DSP `MonitorComponent` stores target cargo in tenths of an item per `periodTicks` (60 ticks/s)
// and sound length in 1/10000 s units; falloff radii are stored in tenths of a metre.
const MONITOR_TICKS_PER_SECOND = 60;
const MONITOR_TENTHS_PER_UNIT = 10;
const MONITOR_SOUND_LENGTH_PER_SECOND = 10000;

export function readMonitorTargetItemsPerMinute(store: FactoryStore, mIdx: number): number {
  const bytes = store.monitorPool.targetCargoBytes[mIdx] ?? 0;
  const periodTicks = store.monitorPool.periodTicks[mIdx] ?? 360;
  const targetCargoCount = Math.fround(bytes / MONITOR_TENTHS_PER_UNIT);
  return Math.fround(Math.fround(targetCargoCount * (MONITOR_TICKS_PER_SECOND * 60)) / periodTicks);
}

export function readMonitorPeriodSeconds(store: FactoryStore, mIdx: number): number {
  const periodTicks = store.monitorPool.periodTicks[mIdx] ?? 360;
  return Math.fround(Math.round((periodTicks / MONITOR_TICKS_PER_SECOND) * 100) / 100);
}

export function readMonitorSoundLengthSeconds(store: FactoryStore, mIdx: number): number {
  const soundLength = store.monitorPool.soundLength[mIdx] ?? 40000;
  return Math.fround(soundLength / MONITOR_SOUND_LENGTH_PER_SECOND);
}

export function readMonitorSoundFalloff(
  store: FactoryStore,
  mIdx: number,
): { readonly inner: number; readonly outer: number } {
  const inner = store.monitorPool.innerFalloff[mIdx] ?? 240;
  const outer = store.monitorPool.outerFalloff[mIdx] ?? 720;
  return Object.freeze({
    inner: Math.fround(inner / MONITOR_TENTHS_PER_UNIT),
    outer: Math.fround(outer / MONITOR_TENTHS_PER_UNIT),
  });
}

const READ_PORTS_CACHE = new WeakMap<BaseBuildingHandle, readonly Port[]>();
const READ_SLOTS_CACHE = new WeakMap<BaseBuildingHandle, readonly Slot[]>();
const READ_SORTER_ENDS_CACHE = new WeakMap<
  BaseBuildingHandle,
  { readonly input: SorterEndpoint; readonly output: SorterEndpoint }
>();
const READ_STATION_STORAGE_CACHE = new WeakMap<BaseBuildingHandle, readonly StationStore[]>();
const READ_MINER_STORE_CACHE = new WeakMap<BaseBuildingHandle, Omit<StationStore, "itemId">>();

const EMPTY_HANDLES: readonly never[] = Object.freeze([]);

// Private `#` fields prevent forged objects from impersonating live handles; `#rolledBack` permanently
// invalidates handles created inside an aborted `editFactory` transaction even after `slotGen` stays unchanged.
export class BaseBuildingHandle {
  #viewBinding: FactoryViewBinding;
  #store: FactoryStore;
  #id: number;
  #kind: BuildingKind;
  #gen: number;
  #rolledBack: boolean;
  #session: EditSession | undefined;

  constructor(
    viewBinding: FactoryViewBinding,
    id: number,
    kind: BuildingKind,
    gen: number,
    session: EditSession | undefined,
  ) {
    this.#viewBinding = viewBinding;
    this.#store = viewBinding.store;
    this.#id = id;
    this.#kind = kind;
    this.#gen = gen;
    this.#rolledBack = false;
    this.#session = session;
    Object.freeze(this);
  }

  static from(obj: unknown): BaseBuildingHandle | undefined {
    if (obj !== null && typeof obj === "object" && #id in obj) {
      return obj as BaseBuildingHandle;
    }
    return undefined;
  }

  static require(obj: unknown): BaseBuildingHandle {
    const handle = BaseBuildingHandle.from(obj);
    if (handle === undefined) {
      throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Expected a building handle.");
    }
    return handle;
  }

  static viewBindingOf(h: BaseBuildingHandle): FactoryViewBinding {
    return h.#viewBinding;
  }

  static storeOf(h: BaseBuildingHandle): FactoryStore {
    return h.#store;
  }

  static idOf(h: BaseBuildingHandle): number {
    return h.#id;
  }

  static kindOf(h: BaseBuildingHandle): BuildingKind {
    return h.#kind;
  }

  static genOf(h: BaseBuildingHandle): number {
    return h.#gen;
  }

  static isRolledBack(h: BaseBuildingHandle): boolean {
    return h.#rolledBack;
  }

  static markRolledBack(h: BaseBuildingHandle): void {
    h.#rolledBack = true;
  }

  static sessionOf(h: BaseBuildingHandle): EditSession | undefined {
    return h.#session;
  }

  static requireSession(h: BaseBuildingHandle): EditSession {
    const session = h.#session;
    if (session === undefined) {
      throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Building handle is read-only.");
    }
    return session;
  }

  static isRemoved(h: BaseBuildingHandle): boolean {
    if (h.#rolledBack) {
      return true;
    }
    const slot = slotOf(h.#store, h.#id);
    return slot < 0 || (h.#store.slotGen[slot] ?? 0) !== h.#gen;
  }

  static requireLiveSlot(h: BaseBuildingHandle): number {
    if (h.#rolledBack) {
      throw new FactoryError(
        FactoryErrorCode.BUILDING_REMOVED,
        `Building ${h.#id} has been removed or rolled back.`,
      );
    }
    const slot = requireSlot(h.#store, h.#id);
    if ((h.#store.slotGen[slot] ?? 0) !== h.#gen) {
      throw new FactoryError(
        FactoryErrorCode.BUILDING_REMOVED,
        `Building ${h.#id} has been removed or rolled back.`,
      );
    }
    return slot;
  }
}

export class PortHandle {
  #owner: BaseBuildingHandle;
  #portIndex: number;

  constructor(owner: BaseBuildingHandle, portIndex: number) {
    this.#owner = owner;
    this.#portIndex = portIndex;
    Object.freeze(this);
  }

  static from(obj: unknown): PortHandle | undefined {
    if (obj !== null && typeof obj === "object" && #portIndex in obj) {
      return obj as PortHandle;
    }
    return undefined;
  }

  static require(obj: unknown): PortHandle {
    const handle = PortHandle.from(obj);
    if (handle === undefined) {
      throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Expected a Port handle.");
    }
    return handle;
  }

  static ownerOf(p: PortHandle): BaseBuildingHandle {
    return p.#owner;
  }

  static indexOf(p: PortHandle): number {
    return p.#portIndex;
  }
}

export class SlotHandle {
  #owner: BaseBuildingHandle;
  #slotIndex: number;

  constructor(owner: BaseBuildingHandle, slotIndex: number) {
    this.#owner = owner;
    this.#slotIndex = slotIndex;
    Object.freeze(this);
  }

  static from(obj: unknown): SlotHandle | undefined {
    if (obj !== null && typeof obj === "object" && #slotIndex in obj) {
      return obj as SlotHandle;
    }
    return undefined;
  }

  static require(obj: unknown): SlotHandle {
    const handle = SlotHandle.from(obj);
    if (handle === undefined) {
      throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Expected a Slot handle.");
    }
    return handle;
  }

  static ownerOf(s: SlotHandle): BaseBuildingHandle {
    return s.#owner;
  }

  static indexOf(s: SlotHandle): number {
    return s.#slotIndex;
  }
}

export class SorterEndpointHandle {
  #owner: BaseBuildingHandle;
  #end: "in" | "out";

  constructor(owner: BaseBuildingHandle, end: "in" | "out") {
    this.#owner = owner;
    this.#end = end;
    Object.freeze(this);
  }

  static from(obj: unknown): SorterEndpointHandle | undefined {
    if (obj !== null && typeof obj === "object" && #end in obj) {
      return obj as SorterEndpointHandle;
    }
    return undefined;
  }

  static require(obj: unknown): SorterEndpointHandle {
    const handle = SorterEndpointHandle.from(obj);
    if (handle === undefined) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_ARGUMENT,
        "Expected a SorterEndpoint handle.",
      );
    }
    return handle;
  }

  static ownerOf(ep: SorterEndpointHandle): BaseBuildingHandle {
    return ep.#owner;
  }

  static endOf(ep: SorterEndpointHandle): "in" | "out" {
    return ep.#end;
  }
}

export interface LiveHandleInfo {
  readonly viewBinding: FactoryViewBinding;
  readonly store: FactoryStore;
  readonly slot: number;
  readonly id: number;
  readonly kind: BuildingKind;
}

/** Validates an incoming public building handle and extracts its live binding and slot. */
export function requireLiveHandleInfo(
  obj: unknown,
  expectedKinds?: readonly BuildingKind[],
  label = "building handle",
): LiveHandleInfo {
  const h = BaseBuildingHandle.from(obj);
  if (h === undefined) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, `Expected a valid ${label}.`);
  }
  const slot = BaseBuildingHandle.requireLiveSlot(h);
  const kind = BaseBuildingHandle.kindOf(h);
  if (expectedKinds !== undefined && !expectedKinds.includes(kind)) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, `Expected ${label}, got ${kind}.`);
  }
  const viewBinding = BaseBuildingHandle.viewBindingOf(h);
  if (!viewBinding.includesSlot(slot)) {
    throw new FactoryError(
      FactoryErrorCode.BUILDING_REMOVED,
      `Building ${BaseBuildingHandle.idOf(h)} is not present in this FactoryView.`,
    );
  }
  return {
    viewBinding,
    store: BaseBuildingHandle.storeOf(h),
    slot,
    id: BaseBuildingHandle.idOf(h),
    kind,
  };
}

/** Returns a cached read-only handle for `slot` scoped to `viewBinding`. */
export function getBuildingHandleBySlot(
  viewBinding: FactoryViewBinding,
  slot: number,
): AnyBuilding {
  return getReadHandleBySlot(viewBinding, slot);
}

export function requireSameStoreBuilding(
  building: unknown,
  store: FactoryStore,
  allowRemoved = false,
): BaseBuildingHandle {
  const handle = BaseBuildingHandle.from(building);
  if (handle === undefined) {
    if (building === null || typeof building !== "object") {
      throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Expected a building handle.");
    }
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Building handle does not belong to this factory.",
    );
  }
  if (BaseBuildingHandle.storeOf(handle) !== store) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Building handle does not belong to this factory.",
    );
  }
  if (!allowRemoved) {
    BaseBuildingHandle.requireLiveSlot(handle);
  }
  return handle;
}

/**
 * Resolves the canonical read-only handle to own cached Port/Slot sub-handles so draft and
 * read facades share endpoint identity and keep `READ_*_CACHE` tied to the read handle.
 */
function resolveEndpointOwner(h: BaseBuildingHandle): BaseBuildingHandle {
  if (BaseBuildingHandle.sessionOf(h) !== undefined) {
    return getReadHandle(
      BaseBuildingHandle.viewBindingOf(h),
      BaseBuildingHandle.idOf(h),
    ) as unknown as BaseBuildingHandle;
  }
  return h;
}

function freezeVec3(x: number, y: number, z: number): Vector3 {
  return Object.freeze({ x, y, z });
}

function freezeQuat(x: number, y: number, z: number, w: number): Quaternion {
  return Object.freeze({ x, y, z, w });
}

function readPortBelt(thisArg: unknown, expectedDir: number): ConveyorBelt | undefined {
  const p = PortHandle.require(thisArg);
  const owner = PortHandle.ownerOf(p);
  const store = BaseBuildingHandle.storeOf(owner);
  const slot = BaseBuildingHandle.requireLiveSlot(owner);
  const sIdx = store.sparseIndex[slot] ?? -1;
  if (sIdx < 0) return undefined;
  const kindCode = store.kind[slot] ?? 0;
  const pool = getPortPoolForKind(store, kindCode);
  if (pool === null) return undefined;
  const off = sIdx * pool.stride + PortHandle.indexOf(p);
  if (pool.portDirs[off] !== expectedDir) return undefined;
  const beltSlot = pool.portBeltSlots[off] ?? -1;
  const view = BaseBuildingHandle.viewBindingOf(owner);
  return beltSlot >= 0 && view.includesSlot(beltSlot)
    ? (getReadHandleBySlot(view, beltSlot) as ConveyorBelt)
    : undefined;
}

Object.defineProperties(PortHandle.prototype, {
  building: {
    enumerable: true,
    get(this: unknown): AnyBuilding & HasPorts {
      return PortHandle.ownerOf(PortHandle.require(this)) as unknown as AnyBuilding & HasPorts;
    },
  },
  index: {
    enumerable: true,
    get(this: unknown): number {
      return PortHandle.indexOf(PortHandle.require(this));
    },
  },
  inputBelt: {
    enumerable: true,
    get(this: unknown): ConveyorBelt | undefined {
      return readPortBelt(this, PORT_DIR.Input);
    },
  },
  outputBelt: {
    enumerable: true,
    get(this: unknown): ConveyorBelt | undefined {
      return readPortBelt(this, PORT_DIR.Output);
    },
  },
});
Object.freeze(PortHandle.prototype);

function readSlotSorter(thisArg: unknown, expectedDir: number): Sorter | undefined {
  const s = SlotHandle.require(thisArg);
  const owner = SlotHandle.ownerOf(s);
  const store = BaseBuildingHandle.storeOf(owner);
  const slot = BaseBuildingHandle.requireLiveSlot(owner);
  const sIdx = store.sparseIndex[slot] ?? -1;
  if (sIdx < 0) return undefined;
  const kindCode = store.kind[slot] ?? 0;
  const pool = getSlotPoolForKind(store, kindCode);
  if (pool === null) return undefined;
  const off = sIdx * 12 + SlotHandle.indexOf(s);
  if (pool.slotDirs[off] !== expectedDir) return undefined;
  const sorterSlot = pool.slotSorterSlots[off] ?? -1;
  const view = BaseBuildingHandle.viewBindingOf(owner);
  return sorterSlot >= 0 && view.includesSlot(sorterSlot)
    ? (getReadHandleBySlot(view, sorterSlot) as Sorter)
    : undefined;
}

Object.defineProperties(SlotHandle.prototype, {
  building: {
    enumerable: true,
    get(this: unknown): AnyBuilding & HasSlots {
      return SlotHandle.ownerOf(SlotHandle.require(this)) as unknown as AnyBuilding & HasSlots;
    },
  },
  index: {
    enumerable: true,
    get(this: unknown): number {
      return SlotHandle.indexOf(SlotHandle.require(this));
    },
  },
  inputSorter: {
    enumerable: true,
    get(this: unknown): Sorter | undefined {
      return readSlotSorter(this, SLOT_DIR.Input);
    },
  },
  outputSorter: {
    enumerable: true,
    get(this: unknown): Sorter | undefined {
      return readSlotSorter(this, SLOT_DIR.Output);
    },
  },
});
Object.freeze(SlotHandle.prototype);

Object.defineProperties(SorterEndpointHandle.prototype, {
  building: {
    enumerable: true,
    get(this: unknown): Sorter {
      return SorterEndpointHandle.ownerOf(SorterEndpointHandle.require(this)) as unknown as Sorter;
    },
  },
  position: {
    enumerable: true,
    get(this: unknown): Vector3 {
      const ep = SorterEndpointHandle.require(this);
      const owner = SorterEndpointHandle.ownerOf(ep);
      const store = BaseBuildingHandle.storeOf(owner);
      const slot = BaseBuildingHandle.requireLiveSlot(owner);
      return SorterEndpointHandle.endOf(ep) === "in"
        ? freezeVec3(store.posX[slot] ?? 0, store.posY[slot] ?? 0, store.posZ[slot] ?? 0)
        : freezeVec3(store.endPosX[slot] ?? 0, store.endPosY[slot] ?? 0, store.endPosZ[slot] ?? 0);
    },
  },
  rotation: {
    enumerable: true,
    get(this: unknown): Quaternion {
      const ep = SorterEndpointHandle.require(this);
      const owner = SorterEndpointHandle.ownerOf(ep);
      const store = BaseBuildingHandle.storeOf(owner);
      const slot = BaseBuildingHandle.requireLiveSlot(owner);
      const sIdx = store.sparseIndex[slot] ?? -1;
      const sp = store.sorterPool;
      return SorterEndpointHandle.endOf(ep) === "in"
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
  },
  offset: {
    enumerable: true,
    get(this: unknown): number | undefined {
      const ep = SorterEndpointHandle.require(this);
      const owner = SorterEndpointHandle.ownerOf(ep);
      const store = BaseBuildingHandle.storeOf(owner);
      const slot = BaseBuildingHandle.requireLiveSlot(owner);
      const sIdx = store.sparseIndex[slot] ?? -1;
      const sp = store.sorterPool;
      const isIn = SorterEndpointHandle.endOf(ep) === "in";
      const targetKind = isIn ? (sp.inTargetKind[sIdx] ?? 0) : (sp.outTargetKind[sIdx] ?? 0);
      if (targetKind !== SORTER_TARGET_KIND.Belt) {
        return undefined;
      }
      return isIn ? (sp.inOffset[sIdx] ?? 0) : (sp.outOffset[sIdx] ?? 0);
    },
  },
  belt: {
    enumerable: true,
    get(this: unknown): ConveyorBelt | undefined {
      const ep = SorterEndpointHandle.require(this);
      const owner = SorterEndpointHandle.ownerOf(ep);
      const store = BaseBuildingHandle.storeOf(owner);
      const slot = BaseBuildingHandle.requireLiveSlot(owner);
      const sIdx = store.sparseIndex[slot] ?? -1;
      const sp = store.sorterPool;
      const isIn = SorterEndpointHandle.endOf(ep) === "in";
      const targetKind = isIn ? (sp.inTargetKind[sIdx] ?? 0) : (sp.outTargetKind[sIdx] ?? 0);
      if (targetKind !== SORTER_TARGET_KIND.Belt) {
        return undefined;
      }
      const targetSlot = isIn ? (sp.inTargetSlot[sIdx] ?? -1) : (sp.outTargetSlot[sIdx] ?? -1);
      const view = BaseBuildingHandle.viewBindingOf(owner);
      return targetSlot >= 0 && view.includesSlot(targetSlot)
        ? (getReadHandleBySlot(view, targetSlot) as ConveyorBelt)
        : undefined;
    },
  },
  slot: {
    enumerable: true,
    get(this: unknown): Slot | undefined {
      const ep = SorterEndpointHandle.require(this);
      const owner = SorterEndpointHandle.ownerOf(ep);
      const store = BaseBuildingHandle.storeOf(owner);
      const slot = BaseBuildingHandle.requireLiveSlot(owner);
      const sIdx = store.sparseIndex[slot] ?? -1;
      const sp = store.sorterPool;
      const isIn = SorterEndpointHandle.endOf(ep) === "in";
      const targetKind = isIn ? (sp.inTargetKind[sIdx] ?? 0) : (sp.outTargetKind[sIdx] ?? 0);
      if (targetKind !== SORTER_TARGET_KIND.Slot) {
        return undefined;
      }
      const targetSlot = isIn ? (sp.inTargetSlot[sIdx] ?? -1) : (sp.outTargetSlot[sIdx] ?? -1);
      const subIndex = isIn ? (sp.inTargetSubIndex[sIdx] ?? 0) : (sp.outTargetSubIndex[sIdx] ?? 0);
      const view = BaseBuildingHandle.viewBindingOf(owner);
      if (targetSlot < 0 || !view.includesSlot(targetSlot)) return undefined;
      const targetHandle = getReadHandleBySlot(view, targetSlot) as AnyBuilding & HasSlots;
      return targetHandle.slots[subIndex];
    },
  },
});
Object.freeze(SorterEndpointHandle.prototype);

export function getPortArray(owner: BaseBuildingHandle, count: number): readonly Port[] {
  let cached = READ_PORTS_CACHE.get(owner);
  if (cached !== undefined) {
    return cached;
  }
  const arr: Port[] = new Array(count);
  for (let i = 0; i < count; i += 1) {
    arr[i] = new PortHandle(owner, i) as unknown as Port;
  }
  cached = Object.freeze(arr);
  READ_PORTS_CACHE.set(owner, cached);
  return cached;
}

function getSlotArray(owner: BaseBuildingHandle, count: number): readonly Slot[] {
  let cached = READ_SLOTS_CACHE.get(owner);
  if (cached !== undefined) {
    return cached;
  }
  const arr: Slot[] = new Array(count);
  for (let i = 0; i < count; i += 1) {
    arr[i] = new SlotHandle(owner, i) as unknown as Slot;
  }
  cached = Object.freeze(arr);
  READ_SLOTS_CACHE.set(owner, cached);
  return cached;
}

function getSorterEndpoints(owner: BaseBuildingHandle): {
  readonly input: SorterEndpoint;
  readonly output: SorterEndpoint;
} {
  let cached = READ_SORTER_ENDS_CACHE.get(owner);
  if (cached !== undefined) {
    return cached;
  }
  cached = Object.freeze({
    input: new SorterEndpointHandle(owner, "in") as unknown as SorterEndpoint,
    output: new SorterEndpointHandle(owner, "out") as unknown as SorterEndpoint,
  });
  READ_SORTER_ENDS_CACHE.set(owner, cached);
  return cached;
}

function getSlotReadHandleCount(store: FactoryStore, slot: number): number {
  const itemId = (store.itemId[slot] ?? 0) as BuildingItemId;
  return BUILDING_SPECS[itemId].slotPoses.length;
}

function mapBeltAuxSlots<T>(
  thisArg: unknown,
  pick: (aux: BeltAux) => readonly number[],
): readonly T[] {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const view = BaseBuildingHandle.viewBindingOf(h);
  const slot = BaseBuildingHandle.requireLiveSlot(h);
  const bIdx = store.sparseIndex[slot] ?? -1;
  const aux = bIdx >= 0 ? store.beltPool.aux[bIdx] : undefined;
  if (aux === undefined) {
    return EMPTY_HANDLES as readonly T[];
  }
  const slots = pick(aux);
  if (slots.length === 0) {
    return EMPTY_HANDLES as readonly T[];
  }
  const out: T[] = [];
  for (let i = 0; i < slots.length; i += 1) {
    const s = slots[i] ?? -1;
    if (s >= 0 && view.includesSlot(s)) {
      out.push(getReadHandleBySlot(view, s) as T);
    }
  }
  return out.length === 0 ? (EMPTY_HANDLES as readonly T[]) : Object.freeze(out);
}

export function readItemId(thisArg: unknown): BuildingItemId {
  const h = BaseBuildingHandle.require(thisArg);
  const slot = BaseBuildingHandle.requireLiveSlot(h);
  return BaseBuildingHandle.storeOf(h).itemId[slot] as BuildingItemId;
}

export function readSplitterPriorityPort(thisArg: unknown, isInput: boolean): Port | undefined {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const slot = BaseBuildingHandle.requireLiveSlot(h);
  const sIdx = store.sparseIndex[slot] ?? -1;
  if (sIdx < 0) return undefined;
  const pIdx = isInput
    ? (store.splitterPool.priorityInputPort[sIdx] ?? -1)
    : (store.splitterPool.priorityOutputPort[sIdx] ?? -1);
  if (pIdx < 0) return undefined;
  const view = BaseBuildingHandle.viewBindingOf(h);
  // Mask priorities whose connected belt is excluded from a filtered `FactoryView`.
  if (view.isFiltered) {
    const beltSlot = store.splitterPool.portBeltSlots[sIdx * 4 + pIdx] ?? -1;
    if (beltSlot < 0 || !view.includesSlot(beltSlot)) {
      return undefined;
    }
  }
  return getPortArray(resolveEndpointOwner(h), 4)[pIdx];
}

export class UprightBuildingHandle extends BaseBuildingHandle {}
export class ConveyorBeltReadHandle extends UprightBuildingHandle {}
export class SorterReadHandle extends BaseBuildingHandle {}
export class SplitterReadHandle extends UprightBuildingHandle {}
export class TrafficMonitorReadHandle extends UprightBuildingHandle {}
export class SprayCoaterReadHandle extends UprightBuildingHandle {}
export class FractionatorReadHandle extends UprightBuildingHandle {}
export class ProductionReadHandle extends UprightBuildingHandle {}
export class AssemblingMachineReadHandle extends ProductionReadHandle {}
export class SmelterReadHandle extends ProductionReadHandle {}
export class ChemicalPlantReadHandle extends ProductionReadHandle {}
export class OilRefineryReadHandle extends ProductionReadHandle {}
export class MiniatureParticleColliderReadHandle extends ProductionReadHandle {}
export class LabReadHandle extends UprightBuildingHandle {}
export class PowerNodeReadHandle extends UprightBuildingHandle {}
export class PowerSupplierReadHandle extends PowerNodeReadHandle {}
export class TeslaTowerReadHandle extends PowerSupplierReadHandle {}
export class WirelessPowerTowerReadHandle extends PowerSupplierReadHandle {}
export class SatelliteSubstationReadHandle extends PowerSupplierReadHandle {}
export class WindTurbineReadHandle extends PowerSupplierReadHandle {}
export class ThermalPowerPlantReadHandle extends PowerSupplierReadHandle {}
export class SolarPanelReadHandle extends PowerNodeReadHandle {}
export class AccumulatorReadHandle extends PowerNodeReadHandle {}
export class RayReceiverReadHandle extends PowerSupplierReadHandle {}
export class EnergyExchangerReadHandle extends PowerSupplierReadHandle {}
export class ArtificialStarReadHandle extends PowerSupplierReadHandle {}
export class MiniFusionPowerPlantReadHandle extends PowerSupplierReadHandle {}
export class GeothermalPowerStationReadHandle extends PowerNodeReadHandle {}
export class DepotReadHandle extends UprightBuildingHandle {}
export class DepotMkIReadHandle extends DepotReadHandle {}
export class DepotMkIIReadHandle extends DepotReadHandle {}
export class StorageTankReadHandle extends UprightBuildingHandle {}
export class StationStoreHandle {
  #owner: BaseBuildingHandle;
  #storeIndex: number;

  constructor(owner: BaseBuildingHandle, storeIndex: number) {
    this.#owner = owner;
    this.#storeIndex = storeIndex;
    Object.freeze(this);
  }

  static require(obj: unknown): StationStoreHandle {
    if (obj !== null && typeof obj === "object" && #storeIndex in obj) {
      return obj as StationStoreHandle;
    }
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Expected a StationStore handle.");
  }

  static ownerOf(s: StationStoreHandle): BaseBuildingHandle {
    return s.#owner;
  }

  static indexOf(s: StationStoreHandle): number {
    return s.#storeIndex;
  }
}
export class LogisticsStationReadHandle extends UprightBuildingHandle {}
export class PlanetaryLogisticsStationReadHandle extends LogisticsStationReadHandle {}
export class InterstellarLogisticsStationReadHandle extends LogisticsStationReadHandle {}
export class AdvancedMinerStoreHandle {
  #owner: BaseBuildingHandle;

  constructor(owner: BaseBuildingHandle) {
    this.#owner = owner;
    Object.freeze(this);
  }

  static require(obj: unknown): AdvancedMinerStoreHandle {
    if (obj !== null && typeof obj === "object" && #owner in obj) {
      return obj as AdvancedMinerStoreHandle;
    }
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Expected an AdvancedMiningMachine storage handle.",
    );
  }

  static ownerOf(s: AdvancedMinerStoreHandle): BaseBuildingHandle {
    return s.#owner;
  }
}
export class MiningMachineReadHandle extends UprightBuildingHandle {}
export class WaterPumpReadHandle extends UprightBuildingHandle {}
export class OilExtractorReadHandle extends UprightBuildingHandle {}
export class AdvancedMiningMachineReadHandle extends UprightBuildingHandle {}
export class EMRailEjectorReadHandle extends UprightBuildingHandle {}
export class VerticalLaunchingSiloReadHandle extends UprightBuildingHandle {}
export class AutomaticPilerReadHandle extends UprightBuildingHandle {}
export class LogisticsDistributorReadHandle extends UprightBuildingHandle {}
export class TurretReadHandle extends UprightBuildingHandle {}
export class GaussTurretReadHandle extends TurretReadHandle {}
export class LaserTurretReadHandle extends TurretReadHandle {}
export class ImplosionCannonReadHandle extends TurretReadHandle {}
export class PlasmaTurretReadHandle extends TurretReadHandle {}
export class MissileTurretReadHandle extends TurretReadHandle {}
export class JammerTowerReadHandle extends TurretReadHandle {}
export class SRPlasmaTurretReadHandle extends TurretReadHandle {}
export class SignalTowerReadHandle extends PowerSupplierReadHandle {}
export class PlanetaryShieldGeneratorReadHandle extends UprightBuildingHandle {}
export class BattlefieldAnalysisBaseReadHandle extends UprightBuildingHandle {}
export class HoloBeaconReadHandle extends UprightBuildingHandle {}

Object.defineProperties(BaseBuildingHandle.prototype, {
  isRemoved: {
    enumerable: true,
    get(this: unknown): boolean {
      return BaseBuildingHandle.isRemoved(BaseBuildingHandle.require(this));
    },
  },
  id: {
    enumerable: true,
    get(this: unknown): number {
      return BaseBuildingHandle.idOf(BaseBuildingHandle.require(this));
    },
  },
  kind: {
    enumerable: true,
    get(this: unknown): BuildingKind {
      return BaseBuildingHandle.kindOf(BaseBuildingHandle.require(this));
    },
  },
});

Object.defineProperties(UprightBuildingHandle.prototype, {
  itemId: {
    enumerable: true,
    get(this: unknown): BuildingItemId {
      return readItemId(this);
    },
  },
  position: {
    enumerable: true,
    get(this: unknown): Vector3 {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      return freezeVec3(store.posX[slot] ?? 0, store.posY[slot] ?? 0, store.posZ[slot] ?? 0);
    },
  },
  yaw: {
    enumerable: true,
    get(this: unknown): number {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      return store.yaw[slot] ?? 0;
    },
  },
});

Object.defineProperties(ConveyorBeltReadHandle.prototype, {
  signal: {
    enumerable: true,
    get(this: unknown): ConveyorBeltSignal | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const bIdx = store.sparseIndex[slot] ?? -1;
      if (bIdx < 0) return undefined;
      const iconId = store.beltPool.signalIconId[bIdx] ?? 0;
      if (iconId === 0) return undefined;
      return Object.freeze({
        iconId: iconId as SignalIconId,
        number: store.beltPool.signalNumber[bIdx] ?? 0,
      });
    },
  },
  tilt: {
    enumerable: true,
    get(this: unknown): number {
      const h = BaseBuildingHandle.require(this);
      return BaseBuildingHandle.storeOf(h).tilt[BaseBuildingHandle.requireLiveSlot(h)] ?? 0;
    },
  },
  inputBelts: {
    enumerable: true,
    get(this: unknown): readonly ConveyorBelt[] {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const view = BaseBuildingHandle.viewBindingOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const bIdx = store.sparseIndex[slot] ?? -1;
      if (bIdx < 0) return EMPTY_HANDLES;
      const count = store.beltPool.inBeltCount[bIdx] ?? 0;
      if (count === 0) return EMPTY_HANDLES;
      const base3 = bIdx * 3;
      const out: ConveyorBelt[] = [];
      for (let i = 0; i < count; i += 1) {
        const s = store.beltPool.inBeltSlots[base3 + i] ?? -1;
        if (s >= 0 && view.includesSlot(s)) {
          out.push(getReadHandleBySlot(view, s) as ConveyorBelt);
        }
      }
      return out.length === 0 ? EMPTY_HANDLES : Object.freeze(out);
    },
  },
  outputBelt: {
    enumerable: true,
    get(this: unknown): ConveyorBelt | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const view = BaseBuildingHandle.viewBindingOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const s = store.beltOutSlot[slot] ?? -1;
      return s >= 0 && view.includesSlot(s)
        ? (getReadHandleBySlot(view, s) as ConveyorBelt)
        : undefined;
    },
  },
  inputPort: {
    enumerable: true,
    get(this: unknown): Port | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const view = BaseBuildingHandle.viewBindingOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const bIdx = store.sparseIndex[slot] ?? -1;
      if (bIdx < 0) return undefined;
      const bSlot = store.beltPool.inPortBuildingSlot[bIdx] ?? -1;
      const pIdx = store.beltPool.inPortIndex[bIdx] ?? -1;
      if (bSlot < 0 || pIdx < 0 || !view.includesSlot(bSlot)) return undefined;
      return (getReadHandleBySlot(view, bSlot) as AnyBuilding & HasPorts).ports[pIdx];
    },
  },
  outputPort: {
    enumerable: true,
    get(this: unknown): Port | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const view = BaseBuildingHandle.viewBindingOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const bIdx = store.sparseIndex[slot] ?? -1;
      if (bIdx < 0) return undefined;
      const bSlot = store.beltPool.outPortBuildingSlot[bIdx] ?? -1;
      const pIdx = store.beltPool.outPortIndex[bIdx] ?? -1;
      if (bSlot < 0 || pIdx < 0 || !view.includesSlot(bSlot)) return undefined;
      return (getReadHandleBySlot(view, bSlot) as AnyBuilding & HasPorts).ports[pIdx];
    },
  },
  inputSorters: {
    enumerable: true,
    get(this: unknown): readonly Sorter[] {
      return mapBeltAuxSlots<Sorter>(this, (aux) => aux.inputSorterSlots);
    },
  },
  outputSorters: {
    enumerable: true,
    get(this: unknown): readonly Sorter[] {
      return mapBeltAuxSlots<Sorter>(this, (aux) => aux.outputSorterSlots);
    },
  },
  resolvePath: {
    enumerable: true,
    value(this: unknown): ConveyorBeltPath {
      return resolveBeltPath(this as ConveyorBelt);
    },
  },
  resolveMainInputBelt: {
    enumerable: true,
    value(this: unknown): ConveyorBelt | undefined {
      return resolveMainInputBelt(this as ConveyorBelt);
    },
  },
  resolveAttachedTrafficMonitors: {
    enumerable: true,
    value(this: unknown): readonly TrafficMonitor[] {
      return resolveAttachedTrafficMonitors(this as ConveyorBelt);
    },
  },
  resolveAttachedSprayCoaters: {
    enumerable: true,
    value(this: unknown, role?: SprayCoaterBeltRole): readonly SprayCoater[] {
      return resolveAttachedSprayCoaters(this as ConveyorBelt, role);
    },
  },
  resolveAttachedTurrets: {
    enumerable: true,
    value(this: unknown): readonly AmmoTurret[] {
      return resolveAttachedTurrets(this as ConveyorBelt);
    },
  },
});

Object.defineProperties(SorterReadHandle.prototype, {
  itemId: {
    enumerable: true,
    get(this: unknown): BuildingItemId {
      return readItemId(this);
    },
  },
  input: {
    enumerable: true,
    get(this: unknown): SorterEndpoint {
      const h = BaseBuildingHandle.require(this);
      BaseBuildingHandle.requireLiveSlot(h);
      return getSorterEndpoints(resolveEndpointOwner(h)).input;
    },
  },
  output: {
    enumerable: true,
    get(this: unknown): SorterEndpoint {
      const h = BaseBuildingHandle.require(this);
      BaseBuildingHandle.requireLiveSlot(h);
      return getSorterEndpoints(resolveEndpointOwner(h)).output;
    },
  },
  filterId: {
    enumerable: true,
    get(this: unknown): ItemId | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const f = store.filterId[slot] ?? 0;
      return f === 0 ? undefined : (f as ItemId);
    },
  },
  resolveSpeed: {
    enumerable: true,
    value(this: unknown): SorterSpeed {
      return resolveSorterSpeed(this as Sorter);
    },
  },
});

Object.defineProperties(SplitterReadHandle.prototype, {
  layout: {
    enumerable: true,
    get(this: unknown): SplitterLayout {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      return (store.variant[BaseBuildingHandle.requireLiveSlot(h)] ?? 0) as SplitterLayout;
    },
  },
  ports: {
    enumerable: true,
    get(this: unknown): readonly Port[] {
      const h = BaseBuildingHandle.require(this);
      BaseBuildingHandle.requireLiveSlot(h);
      return getPortArray(resolveEndpointOwner(h), 4);
    },
  },
  priorityInput: {
    enumerable: true,
    get(this: unknown): Port | undefined {
      return readSplitterPriorityPort(this, true);
    },
  },
  priorityOutput: {
    enumerable: true,
    get(this: unknown): Port | undefined {
      return readSplitterPriorityPort(this, false);
    },
  },
  priorityFilterId: {
    enumerable: true,
    get(this: unknown): ItemId | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const view = BaseBuildingHandle.viewBindingOf(h);
      // Mask the priority output filter when the priority output belt lies outside this filtered view.
      if (view.isFiltered) {
        const sIdx = store.sparseIndex[slot] ?? -1;
        const pIdx = sIdx >= 0 ? (store.splitterPool.priorityOutputPort[sIdx] ?? -1) : -1;
        const beltSlot = pIdx >= 0 ? (store.splitterPool.portBeltSlots[sIdx * 4 + pIdx] ?? -1) : -1;
        if (beltSlot < 0 || !view.includesSlot(beltSlot)) {
          return undefined;
        }
      }
      const f = store.filterId[slot] ?? 0;
      return f === 0 ? undefined : (f as ItemId);
    },
  },
  stackBottom: {
    enumerable: true,
    get(this: unknown): Splitter | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const view = BaseBuildingHandle.viewBindingOf(h);
      const bottom = store.stackBottomSlot[BaseBuildingHandle.requireLiveSlot(h)] ?? -1;
      return bottom >= 0 && view.includesSlot(bottom)
        ? (getReadHandleBySlot(view, bottom) as Splitter)
        : undefined;
    },
  },
  stackTop: {
    enumerable: true,
    get(this: unknown): Splitter | DepotMkI | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const view = BaseBuildingHandle.viewBindingOf(h);
      const top = store.stackTopSlot[BaseBuildingHandle.requireLiveSlot(h)] ?? -1;
      return top >= 0 && view.includesSlot(top)
        ? (getReadHandleBySlot(view, top) as Splitter | DepotMkI)
        : undefined;
    },
  },
});

Object.defineProperties(TrafficMonitorReadHandle.prototype, {
  offset: {
    enumerable: true,
    get(this: unknown): number {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const mIdx = store.sparseIndex[slot] ?? -1;
      return mIdx >= 0 ? (store.monitorPool.offset[mIdx] ?? 0) : 0;
    },
  },
  filterId: {
    enumerable: true,
    get(this: unknown): ItemId | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const f = store.filterId[slot] ?? 0;
      return f === 0 ? undefined : (f as ItemId);
    },
  },
  targetRate: {
    enumerable: true,
    get(this: unknown): number {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const mIdx = store.sparseIndex[slot] ?? -1;
      return mIdx >= 0 ? readMonitorTargetItemsPerMinute(store, mIdx) : 0;
    },
  },
  period: {
    enumerable: true,
    get(this: unknown): number {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const mIdx = store.sparseIndex[slot] ?? -1;
      return mIdx >= 0 ? readMonitorPeriodSeconds(store, mIdx) : 6;
    },
  },
  comparison: {
    enumerable: true,
    get(this: unknown): TrafficMonitorComparison {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const mIdx = store.sparseIndex[slot] ?? -1;
      return (
        mIdx >= 0 ? (store.monitorPool.comparison[mIdx] ?? 5) : 5
      ) as TrafficMonitorComparison;
    },
  },
  warningTrigger: {
    enumerable: true,
    get(this: unknown): TrafficMonitorTrigger {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const mIdx = store.sparseIndex[slot] ?? -1;
      return (
        mIdx >= 0 ? (store.monitorPool.warningTrigger[mIdx] ?? 0) : 0
      ) as TrafficMonitorTrigger;
    },
  },
  speakerTrigger: {
    enumerable: true,
    get(this: unknown): TrafficMonitorTrigger {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const mIdx = store.sparseIndex[slot] ?? -1;
      return (
        mIdx >= 0 ? (store.monitorPool.speakerTrigger[mIdx] ?? 0) : 0
      ) as TrafficMonitorTrigger;
    },
  },
  passColor: {
    enumerable: true,
    get(this: unknown): number {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const mIdx = store.sparseIndex[slot] ?? -1;
      return mIdx >= 0 ? (store.monitorPool.passColor[mIdx] ?? 113) : 113;
    },
  },
  failColor: {
    enumerable: true,
    get(this: unknown): number {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const mIdx = store.sparseIndex[slot] ?? -1;
      return mIdx >= 0 ? (store.monitorPool.failColor[mIdx] ?? 13) : 13;
    },
  },
  toneId: {
    enumerable: true,
    get(this: unknown): ToneId {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const mIdx = store.sparseIndex[slot] ?? -1;
      return (mIdx >= 0 ? (store.monitorPool.toneId[mIdx] ?? 20) : 20) as ToneId;
    },
  },
  volume: {
    enumerable: true,
    get(this: unknown): number {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const mIdx = store.sparseIndex[slot] ?? -1;
      return mIdx >= 0 ? (store.monitorPool.volume[mIdx] ?? 80) : 80;
    },
  },
  soundPitch: {
    enumerable: true,
    get(this: unknown): number {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const mIdx = store.sparseIndex[slot] ?? -1;
      return mIdx >= 0 ? (store.monitorPool.soundPitch[mIdx] ?? 35) : 35;
    },
  },
  repeatSound: {
    enumerable: true,
    get(this: unknown): boolean {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const mIdx = store.sparseIndex[slot] ?? -1;
      return mIdx >= 0 ? (store.monitorPool.repeatSound[mIdx] ?? 1) !== 0 : true;
    },
  },
  soundLength: {
    enumerable: true,
    get(this: unknown): number {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const mIdx = store.sparseIndex[slot] ?? -1;
      return mIdx >= 0 ? readMonitorSoundLengthSeconds(store, mIdx) : 4;
    },
  },
  warningIconId: {
    enumerable: true,
    get(this: unknown): SignalIconId | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const mIdx = store.sparseIndex[slot] ?? -1;
      const icon = mIdx >= 0 ? (store.monitorPool.warningIconId[mIdx] ?? 402) : 402;
      return icon === 0 ? undefined : (icon as SignalIconId);
    },
  },
  soundFalloff: {
    enumerable: true,
    get(this: unknown): TrafficMonitorSoundFalloff {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const mIdx = store.sparseIndex[slot] ?? -1;
      return mIdx >= 0
        ? readMonitorSoundFalloff(store, mIdx)
        : Object.freeze({ inner: 24, outer: 72 });
    },
  },
  sandboxMode: {
    enumerable: true,
    get(this: unknown): TrafficMonitorSandboxMode {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const mIdx = store.sparseIndex[slot] ?? -1;
      return (
        mIdx >= 0 ? (store.monitorPool.sandboxMode[mIdx] ?? 0) : 0
      ) as TrafficMonitorSandboxMode;
    },
  },
  digitalSignalChannel: {
    enumerable: true,
    get(this: unknown): number {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const mIdx = store.sparseIndex[slot] ?? -1;
      return mIdx >= 0 ? (store.monitorPool.digitalSignalChannel[mIdx] ?? 0) : 0;
    },
  },
});
Object.defineProperty(TrafficMonitorReadHandle.prototype, "resolveMonitoredBelt", {
  enumerable: true,
  value(this: unknown): ConveyorBelt | undefined {
    return resolveMonitoredBelt(this as TrafficMonitor);
  },
});

Object.defineProperties(SprayCoaterReadHandle.prototype, {
  stackBottom: {
    enumerable: true,
    get(this: unknown): SprayCoater | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const view = BaseBuildingHandle.viewBindingOf(h);
      const bottom = store.stackBottomSlot[BaseBuildingHandle.requireLiveSlot(h)] ?? -1;
      return bottom >= 0 && view.includesSlot(bottom)
        ? (getReadHandleBySlot(view, bottom) as SprayCoater)
        : undefined;
    },
  },
  stackTop: {
    enumerable: true,
    get(this: unknown): SprayCoater | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const view = BaseBuildingHandle.viewBindingOf(h);
      const top = store.stackTopSlot[BaseBuildingHandle.requireLiveSlot(h)] ?? -1;
      return top >= 0 && view.includesSlot(top)
        ? (getReadHandleBySlot(view, top) as SprayCoater)
        : undefined;
    },
  },
  resolveCargoBelt: {
    enumerable: true,
    value(this: unknown): ConveyorBelt | undefined {
      return resolveCargoBelt(this as SprayCoater);
    },
  },
  resolveProliferatorBelt: {
    enumerable: true,
    value(this: unknown): ConveyorBelt | undefined {
      return resolveProliferatorBelt(this as SprayCoater);
    },
  },
});

Object.defineProperty(FractionatorReadHandle.prototype, "ports", {
  enumerable: true,
  get(this: unknown): readonly Port[] {
    const h = BaseBuildingHandle.require(this);
    BaseBuildingHandle.requireLiveSlot(h);
    return getPortArray(resolveEndpointOwner(h), 3);
  },
});

export function readRecipeId(thisArg: unknown): number | undefined {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const r = store.recipeId[BaseBuildingHandle.requireLiveSlot(h)] ?? 0;
  return r === 0 ? undefined : r;
}

export function readForceAcceleration(thisArg: unknown): boolean {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  return (
    ((store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? 0) &
      BUILDING_FLAGS.FORCE_ACCELERATION) !==
    0
  );
}

Object.defineProperties(ProductionReadHandle.prototype, {
  slots: {
    enumerable: true,
    get(this: unknown): readonly Slot[] {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      return getSlotArray(resolveEndpointOwner(h), getSlotReadHandleCount(store, slot));
    },
  },
  recipeId: {
    enumerable: true,
    get(this: unknown): number | undefined {
      return readRecipeId(this);
    },
  },
  forceAcceleration: {
    enumerable: true,
    get(this: unknown): boolean {
      return readForceAcceleration(this);
    },
  },
});

Object.defineProperties(LabReadHandle.prototype, {
  slots: {
    enumerable: true,
    get(this: unknown): readonly Slot[] {
      const h = BaseBuildingHandle.require(this);
      return getSlotArray(resolveEndpointOwner(h), 12);
    },
  },
  researchMode: {
    enumerable: true,
    get(this: unknown): boolean {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      return (
        ((store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? 0) &
          BUILDING_FLAGS.RESEARCH_MODE) !==
        0
      );
    },
  },
  recipeId: {
    enumerable: true,
    get(this: unknown): LabRecipeId | undefined {
      return readRecipeId(this) as LabRecipeId | undefined;
    },
  },
  forceAcceleration: {
    enumerable: true,
    get(this: unknown): boolean {
      return readForceAcceleration(this);
    },
  },
  stackBottom: {
    enumerable: true,
    get(this: unknown): Lab | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const view = BaseBuildingHandle.viewBindingOf(h);
      const bottom = store.stackBottomSlot[BaseBuildingHandle.requireLiveSlot(h)] ?? -1;
      return bottom >= 0 && view.includesSlot(bottom)
        ? (getReadHandleBySlot(view, bottom) as Lab)
        : undefined;
    },
  },
  stackTop: {
    enumerable: true,
    get(this: unknown): Lab | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const view = BaseBuildingHandle.viewBindingOf(h);
      const top = store.stackTopSlot[BaseBuildingHandle.requireLiveSlot(h)] ?? -1;
      return top >= 0 && view.includesSlot(top)
        ? (getReadHandleBySlot(view, top) as Lab)
        : undefined;
    },
  },
});

export function readDepotBannedCount(thisArg: unknown): number {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const slot = BaseBuildingHandle.requireLiveSlot(h);
  const dIdx = store.sparseIndex[slot] ?? -1;
  return dIdx >= 0 ? (store.depotPool.bannedCount[dIdx] ?? 0) : 0;
}

Object.defineProperties(DepotReadHandle.prototype, {
  slots: {
    enumerable: true,
    get(this: unknown): readonly Slot[] {
      const h = BaseBuildingHandle.require(this);
      BaseBuildingHandle.requireLiveSlot(h);
      return getSlotArray(resolveEndpointOwner(h), 12);
    },
  },
  bannedCount: {
    enumerable: true,
    get(this: unknown): number {
      return readDepotBannedCount(this);
    },
  },
  filterIds: {
    enumerable: true,
    get(this: unknown): readonly (ItemId | undefined)[] {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const dIdx = store.sparseIndex[slot] ?? -1;
      const cells = BaseBuildingHandle.kindOf(h) === BuildingKind.DepotMkI ? 30 : 60;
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
    get(this: unknown): DepotMkI | DepotMkII | Splitter | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const view = BaseBuildingHandle.viewBindingOf(h);
      const bottom = store.stackBottomSlot[BaseBuildingHandle.requireLiveSlot(h)] ?? -1;
      return bottom >= 0 && view.includesSlot(bottom)
        ? (getReadHandleBySlot(view, bottom) as DepotMkI | DepotMkII | Splitter)
        : undefined;
    },
  },
  stackTop: {
    enumerable: true,
    get(this: unknown): DepotMkI | DepotMkII | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const view = BaseBuildingHandle.viewBindingOf(h);
      const top = store.stackTopSlot[BaseBuildingHandle.requireLiveSlot(h)] ?? -1;
      return top >= 0 && view.includesSlot(top)
        ? (getReadHandleBySlot(view, top) as DepotMkI | DepotMkII)
        : undefined;
    },
  },
});

Object.defineProperties(StorageTankReadHandle.prototype, {
  ports: {
    enumerable: true,
    get(this: unknown): readonly Port[] {
      const h = BaseBuildingHandle.require(this);
      BaseBuildingHandle.requireLiveSlot(h);
      return getPortArray(resolveEndpointOwner(h), 4);
    },
  },
  inputEnabled: {
    enumerable: true,
    get(this: unknown): boolean {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      return (
        ((store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? 0) &
          BUILDING_FLAGS.TANK_INPUT_ENABLED) !==
        0
      );
    },
  },
  outputEnabled: {
    enumerable: true,
    get(this: unknown): boolean {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      return (
        ((store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? 0) &
          BUILDING_FLAGS.TANK_OUTPUT_ENABLED) !==
        0
      );
    },
  },
  stackBottom: {
    enumerable: true,
    get(this: unknown): StorageTank | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const view = BaseBuildingHandle.viewBindingOf(h);
      const bottom = store.stackBottomSlot[BaseBuildingHandle.requireLiveSlot(h)] ?? -1;
      return bottom >= 0 && view.includesSlot(bottom)
        ? (getReadHandleBySlot(view, bottom) as StorageTank)
        : undefined;
    },
  },
  stackTop: {
    enumerable: true,
    get(this: unknown): StorageTank | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const view = BaseBuildingHandle.viewBindingOf(h);
      const top = store.stackTopSlot[BaseBuildingHandle.requireLiveSlot(h)] ?? -1;
      return top >= 0 && view.includesSlot(top)
        ? (getReadHandleBySlot(view, top) as StorageTank)
        : undefined;
    },
  },
});

export function readStationStoreOffset(thisArg: unknown): {
  readonly store: FactoryStore;
  readonly off: number;
} {
  const sh = StationStoreHandle.require(thisArg);
  const owner = StationStoreHandle.ownerOf(sh);
  const store = BaseBuildingHandle.storeOf(owner);
  const slot = BaseBuildingHandle.requireLiveSlot(owner);
  const stIdx = store.sparseIndex[slot] ?? -1;
  return { store, off: stIdx * STATION_STORAGE_STRIDE + StationStoreHandle.indexOf(sh) };
}

Object.defineProperties(StationStoreHandle.prototype, {
  itemId: {
    enumerable: true,
    get(this: unknown): ItemId | undefined {
      const { store, off } = readStationStoreOffset(this);
      const id = off >= 0 ? (store.stationPool.storeItemId[off] ?? 0) : 0;
      return id === 0 ? undefined : (id as ItemId);
    },
  },
  maxCount: {
    enumerable: true,
    get(this: unknown): number {
      const { store, off } = readStationStoreOffset(this);
      return off >= 0 ? (store.stationPool.storeMaxCount[off] ?? 0) : 0;
    },
  },
  sandboxMode: {
    enumerable: true,
    get(this: unknown): StationStoreSandboxMode {
      const { store, off } = readStationStoreOffset(this);
      return (
        off >= 0 ? (store.stationPool.storeSandboxMode[off] ?? 0) : 0
      ) as StationStoreSandboxMode;
    },
  },
  sandboxProliferator: {
    enumerable: true,
    get(this: unknown): number {
      const { store, off } = readStationStoreOffset(this);
      return off >= 0 ? (store.stationPool.storeSandboxProliferator[off] ?? 0) : 0;
    },
  },
});

Object.freeze(StationStoreHandle.prototype);

function getStationStorageReadArray(
  owner: BaseBuildingHandle,
  count: number,
): readonly StationStore[] {
  let cached = READ_STATION_STORAGE_CACHE.get(owner);
  if (cached !== undefined) {
    return cached;
  }
  const arr: StationStore[] = new Array(count);
  for (let i = 0; i < count; i += 1) {
    arr[i] = new StationStoreHandle(owner, i) as unknown as StationStore;
  }
  cached = Object.freeze(arr);
  READ_STATION_STORAGE_CACHE.set(owner, cached);
  return cached;
}

Object.defineProperties(LogisticsStationReadHandle.prototype, {
  ports: {
    enumerable: true,
    get(this: unknown): readonly Port[] {
      const h = BaseBuildingHandle.require(this);
      BaseBuildingHandle.requireLiveSlot(h);
      return getPortArray(resolveEndpointOwner(h), STATION_PORT_STRIDE);
    },
  },
  maxChargePower: {
    enumerable: true,
    get(this: unknown): number {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const stIdx = store.sparseIndex[slot] ?? -1;
      return stIdx >= 0 ? (store.stationPool.maxChargePower[stIdx] ?? 12) : 12;
    },
  },
  storage: {
    enumerable: true,
    get(this: unknown): readonly StationStore[] {
      const h = BaseBuildingHandle.require(this);
      BaseBuildingHandle.requireLiveSlot(h);
      const count =
        BaseBuildingHandle.kindOf(h) === BuildingKind.InterstellarLogisticsStation ? 5 : 4;
      return getStationStorageReadArray(resolveEndpointOwner(h), count);
    },
  },
  portBindings: {
    enumerable: true,
    get(this: unknown): readonly (number | undefined)[] {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const stIdx = store.sparseIndex[slot] ?? -1;
      const out: (number | undefined)[] = new Array(STATION_PORT_STRIDE);
      const base12 = stIdx * STATION_PORT_STRIDE;
      for (let i = 0; i < STATION_PORT_STRIDE; i += 1) {
        const b = stIdx >= 0 ? (store.stationPool.portBindings[base12 + i] ?? -1) : -1;
        out[i] = b < 0 ? undefined : b;
      }
      return Object.freeze(out);
    },
  },
  outputStackSize: {
    enumerable: true,
    get(this: unknown): number | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const stIdx = store.sparseIndex[slot] ?? -1;
      const v = stIdx >= 0 ? (store.stationPool.outputStackSize[stIdx] ?? 0) : 0;
      return v === 0 ? undefined : v;
    },
  },
  localModes: {
    enumerable: true,
    get(this: unknown): readonly TransportMode[] {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const stIdx = store.sparseIndex[slot] ?? -1;
      const count =
        BaseBuildingHandle.kindOf(h) === BuildingKind.InterstellarLogisticsStation ? 5 : 4;
      const out: TransportMode[] = new Array(count);
      const base5 = stIdx * STATION_STORAGE_STRIDE;
      for (let i = 0; i < count; i += 1) {
        out[i] = (stIdx >= 0 ? (store.stationPool.localModes[base5 + i] ?? 0) : 0) as TransportMode;
      }
      return Object.freeze(out);
    },
  },
  droneRange: {
    enumerable: true,
    get(this: unknown): number {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const stIdx = store.sparseIndex[slot] ?? -1;
      return stIdx >= 0 ? (store.stationPool.droneRange[stIdx] ?? 180) : 180;
    },
  },
  minDroneLoad: {
    enumerable: true,
    get(this: unknown): number {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const stIdx = store.sparseIndex[slot] ?? -1;
      return stIdx >= 0 ? (store.stationPool.minDroneLoad[stIdx] ?? 10) : 10;
    },
  },
  droneAutoReplenish: {
    enumerable: true,
    get(this: unknown): boolean {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const stIdx = store.sparseIndex[slot] ?? -1;
      return stIdx >= 0 ? (store.stationPool.droneAutoReplenish[stIdx] ?? 0) !== 0 : false;
    },
  },
});

Object.defineProperties(InterstellarLogisticsStationReadHandle.prototype, {
  remoteModes: {
    enumerable: true,
    get(this: unknown): readonly TransportMode[] {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const stIdx = store.sparseIndex[slot] ?? -1;
      const out: TransportMode[] = new Array(5);
      const base5 = stIdx * STATION_STORAGE_STRIDE;
      for (let i = 0; i < 5; i += 1) {
        out[i] = (
          stIdx >= 0 ? (store.stationPool.remoteModes[base5 + i] ?? 0) : 0
        ) as TransportMode;
      }
      return Object.freeze(out);
    },
  },
  vesselRange: {
    enumerable: true,
    get(this: unknown): number | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const stIdx = store.sparseIndex[slot] ?? -1;
      const v = stIdx >= 0 ? (store.stationPool.vesselRange[stIdx] ?? 0) : 0;
      return v === 0 ? undefined : v;
    },
  },
  includeOrbitalCollector: {
    enumerable: true,
    get(this: unknown): boolean {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const stIdx = store.sparseIndex[slot] ?? -1;
      return stIdx >= 0 ? (store.stationPool.includeOrbitalCollector[stIdx] ?? 1) !== 0 : true;
    },
  },
  warpDistance: {
    enumerable: true,
    get(this: unknown): number {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const stIdx = store.sparseIndex[slot] ?? -1;
      return stIdx >= 0 ? (store.stationPool.warpDistance[stIdx] ?? 12) : 12;
    },
  },
  warperRequired: {
    enumerable: true,
    get(this: unknown): boolean {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const stIdx = store.sparseIndex[slot] ?? -1;
      return stIdx >= 0 ? (store.stationPool.warperRequired[stIdx] ?? 1) !== 0 : true;
    },
  },
  minVesselLoad: {
    enumerable: true,
    get(this: unknown): number {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const stIdx = store.sparseIndex[slot] ?? -1;
      return stIdx >= 0 ? (store.stationPool.minVesselLoad[stIdx] ?? 100) : 100;
    },
  },
  vesselAutoReplenish: {
    enumerable: true,
    get(this: unknown): boolean {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const stIdx = store.sparseIndex[slot] ?? -1;
      return stIdx >= 0 ? (store.stationPool.vesselAutoReplenish[stIdx] ?? 0) !== 0 : false;
    },
  },
});

function applyPowerConsumerMethods(proto: object): void {
  Object.defineProperties(proto, {
    resolvePowerSuppliers: {
      enumerable: true,
      value(this: unknown): readonly PowerSupplier[] {
        return resolvePowerSuppliers(this as PowerConsumer);
      },
    },
    resolvePowerPlug: {
      enumerable: true,
      value(this: unknown): Vector3 {
        return resolvePowerPlug(this as PowerConsumer);
      },
    },
  });
}

for (const consumerProto of [
  SorterReadHandle.prototype,
  TrafficMonitorReadHandle.prototype,
  SprayCoaterReadHandle.prototype,
  FractionatorReadHandle.prototype,
  ProductionReadHandle.prototype,
  LabReadHandle.prototype,
  LogisticsStationReadHandle.prototype,
  MiningMachineReadHandle.prototype,
  WaterPumpReadHandle.prototype,
  OilExtractorReadHandle.prototype,
  AdvancedMiningMachineReadHandle.prototype,
  EMRailEjectorReadHandle.prototype,
  VerticalLaunchingSiloReadHandle.prototype,
  AutomaticPilerReadHandle.prototype,
  LogisticsDistributorReadHandle.prototype,
  TurretReadHandle.prototype,
  PlanetaryShieldGeneratorReadHandle.prototype,
  BattlefieldAnalysisBaseReadHandle.prototype,
  HoloBeaconReadHandle.prototype,
]) {
  applyPowerConsumerMethods(consumerProto);
}

Object.defineProperties(PowerNodeReadHandle.prototype, {
  resolveConnectedPowerNodes: {
    enumerable: true,
    value(this: unknown): readonly PowerNode[] {
      return resolveConnectedPowerNodes(this as PowerNode);
    },
  },
  resolvePowerTerminal: {
    enumerable: true,
    value(this: unknown): Vector3 {
      return resolvePowerTerminal(this as PowerNode);
    },
  },
});

Object.defineProperty(PowerSupplierReadHandle.prototype, "resolvePoweredBuildings", {
  enumerable: true,
  value(this: unknown): readonly PowerConsumer[] {
    return resolvePoweredBuildings(this as PowerSupplier);
  },
});

for (const [slotProto, slotCount] of [
  [ThermalPowerPlantReadHandle.prototype, 5],
  [ArtificialStarReadHandle.prototype, 4],
  [MiniFusionPowerPlantReadHandle.prototype, 5],
  [EMRailEjectorReadHandle.prototype, 4],
  [VerticalLaunchingSiloReadHandle.prototype, 3],
] as const) {
  Object.defineProperty(slotProto, "slots", {
    enumerable: true,
    get(this: unknown): readonly Slot[] {
      const h = BaseBuildingHandle.require(this);
      BaseBuildingHandle.requireLiveSlot(h);
      return getSlotArray(resolveEndpointOwner(h), slotCount);
    },
  });
}

export function readRayReceiverMode(thisArg: unknown): RayReceiverMode {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags = store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? 0;
  return (flags & BUILDING_FLAGS.RAY_RECEIVER_PHOTON) !== 0
    ? (1 as RayReceiverMode)
    : (0 as RayReceiverMode);
}

Object.defineProperties(RayReceiverReadHandle.prototype, {
  ports: {
    enumerable: true,
    get(this: unknown): readonly Port[] {
      const h = BaseBuildingHandle.require(this);
      BaseBuildingHandle.requireLiveSlot(h);
      return getPortArray(resolveEndpointOwner(h), 2);
    },
  },
  mode: {
    enumerable: true,
    get(this: unknown): RayReceiverMode {
      return readRayReceiverMode(this);
    },
  },
});

export function readEnergyExchangerMode(thisArg: unknown): EnergyExchangerMode {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags = store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? 0;
  if ((flags & BUILDING_FLAGS.EXCHANGER_CHARGE) !== 0) return 1 as EnergyExchangerMode;
  if ((flags & BUILDING_FLAGS.EXCHANGER_DISCHARGE) !== 0) return -1 as EnergyExchangerMode;
  return 0 as EnergyExchangerMode;
}

Object.defineProperties(EnergyExchangerReadHandle.prototype, {
  ports: {
    enumerable: true,
    get(this: unknown): readonly Port[] {
      const h = BaseBuildingHandle.require(this);
      BaseBuildingHandle.requireLiveSlot(h);
      return getPortArray(resolveEndpointOwner(h), 4);
    },
  },
  mode: {
    enumerable: true,
    get(this: unknown): EnergyExchangerMode {
      return readEnergyExchangerMode(this);
    },
  },
});

export function readArtificialStarSandboxBoost(thisArg: unknown): boolean {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  return (
    ((store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? 0) & BUILDING_FLAGS.SANDBOX_BOOST) !== 0
  );
}

Object.defineProperty(ArtificialStarReadHandle.prototype, "sandboxBoost", {
  enumerable: true,
  get(this: unknown): boolean {
    return readArtificialStarSandboxBoost(this);
  },
});

for (const portProto of [
  MiningMachineReadHandle.prototype,
  WaterPumpReadHandle.prototype,
  OilExtractorReadHandle.prototype,
]) {
  Object.defineProperty(portProto, "ports", {
    enumerable: true,
    get(this: unknown): readonly Port[] {
      const h = BaseBuildingHandle.require(this);
      BaseBuildingHandle.requireLiveSlot(h);
      return getPortArray(resolveEndpointOwner(h), 1);
    },
  });
}

Object.defineProperty(MiningMachineReadHandle.prototype, "resolveMiningArea", {
  enumerable: true,
  value(this: unknown): CircularSector {
    const h = BaseBuildingHandle.require(this);
    const slot = BaseBuildingHandle.requireLiveSlot(h);
    return resolveMiningMachineArea(BaseBuildingHandle.storeOf(h), slot);
  },
});

Object.defineProperty(WaterPumpReadHandle.prototype, "resolveWaterIntakes", {
  enumerable: true,
  value(this: unknown): readonly Vector3[] {
    const h = BaseBuildingHandle.require(this);
    const slot = BaseBuildingHandle.requireLiveSlot(h);
    return resolveWaterPumpIntakes(BaseBuildingHandle.storeOf(h), slot);
  },
});

export function readAdvancedMinerStoreOffset(thisArg: unknown): {
  readonly store: FactoryStore;
  readonly off: number;
} {
  const sh = AdvancedMinerStoreHandle.require(thisArg);
  const owner = AdvancedMinerStoreHandle.ownerOf(sh);
  const store = BaseBuildingHandle.storeOf(owner);
  const slot = BaseBuildingHandle.requireLiveSlot(owner);
  const stIdx = store.sparseIndex[slot] ?? -1;
  return { store, off: stIdx * STATION_STORAGE_STRIDE };
}

Object.defineProperties(AdvancedMinerStoreHandle.prototype, {
  maxCount: {
    enumerable: true,
    get(this: unknown): number {
      const { store, off } = readAdvancedMinerStoreOffset(this);
      return store.stationPool.storeMaxCount[off] ?? 10000;
    },
  },
  sandboxMode: {
    enumerable: true,
    get(this: unknown): StationStoreSandboxMode {
      const { store, off } = readAdvancedMinerStoreOffset(this);
      return (store.stationPool.storeSandboxMode[off] ?? 0) as StationStoreSandboxMode;
    },
  },
  sandboxProliferator: {
    enumerable: true,
    get(this: unknown): number {
      const { store, off } = readAdvancedMinerStoreOffset(this);
      return store.stationPool.storeSandboxProliferator[off] ?? 0;
    },
  },
});

Object.freeze(AdvancedMinerStoreHandle.prototype);

function getAdvancedMinerStoreRead(owner: BaseBuildingHandle): Omit<StationStore, "itemId"> {
  let cached = READ_MINER_STORE_CACHE.get(owner);
  if (cached !== undefined) {
    return cached;
  }
  cached = new AdvancedMinerStoreHandle(owner) as unknown as Omit<StationStore, "itemId">;
  READ_MINER_STORE_CACHE.set(owner, cached);
  return cached;
}

Object.defineProperties(AdvancedMiningMachineReadHandle.prototype, {
  ports: {
    enumerable: true,
    get(this: unknown): readonly Port[] {
      const h = BaseBuildingHandle.require(this);
      BaseBuildingHandle.requireLiveSlot(h);
      return getPortArray(resolveEndpointOwner(h), 9);
    },
  },
  miningSpeed: {
    enumerable: true,
    get(this: unknown): number {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const stIdx = store.sparseIndex[BaseBuildingHandle.requireLiveSlot(h)] ?? -1;
      return store.stationPool.miningSpeed[stIdx] ?? 100;
    },
  },
  outputStackSize: {
    enumerable: true,
    get(this: unknown): number | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const stIdx = store.sparseIndex[BaseBuildingHandle.requireLiveSlot(h)] ?? -1;
      const v = store.stationPool.outputStackSize[stIdx] ?? 0;
      return v === 0 ? undefined : v;
    },
  },
  localMode: {
    enumerable: true,
    get(this: unknown): typeof TransportMode.Storage | typeof TransportMode.Supply {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const stIdx = store.sparseIndex[BaseBuildingHandle.requireLiveSlot(h)] ?? -1;
      const v = store.stationPool.localModes[stIdx * STATION_STORAGE_STRIDE] ?? 1;
      return (v === 0 ? 0 : 1) as typeof TransportMode.Storage | typeof TransportMode.Supply;
    },
  },
  storage: {
    enumerable: true,
    get(this: unknown): Omit<StationStore, "itemId"> {
      const h = BaseBuildingHandle.require(this);
      BaseBuildingHandle.requireLiveSlot(h);
      return getAdvancedMinerStoreRead(h);
    },
  },
  resolveMiningArea: {
    enumerable: true,
    value(this: unknown): OrientedRect {
      const h = BaseBuildingHandle.require(this);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      return resolveAdvancedMiningMachineArea(BaseBuildingHandle.storeOf(h), slot);
    },
  },
});

export function readEjectorOrbitId(thisArg: unknown): number | undefined {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags = store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? 0;
  const orbit = (flags & BUILDING_FLAGS.EJECTOR_ORBIT_MASK) >>> BUILDING_FLAGS.EJECTOR_ORBIT_SHIFT;
  return orbit === 0 ? undefined : orbit;
}

export function readEjectorAutoOrbit(thisArg: unknown): boolean {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  return (
    ((store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? 0) & BUILDING_FLAGS.AUTO_ORBIT) !== 0
  );
}

Object.defineProperties(EMRailEjectorReadHandle.prototype, {
  orbitId: {
    enumerable: true,
    get(this: unknown): number | undefined {
      return readEjectorOrbitId(this);
    },
  },
  autoOrbit: {
    enumerable: true,
    get(this: unknown): boolean {
      return readEjectorAutoOrbit(this);
    },
  },
  sandboxBoost: {
    enumerable: true,
    get(this: unknown): boolean {
      return readArtificialStarSandboxBoost(this);
    },
  },
});

Object.defineProperty(VerticalLaunchingSiloReadHandle.prototype, "sandboxBoost", {
  enumerable: true,
  get(this: unknown): boolean {
    return readArtificialStarSandboxBoost(this);
  },
});

Object.defineProperties(AutomaticPilerReadHandle.prototype, {
  ports: {
    enumerable: true,
    get(this: unknown): readonly Port[] {
      const h = BaseBuildingHandle.require(this);
      BaseBuildingHandle.requireLiveSlot(h);
      return getPortArray(resolveEndpointOwner(h), 2);
    },
  },
  stackBottom: {
    enumerable: true,
    get(this: unknown): AutomaticPiler | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const view = BaseBuildingHandle.viewBindingOf(h);
      const bottom = store.stackBottomSlot[BaseBuildingHandle.requireLiveSlot(h)] ?? -1;
      return bottom >= 0 && view.includesSlot(bottom)
        ? (getReadHandleBySlot(view, bottom) as AutomaticPiler)
        : undefined;
    },
  },
  stackTop: {
    enumerable: true,
    get(this: unknown): AutomaticPiler | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const view = BaseBuildingHandle.viewBindingOf(h);
      const top = store.stackTopSlot[BaseBuildingHandle.requireLiveSlot(h)] ?? -1;
      return top >= 0 && view.includesSlot(top)
        ? (getReadHandleBySlot(view, top) as AutomaticPiler)
        : undefined;
    },
  },
});

export function readDistributorFilterId(thisArg: unknown): ItemId | undefined {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const filterId = store.filterId[BaseBuildingHandle.requireLiveSlot(h)] ?? 0;
  return filterId === 0 ? undefined : (filterId as ItemId);
}

export function readDistributorPlayerMode(thisArg: unknown): PlayerDeliveryMode {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags =
    store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? BUILDING_FLAGS.DIST_DEFAULT_FLAGS;
  return (flags & BUILDING_FLAGS.DIST_PLAYER_MODE_MASK) as PlayerDeliveryMode;
}

export function readDistributorDeliveryMode(thisArg: unknown): DistributorDeliveryMode {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags =
    store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? BUILDING_FLAGS.DIST_DEFAULT_FLAGS;
  return ((flags & BUILDING_FLAGS.DIST_MODE_MASK) >>>
    BUILDING_FLAGS.DIST_MODE_SHIFT) as DistributorDeliveryMode;
}

export function readDistributorRecycleAll(thisArg: unknown): boolean {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags =
    store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? BUILDING_FLAGS.DIST_DEFAULT_FLAGS;
  return (flags & BUILDING_FLAGS.DIST_RECYCLE_ALL) !== 0;
}

export function readDistributorBotAutoReplenish(thisArg: unknown): boolean {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags =
    store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? BUILDING_FLAGS.DIST_DEFAULT_FLAGS;
  return (flags & BUILDING_FLAGS.DIST_BOT_AUTO_REPLENISH) !== 0;
}

export function readDistributorMaxChargePower(thisArg: unknown): number {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags =
    store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? BUILDING_FLAGS.DIST_DEFAULT_FLAGS;
  const watts = flags >>> BUILDING_FLAGS.DIST_POWER_WATTS_SHIFT;
  return Math.fround(watts / 1_000_000);
}

Object.defineProperties(LogisticsDistributorReadHandle.prototype, {
  stackBottom: {
    enumerable: true,
    get(this: unknown): DepotMkI | DepotMkII | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const view = BaseBuildingHandle.viewBindingOf(h);
      const bottom = store.stackBottomSlot[BaseBuildingHandle.requireLiveSlot(h)] ?? -1;
      return bottom >= 0 && view.includesSlot(bottom)
        ? (getReadHandleBySlot(view, bottom) as DepotMkI | DepotMkII)
        : undefined;
    },
  },
  stackTop: {
    enumerable: true,
    get(this: unknown): undefined {
      const h = BaseBuildingHandle.require(this);
      BaseBuildingHandle.requireLiveSlot(h);
      return undefined;
    },
  },
  filterId: {
    enumerable: true,
    get(this: unknown): ItemId | undefined {
      return readDistributorFilterId(this);
    },
  },
  playerMode: {
    enumerable: true,
    get(this: unknown): PlayerDeliveryMode {
      return readDistributorPlayerMode(this);
    },
  },
  distributorMode: {
    enumerable: true,
    get(this: unknown): DistributorDeliveryMode {
      return readDistributorDeliveryMode(this);
    },
  },
  recycleAll: {
    enumerable: true,
    get(this: unknown): boolean {
      return readDistributorRecycleAll(this);
    },
  },
  botAutoReplenish: {
    enumerable: true,
    get(this: unknown): boolean {
      return readDistributorBotAutoReplenish(this);
    },
  },
  maxChargePower: {
    enumerable: true,
    get(this: unknown): number {
      return readDistributorMaxChargePower(this);
    },
  },
});

export function readTurretGroup(thisArg: unknown): number | undefined {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags = store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? 0;
  const g = (flags & BUILDING_FLAGS.TURRET_GROUP_MASK) >>> BUILDING_FLAGS.TURRET_GROUP_SHIFT;
  return g === 0 ? undefined : g;
}

export function readTurretLayerPriority(
  thisArg: unknown,
  layerIndex: 0 | 1 | 2 | 3,
): TurretTargetPriority {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags = store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? 0;
  return (((flags & BUILDING_FLAGS.TURRET_VS_MASK) >>> (layerIndex * 2)) &
    0x3) as TurretTargetPriority;
}

export function readJammerPhaseShift(thisArg: unknown): number {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags = store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? 0;
  const ticks = (flags & BUILDING_FLAGS.TURRET_PHASE_MASK) >>> BUILDING_FLAGS.TURRET_PHASE_SHIFT;
  // Divide multiples of 6 ticks as `ticks / 6 / 10` to avoid IEEE 754 drift (e.g. `18 / 60` vs `0.3`).
  return ticks % 6 === 0 ? ticks / 6 / 10 : ticks / 60;
}

Object.defineProperty(TurretReadHandle.prototype, "group", {
  enumerable: true,
  get(this: unknown): number | undefined {
    return readTurretGroup(this);
  },
});

for (const [readProto, layers, loadsAmmo] of [
  [GaussTurretReadHandle.prototype, [0, 1], true],
  [LaserTurretReadHandle.prototype, [0, 1], false],
  [ImplosionCannonReadHandle.prototype, [0, 1], true],
  [PlasmaTurretReadHandle.prototype, [2, 3], true],
  [MissileTurretReadHandle.prototype, [0, 1, 2, 3], true],
  [JammerTowerReadHandle.prototype, [0, 1], true],
  [SRPlasmaTurretReadHandle.prototype, [0, 1], true],
] as readonly (readonly [object, readonly (0 | 1 | 2 | 3)[], boolean])[]) {
  for (const layer of layers) {
    const propName =
      layer === 0
        ? "groundPriority"
        : layer === 1
          ? "lowAirPriority"
          : layer === 2
            ? "highAirPriority"
            : "spacePriority";
    Object.defineProperty(readProto, propName, {
      enumerable: true,
      get(this: unknown): TurretTargetPriority {
        return readTurretLayerPriority(this, layer);
      },
    });
  }
  if (loadsAmmo) {
    Object.defineProperty(readProto, "resolveAmmoBelt", {
      enumerable: true,
      value(this: unknown): ConveyorBelt | undefined {
        return resolveAmmoBelt(this as AmmoTurret);
      },
    });
  }
}

Object.defineProperty(JammerTowerReadHandle.prototype, "phaseShift", {
  enumerable: true,
  get(this: unknown): number {
    return readJammerPhaseShift(this);
  },
});

export function readBattleBaseBool(thisArg: unknown, bit: number): boolean {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags =
    store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? BUILDING_FLAGS.BB_DEFAULT_FLAGS;
  return (flags & bit) !== 0;
}

export function readBattleBaseDronePriority(thisArg: unknown): ConstructionDronePriority {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags =
    store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? BUILDING_FLAGS.BB_DEFAULT_FLAGS;
  return (((flags & BUILDING_FLAGS.BB_DRONE_PRIORITY_MASK) >>>
    BUILDING_FLAGS.BB_DRONE_PRIORITY_SHIFT) &
    0x3) as ConstructionDronePriority;
}

export function readBattleBaseMaxChargePower(thisArg: unknown): number {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags =
    store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? BUILDING_FLAGS.BB_DEFAULT_FLAGS;
  const watts = flags >>> BUILDING_FLAGS.BB_POWER_WATTS_SHIFT;
  return Math.fround(watts / 1_000_000);
}

Object.defineProperties(BattlefieldAnalysisBaseReadHandle.prototype, {
  stackBottom: {
    enumerable: true,
    get(this: unknown): undefined {
      const h = BaseBuildingHandle.require(this);
      BaseBuildingHandle.requireLiveSlot(h);
      return undefined;
    },
  },
  stackTop: {
    enumerable: true,
    get(this: unknown): DepotMkII | undefined {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const view = BaseBuildingHandle.viewBindingOf(h);
      const top = store.stackTopSlot[BaseBuildingHandle.requireLiveSlot(h)] ?? -1;
      return top >= 0 && view.includesSlot(top)
        ? (getReadHandleBySlot(view, top) as DepotMkII)
        : undefined;
    },
  },
  slots: {
    enumerable: true,
    get(this: unknown): readonly Slot[] {
      const h = BaseBuildingHandle.require(this);
      BaseBuildingHandle.requireLiveSlot(h);
      return getSlotArray(resolveEndpointOwner(h), 9);
    },
  },
  bannedCount: {
    enumerable: true,
    get(this: unknown): number {
      return readDepotBannedCount(this);
    },
  },
  filterIds: {
    enumerable: true,
    get(this: unknown): readonly (ItemId | undefined)[] {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const dIdx = store.sparseIndex[slot] ?? -1;
      const out: (ItemId | undefined)[] = new Array(60);
      const base60 = dIdx * 60;
      for (let i = 0; i < 60; i += 1) {
        const f = dIdx >= 0 ? (store.depotPool.cellFilters[base60 + i] ?? 0) : 0;
        out[i] = f === 0 ? undefined : (f as ItemId);
      }
      return Object.freeze(out);
    },
  },
  maxChargePower: {
    enumerable: true,
    get(this: unknown): number {
      return readBattleBaseMaxChargePower(this);
    },
  },
  autoPick: {
    enumerable: true,
    get(this: unknown): boolean {
      return readBattleBaseBool(this, BUILDING_FLAGS.BB_AUTO_PICK);
    },
  },
  autoReconstruct: {
    enumerable: true,
    get(this: unknown): boolean {
      return readBattleBaseBool(this, BUILDING_FLAGS.BB_AUTO_RECONSTRUCT);
    },
  },
  constructionDroneEnabled: {
    enumerable: true,
    get(this: unknown): boolean {
      return readBattleBaseBool(this, BUILDING_FLAGS.BB_CONSTRUCT_DRONE_ENABLED);
    },
  },
  constructionDronePriority: {
    enumerable: true,
    get(this: unknown): ConstructionDronePriority {
      return readBattleBaseDronePriority(this);
    },
  },
  combatDroneEnabled: {
    enumerable: true,
    get(this: unknown): boolean {
      return readBattleBaseBool(this, BUILDING_FLAGS.BB_COMBAT_DRONE_ENABLED);
    },
  },
  combatDroneAutoReplenish: {
    enumerable: true,
    get(this: unknown): boolean {
      return readBattleBaseBool(this, BUILDING_FLAGS.BB_COMBAT_DRONE_AUTO_REPLENISH);
    },
  },
  combatDroneIds: {
    enumerable: true,
    get(this: unknown): readonly (GroundCombatDroneItemId | undefined)[] {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      const dIdx = store.sparseIndex[slot] ?? -1;
      const mask =
        dIdx >= 0
          ? (store.depotPool.combatDroneMask[dIdx] ?? BATTLE_BASE_DEFAULT_DRONE_MASK)
          : BATTLE_BASE_DEFAULT_DRONE_MASK;
      const out: (GroundCombatDroneItemId | undefined)[] = new Array(BATTLE_BASE_DRONE_SLOT_COUNT);
      for (let i = 0; i < BATTLE_BASE_DRONE_SLOT_COUNT; i += 1) {
        const code = (mask >>> (i * 2)) & 0x3;
        const itemId = BATTLE_BASE_DRONE_CODE_TO_ID[code] ?? 0;
        out[i] = itemId === 0 ? undefined : (itemId as GroundCombatDroneItemId);
      }
      return Object.freeze(out);
    },
  },
});

export function readHoloBeaconCommentColors(
  store: FactoryStore,
  hIdx: number,
): readonly (number | undefined)[] {
  const comment = hIdx >= 0 ? (store.holoBeaconPool.comment[hIdx] ?? "") : "";
  const len = comment.length;
  if (len === 0) {
    return Object.freeze([]);
  }
  const raw = hIdx >= 0 ? store.holoBeaconPool.commentColors[hIdx] : undefined;
  const out: (number | undefined)[] = new Array(len);
  if (raw === undefined) {
    out.fill(undefined);
  } else {
    for (let i = 0; i < len; i += 1) {
      const c = raw[i] ?? -1;
      out[i] = c >= 0 ? c : undefined;
    }
  }
  return Object.freeze(out);
}

function buildHoloBeaconReadDescriptors(): PropertyDescriptorMap {
  const make = <T>(read: (store: FactoryStore, hIdx: number) => T): PropertyDescriptor => ({
    enumerable: true,
    get(this: unknown): T {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      return read(store, store.sparseIndex[slot] ?? -1);
    },
  });

  return {
    color: make((store, hIdx) =>
      hIdx >= 0
        ? (store.holoBeaconPool.color[hIdx] ?? HOLO_BEACON_DEFAULT_COLOR)
        : HOLO_BEACON_DEFAULT_COLOR,
    ),
    height: make(
      (store, hIdx) =>
        (hIdx >= 0
          ? (store.holoBeaconPool.heightCm[hIdx] ?? HOLO_BEACON_DEFAULT_HEIGHT_CM)
          : HOLO_BEACON_DEFAULT_HEIGHT_CM) / 100,
    ),
    radius: make(
      (store, hIdx) =>
        (hIdx >= 0
          ? (store.holoBeaconPool.radiusCm[hIdx] ?? HOLO_BEACON_DEFAULT_RADIUS_CM)
          : HOLO_BEACON_DEFAULT_RADIUS_CM) / 100,
    ),
    visibility: make(
      (store, hIdx) =>
        (hIdx >= 0
          ? (store.holoBeaconPool.visibility[hIdx] ?? HOLO_BEACON_DEFAULT_VISIBILITY)
          : HOLO_BEACON_DEFAULT_VISIBILITY) as HoloBeaconVisibility,
    ),
    detailLevel: make(
      (store, hIdx) =>
        (hIdx >= 0
          ? (store.holoBeaconPool.detailLevel[hIdx] ?? HOLO_BEACON_DEFAULT_DETAIL_LEVEL)
          : HOLO_BEACON_DEFAULT_DETAIL_LEVEL) as HoloBeaconDetailLevel,
    ),
    iconId: make((store, hIdx) => {
      const raw = hIdx >= 0 ? (store.holoBeaconPool.iconId[hIdx] ?? 0) : 0;
      return raw === 0 ? undefined : (raw as SignalIconId);
    }),
    digitalSignalChannel: make((store, hIdx) =>
      hIdx >= 0 ? (store.holoBeaconPool.digitalSignalChannel[hIdx] ?? 0) : 0,
    ),
    attractDarkFogRelay: make((store, hIdx) =>
      hIdx >= 0 ? (store.holoBeaconPool.attractDarkFogRelay[hIdx] ?? 0) !== 0 : false,
    ),
    word: make((store, hIdx) => (hIdx >= 0 ? (store.holoBeaconPool.word[hIdx] ?? "") : "")),
    tags: make((store, hIdx) =>
      hIdx >= 0 ? Object.freeze([...(store.holoBeaconPool.tags[hIdx] ?? [])]) : Object.freeze([]),
    ),
    name: make((store, hIdx) => (hIdx >= 0 ? (store.holoBeaconPool.name[hIdx] ?? "") : "")),
    comment: make((store, hIdx) => (hIdx >= 0 ? (store.holoBeaconPool.comment[hIdx] ?? "") : "")),
    commentColors: make(readHoloBeaconCommentColors),
  };
}

Object.defineProperties(HoloBeaconReadHandle.prototype, buildHoloBeaconReadDescriptors());

export type BuildingHandleCtor = new (
  viewBinding: FactoryViewBinding,
  id: number,
  kind: BuildingKind,
  gen: number,
  session: EditSession | undefined,
) => BaseBuildingHandle;

const READ_CTORS: Readonly<Record<BuildingKind, BuildingHandleCtor>> = Object.freeze({
  [BuildingKind.ConveyorBelt]: ConveyorBeltReadHandle,
  [BuildingKind.Sorter]: SorterReadHandle,
  [BuildingKind.Splitter]: SplitterReadHandle,
  [BuildingKind.TrafficMonitor]: TrafficMonitorReadHandle,
  [BuildingKind.SprayCoater]: SprayCoaterReadHandle,
  [BuildingKind.Fractionator]: FractionatorReadHandle,
  [BuildingKind.AssemblingMachine]: AssemblingMachineReadHandle,
  [BuildingKind.Smelter]: SmelterReadHandle,
  [BuildingKind.ChemicalPlant]: ChemicalPlantReadHandle,
  [BuildingKind.OilRefinery]: OilRefineryReadHandle,
  [BuildingKind.MiniatureParticleCollider]: MiniatureParticleColliderReadHandle,
  [BuildingKind.Lab]: LabReadHandle,
  [BuildingKind.TeslaTower]: TeslaTowerReadHandle,
  [BuildingKind.WirelessPowerTower]: WirelessPowerTowerReadHandle,
  [BuildingKind.SatelliteSubstation]: SatelliteSubstationReadHandle,
  [BuildingKind.WindTurbine]: WindTurbineReadHandle,
  [BuildingKind.ThermalPowerPlant]: ThermalPowerPlantReadHandle,
  [BuildingKind.SolarPanel]: SolarPanelReadHandle,
  [BuildingKind.Accumulator]: AccumulatorReadHandle,
  [BuildingKind.RayReceiver]: RayReceiverReadHandle,
  [BuildingKind.EnergyExchanger]: EnergyExchangerReadHandle,
  [BuildingKind.ArtificialStar]: ArtificialStarReadHandle,
  [BuildingKind.MiniFusionPowerPlant]: MiniFusionPowerPlantReadHandle,
  [BuildingKind.GeothermalPowerStation]: GeothermalPowerStationReadHandle,
  [BuildingKind.DepotMkI]: DepotMkIReadHandle,
  [BuildingKind.DepotMkII]: DepotMkIIReadHandle,
  [BuildingKind.StorageTank]: StorageTankReadHandle,
  [BuildingKind.PlanetaryLogisticsStation]: PlanetaryLogisticsStationReadHandle,
  [BuildingKind.InterstellarLogisticsStation]: InterstellarLogisticsStationReadHandle,
  [BuildingKind.MiningMachine]: MiningMachineReadHandle,
  [BuildingKind.WaterPump]: WaterPumpReadHandle,
  [BuildingKind.OilExtractor]: OilExtractorReadHandle,
  [BuildingKind.AdvancedMiningMachine]: AdvancedMiningMachineReadHandle,
  [BuildingKind.EMRailEjector]: EMRailEjectorReadHandle,
  [BuildingKind.VerticalLaunchingSilo]: VerticalLaunchingSiloReadHandle,
  [BuildingKind.AutomaticPiler]: AutomaticPilerReadHandle,
  [BuildingKind.LogisticsDistributor]: LogisticsDistributorReadHandle,
  [BuildingKind.GaussTurret]: GaussTurretReadHandle,
  [BuildingKind.LaserTurret]: LaserTurretReadHandle,
  [BuildingKind.ImplosionCannon]: ImplosionCannonReadHandle,
  [BuildingKind.PlasmaTurret]: PlasmaTurretReadHandle,
  [BuildingKind.MissileTurret]: MissileTurretReadHandle,
  [BuildingKind.JammerTower]: JammerTowerReadHandle,
  [BuildingKind.SignalTower]: SignalTowerReadHandle,
  [BuildingKind.PlanetaryShieldGenerator]: PlanetaryShieldGeneratorReadHandle,
  [BuildingKind.BattlefieldAnalysisBase]: BattlefieldAnalysisBaseReadHandle,
  [BuildingKind.SRPlasmaTurret]: SRPlasmaTurretReadHandle,
  [BuildingKind.HoloBeacon]: HoloBeaconReadHandle,
});

for (const proto of [
  BaseBuildingHandle.prototype,
  UprightBuildingHandle.prototype,
  ProductionReadHandle.prototype,
  PowerNodeReadHandle.prototype,
  PowerSupplierReadHandle.prototype,
  DepotReadHandle.prototype,
  LogisticsStationReadHandle.prototype,
  TurretReadHandle.prototype,
  ...Object.values(READ_CTORS).map((c) => c.prototype),
]) {
  Object.freeze(proto);
}

// Tracks per-store read-handle caches via `WeakRef` + `FinalizationRegistry` so a single
// `subscribeCommit` listener evicts removed building IDs across all live filtered views without leaking them.
const STORE_READ_CACHES = new WeakMap<FactoryStore, Set<WeakRef<Map<number, AnyBuilding>>>>();
const READ_CACHE_CLEANUP_REGISTRY = new FinalizationRegistry<{
  readonly set: Set<WeakRef<Map<number, AnyBuilding>>>;
  readonly ref: WeakRef<Map<number, AnyBuilding>>;
}>((token) => {
  token.set.delete(token.ref);
});

function registerReadHandleCache(store: FactoryStore, cache: Map<number, AnyBuilding>): void {
  let set = STORE_READ_CACHES.get(store);
  if (set === undefined) {
    set = new Set();
    STORE_READ_CACHES.set(store, set);
    subscribeCommit(store, (_patch, _origin, delta) => {
      const removed = delta.removedIds;
      if (removed.length === 0) return;
      const liveSet = STORE_READ_CACHES.get(store);
      if (liveSet === undefined) return;
      for (const ref of liveSet) {
        const map = ref.deref();
        if (map === undefined) {
          liveSet.delete(ref);
          continue;
        }
        for (let i = 0; i < removed.length; i += 1) {
          const id = removed[i]!;
          if (slotOf(store, id) < 0) {
            map.delete(id);
          }
        }
      }
    });
  }
  const ref = new WeakRef(cache);
  set.add(ref);
  READ_CACHE_CLEANUP_REGISTRY.register(cache, { set, ref });
}

export function getReadHandle(viewBinding: FactoryViewBinding, buildingId: number): AnyBuilding {
  const store = viewBinding.store;
  const slot = requireSlot(store, buildingId);
  const gen = store.slotGen[slot] ?? 0;
  let cache = VIEW_READ_HANDLE_CACHE.get(viewBinding);
  if (cache === undefined) {
    cache = new Map();
    VIEW_READ_HANDLE_CACHE.set(viewBinding, cache);
    registerReadHandleCache(store, cache);
  }
  const existing = cache.get(buildingId);
  if (existing !== undefined) {
    const existingBase = BaseBuildingHandle.from(existing);
    if (
      existingBase !== undefined &&
      BaseBuildingHandle.genOf(existingBase) === gen &&
      !BaseBuildingHandle.isRolledBack(existingBase)
    ) {
      return existing;
    }
  }
  const kind = CODE_TO_KIND[store.kind[slot] ?? 0] ?? BuildingKind.ConveyorBelt;
  const Ctor = READ_CTORS[kind];
  const handle = new Ctor(viewBinding, buildingId, kind, gen, undefined) as unknown as AnyBuilding;
  cache.set(buildingId, handle);
  return handle;
}

function getReadHandleBySlot(viewBinding: FactoryViewBinding, slot: number): AnyBuilding {
  const id = viewBinding.store.buildingId[slot] ?? 0;
  return getReadHandle(viewBinding, id);
}

function createBuildingCollection(binding: FactoryViewBinding): BuildingCollection {
  const store = binding.store;
  const collection: Record<string, unknown> = {
    get(id: number): AnyBuilding | undefined {
      const slot = slotOf(store, id);
      if (slot < 0 || !binding.includesSlot(slot)) {
        return undefined;
      }
      return getReadHandleBySlot(binding, slot);
    },

    has(id: number): boolean {
      const slot = slotOf(store, id);
      return slot >= 0 && binding.includesSlot(slot);
    },

    *[Symbol.iterator](): IterableIterator<AnyBuilding> {
      if (!binding.isFiltered) {
        for (let i = 0; i < store.count; i += 1) {
          yield getReadHandleBySlot(binding, i);
        }
        return;
      }
      const slots = binding.collectSlots();
      for (let i = 0; i < slots.length; i += 1) {
        yield getReadHandleBySlot(binding, slots[i]!);
      }
    },
  };

  Object.defineProperty(collection, "size", {
    enumerable: true,
    get: (): number => (binding.isFiltered ? binding.countSlots() : store.count),
  });
  return Object.freeze(collection) as unknown as BuildingCollection;
}

function wrapFactoryViewBinding(binding: FactoryViewBinding): FactoryView {
  const buildings = createBuildingCollection(binding);
  const typedView: FactoryView = Object.freeze({ buildings });
  registerFactoryViewBinding(typedView, binding);
  return typedView;
}

/** Wraps an internal {@link FactoryStore} inside a strictly read-only {@link Factory} handle. */
export function wrapFactoryStore(store: FactoryStore): Factory {
  const columns = createBuildingColumns(store);
  Object.freeze(columns);
  const rootBinding = createRootViewBinding(store);

  const rootBuildingsObj: Record<string, unknown> = {
    get(id: number): AnyBuilding | undefined {
      const slot = slotOf(store, id);
      return slot >= 0 ? getReadHandleBySlot(rootBinding, slot) : undefined;
    },

    has(id: number): boolean {
      return slotOf(store, id) >= 0;
    },

    *[Symbol.iterator](): IterableIterator<AnyBuilding> {
      for (let i = 0; i < store.count; i += 1) {
        yield getReadHandleBySlot(rootBinding, i);
      }
    },
  };

  Object.defineProperty(rootBuildingsObj, "size", {
    enumerable: true,
    get: (): number => store.count,
  });
  Object.defineProperty(rootBuildingsObj, "columns", {
    enumerable: true,
    get: () => columns,
  });
  Object.freeze(rootBuildingsObj);

  const typedFactory: Factory = Object.freeze({
    buildings: rootBuildingsObj as unknown as FactoryBuildingCollection,
  });
  ROOT_FACTORY_STORE.set(typedFactory, store);
  ROOT_FACTORY_VIEW.set(typedFactory, rootBinding);
  registerFactoryViewBinding(typedFactory, rootBinding);
  return typedFactory;
}

/** Creates a new empty {@link Factory}. */
export function createFactory(): Factory {
  return wrapFactoryStore(createFactoryStore());
}

/**
 * Returns a zero-copy logical ROI view over `source` retaining only buildings matched by `selector`
 * (composable with further {@link filterFactory} calls).
 *
 * @param source - Source factory or existing ROI view to filter.
 * @param selector - Building handles/IDs, ID set, or predicate over stable building IDs.
 */
export function filterFactory(source: FactoryView, selector: BuildingSelector): FactoryView {
  const sourceBinding = requireFactoryViewBinding(source, "source");
  return wrapFactoryViewBinding(
    createFilteredViewBinding(sourceBinding, selector, (item, index) => {
      const handle = BaseBuildingHandle.from(item);
      if (handle === undefined) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_ARGUMENT,
          `Invalid selector entry at index ${index}.`,
        );
      }
      if (BaseBuildingHandle.storeOf(handle) !== sourceBinding.store) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_ARGUMENT,
          `Building handle at selector index ${index} belongs to a different factory.`,
        );
      }
      return BaseBuildingHandle.idOf(handle);
    }),
  );
}

/**
 * Creates an independent deep copy of `source` (either a full {@link Factory} or a filtered
 * {@link FactoryView}), preserving original stable IDs, allocator high-water mark, placement,
 * settings, and internal links whose endpoints are both visible in `source`.
 *
 * @param source - Source factory or filtered ROI view to clone.
 * @returns New independent {@link Factory} instance.
 * @throws {@link FactoryError} (`EDIT_ACTIVE` | `INVALID_ARGUMENT`) if an edit is active on `source` or `source` is invalid.
 */
export function cloneFactory(source: FactoryView): Factory {
  const binding = requireFactoryViewBinding(source, "source");
  assertNotEditing(binding.store, "cloneFactory");
  return wrapFactoryStore(cloneFactoryStoreView(binding));
}
