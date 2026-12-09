import type { Vector3 } from "../geometry.js";
import type { ItemId } from "../items.js";
import type { RecipeId } from "../recipes.js";
import type {
  AssemblingMachine,
  AssemblingMachineAddOptions,
  AssemblingMachineDraft,
} from "./assembling-machine.js";
import type {
  ChemicalPlant,
  ChemicalPlantAddOptions,
  ChemicalPlantDraft,
} from "./chemical-plant.js";
import type { ConveyorBelt, ConveyorBeltAddOptions, ConveyorBeltDraft } from "./conveyor-belt.js";
import type { DepotMkI, DepotMkIAddOptions, DepotMkIDraft } from "./depot-mk-i.js";
import type { DepotMkII, DepotMkIIAddOptions, DepotMkIIDraft } from "./depot-mk-ii.js";
import type { Fractionator, FractionatorAddOptions } from "./fractionator.js";
import type { Lab, LabAddOptions, LabDraft } from "./lab.js";
import type {
  MiniatureParticleCollider,
  MiniatureParticleColliderAddOptions,
  MiniatureParticleColliderDraft,
} from "./miniature-particle-collider.js";
import type { OilRefinery, OilRefineryAddOptions, OilRefineryDraft } from "./oil-refinery.js";
import type { SatelliteSubstation, SatelliteSubstationAddOptions } from "./satellite-substation.js";
import type { Smelter, SmelterAddOptions, SmelterDraft } from "./smelter.js";
import type { Sorter, SorterAddOptions, SorterDraft } from "./sorter.js";
import type { Splitter, SplitterAddOptions, SplitterDraft } from "./splitter.js";
import type { SprayCoater, SprayCoaterAddOptions } from "./spray-coater.js";
import type { StorageTank, StorageTankAddOptions, StorageTankDraft } from "./storage-tank.js";
import type { TeslaTower, TeslaTowerAddOptions } from "./tesla-tower.js";
import type {
  TrafficMonitor,
  TrafficMonitorAddOptions,
  TrafficMonitorDraft,
} from "./traffic-monitor.js";
import type { WirelessPowerTower, WirelessPowerTowerAddOptions } from "./wireless-power-tower.js";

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
  readonly DepotMkI: "DepotMkI";
  readonly DepotMkII: "DepotMkII";
  readonly StorageTank: "StorageTank";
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

/** Capability for single-pose upright buildings placed at a grid coordinate with horizontal yaw (`float32`). */
export interface CanPlace {
  /** Building position in factory grid coordinates. */
  readonly position: Vector3;
  /** Horizontal yaw angle around the vertical axis in degrees. */
  readonly yaw: number;
}

/** Shared placement creation options for {@link CanPlace} buildings (`yaw` defaults to `0`). */
export interface PlacementAddOptions {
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

  /**
   * Sets or clears the item filter for an individual inventory cell.
   *
   * @param index - Zero-based inventory cell index in `0..filterIds.length - 1`.
   * @param filterId - Item filter identifier, or `undefined` to clear.
   */
  setFilter(index: number, filterId: ItemId | undefined): void;
}

/** Read-only capability for power distribution nodes forming the factory power grid. */
export interface CanPower {
  /** Power nodes directly linked to this building based on connection distance. */
  readonly connectedNodes: readonly (AnyBuilding & CanPower)[];
  /** Power-consuming buildings whose power reception point lies within this building's coverage radius. */
  readonly coveredBuildings: readonly AnyBuilding[];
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

/**
 * Discriminated union of all 18 concrete building handles returned inside {@link FactoryDraft},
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
  | DepotMkIDraft
  | DepotMkIIDraft
  | StorageTankDraft;

/** Union of all 30 supported building item identifiers in the factory model. */
export type BuildingItemId =
  | typeof ItemId.ConveyorBeltMkI
  | typeof ItemId.ConveyorBeltMkII
  | typeof ItemId.ConveyorBeltMkIII
  | typeof ItemId.SorterMkI
  | typeof ItemId.SorterMkII
  | typeof ItemId.SorterMkIII
  | typeof ItemId.PileSorter
  | typeof ItemId.Splitter
  | typeof ItemId.TrafficMonitor
  | typeof ItemId.DepotMkI
  | typeof ItemId.DepotMkII
  | typeof ItemId.StorageTank
  | typeof ItemId.TeslaTower
  | typeof ItemId.WirelessPowerTower
  | typeof ItemId.SatelliteSubstation
  | typeof ItemId.ArcSmelter
  | typeof ItemId.AssemblingMachineMkI
  | typeof ItemId.AssemblingMachineMkII
  | typeof ItemId.AssemblingMachineMkIII
  | typeof ItemId.OilRefinery
  | typeof ItemId.ChemicalPlant
  | typeof ItemId.MiniatureParticleCollider
  | typeof ItemId.SprayCoater
  | typeof ItemId.Fractionator
  | typeof ItemId.PlaneSmelter
  | typeof ItemId.QuantumChemicalPlant
  | typeof ItemId.ReComposingAssembler
  | typeof ItemId.NegentropySmelter
  | typeof ItemId.MatrixLab
  | typeof ItemId.SelfEvolutionLab;

/** Discriminated union of all 18 building creation option objects keyed by `itemId`. */
export type BuildingAddOptions =
  | ConveyorBeltAddOptions
  | SorterAddOptions
  | SplitterAddOptions
  | TrafficMonitorAddOptions
  | SprayCoaterAddOptions
  | FractionatorAddOptions
  | AssemblingMachineAddOptions
  | SmelterAddOptions
  | ChemicalPlantAddOptions
  | OilRefineryAddOptions
  | MiniatureParticleColliderAddOptions
  | LabAddOptions
  | TeslaTowerAddOptions
  | WirelessPowerTowerAddOptions
  | SatelliteSubstationAddOptions
  | DepotMkIAddOptions
  | DepotMkIIAddOptions
  | StorageTankAddOptions;
