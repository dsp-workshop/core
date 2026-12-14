import type {
  AnyBuilding,
  AnyBuildingDraft,
  Building,
  BuildingInitOptions,
  CanStack,
  Port,
  Slot,
} from "./buildings/building.js";
import type {
  BattlefieldAnalysisBase,
  BattlefieldAnalysisBaseDraft,
  BattlefieldAnalysisBaseInitOptions,
} from "./buildings/combat/battlefield-analysis-base.js";
import type { GaussTurretDraft, GaussTurretInitOptions } from "./buildings/combat/gauss-turret.js";
import type {
  ImplosionCannonDraft,
  ImplosionCannonInitOptions,
} from "./buildings/combat/implosion-cannon.js";
import type { JammerTowerDraft, JammerTowerInitOptions } from "./buildings/combat/jammer-tower.js";
import type { LaserTurretDraft, LaserTurretInitOptions } from "./buildings/combat/laser-turret.js";
import type {
  MissileTurretDraft,
  MissileTurretInitOptions,
} from "./buildings/combat/missile-turret.js";
import type {
  PlanetaryShieldGenerator,
  PlanetaryShieldGeneratorInitOptions,
} from "./buildings/combat/planetary-shield-generator.js";
import type {
  PlasmaTurretDraft,
  PlasmaTurretInitOptions,
} from "./buildings/combat/plasma-turret.js";
import type { SignalTower, SignalTowerInitOptions } from "./buildings/combat/signal-tower.js";
import type {
  SRPlasmaTurretDraft,
  SRPlasmaTurretInitOptions,
} from "./buildings/combat/sr-plasma-turret.js";
import type {
  EMRailEjectorDraft,
  EMRailEjectorInitOptions,
} from "./buildings/dyson/em-rail-ejector.js";
import type {
  VerticalLaunchingSiloDraft,
  VerticalLaunchingSiloInitOptions,
} from "./buildings/dyson/vertical-launching-silo.js";
import type {
  AdvancedMiningMachineDraft,
  AdvancedMiningMachineInitOptions,
} from "./buildings/extraction/advanced-mining-machine.js";
import type {
  MiningMachine,
  MiningMachineInitOptions,
} from "./buildings/extraction/mining-machine.js";
import type {
  OilExtractor,
  OilExtractorInitOptions,
} from "./buildings/extraction/oil-extractor.js";
import type { WaterPump, WaterPumpInitOptions } from "./buildings/extraction/water-pump.js";
import type {
  AutomaticPiler,
  AutomaticPilerInitOptions,
} from "./buildings/logistics/automatic-piler.js";
import type {
  ConveyorBelt,
  ConveyorBeltDraft,
  ConveyorBeltInitOptions,
} from "./buildings/logistics/conveyor-belt.js";
import type {
  DepotMkI,
  DepotMkIDraft,
  DepotMkIInitOptions,
} from "./buildings/logistics/depot-mk-i.js";
import type {
  DepotMkII,
  DepotMkIIDraft,
  DepotMkIIInitOptions,
} from "./buildings/logistics/depot-mk-ii.js";
import type {
  InterstellarLogisticsStationDraft,
  InterstellarLogisticsStationInitOptions,
} from "./buildings/logistics/interstellar-logistics-station.js";
import type {
  LogisticsDistributor,
  LogisticsDistributorDraft,
  LogisticsDistributorInitOptions,
} from "./buildings/logistics/logistics-distributor.js";
import type {
  PlanetaryLogisticsStationDraft,
  PlanetaryLogisticsStationInitOptions,
} from "./buildings/logistics/planetary-logistics-station.js";
import type {
  Sorter,
  SorterDraft,
  SorterEndpoint,
  SorterInitOptions,
} from "./buildings/logistics/sorter.js";
import type {
  Splitter,
  SplitterDraft,
  SplitterInitOptions,
} from "./buildings/logistics/splitter.js";
import type { SprayCoater, SprayCoaterInitOptions } from "./buildings/logistics/spray-coater.js";
import type {
  StorageTank,
  StorageTankDraft,
  StorageTankInitOptions,
} from "./buildings/logistics/storage-tank.js";
import type {
  TrafficMonitorDraft,
  TrafficMonitorInitOptions,
} from "./buildings/logistics/traffic-monitor.js";
import type { Accumulator, AccumulatorInitOptions } from "./buildings/power/accumulator.js";
import type {
  ArtificialStarDraft,
  ArtificialStarInitOptions,
} from "./buildings/power/artificial-star.js";
import type {
  EnergyExchangerDraft,
  EnergyExchangerInitOptions,
} from "./buildings/power/energy-exchanger.js";
import type {
  GeothermalPowerStation,
  GeothermalPowerStationInitOptions,
} from "./buildings/power/geothermal-power-station.js";
import type {
  MiniFusionPowerPlant,
  MiniFusionPowerPlantInitOptions,
} from "./buildings/power/mini-fusion-power-plant.js";
import type { RayReceiverDraft, RayReceiverInitOptions } from "./buildings/power/ray-receiver.js";
import type {
  SatelliteSubstation,
  SatelliteSubstationInitOptions,
} from "./buildings/power/satellite-substation.js";
import type { SolarPanel, SolarPanelInitOptions } from "./buildings/power/solar-panel.js";
import type { TeslaTower, TeslaTowerInitOptions } from "./buildings/power/tesla-tower.js";
import type {
  ThermalPowerPlant,
  ThermalPowerPlantInitOptions,
} from "./buildings/power/thermal-power-plant.js";
import type { WindTurbine, WindTurbineInitOptions } from "./buildings/power/wind-turbine.js";
import type {
  WirelessPowerTower,
  WirelessPowerTowerInitOptions,
} from "./buildings/power/wireless-power-tower.js";
import type {
  AssemblingMachineDraft,
  AssemblingMachineInitOptions,
} from "./buildings/production/assembling-machine.js";
import type {
  ChemicalPlantDraft,
  ChemicalPlantInitOptions,
} from "./buildings/production/chemical-plant.js";
import type { Fractionator, FractionatorInitOptions } from "./buildings/production/fractionator.js";
import type { Lab, LabDraft, LabInitOptions } from "./buildings/production/lab.js";
import type {
  MiniatureParticleColliderDraft,
  MiniatureParticleColliderInitOptions,
} from "./buildings/production/miniature-particle-collider.js";
import type {
  OilRefineryDraft,
  OilRefineryInitOptions,
} from "./buildings/production/oil-refinery.js";
import type { SmelterDraft, SmelterInitOptions } from "./buildings/production/smelter.js";
import type { HoloBeaconDraft, HoloBeaconInitOptions } from "./buildings/utility/holo-beacon.js";
import type { FactoryColumns } from "./columns.js";
import type { Vector3 } from "./geometry.js";

/** Rigid-body placement options for merging or diagnosing a `source` factory view onto a `target`. */
export interface MergeOptions {
  /** Pivot origin in `source` coordinates (defaults to `{ x: 0, y: 0, z: 0 }`). */
  readonly origin?: Vector3;
  /** Destination anchor in `target` coordinates (defaults to `{ x: 0, y: 0, z: 0 }`). */
  readonly anchor?: Vector3;
  /** Clockwise horizontal yaw around the vertical axis in degrees (defaults to `0`). */
  readonly yaw?: number;
}

/**
 * Scoped mutable editing session passed to {@link editFactory}.
 *
 * All graph operations (adding/removing buildings, connecting/disconnecting cargo edges, and
 * stacking/unstacking buildings) and per-building property edits through `*Draft` handles apply
 * atomically when the {@link editFactory} callback returns, or roll back completely if it throws.
 * Mutating through a closed draft or draft handle throws {@link FactoryError} with code `"DRAFT_CLOSED"`.
 */
export interface FactoryDraft {
  /** Active buildings currently owned by the factory in dense slot order. */
  readonly buildings: readonly AnyBuildingDraft[];

  /**
   * Finds an active building by its stable {@link Building.id} and returns its draft handle.
   *
   * @param id - Stable building identifier.
   * @returns Draft handle, or `undefined` if absent or removed.
   */
  getBuilding(id: number): AnyBuildingDraft | undefined;

  /** Adds a new conveyor belt segment to the factory. */
  add(options: ConveyorBeltInitOptions): ConveyorBeltDraft;
  /** Adds a new cargo sorter to the factory. */
  add(options: SorterInitOptions): SorterDraft;
  /** Adds a new four-way splitter to the factory. */
  add(options: SplitterInitOptions): SplitterDraft;
  /** Adds a new traffic monitor to the factory. */
  add(options: TrafficMonitorInitOptions): TrafficMonitorDraft;
  /** Adds a new spray coater to the factory. */
  add(options: SprayCoaterInitOptions): SprayCoater;
  /** Adds a new fractionator to the factory. */
  add(options: FractionatorInitOptions): Fractionator;
  /** Adds a new assembling machine to the factory. */
  add(options: AssemblingMachineInitOptions): AssemblingMachineDraft;
  /** Adds a new smelter to the factory. */
  add(options: SmelterInitOptions): SmelterDraft;
  /** Adds a new chemical plant to the factory. */
  add(options: ChemicalPlantInitOptions): ChemicalPlantDraft;
  /** Adds a new oil refinery to the factory. */
  add(options: OilRefineryInitOptions): OilRefineryDraft;
  /** Adds a new miniature particle collider to the factory. */
  add(options: MiniatureParticleColliderInitOptions): MiniatureParticleColliderDraft;
  /** Adds a new matrix lab layer to the factory. */
  add(options: LabInitOptions): LabDraft;
  /** Adds a new Tesla tower to the factory. */
  add(options: TeslaTowerInitOptions): TeslaTower;
  /** Adds a new wireless power tower to the factory. */
  add(options: WirelessPowerTowerInitOptions): WirelessPowerTower;
  /** Adds a new satellite substation to the factory. */
  add(options: SatelliteSubstationInitOptions): SatelliteSubstation;
  /** Adds a new wind turbine to the factory. */
  add(options: WindTurbineInitOptions): WindTurbine;
  /** Adds a new thermal power plant to the factory. */
  add(options: ThermalPowerPlantInitOptions): ThermalPowerPlant;
  /** Adds a new solar panel to the factory. */
  add(options: SolarPanelInitOptions): SolarPanel;
  /** Adds a new ground-placed accumulator to the factory. */
  add(options: AccumulatorInitOptions): Accumulator;
  /** Adds a new ray receiver to the factory. */
  add(options: RayReceiverInitOptions): RayReceiverDraft;
  /** Adds a new energy exchanger to the factory. */
  add(options: EnergyExchangerInitOptions): EnergyExchangerDraft;
  /** Adds a new artificial star to the factory. */
  add(options: ArtificialStarInitOptions): ArtificialStarDraft;
  /** Adds a new mini fusion power plant to the factory. */
  add(options: MiniFusionPowerPlantInitOptions): MiniFusionPowerPlant;
  /** Adds a new geothermal power station to the factory. */
  add(options: GeothermalPowerStationInitOptions): GeothermalPowerStation;
  /** Adds a new Mk.I storage depot to the factory. */
  add(options: DepotMkIInitOptions): DepotMkIDraft;
  /** Adds a new Mk.II storage depot to the factory. */
  add(options: DepotMkIIInitOptions): DepotMkIIDraft;
  /** Adds a new fluid storage tank to the factory. */
  add(options: StorageTankInitOptions): StorageTankDraft;
  /** Adds a new planetary logistics station to the factory. */
  add(options: PlanetaryLogisticsStationInitOptions): PlanetaryLogisticsStationDraft;
  /** Adds a new interstellar logistics station to the factory. */
  add(options: InterstellarLogisticsStationInitOptions): InterstellarLogisticsStationDraft;
  /** Adds a new mining machine to the factory. */
  add(options: MiningMachineInitOptions): MiningMachine;
  /** Adds a new water pump to the factory. */
  add(options: WaterPumpInitOptions): WaterPump;
  /** Adds a new oil extractor to the factory. */
  add(options: OilExtractorInitOptions): OilExtractor;
  /** Adds a new advanced mining machine to the factory. */
  add(options: AdvancedMiningMachineInitOptions): AdvancedMiningMachineDraft;
  /** Adds a new EM-Rail Ejector to the factory. */
  add(options: EMRailEjectorInitOptions): EMRailEjectorDraft;
  /** Adds a new vertical launching silo to the factory. */
  add(options: VerticalLaunchingSiloInitOptions): VerticalLaunchingSiloDraft;
  /** Adds a new automatic piler to the factory. */
  add(options: AutomaticPilerInitOptions): AutomaticPiler;
  /** Adds a new logistics distributor to the factory. */
  add(options: LogisticsDistributorInitOptions): LogisticsDistributorDraft;
  /** Adds a new Gauss turret to the factory. */
  add(options: GaussTurretInitOptions): GaussTurretDraft;
  /** Adds a new laser turret to the factory. */
  add(options: LaserTurretInitOptions): LaserTurretDraft;
  /** Adds a new implosion cannon to the factory. */
  add(options: ImplosionCannonInitOptions): ImplosionCannonDraft;
  /** Adds a new long-range plasma turret to the factory. */
  add(options: PlasmaTurretInitOptions): PlasmaTurretDraft;
  /** Adds a new missile turret to the factory. */
  add(options: MissileTurretInitOptions): MissileTurretDraft;
  /** Adds a new jammer tower to the factory. */
  add(options: JammerTowerInitOptions): JammerTowerDraft;
  /** Adds a new signal tower to the factory. */
  add(options: SignalTowerInitOptions): SignalTower;
  /** Adds a new planetary shield generator to the factory. */
  add(options: PlanetaryShieldGeneratorInitOptions): PlanetaryShieldGenerator;
  /** Adds a new battlefield analysis base to the factory. */
  add(options: BattlefieldAnalysisBaseInitOptions): BattlefieldAnalysisBaseDraft;
  /** Adds a new short-range plasma turret to the factory. */
  add(options: SRPlasmaTurretInitOptions): SRPlasmaTurretDraft;
  /** Adds a new holo beacon to the factory. */
  add(options: HoloBeaconInitOptions): HoloBeaconDraft;
  /** Adds a new building matching the discriminated `itemId` inside `options`. */
  add(options: BuildingInitOptions): AnyBuildingDraft;

  /**
   * Removes an active building from this factory.
   *
   * Throws {@link FactoryError} (`INVALID_STATE`) if the building still has explicit connections or
   * stacking links.
   *
   * @param building - Building handle or stable `buildingId` to remove.
   * @returns `true` if removed, or `false` if the building is already removed or not present.
   */
  remove(building: Building | number): boolean;

  /** Connects `from` belt's tail output into `to` downstream belt. */
  connect(from: ConveyorBelt, to: ConveyorBelt): void;
  /** Connects `from` belt's tail output into `to` building port. */
  connect(from: ConveyorBelt, to: Port): void;
  /** Connects `from` building port as an output feeding cargo into `to` belt. */
  connect(from: Port, to: ConveyorBelt): void;
  /** Connects `from` belt to `to` sorter's input endpoint at `offset` (`-128..127`, defaults to `0`). */
  connect(from: ConveyorBelt, to: Sorter, offset?: number): void;
  /** Connects `from` sorter's output endpoint to `to` belt at `offset` (`-128..127`, defaults to `0`). */
  connect(from: Sorter, to: ConveyorBelt, offset?: number): void;
  /** Connects `from` facility slot to `to` sorter's input endpoint. */
  connect(from: Slot, to: Sorter): void;
  /** Connects `from` sorter's output endpoint to `to` facility slot. */
  connect(from: Sorter, to: Slot): void;

  /** Disconnects a single-connection endpoint (port, slot, or sorter endpoint). No-op if unconnected. */
  disconnect(endpoint: Port | Slot | SorterEndpoint): void;
  /** Disconnects `from` belt's tail output from `to` downstream belt. No-op if not connected. */
  disconnect(from: ConveyorBelt, to: ConveyorBelt): void;
  /** Disconnects `from` belt's tail output from `to` building port. No-op if not connected. */
  disconnect(from: ConveyorBelt, to: Port): void;
  /** Disconnects `from` building port from `to` belt. No-op if not connected. */
  disconnect(from: Port, to: ConveyorBelt): void;
  /** Disconnects `from` belt from `to` sorter's input endpoint. No-op if not connected. */
  disconnect(from: ConveyorBelt, to: Sorter): void;
  /** Disconnects `from` sorter's output endpoint from `to` belt. No-op if not connected. */
  disconnect(from: Sorter, to: ConveyorBelt): void;
  /** Disconnects `from` facility slot from `to` sorter's input endpoint. No-op if not connected. */
  disconnect(from: Slot, to: Sorter): void;
  /** Disconnects `from` sorter's output endpoint from `to` facility slot. No-op if not connected. */
  disconnect(from: Sorter, to: Slot): void;

  /**
   * Disconnects all explicit cargo connections currently attached to `building`.
   * No-op if the building has no explicit connections or is not present.
   */
  disconnectAll(building: Building | number): void;

  /** Stacks `top` splitter directly on top of `bottom` splitter (maximum height `8` layers). */
  stack(top: Splitter, bottom: Splitter): void;
  /** Stacks `top` matrix lab layer directly on top of `bottom` lab layer (maximum height `15` layers). */
  stack(top: Lab, bottom: Lab): void;
  /** Stacks `top` Mk.I storage depot directly on top of a Mk.I depot or splitter (maximum height `8` layers). */
  stack(top: DepotMkI, bottom: DepotMkI | Splitter): void;
  /** Stacks `top` Mk.II storage depot directly on top of another Mk.II depot or a Battlefield Analysis Base (maximum height `8` layers). */
  stack(top: DepotMkII, bottom: DepotMkII | BattlefieldAnalysisBase): void;
  /** Stacks `top` fluid storage tank directly on top of another storage tank (maximum height `8` layers). */
  stack(top: StorageTank, bottom: StorageTank): void;
  /** Stacks `top` automatic piler directly on top of another automatic piler with matching yaw. */
  stack(top: AutomaticPiler, bottom: AutomaticPiler): void;
  /** Stacks `top` logistics distributor directly on top of a Mk.I or Mk.II storage depot with matching yaw. */
  stack(top: LogisticsDistributor, bottom: DepotMkI | DepotMkII): void;

  /**
   * Detaches `building` from its underlying stacked building without affecting `stackTop`.
   * No-op if `building` is not currently stacked on another building.
   */
  unstack(building: CanStack): void;

  /**
   * Merges all buildings, per-building settings, internal connections, and internal stacks from
   * `source` into this draft, applying optional rigid placement.
   *
   * Pass a filtered ROI view from {@link filterFactory} to exclude specific buildings (such as
   * reused seam belts) and their touching links without copying `source` first. Any cross-factory
   * connections or stacking links can be performed freely afterward in the same `editFactory`
   * session using the returned draft handles.
   *
   * @param source - Independent source factory or ROI view to copy from (never mutated).
   * @param options - Optional rigid-body placement into this factory.
   * @returns Ordered map from each included `source` building ID to its newly created {@link AnyBuildingDraft} handle.
   */
  merge(source: FactoryView, options?: MergeOptions): ReadonlyMap<number, AnyBuildingDraft>;
}

/**
 * Read-only logical view over a full {@link Factory} or a zero-copy ROI subset created via
 * {@link filterFactory}.
 *
 * Buildings outside a filtered view (along with any navigation links, connections, or stacks
 * crossing out of the view) are treated as absent across all read, export, analysis, merge, and
 * diagnostic operations.
 */
export interface FactoryView {
  /** Active read-only building handles visible in this view, in dense slot order. */
  readonly buildings: readonly AnyBuilding[];

  /**
   * Finds an active building visible in this view by its stable {@link Building.id}.
   *
   * @param id - Stable building identifier.
   * @returns Lightweight read-only building handle scoped to this view, or `undefined` if absent or filtered out.
   */
  getBuilding(id: number): AnyBuilding | undefined;
}

/**
 * Read-only factory container backed by dense Structure-of-Arrays (SoA) storage.
 *
 * All handles exposed directly on {@link Factory} are strictly read-only. State mutations are
 * performed atomically through {@link editFactory}, which is tree-shakable for read-only consumers.
 */
export interface Factory extends FactoryView {
  /** Dense read-only SoA columnar view synchronized with all committed edits in this factory. */
  readonly columns: FactoryColumns;
}

/** Creates a new empty {@link Factory}. */
export declare function createFactory(): Factory;

/**
 * Returns a zero-copy logical ROI view over `source` retaining only buildings matched by `selector`
 * (composable with further {@link filterFactory} calls).
 *
 * @param source - Source factory or existing ROI view to filter.
 * @param selector - Building handles/IDs, ID set, or predicate over stable building IDs.
 */
export declare function filterFactory(
  source: FactoryView,
  selector:
    | readonly (Building | number)[]
    | ReadonlySet<number>
    | ((buildingId: number) => boolean),
): FactoryView;

/**
 * Executes an atomic editing session on `factory` via a scoped {@link FactoryDraft}.
 *
 * Returning normally commits all edits, updates internal revisions, closes the draft, and returns
 * the callback's return value. Throwing any error rolls back all edits in reverse LIFO order
 * (restoring factory state, handles, and the ID allocator), closes the draft, and rethrows
 * the error.
 *
 * @param factory - Target factory to mutate.
 * @param fn - Synchronous editing callback receiving the mutable {@link FactoryDraft}.
 * @returns Value returned by `fn`.
 * @throws {@link FactoryError} (`EDIT_ACTIVE`) on re-entrant nested calls.
 */
export declare function editFactory<T>(factory: Factory, fn: (draft: FactoryDraft) => T): T;

/**
 * Creates an independent deep copy of `source` (either a full {@link Factory} or a filtered
 * {@link FactoryView}), preserving original stable IDs, allocator high-water mark, placement,
 * settings, and internal links whose endpoints are both visible in `source`.
 *
 * @param source - Source factory or filtered ROI view to clone.
 * @returns New independent {@link Factory} instance.
 */
export declare function cloneFactory(source: FactoryView): Factory;
