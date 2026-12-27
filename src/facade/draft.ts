/**
 * Mutable draft handle subclasses, `editFactory` transaction wrapper, and validation wiring
 * for `@dspws/core`.
 *
 * Kept separate from `./read.js` so read-only consumers, binary snapshot decoders, and
 * diagnostics workers never bundle draft validators, connection mutators, or stacking logic.
 */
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
} from "../buildings/connections.js";
import { stackBuildings, unstackBuilding } from "../buildings/stacking.js";
import {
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
} from "../buildings/validators.js";
import type {
  BuildingItemId,
  GroundCombatDroneItemId,
  ItemId,
  LabRecipeId,
  SignalIconId,
  ToneId,
} from "../catalog.js";
import type {
  AnyBuildingDraft,
  Building,
  BuildingDraftCollection,
  BuildingInitOptions,
  CanStack,
  ConstructionDronePriority,
  ConveyorBelt,
  ConveyorBeltSignal,
  DistributorDeliveryMode,
  EnergyExchangerMode,
  Factory,
  FactoryDraft,
  FactoryMergeOptions,
  FactoryMergeResult,
  FactoryView,
  FixedArrayDraft,
  HoloBeaconDetailLevel,
  HoloBeaconVisibility,
  PlayerDeliveryMode,
  Port,
  RayReceiverMode,
  Sorter,
  StationStoreDraft,
  StationStoreSandboxMode,
  TrafficMonitorComparison,
  TrafficMonitorSandboxMode,
  TrafficMonitorSoundFalloff,
  TrafficMonitorTrigger,
  TransportMode,
  TurretTargetPriority,
} from "../contracts.js";
import { type EditSession, runEditWithResult } from "../engine/edit-patch.js";
import { FactoryError, FactoryErrorCode } from "../engine/error.js";
import {
  BATTLE_BASE_DEFAULT_DRONE_MASK,
  BATTLE_BASE_DRONE_CODE_TO_ID,
  BATTLE_BASE_DRONE_SLOT_COUNT,
  BUILDING_FLAGS,
  BuildingKind,
  CODE_TO_KIND,
  type FactoryStore,
  HOLO_BEACON_DEFAULT_COLOR,
  HOLO_BEACON_DEFAULT_DETAIL_LEVEL,
  HOLO_BEACON_DEFAULT_HEIGHT_CM,
  HOLO_BEACON_DEFAULT_RADIUS_CM,
  HOLO_BEACON_DEFAULT_VISIBILITY,
  STATION_PORT_STRIDE,
  STATION_STORAGE_STRIDE,
  slotOf,
} from "../engine/factory-store.js";
import { mergeIntoDraft } from "../engine/merge.js";
import { type FactoryViewBinding, requireFactoryViewBinding } from "../engine/view.js";
import {
  AccumulatorReadHandle,
  AdvancedMinerStoreHandle,
  AdvancedMiningMachineReadHandle,
  ArtificialStarReadHandle,
  AssemblingMachineReadHandle,
  AutomaticPilerReadHandle,
  BaseBuildingHandle,
  BattlefieldAnalysisBaseReadHandle,
  type BuildingHandleCtor,
  ChemicalPlantReadHandle,
  ConveyorBeltReadHandle,
  DepotMkIIReadHandle,
  DepotMkIReadHandle,
  EMRailEjectorReadHandle,
  EnergyExchangerReadHandle,
  FractionatorReadHandle,
  GaussTurretReadHandle,
  GeothermalPowerStationReadHandle,
  HoloBeaconReadHandle,
  ImplosionCannonReadHandle,
  InterstellarLogisticsStationReadHandle,
  JammerTowerReadHandle,
  LabReadHandle,
  LaserTurretReadHandle,
  LogisticsDistributorReadHandle,
  LogisticsStationReadHandle,
  MiniatureParticleColliderReadHandle,
  MiniFusionPowerPlantReadHandle,
  MiningMachineReadHandle,
  MissileTurretReadHandle,
  OilExtractorReadHandle,
  OilRefineryReadHandle,
  PlanetaryLogisticsStationReadHandle,
  PlanetaryShieldGeneratorReadHandle,
  PlasmaTurretReadHandle,
  PortHandle,
  RayReceiverReadHandle,
  readArtificialStarSandboxBoost,
  readBattleBaseBool,
  readBattleBaseDronePriority,
  readBattleBaseMaxChargePower,
  readDepotBannedCount,
  readDistributorBotAutoReplenish,
  readDistributorDeliveryMode,
  readDistributorFilterId,
  readDistributorMaxChargePower,
  readDistributorPlayerMode,
  readDistributorRecycleAll,
  readEjectorAutoOrbit,
  readEjectorOrbitId,
  readEnergyExchangerMode,
  readForceAcceleration,
  readHoloBeaconCommentColors,
  readItemId,
  readJammerPhaseShift,
  readMonitorPeriodSeconds,
  readMonitorSoundFalloff,
  readMonitorSoundLengthSeconds,
  readMonitorTargetItemsPerMinute,
  readRayReceiverMode,
  readRecipeId,
  readSplitterPriorityPort,
  readTurretGroup,
  requireSameStoreBuilding,
  SatelliteSubstationReadHandle,
  SignalTowerReadHandle,
  SlotHandle,
  SmelterReadHandle,
  SolarPanelReadHandle,
  SorterEndpointHandle,
  SorterReadHandle,
  SplitterReadHandle,
  SprayCoaterReadHandle,
  SRPlasmaTurretReadHandle,
  StationStoreHandle,
  StorageTankReadHandle,
  TeslaTowerReadHandle,
  ThermalPowerPlantReadHandle,
  TrafficMonitorReadHandle,
  VerticalLaunchingSiloReadHandle,
  WaterPumpReadHandle,
  WindTurbineReadHandle,
  WirelessPowerTowerReadHandle,
} from "./read.js";
import { ROOT_FACTORY_VIEW, requireFactoryStore, VIEW_READ_HANDLE_CACHE } from "./registry.js";

const DRAFT_STATION_STORAGE_CACHE = new WeakMap<BaseBuildingHandle, readonly StationStoreDraft[]>();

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
  // Real `Array` target satisfies ES Proxy invariant that `length` stays writable and non-configurable.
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

class ConveyorBeltDraftHandle extends ConveyorBeltReadHandle {}
class SorterDraftHandle extends SorterReadHandle {}
class SplitterDraftHandle extends SplitterReadHandle {}
class TrafficMonitorDraftHandle extends TrafficMonitorReadHandle {}
class AssemblingMachineDraftHandle extends AssemblingMachineReadHandle {}
class SmelterDraftHandle extends SmelterReadHandle {}
class ChemicalPlantDraftHandle extends ChemicalPlantReadHandle {}
class OilRefineryDraftHandle extends OilRefineryReadHandle {}
class MiniatureParticleColliderDraftHandle extends MiniatureParticleColliderReadHandle {}
class LabDraftHandle extends LabReadHandle {}
class RayReceiverDraftHandle extends RayReceiverReadHandle {}
class EnergyExchangerDraftHandle extends EnergyExchangerReadHandle {}
class ArtificialStarDraftHandle extends ArtificialStarReadHandle {}
class DepotMkIDraftHandle extends DepotMkIReadHandle {}
class DepotMkIIDraftHandle extends DepotMkIIReadHandle {}
class StorageTankDraftHandle extends StorageTankReadHandle {}
class StationStoreDraftHandle extends StationStoreHandle {}
class PlanetaryLogisticsStationDraftHandle extends PlanetaryLogisticsStationReadHandle {}
class InterstellarLogisticsStationDraftHandle extends InterstellarLogisticsStationReadHandle {}
class AdvancedMinerStoreDraftHandle extends AdvancedMinerStoreHandle {}
class AdvancedMiningMachineDraftHandle extends AdvancedMiningMachineReadHandle {}
class EMRailEjectorDraftHandle extends EMRailEjectorReadHandle {}
class VerticalLaunchingSiloDraftHandle extends VerticalLaunchingSiloReadHandle {}
class LogisticsDistributorDraftHandle extends LogisticsDistributorReadHandle {}
class GaussTurretDraftHandle extends GaussTurretReadHandle {}
class LaserTurretDraftHandle extends LaserTurretReadHandle {}
class ImplosionCannonDraftHandle extends ImplosionCannonReadHandle {}
class PlasmaTurretDraftHandle extends PlasmaTurretReadHandle {}
class MissileTurretDraftHandle extends MissileTurretReadHandle {}
class JammerTowerDraftHandle extends JammerTowerReadHandle {}
class SRPlasmaTurretDraftHandle extends SRPlasmaTurretReadHandle {}
class BattlefieldAnalysisBaseDraftHandle extends BattlefieldAnalysisBaseReadHandle {}
class HoloBeaconDraftHandle extends HoloBeaconReadHandle {}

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

Object.defineProperties(TrafficMonitorDraftHandle.prototype, buildTrafficMonitorDescriptors(true));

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

Object.freeze(StationStoreDraftHandle.prototype);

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

Object.freeze(AdvancedMinerStoreDraftHandle.prototype);

function getAdvancedMinerStoreDraft(owner: BaseBuildingHandle): Omit<StationStoreDraft, "itemId"> {
  let cached = DRAFT_MINER_STORE_CACHE.get(owner);
  if (cached !== undefined) {
    return cached;
  }
  cached = new AdvancedMinerStoreDraftHandle(owner) as unknown as Omit<StationStoreDraft, "itemId">;
  DRAFT_MINER_STORE_CACHE.set(owner, cached);
  return cached;
}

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

for (const [readProto, draftProto, layers] of [
  [GaussTurretReadHandle.prototype, GaussTurretDraftHandle.prototype, [0, 1]],
  [LaserTurretReadHandle.prototype, LaserTurretDraftHandle.prototype, [0, 1]],
  [ImplosionCannonReadHandle.prototype, ImplosionCannonDraftHandle.prototype, [0, 1]],
  [PlasmaTurretReadHandle.prototype, PlasmaTurretDraftHandle.prototype, [2, 3]],
  [MissileTurretReadHandle.prototype, MissileTurretDraftHandle.prototype, [0, 1, 2, 3]],
  [JammerTowerReadHandle.prototype, JammerTowerDraftHandle.prototype, [0, 1]],
  [SRPlasmaTurretReadHandle.prototype, SRPlasmaTurretDraftHandle.prototype, [0, 1]],
] as readonly (readonly [object, object, readonly (0 | 1 | 2 | 3)[]])[]) {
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
    Object.defineProperty(draftProto, propName, {
      enumerable: true,
      get: Object.getOwnPropertyDescriptor(readProto, propName)?.get,
      set(this: unknown, v: TurretTargetPriority) {
        const h = BaseBuildingHandle.require(this);
        setTurretLayerPriority(
          BaseBuildingHandle.requireSession(h),
          BaseBuildingHandle.idOf(h),
          layer,
          v,
        );
      },
    });
  }
}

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

function buildHoloBeaconDraftDescriptors(): PropertyDescriptorMap {
  const make = <T>(
    read: (store: FactoryStore, hIdx: number) => T,
    write: (session: EditSession, id: number, v: T) => void,
  ): PropertyDescriptor => ({
    enumerable: true,
    get(this: unknown): T {
      const h = BaseBuildingHandle.require(this);
      const store = BaseBuildingHandle.storeOf(h);
      const slot = BaseBuildingHandle.requireLiveSlot(h);
      return read(store, store.sparseIndex[slot] ?? -1);
    },
    set(this: unknown, v: T) {
      const h = BaseBuildingHandle.require(this);
      write(BaseBuildingHandle.requireSession(h), BaseBuildingHandle.idOf(h), v);
    },
  });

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

Object.defineProperties(HoloBeaconDraftHandle.prototype, buildHoloBeaconDraftDescriptors());

// Immutable building kinds reuse their read-only constructors directly inside drafts.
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

for (const proto of Object.values(DRAFT_CTORS).map((c) => c.prototype)) {
  Object.freeze(proto);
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
// `draftHandleCache` is ephemeral and scoped to a single `editFactory` callback so draft handles
// deduplicate identity within the transaction without polluting the persistent read-handle cache.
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
        kind !== BuildingKind.SprayCoater &&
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
      const count = entries.length;
      const srcIds = new Int32Array(count);
      const dstIds = new Int32Array(count);
      const srcToIdx = new Map<number, number>();
      for (let i = 0; i < count; i += 1) {
        const entry = entries[i]!;
        addedIds.push(entry.targetId);
        srcIds[i] = entry.sourceId;
        dstIds[i] = entry.targetId;
        srcToIdx.set(entry.sourceId, i);
      }
      const getHandle = (idx: number): AnyBuildingDraft | undefined => {
        const targetId = dstIds[idx];
        if (targetId === undefined) return undefined;
        const slot = slotOf(store, targetId);
        return slot >= 0 ? getDraftHandleBySlot(slot) : undefined;
      };
      const lazyMap: ReadonlyMap<number, AnyBuildingDraft> = {
        get size() {
          return count;
        },
        has(key: number): boolean {
          const idx = srcToIdx.get(key);
          return idx !== undefined && slotOf(store, dstIds[idx]!) >= 0;
        },
        get(key: number): AnyBuildingDraft | undefined {
          const idx = srcToIdx.get(key);
          return idx !== undefined ? getHandle(idx) : undefined;
        },
        *keys(): MapIterator<number> {
          for (let i = 0; i < count; i += 1) {
            if (slotOf(store, dstIds[i]!) >= 0) {
              yield srcIds[i]!;
            }
          }
        },
        *values(): MapIterator<AnyBuildingDraft> {
          for (let i = 0; i < count; i += 1) {
            const h = getHandle(i);
            if (h !== undefined) yield h;
          }
        },
        *entries(): MapIterator<[number, AnyBuildingDraft]> {
          for (let i = 0; i < count; i += 1) {
            const h = getHandle(i);
            if (h !== undefined) yield [srcIds[i]!, h];
          }
        },
        forEach(
          callbackfn: (
            value: AnyBuildingDraft,
            key: number,
            map: ReadonlyMap<number, AnyBuildingDraft>,
          ) => void,
          thisArg?: unknown,
        ): void {
          for (let i = 0; i < count; i += 1) {
            const h = getHandle(i);
            if (h !== undefined) {
              callbackfn.call(thisArg, h, srcIds[i]!, lazyMap);
            }
          }
        },
        [Symbol.iterator](): MapIterator<[number, AnyBuildingDraft]> {
          return lazyMap.entries();
        },
      };
      return Object.freeze({ buildings: lazyMap });
    },
  });

  return draft;
}

/**
 * Executes an atomic editing session on `factory` via a scoped {@link FactoryDraft}.
 *
 * Returning normally commits all edits, updates internal revisions, closes the draft, and returns
 * the callback's return value. Throwing any error rolls back all edits in reverse LIFO order
 * (restoring factory state, handles, and the ID allocator), closes the draft, and rethrows
 * the error.
 *
 * Commit/replay read-cache eviction happens via `subscribeCommit` in `facade/read.ts`; this
 * wrapper's `catch` path handles rollback invalidation of `addedIds`.
 *
 * @param factory - Target factory to mutate.
 * @param fn - Synchronous editing callback receiving the mutable {@link FactoryDraft}.
 * @returns Value returned by `fn`.
 * @throws {@link FactoryError} (`EDIT_ACTIVE`) on re-entrant nested calls.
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
  try {
    const { result } = runEditWithResult(store, (session) => {
      const draft = createDraftWrapper(rootBinding, session, addedIds, draftHandleCache);
      return fn(draft);
    });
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
