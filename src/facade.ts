/**
 * Public handle facade, ownership boundary, and lifecycle enforcement for `@dspws/core`.
 *
 * Core invariants:
 * - `WeakMap`-backed ownership: `ROOT_FACTORY_STORE` and `ROOT_FACTORY_VIEW` map public
 *   `Factory` objects to their private `FactoryStore` and `FactoryViewBinding`. Callers can
 *   never reach the mutable SoA arrays directly or forge handles from plain objects.
 * - Private-field brand checking: `BaseBuildingHandle`, `PortHandle`, `SlotHandle`, and
 *   `SorterEndpointHandle` store identity in ES `#private` fields and validate incoming
 *   arguments via `#field in obj`, making handle spoofing impossible even across proxies.
 * - Generational liveness (`#gen` vs `store.slotGen[slot]` + `#rolledBack`): Because dense SoA
 *   slots are recycled via swap-remove, every live read verifies both the slot lookup and the
 *   slot generation counter. If an `editFactory` callback throws and rolls back, newly added
 *   handles are explicitly marked `#rolledBack = true` so lingering references immediately fail
 *   with `BUILDING_REMOVED` even if the same ID is later re-allocated.
 * - Scoped read vs. draft caches: Read handles are cached per `FactoryViewBinding` so filtered
 *   views preserve view-scoped traversal (e.g. `port.inputBelt` returns `undefined` if the
 *   connected belt is outside the ROI). Draft handles are cached per `EditSession` and never
 *   leak mutable setters onto read-only handles.
 */
import {
  resolveAmmoBelt,
  resolveAttachedSprayCoaters,
  resolveAttachedTrafficMonitors,
  resolveAttachedTurrets,
  resolveCargoBelt,
  resolveMonitoredBelt,
  resolveProliferatorBelt,
} from "./analysis/addons.js";
import { resolveBeltPath, resolveMainInputBelt } from "./analysis/belt-path.js";
import {
  resolveAdvancedMiningMachineArea,
  resolveMiningMachineArea,
  resolveWaterPumpIntakes,
} from "./analysis/extraction.js";
import {
  resolveConnectedPowerNodes,
  resolvePoweredBuildings,
  resolvePowerPlug,
  resolvePowerSuppliers,
  resolvePowerTerminal,
} from "./analysis/power.js";
import { resolveSorterSpeed } from "./analysis/sorter.js";
import {
  type BlueprintExportOptions,
  blueprintToFactoryStore,
  factoryStoreToBlueprint,
} from "./blueprint/projection.js";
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
  reverseBeltChain,
  reverseSorter,
  setSplitterPriorityFilterId,
  setSplitterPriorityInput,
  setSplitterPriorityOutput,
} from "./buildings/connections.js";
import { stackBuildings, unstackBuilding } from "./buildings/stacking.js";
import {
  readMonitorPeriodSeconds,
  readMonitorSoundFalloff,
  readMonitorSoundLengthSeconds,
  readMonitorTargetItemsPerMinute,
  setAdvancedMinerLocalMode,
  setAdvancedMinerMiningSpeed,
  setAdvancedMinerOutputStackSize,
  setAdvancedMinerStoreMaxCount,
  setAdvancedMinerStoreSandboxMode,
  setAdvancedMinerStoreSandboxProliferator,
  setArtificialStarSandboxBoost,
  setBattleBaseBoolFlag,
  setBattleBaseCombatDroneId,
  setBattleBaseDronePriority,
  setBattleBaseMaxChargePower,
  setConveyorBeltItemId,
  setConveyorBeltSignal,
  setDepotBannedCount,
  setDepotCellFilter,
  setDistributorBotAutoReplenish,
  setDistributorDeliveryMode,
  setDistributorFilterId,
  setDistributorMaxChargePower,
  setDistributorPlayerMode,
  setDistributorRecycleAll,
  setEjectorAutoOrbit,
  setEjectorOrbitId,
  setEjectorSandboxBoost,
  setEnergyExchangerMode,
  setFacilityForceAcceleration,
  setFacilityRecipeId,
  setHoloBeaconAttractDarkFogRelay,
  setHoloBeaconColor,
  setHoloBeaconComment,
  setHoloBeaconCommentColors,
  setHoloBeaconDetailLevel,
  setHoloBeaconDigitalSignalChannel,
  setHoloBeaconHeight,
  setHoloBeaconIconId,
  setHoloBeaconName,
  setHoloBeaconRadius,
  setHoloBeaconTags,
  setHoloBeaconVisibility,
  setHoloBeaconWord,
  setJammerPhaseShift,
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
  setRayReceiverMode,
  setSiloSandboxBoost,
  setSorterFilterId,
  setSorterItemId,
  setStationDroneAutoReplenish,
  setStationDroneRange,
  setStationIncludeOrbitalCollector,
  setStationLocalMode,
  setStationMaxChargePower,
  setStationMinDroneLoad,
  setStationMinVesselLoad,
  setStationOutputStackSize,
  setStationPortBinding,
  setStationRemoteMode,
  setStationStoreItemId,
  setStationStoreMaxCount,
  setStationStoreSandboxMode,
  setStationStoreSandboxProliferator,
  setStationVesselAutoReplenish,
  setStationVesselRange,
  setStationWarpDistance,
  setStationWarperRequired,
  setTankInputEnabled,
  setTankOutputEnabled,
  setTurretGroup,
  setTurretLayerPriority,
} from "./buildings/validators.js";
import {
  BUILDING_SPECS,
  type BuildingItemId,
  type GroundCombatDroneItemId,
  type ItemId,
  type LabRecipeId,
  type SignalIconId,
  type ToneId,
} from "./catalog.js";
import type {
  AmmoTurret,
  AnyBuilding,
  AnyBuildingDraft,
  AutomaticPiler,
  Building,
  BuildingCollection,
  BuildingDraftCollection,
  BuildingInitOptions,
  CanStack,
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
  FactoryDraft,
  FactoryMergeOptions,
  FactoryMergeResult,
  FactoryView,
  FixedArrayDraft,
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
  StationStoreDraft,
  StationStoreSandboxMode,
  StorageTank,
  TrafficMonitor,
  TrafficMonitorComparison,
  TrafficMonitorSandboxMode,
  TrafficMonitorSoundFalloff,
  TrafficMonitorTrigger,
  TransportMode,
  TurretTargetPriority,
} from "./contracts.js";
import { cloneFactoryStoreView } from "./engine/clone.js";
import { createBuildingColumns } from "./engine/columns-view.js";
import { type EditSession, runEditWithResult } from "./engine/edit-patch.js";
import { FactoryError, FactoryErrorCode } from "./engine/error.js";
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
} from "./engine/factory-store.js";
import { mergeIntoDraft } from "./engine/merge.js";
import {
  type BuildingSelector,
  createFilteredViewBinding,
  createRootViewBinding,
  type FactoryViewBinding,
  registerFactoryViewBinding,
  requireFactoryViewBinding,
} from "./engine/view.js";
import type { CircularSector, OrientedRect, Quaternion, Vector3 } from "./math/vec3.js";
import { decodeFactoryStoreV1, encodeFactoryStoreV1 } from "./snapshot/codec-v1.js";

/**
 * WeakMap registries binding public `Factory` instances to internal stores/views and caching
 * frozen sub-handles (ports, slots, sorter endpoints, station storage, and `FixedArrayDraft`
 * proxies) without preventing garbage collection when a view or handle becomes unreachable.
 */
const ROOT_FACTORY_STORE = new WeakMap<Factory, FactoryStore>();
const ROOT_FACTORY_VIEW = new WeakMap<Factory, FactoryViewBinding>();

const VIEW_READ_HANDLE_CACHE = new WeakMap<FactoryViewBinding, Map<number, AnyBuilding>>();
const READ_PORTS_CACHE = new WeakMap<BaseBuildingHandle, readonly Port[]>();
const READ_SLOTS_CACHE = new WeakMap<BaseBuildingHandle, readonly Slot[]>();
const READ_SORTER_ENDS_CACHE = new WeakMap<
  BaseBuildingHandle,
  { readonly input: SorterEndpoint; readonly output: SorterEndpoint }
>();
const READ_STATION_STORAGE_CACHE = new WeakMap<BaseBuildingHandle, readonly StationStore[]>();
const DRAFT_STATION_STORAGE_CACHE = new WeakMap<BaseBuildingHandle, readonly StationStoreDraft[]>();
const READ_MINER_STORE_CACHE = new WeakMap<BaseBuildingHandle, Omit<StationStore, "itemId">>();
const DRAFT_MINER_STORE_CACHE = new WeakMap<
  BaseBuildingHandle,
  Omit<StationStoreDraft, "itemId">
>();
const DRAFT_FILTER_IDS_CACHE = new WeakMap<
  BaseBuildingHandle,
  FixedArrayDraft<ItemId | undefined>
>();
const DRAFT_PORT_BINDINGS_CACHE = new WeakMap<
  BaseBuildingHandle,
  FixedArrayDraft<number | undefined>
>();
const DRAFT_LOCAL_MODES_CACHE = new WeakMap<BaseBuildingHandle, FixedArrayDraft<TransportMode>>();
const DRAFT_REMOTE_MODES_CACHE = new WeakMap<BaseBuildingHandle, FixedArrayDraft<TransportMode>>();
const DRAFT_COMBAT_DRONE_IDS_CACHE = new WeakMap<
  BaseBuildingHandle,
  FixedArrayDraft<GroundCombatDroneItemId | undefined>
>();

const BLOCKED_ARRAY_MUTATORS: ReadonlySet<string | symbol> = new Set([
  "push",
  "pop",
  "shift",
  "unshift",
  "splice",
  "reverse",
  "sort",
  "fill",
  "copyWithin",
]);

function parseCanonicalIntKey(prop: string | symbol): number | undefined {
  if (typeof prop !== "string" || prop === "") return undefined;
  const n = Number(prop);
  if (Number.isInteger(n) && String(n) === prop) {
    return n;
  }
  return undefined;
}

/**
 * Creates a fixed-length Proxy view over SoA-backed array slots (depot cell filters, station
 * port bindings, logistics modes, battle-base combat drone slots).
 *
 * Design intent:
 * - Rejects length-changing or out-of-band array mutators (`push`, `splice`, `sort`, resizing
 *   `length`, deleting elements) so callers can only assign individual indices (`arr[i] = v`).
 * - Every read checks handle liveness (`assertLive`) and every write additionally checks that
 *   the owning `EditSession` is still open (`assertEditable`), preventing stale post-commit
 *   mutations via retained array references.
 */
function createFixedArrayDraftProxy<T>(
  length: number,
  getAt: (index: number) => T,
  setAt: (index: number, value: T) => void,
  assertLive: () => void,
  assertEditable: () => void,
): FixedArrayDraft<T> {
  const target: T[] = new Array(length);
  return new Proxy(target, {
    get(t, prop, receiver) {
      if (BLOCKED_ARRAY_MUTATORS.has(prop)) {
        return () => {
          throw new FactoryError(
            FactoryErrorCode.INVALID_STATE,
            `Method "${String(prop)}" is not allowed on a FixedArrayDraft.`,
          );
        };
      }
      if (prop === "length") {
        assertLive();
        return length;
      }
      if (prop === Symbol.iterator) {
        return function* () {
          assertLive();
          for (let i = 0; i < length; i += 1) {
            yield getAt(i);
          }
        };
      }
      const idx = parseCanonicalIntKey(prop);
      if (idx !== undefined && idx >= 0 && idx < length) {
        assertLive();
        return getAt(idx);
      }
      assertLive();
      return Reflect.get(t, prop, receiver);
    },
    set(_t, prop, value) {
      assertEditable();
      if (prop === "length") {
        throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Cannot resize a FixedArrayDraft.");
      }
      const idx = parseCanonicalIntKey(prop);
      if (idx !== undefined) {
        setAt(idx, value as T);
        return true;
      }
      throw new FactoryError(
        FactoryErrorCode.INVALID_STATE,
        `Cannot assign property "${String(prop)}" on a FixedArrayDraft.`,
      );
    },
    has(t, prop) {
      const idx = parseCanonicalIntKey(prop);
      if (idx !== undefined) {
        return idx >= 0 && idx < length;
      }
      return Reflect.has(t, prop);
    },
    ownKeys() {
      const keys: string[] = new Array(length + 1);
      for (let i = 0; i < length; i += 1) {
        keys[i] = String(i);
      }
      keys[length] = "length";
      return keys;
    },
    getOwnPropertyDescriptor(t, prop) {
      if (prop === "length") {
        assertLive();
        return { value: length, writable: true, enumerable: false, configurable: false };
      }
      const idx = parseCanonicalIntKey(prop);
      if (idx !== undefined && idx >= 0 && idx < length) {
        assertLive();
        return {
          value: getAt(idx),
          writable: true,
          enumerable: true,
          configurable: true,
        };
      }
      return Reflect.getOwnPropertyDescriptor(t, prop);
    },
    deleteProperty() {
      throw new FactoryError(
        FactoryErrorCode.INVALID_STATE,
        "Cannot delete elements from a FixedArrayDraft.",
      );
    },
    defineProperty() {
      throw new FactoryError(
        FactoryErrorCode.INVALID_STATE,
        "Cannot define properties on a FixedArrayDraft.",
      );
    },
  }) as unknown as FixedArrayDraft<T>;
}

const EMPTY_HANDLES: readonly never[] = Object.freeze([]);
const EMPTY_SLOTS: readonly Slot[] = EMPTY_HANDLES;

/**
 * Frozen root prototype for all public building handles (read-only and draft).
 *
 * Uses ES private fields (`#viewBinding`, `#store`, `#id`, `#kind`, `#gen`, `#rolledBack`,
 * `#session`) plus static accessor helpers so instances have zero enumerable internal state,
 * cannot be mutated (`Object.freeze(this)`), and cannot be forged by plain objects.
 */
class BaseBuildingHandle {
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

class PortHandle {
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

class SlotHandle {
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

class SorterEndpointHandle {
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

/** Returns internal {@link FactoryStore} for a root {@link Factory}, rejecting filtered views. */
export function requireFactoryStore(factory: Factory): FactoryStore {
  if (factory === null || typeof factory !== "object") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Expected a Factory instance.");
  }
  const store = ROOT_FACTORY_STORE.get(factory);
  if (store === undefined) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Expected a valid Factory instance.");
  }
  return store;
}

/** Validated live building handle metadata bound to its owning view and store. */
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

function requireSameStoreBuilding(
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

function getPortArray(owner: BaseBuildingHandle, count: number): readonly Port[] {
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

function readItemId(thisArg: unknown): BuildingItemId {
  const h = BaseBuildingHandle.require(thisArg);
  const slot = BaseBuildingHandle.requireLiveSlot(h);
  return BaseBuildingHandle.storeOf(h).itemId[slot] as BuildingItemId;
}

function readSplitterPriorityPort(thisArg: unknown, isInput: boolean): Port | undefined {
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
  if (view.isFiltered) {
    const beltSlot = store.splitterPool.portBeltSlots[sIdx * 4 + pIdx] ?? -1;
    if (beltSlot < 0 || !view.includesSlot(beltSlot)) {
      return undefined;
    }
  }
  return getPortArray(resolveEndpointOwner(h), 4)[pIdx];
}

function writeSplitterPriorityPort(
  thisArg: unknown,
  port: Port | undefined,
  isInput: boolean,
): void {
  const h = BaseBuildingHandle.require(thisArg);
  const session = BaseBuildingHandle.requireSession(h);
  const store = BaseBuildingHandle.storeOf(h);
  const id = BaseBuildingHandle.idOf(h);
  session.assertOpen();
  BaseBuildingHandle.requireLiveSlot(h);
  if (port === undefined) {
    if (isInput) {
      setSplitterPriorityInput(session, id, undefined);
    } else {
      setSplitterPriorityOutput(session, id, undefined);
    }
    return;
  }
  if (port === null || typeof port !== "object") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Expected a Port handle.");
  }
  const pHandle = PortHandle.from(port);
  if (pHandle === undefined || BaseBuildingHandle.storeOf(PortHandle.ownerOf(pHandle)) !== store) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Port handle does not belong to this factory.",
    );
  }
  const pOwner = PortHandle.ownerOf(pHandle);
  BaseBuildingHandle.requireLiveSlot(pOwner);
  const ref = {
    buildingId: BaseBuildingHandle.idOf(pOwner),
    portIndex: PortHandle.indexOf(pHandle),
  };
  if (isInput) {
    setSplitterPriorityInput(session, id, ref);
  } else {
    setSplitterPriorityOutput(session, id, ref);
  }
}

class UprightBuildingHandle extends BaseBuildingHandle {}

class ConveyorBeltReadHandle extends UprightBuildingHandle {}
class ConveyorBeltDraftHandle extends ConveyorBeltReadHandle {}

class SorterReadHandle extends BaseBuildingHandle {}
class SorterDraftHandle extends SorterReadHandle {}

class SplitterReadHandle extends UprightBuildingHandle {}
class SplitterDraftHandle extends SplitterReadHandle {}

class TrafficMonitorReadHandle extends UprightBuildingHandle {}
class TrafficMonitorDraftHandle extends TrafficMonitorReadHandle {}

class SprayCoaterReadHandle extends UprightBuildingHandle {}
class FractionatorReadHandle extends UprightBuildingHandle {}

class ProductionReadHandle extends UprightBuildingHandle {}
class AssemblingMachineReadHandle extends ProductionReadHandle {}
class AssemblingMachineDraftHandle extends AssemblingMachineReadHandle {}
class SmelterReadHandle extends ProductionReadHandle {}
class SmelterDraftHandle extends SmelterReadHandle {}
class ChemicalPlantReadHandle extends ProductionReadHandle {}
class ChemicalPlantDraftHandle extends ChemicalPlantReadHandle {}
class OilRefineryReadHandle extends ProductionReadHandle {}
class OilRefineryDraftHandle extends OilRefineryReadHandle {}
class MiniatureParticleColliderReadHandle extends ProductionReadHandle {}
class MiniatureParticleColliderDraftHandle extends MiniatureParticleColliderReadHandle {}

class LabReadHandle extends UprightBuildingHandle {}
class LabDraftHandle extends LabReadHandle {}

class PowerNodeReadHandle extends UprightBuildingHandle {}
class PowerSupplierReadHandle extends PowerNodeReadHandle {}
class TeslaTowerReadHandle extends PowerSupplierReadHandle {}
class WirelessPowerTowerReadHandle extends PowerSupplierReadHandle {}
class SatelliteSubstationReadHandle extends PowerSupplierReadHandle {}
class WindTurbineReadHandle extends PowerSupplierReadHandle {}
class ThermalPowerPlantReadHandle extends PowerSupplierReadHandle {}
class SolarPanelReadHandle extends PowerNodeReadHandle {}
class AccumulatorReadHandle extends PowerNodeReadHandle {}
class RayReceiverReadHandle extends PowerSupplierReadHandle {}
class RayReceiverDraftHandle extends RayReceiverReadHandle {}
class EnergyExchangerReadHandle extends PowerSupplierReadHandle {}
class EnergyExchangerDraftHandle extends EnergyExchangerReadHandle {}
class ArtificialStarReadHandle extends PowerSupplierReadHandle {}
class ArtificialStarDraftHandle extends ArtificialStarReadHandle {}
class MiniFusionPowerPlantReadHandle extends PowerSupplierReadHandle {}
class GeothermalPowerStationReadHandle extends PowerNodeReadHandle {}

class DepotReadHandle extends UprightBuildingHandle {}
class DepotMkIReadHandle extends DepotReadHandle {}
class DepotMkIDraftHandle extends DepotMkIReadHandle {}
class DepotMkIIReadHandle extends DepotReadHandle {}
class DepotMkIIDraftHandle extends DepotMkIIReadHandle {}

class StorageTankReadHandle extends UprightBuildingHandle {}
class StorageTankDraftHandle extends StorageTankReadHandle {}

class StationStoreHandle {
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

class StationStoreDraftHandle extends StationStoreHandle {}

class LogisticsStationReadHandle extends UprightBuildingHandle {}
class PlanetaryLogisticsStationReadHandle extends LogisticsStationReadHandle {}
class PlanetaryLogisticsStationDraftHandle extends PlanetaryLogisticsStationReadHandle {}
class InterstellarLogisticsStationReadHandle extends LogisticsStationReadHandle {}
class InterstellarLogisticsStationDraftHandle extends InterstellarLogisticsStationReadHandle {}

class AdvancedMinerStoreHandle {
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

class AdvancedMinerStoreDraftHandle extends AdvancedMinerStoreHandle {}

class MiningMachineReadHandle extends UprightBuildingHandle {}
class WaterPumpReadHandle extends UprightBuildingHandle {}
class OilExtractorReadHandle extends UprightBuildingHandle {}
class AdvancedMiningMachineReadHandle extends UprightBuildingHandle {}
class AdvancedMiningMachineDraftHandle extends AdvancedMiningMachineReadHandle {}
class EMRailEjectorReadHandle extends UprightBuildingHandle {}
class EMRailEjectorDraftHandle extends EMRailEjectorReadHandle {}
class VerticalLaunchingSiloReadHandle extends UprightBuildingHandle {}
class VerticalLaunchingSiloDraftHandle extends VerticalLaunchingSiloReadHandle {}
class AutomaticPilerReadHandle extends UprightBuildingHandle {}
class LogisticsDistributorReadHandle extends UprightBuildingHandle {}
class LogisticsDistributorDraftHandle extends LogisticsDistributorReadHandle {}

class TurretReadHandle extends UprightBuildingHandle {}
class GaussTurretReadHandle extends TurretReadHandle {}
class GaussTurretDraftHandle extends GaussTurretReadHandle {}
class LaserTurretReadHandle extends TurretReadHandle {}
class LaserTurretDraftHandle extends LaserTurretReadHandle {}
class ImplosionCannonReadHandle extends TurretReadHandle {}
class ImplosionCannonDraftHandle extends ImplosionCannonReadHandle {}
class PlasmaTurretReadHandle extends TurretReadHandle {}
class PlasmaTurretDraftHandle extends PlasmaTurretReadHandle {}
class MissileTurretReadHandle extends TurretReadHandle {}
class MissileTurretDraftHandle extends MissileTurretReadHandle {}
class JammerTowerReadHandle extends TurretReadHandle {}
class JammerTowerDraftHandle extends JammerTowerReadHandle {}
class SRPlasmaTurretReadHandle extends TurretReadHandle {}
class SRPlasmaTurretDraftHandle extends SRPlasmaTurretReadHandle {}
class SignalTowerReadHandle extends PowerSupplierReadHandle {}
class PlanetaryShieldGeneratorReadHandle extends UprightBuildingHandle {}
class BattlefieldAnalysisBaseReadHandle extends UprightBuildingHandle {}
class BattlefieldAnalysisBaseDraftHandle extends BattlefieldAnalysisBaseReadHandle {}

class HoloBeaconReadHandle extends UprightBuildingHandle {}
class HoloBeaconDraftHandle extends HoloBeaconReadHandle {}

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

Object.defineProperties(ConveyorBeltDraftHandle.prototype, {
  itemId: {
    enumerable: true,
    get(this: unknown): BuildingItemId {
      return readItemId(this);
    },
    set(this: unknown, v: BuildingItemId) {
      const h = BaseBuildingHandle.require(this);
      setConveyorBeltItemId(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
    },
  },
  signal: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(ConveyorBeltReadHandle.prototype, "signal")?.get,
    set(this: unknown, v: ConveyorBeltSignal | undefined) {
      const h = BaseBuildingHandle.require(this);
      setConveyorBeltSignal(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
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

Object.defineProperties(SorterDraftHandle.prototype, {
  itemId: {
    enumerable: true,
    get(this: unknown): BuildingItemId {
      return readItemId(this);
    },
    set(this: unknown, v: number) {
      const h = BaseBuildingHandle.require(this);
      setSorterItemId(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
    },
  },
  filterId: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(SorterReadHandle.prototype, "filterId")?.get,
    set(this: unknown, v: ItemId | undefined) {
      const h = BaseBuildingHandle.require(this);
      setSorterFilterId(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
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

Object.defineProperties(SplitterDraftHandle.prototype, {
  priorityInput: {
    enumerable: true,
    get(this: unknown): Port | undefined {
      return readSplitterPriorityPort(this, true);
    },
    set(this: unknown, port: Port | undefined) {
      writeSplitterPriorityPort(this, port, true);
    },
  },
  priorityOutput: {
    enumerable: true,
    get(this: unknown): Port | undefined {
      return readSplitterPriorityPort(this, false);
    },
    set(this: unknown, port: Port | undefined) {
      writeSplitterPriorityPort(this, port, false);
    },
  },
  priorityFilterId: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(SplitterReadHandle.prototype, "priorityFilterId")?.get,
    set(this: unknown, v: ItemId | undefined) {
      const h = BaseBuildingHandle.require(this);
      setSplitterPriorityFilterId(
        BaseBuildingHandle.requireSession(h),
        BaseBuildingHandle.idOf(h),
        v,
      );
    },
  },
});

function buildTrafficMonitorDescriptors(isDraft: boolean): PropertyDescriptorMap {
  const make = <V>(
    getter: (store: FactoryStore, slot: number, mIdx: number) => V,
    setter?: (session: EditSession, id: number, v: V) => void,
  ): PropertyDescriptor => {
    const desc: PropertyDescriptor = {
      enumerable: true,
      get(this: unknown): V {
        const h = BaseBuildingHandle.require(this);
        const store = BaseBuildingHandle.storeOf(h);
        const slot = BaseBuildingHandle.requireLiveSlot(h);
        const mIdx = store.sparseIndex[slot] ?? -1;
        return getter(store, slot, mIdx);
      },
    };
    if (isDraft && setter !== undefined) {
      desc.set = function (this: unknown, v: V) {
        const h = BaseBuildingHandle.require(this);
        setter(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
      };
    }
    return desc;
  };

  const map: PropertyDescriptorMap = {
    offset: make(
      (store, _s, mIdx) => (mIdx >= 0 ? (store.monitorPool.offset[mIdx] ?? 0) : 0),
      setMonitorOffset,
    ),
    filterId: make<ItemId | undefined>((store, slot) => {
      const f = store.filterId[slot] ?? 0;
      return f === 0 ? undefined : (f as ItemId);
    }, setMonitorFilterId),
    targetRate: make(
      (store, _s, mIdx) => (mIdx >= 0 ? readMonitorTargetItemsPerMinute(store, mIdx) : 0),
      setMonitorTargetItemsPerMinute,
    ),
    period: make(
      (store, _s, mIdx) => (mIdx >= 0 ? readMonitorPeriodSeconds(store, mIdx) : 6),
      setMonitorPeriodSeconds,
    ),
    comparison: make<TrafficMonitorComparison>(
      (store, _s, mIdx) =>
        (mIdx >= 0 ? (store.monitorPool.comparison[mIdx] ?? 5) : 5) as TrafficMonitorComparison,
      setMonitorComparison,
    ),
    warningTrigger: make<TrafficMonitorTrigger>(
      (store, _s, mIdx) =>
        (mIdx >= 0 ? (store.monitorPool.warningTrigger[mIdx] ?? 0) : 0) as TrafficMonitorTrigger,
      setMonitorWarningTrigger,
    ),
    speakerTrigger: make<TrafficMonitorTrigger>(
      (store, _s, mIdx) =>
        (mIdx >= 0 ? (store.monitorPool.speakerTrigger[mIdx] ?? 0) : 0) as TrafficMonitorTrigger,
      setMonitorSpeakerTrigger,
    ),
    passColor: make(
      (store, _s, mIdx) => (mIdx >= 0 ? (store.monitorPool.passColor[mIdx] ?? 113) : 113),
      setMonitorPassColor,
    ),
    failColor: make(
      (store, _s, mIdx) => (mIdx >= 0 ? (store.monitorPool.failColor[mIdx] ?? 13) : 13),
      setMonitorFailColor,
    ),
    toneId: make<ToneId>(
      (store, _s, mIdx) => (mIdx >= 0 ? (store.monitorPool.toneId[mIdx] ?? 20) : 20) as ToneId,
      setMonitorToneId,
    ),
    volume: make(
      (store, _s, mIdx) => (mIdx >= 0 ? (store.monitorPool.volume[mIdx] ?? 80) : 80),
      setMonitorVolume,
    ),
    soundPitch: make(
      (store, _s, mIdx) => (mIdx >= 0 ? (store.monitorPool.soundPitch[mIdx] ?? 35) : 35),
      setMonitorSoundPitch,
    ),
    repeatSound: make(
      (store, _s, mIdx) => (mIdx >= 0 ? (store.monitorPool.repeatSound[mIdx] ?? 1) !== 0 : true),
      setMonitorRepeatSound,
    ),
    soundLength: make(
      (store, _s, mIdx) => (mIdx >= 0 ? readMonitorSoundLengthSeconds(store, mIdx) : 4),
      setMonitorSoundLengthSeconds,
    ),
    warningIconId: make<SignalIconId | undefined>((store, _s, mIdx) => {
      const icon = mIdx >= 0 ? (store.monitorPool.warningIconId[mIdx] ?? 402) : 402;
      return icon === 0 ? undefined : (icon as SignalIconId);
    }, setMonitorWarningIconId),
    soundFalloff: make<TrafficMonitorSoundFalloff>(
      (store, _s, mIdx) =>
        mIdx >= 0 ? readMonitorSoundFalloff(store, mIdx) : Object.freeze({ inner: 24, outer: 72 }),
      setMonitorSoundFalloff,
    ),
    sandboxMode: make<TrafficMonitorSandboxMode>(
      (store, _s, mIdx) =>
        (mIdx >= 0 ? (store.monitorPool.sandboxMode[mIdx] ?? 0) : 0) as TrafficMonitorSandboxMode,
      setMonitorSandboxMode,
    ),
    digitalSignalChannel: make(
      (store, _s, mIdx) => (mIdx >= 0 ? (store.monitorPool.digitalSignalChannel[mIdx] ?? 0) : 0),
      setMonitorDigitalSignalChannel,
    ),
  };

  return map;
}

Object.defineProperties(TrafficMonitorReadHandle.prototype, buildTrafficMonitorDescriptors(false));
Object.defineProperty(TrafficMonitorReadHandle.prototype, "resolveMonitoredBelt", {
  enumerable: true,
  value(this: unknown): ConveyorBelt | undefined {
    return resolveMonitoredBelt(this as TrafficMonitor);
  },
});
Object.defineProperties(TrafficMonitorDraftHandle.prototype, buildTrafficMonitorDescriptors(true));

Object.defineProperties(SprayCoaterReadHandle.prototype, {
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

function readRecipeId(thisArg: unknown): number | undefined {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const r = store.recipeId[BaseBuildingHandle.requireLiveSlot(h)] ?? 0;
  return r === 0 ? undefined : r;
}

function readForceAcceleration(thisArg: unknown): boolean {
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

function applyProductionDraftProps(proto: object, allowItemIdWrite: boolean): void {
  const map: PropertyDescriptorMap = {
    recipeId: {
      enumerable: true,
      get(this: unknown): number | undefined {
        return readRecipeId(this);
      },
      set(this: unknown, v: number | undefined) {
        const h = BaseBuildingHandle.require(this);
        setFacilityRecipeId(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
      },
    },
    forceAcceleration: {
      enumerable: true,
      get(this: unknown): boolean {
        return readForceAcceleration(this);
      },
      set(this: unknown, v: boolean) {
        const h = BaseBuildingHandle.require(this);
        setFacilityForceAcceleration(
          BaseBuildingHandle.requireSession(h),
          BaseBuildingHandle.idOf(h),
          v,
        );
      },
    },
  };
  if (allowItemIdWrite) {
    map.itemId = {
      enumerable: true,
      get(this: unknown): BuildingItemId {
        return readItemId(this);
      },
      set(this: unknown, v: BuildingItemId) {
        const h = BaseBuildingHandle.require(this);
        setProductionItemId(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
      },
    };
  }
  Object.defineProperties(proto, map);
}

applyProductionDraftProps(AssemblingMachineDraftHandle.prototype, true);
applyProductionDraftProps(SmelterDraftHandle.prototype, true);
applyProductionDraftProps(ChemicalPlantDraftHandle.prototype, true);
applyProductionDraftProps(OilRefineryDraftHandle.prototype, false);
applyProductionDraftProps(MiniatureParticleColliderDraftHandle.prototype, false);

Object.defineProperties(LabReadHandle.prototype, {
  slots: {
    enumerable: true,
    get(this: unknown): readonly Slot[] {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      if ((store.stackBottomSlot[slot] ?? -1) >= 0) {
        return EMPTY_SLOTS;
      }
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

Object.defineProperties(LabDraftHandle.prototype, {
  itemId: {
    enumerable: true,
    get(this: unknown): BuildingItemId {
      return readItemId(this);
    },
    set(this: unknown, v: BuildingItemId) {
      const h = BaseBuildingHandle.require(this);
      setProductionItemId(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
    },
  },
  researchMode: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(LabReadHandle.prototype, "researchMode")?.get,
    set(this: unknown, v: boolean) {
      const h = BaseBuildingHandle.require(this);
      setLabResearchMode(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
    },
  },
  recipeId: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(LabReadHandle.prototype, "recipeId")?.get,
    set(this: unknown, v: LabRecipeId | undefined) {
      const h = BaseBuildingHandle.require(this);
      setFacilityRecipeId(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
    },
  },
  forceAcceleration: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(LabReadHandle.prototype, "forceAcceleration")?.get,
    set(this: unknown, v: boolean) {
      const h = BaseBuildingHandle.require(this);
      setFacilityForceAcceleration(
        BaseBuildingHandle.requireSession(h),
        BaseBuildingHandle.idOf(h),
        v,
      );
    },
  },
});

function readDepotBannedCount(thisArg: unknown): number {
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

function applyDepotDraftProps(proto: object): void {
  Object.defineProperties(proto, {
    bannedCount: {
      enumerable: true,
      get(this: unknown): number {
        return readDepotBannedCount(this);
      },
      set(this: unknown, v: number) {
        const h = BaseBuildingHandle.require(this);
        setDepotBannedCount(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
      },
    },
    filterIds: {
      enumerable: true,
      get(this: unknown): FixedArrayDraft<ItemId | undefined> {
        const h = BaseBuildingHandle.require(this);
        BaseBuildingHandle.requireLiveSlot(h);
        let cached = DRAFT_FILTER_IDS_CACHE.get(h);
        if (cached !== undefined) {
          return cached;
        }
        const store = BaseBuildingHandle.storeOf(h);
        const session = BaseBuildingHandle.requireSession(h);
        const id = BaseBuildingHandle.idOf(h);
        const cells = BaseBuildingHandle.kindOf(h) === BuildingKind.DepotMkI ? 30 : 60;
        cached = createFixedArrayDraftProxy<ItemId | undefined>(
          cells,
          (index) => {
            const slot = BaseBuildingHandle.requireLiveSlot(h);
            const dIdx = store.sparseIndex[slot] ?? -1;
            const f = dIdx >= 0 ? (store.depotPool.cellFilters[dIdx * 60 + index] ?? 0) : 0;
            return f === 0 ? undefined : (f as ItemId);
          },
          (index, value) => {
            setDepotCellFilter(session, id, index, value);
          },
          () => {
            BaseBuildingHandle.requireLiveSlot(h);
          },
          () => {
            session.assertOpen();
            BaseBuildingHandle.requireLiveSlot(h);
          },
        );
        DRAFT_FILTER_IDS_CACHE.set(h, cached);
        return cached;
      },
    },
  });
}

applyDepotDraftProps(DepotMkIDraftHandle.prototype);
applyDepotDraftProps(DepotMkIIDraftHandle.prototype);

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

Object.defineProperties(StorageTankDraftHandle.prototype, {
  inputEnabled: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(StorageTankReadHandle.prototype, "inputEnabled")?.get,
    set(this: unknown, v: boolean) {
      const h = BaseBuildingHandle.require(this);
      setTankInputEnabled(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
    },
  },
  outputEnabled: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(StorageTankReadHandle.prototype, "outputEnabled")?.get,
    set(this: unknown, v: boolean) {
      const h = BaseBuildingHandle.require(this);
      setTankOutputEnabled(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
    },
  },
});

function readStationStoreOffset(thisArg: unknown): {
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

Object.defineProperties(StationStoreDraftHandle.prototype, {
  itemId: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(StationStoreHandle.prototype, "itemId")?.get,
    set(this: unknown, v: ItemId | undefined) {
      const sh = StationStoreHandle.require(this);
      const owner = StationStoreHandle.ownerOf(sh);
      setStationStoreItemId(
        BaseBuildingHandle.requireSession(owner),
        BaseBuildingHandle.idOf(owner),
        StationStoreHandle.indexOf(sh),
        v,
      );
    },
  },
  maxCount: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(StationStoreHandle.prototype, "maxCount")?.get,
    set(this: unknown, v: number) {
      const sh = StationStoreHandle.require(this);
      const owner = StationStoreHandle.ownerOf(sh);
      setStationStoreMaxCount(
        BaseBuildingHandle.requireSession(owner),
        BaseBuildingHandle.idOf(owner),
        StationStoreHandle.indexOf(sh),
        v,
      );
    },
  },
  sandboxMode: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(StationStoreHandle.prototype, "sandboxMode")?.get,
    set(this: unknown, v: StationStoreSandboxMode) {
      const sh = StationStoreHandle.require(this);
      const owner = StationStoreHandle.ownerOf(sh);
      setStationStoreSandboxMode(
        BaseBuildingHandle.requireSession(owner),
        BaseBuildingHandle.idOf(owner),
        StationStoreHandle.indexOf(sh),
        v,
      );
    },
  },
  sandboxProliferator: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(StationStoreHandle.prototype, "sandboxProliferator")?.get,
    set(this: unknown, v: number) {
      const sh = StationStoreHandle.require(this);
      const owner = StationStoreHandle.ownerOf(sh);
      setStationStoreSandboxProliferator(
        BaseBuildingHandle.requireSession(owner),
        BaseBuildingHandle.idOf(owner),
        StationStoreHandle.indexOf(sh),
        v,
      );
    },
  },
});
Object.freeze(StationStoreHandle.prototype);
Object.freeze(StationStoreDraftHandle.prototype);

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

function getStationStorageDraftArray(
  owner: BaseBuildingHandle,
  count: number,
): readonly StationStoreDraft[] {
  let cached = DRAFT_STATION_STORAGE_CACHE.get(owner);
  if (cached !== undefined) {
    return cached;
  }
  const arr: StationStoreDraft[] = new Array(count);
  for (let i = 0; i < count; i += 1) {
    arr[i] = new StationStoreDraftHandle(owner, i) as unknown as StationStoreDraft;
  }
  cached = Object.freeze(arr);
  DRAFT_STATION_STORAGE_CACHE.set(owner, cached);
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

function applyStationSharedDraftProps(proto: object, storageCount: number): void {
  Object.defineProperties(proto, {
    maxChargePower: {
      enumerable: true,
      get: Object.getOwnPropertyDescriptor(LogisticsStationReadHandle.prototype, "maxChargePower")
        ?.get,
      set(this: unknown, v: number) {
        const h = BaseBuildingHandle.require(this);
        setStationMaxChargePower(
          BaseBuildingHandle.requireSession(h),
          BaseBuildingHandle.idOf(h),
          v,
        );
      },
    },
    storage: {
      enumerable: true,
      get(this: unknown): readonly StationStoreDraft[] {
        const h = BaseBuildingHandle.require(this);
        BaseBuildingHandle.requireLiveSlot(h);
        return getStationStorageDraftArray(h, storageCount);
      },
    },
    portBindings: {
      enumerable: true,
      get(this: unknown): FixedArrayDraft<number | undefined> {
        const h = BaseBuildingHandle.require(this);
        BaseBuildingHandle.requireLiveSlot(h);
        let cached = DRAFT_PORT_BINDINGS_CACHE.get(h);
        if (cached !== undefined) {
          return cached;
        }
        const store = BaseBuildingHandle.storeOf(h);
        const session = BaseBuildingHandle.requireSession(h);
        const id = BaseBuildingHandle.idOf(h);
        cached = createFixedArrayDraftProxy<number | undefined>(
          STATION_PORT_STRIDE,
          (index) => {
            const slot = BaseBuildingHandle.requireLiveSlot(h);
            const stIdx = store.sparseIndex[slot] ?? -1;
            const b =
              stIdx >= 0
                ? (store.stationPool.portBindings[stIdx * STATION_PORT_STRIDE + index] ?? -1)
                : -1;
            return b < 0 ? undefined : b;
          },
          (index, value) => {
            setStationPortBinding(session, id, index, value);
          },
          () => {
            BaseBuildingHandle.requireLiveSlot(h);
          },
          () => {
            session.assertOpen();
            BaseBuildingHandle.requireLiveSlot(h);
          },
        );
        DRAFT_PORT_BINDINGS_CACHE.set(h, cached);
        return cached;
      },
    },
    outputStackSize: {
      enumerable: true,
      get: Object.getOwnPropertyDescriptor(LogisticsStationReadHandle.prototype, "outputStackSize")
        ?.get,
      set(this: unknown, v: number | undefined) {
        const h = BaseBuildingHandle.require(this);
        setStationOutputStackSize(
          BaseBuildingHandle.requireSession(h),
          BaseBuildingHandle.idOf(h),
          v,
        );
      },
    },
    localModes: {
      enumerable: true,
      get(this: unknown): FixedArrayDraft<TransportMode> {
        const h = BaseBuildingHandle.require(this);
        BaseBuildingHandle.requireLiveSlot(h);
        let cached = DRAFT_LOCAL_MODES_CACHE.get(h);
        if (cached !== undefined) {
          return cached;
        }
        const store = BaseBuildingHandle.storeOf(h);
        const session = BaseBuildingHandle.requireSession(h);
        const id = BaseBuildingHandle.idOf(h);
        cached = createFixedArrayDraftProxy<TransportMode>(
          storageCount,
          (index) => {
            const slot = BaseBuildingHandle.requireLiveSlot(h);
            const stIdx = store.sparseIndex[slot] ?? -1;
            return (
              stIdx >= 0
                ? (store.stationPool.localModes[stIdx * STATION_STORAGE_STRIDE + index] ?? 0)
                : 0
            ) as TransportMode;
          },
          (index, value) => {
            setStationLocalMode(session, id, index, value);
          },
          () => {
            BaseBuildingHandle.requireLiveSlot(h);
          },
          () => {
            session.assertOpen();
            BaseBuildingHandle.requireLiveSlot(h);
          },
        );
        DRAFT_LOCAL_MODES_CACHE.set(h, cached);
        return cached;
      },
    },
    droneRange: {
      enumerable: true,
      get: Object.getOwnPropertyDescriptor(LogisticsStationReadHandle.prototype, "droneRange")?.get,
      set(this: unknown, v: number) {
        const h = BaseBuildingHandle.require(this);
        setStationDroneRange(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
      },
    },
    minDroneLoad: {
      enumerable: true,
      get: Object.getOwnPropertyDescriptor(LogisticsStationReadHandle.prototype, "minDroneLoad")
        ?.get,
      set(this: unknown, v: number) {
        const h = BaseBuildingHandle.require(this);
        setStationMinDroneLoad(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
      },
    },
    droneAutoReplenish: {
      enumerable: true,
      get: Object.getOwnPropertyDescriptor(
        LogisticsStationReadHandle.prototype,
        "droneAutoReplenish",
      )?.get,
      set(this: unknown, v: boolean) {
        const h = BaseBuildingHandle.require(this);
        setStationDroneAutoReplenish(
          BaseBuildingHandle.requireSession(h),
          BaseBuildingHandle.idOf(h),
          v,
        );
      },
    },
  });
}

applyStationSharedDraftProps(PlanetaryLogisticsStationDraftHandle.prototype, 4);
applyStationSharedDraftProps(InterstellarLogisticsStationDraftHandle.prototype, 5);

Object.defineProperties(InterstellarLogisticsStationDraftHandle.prototype, {
  remoteModes: {
    enumerable: true,
    get(this: unknown): FixedArrayDraft<TransportMode> {
      const h = BaseBuildingHandle.require(this);
      BaseBuildingHandle.requireLiveSlot(h);
      let cached = DRAFT_REMOTE_MODES_CACHE.get(h);
      if (cached !== undefined) {
        return cached;
      }
      const store = BaseBuildingHandle.storeOf(h);
      const session = BaseBuildingHandle.requireSession(h);
      const id = BaseBuildingHandle.idOf(h);
      cached = createFixedArrayDraftProxy<TransportMode>(
        5,
        (index) => {
          const slot = BaseBuildingHandle.requireLiveSlot(h);
          const stIdx = store.sparseIndex[slot] ?? -1;
          return (
            stIdx >= 0
              ? (store.stationPool.remoteModes[stIdx * STATION_STORAGE_STRIDE + index] ?? 0)
              : 0
          ) as TransportMode;
        },
        (index, value) => {
          setStationRemoteMode(session, id, index, value);
        },
        () => {
          BaseBuildingHandle.requireLiveSlot(h);
        },
        () => {
          session.assertOpen();
          BaseBuildingHandle.requireLiveSlot(h);
        },
      );
      DRAFT_REMOTE_MODES_CACHE.set(h, cached);
      return cached;
    },
  },
  vesselRange: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(
      InterstellarLogisticsStationReadHandle.prototype,
      "vesselRange",
    )?.get,
    set(this: unknown, v: number | undefined) {
      const h = BaseBuildingHandle.require(this);
      setStationVesselRange(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
    },
  },
  includeOrbitalCollector: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(
      InterstellarLogisticsStationReadHandle.prototype,
      "includeOrbitalCollector",
    )?.get,
    set(this: unknown, v: boolean) {
      const h = BaseBuildingHandle.require(this);
      setStationIncludeOrbitalCollector(
        BaseBuildingHandle.requireSession(h),
        BaseBuildingHandle.idOf(h),
        v,
      );
    },
  },
  warpDistance: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(
      InterstellarLogisticsStationReadHandle.prototype,
      "warpDistance",
    )?.get,
    set(this: unknown, v: number) {
      const h = BaseBuildingHandle.require(this);
      setStationWarpDistance(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
    },
  },
  warperRequired: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(
      InterstellarLogisticsStationReadHandle.prototype,
      "warperRequired",
    )?.get,
    set(this: unknown, v: boolean) {
      const h = BaseBuildingHandle.require(this);
      setStationWarperRequired(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
    },
  },
  minVesselLoad: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(
      InterstellarLogisticsStationReadHandle.prototype,
      "minVesselLoad",
    )?.get,
    set(this: unknown, v: number) {
      const h = BaseBuildingHandle.require(this);
      setStationMinVesselLoad(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
    },
  },
  vesselAutoReplenish: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(
      InterstellarLogisticsStationReadHandle.prototype,
      "vesselAutoReplenish",
    )?.get,
    set(this: unknown, v: boolean) {
      const h = BaseBuildingHandle.require(this);
      setStationVesselAutoReplenish(
        BaseBuildingHandle.requireSession(h),
        BaseBuildingHandle.idOf(h),
        v,
      );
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

function readRayReceiverMode(thisArg: unknown): RayReceiverMode {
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

Object.defineProperty(RayReceiverDraftHandle.prototype, "mode", {
  enumerable: true,
  get(this: unknown): RayReceiverMode {
    return readRayReceiverMode(this);
  },
  set(this: unknown, v: RayReceiverMode) {
    const h = BaseBuildingHandle.require(this);
    setRayReceiverMode(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
  },
});

function readEnergyExchangerMode(thisArg: unknown): EnergyExchangerMode {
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

Object.defineProperty(EnergyExchangerDraftHandle.prototype, "mode", {
  enumerable: true,
  get(this: unknown): EnergyExchangerMode {
    return readEnergyExchangerMode(this);
  },
  set(this: unknown, v: EnergyExchangerMode) {
    const h = BaseBuildingHandle.require(this);
    setEnergyExchangerMode(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
  },
});

function readArtificialStarSandboxBoost(thisArg: unknown): boolean {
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

Object.defineProperty(ArtificialStarDraftHandle.prototype, "sandboxBoost", {
  enumerable: true,
  get(this: unknown): boolean {
    return readArtificialStarSandboxBoost(this);
  },
  set(this: unknown, v: boolean) {
    const h = BaseBuildingHandle.require(this);
    setArtificialStarSandboxBoost(
      BaseBuildingHandle.requireSession(h),
      BaseBuildingHandle.idOf(h),
      v,
    );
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

function readAdvancedMinerStoreOffset(thisArg: unknown): {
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

Object.defineProperties(AdvancedMinerStoreDraftHandle.prototype, {
  maxCount: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(AdvancedMinerStoreHandle.prototype, "maxCount")?.get,
    set(this: unknown, v: number) {
      const owner = AdvancedMinerStoreHandle.ownerOf(AdvancedMinerStoreHandle.require(this));
      setAdvancedMinerStoreMaxCount(
        BaseBuildingHandle.requireSession(owner),
        BaseBuildingHandle.idOf(owner),
        v,
      );
    },
  },
  sandboxMode: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(AdvancedMinerStoreHandle.prototype, "sandboxMode")?.get,
    set(this: unknown, v: StationStoreSandboxMode) {
      const owner = AdvancedMinerStoreHandle.ownerOf(AdvancedMinerStoreHandle.require(this));
      setAdvancedMinerStoreSandboxMode(
        BaseBuildingHandle.requireSession(owner),
        BaseBuildingHandle.idOf(owner),
        v,
      );
    },
  },
  sandboxProliferator: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(AdvancedMinerStoreHandle.prototype, "sandboxProliferator")
      ?.get,
    set(this: unknown, v: number) {
      const owner = AdvancedMinerStoreHandle.ownerOf(AdvancedMinerStoreHandle.require(this));
      setAdvancedMinerStoreSandboxProliferator(
        BaseBuildingHandle.requireSession(owner),
        BaseBuildingHandle.idOf(owner),
        v,
      );
    },
  },
});

Object.freeze(AdvancedMinerStoreHandle.prototype);
Object.freeze(AdvancedMinerStoreDraftHandle.prototype);

function getAdvancedMinerStoreRead(owner: BaseBuildingHandle): Omit<StationStore, "itemId"> {
  let cached = READ_MINER_STORE_CACHE.get(owner);
  if (cached !== undefined) {
    return cached;
  }
  cached = new AdvancedMinerStoreHandle(owner) as unknown as Omit<StationStore, "itemId">;
  READ_MINER_STORE_CACHE.set(owner, cached);
  return cached;
}

function getAdvancedMinerStoreDraft(owner: BaseBuildingHandle): Omit<StationStoreDraft, "itemId"> {
  let cached = DRAFT_MINER_STORE_CACHE.get(owner);
  if (cached !== undefined) {
    return cached;
  }
  cached = new AdvancedMinerStoreDraftHandle(owner) as unknown as Omit<StationStoreDraft, "itemId">;
  DRAFT_MINER_STORE_CACHE.set(owner, cached);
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

Object.defineProperties(AdvancedMiningMachineDraftHandle.prototype, {
  miningSpeed: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(AdvancedMiningMachineReadHandle.prototype, "miningSpeed")
      ?.get,
    set(this: unknown, v: number) {
      const h = BaseBuildingHandle.require(this);
      setAdvancedMinerMiningSpeed(
        BaseBuildingHandle.requireSession(h),
        BaseBuildingHandle.idOf(h),
        v,
      );
    },
  },
  outputStackSize: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(
      AdvancedMiningMachineReadHandle.prototype,
      "outputStackSize",
    )?.get,
    set(this: unknown, v: number | undefined) {
      const h = BaseBuildingHandle.require(this);
      setAdvancedMinerOutputStackSize(
        BaseBuildingHandle.requireSession(h),
        BaseBuildingHandle.idOf(h),
        v,
      );
    },
  },
  localMode: {
    enumerable: true,
    get: Object.getOwnPropertyDescriptor(AdvancedMiningMachineReadHandle.prototype, "localMode")
      ?.get,
    set(this: unknown, v: typeof TransportMode.Storage | typeof TransportMode.Supply) {
      const h = BaseBuildingHandle.require(this);
      setAdvancedMinerLocalMode(
        BaseBuildingHandle.requireSession(h),
        BaseBuildingHandle.idOf(h),
        v,
      );
    },
  },
  storage: {
    enumerable: true,
    get(this: unknown): Omit<StationStoreDraft, "itemId"> {
      const h = BaseBuildingHandle.require(this);
      BaseBuildingHandle.requireLiveSlot(h);
      return getAdvancedMinerStoreDraft(h);
    },
  },
});

function readEjectorOrbitId(thisArg: unknown): number | undefined {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags = store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? 0;
  const orbit = (flags & BUILDING_FLAGS.EJECTOR_ORBIT_MASK) >>> BUILDING_FLAGS.EJECTOR_ORBIT_SHIFT;
  return orbit === 0 ? undefined : orbit;
}

function readEjectorAutoOrbit(thisArg: unknown): boolean {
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

Object.defineProperties(EMRailEjectorDraftHandle.prototype, {
  orbitId: {
    enumerable: true,
    get(this: unknown): number | undefined {
      return readEjectorOrbitId(this);
    },
    set(this: unknown, v: number | undefined) {
      const h = BaseBuildingHandle.require(this);
      setEjectorOrbitId(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
    },
  },
  autoOrbit: {
    enumerable: true,
    get(this: unknown): boolean {
      return readEjectorAutoOrbit(this);
    },
    set(this: unknown, v: boolean) {
      const h = BaseBuildingHandle.require(this);
      setEjectorAutoOrbit(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
    },
  },
  sandboxBoost: {
    enumerable: true,
    get(this: unknown): boolean {
      return readArtificialStarSandboxBoost(this);
    },
    set(this: unknown, v: boolean) {
      const h = BaseBuildingHandle.require(this);
      setEjectorSandboxBoost(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
    },
  },
});

Object.defineProperty(VerticalLaunchingSiloReadHandle.prototype, "sandboxBoost", {
  enumerable: true,
  get(this: unknown): boolean {
    return readArtificialStarSandboxBoost(this);
  },
});

Object.defineProperty(VerticalLaunchingSiloDraftHandle.prototype, "sandboxBoost", {
  enumerable: true,
  get(this: unknown): boolean {
    return readArtificialStarSandboxBoost(this);
  },
  set(this: unknown, v: boolean) {
    const h = BaseBuildingHandle.require(this);
    setSiloSandboxBoost(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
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

function readDistributorFilterId(thisArg: unknown): ItemId | undefined {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const filterId = store.filterId[BaseBuildingHandle.requireLiveSlot(h)] ?? 0;
  return filterId === 0 ? undefined : (filterId as ItemId);
}

function readDistributorPlayerMode(thisArg: unknown): PlayerDeliveryMode {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags =
    store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? BUILDING_FLAGS.DIST_DEFAULT_FLAGS;
  return (flags & BUILDING_FLAGS.DIST_PLAYER_MODE_MASK) as PlayerDeliveryMode;
}

function readDistributorDeliveryMode(thisArg: unknown): DistributorDeliveryMode {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags =
    store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? BUILDING_FLAGS.DIST_DEFAULT_FLAGS;
  return ((flags & BUILDING_FLAGS.DIST_MODE_MASK) >>>
    BUILDING_FLAGS.DIST_MODE_SHIFT) as DistributorDeliveryMode;
}

function readDistributorRecycleAll(thisArg: unknown): boolean {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags =
    store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? BUILDING_FLAGS.DIST_DEFAULT_FLAGS;
  return (flags & BUILDING_FLAGS.DIST_RECYCLE_ALL) !== 0;
}

function readDistributorBotAutoReplenish(thisArg: unknown): boolean {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags =
    store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? BUILDING_FLAGS.DIST_DEFAULT_FLAGS;
  return (flags & BUILDING_FLAGS.DIST_BOT_AUTO_REPLENISH) !== 0;
}

function readDistributorMaxChargePower(thisArg: unknown): number {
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

Object.defineProperties(LogisticsDistributorDraftHandle.prototype, {
  filterId: {
    enumerable: true,
    get(this: unknown): ItemId | undefined {
      return readDistributorFilterId(this);
    },
    set(this: unknown, v: ItemId | undefined) {
      const h = BaseBuildingHandle.require(this);
      setDistributorFilterId(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
    },
  },
  playerMode: {
    enumerable: true,
    get(this: unknown): PlayerDeliveryMode {
      return readDistributorPlayerMode(this);
    },
    set(this: unknown, v: PlayerDeliveryMode) {
      const h = BaseBuildingHandle.require(this);
      setDistributorPlayerMode(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
    },
  },
  distributorMode: {
    enumerable: true,
    get(this: unknown): DistributorDeliveryMode {
      return readDistributorDeliveryMode(this);
    },
    set(this: unknown, v: DistributorDeliveryMode) {
      const h = BaseBuildingHandle.require(this);
      setDistributorDeliveryMode(
        BaseBuildingHandle.requireSession(h),
        BaseBuildingHandle.idOf(h),
        v,
      );
    },
  },
  recycleAll: {
    enumerable: true,
    get(this: unknown): boolean {
      return readDistributorRecycleAll(this);
    },
    set(this: unknown, v: boolean) {
      const h = BaseBuildingHandle.require(this);
      setDistributorRecycleAll(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
    },
  },
  botAutoReplenish: {
    enumerable: true,
    get(this: unknown): boolean {
      return readDistributorBotAutoReplenish(this);
    },
    set(this: unknown, v: boolean) {
      const h = BaseBuildingHandle.require(this);
      setDistributorBotAutoReplenish(
        BaseBuildingHandle.requireSession(h),
        BaseBuildingHandle.idOf(h),
        v,
      );
    },
  },
  maxChargePower: {
    enumerable: true,
    get(this: unknown): number {
      return readDistributorMaxChargePower(this);
    },
    set(this: unknown, v: number) {
      const h = BaseBuildingHandle.require(this);
      setDistributorMaxChargePower(
        BaseBuildingHandle.requireSession(h),
        BaseBuildingHandle.idOf(h),
        v,
      );
    },
  },
});

function readTurretGroup(thisArg: unknown): number | undefined {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags = store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? 0;
  const g = (flags & BUILDING_FLAGS.TURRET_GROUP_MASK) >>> BUILDING_FLAGS.TURRET_GROUP_SHIFT;
  return g === 0 ? undefined : g;
}

function readTurretLayerPriority(
  thisArg: unknown,
  layerIndex: 0 | 1 | 2 | 3,
): TurretTargetPriority {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags = store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? 0;
  return (((flags & BUILDING_FLAGS.TURRET_VS_MASK) >>> (layerIndex * 2)) &
    0x3) as TurretTargetPriority;
}

function readJammerPhaseShift(thisArg: unknown): number {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags = store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? 0;
  const ticks = (flags & BUILDING_FLAGS.TURRET_PHASE_MASK) >>> BUILDING_FLAGS.TURRET_PHASE_SHIFT;
  return ticks % 6 === 0 ? ticks / 6 / 10 : ticks / 60;
}

Object.defineProperty(TurretReadHandle.prototype, "group", {
  enumerable: true,
  get(this: unknown): number | undefined {
    return readTurretGroup(this);
  },
});

function applyTurretGroupDraft(proto: object): void {
  Object.defineProperty(proto, "group", {
    enumerable: true,
    get(this: unknown): number | undefined {
      return readTurretGroup(this);
    },
    set(this: unknown, v: number | undefined) {
      const h = BaseBuildingHandle.require(this);
      setTurretGroup(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
    },
  });
}

function applyTurretLayerProps(
  readProto: object,
  draftProto: object,
  propName: string,
  layerIndex: 0 | 1 | 2 | 3,
): void {
  Object.defineProperty(readProto, propName, {
    enumerable: true,
    get(this: unknown): TurretTargetPriority {
      return readTurretLayerPriority(this, layerIndex);
    },
  });
  Object.defineProperty(draftProto, propName, {
    enumerable: true,
    get(this: unknown): TurretTargetPriority {
      return readTurretLayerPriority(this, layerIndex);
    },
    set(this: unknown, v: TurretTargetPriority) {
      const h = BaseBuildingHandle.require(this);
      setTurretLayerPriority(
        BaseBuildingHandle.requireSession(h),
        BaseBuildingHandle.idOf(h),
        layerIndex,
        v,
      );
    },
  });
}

function applyAmmoTurretMethod(proto: object): void {
  Object.defineProperty(proto, "resolveAmmoBelt", {
    enumerable: true,
    value(this: unknown): ConveyorBelt | undefined {
      return resolveAmmoBelt(this as AmmoTurret);
    },
  });
}

for (const [readProto, draftProto, layers, loadsAmmo] of [
  [GaussTurretReadHandle.prototype, GaussTurretDraftHandle.prototype, [0, 1], true],
  [LaserTurretReadHandle.prototype, LaserTurretDraftHandle.prototype, [0, 1], false],
  [ImplosionCannonReadHandle.prototype, ImplosionCannonDraftHandle.prototype, [0, 1], true],
  [PlasmaTurretReadHandle.prototype, PlasmaTurretDraftHandle.prototype, [2, 3], true],
  [MissileTurretReadHandle.prototype, MissileTurretDraftHandle.prototype, [0, 1, 2, 3], true],
  [JammerTowerReadHandle.prototype, JammerTowerDraftHandle.prototype, [0, 1], true],
  [SRPlasmaTurretReadHandle.prototype, SRPlasmaTurretDraftHandle.prototype, [0, 1], true],
] as readonly (readonly [object, object, readonly (0 | 1 | 2 | 3)[], boolean])[]) {
  applyTurretGroupDraft(draftProto);
  for (const layer of layers) {
    const propName =
      layer === 0
        ? "groundPriority"
        : layer === 1
          ? "lowAirPriority"
          : layer === 2
            ? "highAirPriority"
            : "spacePriority";
    applyTurretLayerProps(readProto, draftProto, propName, layer);
  }
  if (loadsAmmo) {
    applyAmmoTurretMethod(readProto);
  }
}

Object.defineProperty(JammerTowerReadHandle.prototype, "phaseShift", {
  enumerable: true,
  get(this: unknown): number {
    return readJammerPhaseShift(this);
  },
});

Object.defineProperty(JammerTowerDraftHandle.prototype, "phaseShift", {
  enumerable: true,
  get(this: unknown): number {
    return readJammerPhaseShift(this);
  },
  set(this: unknown, v: number) {
    const h = BaseBuildingHandle.require(this);
    setJammerPhaseShift(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
  },
});

function readBattleBaseBool(thisArg: unknown, bit: number): boolean {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags =
    store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? BUILDING_FLAGS.BB_DEFAULT_FLAGS;
  return (flags & bit) !== 0;
}

function readBattleBaseDronePriority(thisArg: unknown): ConstructionDronePriority {
  const h = BaseBuildingHandle.require(thisArg);
  const store = BaseBuildingHandle.storeOf(h);
  const flags =
    store.flags[BaseBuildingHandle.requireLiveSlot(h)] ?? BUILDING_FLAGS.BB_DEFAULT_FLAGS;
  return (((flags & BUILDING_FLAGS.BB_DRONE_PRIORITY_MASK) >>>
    BUILDING_FLAGS.BB_DRONE_PRIORITY_SHIFT) &
    0x3) as ConstructionDronePriority;
}

function readBattleBaseMaxChargePower(thisArg: unknown): number {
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

applyDepotDraftProps(BattlefieldAnalysisBaseDraftHandle.prototype);

Object.defineProperties(BattlefieldAnalysisBaseDraftHandle.prototype, {
  maxChargePower: {
    enumerable: true,
    get(this: unknown): number {
      return readBattleBaseMaxChargePower(this);
    },
    set(this: unknown, v: number) {
      const h = BaseBuildingHandle.require(this);
      setBattleBaseMaxChargePower(
        BaseBuildingHandle.requireSession(h),
        BaseBuildingHandle.idOf(h),
        v,
      );
    },
  },
  autoPick: {
    enumerable: true,
    get(this: unknown): boolean {
      return readBattleBaseBool(this, BUILDING_FLAGS.BB_AUTO_PICK);
    },
    set(this: unknown, v: boolean) {
      const h = BaseBuildingHandle.require(this);
      setBattleBaseBoolFlag(
        BaseBuildingHandle.requireSession(h),
        BaseBuildingHandle.idOf(h),
        BUILDING_FLAGS.BB_AUTO_PICK,
        v,
        "autoPick",
      );
    },
  },
  autoReconstruct: {
    enumerable: true,
    get(this: unknown): boolean {
      return readBattleBaseBool(this, BUILDING_FLAGS.BB_AUTO_RECONSTRUCT);
    },
    set(this: unknown, v: boolean) {
      const h = BaseBuildingHandle.require(this);
      setBattleBaseBoolFlag(
        BaseBuildingHandle.requireSession(h),
        BaseBuildingHandle.idOf(h),
        BUILDING_FLAGS.BB_AUTO_RECONSTRUCT,
        v,
        "autoReconstruct",
      );
    },
  },
  constructionDroneEnabled: {
    enumerable: true,
    get(this: unknown): boolean {
      return readBattleBaseBool(this, BUILDING_FLAGS.BB_CONSTRUCT_DRONE_ENABLED);
    },
    set(this: unknown, v: boolean) {
      const h = BaseBuildingHandle.require(this);
      setBattleBaseBoolFlag(
        BaseBuildingHandle.requireSession(h),
        BaseBuildingHandle.idOf(h),
        BUILDING_FLAGS.BB_CONSTRUCT_DRONE_ENABLED,
        v,
        "constructionDroneEnabled",
      );
    },
  },
  constructionDronePriority: {
    enumerable: true,
    get(this: unknown): ConstructionDronePriority {
      return readBattleBaseDronePriority(this);
    },
    set(this: unknown, v: ConstructionDronePriority) {
      const h = BaseBuildingHandle.require(this);
      setBattleBaseDronePriority(
        BaseBuildingHandle.requireSession(h),
        BaseBuildingHandle.idOf(h),
        v,
      );
    },
  },
  combatDroneEnabled: {
    enumerable: true,
    get(this: unknown): boolean {
      return readBattleBaseBool(this, BUILDING_FLAGS.BB_COMBAT_DRONE_ENABLED);
    },
    set(this: unknown, v: boolean) {
      const h = BaseBuildingHandle.require(this);
      setBattleBaseBoolFlag(
        BaseBuildingHandle.requireSession(h),
        BaseBuildingHandle.idOf(h),
        BUILDING_FLAGS.BB_COMBAT_DRONE_ENABLED,
        v,
        "combatDroneEnabled",
      );
    },
  },
  combatDroneAutoReplenish: {
    enumerable: true,
    get(this: unknown): boolean {
      return readBattleBaseBool(this, BUILDING_FLAGS.BB_COMBAT_DRONE_AUTO_REPLENISH);
    },
    set(this: unknown, v: boolean) {
      const h = BaseBuildingHandle.require(this);
      setBattleBaseBoolFlag(
        BaseBuildingHandle.requireSession(h),
        BaseBuildingHandle.idOf(h),
        BUILDING_FLAGS.BB_COMBAT_DRONE_AUTO_REPLENISH,
        v,
        "combatDroneAutoReplenish",
      );
    },
  },
  combatDroneIds: {
    enumerable: true,
    get(this: unknown): FixedArrayDraft<GroundCombatDroneItemId | undefined> {
      const h = BaseBuildingHandle.require(this);
      BaseBuildingHandle.requireLiveSlot(h);
      let cached = DRAFT_COMBAT_DRONE_IDS_CACHE.get(h);
      if (cached !== undefined) {
        return cached;
      }
      const store = BaseBuildingHandle.storeOf(h);
      const session = BaseBuildingHandle.requireSession(h);
      const id = BaseBuildingHandle.idOf(h);
      cached = createFixedArrayDraftProxy<GroundCombatDroneItemId | undefined>(
        BATTLE_BASE_DRONE_SLOT_COUNT,
        (index) => {
          const slot = BaseBuildingHandle.requireLiveSlot(h);
          const dIdx = store.sparseIndex[slot] ?? -1;
          const mask =
            dIdx >= 0
              ? (store.depotPool.combatDroneMask[dIdx] ?? BATTLE_BASE_DEFAULT_DRONE_MASK)
              : BATTLE_BASE_DEFAULT_DRONE_MASK;
          const code = (mask >>> (index * 2)) & 0x3;
          const itemId = BATTLE_BASE_DRONE_CODE_TO_ID[code] ?? 0;
          return itemId === 0 ? undefined : (itemId as GroundCombatDroneItemId);
        },
        (index, value) => {
          setBattleBaseCombatDroneId(session, id, index, value);
        },
        () => {
          BaseBuildingHandle.requireLiveSlot(h);
        },
        () => {
          session.assertOpen();
          BaseBuildingHandle.requireLiveSlot(h);
        },
      );
      DRAFT_COMBAT_DRONE_IDS_CACHE.set(h, cached);
      return cached;
    },
  },
});

function readHoloBeaconCommentColors(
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

function buildHoloBeaconDescriptors(writable: boolean): PropertyDescriptorMap {
  const make = <T>(
    read: (store: FactoryStore, hIdx: number) => T,
    write: (session: EditSession, id: number, v: T) => void,
  ): PropertyDescriptor => {
    const desc: PropertyDescriptor = {
      enumerable: true,
      get(this: unknown): T {
        const h = BaseBuildingHandle.require(this);
        const store = BaseBuildingHandle.storeOf(h);
        const slot = BaseBuildingHandle.requireLiveSlot(h);
        return read(store, store.sparseIndex[slot] ?? -1);
      },
    };
    if (writable) {
      desc.set = function (this: unknown, v: T) {
        const h = BaseBuildingHandle.require(this);
        write(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
      };
    }
    return desc;
  };

  return {
    color: make(
      (store, hIdx) =>
        hIdx >= 0
          ? (store.holoBeaconPool.color[hIdx] ?? HOLO_BEACON_DEFAULT_COLOR)
          : HOLO_BEACON_DEFAULT_COLOR,
      setHoloBeaconColor,
    ),
    height: make(
      (store, hIdx) =>
        (hIdx >= 0
          ? (store.holoBeaconPool.heightCm[hIdx] ?? HOLO_BEACON_DEFAULT_HEIGHT_CM)
          : HOLO_BEACON_DEFAULT_HEIGHT_CM) / 100,
      setHoloBeaconHeight,
    ),
    radius: make(
      (store, hIdx) =>
        (hIdx >= 0
          ? (store.holoBeaconPool.radiusCm[hIdx] ?? HOLO_BEACON_DEFAULT_RADIUS_CM)
          : HOLO_BEACON_DEFAULT_RADIUS_CM) / 100,
      setHoloBeaconRadius,
    ),
    visibility: make(
      (store, hIdx) =>
        (hIdx >= 0
          ? (store.holoBeaconPool.visibility[hIdx] ?? HOLO_BEACON_DEFAULT_VISIBILITY)
          : HOLO_BEACON_DEFAULT_VISIBILITY) as HoloBeaconVisibility,
      setHoloBeaconVisibility,
    ),
    detailLevel: make(
      (store, hIdx) =>
        (hIdx >= 0
          ? (store.holoBeaconPool.detailLevel[hIdx] ?? HOLO_BEACON_DEFAULT_DETAIL_LEVEL)
          : HOLO_BEACON_DEFAULT_DETAIL_LEVEL) as HoloBeaconDetailLevel,
      setHoloBeaconDetailLevel,
    ),
    iconId: make((store, hIdx) => {
      const raw = hIdx >= 0 ? (store.holoBeaconPool.iconId[hIdx] ?? 0) : 0;
      return raw === 0 ? undefined : (raw as SignalIconId);
    }, setHoloBeaconIconId),
    digitalSignalChannel: make(
      (store, hIdx) => (hIdx >= 0 ? (store.holoBeaconPool.digitalSignalChannel[hIdx] ?? 0) : 0),
      setHoloBeaconDigitalSignalChannel,
    ),
    attractDarkFogRelay: make(
      (store, hIdx) =>
        hIdx >= 0 ? (store.holoBeaconPool.attractDarkFogRelay[hIdx] ?? 0) !== 0 : false,
      setHoloBeaconAttractDarkFogRelay,
    ),
    word: make(
      (store, hIdx) => (hIdx >= 0 ? (store.holoBeaconPool.word[hIdx] ?? "") : ""),
      setHoloBeaconWord,
    ),
    tags: make(
      (store, hIdx) =>
        hIdx >= 0 ? Object.freeze([...(store.holoBeaconPool.tags[hIdx] ?? [])]) : Object.freeze([]),
      setHoloBeaconTags,
    ),
    name: make(
      (store, hIdx) => (hIdx >= 0 ? (store.holoBeaconPool.name[hIdx] ?? "") : ""),
      setHoloBeaconName,
    ),
    comment: make(
      (store, hIdx) => (hIdx >= 0 ? (store.holoBeaconPool.comment[hIdx] ?? "") : ""),
      setHoloBeaconComment,
    ),
    commentColors: make(readHoloBeaconCommentColors, setHoloBeaconCommentColors),
  };
}

Object.defineProperties(HoloBeaconReadHandle.prototype, buildHoloBeaconDescriptors(false));
Object.defineProperties(HoloBeaconDraftHandle.prototype, buildHoloBeaconDescriptors(true));

type BuildingHandleCtor = new (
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

const DRAFT_CTORS: Readonly<Record<BuildingKind, BuildingHandleCtor>> = Object.freeze({
  [BuildingKind.ConveyorBelt]: ConveyorBeltDraftHandle,
  [BuildingKind.Sorter]: SorterDraftHandle,
  [BuildingKind.Splitter]: SplitterDraftHandle,
  [BuildingKind.TrafficMonitor]: TrafficMonitorDraftHandle,
  [BuildingKind.SprayCoater]: SprayCoaterReadHandle,
  [BuildingKind.Fractionator]: FractionatorReadHandle,
  [BuildingKind.AssemblingMachine]: AssemblingMachineDraftHandle,
  [BuildingKind.Smelter]: SmelterDraftHandle,
  [BuildingKind.ChemicalPlant]: ChemicalPlantDraftHandle,
  [BuildingKind.OilRefinery]: OilRefineryDraftHandle,
  [BuildingKind.MiniatureParticleCollider]: MiniatureParticleColliderDraftHandle,
  [BuildingKind.Lab]: LabDraftHandle,
  [BuildingKind.TeslaTower]: TeslaTowerReadHandle,
  [BuildingKind.WirelessPowerTower]: WirelessPowerTowerReadHandle,
  [BuildingKind.SatelliteSubstation]: SatelliteSubstationReadHandle,
  [BuildingKind.WindTurbine]: WindTurbineReadHandle,
  [BuildingKind.ThermalPowerPlant]: ThermalPowerPlantReadHandle,
  [BuildingKind.SolarPanel]: SolarPanelReadHandle,
  [BuildingKind.Accumulator]: AccumulatorReadHandle,
  [BuildingKind.RayReceiver]: RayReceiverDraftHandle,
  [BuildingKind.EnergyExchanger]: EnergyExchangerDraftHandle,
  [BuildingKind.ArtificialStar]: ArtificialStarDraftHandle,
  [BuildingKind.MiniFusionPowerPlant]: MiniFusionPowerPlantReadHandle,
  [BuildingKind.GeothermalPowerStation]: GeothermalPowerStationReadHandle,
  [BuildingKind.DepotMkI]: DepotMkIDraftHandle,
  [BuildingKind.DepotMkII]: DepotMkIIDraftHandle,
  [BuildingKind.StorageTank]: StorageTankDraftHandle,
  [BuildingKind.PlanetaryLogisticsStation]: PlanetaryLogisticsStationDraftHandle,
  [BuildingKind.InterstellarLogisticsStation]: InterstellarLogisticsStationDraftHandle,
  [BuildingKind.MiningMachine]: MiningMachineReadHandle,
  [BuildingKind.WaterPump]: WaterPumpReadHandle,
  [BuildingKind.OilExtractor]: OilExtractorReadHandle,
  [BuildingKind.AdvancedMiningMachine]: AdvancedMiningMachineDraftHandle,
  [BuildingKind.EMRailEjector]: EMRailEjectorDraftHandle,
  [BuildingKind.VerticalLaunchingSilo]: VerticalLaunchingSiloDraftHandle,
  [BuildingKind.AutomaticPiler]: AutomaticPilerReadHandle,
  [BuildingKind.LogisticsDistributor]: LogisticsDistributorDraftHandle,
  [BuildingKind.GaussTurret]: GaussTurretDraftHandle,
  [BuildingKind.LaserTurret]: LaserTurretDraftHandle,
  [BuildingKind.ImplosionCannon]: ImplosionCannonDraftHandle,
  [BuildingKind.PlasmaTurret]: PlasmaTurretDraftHandle,
  [BuildingKind.MissileTurret]: MissileTurretDraftHandle,
  [BuildingKind.JammerTower]: JammerTowerDraftHandle,
  [BuildingKind.SignalTower]: SignalTowerReadHandle,
  [BuildingKind.PlanetaryShieldGenerator]: PlanetaryShieldGeneratorReadHandle,
  [BuildingKind.BattlefieldAnalysisBase]: BattlefieldAnalysisBaseDraftHandle,
  [BuildingKind.SRPlasmaTurret]: SRPlasmaTurretDraftHandle,
  [BuildingKind.HoloBeacon]: HoloBeaconDraftHandle,
});

/**
 * Freeze all handle prototypes upfront so consumers cannot monkey-patch getters, setters,
 * or brand-checked methods on any read or draft building handle.
 */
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
  ...Object.values(DRAFT_CTORS).map((c) => c.prototype),
]) {
  Object.freeze(proto);
}

function getReadHandle(viewBinding: FactoryViewBinding, buildingId: number): AnyBuilding {
  const store = viewBinding.store;
  const slot = requireSlot(store, buildingId);
  const gen = store.slotGen[slot] ?? 0;
  let cache = VIEW_READ_HANDLE_CACHE.get(viewBinding);
  if (cache === undefined) {
    cache = new Map();
    VIEW_READ_HANDLE_CACHE.set(viewBinding, cache);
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

function requireEndpointMeta(
  endpoint: unknown,
  store: FactoryStore,
):
  | { readonly kind: "port"; readonly owner: BaseBuildingHandle; readonly index: number }
  | { readonly kind: "slot"; readonly owner: BaseBuildingHandle; readonly index: number }
  | { readonly kind: "sorter"; readonly owner: BaseBuildingHandle; readonly end: "in" | "out" } {
  const pHandle = PortHandle.from(endpoint);
  if (pHandle !== undefined) {
    const owner = PortHandle.ownerOf(pHandle);
    if (BaseBuildingHandle.storeOf(owner) !== store) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_ARGUMENT,
        "Port handle does not belong to this factory.",
      );
    }
    BaseBuildingHandle.requireLiveSlot(owner);
    return { kind: "port", owner, index: PortHandle.indexOf(pHandle) };
  }
  const sHandle = SlotHandle.from(endpoint);
  if (sHandle !== undefined) {
    const owner = SlotHandle.ownerOf(sHandle);
    if (BaseBuildingHandle.storeOf(owner) !== store) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_ARGUMENT,
        "Slot handle does not belong to this factory.",
      );
    }
    BaseBuildingHandle.requireLiveSlot(owner);
    return { kind: "slot", owner, index: SlotHandle.indexOf(sHandle) };
  }
  const seHandle = SorterEndpointHandle.from(endpoint);
  if (seHandle !== undefined) {
    const owner = SorterEndpointHandle.ownerOf(seHandle);
    if (BaseBuildingHandle.storeOf(owner) !== store) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_ARGUMENT,
        "Sorter endpoint does not belong to this factory.",
      );
    }
    BaseBuildingHandle.requireLiveSlot(owner);
    return { kind: "sorter", owner, end: SorterEndpointHandle.endOf(seHandle) };
  }
  throw new FactoryError(
    FactoryErrorCode.INVALID_ARGUMENT,
    "Expected a valid Port, Slot, or SorterEndpoint handle.",
  );
}

/**
 * Constructs the scoped `FactoryDraft` object passed into an `editFactory` callback.
 *
 * Every mutation checks `session.assertOpen()` and validates cross-factory handle ownership
 * via `requireSameStoreBuilding` / `requireEndpointMeta` before delegating to the SoA engine.
 * Newly added IDs are tracked in `addedIds` so rollback on callback failure can permanently
 * invalidate any draft/read handles that escaped the callback.
 */
function createDraftWrapper(
  viewBinding: FactoryViewBinding,
  session: EditSession,
  addedIds: number[],
  draftHandleCache: Map<number, AnyBuildingDraft>,
): FactoryDraft {
  const store = session.store;

  const getDraftHandle = (id: number, kind: BuildingKind, gen: number): AnyBuildingDraft => {
    const cached = draftHandleCache.get(id);
    if (cached !== undefined) {
      const cachedBase = BaseBuildingHandle.from(cached);
      if (
        cachedBase !== undefined &&
        BaseBuildingHandle.genOf(cachedBase) === gen &&
        !BaseBuildingHandle.isRolledBack(cachedBase)
      ) {
        return cached;
      }
    }
    const Ctor = DRAFT_CTORS[kind];
    const draftHandle = new Ctor(
      viewBinding,
      id,
      kind,
      gen,
      session,
    ) as unknown as AnyBuildingDraft;
    draftHandleCache.set(id, draftHandle);
    return draftHandle;
  };

  const getDraftHandleBySlot = (slot: number): AnyBuildingDraft => {
    const id = store.buildingId[slot] ?? 0;
    const kind = CODE_TO_KIND[store.kind[slot] ?? 0] ?? BuildingKind.ConveyorBelt;
    const gen = store.slotGen[slot] ?? 0;
    return getDraftHandle(id, kind, gen);
  };

  const buildingsDraftObj: Record<string, unknown> = {
    get(id: number): AnyBuildingDraft | undefined {
      const slot = slotOf(store, id);
      return slot >= 0 ? getDraftHandleBySlot(slot) : undefined;
    },

    has(id: number): boolean {
      return slotOf(store, id) >= 0;
    },

    *[Symbol.iterator](): IterableIterator<AnyBuildingDraft> {
      for (let i = 0; i < store.count; i += 1) {
        yield getDraftHandleBySlot(i);
      }
    },

    add(options: BuildingInitOptions): AnyBuildingDraft {
      session.assertOpen();
      const result = session.add(options);
      addedIds.push(result.id);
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
        const handle = requireSameStoreBuilding(building, store, true);
        if (BaseBuildingHandle.isRemoved(handle)) {
          return false;
        }
        id = BaseBuildingHandle.idOf(handle);
      }
      const slot = slotOf(store, id);
      if (slot < 0) {
        return false;
      }
      return session.remove(id);
    },

    connect(a: unknown, b: unknown, offset = 0): void {
      session.assertOpen();
      if (PortHandle.from(a) !== undefined) {
        const ep = requireEndpointMeta(a, store);
        const target = requireSameStoreBuilding(b, store);
        if (ep.kind !== "port" || BaseBuildingHandle.kindOf(target) !== BuildingKind.ConveyorBelt) {
          throw new FactoryError(
            FactoryErrorCode.INVALID_ARGUMENT,
            "Port output must connect to a conveyor belt.",
          );
        }
        connectPortToBelt(
          session,
          BaseBuildingHandle.idOf(ep.owner),
          ep.index,
          BaseBuildingHandle.idOf(target),
        );
        return;
      }
      if (SlotHandle.from(a) !== undefined) {
        const ep = requireEndpointMeta(a, store);
        const target = requireSameStoreBuilding(b, store);
        if (ep.kind !== "slot" || BaseBuildingHandle.kindOf(target) !== BuildingKind.Sorter) {
          throw new FactoryError(
            FactoryErrorCode.INVALID_ARGUMENT,
            "Facility slot must connect to a sorter.",
          );
        }
        connectSlotToSorter(
          session,
          BaseBuildingHandle.idOf(ep.owner),
          ep.index,
          BaseBuildingHandle.idOf(target),
        );
        return;
      }

      const source = requireSameStoreBuilding(a, store);
      const sourceKind = BaseBuildingHandle.kindOf(source);
      const sourceId = BaseBuildingHandle.idOf(source);
      if (PortHandle.from(b) !== undefined) {
        const ep = requireEndpointMeta(b, store);
        if (ep.kind !== "port" || sourceKind !== BuildingKind.ConveyorBelt) {
          throw new FactoryError(
            FactoryErrorCode.INVALID_ARGUMENT,
            "Only a conveyor belt can connect into a port.",
          );
        }
        connectBeltToPort(session, sourceId, BaseBuildingHandle.idOf(ep.owner), ep.index);
        return;
      }
      if (SlotHandle.from(b) !== undefined) {
        const ep = requireEndpointMeta(b, store);
        if (ep.kind !== "slot" || sourceKind !== BuildingKind.Sorter) {
          throw new FactoryError(
            FactoryErrorCode.INVALID_ARGUMENT,
            "Only a sorter can connect into a facility slot.",
          );
        }
        connectSorterToSlot(session, sourceId, BaseBuildingHandle.idOf(ep.owner), ep.index);
        return;
      }

      const target = requireSameStoreBuilding(b, store);
      const targetKind = BaseBuildingHandle.kindOf(target);
      const targetId = BaseBuildingHandle.idOf(target);
      if (sourceKind === BuildingKind.ConveyorBelt && targetKind === BuildingKind.ConveyorBelt) {
        connectBeltToBelt(session, sourceId, targetId);
        return;
      }
      if (sourceKind === BuildingKind.ConveyorBelt && targetKind === BuildingKind.Sorter) {
        connectBeltToSorter(session, sourceId, targetId, offset);
        return;
      }
      if (sourceKind === BuildingKind.Sorter && targetKind === BuildingKind.ConveyorBelt) {
        connectSorterToBelt(session, sourceId, targetId, offset);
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
          disconnectPortEndpoint(session, BaseBuildingHandle.idOf(ep.owner), ep.index);
          return;
        }
        if (ep.kind === "slot") {
          disconnectSlotEndpoint(session, BaseBuildingHandle.idOf(ep.owner), ep.index);
          return;
        }
        disconnectSorterEndpoint(session, BaseBuildingHandle.idOf(ep.owner), ep.end);
        return;
      }

      if (PortHandle.from(a) !== undefined) {
        const ep = requireEndpointMeta(a, store);
        const target = requireSameStoreBuilding(b, store);
        if (ep.kind !== "port" || BaseBuildingHandle.kindOf(target) !== BuildingKind.ConveyorBelt) {
          throw new FactoryError(
            FactoryErrorCode.INVALID_ARGUMENT,
            "Port disconnect pair requires a conveyor belt target.",
          );
        }
        disconnectPortToBelt(
          session,
          BaseBuildingHandle.idOf(ep.owner),
          ep.index,
          BaseBuildingHandle.idOf(target),
        );
        return;
      }
      if (SlotHandle.from(a) !== undefined) {
        const ep = requireEndpointMeta(a, store);
        const target = requireSameStoreBuilding(b, store);
        if (ep.kind !== "slot" || BaseBuildingHandle.kindOf(target) !== BuildingKind.Sorter) {
          throw new FactoryError(
            FactoryErrorCode.INVALID_ARGUMENT,
            "Slot disconnect pair requires a sorter target.",
          );
        }
        disconnectSlotToSorter(
          session,
          BaseBuildingHandle.idOf(ep.owner),
          ep.index,
          BaseBuildingHandle.idOf(target),
        );
        return;
      }

      const source = requireSameStoreBuilding(a, store);
      const sourceKind = BaseBuildingHandle.kindOf(source);
      const sourceId = BaseBuildingHandle.idOf(source);
      if (PortHandle.from(b) !== undefined) {
        const ep = requireEndpointMeta(b, store);
        if (ep.kind !== "port" || sourceKind !== BuildingKind.ConveyorBelt) {
          throw new FactoryError(
            FactoryErrorCode.INVALID_ARGUMENT,
            "Belt-to-port disconnect pair requires a conveyor belt source.",
          );
        }
        disconnectBeltToPort(session, sourceId, BaseBuildingHandle.idOf(ep.owner), ep.index);
        return;
      }
      if (SlotHandle.from(b) !== undefined) {
        const ep = requireEndpointMeta(b, store);
        if (ep.kind !== "slot" || sourceKind !== BuildingKind.Sorter) {
          throw new FactoryError(
            FactoryErrorCode.INVALID_ARGUMENT,
            "Sorter-to-slot disconnect pair requires a sorter source.",
          );
        }
        disconnectSorterToSlot(session, sourceId, BaseBuildingHandle.idOf(ep.owner), ep.index);
        return;
      }

      const target = requireSameStoreBuilding(b, store);
      const targetKind = BaseBuildingHandle.kindOf(target);
      const targetId = BaseBuildingHandle.idOf(target);
      if (sourceKind === BuildingKind.ConveyorBelt && targetKind === BuildingKind.ConveyorBelt) {
        disconnectBeltToBelt(session, sourceId, targetId);
        return;
      }
      if (sourceKind === BuildingKind.ConveyorBelt && targetKind === BuildingKind.Sorter) {
        disconnectBeltToSorter(session, sourceId, targetId);
        return;
      }
      if (sourceKind === BuildingKind.Sorter && targetKind === BuildingKind.ConveyorBelt) {
        disconnectSorterToBelt(session, sourceId, targetId);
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
        const handle = requireSameStoreBuilding(building, store, true);
        if (BaseBuildingHandle.isRemoved(handle)) {
          return;
        }
        id = BaseBuildingHandle.idOf(handle);
      }
      disconnectAllConnections(session, id);
    },

    reverse(target: ConveyorBelt | Sorter): void {
      session.assertOpen();
      const handle = requireSameStoreBuilding(target, store);
      const kind = BaseBuildingHandle.kindOf(handle);
      if (kind === BuildingKind.ConveyorBelt) {
        reverseBeltChain(session, BaseBuildingHandle.idOf(handle));
        return;
      }
      if (kind === BuildingKind.Sorter) {
        reverseSorter(session, BaseBuildingHandle.idOf(handle));
        return;
      }
      throw new FactoryError(
        FactoryErrorCode.INVALID_ARGUMENT,
        "Only conveyor belts and sorters support in-place reversal.",
      );
    },

    stack(top: unknown, bottom: unknown): void {
      session.assertOpen();
      const topHandle = requireSameStoreBuilding(top, store);
      const bottomHandle = requireSameStoreBuilding(bottom, store);
      stackBuildings(
        session,
        BaseBuildingHandle.idOf(topHandle),
        BaseBuildingHandle.idOf(bottomHandle),
      );
    },

    unstack(building: CanStack): void {
      session.assertOpen();
      const handle = requireSameStoreBuilding(building, store);
      const kind = BaseBuildingHandle.kindOf(handle);
      if (
        kind !== BuildingKind.Splitter &&
        kind !== BuildingKind.Lab &&
        kind !== BuildingKind.DepotMkI &&
        kind !== BuildingKind.DepotMkII &&
        kind !== BuildingKind.StorageTank &&
        kind !== BuildingKind.AutomaticPiler &&
        kind !== BuildingKind.LogisticsDistributor &&
        kind !== BuildingKind.BattlefieldAnalysisBase
      ) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_ARGUMENT,
          "Building kind does not support stacking.",
        );
      }
      unstackBuilding(session, BaseBuildingHandle.idOf(handle));
    },
  };

  Object.defineProperty(buildingsDraftObj, "size", {
    enumerable: true,
    get: (): number => store.count,
  });
  Object.freeze(buildingsDraftObj);
  const buildingsDraft = buildingsDraftObj as unknown as BuildingDraftCollection;

  const draft: FactoryDraft = Object.freeze({
    buildings: buildingsDraft,

    merge(source: FactoryView, options?: FactoryMergeOptions): FactoryMergeResult {
      session.assertOpen();
      const sourceBinding = requireFactoryViewBinding(source, "source");
      const entries = mergeIntoDraft(session, sourceBinding, options);
      const mapped = new Map<number, AnyBuildingDraft>();
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i]!;
        addedIds.push(entry.targetId);
        const slot = slotOf(store, entry.targetId);
        if (slot >= 0) {
          mapped.set(entry.sourceId, getDraftHandleBySlot(slot));
        }
      }
      return Object.freeze({ buildings: mapped });
    },
  });

  return draft;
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
    get: (): number => (binding.isFiltered ? binding.collectSlots().length : store.count),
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

/** Returns a zero-copy filtered ROI view over `source` retaining only buildings matched by `selector`. */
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
 * Executes an atomic editing session on `factory` and returns the callback return value.
 *
 * On commit, evicts removed building IDs from the root view's read-handle cache so stale
 * handles are not retained. On throw, `runEditWithResult` rolls back the `FactoryStore`
 * via the recorded inverse patch and this wrapper marks every handle created during the
 * aborted transaction as rolled back so lingering references fail deterministically.
 */
export function editFactory<T>(factory: Factory, fn: (draft: FactoryDraft) => T): T {
  const store = requireFactoryStore(factory);
  const rootBinding = ROOT_FACTORY_VIEW.get(factory);
  if (rootBinding === undefined) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Expected a valid Factory instance.");
  }
  if (typeof fn !== "function") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Edit callback must be a function.");
  }
  const addedIds: number[] = [];
  const draftHandleCache = new Map<number, AnyBuildingDraft>();
  let removedIds: readonly number[] = [];
  try {
    const { result } = runEditWithResult(store, (session) => {
      removedIds = session.removedIds;
      const draft = createDraftWrapper(rootBinding, session, addedIds, draftHandleCache);
      return fn(draft);
    });
    if (removedIds.length > 0) {
      const readCache = VIEW_READ_HANDLE_CACHE.get(rootBinding);
      if (readCache !== undefined) {
        for (let i = 0; i < removedIds.length; i += 1) {
          const id = removedIds[i];
          if (id !== undefined && slotOf(store, id) < 0) {
            readCache.delete(id);
          }
        }
      }
    }
    return result;
  } catch (error) {
    const readCache = VIEW_READ_HANDLE_CACHE.get(rootBinding);
    for (let i = 0; i < addedIds.length; i += 1) {
      const addedId = addedIds[i];
      if (addedId === undefined) continue;
      const draftHandle = draftHandleCache.get(addedId);
      if (draftHandle !== undefined) {
        const h = BaseBuildingHandle.from(draftHandle);
        if (h !== undefined) {
          BaseBuildingHandle.markRolledBack(h);
        }
      }
      const readHandle = readCache?.get(addedId);
      if (readHandle !== undefined) {
        const rh = BaseBuildingHandle.from(readHandle);
        if (rh !== undefined) {
          BaseBuildingHandle.markRolledBack(rh);
        }
        readCache?.delete(addedId);
      }
    }
    throw error;
  }
}

function assertNotEditing(store: FactoryStore, apiName: string): void {
  if (store.activeEdit !== null) {
    throw new FactoryError(
      FactoryErrorCode.EDIT_ACTIVE,
      `Cannot call ${apiName}() while an editFactory() transaction is active on this factory.`,
    );
  }
}

/** Creates an independent deep copy of `source` (either a full {@link Factory} or a filtered {@link FactoryView}). */
export function cloneFactory(source: FactoryView): Factory {
  const binding = requireFactoryViewBinding(source, "source");
  assertNotEditing(binding.store, "cloneFactory");
  return wrapFactoryStore(cloneFactoryStoreView(binding));
}

/** Encodes a {@link Factory} or {@link FactoryView} into uncompressed v1 binary format (`"DSPW"` + CRC32). */
export function encodeFactorySnapshot(factory: FactoryView): Uint8Array {
  const binding = requireFactoryViewBinding(factory, "factory");
  assertNotEditing(binding.store, "encodeFactory");
  return encodeFactoryStoreV1(binding.isFiltered ? cloneFactoryStoreView(binding) : binding.store);
}

/** Decodes an independent {@link Factory} from uncompressed v1 binary bytes. */
export function decodeFactorySnapshot(bytes: Uint8Array): Factory {
  return wrapFactoryStore(decodeFactoryStoreV1(bytes));
}

/** Projects a {@link Factory} or {@link FactoryView} into a native DSP blueprint. */
export function projectFactoryToBlueprint(factory: FactoryView, options?: BlueprintExportOptions) {
  const binding = requireFactoryViewBinding(factory, "factory");
  assertNotEditing(binding.store, "factoryToBlueprint");
  return factoryStoreToBlueprint(binding, options);
}

/** Projects a decoded native DSP blueprint into a new {@link Factory}. */
export function projectBlueprintToFactory(
  blueprint: Parameters<typeof blueprintToFactoryStore>[0],
): Factory {
  return wrapFactoryStore(blueprintToFactoryStore(blueprint));
}
