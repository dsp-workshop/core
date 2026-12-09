import type { ConveyorBeltPath } from "./buildings/belt-path.js";
import type { FactoryColumns } from "./engine/columns-view.js";
import type { FactoryPatch } from "./engine/edit-patch.js";
import type { BuildingKind } from "./engine/factory-store.js";
import {
  type AssemblingMachineItemId,
  type AssemblingMachineRecipeId,
  type BuildingItemId,
  type ChemicalPlantItemId,
  type ChemicalPlantRecipeId,
  type ConveyorBeltItemId,
  type ItemId,
  type LabItemId,
  type LabRecipeId,
  type MiniatureParticleColliderRecipeId,
  MONITOR_COMPARISON,
  MONITOR_SANDBOX_MODE,
  MONITOR_TRIGGER,
  type OilRefineryRecipeId,
  type RecipeId,
  type SignalIconId,
  type SmelterItemId,
  type SmelterRecipeId,
  type SorterItemId,
  type ToneId,
} from "./generated/catalog.js";
import type { Pose, Vector3 } from "./math/vec3.js";

/** Physical port arrangement variant of a splitter. */
export const SplitterLayout = Object.freeze({
  /** Single-level four-way cross layout (`variant = 0`). */
  A: 0,
  /** Two-level parallel layout (`variant = 1`). */
  B: 1,
  /** Two-level crossing layout (`variant = 2`). */
  C: 2,
} as const);

/** Union of valid {@link SplitterLayout} values. */
export type SplitterLayout = (typeof SplitterLayout)[keyof typeof SplitterLayout];

/** Cargo flow comparison operators for traffic monitors. */
export const TrafficMonitorComparison: {
  readonly Equal: 0;
  readonly NotEqual: 1;
  readonly GreaterThanOrEqual: 2;
  readonly GreaterThan: 3;
  readonly LessThanOrEqual: 4;
  readonly LessThan: 5;
} = MONITOR_COMPARISON;

/** Union of traffic monitor comparison operators. */
export type TrafficMonitorComparison =
  (typeof TrafficMonitorComparison)[keyof typeof TrafficMonitorComparison];

/** Warning and speaker trigger conditions for traffic monitors. */
export const TrafficMonitorTrigger: {
  readonly Disabled: 0;
  readonly Fail: 1;
  readonly Pass: 2;
  readonly Occupied: 3;
  readonly NotOccupied: 4;
  readonly OccupiedAndFail: 5;
  readonly NearbyGapAndFail: 6;
} = MONITOR_TRIGGER;

/** Union of traffic monitor trigger conditions. */
export type TrafficMonitorTrigger =
  (typeof TrafficMonitorTrigger)[keyof typeof TrafficMonitorTrigger];

/** Sandbox item generation or consumption modes for traffic monitors. */
export const TrafficMonitorSandboxMode: {
  readonly Disabled: 0;
  readonly Supply: 1;
  readonly Recycle: 2;
} = MONITOR_SANDBOX_MODE;

/** Union of traffic monitor sandbox modes. */
export type TrafficMonitorSandboxMode =
  (typeof TrafficMonitorSandboxMode)[keyof typeof TrafficMonitorSandboxMode];

/** Base lightweight read-only handle for a building entity stored inside a {@link Factory}. */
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

/** Mutable capability for recipe-driven production facilities inside an active {@link Factory.edit} session. */
export interface CanProduceDraft extends CanProduce {
  /** Active catalog recipe identifier, or `undefined` if unconfigured. */
  recipeId: RecipeId | undefined;
  /** Whether proliferator is forced into acceleration mode instead of extra products (defaults to `false`). */
  forceAcceleration: boolean;
}

/** Read-only capability for buildings with cell-based cargo storage. */
export interface CanStore {
  /** Number of trailing inventory cells blocked from automation (`0..filterIds.length`). */
  readonly bannedCount: number;
  /** Per-cell item filter ID array (`30` cells for Mk.I, `60` cells for Mk.II), with `undefined` for unfiltered cells. */
  readonly filterIds: readonly (ItemId | undefined)[];
}

/** Mutable capability for buildings with cell-based cargo storage inside an active {@link Factory.edit} session. */
export interface CanStoreDraft extends CanStore {
  /** Number of trailing inventory cells blocked from automation (`0..filterIds.length`). */
  bannedCount: number;
  /** Sets or clears the item filter for an individual inventory cell. */
  setFilter(index: number, filterId: ItemId | undefined): void;
}

/** Read-only capability for power distribution nodes forming the factory power grid. */
export interface CanPower {
  /** Power nodes directly linked to this building based on connection distance. */
  readonly connectedNodes: readonly (AnyBuilding & CanPower)[];
  /** Power-consuming buildings whose power reception point lies within this building's coverage radius. */
  readonly coveredBuildings: readonly AnyBuilding[];
}

/** Signal icon and numeric value displayed on a {@link ConveyorBelt} segment. */
export interface ConveyorBeltSignal {
  /** Displayed signal icon identifier. */
  readonly iconId: SignalIconId;
  /** Numeric value displayed alongside the icon. */
  readonly number: number;
}

/** Creation options for adding a {@link ConveyorBelt} via {@link FactoryDraft.add}. */
export interface ConveyorBeltInitOptions extends UprightBuildingInitOptions {
  /** Conveyor belt tier item identifier. */
  readonly itemId: ConveyorBeltItemId;
  /** Bank tilt angle around the travel direction in degrees (defaults to `0`). */
  readonly tilt?: number;
}

/** Read-only conveyor belt segment supporting up to three merging inputs, one output, and up to eight sorter ends. */
export interface ConveyorBelt extends UprightBuilding {
  readonly kind: typeof BuildingKind.ConveyorBelt;
  readonly itemId: ConveyorBeltItemId;
  readonly signal: ConveyorBeltSignal | undefined;
  readonly path: ConveyorBeltPath;
  readonly tilt: number;
  readonly inputBelts: readonly ConveyorBelt[];
  readonly mainInputBelt: ConveyorBelt | undefined;
  readonly outputBelt: ConveyorBelt | undefined;
  readonly inputPort: Port | undefined;
  readonly outputPort: Port | undefined;
  readonly inputSorters: readonly Sorter[];
  readonly outputSorters: readonly Sorter[];
  readonly trafficMonitors: readonly TrafficMonitor[];
  readonly cargoSprayCoaters: readonly SprayCoater[];
  readonly proliferatorSprayCoaters: readonly SprayCoater[];
}

/** Mutable {@link ConveyorBelt} handle valid only inside an active {@link Factory.edit} session. */
export interface ConveyorBeltDraft extends ConveyorBelt {
  itemId: ConveyorBeltItemId;
  signal: ConveyorBeltSignal | undefined;
}

/** Read-only input or output endpoint of a {@link Sorter}, describing physical placement and cargo connection. */
export interface SorterEndpoint extends Pose {
  readonly building: Sorter;
  readonly offset: number | undefined;
  readonly belt: ConveyorBelt | undefined;
  readonly slot: Slot | undefined;
}

/** Creation options for adding a {@link Sorter} via {@link FactoryDraft.add}. */
export interface SorterInitOptions {
  readonly itemId: SorterItemId;
  readonly input: Pose;
  readonly output: Pose;
}

/** Read-only cargo sorter with fixed input and output endpoints. */
export interface Sorter extends Building {
  readonly kind: typeof BuildingKind.Sorter;
  readonly itemId: SorterItemId;
  readonly input: SorterEndpoint;
  readonly output: SorterEndpoint;
  readonly filterId: ItemId | undefined;
}

/** Mutable {@link Sorter} handle valid only inside an active {@link Factory.edit} session. */
export interface SorterDraft extends Sorter {
  itemId: SorterItemId;
  filterId: ItemId | undefined;
}

/** Creation options for adding a {@link Splitter} via {@link FactoryDraft.add}. */
export interface SplitterInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.Splitter;
  readonly layout: SplitterLayout;
}

/** Read-only four-way conveyor belt splitter supporting priority routing, filtering, and vertical stacking up to 8 layers. */
export interface Splitter extends UprightBuilding, HasPorts, CanStack {
  readonly kind: typeof BuildingKind.Splitter;
  readonly itemId: typeof ItemId.Splitter;
  readonly layout: SplitterLayout;
  readonly priorityInput: Port | undefined;
  readonly priorityOutput: Port | undefined;
  readonly priorityFilterId: ItemId | undefined;
  readonly stackBottom: Splitter | undefined;
  readonly stackTop: Splitter | DepotMkI | undefined;
}

/** Mutable {@link Splitter} handle valid only inside an active {@link Factory.edit} session. */
export interface SplitterDraft extends Splitter {
  priorityInput: Port | undefined;
  priorityOutput: Port | undefined;
  priorityFilterId: ItemId | undefined;
}

/** Inner and outer distances in metres over which {@link TrafficMonitor} speaker audio attenuates. */
export interface TrafficMonitorSoundFalloff {
  readonly innerMeters: number;
  readonly outerMeters: number;
}

/** Creation options for adding a {@link TrafficMonitor} via {@link FactoryDraft.add}. */
export interface TrafficMonitorInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.TrafficMonitor;
}

/** Read-only traffic monitor that measures cargo flow on a nearby belt and triggers alarms or speaker output. */
export interface TrafficMonitor extends UprightBuilding {
  readonly kind: typeof BuildingKind.TrafficMonitor;
  readonly itemId: typeof ItemId.TrafficMonitor;
  readonly targetBelt: ConveyorBelt | undefined;
  readonly offset: number;
  readonly filterId: ItemId | undefined;
  readonly targetItemsPerMinute: number;
  readonly periodSeconds: number;
  readonly comparison: TrafficMonitorComparison;
  readonly warningTrigger: TrafficMonitorTrigger;
  readonly speakerTrigger: TrafficMonitorTrigger;
  readonly passColor: number;
  readonly failColor: number;
  readonly toneId: ToneId;
  readonly volume: number;
  readonly soundPitch: number;
  readonly repeatSound: boolean;
  readonly soundLengthSeconds: number;
  readonly warningIconId: SignalIconId | undefined;
  readonly soundFalloff: TrafficMonitorSoundFalloff;
  readonly sandboxMode: TrafficMonitorSandboxMode;
  readonly digitalSignalChannel: number;
}

/** Mutable {@link TrafficMonitor} handle valid only inside an active {@link Factory.edit} session. */
export interface TrafficMonitorDraft extends TrafficMonitor {
  offset: number;
  filterId: ItemId | undefined;
  targetItemsPerMinute: number;
  periodSeconds: number;
  comparison: TrafficMonitorComparison;
  warningTrigger: TrafficMonitorTrigger;
  speakerTrigger: TrafficMonitorTrigger;
  passColor: number;
  failColor: number;
  toneId: ToneId;
  volume: number;
  soundPitch: number;
  repeatSound: boolean;
  soundLengthSeconds: number;
  warningIconId: SignalIconId | undefined;
  soundFalloff: TrafficMonitorSoundFalloff;
  sandboxMode: TrafficMonitorSandboxMode;
  digitalSignalChannel: number;
}

/** Creation options for adding a {@link SprayCoater} via {@link FactoryDraft.add}. */
export interface SprayCoaterInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.SprayCoater;
}

/** Read-only spray coater that applies proliferator from a supply belt onto cargo passing along a cargo belt. */
export interface SprayCoater extends UprightBuilding {
  readonly kind: typeof BuildingKind.SprayCoater;
  readonly itemId: typeof ItemId.SprayCoater;
  readonly cargoBelt: ConveyorBelt | undefined;
  readonly proliferatorBelt: ConveyorBelt | undefined;
}

/** Creation options for adding a {@link Fractionator} via {@link FactoryDraft.add}. */
export interface FractionatorInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.Fractionator;
}

/** Read-only fractionator with three direct conveyor belt ports. */
export interface Fractionator extends UprightBuilding, HasPorts {
  readonly kind: typeof BuildingKind.Fractionator;
  readonly itemId: typeof ItemId.Fractionator;
}

/** Creation options for adding an {@link AssemblingMachine} via {@link FactoryDraft.add}. */
export interface AssemblingMachineInitOptions extends UprightBuildingInitOptions {
  readonly itemId: AssemblingMachineItemId;
}

/** Read-only assembling machine with 12 fixed sorter slots supporting in-place tier upgrades. */
export interface AssemblingMachine extends UprightBuilding, HasSlots, CanProduce {
  readonly kind: typeof BuildingKind.AssemblingMachine;
  readonly itemId: AssemblingMachineItemId;
  readonly recipeId: AssemblingMachineRecipeId | undefined;
}

/** Mutable {@link AssemblingMachine} handle valid only inside an active {@link Factory.edit} session. */
export interface AssemblingMachineDraft
  extends Omit<AssemblingMachine, keyof CanProduce>,
    CanProduceDraft {
  itemId: AssemblingMachineItemId;
  recipeId: AssemblingMachineRecipeId | undefined;
}

/** Creation options for adding a {@link Smelter} via {@link FactoryDraft.add}. */
export interface SmelterInitOptions extends UprightBuildingInitOptions {
  readonly itemId: SmelterItemId;
}

/** Read-only smelter with 12 fixed sorter slots supporting in-place tier upgrades. */
export interface Smelter extends UprightBuilding, HasSlots, CanProduce {
  readonly kind: typeof BuildingKind.Smelter;
  readonly itemId: SmelterItemId;
  readonly recipeId: SmelterRecipeId | undefined;
}

/** Mutable {@link Smelter} handle valid only inside an active {@link Factory.edit} session. */
export interface SmelterDraft extends Omit<Smelter, keyof CanProduce>, CanProduceDraft {
  itemId: SmelterItemId;
  recipeId: SmelterRecipeId | undefined;
}

/** Creation options for adding a {@link ChemicalPlant} via {@link FactoryDraft.add}. */
export interface ChemicalPlantInitOptions extends UprightBuildingInitOptions {
  readonly itemId: ChemicalPlantItemId;
}

/** Read-only chemical plant with 8 fixed sorter slots supporting in-place tier upgrades. */
export interface ChemicalPlant extends UprightBuilding, HasSlots, CanProduce {
  readonly kind: typeof BuildingKind.ChemicalPlant;
  readonly itemId: ChemicalPlantItemId;
  readonly recipeId: ChemicalPlantRecipeId | undefined;
}

/** Mutable {@link ChemicalPlant} handle valid only inside an active {@link Factory.edit} session. */
export interface ChemicalPlantDraft extends Omit<ChemicalPlant, keyof CanProduce>, CanProduceDraft {
  itemId: ChemicalPlantItemId;
  recipeId: ChemicalPlantRecipeId | undefined;
}

/** Creation options for adding an {@link OilRefinery} via {@link FactoryDraft.add}. */
export interface OilRefineryInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.OilRefinery;
}

/** Read-only oil refinery with 9 fixed sorter slots. */
export interface OilRefinery extends UprightBuilding, HasSlots, CanProduce {
  readonly kind: typeof BuildingKind.OilRefinery;
  readonly itemId: typeof ItemId.OilRefinery;
  readonly recipeId: OilRefineryRecipeId | undefined;
}

/** Mutable {@link OilRefinery} handle valid only inside an active {@link Factory.edit} session. */
export interface OilRefineryDraft extends Omit<OilRefinery, keyof CanProduce>, CanProduceDraft {
  recipeId: OilRefineryRecipeId | undefined;
}

/** Creation options for adding a {@link MiniatureParticleCollider} via {@link FactoryDraft.add}. */
export interface MiniatureParticleColliderInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.MiniatureParticleCollider;
}

/** Read-only miniature particle collider with 9 fixed sorter slots. */
export interface MiniatureParticleCollider extends UprightBuilding, HasSlots, CanProduce {
  readonly kind: typeof BuildingKind.MiniatureParticleCollider;
  readonly itemId: typeof ItemId.MiniatureParticleCollider;
  readonly recipeId: MiniatureParticleColliderRecipeId | undefined;
}

/** Mutable {@link MiniatureParticleCollider} handle valid only inside an active {@link Factory.edit} session. */
export interface MiniatureParticleColliderDraft
  extends Omit<MiniatureParticleCollider, keyof CanProduce>,
    CanProduceDraft {
  recipeId: MiniatureParticleColliderRecipeId | undefined;
}

/** Creation options for adding a {@link Lab} via {@link FactoryDraft.add}. */
export interface LabInitOptions extends UprightBuildingInitOptions {
  readonly itemId: LabItemId;
}

/** Read-only single layer of a matrix lab (standalone or stacked up to 15 layers). */
export interface Lab extends UprightBuilding, HasSlots, CanStack, CanProduce {
  readonly kind: typeof BuildingKind.Lab;
  readonly itemId: LabItemId;
  readonly researchMode: boolean;
  readonly recipeId: LabRecipeId | undefined;
  readonly stackBottom: Lab | undefined;
  readonly stackTop: Lab | undefined;
}

/** Mutable {@link Lab} handle valid only inside an active {@link Factory.edit} session. */
export interface LabDraft extends Omit<Lab, keyof CanProduce>, CanProduceDraft {
  itemId: LabItemId;
  researchMode: boolean;
  recipeId: LabRecipeId | undefined;
}

/** Creation options for adding a {@link TeslaTower} via {@link FactoryDraft.add}. */
export interface TeslaTowerInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.TeslaTower;
}

/** Read-only Tesla tower power distribution node. */
export interface TeslaTower extends UprightBuilding, CanPower {
  readonly kind: typeof BuildingKind.TeslaTower;
  readonly itemId: typeof ItemId.TeslaTower;
}

/** Creation options for adding a {@link WirelessPowerTower} via {@link FactoryDraft.add}. */
export interface WirelessPowerTowerInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.WirelessPowerTower;
}

/** Read-only wireless power tower distribution and mecha-charging node. */
export interface WirelessPowerTower extends UprightBuilding, CanPower {
  readonly kind: typeof BuildingKind.WirelessPowerTower;
  readonly itemId: typeof ItemId.WirelessPowerTower;
}

/** Creation options for adding a {@link SatelliteSubstation} via {@link FactoryDraft.add}. */
export interface SatelliteSubstationInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.SatelliteSubstation;
}

/** Read-only satellite substation wide-area power distribution and charging node. */
export interface SatelliteSubstation extends UprightBuilding, CanPower {
  readonly kind: typeof BuildingKind.SatelliteSubstation;
  readonly itemId: typeof ItemId.SatelliteSubstation;
}

/** Creation options for adding a {@link DepotMkI} via {@link FactoryDraft.add}. */
export interface DepotMkIInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.DepotMkI;
}

/** Read-only Mk.I storage depot (30 inventory cells, 12 external sorter slots per layer, stackable up to 8 layers). */
export interface DepotMkI extends UprightBuilding, HasSlots, CanStack, CanStore {
  readonly kind: typeof BuildingKind.DepotMkI;
  readonly itemId: typeof ItemId.DepotMkI;
  readonly stackBottom: DepotMkI | Splitter | undefined;
  readonly stackTop: DepotMkI | undefined;
}

/** Mutable {@link DepotMkI} handle valid only inside an active {@link Factory.edit} session. */
export interface DepotMkIDraft extends Omit<DepotMkI, keyof CanStore>, CanStoreDraft {}

/** Creation options for adding a {@link DepotMkII} via {@link FactoryDraft.add}. */
export interface DepotMkIIInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.DepotMkII;
}

/** Read-only Mk.II storage depot (60 inventory cells, 12 external sorter slots per layer, stackable up to 8 layers). */
export interface DepotMkII extends UprightBuilding, HasSlots, CanStack, CanStore {
  readonly kind: typeof BuildingKind.DepotMkII;
  readonly itemId: typeof ItemId.DepotMkII;
  readonly stackBottom: DepotMkII | undefined;
  readonly stackTop: DepotMkII | undefined;
}

/** Mutable {@link DepotMkII} handle valid only inside an active {@link Factory.edit} session. */
export interface DepotMkIIDraft extends Omit<DepotMkII, keyof CanStore>, CanStoreDraft {}

/** Creation options for adding a {@link StorageTank} via {@link FactoryDraft.add}. */
export interface StorageTankInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.StorageTank;
}

/** Read-only fluid storage tank (10,000 fluid capacity, stackable up to 8 layers). */
export interface StorageTank extends UprightBuilding, HasPorts, CanStack {
  readonly kind: typeof BuildingKind.StorageTank;
  readonly itemId: typeof ItemId.StorageTank;
  readonly inputEnabled: boolean;
  readonly outputEnabled: boolean;
  readonly stackBottom: StorageTank | undefined;
  readonly stackTop: StorageTank | undefined;
}

/** Mutable {@link StorageTank} handle valid only inside an active {@link Factory.edit} session. */
export interface StorageTankDraft extends StorageTank {
  inputEnabled: boolean;
  outputEnabled: boolean;
}

/** Discriminated union of all 18 concrete read-only building handle interfaces keyed by {@link Building.kind}. */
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
  | DepotMkI
  | DepotMkII
  | StorageTank;

/** Discriminated union of all 18 concrete building handles returned inside {@link FactoryDraft}. */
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
  | DepotMkIDraft
  | DepotMkIIDraft
  | StorageTankDraft;

/** Discriminated union of all 18 building creation option objects keyed by `itemId`. */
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
  | DepotMkIInitOptions
  | DepotMkIIInitOptions
  | StorageTankInitOptions;

/** Scoped mutable editing session passed to {@link Factory.edit}. */
export interface FactoryDraft {
  readonly buildings: readonly AnyBuildingDraft[];
  getBuilding(id: number): AnyBuildingDraft | undefined;

  add(options: ConveyorBeltInitOptions): ConveyorBeltDraft;
  add(options: SorterInitOptions): SorterDraft;
  add(options: SplitterInitOptions): SplitterDraft;
  add(options: TrafficMonitorInitOptions): TrafficMonitorDraft;
  add(options: SprayCoaterInitOptions): SprayCoater;
  add(options: FractionatorInitOptions): Fractionator;
  add(options: AssemblingMachineInitOptions): AssemblingMachineDraft;
  add(options: SmelterInitOptions): SmelterDraft;
  add(options: ChemicalPlantInitOptions): ChemicalPlantDraft;
  add(options: OilRefineryInitOptions): OilRefineryDraft;
  add(options: MiniatureParticleColliderInitOptions): MiniatureParticleColliderDraft;
  add(options: LabInitOptions): LabDraft;
  add(options: TeslaTowerInitOptions): TeslaTower;
  add(options: WirelessPowerTowerInitOptions): WirelessPowerTower;
  add(options: SatelliteSubstationInitOptions): SatelliteSubstation;
  add(options: DepotMkIInitOptions): DepotMkIDraft;
  add(options: DepotMkIIInitOptions): DepotMkIIDraft;
  add(options: StorageTankInitOptions): StorageTankDraft;
  add(options: BuildingInitOptions): AnyBuildingDraft;

  remove(building: Building | number): boolean;

  connect(from: ConveyorBelt, to: ConveyorBelt): void;
  connect(from: ConveyorBelt, to: Port): void;
  connect(from: Port, to: ConveyorBelt): void;
  connect(from: ConveyorBelt, to: Sorter, offset?: number): void;
  connect(from: Sorter, to: ConveyorBelt, offset?: number): void;
  connect(from: Slot, to: Sorter): void;
  connect(from: Sorter, to: Slot): void;

  disconnect(endpoint: Port | Slot | SorterEndpoint): void;
  disconnect(from: ConveyorBelt, to: ConveyorBelt): void;
  disconnect(from: ConveyorBelt, to: Port): void;
  disconnect(from: Port, to: ConveyorBelt): void;
  disconnect(from: ConveyorBelt, to: Sorter): void;
  disconnect(from: Sorter, to: ConveyorBelt): void;
  disconnect(from: Slot, to: Sorter): void;
  disconnect(from: Sorter, to: Slot): void;

  disconnectAll(building: Building | number): void;

  stack(top: Splitter, bottom: Splitter): void;
  stack(top: Lab, bottom: Lab): void;
  stack(top: DepotMkI, bottom: DepotMkI | Splitter): void;
  stack(top: DepotMkII, bottom: DepotMkII): void;
  stack(top: StorageTank, bottom: StorageTank): void;

  unstack(building: CanStack): void;
}

/** Factory container backed by dense Structure-of-Arrays (SoA) storage with strict read/write separation. */
export interface Factory {
  readonly columns: FactoryColumns;
  readonly buildings: readonly AnyBuilding[];
  getBuilding(id: number): AnyBuilding | undefined;
  edit(fn: (draft: FactoryDraft) => void): FactoryPatch | undefined;
  apply(patch: FactoryPatch): FactoryPatch;
  clone(selection?: readonly (Building | number)[]): Factory;
}
