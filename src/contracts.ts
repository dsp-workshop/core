/**
 * Pure public domain contracts for `@dspws/core`.
 *
 * Architecture notes:
 * - Read vs. Draft separation: Every mutable building exposes a strictly read-only handle
 *   interface (e.g. `AssemblingMachine`) for normal inspection and a `*Draft` counterpart
 *   (e.g. `AssemblingMachineDraft`) valid only inside an active `editFactory` callback.
 *   Buildings with no mutable properties reuse their read-only handle inside drafts.
 * - Capability mixins (`HasPorts`, `HasSlots`, `CanStack`, `CanProduce`, `CanGridStore`,
 *   `CanStationStore`, `CanConnectPower`, `CanSupplyPower`, `CanConsumePower`, etc.) model
 *   shared DSP behaviors orthogonally so downstream consumers can narrow by capability rather
 *   than switching on every `BuildingKind`.
 * - `Factory` extends `FactoryView` with direct SoA typed-array views (`columns`) for
 *   zero-copy bulk rendering/analysis, whereas filtered views (`filterFactory`) remain pure
 *   logical subsets without materializing copied column buffers.
 * - Enum-like constant objects use `Object.freeze({ ... } as const)` paired with same-name
 *   type unions to match native DSP numeric encodings without TypeScript `enum` emit overhead.
 */
import type {
  AssemblingMachineItemId,
  AssemblingMachineRecipeId,
  BuildingItemId,
  ChemicalPlantItemId,
  ChemicalPlantRecipeId,
  ConveyorBeltItemId,
  GroundCombatDroneItemId,
  ItemId,
  LabItemId,
  LabRecipeId,
  MiniatureParticleColliderRecipeId,
  OilRefineryRecipeId,
  RecipeId,
  SignalIconId,
  SmelterItemId,
  SmelterRecipeId,
  SorterItemId,
  ToneId,
} from "./catalog.js";
import type { BuildingColumns } from "./engine/columns-view.js";
import type { BuildingKind } from "./engine/factory-store.js";
import type { CircularSector, CubicBezier3, OrientedRect, Pose, Vector3 } from "./math/vec3.js";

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
export const TrafficMonitorComparison = Object.freeze({
  Equal: 0,
  NotEqual: 1,
  GreaterThanOrEqual: 2,
  GreaterThan: 3,
  LessThanOrEqual: 4,
  LessThan: 5,
} as const);

/** Union of traffic monitor comparison operators. */
export type TrafficMonitorComparison =
  (typeof TrafficMonitorComparison)[keyof typeof TrafficMonitorComparison];

/** Warning and speaker trigger conditions for traffic monitors. */
export const TrafficMonitorTrigger = Object.freeze({
  Disabled: 0,
  Fail: 1,
  Pass: 2,
  Occupied: 3,
  NotOccupied: 4,
  OccupiedAndFail: 5,
  NearbyGapAndFail: 6,
} as const);

/** Union of traffic monitor trigger conditions. */
export type TrafficMonitorTrigger =
  (typeof TrafficMonitorTrigger)[keyof typeof TrafficMonitorTrigger];

/** Sandbox item generation or consumption modes for traffic monitors. */
export const TrafficMonitorSandboxMode = Object.freeze({
  Disabled: 0,
  Supply: 1,
  Recycle: 2,
} as const);

/** Union of traffic monitor sandbox modes. */
export type TrafficMonitorSandboxMode =
  (typeof TrafficMonitorSandboxMode)[keyof typeof TrafficMonitorSandboxMode];

/** Inner and outer distances in metres over which {@link TrafficMonitor} speaker audio attenuates. */
export interface TrafficMonitorSoundFalloff {
  readonly inner: number;
  readonly outer: number;
}

/**
 * Base lightweight read-only handle for a building entity stored inside a {@link Factory}.
 */
export interface Building {
  readonly isRemoved: boolean;
  readonly id: number;
  readonly kind: BuildingKind;
  readonly itemId: BuildingItemId;
}

/** Base read-only handle for single-pose upright buildings placed at a grid coordinate with horizontal yaw (`float32`). */
export interface UprightBuilding extends Building {
  readonly position: Vector3;
  readonly yaw: number;
}

/** Shared initialization options for {@link UprightBuilding} (`yaw` defaults to `0`). */
export interface UprightBuildingInitOptions {
  readonly position: Vector3;
  readonly yaw?: number;
}

/** Read-only fixed physical conveyor belt port defined by a building model. */
export interface Port {
  readonly building: AnyBuilding & HasPorts;
  readonly index: number;
  readonly inputBelt: ConveyorBelt | undefined;
  readonly outputBelt: ConveyorBelt | undefined;
}

/** Capability for buildings exposing fixed physical conveyor belt ports. */
export interface HasPorts {
  readonly ports: readonly Port[];
}

/** Read-only fixed physical sorter slot defined by a building model. */
export interface Slot {
  readonly building: AnyBuilding & HasSlots;
  readonly index: number;
  readonly inputSorter: Sorter | undefined;
  readonly outputSorter: Sorter | undefined;
}

/** Capability for buildings exposing fixed physical sorter slots. */
export interface HasSlots {
  readonly slots: readonly Slot[];
}

/** Capability for buildings that support vertical stacking via {@link FactoryDraft.stack}. */
export interface CanStack {
  readonly stackBottom: (AnyBuilding & CanStack) | undefined;
  readonly stackTop: (AnyBuilding & CanStack) | undefined;
}

/** Read-only capability for recipe-driven production facilities. */
export interface CanProduce {
  readonly recipeId: RecipeId | undefined;
  readonly forceAcceleration: boolean;
}

/** Mutable capability for recipe-driven production facilities inside an active `editFactory` session. */
export interface CanProduceDraft extends CanProduce {
  recipeId: RecipeId | undefined;
  forceAcceleration: boolean;
}

/** Read-only capability for buildings with cell-based grid cargo storage. */
export interface CanGridStore {
  readonly bannedCount: number;
  readonly filterIds: readonly (ItemId | undefined)[];
}

/**
 * Fixed-length mutable indexed array view valid only inside an active `editFactory` session.
 */
export interface FixedArrayDraft<T> extends ReadonlyArray<T> {
  [index: number]: T;
}

/** Mutable capability for buildings with cell-based grid cargo storage inside an active `editFactory` session. */
export interface CanGridStoreDraft extends CanGridStore {
  bannedCount: number;
  readonly filterIds: FixedArrayDraft<ItemId | undefined>;
}

/** Read-only capability for logistics buildings with configurable maximum charging power. */
export interface CanCharge {
  readonly maxChargePower: number;
}

/** Mutable capability for logistics buildings with configurable maximum charging power inside an active `editFactory` session. */
export interface CanChargeDraft extends CanCharge {
  maxChargePower: number;
}

/** Logistics transport mode for a station storage entry. */
export const TransportMode = Object.freeze({
  /** Hold items in storage without dispatching or requesting transports (`0`). */
  Storage: 0,
  /** Supply stored items to matching demanding stations (`1`). */
  Supply: 1,
  /** Request items from matching supplying stations (`2`). */
  Demand: 2,
} as const);

/** Union of valid {@link TransportMode} values. */
export type TransportMode = (typeof TransportMode)[keyof typeof TransportMode];

/** Sandbox inventory lock mode for a station storage entry. */
export const StationStoreSandboxMode = Object.freeze({
  /** Normal operation without sandbox locking (`0`). */
  Disabled: 0,
  /** Keep storage full at its configured capacity (`1`). */
  KeepFull: 1,
  /** Keep storage half full at half its configured capacity (`2`). */
  KeepHalf: 2,
  /** Keep storage empty by continuously clearing incoming items (`3`). */
  KeepEmpty: 3,
} as const);

/** Union of valid {@link StationStoreSandboxMode} values. */
export type StationStoreSandboxMode =
  (typeof StationStoreSandboxMode)[keyof typeof StationStoreSandboxMode];

/** Direction-agnostic read-only handle for a single station storage entry. */
export interface StationStore {
  readonly itemId: ItemId | undefined;
  readonly maxCount: number;
  readonly sandboxMode: StationStoreSandboxMode;
  readonly sandboxProliferator: number;
}

/** Mutable {@link StationStore} handle valid only inside an active `editFactory` session. */
export interface StationStoreDraft extends StationStore {
  itemId: ItemId | undefined;
  maxCount: number;
  sandboxMode: StationStoreSandboxMode;
  sandboxProliferator: number;
}

/** Read-only capability for buildings with station-style bulk item storage, output port bindings, and stacked belt output. */
export interface CanStationStore {
  readonly storage: readonly StationStore[];
  readonly portBindings: readonly (number | undefined)[];
  readonly outputStackSize: number | undefined;
}

/** Mutable capability for buildings with station-style bulk item storage inside an active `editFactory` session. */
export interface CanStationStoreDraft extends CanStationStore {
  readonly storage: readonly StationStoreDraft[];
  readonly portBindings: FixedArrayDraft<number | undefined>;
  outputStackSize: number | undefined;
}

/** Read-only capability for planetary drone logistics transport. */
export interface CanPlanetaryTransport {
  readonly localModes: readonly TransportMode[];
  readonly droneRange: number;
  readonly minDroneLoad: number;
  readonly droneAutoReplenish: boolean;
}

/** Mutable capability for planetary drone logistics transport inside an active `editFactory` session. */
export interface CanPlanetaryTransportDraft extends CanPlanetaryTransport {
  readonly localModes: FixedArrayDraft<TransportMode>;
  droneRange: number;
  minDroneLoad: number;
  droneAutoReplenish: boolean;
}

/** Read-only capability for interstellar vessel logistics transport. */
export interface CanInterstellarTransport {
  readonly remoteModes: readonly TransportMode[];
  readonly vesselRange: number | undefined;
  readonly includeOrbitalCollector: boolean;
  readonly warpDistance: number;
  readonly warperRequired: boolean;
  readonly minVesselLoad: number;
  readonly vesselAutoReplenish: boolean;
}

/** Mutable capability for interstellar vessel logistics transport inside an active `editFactory` session. */
export interface CanInterstellarTransportDraft extends CanInterstellarTransport {
  readonly remoteModes: FixedArrayDraft<TransportMode>;
  vesselRange: number | undefined;
  includeOrbitalCollector: boolean;
  warpDistance: number;
  warperRequired: boolean;
  minVesselLoad: number;
  vesselAutoReplenish: boolean;
}

/** Capability for power-grid node buildings participating in automatic transmission links. */
export interface CanConnectPower {
  resolveConnectedPowerNodes(): readonly PowerNode[];
  resolvePowerTerminal(): Vector3;
}

/** Capability for power-grid nodes with a non-zero power supply coverage area. */
export interface CanSupplyPower extends CanConnectPower {
  resolvePoweredBuildings(): readonly PowerConsumer[];
}

/** Capability for power-consuming buildings receiving automatic supply from covering power nodes. */
export interface CanConsumePower {
  resolvePowerSuppliers(): readonly PowerSupplier[];
  resolvePowerPlug(): Vector3;
}

/** Belt attachment layer on a {@link SprayCoater}: lower `"cargo"` belt or upper `"proliferator"` supply belt. */
export type SprayCoaterBeltRole = "cargo" | "proliferator";

/** Operating mode for a {@link RayReceiver}. */
export const RayReceiverMode = Object.freeze({
  PowerGeneration: 0,
  PhotonGeneration: 1,
} as const);

/** Union of valid {@link RayReceiverMode} values. */
export type RayReceiverMode = (typeof RayReceiverMode)[keyof typeof RayReceiverMode];

/** Operating mode for an {@link EnergyExchanger} (matches native DSP `targetState`). */
export const EnergyExchangerMode = Object.freeze({
  Discharge: -1,
  Idle: 0,
  Charge: 1,
} as const);

/** Union of valid {@link EnergyExchangerMode} values. */
export type EnergyExchangerMode = (typeof EnergyExchangerMode)[keyof typeof EnergyExchangerMode];

/** Signal icon and numeric value displayed on a {@link ConveyorBelt} segment. */
export interface ConveyorBeltSignal {
  readonly iconId: SignalIconId;
  readonly number: number;
}

/** Creation options for adding a {@link ConveyorBelt} via {@link FactoryDraft.add}. */
export interface ConveyorBeltInitOptions extends UprightBuildingInitOptions {
  readonly itemId: ConveyorBeltItemId;
  readonly tilt?: number;
}

/** Read-only conveyor belt segment supporting up to three merging inputs, one output, and up to eight sorter ends. */
export interface ConveyorBelt extends UprightBuilding {
  readonly kind: typeof BuildingKind.ConveyorBelt;
  readonly itemId: ConveyorBeltItemId;
  readonly signal: ConveyorBeltSignal | undefined;
  readonly tilt: number;
  readonly inputBelts: readonly ConveyorBelt[];
  readonly outputBelt: ConveyorBelt | undefined;
  readonly inputPort: Port | undefined;
  readonly outputPort: Port | undefined;
  readonly inputSorters: readonly Sorter[];
  readonly outputSorters: readonly Sorter[];
  resolvePath(): ConveyorBeltPath;
  resolveMainInputBelt(): ConveyorBelt | undefined;
  resolveAttachedTrafficMonitors(): readonly TrafficMonitor[];
  resolveAttachedSprayCoaters(role?: SprayCoaterBeltRole): readonly SprayCoater[];
  resolveAttachedTurrets(): readonly AmmoTurret[];
}

/** Mutable {@link ConveyorBelt} handle valid only inside an active `editFactory` session. */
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
export interface Sorter extends Building, CanConsumePower {
  readonly kind: typeof BuildingKind.Sorter;
  readonly itemId: SorterItemId;
  readonly input: SorterEndpoint;
  readonly output: SorterEndpoint;
  readonly filterId: ItemId | undefined;
  resolveSpeed(): SorterSpeed;
}

/** Mutable {@link Sorter} handle valid only inside an active `editFactory` session. */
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
  readonly ports: readonly [Port, Port, Port, Port];
  readonly layout: SplitterLayout;
  readonly priorityInput: Port | undefined;
  readonly priorityOutput: Port | undefined;
  readonly priorityFilterId: ItemId | undefined;
  readonly stackBottom: Splitter | undefined;
  readonly stackTop: Splitter | DepotMkI | undefined;
}

/** Mutable {@link Splitter} handle valid only inside an active `editFactory` session. */
export interface SplitterDraft extends Splitter {
  priorityInput: Port | undefined;
  priorityOutput: Port | undefined;
  priorityFilterId: ItemId | undefined;
}

/** Creation options for adding a {@link TrafficMonitor} via {@link FactoryDraft.add}. */
export interface TrafficMonitorInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.TrafficMonitor;
}

/** Read-only traffic monitor that measures cargo flow on a nearby belt and triggers alarms or speaker output. */
export interface TrafficMonitor extends UprightBuilding, CanConsumePower {
  readonly kind: typeof BuildingKind.TrafficMonitor;
  readonly itemId: typeof ItemId.TrafficMonitor;
  readonly offset: number;
  readonly filterId: ItemId | undefined;
  readonly targetRate: number;
  readonly period: number;
  readonly comparison: TrafficMonitorComparison;
  readonly warningTrigger: TrafficMonitorTrigger;
  readonly speakerTrigger: TrafficMonitorTrigger;
  readonly passColor: number;
  readonly failColor: number;
  readonly toneId: ToneId;
  readonly volume: number;
  readonly soundPitch: number;
  readonly repeatSound: boolean;
  readonly soundLength: number;
  readonly warningIconId: SignalIconId | undefined;
  readonly soundFalloff: TrafficMonitorSoundFalloff;
  readonly sandboxMode: TrafficMonitorSandboxMode;
  readonly digitalSignalChannel: number;
  resolveMonitoredBelt(): ConveyorBelt | undefined;
}

/** Mutable {@link TrafficMonitor} handle valid only inside an active `editFactory` session. */
export interface TrafficMonitorDraft extends TrafficMonitor {
  offset: number;
  filterId: ItemId | undefined;
  targetRate: number;
  period: number;
  comparison: TrafficMonitorComparison;
  warningTrigger: TrafficMonitorTrigger;
  speakerTrigger: TrafficMonitorTrigger;
  passColor: number;
  failColor: number;
  toneId: ToneId;
  volume: number;
  soundPitch: number;
  repeatSound: boolean;
  soundLength: number;
  warningIconId: SignalIconId | undefined;
  soundFalloff: TrafficMonitorSoundFalloff;
  sandboxMode: TrafficMonitorSandboxMode;
  digitalSignalChannel: number;
}

/** Creation options for adding a {@link SprayCoater} via {@link FactoryDraft.add}. */
export interface SprayCoaterInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.SprayCoater;
}

/** Read-only spray coater building. */
export interface SprayCoater extends UprightBuilding, CanStack, CanConsumePower {
  readonly kind: typeof BuildingKind.SprayCoater;
  readonly itemId: typeof ItemId.SprayCoater;
  readonly stackBottom: SprayCoater | undefined;
  readonly stackTop: SprayCoater | undefined;
  resolveCargoBelt(): ConveyorBelt | undefined;
  resolveProliferatorBelt(): ConveyorBelt | undefined;
}

/** Creation options for adding a {@link Fractionator} via {@link FactoryDraft.add}. */
export interface FractionatorInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.Fractionator;
}

/** Read-only fractionator with three direct conveyor belt ports. */
export interface Fractionator extends UprightBuilding, HasPorts, CanConsumePower {
  readonly kind: typeof BuildingKind.Fractionator;
  readonly itemId: typeof ItemId.Fractionator;
  readonly ports: readonly [Port, Port, Port];
}

/** Creation options for adding an {@link AssemblingMachine} via {@link FactoryDraft.add}. */
export interface AssemblingMachineInitOptions extends UprightBuildingInitOptions {
  readonly itemId: AssemblingMachineItemId;
}

/** Read-only assembling machine with 12 fixed sorter slots supporting in-place tier upgrades. */
export interface AssemblingMachine extends UprightBuilding, HasSlots, CanProduce, CanConsumePower {
  readonly kind: typeof BuildingKind.AssemblingMachine;
  readonly itemId: AssemblingMachineItemId;
  readonly slots: readonly [Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot];
  readonly recipeId: AssemblingMachineRecipeId | undefined;
}

/** Mutable {@link AssemblingMachine} handle valid only inside an active `editFactory` session. */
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
export interface Smelter extends UprightBuilding, HasSlots, CanProduce, CanConsumePower {
  readonly kind: typeof BuildingKind.Smelter;
  readonly itemId: SmelterItemId;
  readonly slots: readonly [Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot];
  readonly recipeId: SmelterRecipeId | undefined;
}

/** Mutable {@link Smelter} handle valid only inside an active `editFactory` session. */
export interface SmelterDraft extends Omit<Smelter, keyof CanProduce>, CanProduceDraft {
  itemId: SmelterItemId;
  recipeId: SmelterRecipeId | undefined;
}

/** Creation options for adding a {@link ChemicalPlant} via {@link FactoryDraft.add}. */
export interface ChemicalPlantInitOptions extends UprightBuildingInitOptions {
  readonly itemId: ChemicalPlantItemId;
}

/** Read-only chemical plant with 8 fixed sorter slots supporting in-place tier upgrades. */
export interface ChemicalPlant extends UprightBuilding, HasSlots, CanProduce, CanConsumePower {
  readonly kind: typeof BuildingKind.ChemicalPlant;
  readonly itemId: ChemicalPlantItemId;
  readonly slots: readonly [Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot];
  readonly recipeId: ChemicalPlantRecipeId | undefined;
}

/** Mutable {@link ChemicalPlant} handle valid only inside an active `editFactory` session. */
export interface ChemicalPlantDraft extends Omit<ChemicalPlant, keyof CanProduce>, CanProduceDraft {
  itemId: ChemicalPlantItemId;
  recipeId: ChemicalPlantRecipeId | undefined;
}

/** Creation options for adding an {@link OilRefinery} via {@link FactoryDraft.add}. */
export interface OilRefineryInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.OilRefinery;
}

/** Read-only oil refinery with 9 fixed sorter slots. */
export interface OilRefinery extends UprightBuilding, HasSlots, CanProduce, CanConsumePower {
  readonly kind: typeof BuildingKind.OilRefinery;
  readonly itemId: typeof ItemId.OilRefinery;
  readonly slots: readonly [Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot];
  readonly recipeId: OilRefineryRecipeId | undefined;
}

/** Mutable {@link OilRefinery} handle valid only inside an active `editFactory` session. */
export interface OilRefineryDraft extends Omit<OilRefinery, keyof CanProduce>, CanProduceDraft {
  recipeId: OilRefineryRecipeId | undefined;
}

/** Creation options for adding a {@link MiniatureParticleCollider} via {@link FactoryDraft.add}. */
export interface MiniatureParticleColliderInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.MiniatureParticleCollider;
}

/** Read-only miniature particle collider with 9 fixed sorter slots. */
export interface MiniatureParticleCollider
  extends UprightBuilding,
    HasSlots,
    CanProduce,
    CanConsumePower {
  readonly kind: typeof BuildingKind.MiniatureParticleCollider;
  readonly itemId: typeof ItemId.MiniatureParticleCollider;
  readonly slots: readonly [Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot];
  readonly recipeId: MiniatureParticleColliderRecipeId | undefined;
}

/** Mutable {@link MiniatureParticleCollider} handle valid only inside an active `editFactory` session. */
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
export interface Lab extends UprightBuilding, HasSlots, CanStack, CanProduce, CanConsumePower {
  readonly kind: typeof BuildingKind.Lab;
  readonly itemId: LabItemId;
  readonly slots: readonly [Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot];
  readonly researchMode: boolean;
  readonly recipeId: LabRecipeId | undefined;
  readonly stackBottom: Lab | undefined;
  readonly stackTop: Lab | undefined;
}

/** Mutable {@link Lab} handle valid only inside an active `editFactory` session. */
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
export interface TeslaTower extends UprightBuilding, CanSupplyPower {
  readonly kind: typeof BuildingKind.TeslaTower;
  readonly itemId: typeof ItemId.TeslaTower;
}

/** Creation options for adding a {@link WirelessPowerTower} via {@link FactoryDraft.add}. */
export interface WirelessPowerTowerInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.WirelessPowerTower;
}

/** Read-only wireless power tower distribution and mecha-charging node. */
export interface WirelessPowerTower extends UprightBuilding, CanSupplyPower {
  readonly kind: typeof BuildingKind.WirelessPowerTower;
  readonly itemId: typeof ItemId.WirelessPowerTower;
}

/** Creation options for adding a {@link SatelliteSubstation} via {@link FactoryDraft.add}. */
export interface SatelliteSubstationInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.SatelliteSubstation;
}

/** Read-only satellite substation wide-area power distribution and charging node. */
export interface SatelliteSubstation extends UprightBuilding, CanSupplyPower {
  readonly kind: typeof BuildingKind.SatelliteSubstation;
  readonly itemId: typeof ItemId.SatelliteSubstation;
}

/** Creation options for adding a {@link WindTurbine} via {@link FactoryDraft.add}. */
export interface WindTurbineInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.WindTurbine;
}

/** Read-only wind turbine power generator and grid node. */
export interface WindTurbine extends UprightBuilding, CanSupplyPower {
  readonly kind: typeof BuildingKind.WindTurbine;
  readonly itemId: typeof ItemId.WindTurbine;
}

/** Creation options for adding a {@link ThermalPowerPlant} via {@link FactoryDraft.add}. */
export interface ThermalPowerPlantInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.ThermalPowerPlant;
}

/** Read-only thermal power plant with five sorter slots and power grid connectivity. */
export interface ThermalPowerPlant extends UprightBuilding, HasSlots, CanSupplyPower {
  readonly kind: typeof BuildingKind.ThermalPowerPlant;
  readonly itemId: typeof ItemId.ThermalPowerPlant;
  readonly slots: readonly [Slot, Slot, Slot, Slot, Slot];
}

/** Creation options for adding a {@link SolarPanel} via {@link FactoryDraft.add}. */
export interface SolarPanelInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.SolarPanel;
}

/** Read-only solar panel generator and grid-only power node (zero supply radius). */
export interface SolarPanel extends UprightBuilding, CanConnectPower {
  readonly kind: typeof BuildingKind.SolarPanel;
  readonly itemId: typeof ItemId.SolarPanel;
}

/** Creation options for adding an {@link Accumulator} via {@link FactoryDraft.add}. */
export interface AccumulatorInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.Accumulator;
}

/** Read-only ground-placed accumulator energy storage unit and grid-only power node. */
export interface Accumulator extends UprightBuilding, CanConnectPower {
  readonly kind: typeof BuildingKind.Accumulator;
  readonly itemId: typeof ItemId.Accumulator;
}

/** Creation options for adding a {@link RayReceiver} via {@link FactoryDraft.add}. */
export interface RayReceiverInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.RayReceiver;
}

/** Read-only ray receiver with two conveyor belt ports and power grid connectivity. */
export interface RayReceiver extends UprightBuilding, HasPorts, CanSupplyPower {
  readonly kind: typeof BuildingKind.RayReceiver;
  readonly itemId: typeof ItemId.RayReceiver;
  readonly ports: readonly [Port, Port];
  readonly mode: RayReceiverMode;
}

/** Mutable {@link RayReceiver} handle valid only inside an active `editFactory` session. */
export interface RayReceiverDraft extends RayReceiver {
  mode: RayReceiverMode;
}

/** Creation options for adding an {@link EnergyExchanger} via {@link FactoryDraft.add}. */
export interface EnergyExchangerInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.EnergyExchanger;
}

/** Read-only energy exchanger with four conveyor belt ports and power grid connectivity. */
export interface EnergyExchanger extends UprightBuilding, HasPorts, CanSupplyPower {
  readonly kind: typeof BuildingKind.EnergyExchanger;
  readonly itemId: typeof ItemId.EnergyExchanger;
  readonly ports: readonly [Port, Port, Port, Port];
  readonly mode: EnergyExchangerMode;
}

/** Mutable {@link EnergyExchanger} handle valid only inside an active `editFactory` session. */
export interface EnergyExchangerDraft extends EnergyExchanger {
  mode: EnergyExchangerMode;
}

/** Creation options for adding an {@link ArtificialStar} via {@link FactoryDraft.add}. */
export interface ArtificialStarInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.ArtificialStar;
}

/** Read-only artificial star generator with four sorter slots and power grid connectivity. */
export interface ArtificialStar extends UprightBuilding, HasSlots, CanSupplyPower {
  readonly kind: typeof BuildingKind.ArtificialStar;
  readonly itemId: typeof ItemId.ArtificialStar;
  readonly slots: readonly [Slot, Slot, Slot, Slot];
  readonly sandboxBoost: boolean;
}

/** Mutable {@link ArtificialStar} handle valid only inside an active `editFactory` session. */
export interface ArtificialStarDraft extends ArtificialStar {
  sandboxBoost: boolean;
}

/** Creation options for adding a {@link MiniFusionPowerPlant} via {@link FactoryDraft.add}. */
export interface MiniFusionPowerPlantInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.MiniFusionPowerPlant;
}

/** Read-only mini fusion power plant with five sorter slots and power grid connectivity. */
export interface MiniFusionPowerPlant extends UprightBuilding, HasSlots, CanSupplyPower {
  readonly kind: typeof BuildingKind.MiniFusionPowerPlant;
  readonly itemId: typeof ItemId.MiniFusionPowerPlant;
  readonly slots: readonly [Slot, Slot, Slot, Slot, Slot];
}

/** Creation options for adding a {@link GeothermalPowerStation} via {@link FactoryDraft.add}. */
export interface GeothermalPowerStationInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.GeothermalPowerStation;
}

/** Read-only geothermal power station and grid-only power node (zero supply radius). */
export interface GeothermalPowerStation extends UprightBuilding, CanConnectPower {
  readonly kind: typeof BuildingKind.GeothermalPowerStation;
  readonly itemId: typeof ItemId.GeothermalPowerStation;
}

/** Discriminated union of all power-grid node buildings participating in transmission links. */
export type PowerNode = Extract<AnyBuilding, CanConnectPower>;

/** Discriminated union of all power-grid nodes with a non-zero supply coverage radius. */
export type PowerSupplier = Extract<AnyBuilding, CanSupplyPower>;

/** Discriminated union of all power-consuming buildings covered by power supply radii. */
export type PowerConsumer = Extract<AnyBuilding, CanConsumePower>;

/** Creation options for adding a {@link DepotMkI} via {@link FactoryDraft.add}. */
export interface DepotMkIInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.DepotMkI;
}

/** Read-only Mk.I storage depot (30 inventory cells, 12 external sorter slots per layer, stackable up to 8 layers). */
export interface DepotMkI extends UprightBuilding, HasSlots, CanStack, CanGridStore {
  readonly kind: typeof BuildingKind.DepotMkI;
  readonly itemId: typeof ItemId.DepotMkI;
  readonly slots: readonly [Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot];
  readonly stackBottom: DepotMkI | Splitter | undefined;
  readonly stackTop: DepotMkI | LogisticsDistributor | undefined;
}

/** Mutable {@link DepotMkI} handle valid only inside an active `editFactory` session. */
export interface DepotMkIDraft extends Omit<DepotMkI, keyof CanGridStore>, CanGridStoreDraft {}

/** Creation options for adding a {@link DepotMkII} via {@link FactoryDraft.add}. */
export interface DepotMkIIInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.DepotMkII;
}

/** Read-only Mk.II storage depot (60 inventory cells, 12 external sorter slots per layer, stackable up to 8 layers). */
export interface DepotMkII extends UprightBuilding, HasSlots, CanStack, CanGridStore {
  readonly kind: typeof BuildingKind.DepotMkII;
  readonly itemId: typeof ItemId.DepotMkII;
  readonly slots: readonly [Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot];
  readonly stackBottom: DepotMkII | BattlefieldAnalysisBase | undefined;
  readonly stackTop: DepotMkII | LogisticsDistributor | undefined;
}

/** Mutable {@link DepotMkII} handle valid only inside an active `editFactory` session. */
export interface DepotMkIIDraft extends Omit<DepotMkII, keyof CanGridStore>, CanGridStoreDraft {}

/** Creation options for adding a {@link StorageTank} via {@link FactoryDraft.add}. */
export interface StorageTankInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.StorageTank;
}

/** Read-only fluid storage tank (10,000 fluid capacity, stackable up to 8 layers). */
export interface StorageTank extends UprightBuilding, HasPorts, CanStack {
  readonly kind: typeof BuildingKind.StorageTank;
  readonly itemId: typeof ItemId.StorageTank;
  readonly ports: readonly [Port, Port, Port, Port];
  readonly inputEnabled: boolean;
  readonly outputEnabled: boolean;
  readonly stackBottom: StorageTank | undefined;
  readonly stackTop: StorageTank | undefined;
}

/** Mutable {@link StorageTank} handle valid only inside an active `editFactory` session. */
export interface StorageTankDraft extends StorageTank {
  inputEnabled: boolean;
  outputEnabled: boolean;
}

/** Creation options for adding a {@link PlanetaryLogisticsStation} via {@link FactoryDraft.add}. */
export interface PlanetaryLogisticsStationInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.PlanetaryLogisticsStation;
}

/** Read-only planetary logistics station (4 bulk storage entries, 12 ground conveyor belt ports). */
export interface PlanetaryLogisticsStation
  extends UprightBuilding,
    HasPorts,
    CanCharge,
    CanConsumePower,
    CanStationStore,
    CanPlanetaryTransport {
  readonly kind: typeof BuildingKind.PlanetaryLogisticsStation;
  readonly itemId: typeof ItemId.PlanetaryLogisticsStation;
  readonly ports: readonly [Port, Port, Port, Port, Port, Port, Port, Port, Port, Port, Port, Port];
  readonly storage: readonly [StationStore, StationStore, StationStore, StationStore];
}

/** Mutable {@link PlanetaryLogisticsStation} handle valid only inside an active `editFactory` session. */
export interface PlanetaryLogisticsStationDraft
  extends Omit<
      PlanetaryLogisticsStation,
      keyof CanCharge | keyof CanStationStore | keyof CanPlanetaryTransport
    >,
    CanChargeDraft,
    CanStationStoreDraft,
    CanPlanetaryTransportDraft {
  readonly storage: readonly [
    StationStoreDraft,
    StationStoreDraft,
    StationStoreDraft,
    StationStoreDraft,
  ];
}

/** Creation options for adding an {@link InterstellarLogisticsStation} via {@link FactoryDraft.add}. */
export interface InterstellarLogisticsStationInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.InterstellarLogisticsStation;
}

/** Read-only interstellar logistics station (5 bulk storage entries, dedicated Space Warper buffer, 12 ground belt ports). */
export interface InterstellarLogisticsStation
  extends UprightBuilding,
    HasPorts,
    CanCharge,
    CanConsumePower,
    CanStationStore,
    CanPlanetaryTransport,
    CanInterstellarTransport {
  readonly kind: typeof BuildingKind.InterstellarLogisticsStation;
  readonly itemId: typeof ItemId.InterstellarLogisticsStation;
  readonly ports: readonly [Port, Port, Port, Port, Port, Port, Port, Port, Port, Port, Port, Port];
  readonly storage: readonly [StationStore, StationStore, StationStore, StationStore, StationStore];
}

/** Mutable {@link InterstellarLogisticsStation} handle valid only inside an active `editFactory` session. */
export interface InterstellarLogisticsStationDraft
  extends Omit<
      InterstellarLogisticsStation,
      | keyof CanCharge
      | keyof CanStationStore
      | keyof CanPlanetaryTransport
      | keyof CanInterstellarTransport
    >,
    CanChargeDraft,
    CanStationStoreDraft,
    CanPlanetaryTransportDraft,
    CanInterstellarTransportDraft {
  readonly storage: readonly [
    StationStoreDraft,
    StationStoreDraft,
    StationStoreDraft,
    StationStoreDraft,
    StationStoreDraft,
  ];
}

/** Creation options for adding a {@link MiningMachine} via {@link FactoryDraft.add}. */
export interface MiningMachineInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.MiningMachine;
}

/** Read-only mining machine with one conveyor belt output port and power consumption. */
export interface MiningMachine extends UprightBuilding, HasPorts, CanConsumePower {
  readonly kind: typeof BuildingKind.MiningMachine;
  readonly itemId: typeof ItemId.MiningMachine;
  readonly ports: readonly [Port];
  resolveMiningArea(): CircularSector;
}

/** Creation options for adding a {@link WaterPump} via {@link FactoryDraft.add}. */
export interface WaterPumpInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.WaterPump;
}

/** Read-only water pump with one conveyor belt output port and power consumption. */
export interface WaterPump extends UprightBuilding, HasPorts, CanConsumePower {
  readonly kind: typeof BuildingKind.WaterPump;
  readonly itemId: typeof ItemId.WaterPump;
  readonly ports: readonly [Port];
  resolveWaterIntakes(): readonly Vector3[];
}

/** Creation options for adding an {@link OilExtractor} via {@link FactoryDraft.add}. */
export interface OilExtractorInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.OilExtractor;
}

/** Read-only oil extractor with one conveyor belt output port and power consumption. */
export interface OilExtractor extends UprightBuilding, HasPorts, CanConsumePower {
  readonly kind: typeof BuildingKind.OilExtractor;
  readonly itemId: typeof ItemId.OilExtractor;
  readonly ports: readonly [Port];
}

/** Creation options for adding an {@link AdvancedMiningMachine} via {@link FactoryDraft.add}. */
export interface AdvancedMiningMachineInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.AdvancedMiningMachine;
}

/** Read-only advanced mining machine with nine belt output ports and a single built-in drone-supply buffer. */
export interface AdvancedMiningMachine extends UprightBuilding, HasPorts, CanConsumePower {
  readonly kind: typeof BuildingKind.AdvancedMiningMachine;
  readonly itemId: typeof ItemId.AdvancedMiningMachine;
  readonly ports: readonly [Port, Port, Port, Port, Port, Port, Port, Port, Port];
  readonly miningSpeed: number;
  readonly outputStackSize: number | undefined;
  readonly localMode: typeof TransportMode.Storage | typeof TransportMode.Supply;
  readonly storage: Omit<StationStore, "itemId">;
  resolveMiningArea(): OrientedRect;
}

/** Mutable {@link AdvancedMiningMachine} handle valid only inside an active `editFactory` session. */
export interface AdvancedMiningMachineDraft extends Omit<AdvancedMiningMachine, "storage"> {
  miningSpeed: number;
  outputStackSize: number | undefined;
  localMode: typeof TransportMode.Storage | typeof TransportMode.Supply;
  readonly storage: Omit<StationStoreDraft, "itemId">;
}

/** Creation options for adding an {@link EMRailEjector} via {@link FactoryDraft.add}. */
export interface EMRailEjectorInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.EMRailEjector;
}

/** Read-only EM-Rail Ejector with four sorter slots and Dyson swarm orbit targeting configuration. */
export interface EMRailEjector extends UprightBuilding, HasSlots, CanConsumePower {
  readonly kind: typeof BuildingKind.EMRailEjector;
  readonly itemId: typeof ItemId.EMRailEjector;
  readonly slots: readonly [Slot, Slot, Slot, Slot];
  readonly orbitId: number | undefined;
  readonly autoOrbit: boolean;
  readonly sandboxBoost: boolean;
}

/** Mutable {@link EMRailEjector} handle valid only inside an active `editFactory` session. */
export interface EMRailEjectorDraft extends EMRailEjector {
  orbitId: number | undefined;
  autoOrbit: boolean;
  sandboxBoost: boolean;
}

/** Creation options for adding a {@link VerticalLaunchingSilo} via {@link FactoryDraft.add}. */
export interface VerticalLaunchingSiloInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.VerticalLaunchingSilo;
}

/** Read-only vertical launching silo with three sorter slots and power consumption. */
export interface VerticalLaunchingSilo extends UprightBuilding, HasSlots, CanConsumePower {
  readonly kind: typeof BuildingKind.VerticalLaunchingSilo;
  readonly itemId: typeof ItemId.VerticalLaunchingSilo;
  readonly slots: readonly [Slot, Slot, Slot];
  readonly sandboxBoost: boolean;
}

/** Mutable {@link VerticalLaunchingSilo} handle valid only inside an active `editFactory` session. */
export interface VerticalLaunchingSiloDraft extends VerticalLaunchingSilo {
  sandboxBoost: boolean;
}

/** Creation options for adding an {@link AutomaticPiler} via {@link FactoryDraft.add}. */
export interface AutomaticPilerInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.AutomaticPiler;
}

/** Read-only automatic piler with two belt ports, vertical stacking, and power consumption. */
export interface AutomaticPiler extends UprightBuilding, HasPorts, CanStack, CanConsumePower {
  readonly kind: typeof BuildingKind.AutomaticPiler;
  readonly itemId: typeof ItemId.AutomaticPiler;
  readonly ports: readonly [Port, Port];
  readonly stackBottom: AutomaticPiler | undefined;
  readonly stackTop: AutomaticPiler | undefined;
}

/** Delivery mode between a {@link LogisticsDistributor} and the player's Icarus inventory. */
export const PlayerDeliveryMode = Object.freeze({
  Disabled: 0,
  Recycle: 1,
  Both: 2,
  Supply: 3,
} as const);

/** Union of valid {@link PlayerDeliveryMode} values. */
export type PlayerDeliveryMode = (typeof PlayerDeliveryMode)[keyof typeof PlayerDeliveryMode];

/** Delivery mode between a {@link LogisticsDistributor} and other distributors on the same planet. */
export const DistributorDeliveryMode = Object.freeze({
  Disabled: 0,
  Supply: 1,
  Demand: 2,
} as const);

/** Union of valid {@link DistributorDeliveryMode} values. */
export type DistributorDeliveryMode =
  (typeof DistributorDeliveryMode)[keyof typeof DistributorDeliveryMode];

/** Creation options for adding a {@link LogisticsDistributor} via {@link FactoryDraft.add}. */
export interface LogisticsDistributorInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.LogisticsDistributor;
}

/** Read-only logistics distributor mounted on a top-layer storage depot. */
export interface LogisticsDistributor
  extends UprightBuilding,
    CanStack,
    CanConsumePower,
    CanCharge {
  readonly kind: typeof BuildingKind.LogisticsDistributor;
  readonly itemId: typeof ItemId.LogisticsDistributor;
  readonly stackBottom: DepotMkI | DepotMkII | undefined;
  readonly stackTop: undefined;
  readonly filterId: ItemId | undefined;
  readonly playerMode: PlayerDeliveryMode;
  readonly distributorMode: DistributorDeliveryMode;
  readonly recycleAll: boolean;
  readonly botAutoReplenish: boolean;
}

/** Mutable {@link LogisticsDistributor} handle valid only inside an active `editFactory` session. */
export interface LogisticsDistributorDraft
  extends Omit<LogisticsDistributor, keyof CanCharge>,
    CanChargeDraft {
  filterId: ItemId | undefined;
  playerMode: PlayerDeliveryMode;
  distributorMode: DistributorDeliveryMode;
  recycleAll: boolean;
  botAutoReplenish: boolean;
}

/** Target engagement priority for a turret altitude layer. */
export const TurretTargetPriority = Object.freeze({
  Disabled: 0,
  Low: 1,
  Normal: 2,
  High: 3,
} as const);

/** Union of valid {@link TurretTargetPriority} values. */
export type TurretTargetPriority = (typeof TurretTargetPriority)[keyof typeof TurretTargetPriority];

/** Read-only capability for turret buildings that can be assigned to a turret group. */
export interface CanJoinTurretGroup {
  readonly group: number | undefined;
}

/** Mutable capability for turret buildings that can be assigned to a turret group inside an active `editFactory` session. */
export interface CanJoinTurretGroupDraft extends CanJoinTurretGroup {
  group: number | undefined;
}

/** Read-only capability for turrets that can target ground enemies. */
export interface CanTargetGround {
  readonly groundPriority: TurretTargetPriority;
}

/** Mutable capability for turrets that can target ground enemies inside an active `editFactory` session. */
export interface CanTargetGroundDraft extends CanTargetGround {
  groundPriority: TurretTargetPriority;
}

/** Read-only capability for turrets that can target low-altitude air enemies. */
export interface CanTargetLowAir {
  readonly lowAirPriority: TurretTargetPriority;
}

/** Mutable capability for turrets that can target low-altitude air enemies inside an active `editFactory` session. */
export interface CanTargetLowAirDraft extends CanTargetLowAir {
  lowAirPriority: TurretTargetPriority;
}

/** Read-only capability for turrets that can target high-altitude air enemies. */
export interface CanTargetHighAir {
  readonly highAirPriority: TurretTargetPriority;
}

/** Mutable capability for turrets that can target high-altitude air enemies inside an active `editFactory` session. */
export interface CanTargetHighAirDraft extends CanTargetHighAir {
  highAirPriority: TurretTargetPriority;
}

/** Read-only capability for turrets that can target space enemies. */
export interface CanTargetSpace {
  readonly spacePriority: TurretTargetPriority;
}

/** Mutable capability for turrets that can target space enemies inside an active `editFactory` session. */
export interface CanTargetSpaceDraft extends CanTargetSpace {
  spacePriority: TurretTargetPriority;
}

/** Capability for ammo-consuming turrets that automatically load ammunition from an underlying conveyor belt. */
export interface CanLoadAmmo {
  resolveAmmoBelt(): ConveyorBelt | undefined;
}

/** Discriminated union of all turret buildings. */
export type Turret = Extract<AnyBuilding, CanJoinTurretGroup>;

/** Discriminated union of all belt-fed ammo-loading turret buildings. */
export type AmmoTurret = Extract<AnyBuilding, CanLoadAmmo>;

/** Creation options for adding a {@link GaussTurret} via {@link FactoryDraft.add}. */
export interface GaussTurretInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.GaussTurret;
}

/** Read-only Gauss Turret. */
export interface GaussTurret
  extends UprightBuilding,
    CanConsumePower,
    CanJoinTurretGroup,
    CanTargetGround,
    CanTargetLowAir,
    CanLoadAmmo {
  readonly kind: typeof BuildingKind.GaussTurret;
  readonly itemId: typeof ItemId.GaussTurret;
}

/** Mutable {@link GaussTurret} handle. */
export interface GaussTurretDraft
  extends Omit<
      GaussTurret,
      keyof CanJoinTurretGroup | keyof CanTargetGround | keyof CanTargetLowAir
    >,
    CanJoinTurretGroupDraft,
    CanTargetGroundDraft,
    CanTargetLowAirDraft {}

/** Creation options for adding a {@link LaserTurret} via {@link FactoryDraft.add}. */
export interface LaserTurretInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.LaserTurret;
}

/** Read-only Laser Turret. */
export interface LaserTurret
  extends UprightBuilding,
    CanConsumePower,
    CanJoinTurretGroup,
    CanTargetGround,
    CanTargetLowAir {
  readonly kind: typeof BuildingKind.LaserTurret;
  readonly itemId: typeof ItemId.LaserTurret;
}

/** Mutable {@link LaserTurret} handle. */
export interface LaserTurretDraft
  extends Omit<
      LaserTurret,
      keyof CanJoinTurretGroup | keyof CanTargetGround | keyof CanTargetLowAir
    >,
    CanJoinTurretGroupDraft,
    CanTargetGroundDraft,
    CanTargetLowAirDraft {}

/** Creation options for adding an {@link ImplosionCannon} via {@link FactoryDraft.add}. */
export interface ImplosionCannonInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.ImplosionCannon;
}

/** Read-only Implosion Cannon. */
export interface ImplosionCannon
  extends UprightBuilding,
    CanConsumePower,
    CanJoinTurretGroup,
    CanTargetGround,
    CanTargetLowAir,
    CanLoadAmmo {
  readonly kind: typeof BuildingKind.ImplosionCannon;
  readonly itemId: typeof ItemId.ImplosionCannon;
}

/** Mutable {@link ImplosionCannon} handle. */
export interface ImplosionCannonDraft
  extends Omit<
      ImplosionCannon,
      keyof CanJoinTurretGroup | keyof CanTargetGround | keyof CanTargetLowAir
    >,
    CanJoinTurretGroupDraft,
    CanTargetGroundDraft,
    CanTargetLowAirDraft {}

/** Creation options for adding a {@link PlasmaTurret} via {@link FactoryDraft.add}. */
export interface PlasmaTurretInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.PlasmaTurret;
}

/** Read-only long-range Plasma Turret. */
export interface PlasmaTurret
  extends UprightBuilding,
    CanConsumePower,
    CanJoinTurretGroup,
    CanTargetHighAir,
    CanTargetSpace,
    CanLoadAmmo {
  readonly kind: typeof BuildingKind.PlasmaTurret;
  readonly itemId: typeof ItemId.PlasmaTurret;
}

/** Mutable {@link PlasmaTurret} handle. */
export interface PlasmaTurretDraft
  extends Omit<
      PlasmaTurret,
      keyof CanJoinTurretGroup | keyof CanTargetHighAir | keyof CanTargetSpace
    >,
    CanJoinTurretGroupDraft,
    CanTargetHighAirDraft,
    CanTargetSpaceDraft {}

/** Creation options for adding a {@link MissileTurret} via {@link FactoryDraft.add}. */
export interface MissileTurretInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.MissileTurret;
}

/** Read-only Missile Turret. */
export interface MissileTurret
  extends UprightBuilding,
    CanConsumePower,
    CanJoinTurretGroup,
    CanTargetGround,
    CanTargetLowAir,
    CanTargetHighAir,
    CanTargetSpace,
    CanLoadAmmo {
  readonly kind: typeof BuildingKind.MissileTurret;
  readonly itemId: typeof ItemId.MissileTurret;
}

/** Mutable {@link MissileTurret} handle. */
export interface MissileTurretDraft
  extends Omit<
      MissileTurret,
      | keyof CanJoinTurretGroup
      | keyof CanTargetGround
      | keyof CanTargetLowAir
      | keyof CanTargetHighAir
      | keyof CanTargetSpace
    >,
    CanJoinTurretGroupDraft,
    CanTargetGroundDraft,
    CanTargetLowAirDraft,
    CanTargetHighAirDraft,
    CanTargetSpaceDraft {}

/** Creation options for adding a {@link JammerTower} via {@link FactoryDraft.add}. */
export interface JammerTowerInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.JammerTower;
}

/** Read-only Jammer Tower. */
export interface JammerTower
  extends UprightBuilding,
    CanConsumePower,
    CanJoinTurretGroup,
    CanTargetGround,
    CanTargetLowAir,
    CanLoadAmmo {
  readonly kind: typeof BuildingKind.JammerTower;
  readonly itemId: typeof ItemId.JammerTower;
  readonly phaseShift: number;
}

/** Mutable {@link JammerTower} handle. */
export interface JammerTowerDraft
  extends Omit<
      JammerTower,
      keyof CanJoinTurretGroup | keyof CanTargetGround | keyof CanTargetLowAir
    >,
    CanJoinTurretGroupDraft,
    CanTargetGroundDraft,
    CanTargetLowAirDraft {
  phaseShift: number;
}

/** Creation options for adding an {@link SRPlasmaTurret} via {@link FactoryDraft.add}. */
export interface SRPlasmaTurretInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.SRPlasmaTurret;
}

/** Read-only Short-Range Plasma Turret. */
export interface SRPlasmaTurret
  extends UprightBuilding,
    CanConsumePower,
    CanJoinTurretGroup,
    CanTargetGround,
    CanTargetLowAir,
    CanLoadAmmo {
  readonly kind: typeof BuildingKind.SRPlasmaTurret;
  readonly itemId: typeof ItemId.SRPlasmaTurret;
}

/** Mutable {@link SRPlasmaTurret} handle. */
export interface SRPlasmaTurretDraft
  extends Omit<
      SRPlasmaTurret,
      keyof CanJoinTurretGroup | keyof CanTargetGround | keyof CanTargetLowAir
    >,
    CanJoinTurretGroupDraft,
    CanTargetGroundDraft,
    CanTargetLowAirDraft {}

/** Creation options for adding a {@link SignalTower} via {@link FactoryDraft.add}. */
export interface SignalTowerInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.SignalTower;
}

/** Read-only Signal Tower. */
export interface SignalTower extends UprightBuilding, CanSupplyPower {
  readonly kind: typeof BuildingKind.SignalTower;
  readonly itemId: typeof ItemId.SignalTower;
}

/** Creation options for adding a {@link PlanetaryShieldGenerator} via {@link FactoryDraft.add}. */
export interface PlanetaryShieldGeneratorInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.PlanetaryShieldGenerator;
}

/** Read-only Planetary Shield Generator. */
export interface PlanetaryShieldGenerator extends UprightBuilding, CanConsumePower {
  readonly kind: typeof BuildingKind.PlanetaryShieldGenerator;
  readonly itemId: typeof ItemId.PlanetaryShieldGenerator;
}

/** Construction drone task priority mode for a {@link BattlefieldAnalysisBase}. */
export const ConstructionDronePriority = Object.freeze({
  Balanced: 0,
  Construct: 1,
  Repair: 2,
} as const);

/** Union of valid {@link ConstructionDronePriority} values. */
export type ConstructionDronePriority =
  (typeof ConstructionDronePriority)[keyof typeof ConstructionDronePriority];

/** Creation options for adding a {@link BattlefieldAnalysisBase} via {@link FactoryDraft.add}. */
export interface BattlefieldAnalysisBaseInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.BattlefieldAnalysisBase;
}

/** Read-only Battlefield Analysis Base. */
export interface BattlefieldAnalysisBase
  extends UprightBuilding,
    HasSlots,
    CanStack,
    CanGridStore,
    CanConsumePower,
    CanCharge {
  readonly kind: typeof BuildingKind.BattlefieldAnalysisBase;
  readonly itemId: typeof ItemId.BattlefieldAnalysisBase;
  readonly slots: readonly [Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot];
  readonly stackBottom: undefined;
  readonly stackTop: DepotMkII | undefined;
  readonly autoPick: boolean;
  readonly autoReconstruct: boolean;
  readonly constructionDroneEnabled: boolean;
  readonly constructionDronePriority: ConstructionDronePriority;
  readonly combatDroneEnabled: boolean;
  readonly combatDroneAutoReplenish: boolean;
  readonly combatDroneIds: readonly (GroundCombatDroneItemId | undefined)[];
}

/** Mutable {@link BattlefieldAnalysisBase} handle. */
export interface BattlefieldAnalysisBaseDraft
  extends Omit<BattlefieldAnalysisBase, keyof CanGridStore | keyof CanCharge>,
    CanGridStoreDraft,
    CanChargeDraft {
  autoPick: boolean;
  autoReconstruct: boolean;
  constructionDroneEnabled: boolean;
  constructionDronePriority: ConstructionDronePriority;
  combatDroneEnabled: boolean;
  combatDroneAutoReplenish: boolean;
  readonly combatDroneIds: FixedArrayDraft<GroundCombatDroneItemId | undefined>;
}

/** Visibility scope of a {@link HoloBeacon} marker (setting `None` also puts the beacon offline). */
export const HoloBeaconVisibility = Object.freeze({
  None: 0,
  InSight: 1,
  LocalPlanet: 2,
  LocalStar: 3,
  EntireCluster: 4,
} as const);

/** Union of holo beacon visibility scopes. */
export type HoloBeaconVisibility = (typeof HoloBeaconVisibility)[keyof typeof HoloBeaconVisibility];

/** Detail level displayed by a {@link HoloBeacon} marker. */
export const HoloBeaconDetailLevel = Object.freeze({
  None: 0,
  BriefInfo: 1,
  Header: 2,
  DetailedInfo: 3,
} as const);

/** Union of holo beacon detail levels. */
export type HoloBeaconDetailLevel =
  (typeof HoloBeaconDetailLevel)[keyof typeof HoloBeaconDetailLevel];

/** Creation options for adding a {@link HoloBeacon} via {@link FactoryDraft.add}. */
export interface HoloBeaconInitOptions extends UprightBuildingInitOptions {
  readonly itemId: typeof ItemId.HoloBeacon;
}

/** Read-only holo beacon that projects customizable signage, notes, and optional Dark Fog relay attraction. */
export interface HoloBeacon extends UprightBuilding, CanConsumePower {
  readonly kind: typeof BuildingKind.HoloBeacon;
  readonly itemId: typeof ItemId.HoloBeacon;
  readonly color: number;
  readonly height: number;
  readonly radius: number;
  readonly visibility: HoloBeaconVisibility;
  readonly detailLevel: HoloBeaconDetailLevel;
  readonly iconId: SignalIconId | undefined;
  readonly digitalSignalChannel: number;
  readonly attractDarkFogRelay: boolean;
  readonly word: string;
  readonly tags: readonly string[];
  readonly name: string;
  readonly comment: string;
  readonly commentColors: readonly (number | undefined)[];
}

/** Mutable {@link HoloBeacon} handle. */
export interface HoloBeaconDraft extends HoloBeacon {
  color: number;
  height: number;
  radius: number;
  visibility: HoloBeaconVisibility;
  detailLevel: HoloBeaconDetailLevel;
  iconId: SignalIconId | undefined;
  digitalSignalChannel: number;
  attractDarkFogRelay: boolean;
  word: string;
  tags: readonly string[];
  name: string;
  comment: string;
  commentColors: readonly (number | undefined)[];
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

/** Discriminated union of all 48 concrete building handles returned inside {@link FactoryDraft}. */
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

/**
 * Planetary placement options for merging or diagnosing a `source` factory view onto a `target`.
 *
 * Equal `origin` and `anchor` with `yaw = 0` acts as an identity copy. Cross-latitude placements
 * rescale single-zone local longitude pitch via `(anchor.x + rx * dstStepX, anchor.y + ry)` (or
 * keep multi-zone layouts in equatorial units via `(anchor.x + rx * xScale, anchor.y + ry)`),
 * wrap longitudes into `[0, 1000)`, and re-snap facility slots on the sphere. Pivoting around
 * the same exact pole (`±250`) performs a rigid 3D spin around the planet's polar axis, and
 * entities landing on an exact pole receive basis yaw compensation so world orientations stay
 * aligned with surrounding meridians.
 */
export interface FactoryMergeOptions {
  /** Pivot origin in `source` planetary coordinates (defaults to `{ x: 0, y: 0, z: 0 }`). */
  readonly origin?: Vector3;
  /** Destination anchor in `target` planetary coordinates (defaults to `{ x: 0, y: 0, z: 0 }`). */
  readonly anchor?: Vector3;
  /** Clockwise horizontal yaw around the local surface normal in degrees (defaults to `0`). */
  readonly yaw?: number;
}

/** Structured result returned by {@link FactoryDraft.merge}. */
export interface FactoryMergeResult {
  readonly buildings: ReadonlyMap<number, AnyBuildingDraft>;
}

/** Read-only building domain collection exposed on {@link FactoryView}. */
export interface BuildingCollection extends Iterable<AnyBuilding> {
  readonly size: number;
  get(id: number): AnyBuilding | undefined;
  has(id: number): boolean;
  [Symbol.iterator](): IterableIterator<AnyBuilding>;
}

/** Root-level read-only building domain collection exposed on {@link Factory}. */
export interface FactoryBuildingCollection extends BuildingCollection {
  readonly columns: BuildingColumns;
}

/** Scoped mutable building domain collection exposed on {@link FactoryDraft} inside `editFactory`. */
export interface BuildingDraftCollection extends BuildingCollection {
  get(id: number): AnyBuildingDraft | undefined;
  [Symbol.iterator](): IterableIterator<AnyBuildingDraft>;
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
  add(options: WindTurbineInitOptions): WindTurbine;
  add(options: ThermalPowerPlantInitOptions): ThermalPowerPlant;
  add(options: SolarPanelInitOptions): SolarPanel;
  add(options: AccumulatorInitOptions): Accumulator;
  add(options: RayReceiverInitOptions): RayReceiverDraft;
  add(options: EnergyExchangerInitOptions): EnergyExchangerDraft;
  add(options: ArtificialStarInitOptions): ArtificialStarDraft;
  add(options: MiniFusionPowerPlantInitOptions): MiniFusionPowerPlant;
  add(options: GeothermalPowerStationInitOptions): GeothermalPowerStation;
  add(options: DepotMkIInitOptions): DepotMkIDraft;
  add(options: DepotMkIIInitOptions): DepotMkIIDraft;
  add(options: StorageTankInitOptions): StorageTankDraft;
  add(options: PlanetaryLogisticsStationInitOptions): PlanetaryLogisticsStationDraft;
  add(options: InterstellarLogisticsStationInitOptions): InterstellarLogisticsStationDraft;
  add(options: MiningMachineInitOptions): MiningMachine;
  add(options: WaterPumpInitOptions): WaterPump;
  add(options: OilExtractorInitOptions): OilExtractor;
  add(options: AdvancedMiningMachineInitOptions): AdvancedMiningMachineDraft;
  add(options: EMRailEjectorInitOptions): EMRailEjectorDraft;
  add(options: VerticalLaunchingSiloInitOptions): VerticalLaunchingSiloDraft;
  add(options: AutomaticPilerInitOptions): AutomaticPiler;
  add(options: LogisticsDistributorInitOptions): LogisticsDistributorDraft;
  add(options: GaussTurretInitOptions): GaussTurretDraft;
  add(options: LaserTurretInitOptions): LaserTurretDraft;
  add(options: ImplosionCannonInitOptions): ImplosionCannonDraft;
  add(options: PlasmaTurretInitOptions): PlasmaTurretDraft;
  add(options: MissileTurretInitOptions): MissileTurretDraft;
  add(options: JammerTowerInitOptions): JammerTowerDraft;
  add(options: SignalTowerInitOptions): SignalTower;
  add(options: PlanetaryShieldGeneratorInitOptions): PlanetaryShieldGenerator;
  add(options: BattlefieldAnalysisBaseInitOptions): BattlefieldAnalysisBaseDraft;
  add(options: SRPlasmaTurretInitOptions): SRPlasmaTurretDraft;
  add(options: HoloBeaconInitOptions): HoloBeaconDraft;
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
  reverse(target: ConveyorBelt | Sorter): void;
  stack(top: Splitter, bottom: Splitter): void;
  stack(top: Lab, bottom: Lab): void;
  stack(top: DepotMkI, bottom: DepotMkI | Splitter): void;
  stack(top: DepotMkII, bottom: DepotMkII | BattlefieldAnalysisBase): void;
  stack(top: StorageTank, bottom: StorageTank): void;
  stack(top: AutomaticPiler, bottom: AutomaticPiler): void;
  stack(top: SprayCoater, bottom: SprayCoater): void;
  stack(top: LogisticsDistributor, bottom: DepotMkI | DepotMkII): void;
  unstack(building: CanStack): void;
}

/** Scoped mutable editing session passed to `editFactory`. */
export interface FactoryDraft {
  readonly buildings: BuildingDraftCollection;
  merge(source: FactoryView, options?: FactoryMergeOptions): FactoryMergeResult;
}

/** Read-only logical view over a full {@link Factory} or a zero-copy ROI subset created via `filterFactory`. */
export interface FactoryView {
  readonly buildings: BuildingCollection;
}

/** Read-only factory container backed by dense Structure-of-Arrays (SoA) storage. */
export interface Factory extends FactoryView {
  readonly buildings: FactoryBuildingCollection;
}

/** Derived centerline geometry and discrete cargo step layout for a single {@link ConveyorBelt} segment. */
export interface ConveyorBeltPath {
  readonly curves: readonly CubicBezier3[];
  readonly pivotIndex: number;
  readonly stepCount: number;
  readonly steps: readonly Pose[];
}

/** Derived transfer speed of a {@link Sorter} computed from its tier and grid span. */
export type SorterSpeed =
  | {
      readonly mode: "roundTrip";
      readonly rate: number;
    }
  | {
      readonly mode: "item";
      readonly rate: number;
    };

/** Options for creating a {@link FactoryHistory} tracker bound to a {@link Factory}. */
export interface HistoryOptions {
  readonly maxSteps?: number;
  readonly maxBytes?: number;
}

/** Read-only metadata describing a single recorded edit step in a {@link FactoryHistory}. */
export interface HistoryStep {
  readonly id: number;
  readonly byteLength: number;
}

/** Attached undo/redo history tracker bound to a {@link Factory}. */
export interface FactoryHistory {
  readonly factory: Factory;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly steps: readonly HistoryStep[];
  readonly cursor: number;
  readonly byteLength: number;
  readonly disposed: boolean;
  undo(): boolean;
  redo(): boolean;
  clear(): void;
  dispose(): void;
}

/** Machine-readable diagnostic codes emitted by DSP blueprint-paste rule diagnostics. */
export const DiagnosticCode = Object.freeze({
  COLLIDE: "COLLIDE",
  BELT_OVERLAP: "BELT_OVERLAP",
  SORTER_OVERLAP: "SORTER_OVERLAP",
  SORTER_BURIED: "SORTER_BURIED",
  NEED_GROUND: "NEED_GROUND",
  NEED_DEPOT: "NEED_DEPOT",
  STACK_LIMIT: "STACK_LIMIT",
  OUT_OF_HEIGHT: "OUT_OF_HEIGHT",
  /** Building north-south position lies outside buildable planetary latitude rows (`[-250, +250]`). */
  OUT_OF_LATITUDE_BOUNDS: "OUT_OF_LATITUDE_BOUNDS",
  OUT_OF_LONGITUDE_BOUNDS: "OUT_OF_LONGITUDE_BOUNDS",
  BLUEPRINT_AREA_CROSS_TROPIC: "BLUEPRINT_AREA_CROSS_TROPIC",
  BLUEPRINT_AREA_NOT_ENOUGH_SPACE: "BLUEPRINT_AREA_NOT_ENOUGH_SPACE",
  BLUEPRINT_NOT_ALIGN_TROPIC_ANCHOR: "BLUEPRINT_NOT_ALIGN_TROPIC_ANCHOR",
  BLUEPRINT_WRONG_TROPIC_RATIO: "BLUEPRINT_WRONG_TROPIC_RATIO",
  PORT_OCCUPIED: "PORT_OCCUPIED",
  PORT_CONFLICT: "PORT_CONFLICT",
  SLOT_OCCUPIED: "SLOT_OCCUPIED",
  SORTER_TOO_CLOSE: "SORTER_TOO_CLOSE",
  SORTER_TOO_FAR: "SORTER_TOO_FAR",
  SORTER_TOO_SKEW: "SORTER_TOO_SKEW",
  SORTER_BELT_TOO_FAR: "SORTER_BELT_TOO_FAR",
  STATION_TOO_CLOSE: "STATION_TOO_CLOSE",
  ADVANCED_MINER_TOO_CLOSE: "ADVANCED_MINER_TOO_CLOSE",
  EJECTOR_TOO_CLOSE: "EJECTOR_TOO_CLOSE",
  EJECTOR_BLOCKED: "EJECTOR_BLOCKED",
  POWER_TOO_CLOSE: "POWER_TOO_CLOSE",
  WIND_TOO_CLOSE: "WIND_TOO_CLOSE",
  GEOTHERMAL_TOO_CLOSE: "GEOTHERMAL_TOO_CLOSE",
  PLASMA_TOO_CLOSE: "PLASMA_TOO_CLOSE",
  SHIELD_TOO_CLOSE: "SHIELD_TOO_CLOSE",
  BATTLE_BASE_TOO_CLOSE: "BATTLE_BASE_TOO_CLOSE",
  EXCEEDED_MAXIMUM: "EXCEEDED_MAXIMUM",
} as const);

/** Discriminated string literal union of all {@link DiagnosticCode} values. */
export type DiagnosticCode = (typeof DiagnosticCode)[keyof typeof DiagnosticCode];

/** Structured reference to a building, port, or slot involved in a diagnostic. */
export type DiagnosticRef =
  | {
      readonly kind: "building";
      readonly buildingId: number;
    }
  | {
      readonly kind: "port";
      readonly buildingId: number;
      readonly portIndex: number;
    }
  | {
      readonly kind: "slot";
      readonly buildingId: number;
      readonly slotIndex: number;
    };

/** Structured diagnostic issue reported by `diagnoseFactory`. */
export interface Diagnostic {
  readonly code: DiagnosticCode;
  readonly refs: readonly DiagnosticRef[];
}

/** Structured two-factory diagnostic issue reported by `diagnoseMerge`. */
export interface MergeDiagnostic {
  readonly code: DiagnosticCode;
  readonly source: readonly DiagnosticRef[];
  readonly target: readonly DiagnosticRef[];
}
