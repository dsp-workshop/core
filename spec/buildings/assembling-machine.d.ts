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
  | typeof RecipeId.WindTurbine
  | typeof RecipeId.TeslaTower
  | typeof RecipeId.MatrixLab
  | typeof RecipeId.Prism
  | typeof RecipeId.PlasmaExciter
  | typeof RecipeId.WirelessPowerTower
  | typeof RecipeId.OilExtractor
  | typeof RecipeId.OilRefinery
  | typeof RecipeId.HydrogenFuelRod
  | typeof RecipeId.Thruster
  | typeof RecipeId.ReinforcedThruster
  | typeof RecipeId.ChemicalPlant
  | typeof RecipeId.TitaniumCrystal
  | typeof RecipeId.CasimirCrystal
  | typeof RecipeId.CasimirCrystalAdvanced
  | typeof RecipeId.TitaniumGlass
  | typeof RecipeId.ParticleBroadband
  | typeof RecipeId.PlaneFilter
  | typeof RecipeId.MiniatureParticleCollider
  | typeof RecipeId.DeuteronFuelRod
  | typeof RecipeId.AnnihilationConstraintSphere
  | typeof RecipeId.ArtificialStar
  | typeof RecipeId.AntimatterFuelRod
  | typeof RecipeId.AssemblingMachineMkI
  | typeof RecipeId.AssemblingMachineMkII
  | typeof RecipeId.AssemblingMachineMkIII
  | typeof RecipeId.MiningMachine
  | typeof RecipeId.WaterPump
  | typeof RecipeId.CircuitBoard
  | typeof RecipeId.Processor
  | typeof RecipeId.QuantumChip
  | typeof RecipeId.MicrocrystallineComponent
  | typeof RecipeId.OrganicCrystalOriginal
  | typeof RecipeId.ArcSmelter
  | typeof RecipeId.CrystalSiliconAdvanced
  | typeof RecipeId.ThermalPowerPlant
  | typeof RecipeId.SolarPanel
  | typeof RecipeId.PhotonCombiner
  | typeof RecipeId.PhotonCombinerAdvanced
  | typeof RecipeId.SolarSail
  | typeof RecipeId.EMRailEjector
  | typeof RecipeId.RayReceiver
  | typeof RecipeId.SatelliteSubstation
  | typeof RecipeId.Accumulator
  | typeof RecipeId.EnergyExchanger
  | typeof RecipeId.SpaceWarper
  | typeof RecipeId.SpaceWarperAdvanced
  | typeof RecipeId.FrameMaterial
  | typeof RecipeId.DysonSphereComponent
  | typeof RecipeId.VerticalLaunchingSilo
  | typeof RecipeId.SmallCarrierRocket
  | typeof RecipeId.ConveyorBeltMkI
  | typeof RecipeId.SorterMkI
  | typeof RecipeId.DepotMkI
  | typeof RecipeId.Splitter
  | typeof RecipeId.SorterMkII
  | typeof RecipeId.ConveyorBeltMkII
  | typeof RecipeId.SorterMkIII
  | typeof RecipeId.DepotMkII
  | typeof RecipeId.ConveyorBeltMkIII
  | typeof RecipeId.PlanetaryLogisticsStation
  | typeof RecipeId.LogisticsDrone
  | typeof RecipeId.InterstellarLogisticsStation
  | typeof RecipeId.InterstellarLogisticsVessel
  | typeof RecipeId.ElectricMotor
  | typeof RecipeId.ElectromagneticTurbine
  | typeof RecipeId.ParticleContainer
  | typeof RecipeId.ParticleContainerAdvanced
  | typeof RecipeId.GravitonLens
  | typeof RecipeId.SuperMagneticRing
  | typeof RecipeId.Engine
  | typeof RecipeId.ProliferatorMkI
  | typeof RecipeId.ProliferatorMkII
  | typeof RecipeId.ProliferatorMkIII
  | typeof RecipeId.SprayCoater
  | typeof RecipeId.Fractionator
  | typeof RecipeId.OrbitalCollector
  | typeof RecipeId.Foundation
  | typeof RecipeId.MiniFusionPowerPlant
  | typeof RecipeId.StorageTank
  | typeof RecipeId.PlaneSmelter
  | typeof RecipeId.TrafficMonitor
  | typeof RecipeId.GeothermalPowerStation
  | typeof RecipeId.AdvancedMiningMachine
  | typeof RecipeId.AutomaticPiler
  | typeof RecipeId.LogisticsDistributor
  | typeof RecipeId.LogisticsBot
  | typeof RecipeId.QuantumChemicalPlant
  | typeof RecipeId.GaussTurret
  | typeof RecipeId.LaserTurret
  | typeof RecipeId.ImplosionCannon
  | typeof RecipeId.PlasmaTurret
  | typeof RecipeId.MissileTurret
  | typeof RecipeId.JammerTower
  | typeof RecipeId.SignalTower
  | typeof RecipeId.PlanetaryShieldGenerator
  | typeof RecipeId.CombustibleUnit
  | typeof RecipeId.MagnumAmmoBox
  | typeof RecipeId.TitaniumAmmoBox
  | typeof RecipeId.SuperalloyAmmoBox
  | typeof RecipeId.ShellSet
  | typeof RecipeId.HighExplosiveShellSet
  | typeof RecipeId.CrystalShellSet
  | typeof RecipeId.PlasmaCapsule
  | typeof RecipeId.AntimatterCapsule
  | typeof RecipeId.MissileSet
  | typeof RecipeId.SupersonicMissileSet
  | typeof RecipeId.GravityMissileSet
  | typeof RecipeId.Prototype
  | typeof RecipeId.PrecisionDrone
  | typeof RecipeId.AttackDrone
  | typeof RecipeId.Corvette
  | typeof RecipeId.Destroyer
  | typeof RecipeId.BattlefieldAnalysisBase
  | typeof RecipeId.SelfEvolutionLab
  | typeof RecipeId.ReComposingAssembler
  | typeof RecipeId.NegentropySmelter
  | typeof RecipeId.StrangeAnnihilationFuelRod
  | typeof RecipeId.SRPlasmaTurret
  | typeof RecipeId.JammingCapsule
  | typeof RecipeId.SuppressingCapsule
  | typeof RecipeId.PileSorter
  | typeof RecipeId.HoloBeacon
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
