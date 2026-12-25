import type { BuildingItemId } from "../catalog/items.js";
import type { Vector3 } from "../geometry.js";
import type {
  BattlefieldAnalysisBase,
  BattlefieldAnalysisBaseDraft,
  BattlefieldAnalysisBaseInitOptions,
} from "./combat/battlefield-analysis-base.js";
import type {
  GaussTurret,
  GaussTurretDraft,
  GaussTurretInitOptions,
} from "./combat/gauss-turret.js";
import type {
  ImplosionCannon,
  ImplosionCannonDraft,
  ImplosionCannonInitOptions,
} from "./combat/implosion-cannon.js";
import type {
  JammerTower,
  JammerTowerDraft,
  JammerTowerInitOptions,
} from "./combat/jammer-tower.js";
import type {
  LaserTurret,
  LaserTurretDraft,
  LaserTurretInitOptions,
} from "./combat/laser-turret.js";
import type {
  MissileTurret,
  MissileTurretDraft,
  MissileTurretInitOptions,
} from "./combat/missile-turret.js";
import type {
  PlanetaryShieldGenerator,
  PlanetaryShieldGeneratorInitOptions,
} from "./combat/planetary-shield-generator.js";
import type {
  PlasmaTurret,
  PlasmaTurretDraft,
  PlasmaTurretInitOptions,
} from "./combat/plasma-turret.js";
import type { SignalTower, SignalTowerInitOptions } from "./combat/signal-tower.js";
import type {
  SRPlasmaTurret,
  SRPlasmaTurretDraft,
  SRPlasmaTurretInitOptions,
} from "./combat/sr-plasma-turret.js";
import type {
  EMRailEjector,
  EMRailEjectorDraft,
  EMRailEjectorInitOptions,
} from "./dyson/em-rail-ejector.js";
import type {
  VerticalLaunchingSilo,
  VerticalLaunchingSiloDraft,
  VerticalLaunchingSiloInitOptions,
} from "./dyson/vertical-launching-silo.js";
import type {
  AdvancedMiningMachine,
  AdvancedMiningMachineDraft,
  AdvancedMiningMachineInitOptions,
} from "./extraction/advanced-mining-machine.js";
import type { MiningMachine, MiningMachineInitOptions } from "./extraction/mining-machine.js";
import type { OilExtractor, OilExtractorInitOptions } from "./extraction/oil-extractor.js";
import type { WaterPump, WaterPumpInitOptions } from "./extraction/water-pump.js";
import type { AutomaticPiler, AutomaticPilerInitOptions } from "./logistics/automatic-piler.js";
import type {
  ConveyorBelt,
  ConveyorBeltDraft,
  ConveyorBeltInitOptions,
} from "./logistics/conveyor-belt.js";
import type { DepotMkI, DepotMkIDraft, DepotMkIInitOptions } from "./logistics/depot-mk-i.js";
import type { DepotMkII, DepotMkIIDraft, DepotMkIIInitOptions } from "./logistics/depot-mk-ii.js";
import type {
  InterstellarLogisticsStation,
  InterstellarLogisticsStationDraft,
  InterstellarLogisticsStationInitOptions,
} from "./logistics/interstellar-logistics-station.js";
import type {
  LogisticsDistributor,
  LogisticsDistributorDraft,
  LogisticsDistributorInitOptions,
} from "./logistics/logistics-distributor.js";
import type {
  PlanetaryLogisticsStation,
  PlanetaryLogisticsStationDraft,
  PlanetaryLogisticsStationInitOptions,
} from "./logistics/planetary-logistics-station.js";
import type { Sorter, SorterDraft, SorterInitOptions } from "./logistics/sorter.js";
import type { Splitter, SplitterDraft, SplitterInitOptions } from "./logistics/splitter.js";
import type { SprayCoater, SprayCoaterInitOptions } from "./logistics/spray-coater.js";
import type {
  StorageTank,
  StorageTankDraft,
  StorageTankInitOptions,
} from "./logistics/storage-tank.js";
import type {
  TrafficMonitor,
  TrafficMonitorDraft,
  TrafficMonitorInitOptions,
} from "./logistics/traffic-monitor.js";
import type { Accumulator, AccumulatorInitOptions } from "./power/accumulator.js";
import type {
  ArtificialStar,
  ArtificialStarDraft,
  ArtificialStarInitOptions,
} from "./power/artificial-star.js";
import type {
  EnergyExchanger,
  EnergyExchangerDraft,
  EnergyExchangerInitOptions,
} from "./power/energy-exchanger.js";
import type {
  GeothermalPowerStation,
  GeothermalPowerStationInitOptions,
} from "./power/geothermal-power-station.js";
import type {
  MiniFusionPowerPlant,
  MiniFusionPowerPlantInitOptions,
} from "./power/mini-fusion-power-plant.js";
import type {
  RayReceiver,
  RayReceiverDraft,
  RayReceiverInitOptions,
} from "./power/ray-receiver.js";
import type {
  SatelliteSubstation,
  SatelliteSubstationInitOptions,
} from "./power/satellite-substation.js";
import type { SolarPanel, SolarPanelInitOptions } from "./power/solar-panel.js";
import type { TeslaTower, TeslaTowerInitOptions } from "./power/tesla-tower.js";
import type {
  ThermalPowerPlant,
  ThermalPowerPlantInitOptions,
} from "./power/thermal-power-plant.js";
import type { WindTurbine, WindTurbineInitOptions } from "./power/wind-turbine.js";
import type {
  WirelessPowerTower,
  WirelessPowerTowerInitOptions,
} from "./power/wireless-power-tower.js";
import type {
  AssemblingMachine,
  AssemblingMachineDraft,
  AssemblingMachineInitOptions,
} from "./production/assembling-machine.js";
import type {
  ChemicalPlant,
  ChemicalPlantDraft,
  ChemicalPlantInitOptions,
} from "./production/chemical-plant.js";
import type { Fractionator, FractionatorInitOptions } from "./production/fractionator.js";
import type { Lab, LabDraft, LabInitOptions } from "./production/lab.js";
import type {
  MiniatureParticleCollider,
  MiniatureParticleColliderDraft,
  MiniatureParticleColliderInitOptions,
} from "./production/miniature-particle-collider.js";
import type {
  OilRefinery,
  OilRefineryDraft,
  OilRefineryInitOptions,
} from "./production/oil-refinery.js";
import type { Smelter, SmelterDraft, SmelterInitOptions } from "./production/smelter.js";
import type { HoloBeacon, HoloBeaconDraft, HoloBeaconInitOptions } from "./utility/holo-beacon.js";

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
  readonly GaussTurret: "GaussTurret";
  readonly LaserTurret: "LaserTurret";
  readonly ImplosionCannon: "ImplosionCannon";
  readonly PlasmaTurret: "PlasmaTurret";
  readonly MissileTurret: "MissileTurret";
  readonly JammerTower: "JammerTower";
  readonly SignalTower: "SignalTower";
  readonly PlanetaryShieldGenerator: "PlanetaryShieldGenerator";
  readonly BattlefieldAnalysisBase: "BattlefieldAnalysisBase";
  readonly SRPlasmaTurret: "SRPlasmaTurret";
  readonly HoloBeacon: "HoloBeacon";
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

/** Base read-only handle for single-pose upright buildings placed at a unified planetary grid coordinate with horizontal yaw (`float32`). */
export interface UprightBuilding extends Building {
  /** Building position in unified planetary grid coordinates (`x` mod `1000`, `y ∈ [-250, +250]`, `z` elevation layers). */
  readonly position: Vector3;
  /** Horizontal yaw angle in degrees, clockwise from `+Y` North. */
  readonly yaw: number;
}

/** Shared initialization options for {@link UprightBuilding} (`yaw` defaults to `0`). */
export interface UprightBuildingInitOptions {
  /** Building position in unified planetary grid coordinates (`x` mod `1000`, `y ∈ [-250, +250]`, `z` elevation layers). */
  readonly position: Vector3;
  /** Horizontal yaw angle in degrees, clockwise from `+Y` North (defaults to `0`). */
  readonly yaw?: number;
}

/** Read-only fixed physical bidirectional conveyor belt port defined by a building model. */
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

/** Capability for buildings that support vertical stacking via {@link BuildingDraftCollection.stack}. */
export interface CanStack {
  /** Immediately underlying stacked building, or `undefined` if unstacked. */
  readonly stackBottom: (AnyBuilding & CanStack) | undefined;
  /** Immediately overlying stacked building, or `undefined` if nothing is stacked on top. */
  readonly stackTop: (AnyBuilding & CanStack) | undefined;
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

/** Discriminated union of all 48 concrete read-only building handle interfaces keyed by {@link Building.kind}. */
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
  | LogisticsDistributor
  | GaussTurret
  | LaserTurret
  | ImplosionCannon
  | PlasmaTurret
  | MissileTurret
  | JammerTower
  | SignalTower
  | PlanetaryShieldGenerator
  | BattlefieldAnalysisBase
  | SRPlasmaTurret
  | HoloBeacon;

/**
 * Discriminated union of all 48 concrete building handles returned inside {@link FactoryDraft},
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
  | LogisticsDistributorDraft
  | GaussTurretDraft
  | LaserTurretDraft
  | ImplosionCannonDraft
  | PlasmaTurretDraft
  | MissileTurretDraft
  | JammerTowerDraft
  | SignalTower
  | PlanetaryShieldGenerator
  | BattlefieldAnalysisBaseDraft
  | SRPlasmaTurretDraft
  | HoloBeaconDraft;

/** Discriminated union of all 48 building creation option objects keyed by `itemId`. */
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
  | LogisticsDistributorInitOptions
  | GaussTurretInitOptions
  | LaserTurretInitOptions
  | ImplosionCannonInitOptions
  | PlasmaTurretInitOptions
  | MissileTurretInitOptions
  | JammerTowerInitOptions
  | SignalTowerInitOptions
  | PlanetaryShieldGeneratorInitOptions
  | BattlefieldAnalysisBaseInitOptions
  | SRPlasmaTurretInitOptions
  | HoloBeaconInitOptions;
