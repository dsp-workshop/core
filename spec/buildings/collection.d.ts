import type {
  AnyBuilding,
  AnyBuildingDraft,
  Building,
  BuildingInitOptions,
  CanStack,
  Port,
  Slot,
} from "./building.js";
import type {
  BattlefieldAnalysisBase,
  BattlefieldAnalysisBaseDraft,
  BattlefieldAnalysisBaseInitOptions,
} from "./combat/battlefield-analysis-base.js";
import type { GaussTurretDraft, GaussTurretInitOptions } from "./combat/gauss-turret.js";
import type {
  ImplosionCannonDraft,
  ImplosionCannonInitOptions,
} from "./combat/implosion-cannon.js";
import type { JammerTowerDraft, JammerTowerInitOptions } from "./combat/jammer-tower.js";
import type { LaserTurretDraft, LaserTurretInitOptions } from "./combat/laser-turret.js";
import type { MissileTurretDraft, MissileTurretInitOptions } from "./combat/missile-turret.js";
import type {
  PlanetaryShieldGenerator,
  PlanetaryShieldGeneratorInitOptions,
} from "./combat/planetary-shield-generator.js";
import type { PlasmaTurretDraft, PlasmaTurretInitOptions } from "./combat/plasma-turret.js";
import type { SignalTower, SignalTowerInitOptions } from "./combat/signal-tower.js";
import type { SRPlasmaTurretDraft, SRPlasmaTurretInitOptions } from "./combat/sr-plasma-turret.js";
import type { EMRailEjectorDraft, EMRailEjectorInitOptions } from "./dyson/em-rail-ejector.js";
import type {
  VerticalLaunchingSiloDraft,
  VerticalLaunchingSiloInitOptions,
} from "./dyson/vertical-launching-silo.js";
import type {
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
  InterstellarLogisticsStationDraft,
  InterstellarLogisticsStationInitOptions,
} from "./logistics/interstellar-logistics-station.js";
import type {
  LogisticsDistributor,
  LogisticsDistributorDraft,
  LogisticsDistributorInitOptions,
} from "./logistics/logistics-distributor.js";
import type {
  PlanetaryLogisticsStationDraft,
  PlanetaryLogisticsStationInitOptions,
} from "./logistics/planetary-logistics-station.js";
import type { Sorter, SorterDraft, SorterEndpoint, SorterInitOptions } from "./logistics/sorter.js";
import type { Splitter, SplitterDraft, SplitterInitOptions } from "./logistics/splitter.js";
import type { SprayCoater, SprayCoaterInitOptions } from "./logistics/spray-coater.js";
import type {
  StorageTank,
  StorageTankDraft,
  StorageTankInitOptions,
} from "./logistics/storage-tank.js";
import type {
  TrafficMonitorDraft,
  TrafficMonitorInitOptions,
} from "./logistics/traffic-monitor.js";
import type { Accumulator, AccumulatorInitOptions } from "./power/accumulator.js";
import type { ArtificialStarDraft, ArtificialStarInitOptions } from "./power/artificial-star.js";
import type { EnergyExchangerDraft, EnergyExchangerInitOptions } from "./power/energy-exchanger.js";
import type {
  GeothermalPowerStation,
  GeothermalPowerStationInitOptions,
} from "./power/geothermal-power-station.js";
import type {
  MiniFusionPowerPlant,
  MiniFusionPowerPlantInitOptions,
} from "./power/mini-fusion-power-plant.js";
import type { RayReceiverDraft, RayReceiverInitOptions } from "./power/ray-receiver.js";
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
  AssemblingMachineDraft,
  AssemblingMachineInitOptions,
} from "./production/assembling-machine.js";
import type { ChemicalPlantDraft, ChemicalPlantInitOptions } from "./production/chemical-plant.js";
import type { Fractionator, FractionatorInitOptions } from "./production/fractionator.js";
import type { Lab, LabDraft, LabInitOptions } from "./production/lab.js";
import type {
  MiniatureParticleColliderDraft,
  MiniatureParticleColliderInitOptions,
} from "./production/miniature-particle-collider.js";
import type { OilRefineryDraft, OilRefineryInitOptions } from "./production/oil-refinery.js";
import type { SmelterDraft, SmelterInitOptions } from "./production/smelter.js";
import type { HoloBeaconDraft, HoloBeaconInitOptions } from "./utility/holo-beacon.js";

/**
 * Read-only building domain collection exposed on {@link FactoryView}.
 *
 * Iterates active read-only building handles visible in the view in dense slot order; lookups via
 * {@link get} and {@link has} execute in O(1).
 */
export interface BuildingCollection extends Iterable<AnyBuilding> {
  /** Number of active buildings visible in this view. */
  readonly size: number;

  /**
   * Finds an active building visible in this view by its stable {@link Building.id}.
   *
   * @param id - Stable building identifier.
   * @returns Lightweight read-only building handle scoped to this view, or `undefined` if absent or filtered out.
   */
  get(id: number): AnyBuilding | undefined;

  /**
   * Checks whether an active building with stable {@link Building.id} `id` is visible in this view.
   *
   * @param id - Stable building identifier.
   */
  has(id: number): boolean;

  /** Iterates active read-only building handles visible in this view, in dense slot order. */
  [Symbol.iterator](): IterableIterator<AnyBuilding>;
}

/**
 * Scoped mutable building domain collection exposed on {@link FactoryDraft} inside {@link editFactory}.
 *
 * Extends {@link BuildingCollection} with covariant {@link AnyBuildingDraft} lookups/iteration and
 * all building graph operations (adding/removing buildings, connecting/disconnecting cargo edges,
 * and stacking/unstacking buildings). All edits apply atomically when the {@link editFactory}
 * callback returns, or roll back completely if it throws. Mutating through a closed draft
 * collection or handle throws {@link FactoryError} with code `"DRAFT_CLOSED"`.
 */
export interface BuildingDraftCollection extends BuildingCollection {
  /**
   * Finds an active building by its stable {@link Building.id} and returns its draft handle.
   *
   * @param id - Stable building identifier.
   * @returns Draft handle, or `undefined` if absent or removed.
   */
  get(id: number): AnyBuildingDraft | undefined;

  /** Iterates active draft building handles currently owned by the factory, in dense slot order. */
  [Symbol.iterator](): IterableIterator<AnyBuildingDraft>;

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

  /**
   * Reverses cargo flow direction in place while preserving stable `buildingId`s and world positions:
   * - {@link ConveyorBelt}: reverses the entire main belt chain containing `target` (preserving
   *   positions, tiers, signals, attached sorters with cargo tick offsets, spatial addons, closed
   *   loops, and side-branch T-merges), recomputes horizontal `yaw` & negates non-zero bank `tilt`
   *   (`|tilt| < 179.99°`), flips endpoint facility port directions (aligned with native DSP
   *   bidirectional ports, leaving ports disconnected only on junction conflicts), and detaches
   *   any external downstream merge when reversing a side branch.
   * - {@link Sorter}: swaps `input <-> output` endpoints in place, rotates both endpoint
   *   quaternions 180° around their local up axis (preserving 3D pitch, `±90°` roll tilt, and
   *   `dot(input.rotation, output.rotation)` skew invariants), and swaps connected belt/slot
   *   bindings while preserving tier, item filter, and belt cargo tick offsets.
   *
   * @param target - Active {@link ConveyorBelt} or {@link Sorter} handle in this factory.
   * @throws {@link FactoryError} (`BUILDING_REMOVED` | `INVALID_ARGUMENT` | `DRAFT_CLOSED`) if `target` is invalid or belongs to another factory.
   */
  reverse(target: ConveyorBelt | Sorter): void;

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
  /** Stacks `top` automatic piler directly on top of another automatic piler. */
  stack(top: AutomaticPiler, bottom: AutomaticPiler): void;
  /** Stacks `top` spray coater directly on top of another spray coater (`2.666667 m` step, uncapped except by planetary build height). */
  stack(top: SprayCoater, bottom: SprayCoater): void;
  /** Stacks `top` logistics distributor directly on top of a Mk.I or Mk.II storage depot (matching yaw within `0.01°`). */
  stack(top: LogisticsDistributor, bottom: DepotMkI | DepotMkII): void;

  /**
   * Detaches `building` from its underlying stacked building without affecting `stackTop`.
   * No-op if `building` is not currently stacked on another building.
   */
  unstack(building: CanStack): void;
}
