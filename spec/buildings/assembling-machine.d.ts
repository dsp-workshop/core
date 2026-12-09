import type { ItemId } from "../items.js";
import type { RecipeId } from "../recipes.js";
import type {
  BuildingKind,
  CanProduce,
  CanProduceDraft,
  HasSlots,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "./building.js";

/** Assembling machine item identifiers supporting in-place model upgrades. */
export type AssemblingMachineItemId =
  | typeof ItemId.AssemblingMachineMkI
  | typeof ItemId.AssemblingMachineMkII
  | typeof ItemId.AssemblingMachineMkIII
  | typeof ItemId.ReComposingAssembler;

/** Union of assembling machine recipe identifiers. */
export type AssemblingMachineRecipeId =
  | typeof RecipeId.Gear
  | typeof RecipeId.MagneticCoil
  | typeof RecipeId.TeslaTower
  | typeof RecipeId.Prism
  | typeof RecipeId.PlasmaExciter
  | typeof RecipeId.WirelessPowerTower
  | typeof RecipeId.HydrogenFuelRod
  | typeof RecipeId.Thruster
  | typeof RecipeId.ReinforcedThruster
  | typeof RecipeId.TitaniumCrystal
  | typeof RecipeId.PlaneFilter
  | typeof RecipeId.AnnihilationConstraintSphere
  | typeof RecipeId.CircuitBoard
  | typeof RecipeId.Processor
  | typeof RecipeId.QuantumChip
  | typeof RecipeId.MicrocrystallineComponent
  | typeof RecipeId.CrystalSiliconAdvanced
  | typeof RecipeId.PhotonCombiner
  | typeof RecipeId.PhotonCombinerAdvanced
  | typeof RecipeId.SolarSail
  | typeof RecipeId.SpaceWarper
  | typeof RecipeId.SpaceWarperAdvanced
  | typeof RecipeId.ConveyorBeltMkI
  | typeof RecipeId.SorterMkI
  | typeof RecipeId.DepotMkI
  | typeof RecipeId.SorterMkII
  | typeof RecipeId.ConveyorBeltMkII
  | typeof RecipeId.SorterMkIII
  | typeof RecipeId.DepotMkII
  | typeof RecipeId.ElectromagneticTurbine
  | typeof RecipeId.ParticleContainerAdvanced
  | typeof RecipeId.GravitonLens
  | typeof RecipeId.Engine
  | typeof RecipeId.ProliferatorMkI
  | typeof RecipeId.ProliferatorMkII
  | typeof RecipeId.ProliferatorMkIII
  | typeof RecipeId.Foundation
  | typeof RecipeId.CombustibleUnit
  | typeof RecipeId.MagnumAmmoBox
  | typeof RecipeId.TitaniumAmmoBox
  | typeof RecipeId.SuperalloyAmmoBox
  | typeof RecipeId.ShellSet
  | typeof RecipeId.DarkFogLens;

/** Creation options for adding an {@link AssemblingMachine} via {@link FactoryDraft.add}. */
export interface AssemblingMachineInitOptions extends UprightBuildingInitOptions {
  /** Assembling machine tier item identifier. */
  readonly itemId: AssemblingMachineItemId;
}

/** Read-only assembling machine with 12 fixed sorter slots supporting in-place tier upgrades. */
export interface AssemblingMachine extends UprightBuilding, HasSlots, CanProduce {
  /** Fixed building kind tag (`"AssemblingMachine"`). */
  readonly kind: typeof BuildingKind.AssemblingMachine;
  /** Active assembling machine tier. */
  readonly itemId: AssemblingMachineItemId;
  /** Active catalog recipe identifier, or `undefined` if unconfigured. */
  readonly recipeId: AssemblingMachineRecipeId | undefined;
}

/** Mutable {@link AssemblingMachine} handle valid only inside an active {@link Factory.edit} session. */
export interface AssemblingMachineDraft
  extends Omit<AssemblingMachine, keyof CanProduce>,
    CanProduceDraft {
  /** Active assembling machine tier. Assigning upgrades or downgrades the facility in place. */
  itemId: AssemblingMachineItemId;
  /**
   * Active catalog recipe identifier, or `undefined` if unconfigured.
   * Clearing the recipe resets `forceAcceleration` to `false`.
   */
  recipeId: AssemblingMachineRecipeId | undefined;
}
