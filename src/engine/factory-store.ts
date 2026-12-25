/**
 * Dense Structure-of-Arrays (SoA) storage engine for `@dspws/core`.
 *
 * Memory & layout invariants:
 * - Primary columns (`0..count - 1`) are always densely packed with zero holes. Deleting a
 *   building performs O(1) swap-remove (`removeBuildingSlotDirect`) moving `count - 1` into
 *   the freed slot and updating all cross-references (`idToSlot`, sparse pool `ownerSlot`,
 *   edges, belt/port/slot back-pointers, and stack links).
 * - Generational liveness: Every slot carries a monotonic `slotGen[slot]` bumped on allocation
 *   (skipping `0`, the cleared/empty sentinel checked by handle liveness) so public handles detect
 *   stale or recycled slots in O(1).
 * - Hybrid ID lookup: `idToSlot` is a dense `Int32Array` up to `MAX_DENSE_ID_CAPACITY` (2M)
 *   for O(1) array indexing, spilling transparently to `overflowIdToSlot` (`Map`) only when
 *   sparse/huge explicit IDs exceed the dense heuristic.
 * - Sparse per-category pools (`beltPool`, `sorterPool`, `splitterPool`, `labPool`,
 *   `monitorPool`, `sprayCoaterPool`, `depotPool`, `tankPool`, `port4Pool`, `productionPool`,
 *   `fractionatorPool`, `stationPool`, `holoBeaconPool`): Linked from primary slots via
 *   `sparseIndex[slot]` and back-linked via `pool.ownerSlot[poolIdx]`. Unconnected, unsignaled
 *   conveyor belts defer `beltPool` allocation lazily until a signal or edge is attached.
 * - Bit-packed `flags` column: Single-uint32 bitfields encode settings for turrets, logistics
 *   distributors, battlefield analysis bases, ray receivers, energy exchangers, ejectors, and
 *   tanks without extra sparse pool overhead.
 * - Optimistic concurrency (`stateVersion`): Internal monotonic counter incremented by every
 *   committed edit and patch replay, allowing `FactoryPatch`/`FactoryHistory` to detect
 *   out-of-band mutations independently of the public `revision` counter.
 * - Four monotonic dirty counters (`revision`, `geometryRevision`, `topologyRevision`,
 *   `diagnosticRevision`) allow renderers and diagnostic caches to invalidate only affected
 *   subsystems: `revision` bumps on every committed edit (including `itemId` tier upgrades and
 *   setting changes); `geometryRevision` bumps on pose, `variant`, stack, or add/remove changes;
 *   `topologyRevision` bumps on add/remove or edge changes; `diagnosticRevision` bumps whenever
 *   geometry, topology, or building `itemId` changes.
 */
import {
  BUILDING_SPECS,
  type BuildingItemId,
  ITEMS,
  MONITOR_TONES,
  RECIPES,
  RecipeType,
  SIGNAL_ICONS,
} from "../catalog.js";
import {
  type Pose,
  type Quaternion,
  type Vector3,
  validateFiniteAngle,
  validateFiniteVec3,
  validatePose,
} from "../math/vec3.js";
import { FactoryError, FactoryErrorCode } from "./error.js";

/** Supported building kind identifiers (single source of truth for building `kind` tags). */
export const BuildingKind = Object.freeze({
  ConveyorBelt: "ConveyorBelt",
  Sorter: "Sorter",
  Splitter: "Splitter",
  TrafficMonitor: "TrafficMonitor",
  SprayCoater: "SprayCoater",
  Fractionator: "Fractionator",
  AssemblingMachine: "AssemblingMachine",
  Smelter: "Smelter",
  ChemicalPlant: "ChemicalPlant",
  OilRefinery: "OilRefinery",
  MiniatureParticleCollider: "MiniatureParticleCollider",
  Lab: "Lab",
  TeslaTower: "TeslaTower",
  WirelessPowerTower: "WirelessPowerTower",
  SatelliteSubstation: "SatelliteSubstation",
  WindTurbine: "WindTurbine",
  ThermalPowerPlant: "ThermalPowerPlant",
  SolarPanel: "SolarPanel",
  Accumulator: "Accumulator",
  RayReceiver: "RayReceiver",
  EnergyExchanger: "EnergyExchanger",
  ArtificialStar: "ArtificialStar",
  MiniFusionPowerPlant: "MiniFusionPowerPlant",
  GeothermalPowerStation: "GeothermalPowerStation",
  DepotMkI: "DepotMkI",
  DepotMkII: "DepotMkII",
  StorageTank: "StorageTank",
  PlanetaryLogisticsStation: "PlanetaryLogisticsStation",
  InterstellarLogisticsStation: "InterstellarLogisticsStation",
  MiningMachine: "MiningMachine",
  WaterPump: "WaterPump",
  OilExtractor: "OilExtractor",
  AdvancedMiningMachine: "AdvancedMiningMachine",
  EMRailEjector: "EMRailEjector",
  VerticalLaunchingSilo: "VerticalLaunchingSilo",
  AutomaticPiler: "AutomaticPiler",
  LogisticsDistributor: "LogisticsDistributor",
  GaussTurret: "GaussTurret",
  LaserTurret: "LaserTurret",
  ImplosionCannon: "ImplosionCannon",
  PlasmaTurret: "PlasmaTurret",
  MissileTurret: "MissileTurret",
  JammerTower: "JammerTower",
  SignalTower: "SignalTower",
  PlanetaryShieldGenerator: "PlanetaryShieldGenerator",
  BattlefieldAnalysisBase: "BattlefieldAnalysisBase",
  SRPlasmaTurret: "SRPlasmaTurret",
  HoloBeacon: "HoloBeacon",
} as const);

/** Discriminated string literal union of supported {@link BuildingKind} values. */
export type BuildingKind = (typeof BuildingKind)[keyof typeof BuildingKind];

/** Compact numeric `uint8` kind codes stored in the dense SoA `kind` column. */
export const KIND_CODE = Object.freeze({
  ConveyorBelt: 0,
  Sorter: 1,
  Splitter: 2,
  TrafficMonitor: 3,
  SprayCoater: 4,
  Fractionator: 5,
  AssemblingMachine: 6,
  Smelter: 7,
  ChemicalPlant: 8,
  OilRefinery: 9,
  MiniatureParticleCollider: 10,
  Lab: 11,
  TeslaTower: 12,
  WirelessPowerTower: 13,
  SatelliteSubstation: 14,
  DepotMkI: 15,
  DepotMkII: 16,
  StorageTank: 17,
  PlanetaryLogisticsStation: 18,
  InterstellarLogisticsStation: 19,
  WindTurbine: 20,
  ThermalPowerPlant: 21,
  SolarPanel: 22,
  Accumulator: 23,
  RayReceiver: 24,
  EnergyExchanger: 25,
  ArtificialStar: 26,
  MiniFusionPowerPlant: 27,
  GeothermalPowerStation: 28,
  MiningMachine: 29,
  WaterPump: 30,
  OilExtractor: 31,
  AdvancedMiningMachine: 32,
  EMRailEjector: 33,
  VerticalLaunchingSilo: 34,
  AutomaticPiler: 35,
  LogisticsDistributor: 36,
  GaussTurret: 37,
  LaserTurret: 38,
  ImplosionCannon: 39,
  PlasmaTurret: 40,
  MissileTurret: 41,
  JammerTower: 42,
  SignalTower: 43,
  PlanetaryShieldGenerator: 44,
  BattlefieldAnalysisBase: 45,
  SRPlasmaTurret: 46,
  HoloBeacon: 47,
} as const);

export type KindCode = (typeof KIND_CODE)[keyof typeof KIND_CODE];

export const CODE_TO_KIND: readonly BuildingKind[] = Object.freeze([
  BuildingKind.ConveyorBelt,
  BuildingKind.Sorter,
  BuildingKind.Splitter,
  BuildingKind.TrafficMonitor,
  BuildingKind.SprayCoater,
  BuildingKind.Fractionator,
  BuildingKind.AssemblingMachine,
  BuildingKind.Smelter,
  BuildingKind.ChemicalPlant,
  BuildingKind.OilRefinery,
  BuildingKind.MiniatureParticleCollider,
  BuildingKind.Lab,
  BuildingKind.TeslaTower,
  BuildingKind.WirelessPowerTower,
  BuildingKind.SatelliteSubstation,
  BuildingKind.DepotMkI,
  BuildingKind.DepotMkII,
  BuildingKind.StorageTank,
  BuildingKind.PlanetaryLogisticsStation,
  BuildingKind.InterstellarLogisticsStation,
  BuildingKind.WindTurbine,
  BuildingKind.ThermalPowerPlant,
  BuildingKind.SolarPanel,
  BuildingKind.Accumulator,
  BuildingKind.RayReceiver,
  BuildingKind.EnergyExchanger,
  BuildingKind.ArtificialStar,
  BuildingKind.MiniFusionPowerPlant,
  BuildingKind.GeothermalPowerStation,
  BuildingKind.MiningMachine,
  BuildingKind.WaterPump,
  BuildingKind.OilExtractor,
  BuildingKind.AdvancedMiningMachine,
  BuildingKind.EMRailEjector,
  BuildingKind.VerticalLaunchingSilo,
  BuildingKind.AutomaticPiler,
  BuildingKind.LogisticsDistributor,
  BuildingKind.GaussTurret,
  BuildingKind.LaserTurret,
  BuildingKind.ImplosionCannon,
  BuildingKind.PlasmaTurret,
  BuildingKind.MissileTurret,
  BuildingKind.JammerTower,
  BuildingKind.SignalTower,
  BuildingKind.PlanetaryShieldGenerator,
  BuildingKind.BattlefieldAnalysisBase,
  BuildingKind.SRPlasmaTurret,
  BuildingKind.HoloBeacon,
]);

export const KIND_TO_CODE: Readonly<Record<BuildingKind, KindCode>> = KIND_CODE;

/** Dense O(1) lookup table from `BuildingItemId` (`0..4095`) to its `BUILDING_SPECS` entry. Sized to `4096` to cover all native DSP item IDs without hashing. */
export const SPEC_BY_ITEM_ID: readonly ((typeof BUILDING_SPECS)[BuildingItemId] | undefined)[] =
  (() => {
    const arr = new Array<(typeof BUILDING_SPECS)[BuildingItemId] | undefined>(4096);
    for (const spec of Object.values(BUILDING_SPECS)) {
      if (spec.itemId >= 0 && spec.itemId < 4096) {
        arr[spec.itemId] = spec;
      }
    }
    return arr;
  })();

/** Dense O(1) lookup table from `BuildingItemId` (`0..4095`) to `KindCode` (`255` = invalid). */
export const KIND_CODE_BY_ITEM_ID: Uint8Array = (() => {
  const arr = new Uint8Array(4096);
  arr.fill(255);
  for (const spec of Object.values(BUILDING_SPECS)) {
    if (spec.itemId >= 0 && spec.itemId < 4096) {
      arr[spec.itemId] = KIND_TO_CODE[spec.kind];
    }
  }
  return arr;
})();

/**
 * Per-building bit-packed flag layout stored in the primary `flags: Uint32Array` column.
 *
 * Uses bits `0..30` (sign-safe across JS signed bitwise ops; always read multi-bit shifted fields
 * with unsigned `>>>`). Bits are disjoint per `BuildingKind` family (production/tank/power flags
 * vs. distributor vs. turret vs. battlefield analysis base) so common scalar settings avoid sparse pools.
 */
export const BUILDING_FLAGS = Object.freeze({
  FORCE_ACCELERATION: 1 << 0,
  RESEARCH_MODE: 1 << 1,
  TANK_INPUT_ENABLED: 1 << 2,
  TANK_OUTPUT_ENABLED: 1 << 3,
  SANDBOX_BOOST: 1 << 4,
  RAY_RECEIVER_PHOTON: 1 << 5,
  EXCHANGER_CHARGE: 1 << 6,
  EXCHANGER_DISCHARGE: 1 << 7,
  AUTO_ORBIT: 1 << 8,
  EJECTOR_ORBIT_SHIFT: 9,
  EJECTOR_ORBIT_MASK: 0x1f << 9,
  // LogisticsDistributor packs all its per-building state exclusively into its flags uint32:
  // bits 0..1 = playerMode (0..3, default 2 = Both)
  // bits 2..3 = distributorMode (0..2, default 0 = Disabled)
  // bit 4 = recycleAll (0..1)
  // bit 5 = botAutoReplenish (0..1)
  // bits 6..29 = maxChargePower in watts (900_000..9_000_000, default 1_800_000 = 1.8 MW)
  DIST_PLAYER_MODE_MASK: 0x3,
  DIST_MODE_SHIFT: 2,
  DIST_MODE_MASK: 0x3 << 2,
  DIST_RECYCLE_ALL: 1 << 4,
  DIST_BOT_AUTO_REPLENISH: 1 << 5,
  DIST_POWER_WATTS_SHIFT: 6,
  DIST_DEFAULT_FLAGS: 2 | (1_800_000 << 6),
  // Turrets pack all per-building state exclusively into their flags uint32:
  // bits 0..7 = vsSettings (VSLayerMask, 2 bits per altitude layer: Ground, LowAir, HighAir, Space)
  // bits 8..10 = group (0..5; 0 = ungrouped)
  // bits 11..19 = phasePos in ticks (0..300; JammerTower only)
  TURRET_VS_MASK: 0xff,
  TURRET_GROUP_SHIFT: 8,
  TURRET_GROUP_MASK: 0x7 << 8,
  TURRET_PHASE_SHIFT: 11,
  TURRET_PHASE_MASK: 0x1ff << 11,
  // BattlefieldAnalysisBase packs its scalar settings into its flags uint32:
  // bit 0 = autoPick (default 1)
  // bit 1 = autoReconstruct (default 1)
  // bit 2 = constructionDroneEnabled (default 1)
  // bit 3 = combatDroneEnabled (default 1)
  // bit 4 = combatDroneAutoReplenish (default 1)
  // bits 5..6 = constructionDronePriority (0..2, default 0 = Balanced)
  // bits 7..30 = maxChargePower in watts (1_200_000..12_000_000, default 2_400_000 = 2.4 MW)
  BB_AUTO_PICK: 1 << 0,
  BB_AUTO_RECONSTRUCT: 1 << 1,
  BB_CONSTRUCT_DRONE_ENABLED: 1 << 2,
  BB_COMBAT_DRONE_ENABLED: 1 << 3,
  BB_COMBAT_DRONE_AUTO_REPLENISH: 1 << 4,
  BB_DRONE_PRIORITY_SHIFT: 5,
  BB_DRONE_PRIORITY_MASK: 0x3 << 5,
  BB_POWER_WATTS_SHIFT: 7,
  BB_DEFAULT_FLAGS: 0x1f | (2_400_000 << 7),
} as const);

export const BATTLE_BASE_DRONE_SLOT_COUNT = 12;
export const BATTLE_BASE_DRONE_CODE_TO_ID: readonly number[] = Object.freeze([0, 5101, 5102, 5103]);
/** Default 12-slot combat drone mask (`12 × 2-bit` item codes, `1` = Prototype `5101`). */
export const BATTLE_BASE_DEFAULT_DRONE_MASK = 0x555555;

export const HOLO_BEACON_DEFAULT_COLOR = 83;
export const HOLO_BEACON_DEFAULT_HEIGHT_CM = 1250;
export const HOLO_BEACON_DEFAULT_RADIUS_CM = 150;
export const HOLO_BEACON_DEFAULT_VISIBILITY = 2;
export const HOLO_BEACON_DEFAULT_DETAIL_LEVEL = 2;
export const HOLO_BEACON_MAX_COMMENT_LENGTH = 2000;
export const HOLO_BEACON_MAX_COMMENT_COLOR = 167;

export function encodeBattleBaseDroneId(itemId: number): number {
  switch (itemId) {
    case 0:
      return 0;
    case 5101:
      return 1;
    case 5102:
      return 2;
    case 5103:
      return 3;
    default:
      return -1;
  }
}

export function isTurretKindCode(kindCode: number): boolean {
  return (
    kindCode === KIND_CODE.GaussTurret ||
    kindCode === KIND_CODE.LaserTurret ||
    kindCode === KIND_CODE.ImplosionCannon ||
    kindCode === KIND_CODE.PlasmaTurret ||
    kindCode === KIND_CODE.MissileTurret ||
    kindCode === KIND_CODE.JammerTower ||
    kindCode === KIND_CODE.SRPlasmaTurret
  );
}

export function isAmmoTurretKindCode(kindCode: number): boolean {
  return (
    kindCode === KIND_CODE.GaussTurret ||
    kindCode === KIND_CODE.ImplosionCannon ||
    kindCode === KIND_CODE.PlasmaTurret ||
    kindCode === KIND_CODE.MissileTurret ||
    kindCode === KIND_CODE.JammerTower ||
    kindCode === KIND_CODE.SRPlasmaTurret
  );
}

export function defaultTurretFlagsForKind(kindCode: number): number {
  switch (kindCode) {
    case KIND_CODE.GaussTurret:
    case KIND_CODE.LaserTurret:
    case KIND_CODE.JammerTower:
      return 15; // GroundHigh | AirHigh
    case KIND_CODE.ImplosionCannon:
    case KIND_CODE.SRPlasmaTurret:
      return 11; // GroundHigh | AirNormal (CannonDefaultSetting)
    case KIND_CODE.PlasmaTurret:
      return 192; // SpaceHigh (OrbitAndSpace & GroundAndAirAndSpace)
    case KIND_CODE.MissileTurret:
      return 207; // GroundHigh | AirHigh | SpaceHigh (All & GroundAndAirAndSpace)
    default:
      return 0;
  }
}

/**
 * Flat edge table kind discriminants.
 *
 * All explicit cargo links live in the store's dense edge arrays (`edgeKind`, `edgeFromSlot`,
 * `edgeToSlot`, `edgeFromIndex`, `edgeToIndex`, `edgeOffset`) and are mirrored in O(1)
 * adjacency fields on `beltPool`, `sorterPool`, `PortPool`, and `SlotPool` for fast traversal
 * and O(1) swap-remove relocation.
 */
export const EDGE_KIND = Object.freeze({
  BeltToBelt: 0,
  BeltToSorter: 1,
  SorterToBelt: 2,
  SlotToSorter: 3,
  SorterToSlot: 4,
  BeltToPort: 5,
  PortToBelt: 6,
} as const);

export type EdgeKind = (typeof EDGE_KIND)[keyof typeof EDGE_KIND];

export const SORTER_TARGET_KIND = Object.freeze({
  None: 0,
  Belt: 1,
  Slot: 2,
} as const);

export const PORT_DIR = Object.freeze({
  None: 0,
  Input: 1,
  Output: 2,
} as const);

export const SLOT_DIR = Object.freeze({
  None: 0,
  Input: 1,
  Output: 2,
} as const);

export const BELT_OUTPUT_ENDPOINT = 0;
export const BELT_FIRST_INPUT_ENDPOINT = 1;
export const BELT_INPUT_CAPACITY = 3;
export const BELT_FIRST_SORTER_ENDPOINT = 4;
export const BELT_SORTER_CAPACITY = 8;

const INITIAL_CAPACITY = 64;
const MAX_DENSE_ID_CAPACITY = 1 << 21;

export interface BeltAux {
  inputSorterSlots: number[];
  outputSorterSlots: number[];
}

export interface BeltPool {
  count: number;
  capacity: number;
  ownerSlot: Int32Array;
  /** 12-bit endpoint occupancy mask (`0` = out, `1..3` = in belts, `4..11` = sorters; sorter side `0` = output, `1` = input). */
  occupiedEndpoints: Uint16Array;
  signalIconId: Uint16Array;
  signalNumber: Float32Array;
  inBeltCount: Uint8Array;
  inBeltSlots: Int32Array;
  inBeltEndIndices: Uint8Array;
  inBeltEdges: Int32Array;
  outEdgeId: Int32Array;
  inPortBuildingSlot: Int32Array;
  inPortIndex: Int8Array;
  inPortEdgeId: Int32Array;
  outPortBuildingSlot: Int32Array;
  outPortIndex: Int8Array;
  outPortEdgeId: Int32Array;
  aux: (BeltAux | undefined)[];
  auxCount: number;
}

export interface SorterPool {
  count: number;
  capacity: number;
  ownerSlot: Int32Array;
  inRotX: Float32Array;
  inRotY: Float32Array;
  inRotZ: Float32Array;
  inRotW: Float32Array;
  outRotX: Float32Array;
  outRotY: Float32Array;
  outRotZ: Float32Array;
  outRotW: Float32Array;
  inTargetKind: Uint8Array;
  inTargetSlot: Int32Array;
  inTargetSubIndex: Uint8Array;
  inOffset: Int8Array;
  inEdgeId: Int32Array;
  outTargetKind: Uint8Array;
  outTargetSlot: Int32Array;
  outTargetSubIndex: Uint8Array;
  outOffset: Int8Array;
  outEdgeId: Int32Array;
  nativeSpan: Uint8Array;
}

export interface PortPool {
  count: number;
  capacity: number;
  stride: number;
  ownerSlot: Int32Array;
  portBeltSlots: Int32Array;
  portDirs: Uint8Array;
  portEdges: Int32Array;
}

export interface SplitterPool extends PortPool {
  priorityInputPort: Int8Array;
  priorityOutputPort: Int8Array;
  /** Bitmask of preferred input/output ports preserved when a connected belt is absent or filtered out. */
  priorityPresets: Uint8Array;
  /** Filter item ID preserved for a preset priority output port until a belt attaches to it. */
  priorityFilterPresetId: Uint16Array;
}

export interface SlotPool {
  count: number;
  capacity: number;
  ownerSlot: Int32Array;
  slotSorterSlots: Int32Array;
  slotDirs: Uint8Array;
  slotEdges: Int32Array;
}

/** Sparse pool shared by slot-bearing storage buildings (`DepotMkI`, `DepotMkII`, `BattlefieldAnalysisBase`). */
export interface DepotPool extends SlotPool {
  bannedCount: Uint8Array;
  cellCount: Uint8Array;
  cellFilters: Uint16Array;
  combatDroneMask: Uint32Array;
}

export interface MonitorPool {
  count: number;
  capacity: number;
  ownerSlot: Int32Array;
  offset: Int8Array;
  targetCargoBytes: Int32Array;
  periodTicks: Uint16Array;
  comparison: Uint8Array;
  warningTrigger: Uint8Array;
  speakerTrigger: Uint8Array;
  passColor: Uint8Array;
  failColor: Uint8Array;
  toneId: Uint8Array;
  volume: Uint8Array;
  soundPitch: Uint8Array;
  repeatSound: Uint8Array;
  soundLength: Int32Array;
  warningIconId: Uint16Array;
  innerFalloff: Uint16Array;
  outerFalloff: Uint16Array;
  sandboxMode: Uint8Array;
  digitalSignalChannel: Uint16Array;
}

export interface HoloBeaconPool {
  count: number;
  capacity: number;
  ownerSlot: Int32Array;
  color: Uint8Array;
  heightCm: Uint16Array;
  radiusCm: Uint16Array;
  visibility: Uint8Array;
  detailLevel: Uint8Array;
  iconId: Uint16Array;
  digitalSignalChannel: Uint16Array;
  attractDarkFogRelay: Uint8Array;
  word: string[];
  tags: (readonly string[])[];
  name: string[];
  comment: string[];
  commentColors: (Int16Array | undefined)[];
}

export const STATION_PORT_STRIDE = 12;
export const STATION_STORAGE_STRIDE = 5;

/** Sparse pool shared by `PlanetaryLogisticsStation`, `InterstellarLogisticsStation`, and `AdvancedMiningMachine`. */
export interface StationPool extends PortPool {
  storageCount: Uint8Array;
  storeItemId: Uint16Array;
  storeMaxCount: Int32Array;
  storeSandboxMode: Uint8Array;
  storeSandboxProliferator: Float32Array;
  localModes: Uint8Array;
  remoteModes: Uint8Array;
  /** Bound storage slot per port (`0..4` = normal item slots, `5` = ILS dedicated Space Warper slot, `-1` = unbound). */
  portBindings: Int8Array;
  maxChargePower: Float32Array;
  outputStackSize: Uint8Array;
  droneRange: Float32Array;
  minDroneLoad: Uint8Array;
  droneAutoReplenish: Uint8Array;
  vesselRange: Float32Array;
  includeOrbitalCollector: Uint8Array;
  warpDistance: Float32Array;
  warperRequired: Uint8Array;
  minVesselLoad: Uint8Array;
  vesselAutoReplenish: Uint8Array;
  miningSpeed: Uint16Array;
}

export interface SprayCoaterPool {
  count: number;
  capacity: number;
  ownerSlot: Int32Array;
}

export interface CommitDelta {
  readonly addedIds: readonly number[];
  readonly removedIds: readonly number[];
  readonly updatedIds: readonly number[];
}

export type CommitListener = (
  patch: unknown,
  origin: "edit" | "replay",
  delta: CommitDelta,
) => void;

export interface EditHook {
  closed: boolean;
}

export interface FactoryStore {
  readonly token: symbol;
  count: number;
  capacity: number;
  nextId: number;
  nextGen: number;
  /** Internal optimistic-concurrency token for `FactoryPatch`/`FactoryHistory` (distinct from public `revision`). */
  stateVersion: number;
  revision: number;
  geometryRevision: number;
  topologyRevision: number;
  /** Monotonic counter bumped only when geometry, topology, or building `itemId` changes. */
  diagnosticRevision: number;
  activeEdit: EditHook | null;
  commitListeners: Set<CommitListener> | null;

  idToSlot: Int32Array;
  overflowIdToSlot: Map<number, number> | null;

  buildingId: Int32Array;
  slotGen: Uint32Array;
  kind: Uint8Array;
  itemId: Uint16Array;
  variant: Uint8Array;
  posX: Float32Array;
  posY: Float32Array;
  posZ: Float32Array;
  endPosX: Float32Array;
  endPosY: Float32Array;
  endPosZ: Float32Array;
  yaw: Float32Array;
  tilt: Float32Array;
  flags: Uint32Array;
  recipeId: Uint16Array;
  filterId: Uint16Array;
  beltOutSlot: Int32Array;
  stackBottomSlot: Int32Array;
  stackTopSlot: Int32Array;
  sparseIndex: Int32Array;

  edgeCount: number;
  edgeCapacity: number;
  edgeKind: Uint8Array;
  edgeFromSlot: Int32Array;
  edgeToSlot: Int32Array;
  edgeFromIndex: Uint8Array;
  edgeToIndex: Uint8Array;
  edgeOffset: Int8Array;

  beltPool: BeltPool;
  sorterPool: SorterPool;
  splitterPool: SplitterPool;
  labPool: SlotPool;
  monitorPool: MonitorPool;
  sprayCoaterPool: SprayCoaterPool;
  depotPool: DepotPool;
  tankPool: PortPool;
  port4Pool: PortPool;
  productionPool: SlotPool;
  fractionatorPool: PortPool;
  stationPool: StationPool;
  holoBeaconPool: HoloBeaconPool;
}

export interface BuildingAddInput {
  readonly itemId: number;
  readonly position?: Vector3;
  readonly yaw?: number;
  readonly tilt?: number;
  readonly layout?: number;
  readonly input?: Pose;
  readonly output?: Pose;
}

export interface MonitorSettingsSnapshot {
  readonly offset: number;
  readonly targetCargoBytes: number;
  readonly periodTicks: number;
  readonly comparison: number;
  readonly warningTrigger: number;
  readonly speakerTrigger: number;
  readonly passColor: number;
  readonly failColor: number;
  readonly toneId: number;
  readonly volume: number;
  readonly soundPitch: number;
  readonly repeatSound: number;
  readonly soundLength: number;
  readonly warningIconId: number;
  readonly innerFalloff: number;
  readonly outerFalloff: number;
  readonly sandboxMode: number;
  readonly digitalSignalChannel: number;
}

export interface StationSettingsSnapshot {
  readonly storageCount: number;
  readonly storeItemId: Uint16Array;
  readonly storeMaxCount: Int32Array;
  readonly storeSandboxMode: Uint8Array;
  readonly storeSandboxProliferator: Float32Array;
  readonly localModes: Uint8Array;
  readonly remoteModes: Uint8Array;
  readonly portBindings: Int8Array;
  readonly maxChargePower: number;
  readonly outputStackSize: number;
  readonly droneRange: number;
  readonly minDroneLoad: number;
  readonly droneAutoReplenish: number;
  readonly vesselRange: number;
  readonly includeOrbitalCollector: number;
  readonly warpDistance: number;
  readonly warperRequired: number;
  readonly minVesselLoad: number;
  readonly vesselAutoReplenish: number;
  readonly miningSpeed: number;
}

export interface HoloBeaconSettingsSnapshot {
  readonly color: number;
  readonly heightCm: number;
  readonly radiusCm: number;
  readonly visibility: number;
  readonly detailLevel: number;
  readonly iconId: number;
  readonly digitalSignalChannel: number;
  readonly attractDarkFogRelay: number;
  readonly word: string;
  readonly tags: readonly string[];
  readonly name: string;
  readonly comment: string;
  readonly commentColors: Int16Array | undefined;
}

export interface BuildingSnapshot {
  readonly buildingId: number;
  readonly gen: number;
  readonly kindCode: KindCode;
  readonly itemId: number;
  readonly variant: number;
  readonly posX: number;
  readonly posY: number;
  readonly posZ: number;
  readonly endPosX: number;
  readonly endPosY: number;
  readonly endPosZ: number;
  readonly yaw: number;
  readonly tilt: number;
  readonly flags: number;
  readonly recipeId: number;
  readonly filterId: number;
  readonly beltSignalIconId: number;
  readonly beltSignalNumber: number;
  readonly sorterInRot?: Quaternion;
  readonly sorterOutRot?: Quaternion;
  readonly sorterNativeSpan?: number;
  readonly splitterPresets?: number;
  readonly splitterPriorityFilterPresetId?: number;
  readonly monitorSettings?: MonitorSettingsSnapshot;
  readonly depotBannedCount?: number;
  readonly depotCellFilters?: Uint16Array;
  readonly depotCombatDroneMask?: number;
  readonly stationSettings?: StationSettingsSnapshot;
  readonly holoBeaconSettings?: HoloBeaconSettingsSnapshot;
}

function createInt32Filled(length: number, value: number): Int32Array {
  const arr = new Int32Array(length);
  arr.fill(value);
  return arr;
}

function growFloat32(arr: Float32Array, newCapacity: number): Float32Array {
  const next = new Float32Array(newCapacity);
  next.set(arr);
  return next;
}

function growInt32(arr: Int32Array, newCapacity: number, fillValue = 0): Int32Array {
  const next = new Int32Array(newCapacity);
  if (fillValue !== 0) {
    next.fill(fillValue);
  }
  next.set(arr);
  return next;
}

function growUint32(arr: Uint32Array, newCapacity: number): Uint32Array {
  const next = new Uint32Array(newCapacity);
  next.set(arr);
  return next;
}

function growUint16(arr: Uint16Array, newCapacity: number): Uint16Array {
  const next = new Uint16Array(newCapacity);
  next.set(arr);
  return next;
}

function growUint8(arr: Uint8Array, newCapacity: number): Uint8Array {
  const next = new Uint8Array(newCapacity);
  next.set(arr);
  return next;
}

function growInt8(arr: Int8Array, newCapacity: number, fillValue = 0): Int8Array {
  const next = new Int8Array(newCapacity);
  if (fillValue !== 0) {
    next.fill(fillValue);
  }
  next.set(arr);
  return next;
}

function createBeltPool(capacity: number): BeltPool {
  return {
    count: 0,
    capacity,
    ownerSlot: createInt32Filled(capacity, -1),
    occupiedEndpoints: new Uint16Array(capacity),
    signalIconId: new Uint16Array(capacity),
    signalNumber: new Float32Array(capacity),
    inBeltCount: new Uint8Array(capacity),
    inBeltSlots: createInt32Filled(capacity * 3, -1),
    inBeltEndIndices: new Uint8Array(capacity * 3),
    inBeltEdges: createInt32Filled(capacity * 3, -1),
    outEdgeId: createInt32Filled(capacity, -1),
    inPortBuildingSlot: createInt32Filled(capacity, -1),
    inPortIndex: new Int8Array(capacity).fill(-1),
    inPortEdgeId: createInt32Filled(capacity, -1),
    outPortBuildingSlot: createInt32Filled(capacity, -1),
    outPortIndex: new Int8Array(capacity).fill(-1),
    outPortEdgeId: createInt32Filled(capacity, -1),
    aux: new Array<BeltAux | undefined>(capacity),
    auxCount: 0,
  };
}

function createSorterPool(capacity: number): SorterPool {
  return {
    count: 0,
    capacity,
    ownerSlot: createInt32Filled(capacity, -1),
    inRotX: new Float32Array(capacity),
    inRotY: new Float32Array(capacity),
    inRotZ: new Float32Array(capacity),
    inRotW: new Float32Array(capacity),
    outRotX: new Float32Array(capacity),
    outRotY: new Float32Array(capacity),
    outRotZ: new Float32Array(capacity),
    outRotW: new Float32Array(capacity),
    inTargetKind: new Uint8Array(capacity),
    inTargetSlot: createInt32Filled(capacity, -1),
    inTargetSubIndex: new Uint8Array(capacity),
    inOffset: new Int8Array(capacity),
    inEdgeId: createInt32Filled(capacity, -1),
    outTargetKind: new Uint8Array(capacity),
    outTargetSlot: createInt32Filled(capacity, -1),
    outTargetSubIndex: new Uint8Array(capacity),
    outOffset: new Int8Array(capacity),
    outEdgeId: createInt32Filled(capacity, -1),
    nativeSpan: new Uint8Array(capacity),
  };
}

function createPortPool(capacity: number, stride: number): PortPool {
  return {
    count: 0,
    capacity,
    stride,
    ownerSlot: createInt32Filled(capacity, -1),
    portBeltSlots: createInt32Filled(capacity * stride, -1),
    portDirs: new Uint8Array(capacity * stride),
    portEdges: createInt32Filled(capacity * stride, -1),
  };
}

function createSplitterPool(capacity: number): SplitterPool {
  return {
    ...createPortPool(capacity, 4),
    priorityInputPort: new Int8Array(capacity).fill(-1),
    priorityOutputPort: new Int8Array(capacity).fill(-1),
    priorityPresets: new Uint8Array(capacity),
    priorityFilterPresetId: new Uint16Array(capacity),
  };
}

function createSlotPool(capacity: number): SlotPool {
  return {
    count: 0,
    capacity,
    ownerSlot: createInt32Filled(capacity, -1),
    slotSorterSlots: createInt32Filled(capacity * 12, -1),
    slotDirs: new Uint8Array(capacity * 12),
    slotEdges: createInt32Filled(capacity * 12, -1),
  };
}

function createDepotPool(capacity: number): DepotPool {
  return {
    ...createSlotPool(capacity),
    bannedCount: new Uint8Array(capacity),
    cellCount: new Uint8Array(capacity),
    cellFilters: new Uint16Array(capacity * 60),
    combatDroneMask: new Uint32Array(capacity),
  };
}

function createMonitorPool(capacity: number): MonitorPool {
  return {
    count: 0,
    capacity,
    ownerSlot: createInt32Filled(capacity, -1),
    offset: new Int8Array(capacity),
    targetCargoBytes: new Int32Array(capacity),
    periodTicks: new Uint16Array(capacity),
    comparison: new Uint8Array(capacity),
    warningTrigger: new Uint8Array(capacity),
    speakerTrigger: new Uint8Array(capacity),
    passColor: new Uint8Array(capacity),
    failColor: new Uint8Array(capacity),
    toneId: new Uint8Array(capacity),
    volume: new Uint8Array(capacity),
    soundPitch: new Uint8Array(capacity),
    repeatSound: new Uint8Array(capacity),
    soundLength: new Int32Array(capacity),
    warningIconId: new Uint16Array(capacity),
    innerFalloff: new Uint16Array(capacity),
    outerFalloff: new Uint16Array(capacity),
    sandboxMode: new Uint8Array(capacity),
    digitalSignalChannel: new Uint16Array(capacity),
  };
}

function createHoloBeaconPool(capacity: number): HoloBeaconPool {
  return {
    count: 0,
    capacity,
    ownerSlot: createInt32Filled(capacity, -1),
    color: new Uint8Array(capacity),
    heightCm: new Uint16Array(capacity),
    radiusCm: new Uint16Array(capacity),
    visibility: new Uint8Array(capacity),
    detailLevel: new Uint8Array(capacity),
    iconId: new Uint16Array(capacity),
    digitalSignalChannel: new Uint16Array(capacity),
    attractDarkFogRelay: new Uint8Array(capacity),
    word: new Array<string>(capacity).fill(""),
    tags: new Array<readonly string[]>(capacity).fill(Object.freeze([])),
    name: new Array<string>(capacity).fill(""),
    comment: new Array<string>(capacity).fill(""),
    commentColors: new Array<Int16Array | undefined>(capacity).fill(undefined),
  };
}

function createStationPool(capacity: number): StationPool {
  return {
    ...createPortPool(capacity, STATION_PORT_STRIDE),
    storageCount: new Uint8Array(capacity),
    storeItemId: new Uint16Array(capacity * STATION_STORAGE_STRIDE),
    storeMaxCount: new Int32Array(capacity * STATION_STORAGE_STRIDE),
    storeSandboxMode: new Uint8Array(capacity * STATION_STORAGE_STRIDE),
    storeSandboxProliferator: new Float32Array(capacity * STATION_STORAGE_STRIDE),
    localModes: new Uint8Array(capacity * STATION_STORAGE_STRIDE),
    remoteModes: new Uint8Array(capacity * STATION_STORAGE_STRIDE),
    portBindings: new Int8Array(capacity * STATION_PORT_STRIDE).fill(-1),
    maxChargePower: new Float32Array(capacity),
    outputStackSize: new Uint8Array(capacity),
    droneRange: new Float32Array(capacity),
    minDroneLoad: new Uint8Array(capacity),
    droneAutoReplenish: new Uint8Array(capacity),
    vesselRange: new Float32Array(capacity),
    includeOrbitalCollector: new Uint8Array(capacity),
    warpDistance: new Float32Array(capacity),
    warperRequired: new Uint8Array(capacity),
    minVesselLoad: new Uint8Array(capacity),
    vesselAutoReplenish: new Uint8Array(capacity),
    miningSpeed: new Uint16Array(capacity),
  };
}

function createSprayCoaterPool(capacity: number): SprayCoaterPool {
  return {
    count: 0,
    capacity,
    ownerSlot: createInt32Filled(capacity, -1),
  };
}

/**
 * Allocates a non-zero `Uint32` slot generation counter, skipping `0` because `0` is the
 * cleared/empty slot sentinel checked by handle liveness.
 */
export function allocateNextGen(store: FactoryStore): number {
  const gen = store.nextGen >>> 0 || 1;
  const next = (gen + 1) >>> 0;
  store.nextGen = next === 0 ? 1 : next;
  return gen;
}

/**
 * Creates a {@link FactoryStore} shell sized for bulk binary decoding without redundant fills
 * on columns overwritten directly from the snapshot dense block or default 16-slot pools.
 */
export function createFactoryStoreForDecode(
  count: number,
  nextId: number,
  counts: {
    readonly edges: number;
    readonly sorters: number;
    readonly splitters: number;
    readonly labs: number;
    readonly monitors: number;
    readonly sprayCoaters: number;
    readonly depots: number;
    readonly tanks: number;
    readonly stations: number;
  },
): FactoryStore {
  const cap = Math.max(INITIAL_CAPACITY, count);
  const edgeCap = Math.max(INITIAL_CAPACITY, counts.edges);
  const idMapCap = Math.max(INITIAL_CAPACITY * 2, Math.min(Math.max(nextId, cap), 1 << 21));

  const beltOutSlot = createInt32Filled(cap, -1);
  const stackBottomSlot = new Int32Array(cap);
  const stackTopSlot = new Int32Array(cap);
  if (count < cap) {
    stackBottomSlot.fill(-1, count);
    stackTopSlot.fill(-1, count);
  }
  const sparseIndex = createInt32Filled(cap, -1);

  return {
    token: Symbol("FactoryStore"),
    count,
    capacity: cap,
    nextId,
    nextGen: (count + 1) >>> 0 || 1,
    stateVersion: 0,
    revision: 0,
    geometryRevision: 0,
    topologyRevision: 0,
    diagnosticRevision: 0,
    activeEdit: null,
    commitListeners: null,

    idToSlot: createInt32Filled(idMapCap, -1),
    overflowIdToSlot: null,

    buildingId: new Int32Array(cap),
    slotGen: new Uint32Array(cap),
    kind: new Uint8Array(cap),
    itemId: new Uint16Array(cap),
    variant: new Uint8Array(cap),
    posX: new Float32Array(cap),
    posY: new Float32Array(cap),
    posZ: new Float32Array(cap),
    endPosX: new Float32Array(cap),
    endPosY: new Float32Array(cap),
    endPosZ: new Float32Array(cap),
    yaw: new Float32Array(cap),
    tilt: new Float32Array(cap),
    flags: new Uint32Array(cap),
    recipeId: new Uint16Array(cap),
    filterId: new Uint16Array(cap),
    beltOutSlot,
    stackBottomSlot,
    stackTopSlot,
    sparseIndex,

    edgeCount: 0,
    edgeCapacity: edgeCap,
    edgeKind: new Uint8Array(edgeCap),
    edgeFromSlot: createInt32Filled(edgeCap, -1),
    edgeToSlot: createInt32Filled(edgeCap, -1),
    edgeFromIndex: new Uint8Array(edgeCap),
    edgeToIndex: new Uint8Array(edgeCap),
    edgeOffset: new Int8Array(edgeCap),

    beltPool: createBeltPool(0),
    sorterPool: createSorterPool(counts.sorters),
    splitterPool: createSplitterPool(counts.splitters),
    labPool: createSlotPool(counts.labs),
    monitorPool: createMonitorPool(counts.monitors),
    sprayCoaterPool: createSprayCoaterPool(counts.sprayCoaters),
    depotPool: createDepotPool(counts.depots),
    tankPool: createPortPool(counts.tanks, 4),
    port4Pool: createPortPool(0, 4),
    productionPool: createSlotPool(0),
    fractionatorPool: createPortPool(0, 3),
    stationPool: createStationPool(counts.stations),
    holoBeaconPool: createHoloBeaconPool(0),
  };
}

/** Pre-sizes sparse pools whose exact counts are only known after dense kind scanning. */
export function reserveRemainingDecodedPools(
  store: FactoryStore,
  counts: {
    readonly production: number;
    readonly port4: number;
    readonly fractionators: number;
    readonly holoBeacons: number;
  },
): void {
  if (counts.production > store.productionPool.capacity) {
    store.productionPool = createSlotPool(counts.production);
  }
  if (counts.port4 > store.port4Pool.capacity) {
    store.port4Pool = createPortPool(counts.port4, 4);
  }
  if (counts.fractionators > store.fractionatorPool.capacity) {
    store.fractionatorPool = createPortPool(counts.fractionators, 3);
  }
  if (counts.holoBeacons > store.holoBeaconPool.capacity) {
    store.holoBeaconPool = createHoloBeaconPool(counts.holoBeacons);
  }
}

/** Creates an empty dense SoA {@link FactoryStore}. */
export function createFactoryStore(initialCapacity = INITIAL_CAPACITY): FactoryStore {
  const cap = Math.max(INITIAL_CAPACITY, initialCapacity);

  return {
    token: Symbol("FactoryStore"),
    count: 0,
    capacity: cap,
    nextId: 1,
    nextGen: 1,
    stateVersion: 0,
    revision: 0,
    geometryRevision: 0,
    topologyRevision: 0,
    diagnosticRevision: 0,
    activeEdit: null,
    commitListeners: null,

    idToSlot: createInt32Filled(cap * 2, -1),
    overflowIdToSlot: null,

    buildingId: new Int32Array(cap),
    slotGen: new Uint32Array(cap),
    kind: new Uint8Array(cap),
    itemId: new Uint16Array(cap),
    variant: new Uint8Array(cap),
    posX: new Float32Array(cap),
    posY: new Float32Array(cap),
    posZ: new Float32Array(cap),
    endPosX: new Float32Array(cap),
    endPosY: new Float32Array(cap),
    endPosZ: new Float32Array(cap),
    yaw: new Float32Array(cap),
    tilt: new Float32Array(cap),
    flags: new Uint32Array(cap),
    recipeId: new Uint16Array(cap),
    filterId: new Uint16Array(cap),
    beltOutSlot: createInt32Filled(cap, -1),
    stackBottomSlot: createInt32Filled(cap, -1),
    stackTopSlot: createInt32Filled(cap, -1),
    sparseIndex: createInt32Filled(cap, -1),

    edgeCount: 0,
    edgeCapacity: cap,
    edgeKind: new Uint8Array(cap),
    edgeFromSlot: createInt32Filled(cap, -1),
    edgeToSlot: createInt32Filled(cap, -1),
    edgeFromIndex: new Uint8Array(cap),
    edgeToIndex: new Uint8Array(cap),
    edgeOffset: new Int8Array(cap),

    beltPool: createBeltPool(16),
    sorterPool: createSorterPool(16),
    splitterPool: createSplitterPool(16),
    labPool: createSlotPool(16),
    monitorPool: createMonitorPool(16),
    sprayCoaterPool: createSprayCoaterPool(16),
    depotPool: createDepotPool(16),
    tankPool: createPortPool(16, 4),
    port4Pool: createPortPool(16, 4),
    productionPool: createSlotPool(16),
    fractionatorPool: createPortPool(16, 3),
    stationPool: createStationPool(16),
    holoBeaconPool: createHoloBeaconPool(4),
  };
}

/**
 * Creates a {@link FactoryStore} shell sized for bulk cloning without redundant fills on copied prefixes.
 */
export function createFactoryStoreForClone(
  count: number,
  edgeCount: number,
  idToSlot: Int32Array,
  overflowIdToSlot: Map<number, number> | null,
): FactoryStore {
  const cap = Math.max(INITIAL_CAPACITY, count);
  const edgeCap = Math.max(cap, edgeCount);
  const beltOutSlot = new Int32Array(cap);
  const stackBottomSlot = new Int32Array(cap);
  const stackTopSlot = new Int32Array(cap);
  const sparseIndex = new Int32Array(cap);
  if (count < cap) {
    beltOutSlot.fill(-1, count);
    stackBottomSlot.fill(-1, count);
    stackTopSlot.fill(-1, count);
    sparseIndex.fill(-1, count);
  }
  const edgeFromSlot = new Int32Array(edgeCap);
  const edgeToSlot = new Int32Array(edgeCap);
  if (edgeCount < edgeCap) {
    edgeFromSlot.fill(-1, edgeCount);
    edgeToSlot.fill(-1, edgeCount);
  }

  return {
    token: Symbol("FactoryStore"),
    count,
    capacity: cap,
    nextId: 1,
    nextGen: 1,
    stateVersion: 0,
    revision: 0,
    geometryRevision: 0,
    topologyRevision: 0,
    diagnosticRevision: 0,
    activeEdit: null,
    commitListeners: null,

    idToSlot,
    overflowIdToSlot,

    buildingId: new Int32Array(cap),
    slotGen: new Uint32Array(cap),
    kind: new Uint8Array(cap),
    itemId: new Uint16Array(cap),
    variant: new Uint8Array(cap),
    posX: new Float32Array(cap),
    posY: new Float32Array(cap),
    posZ: new Float32Array(cap),
    endPosX: new Float32Array(cap),
    endPosY: new Float32Array(cap),
    endPosZ: new Float32Array(cap),
    yaw: new Float32Array(cap),
    tilt: new Float32Array(cap),
    flags: new Uint32Array(cap),
    recipeId: new Uint16Array(cap),
    filterId: new Uint16Array(cap),
    beltOutSlot,
    stackBottomSlot,
    stackTopSlot,
    sparseIndex,

    edgeCount,
    edgeCapacity: edgeCap,
    edgeKind: new Uint8Array(edgeCap),
    edgeFromSlot,
    edgeToSlot,
    edgeFromIndex: new Uint8Array(edgeCap),
    edgeToIndex: new Uint8Array(edgeCap),
    edgeOffset: new Int8Array(edgeCap),

    beltPool: createBeltPool(16),
    sorterPool: createSorterPool(16),
    splitterPool: createSplitterPool(16),
    labPool: createSlotPool(16),
    monitorPool: createMonitorPool(16),
    sprayCoaterPool: createSprayCoaterPool(16),
    depotPool: createDepotPool(16),
    tankPool: createPortPool(16, 4),
    port4Pool: createPortPool(16, 4),
    productionPool: createSlotPool(16),
    fractionatorPool: createPortPool(16, 3),
    stationPool: createStationPool(16),
    holoBeaconPool: createHoloBeaconPool(4),
  };
}

/** Subscribes an internal listener to committed edits and patch replays on `store`. */
export function subscribeCommit(store: FactoryStore, listener: CommitListener): () => void {
  let set = store.commitListeners;
  if (set === null) {
    set = new Set();
    store.commitListeners = set;
  }
  set.add(listener);
  return () => {
    store.commitListeners?.delete(listener);
  };
}

/** Invokes internal commit listeners for `store` when registered. */
export function notifyCommit(
  store: FactoryStore,
  patch: unknown,
  origin: "edit" | "replay",
  delta: CommitDelta,
): void {
  const listeners = store.commitListeners;
  if (listeners === null || listeners.size === 0) {
    return;
  }
  for (const listener of listeners) {
    listener(patch, origin, delta);
  }
}

/** Pre-sizes sparse pools and edge buffers on a fresh decoded store to exact header counts. */
export function reserveDecodedStoreCapacities(
  store: FactoryStore,
  counts: {
    readonly edges: number;
    readonly sorters: number;
    readonly splitters: number;
    readonly labs: number;
    readonly monitors: number;
    readonly sprayCoaters: number;
    readonly depots: number;
    readonly tanks: number;
    readonly stations: number;
    readonly holoBeacons?: number;
  },
): void {
  if (counts.edges > store.edgeCapacity) {
    const cap = counts.edges;
    store.edgeCapacity = cap;
    store.edgeKind = new Uint8Array(cap);
    store.edgeFromSlot = createInt32Filled(cap, -1);
    store.edgeToSlot = createInt32Filled(cap, -1);
    store.edgeFromIndex = new Uint8Array(cap);
    store.edgeToIndex = new Uint8Array(cap);
    store.edgeOffset = new Int8Array(cap);
  }
  if (counts.sorters > store.sorterPool.capacity) {
    store.sorterPool = createSorterPool(counts.sorters);
  }
  if (counts.splitters > store.splitterPool.capacity) {
    store.splitterPool = createSplitterPool(counts.splitters);
  }
  if (counts.labs > store.labPool.capacity) {
    store.labPool = createSlotPool(counts.labs);
  }
  if (counts.monitors > store.monitorPool.capacity) {
    store.monitorPool = createMonitorPool(counts.monitors);
  }
  if (counts.sprayCoaters > store.sprayCoaterPool.capacity) {
    store.sprayCoaterPool = createSprayCoaterPool(counts.sprayCoaters);
  }
  if (counts.depots > store.depotPool.capacity) {
    store.depotPool = createDepotPool(counts.depots);
  }
  if (counts.tanks > store.tankPool.capacity) {
    store.tankPool = createPortPool(counts.tanks, 4);
  }
  if (counts.stations > store.stationPool.capacity) {
    store.stationPool = createStationPool(counts.stations);
  }
  if (counts.holoBeacons !== undefined && counts.holoBeacons > store.holoBeaconPool.capacity) {
    store.holoBeaconPool = createHoloBeaconPool(counts.holoBeacons);
  }
}

/** Reserves exact `BeltPool` capacity when `store.beltPool` is still empty during bulk decode. */
export function reserveBeltPoolCapacity(store: FactoryStore, needed: number): void {
  if (needed <= store.beltPool.capacity) {
    return;
  }
  if (store.beltPool.count === 0) {
    store.beltPool = createBeltPool(needed);
    return;
  }
  ensureBeltPoolCapacity(store.beltPool, needed);
}

/**
 * Allocates the default sparse pool entry for a decoded building slot on freshly pre-filled pools.
 * Precondition: pools must be pre-reserved exactly via `createFactoryStoreForDecode` +
 * `reserveRemainingDecodedPools`; avoids redundant `-1`/`0` inner fill loops.
 */
export function allocDecodedSparseEntry(
  store: FactoryStore,
  slot: number,
  kindCode: KindCode,
): void {
  switch (kindCode) {
    case KIND_CODE.Sorter: {
      const pool = store.sorterPool;
      const idx = pool.count++;
      pool.ownerSlot[idx] = slot;
      pool.inRotW[idx] = 1;
      pool.outRotW[idx] = 1;
      store.sparseIndex[slot] = idx;
      return;
    }
    case KIND_CODE.Splitter: {
      const pool = store.splitterPool;
      const idx = pool.count++;
      pool.ownerSlot[idx] = slot;
      store.sparseIndex[slot] = idx;
      return;
    }
    case KIND_CODE.Lab: {
      const pool = store.labPool;
      const idx = pool.count++;
      pool.ownerSlot[idx] = slot;
      store.sparseIndex[slot] = idx;
      return;
    }
    case KIND_CODE.TrafficMonitor: {
      const pool = store.monitorPool;
      const idx = pool.count++;
      pool.ownerSlot[idx] = slot;
      pool.periodTicks[idx] = 360;
      pool.comparison[idx] = 5;
      pool.passColor[idx] = 113;
      pool.failColor[idx] = 13;
      pool.toneId[idx] = 20;
      pool.volume[idx] = 80;
      pool.soundPitch[idx] = 35;
      pool.repeatSound[idx] = 1;
      pool.soundLength[idx] = 40000;
      pool.warningIconId[idx] = 402;
      pool.innerFalloff[idx] = 240;
      pool.outerFalloff[idx] = 720;
      store.sparseIndex[slot] = idx;
      return;
    }
    case KIND_CODE.HoloBeacon: {
      allocHoloBeaconEntry(store, slot);
      return;
    }
    case KIND_CODE.SprayCoater: {
      const pool = store.sprayCoaterPool;
      const idx = pool.count++;
      pool.ownerSlot[idx] = slot;
      store.sparseIndex[slot] = idx;
      return;
    }
    case KIND_CODE.DepotMkI:
    case KIND_CODE.DepotMkII: {
      const pool = store.depotPool;
      const idx = pool.count++;
      pool.ownerSlot[idx] = slot;
      pool.cellCount[idx] = kindCode === KIND_CODE.DepotMkI ? 30 : 60;
      store.sparseIndex[slot] = idx;
      return;
    }
    case KIND_CODE.BattlefieldAnalysisBase: {
      const pool = store.depotPool;
      const idx = pool.count++;
      pool.ownerSlot[idx] = slot;
      pool.bannedCount[idx] = 10;
      pool.cellCount[idx] = 60;
      pool.combatDroneMask[idx] = BATTLE_BASE_DEFAULT_DRONE_MASK;
      store.sparseIndex[slot] = idx;
      return;
    }
    case KIND_CODE.StorageTank: {
      const pool = store.tankPool;
      const idx = pool.count++;
      pool.ownerSlot[idx] = slot;
      store.sparseIndex[slot] = idx;
      return;
    }
    case KIND_CODE.RayReceiver:
    case KIND_CODE.EnergyExchanger:
    case KIND_CODE.MiningMachine:
    case KIND_CODE.WaterPump:
    case KIND_CODE.OilExtractor:
    case KIND_CODE.AutomaticPiler: {
      const pool = store.port4Pool;
      const idx = pool.count++;
      pool.ownerSlot[idx] = slot;
      store.sparseIndex[slot] = idx;
      return;
    }
    case KIND_CODE.Fractionator: {
      const pool = store.fractionatorPool;
      const idx = pool.count++;
      pool.ownerSlot[idx] = slot;
      store.sparseIndex[slot] = idx;
      return;
    }
    case KIND_CODE.PlanetaryLogisticsStation:
      allocStationEntry(store, slot, "planetary");
      return;
    case KIND_CODE.InterstellarLogisticsStation:
      allocStationEntry(store, slot, "interstellar");
      return;
    case KIND_CODE.AdvancedMiningMachine:
      allocStationEntry(store, slot, "advancedMiner");
      return;
    case KIND_CODE.AssemblingMachine:
    case KIND_CODE.Smelter:
    case KIND_CODE.ChemicalPlant:
    case KIND_CODE.OilRefinery:
    case KIND_CODE.MiniatureParticleCollider:
    case KIND_CODE.ThermalPowerPlant:
    case KIND_CODE.ArtificialStar:
    case KIND_CODE.MiniFusionPowerPlant:
    case KIND_CODE.EMRailEjector:
    case KIND_CODE.VerticalLaunchingSilo: {
      const pool = store.productionPool;
      const idx = pool.count++;
      pool.ownerSlot[idx] = slot;
      store.sparseIndex[slot] = idx;
      return;
    }
    default:
      return;
  }
}

/** Resolves `buildingId` to its dense slot in `[0..count - 1]`, or `-1` if missing or removed. */
export function slotOf(store: FactoryStore, buildingId: number): number {
  if (!Number.isInteger(buildingId) || buildingId < 1) {
    return -1;
  }
  if (buildingId < store.idToSlot.length) {
    return store.idToSlot[buildingId] ?? -1;
  }
  return store.overflowIdToSlot?.get(buildingId) ?? -1;
}

/** Resolves `buildingId` to its dense slot or throws `FactoryError("BUILDING_REMOVED")`. */
export function requireSlot(store: FactoryStore, buildingId: number): number {
  const slot = slotOf(store, buildingId);
  if (slot < 0) {
    throw new FactoryError(
      FactoryErrorCode.BUILDING_REMOVED,
      `Building ${buildingId} has been removed or does not exist.`,
    );
  }
  return slot;
}

/** Registers or updates `id -> slot` in `idToSlot` (falling back to overflow map only for huge IDs). */
export function indexBuildingId(store: FactoryStore, id: number, slot: number): void {
  if (id < store.idToSlot.length) {
    store.idToSlot[id] = slot;
    return;
  }
  if (
    id < MAX_DENSE_ID_CAPACITY &&
    id <= Math.max(store.idToSlot.length * 4, store.count * 4 + 256)
  ) {
    let nextLen = store.idToSlot.length;
    while (nextLen <= id) {
      nextLen *= 2;
    }
    store.idToSlot = growInt32(store.idToSlot, Math.min(nextLen, MAX_DENSE_ID_CAPACITY), -1);
    // Drain entries newly covered by the grown dense array so `slotOf` keeps dense and overflow lookups disjoint.
    const existingOverflow = store.overflowIdToSlot;
    if (existingOverflow !== null) {
      const denseLen = store.idToSlot.length;
      for (const [overflowId, overflowSlot] of existingOverflow) {
        if (overflowId < denseLen) {
          store.idToSlot[overflowId] = overflowSlot;
          existingOverflow.delete(overflowId);
        }
      }
      if (existingOverflow.size === 0) {
        store.overflowIdToSlot = null;
      }
    }
    if (id < store.idToSlot.length) {
      store.idToSlot[id] = slot;
      return;
    }
  }
  let overflow = store.overflowIdToSlot;
  if (overflow === null) {
    overflow = new Map();
    store.overflowIdToSlot = overflow;
  }
  if (slot < 0) {
    overflow.delete(id);
  } else {
    overflow.set(id, slot);
  }
}

/** Clears `id` from the ID lookup table. */
export function unindexBuildingId(store: FactoryStore, id: number): void {
  if (id < store.idToSlot.length) {
    store.idToSlot[id] = -1;
  }
  store.overflowIdToSlot?.delete(id);
}

export function ensurePrimaryCapacity(store: FactoryStore, needed: number): void {
  if (needed <= store.capacity) {
    return;
  }
  let cap = Math.max(INITIAL_CAPACITY, store.capacity);
  while (cap < needed) {
    cap *= 2;
  }
  store.buildingId = growInt32(store.buildingId, cap);
  store.slotGen = growUint32(store.slotGen, cap);
  store.kind = growUint8(store.kind, cap);
  store.itemId = growUint16(store.itemId, cap);
  store.variant = growUint8(store.variant, cap);
  store.posX = growFloat32(store.posX, cap);
  store.posY = growFloat32(store.posY, cap);
  store.posZ = growFloat32(store.posZ, cap);
  store.endPosX = growFloat32(store.endPosX, cap);
  store.endPosY = growFloat32(store.endPosY, cap);
  store.endPosZ = growFloat32(store.endPosZ, cap);
  store.yaw = growFloat32(store.yaw, cap);
  store.tilt = growFloat32(store.tilt, cap);
  store.flags = growUint32(store.flags, cap);
  store.recipeId = growUint16(store.recipeId, cap);
  store.filterId = growUint16(store.filterId, cap);
  store.beltOutSlot = growInt32(store.beltOutSlot, cap, -1);
  store.stackBottomSlot = growInt32(store.stackBottomSlot, cap, -1);
  store.stackTopSlot = growInt32(store.stackTopSlot, cap, -1);
  store.sparseIndex = growInt32(store.sparseIndex, cap, -1);
  store.capacity = cap;
}

function ensureEdgeCapacity(store: FactoryStore, needed: number): void {
  if (needed <= store.edgeCapacity) {
    return;
  }
  let cap = Math.max(INITIAL_CAPACITY, store.edgeCapacity);
  while (cap < needed) {
    cap *= 2;
  }
  store.edgeKind = growUint8(store.edgeKind, cap);
  store.edgeFromSlot = growInt32(store.edgeFromSlot, cap, -1);
  store.edgeToSlot = growInt32(store.edgeToSlot, cap, -1);
  store.edgeFromIndex = growUint8(store.edgeFromIndex, cap);
  store.edgeToIndex = growUint8(store.edgeToIndex, cap);
  store.edgeOffset = growInt8(store.edgeOffset, cap);
  store.edgeCapacity = cap;
}

function ensureBeltPoolCapacity(pool: BeltPool, needed: number): void {
  if (needed <= pool.capacity) {
    return;
  }
  let cap = Math.max(16, pool.capacity);
  while (cap < needed) {
    cap *= 2;
  }
  pool.ownerSlot = growInt32(pool.ownerSlot, cap, -1);
  pool.occupiedEndpoints = growUint16(pool.occupiedEndpoints, cap);
  pool.signalIconId = growUint16(pool.signalIconId, cap);
  pool.signalNumber = growFloat32(pool.signalNumber, cap);
  pool.inBeltCount = growUint8(pool.inBeltCount, cap);
  pool.inBeltSlots = growInt32(pool.inBeltSlots, cap * 3, -1);
  pool.inBeltEndIndices = growUint8(pool.inBeltEndIndices, cap * 3);
  pool.inBeltEdges = growInt32(pool.inBeltEdges, cap * 3, -1);
  pool.outEdgeId = growInt32(pool.outEdgeId, cap, -1);
  pool.inPortBuildingSlot = growInt32(pool.inPortBuildingSlot, cap, -1);
  pool.inPortIndex = growInt8(pool.inPortIndex, cap, -1);
  pool.inPortEdgeId = growInt32(pool.inPortEdgeId, cap, -1);
  pool.outPortBuildingSlot = growInt32(pool.outPortBuildingSlot, cap, -1);
  pool.outPortIndex = growInt8(pool.outPortIndex, cap, -1);
  pool.outPortEdgeId = growInt32(pool.outPortEdgeId, cap, -1);
  pool.aux.length = cap;
  pool.capacity = cap;
}

function ensureSorterPoolCapacity(pool: SorterPool, needed: number): void {
  if (needed <= pool.capacity) {
    return;
  }
  let cap = Math.max(16, pool.capacity);
  while (cap < needed) {
    cap *= 2;
  }
  pool.ownerSlot = growInt32(pool.ownerSlot, cap, -1);
  pool.inRotX = growFloat32(pool.inRotX, cap);
  pool.inRotY = growFloat32(pool.inRotY, cap);
  pool.inRotZ = growFloat32(pool.inRotZ, cap);
  pool.inRotW = growFloat32(pool.inRotW, cap);
  pool.outRotX = growFloat32(pool.outRotX, cap);
  pool.outRotY = growFloat32(pool.outRotY, cap);
  pool.outRotZ = growFloat32(pool.outRotZ, cap);
  pool.outRotW = growFloat32(pool.outRotW, cap);
  pool.inTargetKind = growUint8(pool.inTargetKind, cap);
  pool.inTargetSlot = growInt32(pool.inTargetSlot, cap, -1);
  pool.inTargetSubIndex = growUint8(pool.inTargetSubIndex, cap);
  pool.inOffset = growInt8(pool.inOffset, cap);
  pool.inEdgeId = growInt32(pool.inEdgeId, cap, -1);
  pool.outTargetKind = growUint8(pool.outTargetKind, cap);
  pool.outTargetSlot = growInt32(pool.outTargetSlot, cap, -1);
  pool.outTargetSubIndex = growUint8(pool.outTargetSubIndex, cap);
  pool.outOffset = growInt8(pool.outOffset, cap);
  pool.outEdgeId = growInt32(pool.outEdgeId, cap, -1);
  pool.nativeSpan = growUint8(pool.nativeSpan, cap);
  pool.capacity = cap;
}

function ensurePortPoolCapacity(pool: PortPool, needed: number): void {
  if (needed <= pool.capacity) {
    return;
  }
  let cap = Math.max(16, pool.capacity);
  while (cap < needed) {
    cap *= 2;
  }
  const stride = pool.stride;
  pool.ownerSlot = growInt32(pool.ownerSlot, cap, -1);
  pool.portBeltSlots = growInt32(pool.portBeltSlots, cap * stride, -1);
  pool.portDirs = growUint8(pool.portDirs, cap * stride);
  pool.portEdges = growInt32(pool.portEdges, cap * stride, -1);
  pool.capacity = cap;
}

function ensureSplitterPoolCapacity(pool: SplitterPool, needed: number): void {
  const prevCap = pool.capacity;
  ensurePortPoolCapacity(pool, needed);
  if (pool.capacity === prevCap) {
    return;
  }
  const cap = pool.capacity;
  pool.priorityInputPort = growInt8(pool.priorityInputPort, cap, -1);
  pool.priorityOutputPort = growInt8(pool.priorityOutputPort, cap, -1);
  pool.priorityPresets = growUint8(pool.priorityPresets, cap);
  pool.priorityFilterPresetId = growUint16(pool.priorityFilterPresetId, cap);
}

function ensureSlotPoolCapacity(pool: SlotPool, needed: number): void {
  if (needed <= pool.capacity) {
    return;
  }
  let cap = Math.max(16, pool.capacity);
  while (cap < needed) {
    cap *= 2;
  }
  pool.ownerSlot = growInt32(pool.ownerSlot, cap, -1);
  pool.slotSorterSlots = growInt32(pool.slotSorterSlots, cap * 12, -1);
  pool.slotDirs = growUint8(pool.slotDirs, cap * 12);
  pool.slotEdges = growInt32(pool.slotEdges, cap * 12, -1);
  pool.capacity = cap;
}

function ensureDepotPoolCapacity(pool: DepotPool, needed: number): void {
  const prevCap = pool.capacity;
  ensureSlotPoolCapacity(pool, needed);
  if (pool.capacity === prevCap) {
    return;
  }
  const cap = pool.capacity;
  pool.bannedCount = growUint8(pool.bannedCount, cap);
  pool.cellCount = growUint8(pool.cellCount, cap);
  pool.cellFilters = growUint16(pool.cellFilters, cap * 60);
  pool.combatDroneMask = growUint32(pool.combatDroneMask, cap);
}

function ensureMonitorPoolCapacity(pool: MonitorPool, needed: number): void {
  if (needed <= pool.capacity) {
    return;
  }
  let cap = Math.max(16, pool.capacity);
  while (cap < needed) {
    cap *= 2;
  }
  pool.ownerSlot = growInt32(pool.ownerSlot, cap, -1);
  pool.offset = growInt8(pool.offset, cap);
  pool.targetCargoBytes = growInt32(pool.targetCargoBytes, cap);
  pool.periodTicks = growUint16(pool.periodTicks, cap);
  pool.comparison = growUint8(pool.comparison, cap);
  pool.warningTrigger = growUint8(pool.warningTrigger, cap);
  pool.speakerTrigger = growUint8(pool.speakerTrigger, cap);
  pool.passColor = growUint8(pool.passColor, cap);
  pool.failColor = growUint8(pool.failColor, cap);
  pool.toneId = growUint8(pool.toneId, cap);
  pool.volume = growUint8(pool.volume, cap);
  pool.soundPitch = growUint8(pool.soundPitch, cap);
  pool.repeatSound = growUint8(pool.repeatSound, cap);
  pool.soundLength = growInt32(pool.soundLength, cap);
  pool.warningIconId = growUint16(pool.warningIconId, cap);
  pool.innerFalloff = growUint16(pool.innerFalloff, cap);
  pool.outerFalloff = growUint16(pool.outerFalloff, cap);
  pool.sandboxMode = growUint8(pool.sandboxMode, cap);
  pool.digitalSignalChannel = growUint16(pool.digitalSignalChannel, cap);
  pool.capacity = cap;
}

function ensureHoloBeaconPoolCapacity(pool: HoloBeaconPool, needed: number): void {
  if (needed <= pool.capacity) {
    return;
  }
  let cap = Math.max(16, pool.capacity);
  while (cap < needed) {
    cap *= 2;
  }
  pool.ownerSlot = growInt32(pool.ownerSlot, cap, -1);
  pool.color = growUint8(pool.color, cap);
  pool.heightCm = growUint16(pool.heightCm, cap);
  pool.radiusCm = growUint16(pool.radiusCm, cap);
  pool.visibility = growUint8(pool.visibility, cap);
  pool.detailLevel = growUint8(pool.detailLevel, cap);
  pool.iconId = growUint16(pool.iconId, cap);
  pool.digitalSignalChannel = growUint16(pool.digitalSignalChannel, cap);
  pool.attractDarkFogRelay = growUint8(pool.attractDarkFogRelay, cap);
  while (pool.word.length < cap) {
    pool.word.push("");
    pool.tags.push(Object.freeze([]));
    pool.name.push("");
    pool.comment.push("");
    pool.commentColors.push(undefined);
  }
  pool.capacity = cap;
}

function ensureStationPoolCapacity(pool: StationPool, needed: number): void {
  const prevCap = pool.capacity;
  ensurePortPoolCapacity(pool, needed);
  if (pool.capacity === prevCap) {
    return;
  }
  const cap = pool.capacity;
  pool.storageCount = growUint8(pool.storageCount, cap);
  pool.storeItemId = growUint16(pool.storeItemId, cap * STATION_STORAGE_STRIDE);
  pool.storeMaxCount = growInt32(pool.storeMaxCount, cap * STATION_STORAGE_STRIDE);
  pool.storeSandboxMode = growUint8(pool.storeSandboxMode, cap * STATION_STORAGE_STRIDE);
  pool.storeSandboxProliferator = growFloat32(
    pool.storeSandboxProliferator,
    cap * STATION_STORAGE_STRIDE,
  );
  pool.localModes = growUint8(pool.localModes, cap * STATION_STORAGE_STRIDE);
  pool.remoteModes = growUint8(pool.remoteModes, cap * STATION_STORAGE_STRIDE);
  pool.portBindings = growInt8(pool.portBindings, cap * STATION_PORT_STRIDE, -1);
  pool.maxChargePower = growFloat32(pool.maxChargePower, cap);
  pool.outputStackSize = growUint8(pool.outputStackSize, cap);
  pool.droneRange = growFloat32(pool.droneRange, cap);
  pool.minDroneLoad = growUint8(pool.minDroneLoad, cap);
  pool.droneAutoReplenish = growUint8(pool.droneAutoReplenish, cap);
  pool.vesselRange = growFloat32(pool.vesselRange, cap);
  pool.includeOrbitalCollector = growUint8(pool.includeOrbitalCollector, cap);
  pool.warpDistance = growFloat32(pool.warpDistance, cap);
  pool.warperRequired = growUint8(pool.warperRequired, cap);
  pool.minVesselLoad = growUint8(pool.minVesselLoad, cap);
  pool.vesselAutoReplenish = growUint8(pool.vesselAutoReplenish, cap);
  pool.miningSpeed = growUint16(pool.miningSpeed, cap);
}

function ensureSprayCoaterPoolCapacity(pool: SprayCoaterPool, needed: number): void {
  if (needed <= pool.capacity) {
    return;
  }
  let cap = Math.max(16, pool.capacity);
  while (cap < needed) {
    cap *= 2;
  }
  pool.ownerSlot = growInt32(pool.ownerSlot, cap, -1);
  pool.capacity = cap;
}

/** Ensures a `BeltPool` entry exists for conveyor belt `slot` and returns its pool index. */
export function ensureBeltPoolEntry(store: FactoryStore, slot: number): number {
  const existing = store.sparseIndex[slot] ?? -1;
  if (existing >= 0) {
    return existing;
  }
  const pool = store.beltPool;
  const idx = pool.count;
  ensureBeltPoolCapacity(pool, idx + 1);
  pool.count = idx + 1;
  pool.ownerSlot[idx] = slot;
  pool.occupiedEndpoints[idx] = 0;
  pool.signalIconId[idx] = 0;
  pool.signalNumber[idx] = 0;
  pool.inBeltCount[idx] = 0;
  const base3 = idx * 3;
  pool.inBeltSlots[base3] = -1;
  pool.inBeltSlots[base3 + 1] = -1;
  pool.inBeltSlots[base3 + 2] = -1;
  pool.inBeltEndIndices[base3] = 0;
  pool.inBeltEndIndices[base3 + 1] = 0;
  pool.inBeltEndIndices[base3 + 2] = 0;
  pool.inBeltEdges[base3] = -1;
  pool.inBeltEdges[base3 + 1] = -1;
  pool.inBeltEdges[base3 + 2] = -1;
  pool.outEdgeId[idx] = -1;
  pool.inPortBuildingSlot[idx] = -1;
  pool.inPortIndex[idx] = -1;
  pool.inPortEdgeId[idx] = -1;
  pool.outPortBuildingSlot[idx] = -1;
  pool.outPortIndex[idx] = -1;
  pool.outPortEdgeId[idx] = -1;
  pool.aux[idx] = undefined;
  store.sparseIndex[slot] = idx;
  return idx;
}

/** Ensures a `BeltAux` object exists for belt pool entry `poolIdx`. */
export function ensureBeltAux(pool: BeltPool, poolIdx: number): BeltAux {
  let aux = pool.aux[poolIdx];
  if (aux === undefined) {
    aux = {
      inputSorterSlots: [],
      outputSorterSlots: [],
    };
    pool.aux[poolIdx] = aux;
    pool.auxCount += 1;
  }
  return aux;
}

function allocSorterEntryValues(
  store: FactoryStore,
  slot: number,
  inRotX: number,
  inRotY: number,
  inRotZ: number,
  inRotW: number,
  outRotX: number,
  outRotY: number,
  outRotZ: number,
  outRotW: number,
): number {
  const pool = store.sorterPool;
  const idx = pool.count;
  ensureSorterPoolCapacity(pool, idx + 1);
  pool.count = idx + 1;
  pool.ownerSlot[idx] = slot;
  pool.inRotX[idx] = inRotX;
  pool.inRotY[idx] = inRotY;
  pool.inRotZ[idx] = inRotZ;
  pool.inRotW[idx] = inRotW;
  pool.outRotX[idx] = outRotX;
  pool.outRotY[idx] = outRotY;
  pool.outRotZ[idx] = outRotZ;
  pool.outRotW[idx] = outRotW;
  pool.inTargetKind[idx] = SORTER_TARGET_KIND.None;
  pool.inTargetSlot[idx] = -1;
  pool.inTargetSubIndex[idx] = 0;
  pool.inOffset[idx] = 0;
  pool.inEdgeId[idx] = -1;
  pool.outTargetKind[idx] = SORTER_TARGET_KIND.None;
  pool.outTargetSlot[idx] = -1;
  pool.outTargetSubIndex[idx] = 0;
  pool.outOffset[idx] = 0;
  pool.outEdgeId[idx] = -1;
  pool.nativeSpan[idx] = 0;
  store.sparseIndex[slot] = idx;
  return idx;
}

function allocSorterEntry(
  store: FactoryStore,
  slot: number,
  inRot: Quaternion,
  outRot: Quaternion,
): number {
  return allocSorterEntryValues(
    store,
    slot,
    inRot.x,
    inRot.y,
    inRot.z,
    inRot.w,
    outRot.x,
    outRot.y,
    outRot.z,
    outRot.w,
  );
}

function allocPortEntry(pool: PortPool, store: FactoryStore, slot: number): number {
  const idx = pool.count;
  ensurePortPoolCapacity(pool, idx + 1);
  pool.count = idx + 1;
  pool.ownerSlot[idx] = slot;
  const base = idx * pool.stride;
  for (let i = 0; i < pool.stride; i += 1) {
    pool.portBeltSlots[base + i] = -1;
    pool.portDirs[base + i] = PORT_DIR.None;
    pool.portEdges[base + i] = -1;
  }
  store.sparseIndex[slot] = idx;
  return idx;
}

function allocSplitterEntry(store: FactoryStore, slot: number): number {
  const pool = store.splitterPool;
  const idx = pool.count;
  ensureSplitterPoolCapacity(pool, idx + 1);
  pool.count = idx + 1;
  pool.ownerSlot[idx] = slot;
  const base = idx * 4;
  for (let i = 0; i < 4; i += 1) {
    pool.portBeltSlots[base + i] = -1;
    pool.portDirs[base + i] = PORT_DIR.None;
    pool.portEdges[base + i] = -1;
  }
  pool.priorityInputPort[idx] = -1;
  pool.priorityOutputPort[idx] = -1;
  pool.priorityPresets[idx] = 0;
  pool.priorityFilterPresetId[idx] = 0;
  store.sparseIndex[slot] = idx;
  return idx;
}

function allocSlotEntry(pool: SlotPool, store: FactoryStore, slot: number): number {
  const idx = pool.count;
  ensureSlotPoolCapacity(pool, idx + 1);
  pool.count = idx + 1;
  pool.ownerSlot[idx] = slot;
  const base = idx * 12;
  for (let i = 0; i < 12; i += 1) {
    pool.slotSorterSlots[base + i] = -1;
    pool.slotDirs[base + i] = SLOT_DIR.None;
    pool.slotEdges[base + i] = -1;
  }
  store.sparseIndex[slot] = idx;
  return idx;
}

function allocDepotEntry(
  store: FactoryStore,
  slot: number,
  cellCount: number,
  defaultBannedCount: number,
  defaultCombatDroneMask: number,
): number {
  const pool = store.depotPool;
  const idx = pool.count;
  ensureDepotPoolCapacity(pool, idx + 1);
  pool.count = idx + 1;
  pool.ownerSlot[idx] = slot;
  const base12 = idx * 12;
  for (let i = 0; i < 12; i += 1) {
    pool.slotSorterSlots[base12 + i] = -1;
    pool.slotDirs[base12 + i] = SLOT_DIR.None;
    pool.slotEdges[base12 + i] = -1;
  }
  pool.bannedCount[idx] = defaultBannedCount;
  pool.cellCount[idx] = cellCount;
  pool.combatDroneMask[idx] = defaultCombatDroneMask;
  const base60 = idx * 60;
  pool.cellFilters.fill(0, base60, base60 + 60);
  store.sparseIndex[slot] = idx;
  return idx;
}

function allocMonitorEntry(store: FactoryStore, slot: number): number {
  const pool = store.monitorPool;
  const idx = pool.count;
  ensureMonitorPoolCapacity(pool, idx + 1);
  pool.count = idx + 1;
  pool.ownerSlot[idx] = slot;
  pool.offset[idx] = 0;
  pool.targetCargoBytes[idx] = 0;
  pool.periodTicks[idx] = 360;
  pool.comparison[idx] = 5;
  pool.warningTrigger[idx] = 0;
  pool.speakerTrigger[idx] = 0;
  pool.passColor[idx] = 113;
  pool.failColor[idx] = 13;
  pool.toneId[idx] = 20;
  pool.volume[idx] = 80;
  pool.soundPitch[idx] = 35;
  pool.repeatSound[idx] = 1;
  pool.soundLength[idx] = 40000;
  pool.warningIconId[idx] = 402;
  pool.innerFalloff[idx] = 240;
  pool.outerFalloff[idx] = 720;
  pool.sandboxMode[idx] = 0;
  pool.digitalSignalChannel[idx] = 0;
  store.sparseIndex[slot] = idx;
  return idx;
}

function allocHoloBeaconEntry(store: FactoryStore, slot: number): number {
  const pool = store.holoBeaconPool;
  const idx = pool.count;
  ensureHoloBeaconPoolCapacity(pool, idx + 1);
  pool.count = idx + 1;
  pool.ownerSlot[idx] = slot;
  pool.color[idx] = HOLO_BEACON_DEFAULT_COLOR;
  pool.heightCm[idx] = HOLO_BEACON_DEFAULT_HEIGHT_CM;
  pool.radiusCm[idx] = HOLO_BEACON_DEFAULT_RADIUS_CM;
  pool.visibility[idx] = HOLO_BEACON_DEFAULT_VISIBILITY;
  pool.detailLevel[idx] = HOLO_BEACON_DEFAULT_DETAIL_LEVEL;
  pool.iconId[idx] = 0;
  pool.digitalSignalChannel[idx] = 0;
  pool.attractDarkFogRelay[idx] = 0;
  pool.word[idx] = "";
  pool.tags[idx] = Object.freeze([]);
  pool.name[idx] = "";
  pool.comment[idx] = "";
  pool.commentColors[idx] = undefined;
  store.sparseIndex[slot] = idx;
  return idx;
}

function allocStationEntry(
  store: FactoryStore,
  slot: number,
  mode: "planetary" | "interstellar" | "advancedMiner",
): number {
  const pool = store.stationPool;
  const idx = pool.count;
  ensureStationPoolCapacity(pool, idx + 1);
  pool.count = idx + 1;
  pool.ownerSlot[idx] = slot;
  const base12 = idx * STATION_PORT_STRIDE;
  for (let i = 0; i < STATION_PORT_STRIDE; i += 1) {
    pool.portBeltSlots[base12 + i] = -1;
    pool.portDirs[base12 + i] = PORT_DIR.None;
    pool.portEdges[base12 + i] = -1;
    pool.portBindings[base12 + i] = -1;
  }
  const base5 = idx * STATION_STORAGE_STRIDE;
  for (let i = 0; i < STATION_STORAGE_STRIDE; i += 1) {
    pool.storeItemId[base5 + i] = 0;
    pool.storeMaxCount[base5 + i] = 0;
    pool.storeSandboxMode[base5 + i] = 0;
    pool.storeSandboxProliferator[base5 + i] = 0;
    pool.localModes[base5 + i] = 0;
    pool.remoteModes[base5 + i] = 0;
  }
  if (mode === "advancedMiner") {
    pool.storageCount[idx] = 1;
    pool.storeMaxCount[base5] = 10000;
    pool.localModes[base5] = 1; // TransportMode.Supply
    pool.maxChargePower[idx] = 0;
    pool.outputStackSize[idx] = 0;
    pool.droneRange[idx] = 0;
    pool.minDroneLoad[idx] = 0;
    pool.droneAutoReplenish[idx] = 0;
    pool.vesselRange[idx] = 0;
    pool.includeOrbitalCollector[idx] = 0;
    pool.warpDistance[idx] = 0;
    pool.warperRequired[idx] = 0;
    pool.minVesselLoad[idx] = 0;
    pool.vesselAutoReplenish[idx] = 0;
    pool.miningSpeed[idx] = 100;
  } else {
    const isInterstellar = mode === "interstellar";
    pool.storageCount[idx] = isInterstellar ? 5 : 4;
    pool.maxChargePower[idx] = isInterstellar ? 60 : 12;
    pool.outputStackSize[idx] = 0;
    pool.droneRange[idx] = 180;
    pool.minDroneLoad[idx] = 10;
    pool.droneAutoReplenish[idx] = 0;
    pool.vesselRange[idx] = 0;
    pool.includeOrbitalCollector[idx] = isInterstellar ? 1 : 0;
    pool.warpDistance[idx] = 12;
    pool.warperRequired[idx] = 1;
    pool.minVesselLoad[idx] = 100;
    pool.vesselAutoReplenish[idx] = 0;
    pool.miningSpeed[idx] = 0;
  }
  store.sparseIndex[slot] = idx;
  return idx;
}

function allocSprayCoaterEntry(store: FactoryStore, slot: number): number {
  const pool = store.sprayCoaterPool;
  const idx = pool.count;
  ensureSprayCoaterPoolCapacity(pool, idx + 1);
  pool.count = idx + 1;
  pool.ownerSlot[idx] = slot;
  store.sparseIndex[slot] = idx;
  return idx;
}

function freeBeltPoolEntry(store: FactoryStore, idx: number): void {
  const pool = store.beltPool;
  if (pool.aux[idx] !== undefined) {
    pool.auxCount -= 1;
  }
  const last = pool.count - 1;
  pool.count = last;
  if (idx !== last) {
    const movedOwner = pool.ownerSlot[last] ?? -1;
    pool.ownerSlot[idx] = movedOwner;
    pool.occupiedEndpoints[idx] = pool.occupiedEndpoints[last] ?? 0;
    pool.signalIconId[idx] = pool.signalIconId[last] ?? 0;
    pool.signalNumber[idx] = pool.signalNumber[last] ?? 0;
    pool.inBeltCount[idx] = pool.inBeltCount[last] ?? 0;
    const dst3 = idx * 3;
    const src3 = last * 3;
    for (let k = 0; k < 3; k += 1) {
      pool.inBeltSlots[dst3 + k] = pool.inBeltSlots[src3 + k] ?? -1;
      pool.inBeltEndIndices[dst3 + k] = pool.inBeltEndIndices[src3 + k] ?? 0;
      pool.inBeltEdges[dst3 + k] = pool.inBeltEdges[src3 + k] ?? -1;
    }
    pool.outEdgeId[idx] = pool.outEdgeId[last] ?? -1;
    pool.inPortBuildingSlot[idx] = pool.inPortBuildingSlot[last] ?? -1;
    pool.inPortIndex[idx] = pool.inPortIndex[last] ?? -1;
    pool.inPortEdgeId[idx] = pool.inPortEdgeId[last] ?? -1;
    pool.outPortBuildingSlot[idx] = pool.outPortBuildingSlot[last] ?? -1;
    pool.outPortIndex[idx] = pool.outPortIndex[last] ?? -1;
    pool.outPortEdgeId[idx] = pool.outPortEdgeId[last] ?? -1;
    pool.aux[idx] = pool.aux[last];
    if (movedOwner >= 0) {
      store.sparseIndex[movedOwner] = idx;
    }
  }
  pool.aux[last] = undefined;
  pool.ownerSlot[last] = -1;
}

function freeSorterPoolEntry(store: FactoryStore, idx: number): void {
  const pool = store.sorterPool;
  const last = pool.count - 1;
  pool.count = last;
  if (idx !== last) {
    const movedOwner = pool.ownerSlot[last] ?? -1;
    pool.ownerSlot[idx] = movedOwner;
    pool.inRotX[idx] = pool.inRotX[last] ?? 0;
    pool.inRotY[idx] = pool.inRotY[last] ?? 0;
    pool.inRotZ[idx] = pool.inRotZ[last] ?? 0;
    pool.inRotW[idx] = pool.inRotW[last] ?? 0;
    pool.outRotX[idx] = pool.outRotX[last] ?? 0;
    pool.outRotY[idx] = pool.outRotY[last] ?? 0;
    pool.outRotZ[idx] = pool.outRotZ[last] ?? 0;
    pool.outRotW[idx] = pool.outRotW[last] ?? 0;
    pool.inTargetKind[idx] = pool.inTargetKind[last] ?? 0;
    pool.inTargetSlot[idx] = pool.inTargetSlot[last] ?? -1;
    pool.inTargetSubIndex[idx] = pool.inTargetSubIndex[last] ?? 0;
    pool.inOffset[idx] = pool.inOffset[last] ?? 0;
    pool.inEdgeId[idx] = pool.inEdgeId[last] ?? -1;
    pool.outTargetKind[idx] = pool.outTargetKind[last] ?? 0;
    pool.outTargetSlot[idx] = pool.outTargetSlot[last] ?? -1;
    pool.outTargetSubIndex[idx] = pool.outTargetSubIndex[last] ?? 0;
    pool.outOffset[idx] = pool.outOffset[last] ?? 0;
    pool.outEdgeId[idx] = pool.outEdgeId[last] ?? -1;
    pool.nativeSpan[idx] = pool.nativeSpan[last] ?? 0;
    if (movedOwner >= 0) {
      store.sparseIndex[movedOwner] = idx;
    }
  }
  pool.ownerSlot[last] = -1;
}

function copyPortEntry(pool: PortPool, dstIdx: number, srcIdx: number): void {
  const stride = pool.stride;
  const dstBase = dstIdx * stride;
  const srcBase = srcIdx * stride;
  for (let i = 0; i < stride; i += 1) {
    pool.portBeltSlots[dstBase + i] = pool.portBeltSlots[srcBase + i] ?? -1;
    pool.portDirs[dstBase + i] = pool.portDirs[srcBase + i] ?? 0;
    pool.portEdges[dstBase + i] = pool.portEdges[srcBase + i] ?? -1;
  }
}

function freePortPoolEntry(store: FactoryStore, pool: PortPool, idx: number): void {
  const last = pool.count - 1;
  pool.count = last;
  if (idx !== last) {
    const movedOwner = pool.ownerSlot[last] ?? -1;
    pool.ownerSlot[idx] = movedOwner;
    copyPortEntry(pool, idx, last);
    if (movedOwner >= 0) {
      store.sparseIndex[movedOwner] = idx;
    }
  }
  pool.ownerSlot[last] = -1;
}

function freeSplitterPoolEntry(store: FactoryStore, idx: number): void {
  const pool = store.splitterPool;
  const last = pool.count - 1;
  pool.count = last;
  if (idx !== last) {
    const movedOwner = pool.ownerSlot[last] ?? -1;
    pool.ownerSlot[idx] = movedOwner;
    copyPortEntry(pool, idx, last);
    pool.priorityInputPort[idx] = pool.priorityInputPort[last] ?? -1;
    pool.priorityOutputPort[idx] = pool.priorityOutputPort[last] ?? -1;
    pool.priorityPresets[idx] = pool.priorityPresets[last] ?? 0;
    pool.priorityFilterPresetId[idx] = pool.priorityFilterPresetId[last] ?? 0;
    if (movedOwner >= 0) {
      store.sparseIndex[movedOwner] = idx;
    }
  }
  pool.ownerSlot[last] = -1;
}

function copySlotEntry(pool: SlotPool, dstIdx: number, srcIdx: number): void {
  const dstBase = dstIdx * 12;
  const srcBase = srcIdx * 12;
  for (let i = 0; i < 12; i += 1) {
    pool.slotSorterSlots[dstBase + i] = pool.slotSorterSlots[srcBase + i] ?? -1;
    pool.slotDirs[dstBase + i] = pool.slotDirs[srcBase + i] ?? 0;
    pool.slotEdges[dstBase + i] = pool.slotEdges[srcBase + i] ?? -1;
  }
}

function freeSlotPoolEntry(store: FactoryStore, pool: SlotPool, idx: number): void {
  const last = pool.count - 1;
  pool.count = last;
  if (idx !== last) {
    const movedOwner = pool.ownerSlot[last] ?? -1;
    pool.ownerSlot[idx] = movedOwner;
    copySlotEntry(pool, idx, last);
    if (movedOwner >= 0) {
      store.sparseIndex[movedOwner] = idx;
    }
  }
  pool.ownerSlot[last] = -1;
}

function freeDepotPoolEntry(store: FactoryStore, idx: number): void {
  const pool = store.depotPool;
  const last = pool.count - 1;
  pool.count = last;
  if (idx !== last) {
    const movedOwner = pool.ownerSlot[last] ?? -1;
    pool.ownerSlot[idx] = movedOwner;
    copySlotEntry(pool, idx, last);
    pool.bannedCount[idx] = pool.bannedCount[last] ?? 0;
    pool.cellCount[idx] = pool.cellCount[last] ?? 0;
    pool.combatDroneMask[idx] = pool.combatDroneMask[last] ?? 0;
    const dst60 = idx * 60;
    const src60 = last * 60;
    pool.cellFilters.copyWithin(dst60, src60, src60 + 60);
    if (movedOwner >= 0) {
      store.sparseIndex[movedOwner] = idx;
    }
  }
  pool.ownerSlot[last] = -1;
}

function freeMonitorPoolEntry(store: FactoryStore, idx: number): void {
  const pool = store.monitorPool;
  const last = pool.count - 1;
  pool.count = last;
  if (idx !== last) {
    const movedOwner = pool.ownerSlot[last] ?? -1;
    pool.ownerSlot[idx] = movedOwner;
    pool.offset[idx] = pool.offset[last] ?? 0;
    pool.targetCargoBytes[idx] = pool.targetCargoBytes[last] ?? 0;
    pool.periodTicks[idx] = pool.periodTicks[last] ?? 360;
    pool.comparison[idx] = pool.comparison[last] ?? 5;
    pool.warningTrigger[idx] = pool.warningTrigger[last] ?? 0;
    pool.speakerTrigger[idx] = pool.speakerTrigger[last] ?? 0;
    pool.passColor[idx] = pool.passColor[last] ?? 113;
    pool.failColor[idx] = pool.failColor[last] ?? 13;
    pool.toneId[idx] = pool.toneId[last] ?? 20;
    pool.volume[idx] = pool.volume[last] ?? 80;
    pool.soundPitch[idx] = pool.soundPitch[last] ?? 35;
    pool.repeatSound[idx] = pool.repeatSound[last] ?? 1;
    pool.soundLength[idx] = pool.soundLength[last] ?? 40000;
    pool.warningIconId[idx] = pool.warningIconId[last] ?? 402;
    pool.innerFalloff[idx] = pool.innerFalloff[last] ?? 240;
    pool.outerFalloff[idx] = pool.outerFalloff[last] ?? 720;
    pool.sandboxMode[idx] = pool.sandboxMode[last] ?? 0;
    pool.digitalSignalChannel[idx] = pool.digitalSignalChannel[last] ?? 0;
    if (movedOwner >= 0) {
      store.sparseIndex[movedOwner] = idx;
    }
  }
  pool.ownerSlot[last] = -1;
}

function freeHoloBeaconPoolEntry(store: FactoryStore, idx: number): void {
  const pool = store.holoBeaconPool;
  const last = pool.count - 1;
  pool.count = last;
  if (idx !== last) {
    const movedOwner = pool.ownerSlot[last] ?? -1;
    pool.ownerSlot[idx] = movedOwner;
    pool.color[idx] = pool.color[last] ?? HOLO_BEACON_DEFAULT_COLOR;
    pool.heightCm[idx] = pool.heightCm[last] ?? HOLO_BEACON_DEFAULT_HEIGHT_CM;
    pool.radiusCm[idx] = pool.radiusCm[last] ?? HOLO_BEACON_DEFAULT_RADIUS_CM;
    pool.visibility[idx] = pool.visibility[last] ?? HOLO_BEACON_DEFAULT_VISIBILITY;
    pool.detailLevel[idx] = pool.detailLevel[last] ?? HOLO_BEACON_DEFAULT_DETAIL_LEVEL;
    pool.iconId[idx] = pool.iconId[last] ?? 0;
    pool.digitalSignalChannel[idx] = pool.digitalSignalChannel[last] ?? 0;
    pool.attractDarkFogRelay[idx] = pool.attractDarkFogRelay[last] ?? 0;
    pool.word[idx] = pool.word[last] ?? "";
    pool.tags[idx] = pool.tags[last] ?? Object.freeze([]);
    pool.name[idx] = pool.name[last] ?? "";
    pool.comment[idx] = pool.comment[last] ?? "";
    pool.commentColors[idx] = pool.commentColors[last];
    if (movedOwner >= 0) {
      store.sparseIndex[movedOwner] = idx;
    }
  }
  pool.ownerSlot[last] = -1;
  pool.word[last] = "";
  pool.tags[last] = Object.freeze([]);
  pool.name[last] = "";
  pool.comment[last] = "";
  pool.commentColors[last] = undefined;
}

function freeStationPoolEntry(store: FactoryStore, idx: number): void {
  const pool = store.stationPool;
  const last = pool.count - 1;
  pool.count = last;
  if (idx !== last) {
    const movedOwner = pool.ownerSlot[last] ?? -1;
    pool.ownerSlot[idx] = movedOwner;
    copyPortEntry(pool, idx, last);
    const dst12 = idx * STATION_PORT_STRIDE;
    const src12 = last * STATION_PORT_STRIDE;
    pool.portBindings.copyWithin(dst12, src12, src12 + STATION_PORT_STRIDE);
    const dst5 = idx * STATION_STORAGE_STRIDE;
    const src5 = last * STATION_STORAGE_STRIDE;
    pool.storeItemId.copyWithin(dst5, src5, src5 + STATION_STORAGE_STRIDE);
    pool.storeMaxCount.copyWithin(dst5, src5, src5 + STATION_STORAGE_STRIDE);
    pool.storeSandboxMode.copyWithin(dst5, src5, src5 + STATION_STORAGE_STRIDE);
    pool.storeSandboxProliferator.copyWithin(dst5, src5, src5 + STATION_STORAGE_STRIDE);
    pool.localModes.copyWithin(dst5, src5, src5 + STATION_STORAGE_STRIDE);
    pool.remoteModes.copyWithin(dst5, src5, src5 + STATION_STORAGE_STRIDE);
    pool.storageCount[idx] = pool.storageCount[last] ?? 4;
    pool.maxChargePower[idx] = pool.maxChargePower[last] ?? 12;
    pool.outputStackSize[idx] = pool.outputStackSize[last] ?? 0;
    pool.droneRange[idx] = pool.droneRange[last] ?? 180;
    pool.minDroneLoad[idx] = pool.minDroneLoad[last] ?? 10;
    pool.droneAutoReplenish[idx] = pool.droneAutoReplenish[last] ?? 0;
    pool.vesselRange[idx] = pool.vesselRange[last] ?? 0;
    pool.includeOrbitalCollector[idx] = pool.includeOrbitalCollector[last] ?? 0;
    pool.warpDistance[idx] = pool.warpDistance[last] ?? 12;
    pool.warperRequired[idx] = pool.warperRequired[last] ?? 1;
    pool.minVesselLoad[idx] = pool.minVesselLoad[last] ?? 100;
    pool.vesselAutoReplenish[idx] = pool.vesselAutoReplenish[last] ?? 0;
    pool.miningSpeed[idx] = pool.miningSpeed[last] ?? 0;
    if (movedOwner >= 0) {
      store.sparseIndex[movedOwner] = idx;
    }
  }
  pool.ownerSlot[last] = -1;
}

function freeSprayCoaterPoolEntry(store: FactoryStore, idx: number): void {
  const pool = store.sprayCoaterPool;
  const last = pool.count - 1;
  pool.count = last;
  if (idx !== last) {
    const movedOwner = pool.ownerSlot[last] ?? -1;
    pool.ownerSlot[idx] = movedOwner;
    if (movedOwner >= 0) {
      store.sparseIndex[movedOwner] = idx;
    }
  }
  pool.ownerSlot[last] = -1;
}

export function getPortPoolForKind(store: FactoryStore, kindCode: number): PortPool | null {
  switch (kindCode) {
    case KIND_CODE.Splitter:
      return store.splitterPool;
    case KIND_CODE.StorageTank:
      return store.tankPool;
    case KIND_CODE.RayReceiver:
    case KIND_CODE.EnergyExchanger:
    case KIND_CODE.MiningMachine:
    case KIND_CODE.WaterPump:
    case KIND_CODE.OilExtractor:
    case KIND_CODE.AutomaticPiler:
      return store.port4Pool;
    case KIND_CODE.Fractionator:
      return store.fractionatorPool;
    case KIND_CODE.PlanetaryLogisticsStation:
    case KIND_CODE.InterstellarLogisticsStation:
    case KIND_CODE.AdvancedMiningMachine:
      return store.stationPool;
    default:
      return null;
  }
}

export function getSlotPoolForKind(store: FactoryStore, kindCode: number): SlotPool | null {
  switch (kindCode) {
    case KIND_CODE.Lab:
      return store.labPool;
    case KIND_CODE.DepotMkI:
    case KIND_CODE.DepotMkII:
    case KIND_CODE.BattlefieldAnalysisBase:
      return store.depotPool;
    case KIND_CODE.AssemblingMachine:
    case KIND_CODE.Smelter:
    case KIND_CODE.ChemicalPlant:
    case KIND_CODE.OilRefinery:
    case KIND_CODE.MiniatureParticleCollider:
    case KIND_CODE.ThermalPowerPlant:
    case KIND_CODE.ArtificialStar:
    case KIND_CODE.MiniFusionPowerPlant:
    case KIND_CODE.EMRailEjector:
    case KIND_CODE.VerticalLaunchingSilo:
      return store.productionPool;
    default:
      return null;
  }
}

function updateSparseOwnerSlot(store: FactoryStore, slot: number): void {
  const sIdx = store.sparseIndex[slot] ?? -1;
  if (sIdx < 0) {
    return;
  }
  const kindCode = store.kind[slot] ?? 0;
  switch (kindCode) {
    case KIND_CODE.ConveyorBelt:
      store.beltPool.ownerSlot[sIdx] = slot;
      return;
    case KIND_CODE.Sorter:
      store.sorterPool.ownerSlot[sIdx] = slot;
      return;
    case KIND_CODE.Splitter:
      store.splitterPool.ownerSlot[sIdx] = slot;
      return;
    case KIND_CODE.Lab:
      store.labPool.ownerSlot[sIdx] = slot;
      return;
    case KIND_CODE.TrafficMonitor:
      store.monitorPool.ownerSlot[sIdx] = slot;
      return;
    case KIND_CODE.HoloBeacon:
      store.holoBeaconPool.ownerSlot[sIdx] = slot;
      return;
    case KIND_CODE.SprayCoater:
      store.sprayCoaterPool.ownerSlot[sIdx] = slot;
      return;
    case KIND_CODE.DepotMkI:
    case KIND_CODE.DepotMkII:
    case KIND_CODE.BattlefieldAnalysisBase:
      store.depotPool.ownerSlot[sIdx] = slot;
      return;
    case KIND_CODE.StorageTank:
      store.tankPool.ownerSlot[sIdx] = slot;
      return;
    case KIND_CODE.RayReceiver:
    case KIND_CODE.EnergyExchanger:
    case KIND_CODE.MiningMachine:
    case KIND_CODE.WaterPump:
    case KIND_CODE.OilExtractor:
    case KIND_CODE.AutomaticPiler:
      store.port4Pool.ownerSlot[sIdx] = slot;
      return;
    case KIND_CODE.Fractionator:
      store.fractionatorPool.ownerSlot[sIdx] = slot;
      return;
    case KIND_CODE.PlanetaryLogisticsStation:
    case KIND_CODE.InterstellarLogisticsStation:
    case KIND_CODE.AdvancedMiningMachine:
      store.stationPool.ownerSlot[sIdx] = slot;
      return;
    case KIND_CODE.AssemblingMachine:
    case KIND_CODE.Smelter:
    case KIND_CODE.ChemicalPlant:
    case KIND_CODE.OilRefinery:
    case KIND_CODE.MiniatureParticleCollider:
    case KIND_CODE.ThermalPowerPlant:
    case KIND_CODE.ArtificialStar:
    case KIND_CODE.MiniFusionPowerPlant:
    case KIND_CODE.EMRailEjector:
    case KIND_CODE.VerticalLaunchingSilo:
      store.productionPool.ownerSlot[sIdx] = slot;
      return;
  }
}

function freeSparseEntryForSlot(store: FactoryStore, slot: number): void {
  const sIdx = store.sparseIndex[slot] ?? -1;
  if (sIdx < 0) {
    return;
  }
  const kindCode = store.kind[slot] ?? 0;
  store.sparseIndex[slot] = -1;
  switch (kindCode) {
    case KIND_CODE.ConveyorBelt:
      freeBeltPoolEntry(store, sIdx);
      return;
    case KIND_CODE.Sorter:
      freeSorterPoolEntry(store, sIdx);
      return;
    case KIND_CODE.Splitter:
      freeSplitterPoolEntry(store, sIdx);
      return;
    case KIND_CODE.Lab:
      freeSlotPoolEntry(store, store.labPool, sIdx);
      return;
    case KIND_CODE.TrafficMonitor:
      freeMonitorPoolEntry(store, sIdx);
      return;
    case KIND_CODE.HoloBeacon:
      freeHoloBeaconPoolEntry(store, sIdx);
      return;
    case KIND_CODE.SprayCoater:
      freeSprayCoaterPoolEntry(store, sIdx);
      return;
    case KIND_CODE.DepotMkI:
    case KIND_CODE.DepotMkII:
    case KIND_CODE.BattlefieldAnalysisBase:
      freeDepotPoolEntry(store, sIdx);
      return;
    case KIND_CODE.StorageTank:
      freePortPoolEntry(store, store.tankPool, sIdx);
      return;
    case KIND_CODE.RayReceiver:
    case KIND_CODE.EnergyExchanger:
    case KIND_CODE.MiningMachine:
    case KIND_CODE.WaterPump:
    case KIND_CODE.OilExtractor:
    case KIND_CODE.AutomaticPiler:
      freePortPoolEntry(store, store.port4Pool, sIdx);
      return;
    case KIND_CODE.Fractionator:
      freePortPoolEntry(store, store.fractionatorPool, sIdx);
      return;
    case KIND_CODE.PlanetaryLogisticsStation:
    case KIND_CODE.InterstellarLogisticsStation:
    case KIND_CODE.AdvancedMiningMachine:
      freeStationPoolEntry(store, sIdx);
      return;
    case KIND_CODE.AssemblingMachine:
    case KIND_CODE.Smelter:
    case KIND_CODE.ChemicalPlant:
    case KIND_CODE.OilRefinery:
    case KIND_CODE.MiniatureParticleCollider:
    case KIND_CODE.ThermalPowerPlant:
    case KIND_CODE.ArtificialStar:
    case KIND_CODE.MiniFusionPowerPlant:
    case KIND_CODE.EMRailEjector:
    case KIND_CODE.VerticalLaunchingSilo:
      freeSlotPoolEntry(store, store.productionPool, sIdx);
      return;
  }
}

function replaceIntInArray(arr: number[], fromValue: number, toValue: number): void {
  for (let i = 0; i < arr.length; i += 1) {
    if (arr[i] === fromValue) {
      arr[i] = toValue;
    }
  }
}

function removeIntFromArray(arr: number[], value: number): void {
  const idx = arr.indexOf(value);
  if (idx >= 0) {
    arr.splice(idx, 1);
  }
}

/** Relocates all internal references pointing to `oldSlot` so they point to `newSlot`. */
function relocateSlotReferences(store: FactoryStore, oldSlot: number, newSlot: number): void {
  const bottom = store.stackBottomSlot[newSlot] ?? -1;
  if (bottom >= 0) {
    store.stackTopSlot[bottom] = newSlot;
  }
  const top = store.stackTopSlot[newSlot] ?? -1;
  if (top >= 0) {
    store.stackBottomSlot[top] = newSlot;
  }

  const kindCode = store.kind[newSlot] ?? 0;
  const sIdx = store.sparseIndex[newSlot] ?? -1;

  if (kindCode === KIND_CODE.ConveyorBelt) {
    const outBelt = store.beltOutSlot[newSlot] ?? -1;
    if (outBelt >= 0) {
      const outBeltPoolIdx = store.sparseIndex[outBelt] ?? -1;
      if (outBeltPoolIdx >= 0) {
        const b3 = outBeltPoolIdx * 3;
        const inCount = store.beltPool.inBeltCount[outBeltPoolIdx] ?? 0;
        for (let i = 0; i < inCount; i += 1) {
          if (store.beltPool.inBeltSlots[b3 + i] === oldSlot) {
            store.beltPool.inBeltSlots[b3 + i] = newSlot;
          }
        }
      }
    }

    if (sIdx >= 0) {
      const bp = store.beltPool;
      const outEdge = bp.outEdgeId[sIdx] ?? -1;
      if (outEdge >= 0) {
        store.edgeFromSlot[outEdge] = newSlot;
      }
      const outPortSlot = bp.outPortBuildingSlot[sIdx] ?? -1;
      if (outPortSlot >= 0) {
        const outPortPool = getPortPoolForKind(store, store.kind[outPortSlot] ?? 0);
        const outPortPIdx = store.sparseIndex[outPortSlot] ?? -1;
        const outPortIdx = bp.outPortIndex[sIdx] ?? -1;
        if (outPortPool && outPortPIdx >= 0 && outPortIdx >= 0) {
          outPortPool.portBeltSlots[outPortPIdx * outPortPool.stride + outPortIdx] = newSlot;
        }
      }

      const inPortSlot = bp.inPortBuildingSlot[sIdx] ?? -1;
      if (inPortSlot >= 0) {
        const inPortPool = getPortPoolForKind(store, store.kind[inPortSlot] ?? 0);
        const inPortPIdx = store.sparseIndex[inPortSlot] ?? -1;
        const inPortIdx = bp.inPortIndex[sIdx] ?? -1;
        if (inPortPool && inPortPIdx >= 0 && inPortIdx >= 0) {
          inPortPool.portBeltSlots[inPortPIdx * inPortPool.stride + inPortIdx] = newSlot;
        }
        const inPortEdge = bp.inPortEdgeId[sIdx] ?? -1;
        if (inPortEdge >= 0) {
          store.edgeToSlot[inPortEdge] = newSlot;
        }
      }

      const b3 = sIdx * 3;
      const inCount = bp.inBeltCount[sIdx] ?? 0;
      for (let i = 0; i < inCount; i += 1) {
        const inBelt = bp.inBeltSlots[b3 + i] ?? -1;
        if (inBelt >= 0) {
          store.beltOutSlot[inBelt] = newSlot;
        }
        const inEdge = bp.inBeltEdges[b3 + i] ?? -1;
        if (inEdge >= 0) {
          store.edgeToSlot[inEdge] = newSlot;
        }
      }

      const aux = bp.aux[sIdx];
      if (aux !== undefined) {
        for (const sorterSlot of aux.inputSorterSlots) {
          const sorterIdx = store.sparseIndex[sorterSlot] ?? -1;
          if (sorterIdx >= 0) {
            store.sorterPool.outTargetSlot[sorterIdx] = newSlot;
            const eId = store.sorterPool.outEdgeId[sorterIdx] ?? -1;
            if (eId >= 0) {
              store.edgeToSlot[eId] = newSlot;
            }
          }
        }
        for (const sorterSlot of aux.outputSorterSlots) {
          const sorterIdx = store.sparseIndex[sorterSlot] ?? -1;
          if (sorterIdx >= 0) {
            store.sorterPool.inTargetSlot[sorterIdx] = newSlot;
            const eId = store.sorterPool.inEdgeId[sorterIdx] ?? -1;
            if (eId >= 0) {
              store.edgeFromSlot[eId] = newSlot;
            }
          }
        }
      }
    }
    return;
  }

  if (kindCode === KIND_CODE.Sorter && sIdx >= 0) {
    const sp = store.sorterPool;
    const inKind = sp.inTargetKind[sIdx] ?? 0;
    const inTarget = sp.inTargetSlot[sIdx] ?? -1;
    const inSub = sp.inTargetSubIndex[sIdx] ?? 0;
    const inEdge = sp.inEdgeId[sIdx] ?? -1;
    if (inEdge >= 0) {
      store.edgeToSlot[inEdge] = newSlot;
    }
    if (inTarget >= 0) {
      if (inKind === SORTER_TARGET_KIND.Belt) {
        const bIdx = store.sparseIndex[inTarget] ?? -1;
        const aux = bIdx >= 0 ? store.beltPool.aux[bIdx] : undefined;
        if (aux) {
          replaceIntInArray(aux.outputSorterSlots, oldSlot, newSlot);
        }
      } else if (inKind === SORTER_TARGET_KIND.Slot) {
        const slotPool = getSlotPoolForKind(store, store.kind[inTarget] ?? 0);
        const fIdx = store.sparseIndex[inTarget] ?? -1;
        if (slotPool && fIdx >= 0) {
          slotPool.slotSorterSlots[fIdx * 12 + inSub] = newSlot;
        }
      }
    }

    const outKind = sp.outTargetKind[sIdx] ?? 0;
    const outTarget = sp.outTargetSlot[sIdx] ?? -1;
    const outSub = sp.outTargetSubIndex[sIdx] ?? 0;
    const outEdge = sp.outEdgeId[sIdx] ?? -1;
    if (outEdge >= 0) {
      store.edgeFromSlot[outEdge] = newSlot;
    }
    if (outTarget >= 0) {
      if (outKind === SORTER_TARGET_KIND.Belt) {
        const bIdx = store.sparseIndex[outTarget] ?? -1;
        const aux = bIdx >= 0 ? store.beltPool.aux[bIdx] : undefined;
        if (aux) {
          replaceIntInArray(aux.inputSorterSlots, oldSlot, newSlot);
        }
      } else if (outKind === SORTER_TARGET_KIND.Slot) {
        const slotPool = getSlotPoolForKind(store, store.kind[outTarget] ?? 0);
        const fIdx = store.sparseIndex[outTarget] ?? -1;
        if (slotPool && fIdx >= 0) {
          slotPool.slotSorterSlots[fIdx * 12 + outSub] = newSlot;
        }
      }
    }
    return;
  }

  const portPool = getPortPoolForKind(store, kindCode);
  if (portPool && sIdx >= 0) {
    const base = sIdx * portPool.stride;
    for (let i = 0; i < portPool.stride; i += 1) {
      const beltSlot = portPool.portBeltSlots[base + i] ?? -1;
      const dir = portPool.portDirs[base + i] ?? 0;
      const edgeId = portPool.portEdges[base + i] ?? -1;
      if (beltSlot >= 0) {
        const bIdx = store.sparseIndex[beltSlot] ?? -1;
        if (bIdx >= 0) {
          if (dir === PORT_DIR.Input) {
            store.beltPool.outPortBuildingSlot[bIdx] = newSlot;
            if (edgeId >= 0) {
              store.edgeToSlot[edgeId] = newSlot;
            }
          } else if (dir === PORT_DIR.Output) {
            store.beltPool.inPortBuildingSlot[bIdx] = newSlot;
            if (edgeId >= 0) {
              store.edgeFromSlot[edgeId] = newSlot;
            }
          }
        }
      }
    }
    return;
  }

  const slotPool = getSlotPoolForKind(store, kindCode);
  if (slotPool && sIdx >= 0) {
    const base = sIdx * 12;
    for (let i = 0; i < 12; i += 1) {
      const sorterSlot = slotPool.slotSorterSlots[base + i] ?? -1;
      const dir = slotPool.slotDirs[base + i] ?? 0;
      const edgeId = slotPool.slotEdges[base + i] ?? -1;
      if (sorterSlot >= 0) {
        const sorterIdx = store.sparseIndex[sorterSlot] ?? -1;
        if (sorterIdx >= 0) {
          if (dir === SLOT_DIR.Input) {
            store.sorterPool.outTargetSlot[sorterIdx] = newSlot;
            if (edgeId >= 0) {
              store.edgeToSlot[edgeId] = newSlot;
            }
          } else if (dir === SLOT_DIR.Output) {
            store.sorterPool.inTargetSlot[sorterIdx] = newSlot;
            if (edgeId >= 0) {
              store.edgeFromSlot[edgeId] = newSlot;
            }
          }
        }
      }
    }
    return;
  }
}

function copyPrimarySlot(store: FactoryStore, dstSlot: number, srcSlot: number): void {
  store.buildingId[dstSlot] = store.buildingId[srcSlot] ?? 0;
  store.slotGen[dstSlot] = store.slotGen[srcSlot] ?? 0;
  store.kind[dstSlot] = store.kind[srcSlot] ?? 0;
  store.itemId[dstSlot] = store.itemId[srcSlot] ?? 0;
  store.variant[dstSlot] = store.variant[srcSlot] ?? 0;
  store.posX[dstSlot] = store.posX[srcSlot] ?? 0;
  store.posY[dstSlot] = store.posY[srcSlot] ?? 0;
  store.posZ[dstSlot] = store.posZ[srcSlot] ?? 0;
  store.endPosX[dstSlot] = store.endPosX[srcSlot] ?? 0;
  store.endPosY[dstSlot] = store.endPosY[srcSlot] ?? 0;
  store.endPosZ[dstSlot] = store.endPosZ[srcSlot] ?? 0;
  store.yaw[dstSlot] = store.yaw[srcSlot] ?? 0;
  store.tilt[dstSlot] = store.tilt[srcSlot] ?? 0;
  store.flags[dstSlot] = store.flags[srcSlot] ?? 0;
  store.recipeId[dstSlot] = store.recipeId[srcSlot] ?? 0;
  store.filterId[dstSlot] = store.filterId[srcSlot] ?? 0;
  store.beltOutSlot[dstSlot] = store.beltOutSlot[srcSlot] ?? -1;
  store.stackBottomSlot[dstSlot] = store.stackBottomSlot[srcSlot] ?? -1;
  store.stackTopSlot[dstSlot] = store.stackTopSlot[srcSlot] ?? -1;
  store.sparseIndex[dstSlot] = store.sparseIndex[srcSlot] ?? -1;
}

function clearPrimarySlot(store: FactoryStore, slot: number): void {
  store.buildingId[slot] = 0;
  store.slotGen[slot] = 0;
  store.kind[slot] = 0;
  store.itemId[slot] = 0;
  store.variant[slot] = 0;
  store.posX[slot] = 0;
  store.posY[slot] = 0;
  store.posZ[slot] = 0;
  store.endPosX[slot] = 0;
  store.endPosY[slot] = 0;
  store.endPosZ[slot] = 0;
  store.yaw[slot] = 0;
  store.tilt[slot] = 0;
  store.flags[slot] = 0;
  store.recipeId[slot] = 0;
  store.filterId[slot] = 0;
  store.beltOutSlot[slot] = -1;
  store.stackBottomSlot[slot] = -1;
  store.stackTopSlot[slot] = -1;
  store.sparseIndex[slot] = -1;
}

/** Validates and adds a new building to `store`, returning `{ slot, id }`. */
export function addBuildingDirect(
  store: FactoryStore,
  options: BuildingAddInput,
  explicitId?: number,
): { readonly slot: number; readonly id: number } {
  if (options === null || typeof options !== "object") {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Building options must be an object.",
    );
  }
  const rawItemId = options.itemId;
  if (typeof rawItemId !== "number" || !Number.isInteger(rawItemId)) {
    throw new FactoryError(
      FactoryErrorCode.UNSUPPORTED_BUILDING,
      `Unsupported building itemId: ${String(rawItemId)}.`,
    );
  }
  const spec = (BUILDING_SPECS as Record<number, (typeof BUILDING_SPECS)[BuildingItemId]>)[
    rawItemId
  ];
  if (spec === undefined) {
    throw new FactoryError(
      FactoryErrorCode.UNSUPPORTED_BUILDING,
      `Unsupported building itemId: ${rawItemId}.`,
    );
  }

  const kindCode = KIND_TO_CODE[spec.kind];
  let id: number;
  let nextNextId = store.nextId;
  if (explicitId !== undefined) {
    if (
      !Number.isInteger(explicitId) ||
      explicitId < 1 ||
      explicitId >= 0x7fffffff ||
      slotOf(store, explicitId) >= 0
    ) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_ARGUMENT,
        `Invalid or duplicate buildingId: ${explicitId}.`,
      );
    }
    id = explicitId;
    if (nextNextId <= id) {
      nextNextId = id + 1;
    }
  } else {
    id = store.nextId;
    if (!Number.isInteger(id) || id < 1 || id >= 0x7fffffff) {
      throw new FactoryError(FactoryErrorCode.OUT_OF_RANGE, `Building ID limit exceeded: ${id}.`);
    }
    nextNextId = id + 1;
  }

  if (kindCode === KIND_CODE.Sorter) {
    const inputPose = validatePose(options.input as Pose, "input");
    const outputPose = validatePose(options.output as Pose, "output");
    const slot = store.count;
    ensurePrimaryCapacity(store, slot + 1);
    const gen = allocateNextGen(store);
    store.nextId = nextNextId;
    store.count = slot + 1;
    store.buildingId[slot] = id;
    store.slotGen[slot] = gen;
    store.kind[slot] = kindCode;
    store.itemId[slot] = rawItemId;
    store.variant[slot] = 0;
    store.posX[slot] = inputPose.position.x;
    store.posY[slot] = inputPose.position.y;
    store.posZ[slot] = inputPose.position.z;
    store.endPosX[slot] = outputPose.position.x;
    store.endPosY[slot] = outputPose.position.y;
    store.endPosZ[slot] = outputPose.position.z;
    store.yaw[slot] = 0;
    store.tilt[slot] = 0;
    store.flags[slot] = 0;
    store.recipeId[slot] = 0;
    store.filterId[slot] = 0;
    store.beltOutSlot[slot] = -1;
    store.stackBottomSlot[slot] = -1;
    store.stackTopSlot[slot] = -1;
    store.sparseIndex[slot] = -1;
    allocSorterEntry(store, slot, inputPose.rotation, outputPose.rotation);
    indexBuildingId(store, id, slot);
    return { slot, id };
  }

  const position = validateFiniteVec3(options.position as Vector3, "position");
  const yawAngle =
    options.yaw !== undefined ? validateFiniteAngle(options.yaw as number, "yaw") : 0;
  let variant = 0;
  if (kindCode === KIND_CODE.Splitter) {
    const layout = options.layout;
    if (layout !== 0 && layout !== 1 && layout !== 2) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_ARGUMENT,
        `Splitter layout must be 0, 1, or 2; got ${String(layout)}.`,
      );
    }
    variant = layout;
  }

  let tiltAngle = 0;
  if (kindCode === KIND_CODE.ConveyorBelt) {
    tiltAngle = options.tilt !== undefined ? validateFiniteAngle(options.tilt, "tilt") : 0;
  }

  const slot = store.count;
  ensurePrimaryCapacity(store, slot + 1);
  const gen = allocateNextGen(store);
  store.nextId = nextNextId;
  store.count = slot + 1;
  store.buildingId[slot] = id;
  store.slotGen[slot] = gen;
  store.kind[slot] = kindCode;
  store.itemId[slot] = rawItemId;
  store.variant[slot] = variant;
  store.posX[slot] = position.x;
  store.posY[slot] = position.y;
  store.posZ[slot] = position.z;
  store.endPosX[slot] = position.x;
  store.endPosY[slot] = position.y;
  store.endPosZ[slot] = position.z;
  store.yaw[slot] = yawAngle;
  store.tilt[slot] = tiltAngle;
  store.flags[slot] =
    kindCode === KIND_CODE.StorageTank
      ? BUILDING_FLAGS.TANK_INPUT_ENABLED | BUILDING_FLAGS.TANK_OUTPUT_ENABLED
      : kindCode === KIND_CODE.LogisticsDistributor
        ? BUILDING_FLAGS.DIST_DEFAULT_FLAGS
        : kindCode === KIND_CODE.BattlefieldAnalysisBase
          ? BUILDING_FLAGS.BB_DEFAULT_FLAGS
          : isTurretKindCode(kindCode)
            ? defaultTurretFlagsForKind(kindCode)
            : 0;
  store.recipeId[slot] = 0;
  store.filterId[slot] = 0;
  store.beltOutSlot[slot] = -1;
  store.stackBottomSlot[slot] = -1;
  store.stackTopSlot[slot] = -1;
  store.sparseIndex[slot] = -1;

  switch (kindCode) {
    case KIND_CODE.Splitter:
      allocSplitterEntry(store, slot);
      break;
    case KIND_CODE.Lab:
      allocSlotEntry(store.labPool, store, slot);
      break;
    case KIND_CODE.TrafficMonitor:
      allocMonitorEntry(store, slot);
      break;
    case KIND_CODE.HoloBeacon:
      allocHoloBeaconEntry(store, slot);
      break;
    case KIND_CODE.SprayCoater:
      allocSprayCoaterEntry(store, slot);
      break;
    case KIND_CODE.DepotMkI:
    case KIND_CODE.DepotMkII:
      allocDepotEntry(store, slot, kindCode === KIND_CODE.DepotMkI ? 30 : 60, 0, 0);
      break;
    case KIND_CODE.BattlefieldAnalysisBase:
      allocDepotEntry(store, slot, 60, 10, BATTLE_BASE_DEFAULT_DRONE_MASK);
      break;
    case KIND_CODE.StorageTank:
      allocPortEntry(store.tankPool, store, slot);
      break;
    case KIND_CODE.RayReceiver:
    case KIND_CODE.EnergyExchanger:
    case KIND_CODE.MiningMachine:
    case KIND_CODE.WaterPump:
    case KIND_CODE.OilExtractor:
    case KIND_CODE.AutomaticPiler:
      allocPortEntry(store.port4Pool, store, slot);
      break;
    case KIND_CODE.Fractionator:
      allocPortEntry(store.fractionatorPool, store, slot);
      break;
    case KIND_CODE.PlanetaryLogisticsStation:
      allocStationEntry(store, slot, "planetary");
      break;
    case KIND_CODE.InterstellarLogisticsStation:
      allocStationEntry(store, slot, "interstellar");
      break;
    case KIND_CODE.AdvancedMiningMachine:
      allocStationEntry(store, slot, "advancedMiner");
      break;
    case KIND_CODE.AssemblingMachine:
    case KIND_CODE.Smelter:
    case KIND_CODE.ChemicalPlant:
    case KIND_CODE.OilRefinery:
    case KIND_CODE.MiniatureParticleCollider:
    case KIND_CODE.ThermalPowerPlant:
    case KIND_CODE.ArtificialStar:
    case KIND_CODE.MiniFusionPowerPlant:
    case KIND_CODE.EMRailEjector:
    case KIND_CODE.VerticalLaunchingSilo:
      allocSlotEntry(store.productionPool, store, slot);
      break;
    default:
      break;
  }

  indexBuildingId(store, id, slot);
  return { slot, id };
}

/** Returns true if the building at `slot` currently has any explicit cargo connections. */
export function hasExplicitConnections(store: FactoryStore, slot: number): boolean {
  const kindCode = store.kind[slot] ?? 0;
  const sIdx = store.sparseIndex[slot] ?? -1;

  if (kindCode === KIND_CODE.ConveyorBelt) {
    if ((store.beltOutSlot[slot] ?? -1) >= 0) {
      return true;
    }
    if (sIdx < 0) {
      return false;
    }
    return store.beltPool.occupiedEndpoints[sIdx] !== 0;
  }

  if (kindCode === KIND_CODE.Sorter && sIdx >= 0) {
    return (
      store.sorterPool.inTargetKind[sIdx] !== SORTER_TARGET_KIND.None ||
      store.sorterPool.outTargetKind[sIdx] !== SORTER_TARGET_KIND.None
    );
  }

  const portPool = getPortPoolForKind(store, kindCode);
  if (portPool && sIdx >= 0) {
    const base = sIdx * portPool.stride;
    for (let i = 0; i < portPool.stride; i += 1) {
      if (portPool.portDirs[base + i] !== PORT_DIR.None) {
        return true;
      }
    }
    return false;
  }

  const slotPool = getSlotPoolForKind(store, kindCode);
  if (slotPool && sIdx >= 0) {
    const base = sIdx * 12;
    for (let i = 0; i < 12; i += 1) {
      if (slotPool.slotDirs[base + i] !== SLOT_DIR.None) {
        return true;
      }
    }
    return false;
  }

  return false;
}

/**
 * Removes an isolated building at `slot` via swap-remove, keeping `[0..count-1]` dense.
 * Throws `INVALID_STATE` if the building still has explicit connections or stack links.
 */
export function removeBuildingSlotDirect(store: FactoryStore, slot: number): void {
  if ((store.stackBottomSlot[slot] ?? -1) >= 0 || (store.stackTopSlot[slot] ?? -1) >= 0) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "Unstack the building before removing it.",
    );
  }
  if (hasExplicitConnections(store, slot)) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "Disconnect all explicit connections before removing the building.",
    );
  }

  const removedId = store.buildingId[slot] ?? 0;
  freeSparseEntryForSlot(store, slot);
  unindexBuildingId(store, removedId);

  const lastSlot = store.count - 1;
  store.count = lastSlot;
  if (slot !== lastSlot) {
    const movedId = store.buildingId[lastSlot] ?? 0;
    copyPrimarySlot(store, slot, lastSlot);
    indexBuildingId(store, movedId, slot);
    updateSparseOwnerSlot(store, slot);
    relocateSlotReferences(store, lastSlot, slot);
  }
  clearPrimarySlot(store, lastSlot);
}

/**
 * Captures standalone per-building state at `slot` into a {@link BuildingSnapshot}.
 * Omits edges and stack links, which callers copy or restore separately.
 */
export function captureBuildingSnapshot(store: FactoryStore, slot: number): BuildingSnapshot {
  const kindCode = (store.kind[slot] ?? 0) as KindCode;
  const sIdx = store.sparseIndex[slot] ?? -1;
  let beltSignalIconId = 0;
  let beltSignalNumber = 0;
  if (kindCode === KIND_CODE.ConveyorBelt && sIdx >= 0) {
    beltSignalIconId = store.beltPool.signalIconId[sIdx] ?? 0;
    beltSignalNumber = store.beltPool.signalNumber[sIdx] ?? 0;
  }

  const base: BuildingSnapshot = {
    buildingId: store.buildingId[slot] ?? 0,
    gen: store.slotGen[slot] ?? 0,
    kindCode,
    itemId: store.itemId[slot] ?? 0,
    variant: store.variant[slot] ?? 0,
    posX: store.posX[slot] ?? 0,
    posY: store.posY[slot] ?? 0,
    posZ: store.posZ[slot] ?? 0,
    endPosX: store.endPosX[slot] ?? 0,
    endPosY: store.endPosY[slot] ?? 0,
    endPosZ: store.endPosZ[slot] ?? 0,
    yaw: store.yaw[slot] ?? 0,
    tilt: store.tilt[slot] ?? 0,
    flags: store.flags[slot] ?? 0,
    recipeId: store.recipeId[slot] ?? 0,
    filterId: store.filterId[slot] ?? 0,
    beltSignalIconId,
    beltSignalNumber,
  };

  if (kindCode === KIND_CODE.Sorter && sIdx >= 0) {
    const sp = store.sorterPool;
    return {
      ...base,
      sorterInRot: {
        x: sp.inRotX[sIdx] ?? 0,
        y: sp.inRotY[sIdx] ?? 0,
        z: sp.inRotZ[sIdx] ?? 0,
        w: sp.inRotW[sIdx] ?? 1,
      },
      sorterOutRot: {
        x: sp.outRotX[sIdx] ?? 0,
        y: sp.outRotY[sIdx] ?? 0,
        z: sp.outRotZ[sIdx] ?? 0,
        w: sp.outRotW[sIdx] ?? 1,
      },
      sorterNativeSpan: sp.nativeSpan[sIdx] ?? 0,
    };
  }

  if (kindCode === KIND_CODE.Splitter && sIdx >= 0) {
    return {
      ...base,
      splitterPresets: store.splitterPool.priorityPresets[sIdx] ?? 0,
      splitterPriorityFilterPresetId: store.splitterPool.priorityFilterPresetId[sIdx] ?? 0,
    };
  }

  if (kindCode === KIND_CODE.TrafficMonitor && sIdx >= 0) {
    const mp = store.monitorPool;
    return {
      ...base,
      monitorSettings: {
        offset: mp.offset[sIdx] ?? 0,
        targetCargoBytes: mp.targetCargoBytes[sIdx] ?? 0,
        periodTicks: mp.periodTicks[sIdx] ?? 360,
        comparison: mp.comparison[sIdx] ?? 5,
        warningTrigger: mp.warningTrigger[sIdx] ?? 0,
        speakerTrigger: mp.speakerTrigger[sIdx] ?? 0,
        passColor: mp.passColor[sIdx] ?? 113,
        failColor: mp.failColor[sIdx] ?? 13,
        toneId: mp.toneId[sIdx] ?? 20,
        volume: mp.volume[sIdx] ?? 80,
        soundPitch: mp.soundPitch[sIdx] ?? 35,
        repeatSound: mp.repeatSound[sIdx] ?? 1,
        soundLength: mp.soundLength[sIdx] ?? 40000,
        warningIconId: mp.warningIconId[sIdx] ?? 402,
        innerFalloff: mp.innerFalloff[sIdx] ?? 240,
        outerFalloff: mp.outerFalloff[sIdx] ?? 720,
        sandboxMode: mp.sandboxMode[sIdx] ?? 0,
        digitalSignalChannel: mp.digitalSignalChannel[sIdx] ?? 0,
      },
    };
  }

  if (kindCode === KIND_CODE.HoloBeacon && sIdx >= 0) {
    const hp = store.holoBeaconPool;
    const rawColors = hp.commentColors[sIdx];
    return {
      ...base,
      holoBeaconSettings: {
        color: hp.color[sIdx] ?? HOLO_BEACON_DEFAULT_COLOR,
        heightCm: hp.heightCm[sIdx] ?? HOLO_BEACON_DEFAULT_HEIGHT_CM,
        radiusCm: hp.radiusCm[sIdx] ?? HOLO_BEACON_DEFAULT_RADIUS_CM,
        visibility: hp.visibility[sIdx] ?? HOLO_BEACON_DEFAULT_VISIBILITY,
        detailLevel: hp.detailLevel[sIdx] ?? HOLO_BEACON_DEFAULT_DETAIL_LEVEL,
        iconId: hp.iconId[sIdx] ?? 0,
        digitalSignalChannel: hp.digitalSignalChannel[sIdx] ?? 0,
        attractDarkFogRelay: hp.attractDarkFogRelay[sIdx] ?? 0,
        word: hp.word[sIdx] ?? "",
        tags: Object.freeze([...(hp.tags[sIdx] ?? [])]),
        name: hp.name[sIdx] ?? "",
        comment: hp.comment[sIdx] ?? "",
        commentColors: rawColors !== undefined ? rawColors.slice() : undefined,
      },
    };
  }

  if (
    (kindCode === KIND_CODE.DepotMkI ||
      kindCode === KIND_CODE.DepotMkII ||
      kindCode === KIND_CODE.BattlefieldAnalysisBase) &&
    sIdx >= 0
  ) {
    const dp = store.depotPool;
    const cells = dp.cellCount[sIdx] ?? (kindCode === KIND_CODE.DepotMkI ? 30 : 60);
    const base60 = sIdx * 60;
    return {
      ...base,
      depotBannedCount: dp.bannedCount[sIdx] ?? 0,
      depotCellFilters: dp.cellFilters.slice(base60, base60 + cells),
      depotCombatDroneMask:
        kindCode === KIND_CODE.BattlefieldAnalysisBase ? (dp.combatDroneMask[sIdx] ?? 0) : 0,
    };
  }

  if (
    (kindCode === KIND_CODE.PlanetaryLogisticsStation ||
      kindCode === KIND_CODE.InterstellarLogisticsStation ||
      kindCode === KIND_CODE.AdvancedMiningMachine) &&
    sIdx >= 0
  ) {
    const stp = store.stationPool;
    const storageCount =
      stp.storageCount[sIdx] ??
      (kindCode === KIND_CODE.InterstellarLogisticsStation
        ? 5
        : kindCode === KIND_CODE.AdvancedMiningMachine
          ? 1
          : 4);
    const base5 = sIdx * STATION_STORAGE_STRIDE;
    const base12 = sIdx * STATION_PORT_STRIDE;
    return {
      ...base,
      stationSettings: {
        storageCount,
        storeItemId: stp.storeItemId.slice(base5, base5 + storageCount),
        storeMaxCount: stp.storeMaxCount.slice(base5, base5 + storageCount),
        storeSandboxMode: stp.storeSandboxMode.slice(base5, base5 + storageCount),
        storeSandboxProliferator: stp.storeSandboxProliferator.slice(base5, base5 + storageCount),
        localModes: stp.localModes.slice(base5, base5 + storageCount),
        remoteModes: stp.remoteModes.slice(base5, base5 + storageCount),
        portBindings: stp.portBindings.slice(base12, base12 + STATION_PORT_STRIDE),
        maxChargePower: stp.maxChargePower[sIdx] ?? 12,
        outputStackSize: stp.outputStackSize[sIdx] ?? 0,
        droneRange: stp.droneRange[sIdx] ?? 180,
        minDroneLoad: stp.minDroneLoad[sIdx] ?? 10,
        droneAutoReplenish: stp.droneAutoReplenish[sIdx] ?? 0,
        vesselRange: stp.vesselRange[sIdx] ?? 0,
        includeOrbitalCollector: stp.includeOrbitalCollector[sIdx] ?? 0,
        warpDistance: stp.warpDistance[sIdx] ?? 12,
        warperRequired: stp.warperRequired[sIdx] ?? 1,
        minVesselLoad: stp.minVesselLoad[sIdx] ?? 100,
        vesselAutoReplenish: stp.vesselAutoReplenish[sIdx] ?? 0,
        miningSpeed: stp.miningSpeed[sIdx] ?? 0,
      },
    };
  }

  return base;
}

/**
 * Restores a removed building snapshot back into `targetSlot` (inverting swap-remove if `targetSlot < count`).
 *
 * Used by undo/rollback (`edit-patch.ts`) and view cloning/merging to reconstruct exact dense
 * slot positions and original `slotGen` values so previously captured read handles remain valid
 * after undo/redo cycles.
 */
export function restoreBuildingSnapshotAtSlot(
  store: FactoryStore,
  snapshot: BuildingSnapshot,
  targetSlot: number,
): number {
  const count = store.count;
  const destSlot = Math.min(Math.max(0, targetSlot), count);
  ensurePrimaryCapacity(store, count + 1);
  store.count = count + 1;

  if (destSlot < count) {
    const displacedId = store.buildingId[destSlot] ?? 0;
    copyPrimarySlot(store, count, destSlot);
    indexBuildingId(store, displacedId, count);
    updateSparseOwnerSlot(store, count);
    relocateSlotReferences(store, destSlot, count);
    clearPrimarySlot(store, destSlot);
  }

  store.buildingId[destSlot] = snapshot.buildingId;
  store.slotGen[destSlot] = snapshot.gen;
  store.kind[destSlot] = snapshot.kindCode;
  store.itemId[destSlot] = snapshot.itemId;
  store.variant[destSlot] = snapshot.variant;
  store.posX[destSlot] = snapshot.posX;
  store.posY[destSlot] = snapshot.posY;
  store.posZ[destSlot] = snapshot.posZ;
  store.endPosX[destSlot] = snapshot.endPosX;
  store.endPosY[destSlot] = snapshot.endPosY;
  store.endPosZ[destSlot] = snapshot.endPosZ;
  store.yaw[destSlot] = snapshot.yaw;
  store.tilt[destSlot] = snapshot.tilt;
  store.flags[destSlot] = snapshot.flags;
  store.recipeId[destSlot] = snapshot.recipeId;
  store.filterId[destSlot] = snapshot.filterId;
  store.beltOutSlot[destSlot] = -1;
  store.stackBottomSlot[destSlot] = -1;
  store.stackTopSlot[destSlot] = -1;
  store.sparseIndex[destSlot] = -1;

  switch (snapshot.kindCode) {
    case KIND_CODE.ConveyorBelt: {
      if (snapshot.beltSignalIconId > 0) {
        const bIdx = ensureBeltPoolEntry(store, destSlot);
        store.beltPool.signalIconId[bIdx] = snapshot.beltSignalIconId;
        store.beltPool.signalNumber[bIdx] = snapshot.beltSignalNumber;
      }
      break;
    }
    case KIND_CODE.Sorter: {
      const inRot = snapshot.sorterInRot ?? { x: 0, y: 0, z: 0, w: 1 };
      const outRot = snapshot.sorterOutRot ?? { x: 0, y: 0, z: 0, w: 1 };
      const sIdx = allocSorterEntry(store, destSlot, inRot, outRot);
      store.sorterPool.nativeSpan[sIdx] = snapshot.sorterNativeSpan ?? 0;
      break;
    }
    case KIND_CODE.Splitter: {
      const sIdx = allocSplitterEntry(store, destSlot);
      store.splitterPool.priorityPresets[sIdx] = snapshot.splitterPresets ?? 0;
      store.splitterPool.priorityFilterPresetId[sIdx] =
        snapshot.splitterPriorityFilterPresetId ?? 0;
      break;
    }
    case KIND_CODE.Lab:
      allocSlotEntry(store.labPool, store, destSlot);
      break;
    case KIND_CODE.TrafficMonitor: {
      const mIdx = allocMonitorEntry(store, destSlot);
      const ms = snapshot.monitorSettings;
      if (ms !== undefined) {
        const mp = store.monitorPool;
        mp.offset[mIdx] = ms.offset;
        mp.targetCargoBytes[mIdx] = ms.targetCargoBytes;
        mp.periodTicks[mIdx] = ms.periodTicks;
        mp.comparison[mIdx] = ms.comparison;
        mp.warningTrigger[mIdx] = ms.warningTrigger;
        mp.speakerTrigger[mIdx] = ms.speakerTrigger;
        mp.passColor[mIdx] = ms.passColor;
        mp.failColor[mIdx] = ms.failColor;
        mp.toneId[mIdx] = ms.toneId;
        mp.volume[mIdx] = ms.volume;
        mp.soundPitch[mIdx] = ms.soundPitch;
        mp.repeatSound[mIdx] = ms.repeatSound;
        mp.soundLength[mIdx] = ms.soundLength;
        mp.warningIconId[mIdx] = ms.warningIconId;
        mp.innerFalloff[mIdx] = ms.innerFalloff;
        mp.outerFalloff[mIdx] = ms.outerFalloff;
        mp.sandboxMode[mIdx] = ms.sandboxMode;
        mp.digitalSignalChannel[mIdx] = ms.digitalSignalChannel;
      }
      break;
    }
    case KIND_CODE.HoloBeacon: {
      const hIdx = allocHoloBeaconEntry(store, destSlot);
      const hs = snapshot.holoBeaconSettings;
      if (hs !== undefined) {
        const hp = store.holoBeaconPool;
        hp.color[hIdx] = hs.color;
        hp.heightCm[hIdx] = hs.heightCm;
        hp.radiusCm[hIdx] = hs.radiusCm;
        hp.visibility[hIdx] = hs.visibility;
        hp.detailLevel[hIdx] = hs.detailLevel;
        hp.iconId[hIdx] = hs.iconId;
        hp.digitalSignalChannel[hIdx] = hs.digitalSignalChannel;
        hp.attractDarkFogRelay[hIdx] = hs.attractDarkFogRelay;
        hp.word[hIdx] = hs.word;
        hp.tags[hIdx] = Object.freeze([...hs.tags]);
        hp.name[hIdx] = hs.name;
        hp.comment[hIdx] = hs.comment;
        hp.commentColors[hIdx] =
          hs.commentColors !== undefined ? hs.commentColors.slice() : undefined;
      }
      break;
    }
    case KIND_CODE.SprayCoater:
      allocSprayCoaterEntry(store, destSlot);
      break;
    case KIND_CODE.DepotMkI:
    case KIND_CODE.DepotMkII:
    case KIND_CODE.BattlefieldAnalysisBase: {
      const cells = snapshot.kindCode === KIND_CODE.DepotMkI ? 30 : 60;
      const defaultBanned = snapshot.kindCode === KIND_CODE.BattlefieldAnalysisBase ? 10 : 0;
      const defaultMask =
        snapshot.kindCode === KIND_CODE.BattlefieldAnalysisBase
          ? BATTLE_BASE_DEFAULT_DRONE_MASK
          : 0;
      const dIdx = allocDepotEntry(store, destSlot, cells, defaultBanned, defaultMask);
      store.depotPool.bannedCount[dIdx] = snapshot.depotBannedCount ?? defaultBanned;
      store.depotPool.combatDroneMask[dIdx] = snapshot.depotCombatDroneMask ?? defaultMask;
      if (snapshot.depotCellFilters !== undefined) {
        store.depotPool.cellFilters.set(snapshot.depotCellFilters, dIdx * 60);
      }
      break;
    }
    case KIND_CODE.StorageTank:
      allocPortEntry(store.tankPool, store, destSlot);
      break;
    case KIND_CODE.RayReceiver:
    case KIND_CODE.EnergyExchanger:
    case KIND_CODE.MiningMachine:
    case KIND_CODE.WaterPump:
    case KIND_CODE.OilExtractor:
    case KIND_CODE.AutomaticPiler:
      allocPortEntry(store.port4Pool, store, destSlot);
      break;
    case KIND_CODE.Fractionator:
      allocPortEntry(store.fractionatorPool, store, destSlot);
      break;
    case KIND_CODE.PlanetaryLogisticsStation:
    case KIND_CODE.InterstellarLogisticsStation:
    case KIND_CODE.AdvancedMiningMachine: {
      const mode =
        snapshot.kindCode === KIND_CODE.InterstellarLogisticsStation
          ? "interstellar"
          : snapshot.kindCode === KIND_CODE.AdvancedMiningMachine
            ? "advancedMiner"
            : "planetary";
      const stIdx = allocStationEntry(store, destSlot, mode);
      const ss = snapshot.stationSettings;
      if (ss !== undefined) {
        const stp = store.stationPool;
        const base5 = stIdx * STATION_STORAGE_STRIDE;
        stp.storeItemId.set(ss.storeItemId, base5);
        stp.storeMaxCount.set(ss.storeMaxCount, base5);
        stp.storeSandboxMode.set(ss.storeSandboxMode, base5);
        stp.storeSandboxProliferator.set(ss.storeSandboxProliferator, base5);
        stp.localModes.set(ss.localModes, base5);
        stp.remoteModes.set(ss.remoteModes, base5);
        stp.portBindings.set(ss.portBindings, stIdx * STATION_PORT_STRIDE);
        stp.maxChargePower[stIdx] = ss.maxChargePower;
        stp.outputStackSize[stIdx] = ss.outputStackSize;
        stp.droneRange[stIdx] = ss.droneRange;
        stp.minDroneLoad[stIdx] = ss.minDroneLoad;
        stp.droneAutoReplenish[stIdx] = ss.droneAutoReplenish;
        stp.vesselRange[stIdx] = ss.vesselRange;
        stp.includeOrbitalCollector[stIdx] = ss.includeOrbitalCollector;
        stp.warpDistance[stIdx] = ss.warpDistance;
        stp.warperRequired[stIdx] = ss.warperRequired;
        stp.minVesselLoad[stIdx] = ss.minVesselLoad;
        stp.vesselAutoReplenish[stIdx] = ss.vesselAutoReplenish;
        stp.miningSpeed[stIdx] = ss.miningSpeed;
      }
      break;
    }
    case KIND_CODE.AssemblingMachine:
    case KIND_CODE.Smelter:
    case KIND_CODE.ChemicalPlant:
    case KIND_CODE.OilRefinery:
    case KIND_CODE.MiniatureParticleCollider:
    case KIND_CODE.ThermalPowerPlant:
    case KIND_CODE.ArtificialStar:
    case KIND_CODE.MiniFusionPowerPlant:
    case KIND_CODE.EMRailEjector:
    case KIND_CODE.VerticalLaunchingSilo:
      allocSlotEntry(store.productionPool, store, destSlot);
      break;
  }

  indexBuildingId(store, snapshot.buildingId, destSlot);
  return destSlot;
}

// ============================================================================
// Direct Edge & Stack Structural Operations
// ============================================================================

function findAvailableBeltEndpoint(
  occupied: number,
  first: number,
  capacity: number,
  preferred?: number,
): number {
  const end = first + capacity;
  if (preferred !== undefined) {
    if (preferred < first || preferred >= end) {
      throw new FactoryError(
        FactoryErrorCode.OUT_OF_RANGE,
        `Belt endpoint index ${preferred} is out of range [${first}..${end - 1}].`,
      );
    }
    if ((occupied & (1 << preferred)) !== 0) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_STATE,
        `Belt endpoint ${preferred} is already occupied.`,
      );
    }
    return preferred;
  }
  for (let i = first; i < end; i += 1) {
    if ((occupied & (1 << i)) === 0) {
      return i;
    }
  }
  throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Belt has no available endpoint.");
}

function updateEdgeSlotOnEndpoints(
  store: FactoryStore,
  oldEdgeId: number,
  newEdgeId: number,
): void {
  const kind = store.edgeKind[newEdgeId] ?? 0;
  const fromSlot = store.edgeFromSlot[newEdgeId] ?? -1;
  const toSlot = store.edgeToSlot[newEdgeId] ?? -1;
  const fromIndex = store.edgeFromIndex[newEdgeId] ?? 0;
  const toIndex = store.edgeToIndex[newEdgeId] ?? 0;

  switch (kind) {
    case EDGE_KIND.BeltToBelt: {
      const fromB = store.sparseIndex[fromSlot] ?? -1;
      if (fromB >= 0) store.beltPool.outEdgeId[fromB] = newEdgeId;
      const toB = store.sparseIndex[toSlot] ?? -1;
      if (toB >= 0) {
        const b3 = toB * 3;
        const c = store.beltPool.inBeltCount[toB] ?? 0;
        for (let i = 0; i < c; i += 1) {
          if (store.beltPool.inBeltEdges[b3 + i] === oldEdgeId) {
            store.beltPool.inBeltEdges[b3 + i] = newEdgeId;
            break;
          }
        }
      }
      break;
    }
    case EDGE_KIND.BeltToPort: {
      const fromB = store.sparseIndex[fromSlot] ?? -1;
      if (fromB >= 0) {
        store.beltPool.outEdgeId[fromB] = newEdgeId;
        store.beltPool.outPortEdgeId[fromB] = newEdgeId;
      }
      const portPool = getPortPoolForKind(store, store.kind[toSlot] ?? 0);
      const pIdx = store.sparseIndex[toSlot] ?? -1;
      if (portPool && pIdx >= 0) {
        portPool.portEdges[pIdx * portPool.stride + toIndex] = newEdgeId;
      }
      break;
    }
    case EDGE_KIND.PortToBelt: {
      const portPool = getPortPoolForKind(store, store.kind[fromSlot] ?? 0);
      const pIdx = store.sparseIndex[fromSlot] ?? -1;
      if (portPool && pIdx >= 0) {
        portPool.portEdges[pIdx * portPool.stride + fromIndex] = newEdgeId;
      }
      const toB = store.sparseIndex[toSlot] ?? -1;
      if (toB >= 0) store.beltPool.inPortEdgeId[toB] = newEdgeId;
      break;
    }
    case EDGE_KIND.BeltToSorter: {
      const sIdx = store.sparseIndex[toSlot] ?? -1;
      if (sIdx >= 0) store.sorterPool.inEdgeId[sIdx] = newEdgeId;
      break;
    }
    case EDGE_KIND.SorterToBelt: {
      const sIdx = store.sparseIndex[fromSlot] ?? -1;
      if (sIdx >= 0) store.sorterPool.outEdgeId[sIdx] = newEdgeId;
      break;
    }
    case EDGE_KIND.SlotToSorter: {
      const slotPool = getSlotPoolForKind(store, store.kind[fromSlot] ?? 0);
      const fIdx = store.sparseIndex[fromSlot] ?? -1;
      if (slotPool && fIdx >= 0) {
        slotPool.slotEdges[fIdx * 12 + fromIndex] = newEdgeId;
      }
      const sIdx = store.sparseIndex[toSlot] ?? -1;
      if (sIdx >= 0) store.sorterPool.inEdgeId[sIdx] = newEdgeId;
      break;
    }
    case EDGE_KIND.SorterToSlot: {
      const sIdx = store.sparseIndex[fromSlot] ?? -1;
      if (sIdx >= 0) store.sorterPool.outEdgeId[sIdx] = newEdgeId;
      const slotPool = getSlotPoolForKind(store, store.kind[toSlot] ?? 0);
      const fIdx = store.sparseIndex[toSlot] ?? -1;
      if (slotPool && fIdx >= 0) {
        slotPool.slotEdges[fIdx * 12 + toIndex] = newEdgeId;
      }
      break;
    }
  }
}

function applySplitterPriorityOnPortAttach(
  store: FactoryStore,
  splitterSlot: number,
  portIndex: number,
  isInputToSplitter: boolean,
): void {
  const sIdx = store.sparseIndex[splitterSlot] ?? -1;
  if (sIdx < 0) return;
  const sp = store.splitterPool;
  const bit = 1 << portIndex;
  const presets = sp.priorityPresets[sIdx] ?? 0;
  if ((presets & bit) === 0) return;

  const remaining = presets & ~bit;
  sp.priorityPresets[sIdx] = remaining;
  if (isInputToSplitter) {
    if ((sp.priorityInputPort[sIdx] ?? -1) < 0) {
      sp.priorityInputPort[sIdx] = portIndex;
    }
    if (remaining === 0) {
      sp.priorityFilterPresetId[sIdx] = 0;
    }
  } else {
    if ((sp.priorityOutputPort[sIdx] ?? -1) < 0) {
      sp.priorityOutputPort[sIdx] = portIndex;
      store.filterId[splitterSlot] = sp.priorityFilterPresetId[sIdx] ?? 0;
      sp.priorityFilterPresetId[sIdx] = 0;
    } else if (remaining === 0) {
      sp.priorityFilterPresetId[sIdx] = 0;
    }
  }
}

function clearSplitterPriorityOnPortDetach(
  store: FactoryStore,
  splitterSlot: number,
  portIndex: number,
): void {
  const sIdx = store.sparseIndex[splitterSlot] ?? -1;
  if (sIdx < 0) return;
  const sp = store.splitterPool;
  if (sp.priorityInputPort[sIdx] === portIndex) {
    sp.priorityInputPort[sIdx] = -1;
  }
  if (sp.priorityOutputPort[sIdx] === portIndex) {
    sp.priorityOutputPort[sIdx] = -1;
    store.filterId[splitterSlot] = 0;
  }
}

export interface DirectEdgeResult {
  readonly edgeId: number;
  readonly fromIndex: number;
  readonly toIndex: number;
}

/**
 * Void-returning edge connector for snapshot decode with an inlined `BeltToBelt` fast path.
 * Avoids per-edge `{ edgeId, fromIndex, toIndex }` allocations and capacity checks when the
 * caller has pre-reserved edge and belt pool capacities.
 */
export function connectDecodedEdge(
  store: FactoryStore,
  kind: EdgeKind,
  fromSlot: number,
  fromIndexArg: number,
  toSlot: number,
  toIndexArg: number,
  offset: number,
  preferredBeltEndpoint: number | undefined,
): void {
  if (kind === EDGE_KIND.BeltToBelt) {
    if (fromSlot === toSlot) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_STATE,
        "A building cannot connect to itself.",
      );
    }
    if (
      (store.kind[fromSlot] ?? 0) !== KIND_CODE.ConveyorBelt ||
      (store.kind[toSlot] ?? 0) !== KIND_CODE.ConveyorBelt
    ) {
      throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Expected two conveyor belts.");
    }
    const bp = store.beltPool;
    let fromB = store.sparseIndex[fromSlot] ?? -1;
    if (fromB < 0) {
      if (bp.count < bp.capacity) {
        fromB = bp.count++;
        bp.ownerSlot[fromB] = fromSlot;
        store.sparseIndex[fromSlot] = fromB;
      } else {
        fromB = ensureBeltPoolEntry(store, fromSlot);
      }
    }
    let toB = store.sparseIndex[toSlot] ?? -1;
    if (toB < 0) {
      if (bp.count < bp.capacity) {
        toB = bp.count++;
        bp.ownerSlot[toB] = toSlot;
        store.sparseIndex[toSlot] = toB;
      } else {
        toB = ensureBeltPoolEntry(store, toSlot);
      }
    }
    if ((store.beltOutSlot[fromSlot] ?? -1) >= 0 || (bp.outPortBuildingSlot[fromB] ?? -1) >= 0) {
      throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Belt output is already connected.");
    }
    const idxIn = bp.inBeltCount[toB] ?? 0;
    if ((bp.inPortBuildingSlot[toB] ?? -1) >= 0 || idxIn >= BELT_INPUT_CAPACITY) {
      throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Target belt has no available input.");
    }
    const toIndex = findAvailableBeltEndpoint(
      bp.occupiedEndpoints[toB] ?? 0,
      BELT_FIRST_INPUT_ENDPOINT,
      BELT_INPUT_CAPACITY,
      preferredBeltEndpoint,
    );
    const edgeId = store.edgeCount++;
    store.edgeKind[edgeId] = kind;
    store.edgeFromSlot[edgeId] = fromSlot;
    store.edgeToSlot[edgeId] = toSlot;
    store.edgeFromIndex[edgeId] = BELT_OUTPUT_ENDPOINT;
    store.edgeToIndex[edgeId] = toIndex;
    store.edgeOffset[edgeId] = 0;

    store.beltOutSlot[fromSlot] = toSlot;
    bp.occupiedEndpoints[fromB] = (bp.occupiedEndpoints[fromB] ?? 0) | 1;
    bp.outEdgeId[fromB] = edgeId;

    const b3 = toB * 3;
    bp.inBeltCount[toB] = idxIn + 1;
    bp.inBeltSlots[b3 + idxIn] = fromSlot;
    bp.inBeltEndIndices[b3 + idxIn] = toIndex;
    bp.inBeltEdges[b3 + idxIn] = edgeId;
    bp.occupiedEndpoints[toB] = (bp.occupiedEndpoints[toB] ?? 0) | (1 << toIndex);
    return;
  }
  connectEdgeDirect(
    store,
    kind,
    fromSlot,
    fromIndexArg,
    toSlot,
    toIndexArg,
    offset,
    preferredBeltEndpoint,
    false,
  );
}

/**
 * Structurally connects two endpoints in `store` and attaches all dense & sparse references.
 * When `skipSideEffects` is `true`, skips automatic Splitter priority and Station `portBindings`
 * updates so patch replay and merge can restore exact saved state separately.
 */
export function connectEdgeDirect(
  store: FactoryStore,
  kind: EdgeKind,
  fromSlot: number,
  fromIndexArg: number,
  toSlot: number,
  toIndexArg: number,
  offset = 0,
  preferredBeltEndpoint?: number,
  skipSideEffects = false,
): DirectEdgeResult {
  if (fromSlot === toSlot) {
    throw new FactoryError(FactoryErrorCode.INVALID_STATE, "A building cannot connect to itself.");
  }
  if (!Number.isInteger(offset) || offset < -128 || offset > 127) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      `Belt offset ${offset} must be an integer in [-128..127].`,
    );
  }

  let fromIndex = fromIndexArg;
  let toIndex = toIndexArg;

  switch (kind) {
    case EDGE_KIND.BeltToBelt: {
      if (
        (store.kind[fromSlot] ?? 0) !== KIND_CODE.ConveyorBelt ||
        (store.kind[toSlot] ?? 0) !== KIND_CODE.ConveyorBelt
      ) {
        throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Expected two conveyor belts.");
      }
      const fromB = ensureBeltPoolEntry(store, fromSlot);
      const toB = ensureBeltPoolEntry(store, toSlot);
      if (
        (store.beltOutSlot[fromSlot] ?? -1) >= 0 ||
        (store.beltPool.outPortBuildingSlot[fromB] ?? -1) >= 0
      ) {
        throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Belt output is already connected.");
      }
      if (
        (store.beltPool.inPortBuildingSlot[toB] ?? -1) >= 0 ||
        (store.beltPool.inBeltCount[toB] ?? 0) >= BELT_INPUT_CAPACITY
      ) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_STATE,
          "Target belt has no available input.",
        );
      }
      fromIndex = BELT_OUTPUT_ENDPOINT;
      toIndex = findAvailableBeltEndpoint(
        store.beltPool.occupiedEndpoints[toB] ?? 0,
        BELT_FIRST_INPUT_ENDPOINT,
        BELT_INPUT_CAPACITY,
        preferredBeltEndpoint,
      );

      const edgeId = store.edgeCount;
      ensureEdgeCapacity(store, edgeId + 1);
      store.edgeCount = edgeId + 1;
      store.edgeKind[edgeId] = kind;
      store.edgeFromSlot[edgeId] = fromSlot;
      store.edgeToSlot[edgeId] = toSlot;
      store.edgeFromIndex[edgeId] = fromIndex;
      store.edgeToIndex[edgeId] = toIndex;
      store.edgeOffset[edgeId] = 0;

      store.beltOutSlot[fromSlot] = toSlot;
      store.beltPool.occupiedEndpoints[fromB] = (store.beltPool.occupiedEndpoints[fromB] ?? 0) | 1;
      store.beltPool.outEdgeId[fromB] = edgeId;

      const idxIn = store.beltPool.inBeltCount[toB] ?? 0;
      const b3 = toB * 3;
      store.beltPool.inBeltCount[toB] = idxIn + 1;
      store.beltPool.inBeltSlots[b3 + idxIn] = fromSlot;
      store.beltPool.inBeltEndIndices[b3 + idxIn] = toIndex;
      store.beltPool.inBeltEdges[b3 + idxIn] = edgeId;
      store.beltPool.occupiedEndpoints[toB] =
        (store.beltPool.occupiedEndpoints[toB] ?? 0) | (1 << toIndex);

      return { edgeId, fromIndex, toIndex };
    }

    case EDGE_KIND.BeltToPort: {
      const portPool = getPortPoolForKind(store, store.kind[toSlot] ?? 0);
      if ((store.kind[fromSlot] ?? 0) !== KIND_CODE.ConveyorBelt || portPool === null) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_ARGUMENT,
          "Expected belt and port building.",
        );
      }
      const toPortCount = Math.min(
        portPool.stride,
        BUILDING_SPECS[store.itemId[toSlot] as BuildingItemId]?.portPoses.length ?? 0,
      );
      if (!Number.isInteger(toIndex) || toIndex < 0 || toIndex >= toPortCount) {
        throw new FactoryError(
          FactoryErrorCode.OUT_OF_RANGE,
          `Port index ${toIndex} out of range.`,
        );
      }
      const fromB = ensureBeltPoolEntry(store, fromSlot);
      const pIdx = store.sparseIndex[toSlot] ?? -1;
      if (
        (store.beltOutSlot[fromSlot] ?? -1) >= 0 ||
        (store.beltPool.outPortBuildingSlot[fromB] ?? -1) >= 0 ||
        (store.beltPool.inPortBuildingSlot[fromB] ?? -1) >= 0
      ) {
        throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Belt cannot connect to port.");
      }
      if (
        pIdx < 0 ||
        (portPool.portDirs[pIdx * portPool.stride + toIndex] ?? 0) !== PORT_DIR.None
      ) {
        throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Port is already connected.");
      }
      fromIndex = BELT_OUTPUT_ENDPOINT;

      const edgeId = store.edgeCount;
      ensureEdgeCapacity(store, edgeId + 1);
      store.edgeCount = edgeId + 1;
      store.edgeKind[edgeId] = kind;
      store.edgeFromSlot[edgeId] = fromSlot;
      store.edgeToSlot[edgeId] = toSlot;
      store.edgeFromIndex[edgeId] = fromIndex;
      store.edgeToIndex[edgeId] = toIndex;
      store.edgeOffset[edgeId] = 0;

      store.beltPool.occupiedEndpoints[fromB] = (store.beltPool.occupiedEndpoints[fromB] ?? 0) | 1;
      store.beltPool.outPortBuildingSlot[fromB] = toSlot;
      store.beltPool.outPortIndex[fromB] = toIndex;
      store.beltPool.outPortEdgeId[fromB] = edgeId;
      store.beltPool.outEdgeId[fromB] = edgeId;

      const slotOffset = pIdx * portPool.stride + toIndex;
      portPool.portBeltSlots[slotOffset] = fromSlot;
      portPool.portDirs[slotOffset] = PORT_DIR.Input;
      portPool.portEdges[slotOffset] = edgeId;

      if (!skipSideEffects) {
        const toKind = store.kind[toSlot] ?? 0;
        if (toKind === KIND_CODE.Splitter) {
          applySplitterPriorityOnPortAttach(store, toSlot, toIndex, true);
        } else if (
          (toKind === KIND_CODE.PlanetaryLogisticsStation ||
            toKind === KIND_CODE.InterstellarLogisticsStation) &&
          pIdx >= 0
        ) {
          // Native DSP PlanetFactory.ApplyPickTarget clears any stored output binding on input attach.
          store.stationPool.portBindings[pIdx * STATION_PORT_STRIDE + toIndex] = -1;
        }
      }
      return { edgeId, fromIndex, toIndex };
    }

    case EDGE_KIND.PortToBelt: {
      const portPool = getPortPoolForKind(store, store.kind[fromSlot] ?? 0);
      if (portPool === null || (store.kind[toSlot] ?? 0) !== KIND_CODE.ConveyorBelt) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_ARGUMENT,
          "Expected port building and belt.",
        );
      }
      const fromPortCount = Math.min(
        portPool.stride,
        BUILDING_SPECS[store.itemId[fromSlot] as BuildingItemId]?.portPoses.length ?? 0,
      );
      if (!Number.isInteger(fromIndex) || fromIndex < 0 || fromIndex >= fromPortCount) {
        throw new FactoryError(
          FactoryErrorCode.OUT_OF_RANGE,
          `Port index ${fromIndex} out of range.`,
        );
      }
      const pIdx = store.sparseIndex[fromSlot] ?? -1;
      const toB = ensureBeltPoolEntry(store, toSlot);
      if (
        pIdx < 0 ||
        (portPool.portDirs[pIdx * portPool.stride + fromIndex] ?? 0) !== PORT_DIR.None
      ) {
        throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Port is already connected.");
      }
      if (
        (store.beltPool.inPortBuildingSlot[toB] ?? -1) >= 0 ||
        (store.beltPool.outPortBuildingSlot[toB] ?? -1) >= 0 ||
        (store.beltPool.inBeltCount[toB] ?? 0) > 0
      ) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_STATE,
          "Belt already has a conflicting input or port connection.",
        );
      }
      toIndex = BELT_FIRST_INPUT_ENDPOINT;

      const edgeId = store.edgeCount;
      ensureEdgeCapacity(store, edgeId + 1);
      store.edgeCount = edgeId + 1;
      store.edgeKind[edgeId] = kind;
      store.edgeFromSlot[edgeId] = fromSlot;
      store.edgeToSlot[edgeId] = toSlot;
      store.edgeFromIndex[edgeId] = fromIndex;
      store.edgeToIndex[edgeId] = toIndex;
      store.edgeOffset[edgeId] = 0;

      const slotOffset = pIdx * portPool.stride + fromIndex;
      portPool.portBeltSlots[slotOffset] = toSlot;
      portPool.portDirs[slotOffset] = PORT_DIR.Output;
      portPool.portEdges[slotOffset] = edgeId;

      store.beltPool.occupiedEndpoints[toB] =
        (store.beltPool.occupiedEndpoints[toB] ?? 0) | (1 << BELT_FIRST_INPUT_ENDPOINT);
      store.beltPool.inPortBuildingSlot[toB] = fromSlot;
      store.beltPool.inPortIndex[toB] = fromIndex;
      store.beltPool.inPortEdgeId[toB] = edgeId;

      if (!skipSideEffects && (store.kind[fromSlot] ?? 0) === KIND_CODE.Splitter) {
        applySplitterPriorityOnPortAttach(store, fromSlot, fromIndex, false);
      }
      return { edgeId, fromIndex, toIndex };
    }

    case EDGE_KIND.BeltToSorter: {
      if (
        (store.kind[fromSlot] ?? 0) !== KIND_CODE.ConveyorBelt ||
        (store.kind[toSlot] ?? 0) !== KIND_CODE.Sorter
      ) {
        throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Expected belt and sorter.");
      }
      const fromB = ensureBeltPoolEntry(store, fromSlot);
      const sIdx = store.sparseIndex[toSlot] ?? -1;
      if (sIdx < 0) {
        throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Sorter state missing.");
      }
      const sp = store.sorterPool;
      if (sp.inTargetKind[sIdx] !== SORTER_TARGET_KIND.None) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_STATE,
          "Sorter input endpoint is already connected.",
        );
      }
      if (
        sp.outTargetKind[sIdx] !== SORTER_TARGET_KIND.None &&
        sp.outTargetSlot[sIdx] === fromSlot
      ) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_STATE,
          "A sorter's two ends must connect to different buildings.",
        );
      }
      fromIndex = findAvailableBeltEndpoint(
        store.beltPool.occupiedEndpoints[fromB] ?? 0,
        BELT_FIRST_SORTER_ENDPOINT,
        BELT_SORTER_CAPACITY,
        preferredBeltEndpoint,
      );
      toIndex = 1;

      const edgeId = store.edgeCount;
      ensureEdgeCapacity(store, edgeId + 1);
      store.edgeCount = edgeId + 1;
      store.edgeKind[edgeId] = kind;
      store.edgeFromSlot[edgeId] = fromSlot;
      store.edgeToSlot[edgeId] = toSlot;
      store.edgeFromIndex[edgeId] = fromIndex;
      store.edgeToIndex[edgeId] = toIndex;
      store.edgeOffset[edgeId] = offset;

      store.beltPool.occupiedEndpoints[fromB] =
        (store.beltPool.occupiedEndpoints[fromB] ?? 0) | (1 << fromIndex);
      ensureBeltAux(store.beltPool, fromB).outputSorterSlots.push(toSlot);

      sp.inTargetKind[sIdx] = SORTER_TARGET_KIND.Belt;
      sp.inTargetSlot[sIdx] = fromSlot;
      sp.inTargetSubIndex[sIdx] = fromIndex;
      sp.inOffset[sIdx] = offset;
      sp.inEdgeId[sIdx] = edgeId;
      return { edgeId, fromIndex, toIndex };
    }

    case EDGE_KIND.SorterToBelt: {
      if (
        (store.kind[fromSlot] ?? 0) !== KIND_CODE.Sorter ||
        (store.kind[toSlot] ?? 0) !== KIND_CODE.ConveyorBelt
      ) {
        throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Expected sorter and belt.");
      }
      const sIdx = store.sparseIndex[fromSlot] ?? -1;
      const toB = ensureBeltPoolEntry(store, toSlot);
      if (sIdx < 0) {
        throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Sorter state missing.");
      }
      const sp = store.sorterPool;
      if (sp.outTargetKind[sIdx] !== SORTER_TARGET_KIND.None) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_STATE,
          "Sorter output endpoint is already connected.",
        );
      }
      if (sp.inTargetKind[sIdx] !== SORTER_TARGET_KIND.None && sp.inTargetSlot[sIdx] === toSlot) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_STATE,
          "A sorter's two ends must connect to different buildings.",
        );
      }
      fromIndex = 0;
      toIndex = findAvailableBeltEndpoint(
        store.beltPool.occupiedEndpoints[toB] ?? 0,
        BELT_FIRST_SORTER_ENDPOINT,
        BELT_SORTER_CAPACITY,
        preferredBeltEndpoint,
      );

      const edgeId = store.edgeCount;
      ensureEdgeCapacity(store, edgeId + 1);
      store.edgeCount = edgeId + 1;
      store.edgeKind[edgeId] = kind;
      store.edgeFromSlot[edgeId] = fromSlot;
      store.edgeToSlot[edgeId] = toSlot;
      store.edgeFromIndex[edgeId] = fromIndex;
      store.edgeToIndex[edgeId] = toIndex;
      store.edgeOffset[edgeId] = offset;

      store.beltPool.occupiedEndpoints[toB] =
        (store.beltPool.occupiedEndpoints[toB] ?? 0) | (1 << toIndex);
      ensureBeltAux(store.beltPool, toB).inputSorterSlots.push(fromSlot);

      sp.outTargetKind[sIdx] = SORTER_TARGET_KIND.Belt;
      sp.outTargetSlot[sIdx] = toSlot;
      sp.outTargetSubIndex[sIdx] = toIndex;
      sp.outOffset[sIdx] = offset;
      sp.outEdgeId[sIdx] = edgeId;
      return { edgeId, fromIndex, toIndex };
    }

    case EDGE_KIND.SlotToSorter: {
      const slotPool = getSlotPoolForKind(store, store.kind[fromSlot] ?? 0);
      if (slotPool === null || (store.kind[toSlot] ?? 0) !== KIND_CODE.Sorter) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_ARGUMENT,
          "Expected slot building and sorter.",
        );
      }
      const slotCount =
        BUILDING_SPECS[(store.itemId[fromSlot] ?? 0) as BuildingItemId].slotPoses.length;
      if (!Number.isInteger(fromIndex) || fromIndex < 0 || fromIndex >= slotCount) {
        throw new FactoryError(
          FactoryErrorCode.OUT_OF_RANGE,
          `Slot index ${fromIndex} out of range.`,
        );
      }
      if (
        (store.kind[fromSlot] ?? 0) === KIND_CODE.Lab &&
        (store.stackBottomSlot[fromSlot] ?? -1) >= 0
      ) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_STATE,
          "Only the bottom lab layer can connect sorter slots.",
        );
      }
      const fIdx = store.sparseIndex[fromSlot] ?? -1;
      const sIdx = store.sparseIndex[toSlot] ?? -1;
      if (fIdx < 0 || sIdx < 0) {
        throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Facility or sorter state missing.");
      }
      if ((slotPool.slotDirs[fIdx * 12 + fromIndex] ?? 0) !== SLOT_DIR.None) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_STATE,
          "Facility slot is already connected.",
        );
      }
      const sp = store.sorterPool;
      if (sp.inTargetKind[sIdx] !== SORTER_TARGET_KIND.None) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_STATE,
          "Sorter input endpoint is already connected.",
        );
      }
      if (
        sp.outTargetKind[sIdx] !== SORTER_TARGET_KIND.None &&
        sp.outTargetSlot[sIdx] === fromSlot
      ) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_STATE,
          "A sorter's two ends must connect to different buildings.",
        );
      }
      toIndex = 1;

      const edgeId = store.edgeCount;
      ensureEdgeCapacity(store, edgeId + 1);
      store.edgeCount = edgeId + 1;
      store.edgeKind[edgeId] = kind;
      store.edgeFromSlot[edgeId] = fromSlot;
      store.edgeToSlot[edgeId] = toSlot;
      store.edgeFromIndex[edgeId] = fromIndex;
      store.edgeToIndex[edgeId] = toIndex;
      store.edgeOffset[edgeId] = 0;

      slotPool.slotSorterSlots[fIdx * 12 + fromIndex] = toSlot;
      slotPool.slotDirs[fIdx * 12 + fromIndex] = SLOT_DIR.Output;
      slotPool.slotEdges[fIdx * 12 + fromIndex] = edgeId;

      sp.inTargetKind[sIdx] = SORTER_TARGET_KIND.Slot;
      sp.inTargetSlot[sIdx] = fromSlot;
      sp.inTargetSubIndex[sIdx] = fromIndex;
      sp.inOffset[sIdx] = 0;
      sp.inEdgeId[sIdx] = edgeId;
      return { edgeId, fromIndex, toIndex };
    }

    case EDGE_KIND.SorterToSlot: {
      const slotPool = getSlotPoolForKind(store, store.kind[toSlot] ?? 0);
      if ((store.kind[fromSlot] ?? 0) !== KIND_CODE.Sorter || slotPool === null) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_ARGUMENT,
          "Expected sorter and slot building.",
        );
      }
      const slotCount =
        BUILDING_SPECS[(store.itemId[toSlot] ?? 0) as BuildingItemId].slotPoses.length;
      if (!Number.isInteger(toIndex) || toIndex < 0 || toIndex >= slotCount) {
        throw new FactoryError(
          FactoryErrorCode.OUT_OF_RANGE,
          `Slot index ${toIndex} out of range.`,
        );
      }
      if (
        (store.kind[toSlot] ?? 0) === KIND_CODE.Lab &&
        (store.stackBottomSlot[toSlot] ?? -1) >= 0
      ) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_STATE,
          "Only the bottom lab layer can connect sorter slots.",
        );
      }
      const sIdx = store.sparseIndex[fromSlot] ?? -1;
      const fIdx = store.sparseIndex[toSlot] ?? -1;
      if (fIdx < 0 || sIdx < 0) {
        throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Facility or sorter state missing.");
      }
      if ((slotPool.slotDirs[fIdx * 12 + toIndex] ?? 0) !== SLOT_DIR.None) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_STATE,
          "Facility slot is already connected.",
        );
      }
      const sp = store.sorterPool;
      if (sp.outTargetKind[sIdx] !== SORTER_TARGET_KIND.None) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_STATE,
          "Sorter output endpoint is already connected.",
        );
      }
      if (sp.inTargetKind[sIdx] !== SORTER_TARGET_KIND.None && sp.inTargetSlot[sIdx] === toSlot) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_STATE,
          "A sorter's two ends must connect to different buildings.",
        );
      }
      fromIndex = 0;

      const edgeId = store.edgeCount;
      ensureEdgeCapacity(store, edgeId + 1);
      store.edgeCount = edgeId + 1;
      store.edgeKind[edgeId] = kind;
      store.edgeFromSlot[edgeId] = fromSlot;
      store.edgeToSlot[edgeId] = toSlot;
      store.edgeFromIndex[edgeId] = fromIndex;
      store.edgeToIndex[edgeId] = toIndex;
      store.edgeOffset[edgeId] = 0;

      slotPool.slotSorterSlots[fIdx * 12 + toIndex] = fromSlot;
      slotPool.slotDirs[fIdx * 12 + toIndex] = SLOT_DIR.Input;
      slotPool.slotEdges[fIdx * 12 + toIndex] = edgeId;

      sp.outTargetKind[sIdx] = SORTER_TARGET_KIND.Slot;
      sp.outTargetSlot[sIdx] = toSlot;
      sp.outTargetSubIndex[sIdx] = toIndex;
      sp.outOffset[sIdx] = 0;
      sp.outEdgeId[sIdx] = edgeId;
      return { edgeId, fromIndex, toIndex };
    }
  }
}

/** Disconnects explicit edge `edgeId`, detaching endpoint refs and swap-removing from the edge table. */
export function disconnectEdgeDirect(store: FactoryStore, edgeId: number): boolean {
  if (edgeId < 0 || edgeId >= store.edgeCount) {
    return false;
  }
  const kind = store.edgeKind[edgeId] ?? 0;
  const fromSlot = store.edgeFromSlot[edgeId] ?? -1;
  const toSlot = store.edgeToSlot[edgeId] ?? -1;
  const fromIndex = store.edgeFromIndex[edgeId] ?? 0;
  const toIndex = store.edgeToIndex[edgeId] ?? 0;

  switch (kind) {
    case EDGE_KIND.BeltToBelt: {
      const fromB = store.sparseIndex[fromSlot] ?? -1;
      const toB = store.sparseIndex[toSlot] ?? -1;
      store.beltOutSlot[fromSlot] = -1;
      if (fromB >= 0) {
        store.beltPool.occupiedEndpoints[fromB] =
          (store.beltPool.occupiedEndpoints[fromB] ?? 0) & ~1;
        store.beltPool.outEdgeId[fromB] = -1;
      }
      if (toB >= 0) {
        const bp = store.beltPool;
        const b3 = toB * 3;
        const c = bp.inBeltCount[toB] ?? 0;
        for (let i = 0; i < c; i += 1) {
          if (bp.inBeltSlots[b3 + i] === fromSlot) {
            for (let j = i; j < c - 1; j += 1) {
              bp.inBeltSlots[b3 + j] = bp.inBeltSlots[b3 + j + 1] ?? -1;
              bp.inBeltEndIndices[b3 + j] = bp.inBeltEndIndices[b3 + j + 1] ?? 0;
              bp.inBeltEdges[b3 + j] = bp.inBeltEdges[b3 + j + 1] ?? -1;
            }
            bp.inBeltSlots[b3 + c - 1] = -1;
            bp.inBeltEndIndices[b3 + c - 1] = 0;
            bp.inBeltEdges[b3 + c - 1] = -1;
            bp.inBeltCount[toB] = c - 1;
            break;
          }
        }
        bp.occupiedEndpoints[toB] = (bp.occupiedEndpoints[toB] ?? 0) & ~(1 << toIndex);
      }
      break;
    }

    case EDGE_KIND.BeltToPort: {
      const fromB = store.sparseIndex[fromSlot] ?? -1;
      if (fromB >= 0) {
        store.beltPool.occupiedEndpoints[fromB] =
          (store.beltPool.occupiedEndpoints[fromB] ?? 0) & ~1;
        store.beltPool.outPortBuildingSlot[fromB] = -1;
        store.beltPool.outPortIndex[fromB] = -1;
        store.beltPool.outPortEdgeId[fromB] = -1;
        store.beltPool.outEdgeId[fromB] = -1;
      }
      const portPool = getPortPoolForKind(store, store.kind[toSlot] ?? 0);
      const pIdx = store.sparseIndex[toSlot] ?? -1;
      if (portPool && pIdx >= 0) {
        const off = pIdx * portPool.stride + toIndex;
        portPool.portBeltSlots[off] = -1;
        portPool.portDirs[off] = PORT_DIR.None;
        portPool.portEdges[off] = -1;
      }
      if ((store.kind[toSlot] ?? 0) === KIND_CODE.Splitter) {
        clearSplitterPriorityOnPortDetach(store, toSlot, toIndex);
      }
      break;
    }

    case EDGE_KIND.PortToBelt: {
      const portPool = getPortPoolForKind(store, store.kind[fromSlot] ?? 0);
      const pIdx = store.sparseIndex[fromSlot] ?? -1;
      if (portPool && pIdx >= 0) {
        const off = pIdx * portPool.stride + fromIndex;
        portPool.portBeltSlots[off] = -1;
        portPool.portDirs[off] = PORT_DIR.None;
        portPool.portEdges[off] = -1;
      }
      const fromKind = store.kind[fromSlot] ?? 0;
      if (fromKind === KIND_CODE.Splitter) {
        clearSplitterPriorityOnPortDetach(store, fromSlot, fromIndex);
      }
      const toB = store.sparseIndex[toSlot] ?? -1;
      if (toB >= 0) {
        store.beltPool.occupiedEndpoints[toB] =
          (store.beltPool.occupiedEndpoints[toB] ?? 0) & ~(1 << BELT_FIRST_INPUT_ENDPOINT);
        store.beltPool.inPortBuildingSlot[toB] = -1;
        store.beltPool.inPortIndex[toB] = -1;
        store.beltPool.inPortEdgeId[toB] = -1;
      }
      break;
    }

    case EDGE_KIND.BeltToSorter: {
      const fromB = store.sparseIndex[fromSlot] ?? -1;
      if (fromB >= 0) {
        store.beltPool.occupiedEndpoints[fromB] =
          (store.beltPool.occupiedEndpoints[fromB] ?? 0) & ~(1 << fromIndex);
        const aux = store.beltPool.aux[fromB];
        if (aux) removeIntFromArray(aux.outputSorterSlots, toSlot);
      }
      const sIdx = store.sparseIndex[toSlot] ?? -1;
      if (sIdx >= 0) {
        store.sorterPool.inTargetKind[sIdx] = SORTER_TARGET_KIND.None;
        store.sorterPool.inTargetSlot[sIdx] = -1;
        store.sorterPool.inTargetSubIndex[sIdx] = 0;
        store.sorterPool.inOffset[sIdx] = 0;
        store.sorterPool.inEdgeId[sIdx] = -1;
      }
      break;
    }

    case EDGE_KIND.SorterToBelt: {
      const sIdx = store.sparseIndex[fromSlot] ?? -1;
      if (sIdx >= 0) {
        store.sorterPool.outTargetKind[sIdx] = SORTER_TARGET_KIND.None;
        store.sorterPool.outTargetSlot[sIdx] = -1;
        store.sorterPool.outTargetSubIndex[sIdx] = 0;
        store.sorterPool.outOffset[sIdx] = 0;
        store.sorterPool.outEdgeId[sIdx] = -1;
      }
      const toB = store.sparseIndex[toSlot] ?? -1;
      if (toB >= 0) {
        store.beltPool.occupiedEndpoints[toB] =
          (store.beltPool.occupiedEndpoints[toB] ?? 0) & ~(1 << toIndex);
        const aux = store.beltPool.aux[toB];
        if (aux) removeIntFromArray(aux.inputSorterSlots, fromSlot);
      }
      break;
    }

    case EDGE_KIND.SlotToSorter: {
      const slotPool = getSlotPoolForKind(store, store.kind[fromSlot] ?? 0);
      const fIdx = store.sparseIndex[fromSlot] ?? -1;
      if (slotPool && fIdx >= 0) {
        const off = fIdx * 12 + fromIndex;
        slotPool.slotSorterSlots[off] = -1;
        slotPool.slotDirs[off] = SLOT_DIR.None;
        slotPool.slotEdges[off] = -1;
      }
      const sIdx = store.sparseIndex[toSlot] ?? -1;
      if (sIdx >= 0) {
        store.sorterPool.inTargetKind[sIdx] = SORTER_TARGET_KIND.None;
        store.sorterPool.inTargetSlot[sIdx] = -1;
        store.sorterPool.inTargetSubIndex[sIdx] = 0;
        store.sorterPool.inOffset[sIdx] = 0;
        store.sorterPool.inEdgeId[sIdx] = -1;
      }
      break;
    }

    case EDGE_KIND.SorterToSlot: {
      const sIdx = store.sparseIndex[fromSlot] ?? -1;
      if (sIdx >= 0) {
        store.sorterPool.outTargetKind[sIdx] = SORTER_TARGET_KIND.None;
        store.sorterPool.outTargetSlot[sIdx] = -1;
        store.sorterPool.outTargetSubIndex[sIdx] = 0;
        store.sorterPool.outOffset[sIdx] = 0;
        store.sorterPool.outEdgeId[sIdx] = -1;
      }
      const slotPool = getSlotPoolForKind(store, store.kind[toSlot] ?? 0);
      const fIdx = store.sparseIndex[toSlot] ?? -1;
      if (slotPool && fIdx >= 0) {
        const off = fIdx * 12 + toIndex;
        slotPool.slotSorterSlots[off] = -1;
        slotPool.slotDirs[off] = SLOT_DIR.None;
        slotPool.slotEdges[off] = -1;
      }
      break;
    }
  }

  const lastEdge = store.edgeCount - 1;
  store.edgeCount = lastEdge;
  if (edgeId !== lastEdge) {
    store.edgeKind[edgeId] = store.edgeKind[lastEdge] ?? 0;
    store.edgeFromSlot[edgeId] = store.edgeFromSlot[lastEdge] ?? -1;
    store.edgeToSlot[edgeId] = store.edgeToSlot[lastEdge] ?? -1;
    store.edgeFromIndex[edgeId] = store.edgeFromIndex[lastEdge] ?? 0;
    store.edgeToIndex[edgeId] = store.edgeToIndex[lastEdge] ?? 0;
    store.edgeOffset[edgeId] = store.edgeOffset[lastEdge] ?? 0;
    updateEdgeSlotOnEndpoints(store, lastEdge, edgeId);
  }
  store.edgeFromSlot[lastEdge] = -1;
  store.edgeToSlot[lastEdge] = -1;

  return true;
}

/** Collects all explicit edge IDs attached to `slot` (in safe snapshot order for disconnecting). */
export function collectEdgeIdsForSlot(store: FactoryStore, slot: number): number[] {
  const kindCode = store.kind[slot] ?? 0;
  const sIdx = store.sparseIndex[slot] ?? -1;
  const edges: number[] = [];
  if (sIdx < 0) {
    return edges;
  }

  if (kindCode === KIND_CODE.ConveyorBelt) {
    const bp = store.beltPool;
    const outEdge = bp.outEdgeId[sIdx] ?? -1;
    if (outEdge >= 0) edges.push(outEdge);
    const inPortEdge = bp.inPortEdgeId[sIdx] ?? -1;
    if (inPortEdge >= 0) edges.push(inPortEdge);
    const b3 = sIdx * 3;
    const inCount = bp.inBeltCount[sIdx] ?? 0;
    for (let i = 0; i < inCount; i += 1) {
      const e = bp.inBeltEdges[b3 + i] ?? -1;
      if (e >= 0) edges.push(e);
    }
    const aux = bp.aux[sIdx];
    if (aux) {
      for (const sorterSlot of aux.inputSorterSlots) {
        const sorterIdx = store.sparseIndex[sorterSlot] ?? -1;
        const e = sorterIdx >= 0 ? (store.sorterPool.outEdgeId[sorterIdx] ?? -1) : -1;
        if (e >= 0) edges.push(e);
      }
      for (const sorterSlot of aux.outputSorterSlots) {
        const sorterIdx = store.sparseIndex[sorterSlot] ?? -1;
        const e = sorterIdx >= 0 ? (store.sorterPool.inEdgeId[sorterIdx] ?? -1) : -1;
        if (e >= 0) edges.push(e);
      }
    }
    return edges;
  }

  if (kindCode === KIND_CODE.Sorter) {
    const inEdge = store.sorterPool.inEdgeId[sIdx] ?? -1;
    if (inEdge >= 0) edges.push(inEdge);
    const outEdge = store.sorterPool.outEdgeId[sIdx] ?? -1;
    if (outEdge >= 0) edges.push(outEdge);
    return edges;
  }

  const portPool = getPortPoolForKind(store, kindCode);
  if (portPool) {
    const base = sIdx * portPool.stride;
    for (let i = 0; i < portPool.stride; i += 1) {
      const e = portPool.portEdges[base + i] ?? -1;
      if (e >= 0) edges.push(e);
    }
    return edges;
  }

  const slotPool = getSlotPoolForKind(store, kindCode);
  if (slotPool) {
    const base = sIdx * 12;
    for (let i = 0; i < 12; i += 1) {
      const e = slotPool.slotEdges[base + i] ?? -1;
      if (e >= 0) edges.push(e);
    }
  }
  return edges;
}

/** Validates stack compatibility and stacks `topSlot` directly onto `bottomSlot`. */
export function stackDirect(store: FactoryStore, topSlot: number, bottomSlot: number): void {
  if (topSlot === bottomSlot) {
    throw new FactoryError(FactoryErrorCode.INVALID_STATE, "A building cannot stack onto itself.");
  }
  if (store.stackBottomSlot[topSlot] === bottomSlot) {
    return;
  }
  if ((store.stackBottomSlot[topSlot] ?? -1) >= 0 || (store.stackTopSlot[bottomSlot] ?? -1) >= 0) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "One of the buildings already has a conflicting stack connection.",
    );
  }

  const topKind = store.kind[topSlot] ?? 0;
  const bottomKind = store.kind[bottomSlot] ?? 0;

  let maxLayers: number;
  if (topKind === KIND_CODE.Lab && bottomKind === KIND_CODE.Lab) {
    maxLayers = 15;
    // Upper Lab layer cannot have connected sorter slots
    const fIdx = store.sparseIndex[topSlot] ?? -1;
    if (fIdx >= 0) {
      const base = fIdx * 12;
      for (let i = 0; i < 12; i += 1) {
        if ((store.labPool.slotDirs[base + i] ?? 0) !== SLOT_DIR.None) {
          throw new FactoryError(
            FactoryErrorCode.INVALID_STATE,
            "Disconnect upper lab slots before stacking it.",
          );
        }
      }
    }
  } else if (topKind === KIND_CODE.Splitter && bottomKind === KIND_CODE.Splitter) {
    maxLayers = 8;
  } else if (
    topKind === KIND_CODE.DepotMkI &&
    (bottomKind === KIND_CODE.DepotMkI || bottomKind === KIND_CODE.Splitter)
  ) {
    maxLayers = 8;
  } else if (
    topKind === KIND_CODE.DepotMkII &&
    (bottomKind === KIND_CODE.DepotMkII || bottomKind === KIND_CODE.BattlefieldAnalysisBase)
  ) {
    maxLayers = 8;
  } else if (topKind === KIND_CODE.StorageTank && bottomKind === KIND_CODE.StorageTank) {
    maxLayers = 8;
  } else if (topKind === KIND_CODE.AutomaticPiler && bottomKind === KIND_CODE.AutomaticPiler) {
    maxLayers = 64;
  } else if (
    topKind === KIND_CODE.LogisticsDistributor &&
    (bottomKind === KIND_CODE.DepotMkI || bottomKind === KIND_CODE.DepotMkII)
  ) {
    maxLayers = 8;
  } else {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Incompatible building kinds for vertical stacking.",
    );
  }

  // Walk bottom chain to detect cycles and count non-distributor layers
  let baseBottom = bottomSlot;
  let bottomCount = 1;
  while ((store.stackBottomSlot[baseBottom] ?? -1) >= 0) {
    baseBottom = store.stackBottomSlot[baseBottom] ?? -1;
    if (baseBottom === topSlot) {
      throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Stacking would create a cycle.");
    }
    bottomCount += 1;
    if (bottomCount > maxLayers) {
      break;
    }
  }

  // LogisticsDistributor mounts atop an 8-layer depot stack as a 9th physical entity without taking a depot layer.
  let upperCount = topKind === KIND_CODE.LogisticsDistributor ? 0 : 1;
  let cursor = store.stackTopSlot[topSlot] ?? -1;
  while (cursor >= 0) {
    if (cursor === bottomSlot) {
      throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Stacking would create a cycle.");
    }
    if ((store.kind[cursor] ?? 0) !== KIND_CODE.LogisticsDistributor) {
      upperCount += 1;
    }
    cursor = store.stackTopSlot[cursor] ?? -1;
    if (bottomCount + upperCount > maxLayers) {
      break;
    }
  }

  if (bottomCount + upperCount > maxLayers) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      `Stack height cannot exceed ${maxLayers} layers.`,
    );
  }

  store.stackBottomSlot[topSlot] = bottomSlot;
  store.stackTopSlot[bottomSlot] = topSlot;

  // Synchronize Lab stack settings down from base layer
  if (topKind === KIND_CODE.Lab) {
    const baseRecipe = store.recipeId[baseBottom] ?? 0;
    const baseSyncFlags =
      (store.flags[baseBottom] ?? 0) &
      (BUILDING_FLAGS.RESEARCH_MODE | BUILDING_FLAGS.FORCE_ACCELERATION);
    let labCursor = topSlot;
    while (labCursor >= 0) {
      store.recipeId[labCursor] = baseRecipe;
      store.flags[labCursor] =
        ((store.flags[labCursor] ?? 0) &
          ~(BUILDING_FLAGS.RESEARCH_MODE | BUILDING_FLAGS.FORCE_ACCELERATION)) |
        baseSyncFlags;
      labCursor = store.stackTopSlot[labCursor] ?? -1;
    }
  }
}

/** Detaches `topSlot` from its underlying stacked building (no-op if unstacked). */
export function unstackDirect(store: FactoryStore, topSlot: number): number {
  const bottomSlot = store.stackBottomSlot[topSlot] ?? -1;
  if (bottomSlot < 0) {
    return -1;
  }
  store.stackBottomSlot[topSlot] = -1;
  store.stackTopSlot[bottomSlot] = -1;
  return bottomSlot;
}

/** Checks whether `recipeId` is a valid catalog recipe for `kindCode`. */
export function isValidRecipeForKind(kindCode: number, recipeId: number): boolean {
  if (recipeId === 0) {
    return true;
  }
  const spec = (RECIPES as Record<number, (typeof RECIPES)[keyof typeof RECIPES]>)[recipeId];
  if (spec === undefined) {
    return false;
  }
  switch (kindCode) {
    case KIND_CODE.AssemblingMachine:
      return spec.type === RecipeType.Assemble;
    case KIND_CODE.Smelter:
      return spec.type === RecipeType.Smelt;
    case KIND_CODE.ChemicalPlant:
      return spec.type === RecipeType.Chemical;
    case KIND_CODE.OilRefinery:
      return spec.type === RecipeType.Refine;
    case KIND_CODE.MiniatureParticleCollider:
      return spec.type === RecipeType.Particle;
    case KIND_CODE.Lab:
      return spec.type === RecipeType.Research;
    default:
      return false;
  }
}

export function isValidItemId(itemId: number): boolean {
  return itemId in ITEMS;
}

export function isValidSignalIconId(iconId: number): boolean {
  return iconId in SIGNAL_ICONS;
}

export function isValidToneId(toneId: number): boolean {
  return toneId in MONITOR_TONES;
}
