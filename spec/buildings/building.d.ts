import type { BuildingItemId, ItemId } from "../catalog/items.js";
import type { RecipeId } from "../catalog/recipes.js";
import type { FactoryError } from "../error.js";
import type { FactoryView } from "../factory.js";
import type { Vector3 } from "../geometry.js";
import type { Accumulator, AccumulatorInitOptions } from "./accumulator.js";
import type {
  AdvancedMiningMachine,
  AdvancedMiningMachineDraft,
  AdvancedMiningMachineInitOptions,
} from "./advanced-mining-machine.js";
import type {
  ArtificialStar,
  ArtificialStarDraft,
  ArtificialStarInitOptions,
} from "./artificial-star.js";
import type {
  AssemblingMachine,
  AssemblingMachineDraft,
  AssemblingMachineInitOptions,
} from "./assembling-machine.js";
import type { AutomaticPiler, AutomaticPilerInitOptions } from "./automatic-piler.js";
import type {
  ChemicalPlant,
  ChemicalPlantDraft,
  ChemicalPlantInitOptions,
} from "./chemical-plant.js";
import type { ConveyorBelt, ConveyorBeltDraft, ConveyorBeltInitOptions } from "./conveyor-belt.js";
import type { DepotMkI, DepotMkIDraft, DepotMkIInitOptions } from "./depot-mk-i.js";
import type { DepotMkII, DepotMkIIDraft, DepotMkIIInitOptions } from "./depot-mk-ii.js";
import type {
  EMRailEjector,
  EMRailEjectorDraft,
  EMRailEjectorInitOptions,
} from "./em-rail-ejector.js";
import type {
  EnergyExchanger,
  EnergyExchangerDraft,
  EnergyExchangerInitOptions,
} from "./energy-exchanger.js";
import type { Fractionator, FractionatorInitOptions } from "./fractionator.js";
import type {
  GeothermalPowerStation,
  GeothermalPowerStationInitOptions,
} from "./geothermal-power-station.js";
import type {
  InterstellarLogisticsStation,
  InterstellarLogisticsStationDraft,
  InterstellarLogisticsStationInitOptions,
} from "./interstellar-logistics-station.js";
import type { Lab, LabDraft, LabInitOptions } from "./lab.js";
import type {
  LogisticsDistributor,
  LogisticsDistributorDraft,
  LogisticsDistributorInitOptions,
} from "./logistics-distributor.js";
import type {
  MiniFusionPowerPlant,
  MiniFusionPowerPlantInitOptions,
} from "./mini-fusion-power-plant.js";
import type {
  MiniatureParticleCollider,
  MiniatureParticleColliderDraft,
  MiniatureParticleColliderInitOptions,
} from "./miniature-particle-collider.js";
import type { MiningMachine, MiningMachineInitOptions } from "./mining-machine.js";
import type { OilExtractor, OilExtractorInitOptions } from "./oil-extractor.js";
import type { OilRefinery, OilRefineryDraft, OilRefineryInitOptions } from "./oil-refinery.js";
import type {
  PlanetaryLogisticsStation,
  PlanetaryLogisticsStationDraft,
  PlanetaryLogisticsStationInitOptions,
} from "./planetary-logistics-station.js";
import type { RayReceiver, RayReceiverDraft, RayReceiverInitOptions } from "./ray-receiver.js";
import type {
  SatelliteSubstation,
  SatelliteSubstationInitOptions,
} from "./satellite-substation.js";
import type { Smelter, SmelterDraft, SmelterInitOptions } from "./smelter.js";
import type { SolarPanel, SolarPanelInitOptions } from "./solar-panel.js";
import type { Sorter, SorterDraft, SorterInitOptions } from "./sorter.js";
import type { Splitter, SplitterDraft, SplitterInitOptions } from "./splitter.js";
import type { SprayCoater, SprayCoaterInitOptions } from "./spray-coater.js";
import type { StorageTank, StorageTankDraft, StorageTankInitOptions } from "./storage-tank.js";
import type { TeslaTower, TeslaTowerInitOptions } from "./tesla-tower.js";
import type { ThermalPowerPlant, ThermalPowerPlantInitOptions } from "./thermal-power-plant.js";
import type {
  TrafficMonitor,
  TrafficMonitorDraft,
  TrafficMonitorInitOptions,
} from "./traffic-monitor.js";
import type {
  VerticalLaunchingSilo,
  VerticalLaunchingSiloDraft,
  VerticalLaunchingSiloInitOptions,
} from "./vertical-launching-silo.js";
import type { WaterPump, WaterPumpInitOptions } from "./water-pump.js";
import type { WindTurbine, WindTurbineInitOptions } from "./wind-turbine.js";
import type { WirelessPowerTower, WirelessPowerTowerInitOptions } from "./wireless-power-tower.js";

/** Supported building kind identifiers (single source of truth for {@link Building.kind}). */
export declare const BuildingKind: {
  readonly ConveyorBelt: "ConveyorBelt";
  readonly Sorter: "Sorter";
  readonly Splitter: "Splitter";
  readonly TrafficMonitor: "TrafficMonitor";
  readonly SprayCoater: "SprayCoater";
  readonly Fractionator: "Fractionator";
  readonly AssemblingMachine: "AssemblingMachine";
  readonly Smelter: "Smelter";
  readonly ChemicalPlant: "ChemicalPlant";
  readonly OilRefinery: "OilRefinery";
  readonly MiniatureParticleCollider: "MiniatureParticleCollider";
  readonly Lab: "Lab";
  readonly TeslaTower: "TeslaTower";
  readonly WirelessPowerTower: "WirelessPowerTower";
  readonly SatelliteSubstation: "SatelliteSubstation";
  readonly WindTurbine: "WindTurbine";
  readonly ThermalPowerPlant: "ThermalPowerPlant";
  readonly SolarPanel: "SolarPanel";
  readonly Accumulator: "Accumulator";
  readonly RayReceiver: "RayReceiver";
  readonly EnergyExchanger: "EnergyExchanger";
  readonly ArtificialStar: "ArtificialStar";
  readonly MiniFusionPowerPlant: "MiniFusionPowerPlant";
  readonly GeothermalPowerStation: "GeothermalPowerStation";
  readonly DepotMkI: "DepotMkI";
  readonly DepotMkII: "DepotMkII";
  readonly StorageTank: "StorageTank";
  readonly PlanetaryLogisticsStation: "PlanetaryLogisticsStation";
  readonly InterstellarLogisticsStation: "InterstellarLogisticsStation";
  readonly MiningMachine: "MiningMachine";
  readonly WaterPump: "WaterPump";
  readonly OilExtractor: "OilExtractor";
  readonly AdvancedMiningMachine: "AdvancedMiningMachine";
  readonly EMRailEjector: "EMRailEjector";
  readonly VerticalLaunchingSilo: "VerticalLaunchingSilo";
  readonly AutomaticPiler: "AutomaticPiler";
  readonly LogisticsDistributor: "LogisticsDistributor";
};

/** Discriminated string literal union of supported {@link BuildingKind} values. */
export type BuildingKind = (typeof BuildingKind)[keyof typeof BuildingKind];

/**
 * Base lightweight read-only handle for a building entity stored inside a {@link Factory}.
 *
 * Handles are bound to a stable integer `id`. Immutable identity fields (`isRemoved`, `id`, and
 * `kind`) remain safely readable after the building is removed or rolled back; accessing any other
 * property throws {@link FactoryError} with code `"BUILDING_REMOVED"`.
 */
export interface Building {
  /** Whether this building handle has been removed from its factory or rolled back by an edit. */
  readonly isRemoved: boolean;
  /** Stable positive identifier assigned when created in a {@link Factory}. */
  readonly id: number;
  /** Discriminated kind tag matching the concrete building interface name. */
  readonly kind: BuildingKind;
  /** Active building item identifier, reflecting any in-place upgrades or downgrades. */
  readonly itemId: BuildingItemId;
}

/** Base read-only handle for single-pose upright buildings placed at a grid coordinate with horizontal yaw (`float32`). */
export interface UprightBuilding extends Building {
  /** Building position in factory grid coordinates. */
  readonly position: Vector3;
  /** Horizontal yaw angle around the vertical axis in degrees. */
  readonly yaw: number;
}

/** Shared initialization options for {@link UprightBuilding} (`yaw` defaults to `0`). */
export interface UprightBuildingInitOptions {
  /** Building position in factory grid coordinates. */
  readonly position: Vector3;
  /** Horizontal yaw angle around the vertical axis in degrees (defaults to `0`). */
  readonly yaw?: number;
}

/** Read-only fixed physical conveyor belt port defined by a building model. */
export interface Port {
  /** Building owning this port. */
  readonly building: AnyBuilding & HasPorts;
  /** Zero-based native port index. */
  readonly index: number;
  /** Conveyor belt feeding cargo into this port, or `undefined` if idle or outputting. */
  readonly inputBelt: ConveyorBelt | undefined;
  /** Conveyor belt receiving cargo from this port, or `undefined` if idle or inputting. */
  readonly outputBelt: ConveyorBelt | undefined;
}

/** Capability for buildings exposing fixed physical conveyor belt ports. */
export interface HasPorts {
  /** Physical conveyor belt ports ordered by native port index. */
  readonly ports: readonly Port[];
}

/** Read-only fixed physical sorter slot defined by a building model. */
export interface Slot {
  /** Building owning this slot. */
  readonly building: AnyBuilding & HasSlots;
  /** Zero-based native slot index. */
  readonly index: number;
  /** Sorter whose output endpoint places cargo into this slot, or `undefined` if idle or outputting. */
  readonly inputSorter: Sorter | undefined;
  /** Sorter whose input endpoint takes cargo from this slot, or `undefined` if idle or inputting. */
  readonly outputSorter: Sorter | undefined;
}

/** Capability for buildings exposing fixed physical sorter slots. */
export interface HasSlots {
  /** Physical sorter slots ordered by native slot index. */
  readonly slots: readonly Slot[];
}

/** Capability for buildings that support vertical stacking via {@link FactoryDraft.stack}. */
export interface CanStack {
  /** Immediately underlying stacked building, or `undefined` if unstacked. */
  readonly stackBottom: (AnyBuilding & CanStack) | undefined;
  /** Immediately overlying stacked building, or `undefined` if nothing is stacked on top. */
  readonly stackTop: (AnyBuilding & CanStack) | undefined;
}

/** Read-only capability for recipe-driven production facilities. */
export interface CanProduce {
  /** Active catalog recipe identifier, or `undefined` if unconfigured. */
  readonly recipeId: RecipeId | undefined;
  /** Whether proliferator is forced into acceleration mode instead of extra products (defaults to `false`). */
  readonly forceAcceleration: boolean;
}

/** Mutable capability for recipe-driven production facilities inside an active `editFactory` session. */
export interface CanProduceDraft extends CanProduce {
  /**
   * Active catalog recipe identifier, or `undefined` if unconfigured.
   * Clearing the recipe resets `forceAcceleration` to `false`.
   */
  recipeId: RecipeId | undefined;
  /**
   * Whether proliferator is forced into acceleration mode instead of extra products (defaults to `false`).
   * Cleared to `false` when `recipeId` is unset or does not support extra products.
   */
  forceAcceleration: boolean;
}

/**
 * Fixed-length mutable indexed array view valid only inside an active `editFactory` session.
 *
 * Supports reading, iteration, non-mutating array helpers, and validated element assignment
 * (`arr[index] = value`); structural resizing operations (`push`, `pop`, `splice`, `length = ...`)
 * are disallowed.
 */
export interface FixedArrayDraft<T> extends ReadonlyArray<T> {
  [index: number]: T;
}

/** Read-only capability for buildings with cell-based grid cargo storage. */
export interface CanGridStore {
  /** Number of trailing inventory cells blocked from automation (`0..filterIds.length`). */
  readonly bannedCount: number;
  /** Per-cell item filter ID array (`30` cells for Mk.I, `60` cells for Mk.II), with `undefined` for unfiltered cells. */
  readonly filterIds: readonly (ItemId | undefined)[];
}

/** Mutable capability for buildings with cell-based grid cargo storage inside an active `editFactory` session. */
export interface CanGridStoreDraft extends CanGridStore {
  /** Number of trailing inventory cells blocked from automation (`0..filterIds.length`). */
  bannedCount: number;
  /** Mutable fixed-length per-cell item filter ID array (`0..filterIds.length - 1`; assign `undefined` to clear). */
  readonly filterIds: FixedArrayDraft<ItemId | undefined>;
}

/** Read-only capability for logistics buildings with configurable maximum charging power. */
export interface CanCharge {
  /** Maximum charging power in MW (`0.9..9` default `1.8` for logistics distributors; `6..60` default `12` for planetary stations; `30..300` default `60` for interstellar stations). */
  readonly maxChargePower: number;
}

/** Mutable capability for logistics buildings with configurable maximum charging power inside an active `editFactory` session. */
export interface CanChargeDraft extends CanCharge {
  /** Maximum charging power in MW (`0.9..9` default `1.8` for logistics distributors; `6..60` default `12` for planetary stations; `30..300` default `60` for interstellar stations). */
  maxChargePower: number;
}

/** Logistics transport mode for a station storage entry. */
export declare const TransportMode: {
  /** Hold items in storage without dispatching or requesting transports (`0`). */
  readonly Storage: 0;
  /** Supply stored items to matching demanding stations (`1`). */
  readonly Supply: 1;
  /** Request items from matching supplying stations (`2`). */
  readonly Demand: 2;
};

/** Union of valid {@link TransportMode} values. */
export type TransportMode = (typeof TransportMode)[keyof typeof TransportMode];

/** Sandbox inventory lock mode for a station storage entry. */
export declare const StationStoreSandboxMode: {
  /** Normal operation without sandbox locking (`0`). */
  readonly Disabled: 0;
  /** Keep storage full at its configured capacity (`1`). */
  readonly KeepFull: 1;
  /** Keep storage half full at half its configured capacity (`2`). */
  readonly KeepHalf: 2;
  /** Keep storage empty by continuously clearing incoming items (`3`). */
  readonly KeepEmpty: 3;
};

/** Union of valid {@link StationStoreSandboxMode} values. */
export type StationStoreSandboxMode =
  (typeof StationStoreSandboxMode)[keyof typeof StationStoreSandboxMode];

/** Direction-agnostic read-only handle for a single station storage entry. */
export interface StationStore {
  /** Stored item identifier, or `undefined` if this storage entry is unconfigured. */
  readonly itemId: ItemId | undefined;
  /** Maximum storage capacity (`0..10000` for planetary, `0..20000` for interstellar; `0` when unconfigured). */
  readonly maxCount: number;
  /** Sandbox inventory lock mode (defaults to {@link StationStoreSandboxMode.Disabled}). */
  readonly sandboxMode: StationStoreSandboxMode;
  /** Average sandbox proliferator points per item in `0..4` (defaults to `0`). */
  readonly sandboxProliferator: number;
}

/** Mutable {@link StationStore} handle valid only inside an active `editFactory` session. */
export interface StationStoreDraft extends StationStore {
  /**
   * Stored item identifier, or `undefined` to clear this storage entry (must be unique across all
   * storage entries of the owning station).
   *
   * Assigning an item to an empty entry initializes `maxCount` to the station's base capacity
   * (`5000` for planetary, `10000` for interstellar) and sets its transport modes to
   * {@link TransportMode.Supply}. Assigning `undefined` clears `maxCount`, resets `sandboxMode`
   * and `sandboxProliferator`, resets transport modes to {@link TransportMode.Storage}, and clears
   * any output port bindings referencing this entry.
   */
  itemId: ItemId | undefined;
  /** Maximum storage capacity (`0..10000` for planetary, `0..20000` for interstellar; requires non-undefined `itemId`). */
  maxCount: number;
  /**
   * Sandbox inventory lock mode (requires non-undefined `itemId`).
   * Setting `Disabled` or `KeepEmpty` resets `sandboxProliferator` to `0`.
   */
  sandboxMode: StationStoreSandboxMode;
  /** Average sandbox proliferator points per item in `0..4` (requires `KeepFull` or `KeepHalf`). */
  sandboxProliferator: number;
}

/** Read-only capability for buildings with station-style bulk item storage, output port bindings, and stacked belt output. */
export interface CanStationStore {
  /** Fixed-length array of station storage entries (`4` for planetary, `5` for interstellar). */
  readonly storage: readonly StationStore[];
  /**
   * Fixed 12-element output port binding array mapping each belt port (`0..11`) to a zero-based
   * storage index (`0..3` for planetary; `0..5` for interstellar where `5` binds the dedicated
   * Space Warper buffer), or `undefined` if unbound.
   */
  readonly portBindings: readonly (number | undefined)[];
  /** Fixed cargo stack count for belt outputs (`1..4`), or `undefined` to follow researched technology cap (defaults to `undefined`). */
  readonly outputStackSize: number | undefined;
}

/** Mutable capability for buildings with station-style bulk item storage inside an active `editFactory` session. */
export interface CanStationStoreDraft extends CanStationStore {
  /** Fixed-length array of mutable station storage handles (`4` for planetary, `5` for interstellar). */
  readonly storage: readonly StationStoreDraft[];
  /**
   * Mutable fixed 12-element output port binding array (`0..11`).
   *
   * Assigning a non-undefined index (`0..3` for planetary; `0..5` for interstellar where `5`
   * binds the dedicated Space Warper buffer) requires a connected output belt on `ports[index]`.
   * Assigning `undefined` clears the binding; disconnecting the port's output belt automatically
   * clears its binding.
   */
  readonly portBindings: FixedArrayDraft<number | undefined>;
  /** Fixed cargo stack count for belt outputs (`1..4`), or `undefined` to follow researched technology cap (defaults to `undefined`). */
  outputStackSize: number | undefined;
}

/** Read-only capability for planetary drone logistics transport. */
export interface CanPlanetaryTransport {
  /** Local planetary transport mode per storage entry (same length as `storage`). */
  readonly localModes: readonly TransportMode[];
  /** Maximum transport range of logistics drones in degrees (`1..180`, defaults to `180`). */
  readonly droneRange: number;
  /** Minimum load percentage required to dispatch logistics drones (`1..100`, integer, defaults to `10`). */
  readonly minDroneLoad: number;
  /** Whether idle logistics drones automatically replenish up to station capacity (defaults to `false`). */
  readonly droneAutoReplenish: boolean;
}

/** Mutable capability for planetary drone logistics transport inside an active `editFactory` session. */
export interface CanPlanetaryTransportDraft extends CanPlanetaryTransport {
  /**
   * Mutable local planetary transport mode array per storage entry (same length as `storage`).
   *
   * Assigning `localModes[index]` throws {@link FactoryError} (`INVALID_STATE`) if
   * `storage[index].itemId` is `undefined`.
   */
  readonly localModes: FixedArrayDraft<TransportMode>;
  /** Maximum transport range of logistics drones in degrees (`1..180`, defaults to `180`). */
  droneRange: number;
  /** Minimum load percentage required to dispatch logistics drones (`1..100`, integer, defaults to `10`). */
  minDroneLoad: number;
  /** Whether idle logistics drones automatically replenish up to station capacity (defaults to `false`). */
  droneAutoReplenish: boolean;
}

/** Read-only capability for interstellar vessel logistics transport. */
export interface CanInterstellarTransport {
  /** Remote interstellar transport mode per storage entry (same length as `storage`). */
  readonly remoteModes: readonly TransportMode[];
  /** Maximum transport range of logistics vessels in light-years (`1..60`), or `undefined` for unlimited (defaults to `undefined`). */
  readonly vesselRange: number | undefined;
  /** Whether logistics vessels may collect cargo from orbital collectors (defaults to `true`). */
  readonly includeOrbitalCollector: boolean;
  /** Minimum distance in AU at which logistics vessels engage space warpers (`0.2..60`, defaults to `12`). */
  readonly warpDistance: number;
  /** Whether space warpers are strictly required for interstellar trips beyond `warpDistance` (defaults to `true`). */
  readonly warperRequired: boolean;
  /** Minimum load percentage required to dispatch logistics vessels (`1..100`, integer, defaults to `100`). */
  readonly minVesselLoad: number;
  /** Whether idle logistics vessels automatically replenish up to station capacity (defaults to `false`). */
  readonly vesselAutoReplenish: boolean;
}

/** Mutable capability for interstellar vessel logistics transport inside an active `editFactory` session. */
export interface CanInterstellarTransportDraft extends CanInterstellarTransport {
  /**
   * Mutable remote interstellar transport mode array per storage entry (same length as `storage`).
   *
   * Assigning `remoteModes[index]` throws {@link FactoryError} (`INVALID_STATE`) if
   * `storage[index].itemId` is `undefined`.
   */
  readonly remoteModes: FixedArrayDraft<TransportMode>;
  /** Maximum transport range of logistics vessels in light-years (`1..60`), or `undefined` for unlimited (defaults to `undefined`). */
  vesselRange: number | undefined;
  /** Whether logistics vessels may collect cargo from orbital collectors (defaults to `true`). */
  includeOrbitalCollector: boolean;
  /** Minimum distance in AU at which logistics vessels engage space warpers (`0.2..60`, defaults to `12`). */
  warpDistance: number;
  /** Whether space warpers are strictly required for interstellar trips beyond `warpDistance` (defaults to `true`). */
  warperRequired: boolean;
  /** Minimum load percentage required to dispatch logistics vessels (`1..100`, integer, defaults to `100`). */
  minVesselLoad: number;
  /** Whether idle logistics vessels automatically replenish up to station capacity (defaults to `false`). */
  vesselAutoReplenish: boolean;
}

/** Capability for power-grid node buildings participating in automatic transmission links. */
export interface CanConnectPower {
  /**
   * Resolves all power nodes directly linked to this node by transmission lines using native DSP
   * power connection radii within its owning factory or {@link FactoryView}.
   *
   * @returns Directly connected {@link PowerNode} handles in dense slot order.
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this building has been removed.
   */
  resolveConnectedPowerNodes(): readonly PowerNode[];
  /**
   * Resolves this node's 3D transmission-line terminal point in factory grid coordinates
   * (native `powerPoint` transformed by building pose).
   *
   * @returns Transmission-line terminal coordinate in factory grid units.
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this building has been removed.
   */
  resolvePowerTerminal(): Vector3;
}

/**
 * Capability for power-grid nodes with a non-zero power supply coverage area
 * (local area supply to nearby consumers, independent of whether the building generates power).
 */
export interface CanSupplyPower extends CanConnectPower {
  /**
   * Resolves all power-consuming buildings covered by this node's supply radius within its owning
   * factory or {@link FactoryView}.
   *
   * @returns Covered {@link PowerConsumer} handles in dense slot order.
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this building has been removed.
   */
  resolvePoweredBuildings(): readonly PowerConsumer[];
}

/** Capability for power-consuming buildings receiving automatic supply from covering power nodes. */
export interface CanConsumePower {
  /**
   * Resolves all power-supplying nodes whose local supply coverage area includes this building
   * within its owning factory or {@link FactoryView} (not upstream grid-wide generators).
   *
   * @returns Covering {@link PowerSupplier} handles in dense slot order (empty when unpowered).
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this building has been removed.
   */
  resolvePowerSuppliers(): readonly PowerSupplier[];
  /**
   * Resolves this consumer's effective power reception plug point in factory grid coordinates
   * (base layer position for stacked labs, input endpoint for sorters, or building placement).
   *
   * @returns Power plug coordinate in factory grid units.
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this building has been removed.
   */
  resolvePowerPlug(): Vector3;
}

/** Discriminated union of all power-grid node buildings participating in transmission links. */
export type PowerNode = Extract<AnyBuilding, CanConnectPower>;

/** Discriminated union of all power-grid nodes with a non-zero power supply coverage radius. */
export type PowerSupplier = Extract<AnyBuilding, CanSupplyPower>;

/** Discriminated union of all power-consuming buildings covered by power supply radii. */
export type PowerConsumer = Extract<AnyBuilding, CanConsumePower>;

/** Discriminated union of all 37 concrete read-only building handle interfaces keyed by {@link Building.kind}. */
export type AnyBuilding =
  | ConveyorBelt
  | Sorter
  | Splitter
  | TrafficMonitor
  | SprayCoater
  | Fractionator
  | AssemblingMachine
  | Smelter
  | ChemicalPlant
  | OilRefinery
  | MiniatureParticleCollider
  | Lab
  | TeslaTower
  | WirelessPowerTower
  | SatelliteSubstation
  | WindTurbine
  | ThermalPowerPlant
  | SolarPanel
  | Accumulator
  | RayReceiver
  | EnergyExchanger
  | ArtificialStar
  | MiniFusionPowerPlant
  | GeothermalPowerStation
  | DepotMkI
  | DepotMkII
  | StorageTank
  | PlanetaryLogisticsStation
  | InterstellarLogisticsStation
  | MiningMachine
  | WaterPump
  | OilExtractor
  | AdvancedMiningMachine
  | EMRailEjector
  | VerticalLaunchingSilo
  | AutomaticPiler
  | LogisticsDistributor;

/**
 * Discriminated union of all 37 concrete building handles returned inside {@link FactoryDraft},
 * exposing mutable `*Draft` interfaces for buildings with configurable properties and read-only
 * interfaces for buildings without mutable per-building configuration.
 */
export type AnyBuildingDraft =
  | ConveyorBeltDraft
  | SorterDraft
  | SplitterDraft
  | TrafficMonitorDraft
  | SprayCoater
  | Fractionator
  | AssemblingMachineDraft
  | SmelterDraft
  | ChemicalPlantDraft
  | OilRefineryDraft
  | MiniatureParticleColliderDraft
  | LabDraft
  | TeslaTower
  | WirelessPowerTower
  | SatelliteSubstation
  | WindTurbine
  | ThermalPowerPlant
  | SolarPanel
  | Accumulator
  | RayReceiverDraft
  | EnergyExchangerDraft
  | ArtificialStarDraft
  | MiniFusionPowerPlant
  | GeothermalPowerStation
  | DepotMkIDraft
  | DepotMkIIDraft
  | StorageTankDraft
  | PlanetaryLogisticsStationDraft
  | InterstellarLogisticsStationDraft
  | MiningMachine
  | WaterPump
  | OilExtractor
  | AdvancedMiningMachineDraft
  | EMRailEjectorDraft
  | VerticalLaunchingSiloDraft
  | AutomaticPiler
  | LogisticsDistributorDraft;

/** Discriminated union of all 37 building creation option objects keyed by `itemId`. */
export type BuildingInitOptions =
  | ConveyorBeltInitOptions
  | SorterInitOptions
  | SplitterInitOptions
  | TrafficMonitorInitOptions
  | SprayCoaterInitOptions
  | FractionatorInitOptions
  | AssemblingMachineInitOptions
  | SmelterInitOptions
  | ChemicalPlantInitOptions
  | OilRefineryInitOptions
  | MiniatureParticleColliderInitOptions
  | LabInitOptions
  | TeslaTowerInitOptions
  | WirelessPowerTowerInitOptions
  | SatelliteSubstationInitOptions
  | WindTurbineInitOptions
  | ThermalPowerPlantInitOptions
  | SolarPanelInitOptions
  | AccumulatorInitOptions
  | RayReceiverInitOptions
  | EnergyExchangerInitOptions
  | ArtificialStarInitOptions
  | MiniFusionPowerPlantInitOptions
  | GeothermalPowerStationInitOptions
  | DepotMkIInitOptions
  | DepotMkIIInitOptions
  | StorageTankInitOptions
  | PlanetaryLogisticsStationInitOptions
  | InterstellarLogisticsStationInitOptions
  | MiningMachineInitOptions
  | WaterPumpInitOptions
  | OilExtractorInitOptions
  | AdvancedMiningMachineInitOptions
  | EMRailEjectorInitOptions
  | VerticalLaunchingSiloInitOptions
  | AutomaticPilerInitOptions
  | LogisticsDistributorInitOptions;
