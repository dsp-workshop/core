/**
 * Internal game-data facade adapting `@dspws/catalog` into flattened, frozen lookup tables
 * tuned for `@dspws/core` hot paths.
 *
 * Design intent:
 * - Single upstream dependency boundary: all prefab metadata, collider geometry, port/slot
 *   local poses, recipe tables, and cargo constants flow through this module so internal
 *   subsystems avoid repeated nested optional lookups on raw `PrefabDesc` objects.
 * - Excludes `ItemId.AccumulatorFull` from `BuildingItemId` because placed blueprint entities
 *   always instantiate the empty `Accumulator` building prefab (60 ground building items total,
 *   grouped into 48 logical `BuildingKind` discriminants).
 * - Precomputes frozen `ITEMS`, `RECIPES`, `BUILDING_SPECS`, and `SPLITTER_MODEL_PORTS` maps
 *   at module load for O(1) indexed access during projection, validation, and collision checks.
 */
import {
  CARGO_TABLES as CATALOG_CARGO_TABLES,
  GAME_VERSION as CATALOG_GAME_VERSION,
  GRID_METRES as CATALOG_GRID_METRES,
  LAYER_METRES as CATALOG_LAYER_METRES,
  SURFACE_RADIUS as CATALOG_SURFACE_RADIUS,
  TECH_CAPS as CATALOG_TECH_CAPS,
  type AssemblingMachineItemId as CatalogAssemblingMachineItemId,
  type AssemblingMachineRecipeId as CatalogAssemblingMachineRecipeId,
  type ChemicalPlantItemId as CatalogChemicalPlantItemId,
  type ChemicalPlantRecipeId as CatalogChemicalPlantRecipeId,
  type ConveyorBeltItemId as CatalogConveyorBeltItemId,
  type GroundCombatDroneItemId as CatalogGroundCombatDroneItemId,
  ItemId as CatalogItemId,
  type LabItemId as CatalogLabItemId,
  type LabRecipeId as CatalogLabRecipeId,
  type MiniatureParticleColliderRecipeId as CatalogMiniatureParticleColliderRecipeId,
  type OilRefineryRecipeId as CatalogOilRefineryRecipeId,
  RecipeId as CatalogRecipeId,
  RecipeType as CatalogRecipeType,
  SignalIconId as CatalogSignalIconId,
  type SmelterItemId as CatalogSmelterItemId,
  type SmelterRecipeId as CatalogSmelterRecipeId,
  type SorterItemId as CatalogSorterItemId,
  StandardPaletteColor as CatalogStandardPaletteColor,
  ToneId as CatalogToneId,
  type ColliderData,
  getItems,
  getPrefab,
  getRecipes,
  getSignalIcons,
  getTones,
  type ItemProto,
  type LocalPose,
  type PortPose,
  type PrefabDesc,
  type PrefabItemId,
  type Quaternion,
  type RecipeProto,
  type SignalIconProto,
  type ToneProto,
  type Vector3,
} from "@dspws/catalog";

export type Vec3 = Vector3;
export type Quat = Quaternion;
export type ColliderSpec = ColliderData;
export type PortPoseSpec = PortPose;
export type SlotPoseSpec = LocalPose;
export type ItemSpec = ItemProto;
export type RecipeSpec = RecipeProto;
export type SignalIconSpec = SignalIconProto;
export type ToneSpec = ToneProto;

export const GAME_VERSION: typeof CATALOG_GAME_VERSION = CATALOG_GAME_VERSION;
export const TECH_CAPS = CATALOG_TECH_CAPS;
export const CARGO_TABLES = CATALOG_CARGO_TABLES;
export const GRID_METRES: number = CATALOG_GRID_METRES;
export const LAYER_METRES: number = CATALOG_LAYER_METRES;
export const SURFACE_RADIUS: number = CATALOG_SURFACE_RADIUS;

export const ItemId: typeof CatalogItemId = CatalogItemId;
export type ItemId = CatalogItemId;

export type ConveyorBeltItemId = CatalogConveyorBeltItemId;
export type SorterItemId = CatalogSorterItemId;
export type AssemblingMachineItemId = CatalogAssemblingMachineItemId;
export type SmelterItemId = CatalogSmelterItemId;
export type ChemicalPlantItemId = CatalogChemicalPlantItemId;
export type LabItemId = CatalogLabItemId;
export type GroundCombatDroneItemId = CatalogGroundCombatDroneItemId;

/** Union of all 60 supported ground blueprint building item identifiers in `@dspws/core`. */
export type BuildingItemId = Exclude<PrefabItemId, typeof ItemId.AccumulatorFull>;

export const RecipeType: typeof CatalogRecipeType = CatalogRecipeType;
export type RecipeType = CatalogRecipeType;

export const RecipeId: typeof CatalogRecipeId = CatalogRecipeId;
export type RecipeId = CatalogRecipeId;

export type AssemblingMachineRecipeId = CatalogAssemblingMachineRecipeId;
export type SmelterRecipeId = CatalogSmelterRecipeId;
export type ChemicalPlantRecipeId = CatalogChemicalPlantRecipeId;
export type OilRefineryRecipeId = CatalogOilRefineryRecipeId;
export type MiniatureParticleColliderRecipeId = CatalogMiniatureParticleColliderRecipeId;
export type LabRecipeId = CatalogLabRecipeId;

export const SignalIconId: typeof CatalogSignalIconId = CatalogSignalIconId;
export type SignalIconId = CatalogSignalIconId;

export const ToneId: typeof CatalogToneId = CatalogToneId;
export type ToneId = CatalogToneId;

export const StandardPaletteColor: typeof CatalogStandardPaletteColor = CatalogStandardPaletteColor;
export type StandardPaletteColor = CatalogStandardPaletteColor;

/**
 * Local mirror of `BuildingKind` kept here to break a circular import with
 * `engine/factory-store.ts`. Must stay in sync with the engine enum.
 */
export type BuildingKind =
  | "ConveyorBelt"
  | "Sorter"
  | "Splitter"
  | "TrafficMonitor"
  | "SprayCoater"
  | "Fractionator"
  | "AssemblingMachine"
  | "Smelter"
  | "ChemicalPlant"
  | "OilRefinery"
  | "MiniatureParticleCollider"
  | "Lab"
  | "TeslaTower"
  | "WirelessPowerTower"
  | "SatelliteSubstation"
  | "DepotMkI"
  | "DepotMkII"
  | "StorageTank"
  | "PlanetaryLogisticsStation"
  | "InterstellarLogisticsStation"
  | "WindTurbine"
  | "ThermalPowerPlant"
  | "SolarPanel"
  | "Accumulator"
  | "RayReceiver"
  | "EnergyExchanger"
  | "ArtificialStar"
  | "MiniFusionPowerPlant"
  | "GeothermalPowerStation"
  | "MiningMachine"
  | "WaterPump"
  | "OilExtractor"
  | "AdvancedMiningMachine"
  | "EMRailEjector"
  | "VerticalLaunchingSilo"
  | "AutomaticPiler"
  | "LogisticsDistributor"
  | "GaussTurret"
  | "LaserTurret"
  | "ImplosionCannon"
  | "PlasmaTurret"
  | "MissileTurret"
  | "JammerTower"
  | "SignalTower"
  | "PlanetaryShieldGenerator"
  | "BattlefieldAnalysisBase"
  | "SRPlasmaTurret"
  | "HoloBeacon";

export interface BuildingSpec {
  readonly itemId: BuildingItemId;
  readonly kind: BuildingKind;
  readonly modelIndex: number;
  readonly modelCount: number;
  readonly slotPoses: readonly SlotPoseSpec[];
  readonly portPoses: readonly PortPoseSpec[];
  readonly lapJoint: Vec3;
  readonly multiLevel: boolean;
  readonly multiLevelAllowPortsOrSlots: boolean;
  readonly multiLevelAllowRotate: boolean;
  readonly multiLevelAlternativeIds: readonly BuildingItemId[];
  readonly multiLevelAlternativeYawTransposes: readonly boolean[];
  readonly powerCoverRadius: number;
  readonly powerConnectDistance: number;
  readonly powerPoint: Vec3;
  readonly isPowerNode: boolean;
  readonly isPowerConsumer: boolean;
  readonly isPowerCharger: boolean;
  readonly workEnergyPerTick: number;
  readonly idleEnergyPerTick: number;
  readonly turretVSCaps: number;
  readonly storageCol: number;
  readonly storageRow: number;
  readonly fluidStorageCount: number;
  readonly stationMaxItemCount: number;
  readonly stationMaxItemKinds: number;
  readonly stationMaxDroneCount: number;
  readonly stationMaxShipCount: number;
  readonly stationMaxEnergyAcc: number;
  readonly stationDronePos: Vec3;
  readonly stationShipPos: Vec3;
  readonly colliders: readonly ColliderSpec[];
  readonly buildColliderExt: Vec3;
  readonly buildColliders: readonly ColliderSpec[];
  readonly landPoints: readonly Vec3[];
  readonly waterPoints: readonly Vec3[];
  readonly cullingHeight: number;
  readonly inserterStackSize: number;
  readonly beltSpeed: number;
  readonly assemblerRecipeType: RecipeType;
  readonly assemblerSpeed: number;
  readonly labAssembleSpeed: number;
  readonly labResearchSpeed: number;
  readonly addonType: number;
  readonly addonAreaPoses: readonly SlotPoseSpec[];
  readonly addonAreaColPoses: readonly SlotPoseSpec[];
  readonly addonAreaSize: readonly Vec3[];
  readonly fracFluidInputMax: number;
  readonly fracProductOutputMax: number;
  readonly fracFluidOutputMax: number;
}

export type SplitterModelIndex = 38 | 39 | 40;

export interface SplitterModelSpec {
  readonly modelIndex: SplitterModelIndex;
  readonly layout: 0 | 1 | 2;
  readonly lapJoint: Vec3;
  readonly cullingHeight: number;
  readonly portPoses: readonly PortPoseSpec[];
  readonly colliders: readonly ColliderSpec[];
  readonly buildColliders: readonly ColliderSpec[];
  readonly landPoints: readonly Vec3[];
}

const ZERO_VEC3: Vec3 = Object.freeze({ x: 0, y: 0, z: 0 });

const BUILDING_ITEM_ID_TO_KIND: Readonly<Record<BuildingItemId, BuildingKind>> = Object.freeze({
  [ItemId.ConveyorBeltMkI]: "ConveyorBelt",
  [ItemId.ConveyorBeltMkII]: "ConveyorBelt",
  [ItemId.ConveyorBeltMkIII]: "ConveyorBelt",
  [ItemId.SorterMkI]: "Sorter",
  [ItemId.SorterMkII]: "Sorter",
  [ItemId.SorterMkIII]: "Sorter",
  [ItemId.PileSorter]: "Sorter",
  [ItemId.Splitter]: "Splitter",
  [ItemId.TrafficMonitor]: "TrafficMonitor",
  [ItemId.AutomaticPiler]: "AutomaticPiler",
  [ItemId.DepotMkI]: "DepotMkI",
  [ItemId.DepotMkII]: "DepotMkII",
  [ItemId.PlanetaryLogisticsStation]: "PlanetaryLogisticsStation",
  [ItemId.InterstellarLogisticsStation]: "InterstellarLogisticsStation",
  [ItemId.StorageTank]: "StorageTank",
  [ItemId.LogisticsDistributor]: "LogisticsDistributor",
  [ItemId.TeslaTower]: "TeslaTower",
  [ItemId.WirelessPowerTower]: "WirelessPowerTower",
  [ItemId.WindTurbine]: "WindTurbine",
  [ItemId.ThermalPowerPlant]: "ThermalPowerPlant",
  [ItemId.SolarPanel]: "SolarPanel",
  [ItemId.Accumulator]: "Accumulator",
  [ItemId.RayReceiver]: "RayReceiver",
  [ItemId.EnergyExchanger]: "EnergyExchanger",
  [ItemId.ArtificialStar]: "ArtificialStar",
  [ItemId.MiniFusionPowerPlant]: "MiniFusionPowerPlant",
  [ItemId.SatelliteSubstation]: "SatelliteSubstation",
  [ItemId.GeothermalPowerStation]: "GeothermalPowerStation",
  [ItemId.MiningMachine]: "MiningMachine",
  [ItemId.ArcSmelter]: "Smelter",
  [ItemId.AssemblingMachineMkI]: "AssemblingMachine",
  [ItemId.AssemblingMachineMkII]: "AssemblingMachine",
  [ItemId.AssemblingMachineMkIII]: "AssemblingMachine",
  [ItemId.WaterPump]: "WaterPump",
  [ItemId.OilExtractor]: "OilExtractor",
  [ItemId.OilRefinery]: "OilRefinery",
  [ItemId.ChemicalPlant]: "ChemicalPlant",
  [ItemId.MiniatureParticleCollider]: "MiniatureParticleCollider",
  [ItemId.EMRailEjector]: "EMRailEjector",
  [ItemId.VerticalLaunchingSilo]: "VerticalLaunchingSilo",
  [ItemId.SprayCoater]: "SprayCoater",
  [ItemId.Fractionator]: "Fractionator",
  [ItemId.PlaneSmelter]: "Smelter",
  [ItemId.AdvancedMiningMachine]: "AdvancedMiningMachine",
  [ItemId.QuantumChemicalPlant]: "ChemicalPlant",
  [ItemId.ReComposingAssembler]: "AssemblingMachine",
  [ItemId.NegentropySmelter]: "Smelter",
  [ItemId.HoloBeacon]: "HoloBeacon",
  [ItemId.MatrixLab]: "Lab",
  [ItemId.SelfEvolutionLab]: "Lab",
  [ItemId.GaussTurret]: "GaussTurret",
  [ItemId.LaserTurret]: "LaserTurret",
  [ItemId.ImplosionCannon]: "ImplosionCannon",
  [ItemId.PlasmaTurret]: "PlasmaTurret",
  [ItemId.MissileTurret]: "MissileTurret",
  [ItemId.JammerTower]: "JammerTower",
  [ItemId.SignalTower]: "SignalTower",
  [ItemId.PlanetaryShieldGenerator]: "PlanetaryShieldGenerator",
  [ItemId.BattlefieldAnalysisBase]: "BattlefieldAnalysisBase",
  [ItemId.SRPlasmaTurret]: "SRPlasmaTurret",
});

function buildBuildingSpec(
  itemId: BuildingItemId,
  kind: BuildingKind,
  p: PrefabDesc,
): BuildingSpec {
  return Object.freeze({
    itemId,
    kind,
    modelIndex: p.modelIndex,
    modelCount: p.modelCount,
    slotPoses: p.slotPoses,
    portPoses: p.portPoses,
    lapJoint: p.lapJoint,
    multiLevel: p.multiLevel,
    multiLevelAllowPortsOrSlots: p.multiLevelAllowPortsOrSlots,
    multiLevelAllowRotate: p.multiLevelAllowRotate,
    multiLevelAlternativeIds: p.multiLevelAlternativeIds as readonly BuildingItemId[],
    multiLevelAlternativeYawTransposes: p.multiLevelAlternativeYawTransposes,
    powerCoverRadius: p.power?.coverRadius ?? 0,
    powerConnectDistance: p.power?.connectDistance ?? 0,
    powerPoint: p.power?.point ?? ZERO_VEC3,
    isPowerNode: p.power?.isNode ?? false,
    isPowerConsumer: p.power?.isConsumer ?? false,
    isPowerCharger: p.power?.isCharger ?? false,
    workEnergyPerTick: p.power?.workEnergyPerTick ?? 0,
    idleEnergyPerTick: p.power?.idleEnergyPerTick ?? 0,
    turretVSCaps: p.turret?.vsCaps ?? 0,
    storageCol: p.storage?.col ?? 0,
    storageRow: p.storage?.row ?? 0,
    fluidStorageCount: p.tank?.fluidStorageCount ?? 0,
    stationMaxItemCount: p.station?.maxItemCount ?? 0,
    stationMaxItemKinds: p.station?.maxItemKinds ?? 0,
    stationMaxDroneCount: p.station?.maxDroneCount ?? 0,
    stationMaxShipCount: p.station?.maxShipCount ?? 0,
    stationMaxEnergyAcc: p.station?.maxEnergyAcc ?? 0,
    stationDronePos: p.station?.dronePos ?? ZERO_VEC3,
    stationShipPos: p.station?.shipPos ?? ZERO_VEC3,
    colliders: p.colliders,
    buildColliderExt: p.buildCollider.ext,
    buildColliders: p.buildColliders,
    landPoints: p.landPoints,
    waterPoints: p.waterPoints,
    cullingHeight: p.cullingHeight,
    inserterStackSize: p.inserter?.stackSize ?? 0,
    beltSpeed: p.belt?.speed ?? 0,
    assemblerRecipeType: p.assembler?.recipeType ?? RecipeType.None,
    assemblerSpeed: p.assembler?.speed ?? 0,
    labAssembleSpeed: p.lab?.assembleSpeed ?? 0,
    labResearchSpeed: p.lab?.researchSpeed ?? 0,
    addonType: p.addonType,
    addonAreaPoses: p.addonAreaPoses,
    addonAreaColPoses: p.addonAreaColPoses,
    addonAreaSize: p.addonAreaSize,
    fracFluidInputMax: p.fractionator?.fluidInputMax ?? 0,
    fracProductOutputMax: p.fractionator?.productOutputMax ?? 0,
    fracFluidOutputMax: p.fractionator?.fluidOutputMax ?? 0,
  });
}

export const ITEMS: Readonly<Record<ItemId, ItemSpec>> = (() => {
  const out: Record<number, ItemSpec> = Object.create(null) as Record<number, ItemSpec>;
  for (const item of getItems()) {
    out[item.id] = item;
  }
  return Object.freeze(out) as Readonly<Record<ItemId, ItemSpec>>;
})();

export const RECIPES: Readonly<Record<RecipeId, RecipeSpec>> = (() => {
  const out: Record<number, RecipeSpec> = Object.create(null) as Record<number, RecipeSpec>;
  for (const recipe of getRecipes()) {
    out[recipe.id] = recipe;
  }
  return Object.freeze(out) as Readonly<Record<RecipeId, RecipeSpec>>;
})();

export const EXTRA_PRODUCT_RECIPE_IDS: readonly RecipeId[] = Object.freeze(
  getRecipes()
    .filter((r) => r.productive)
    .map((r) => r.id),
);

export const SIGNAL_ICONS: Readonly<Record<SignalIconId, SignalIconSpec>> = (() => {
  const out: Record<number, SignalIconSpec> = Object.create(null) as Record<number, SignalIconSpec>;
  for (const icon of getSignalIcons()) {
    out[icon.id] = icon;
  }
  return Object.freeze(out) as Readonly<Record<SignalIconId, SignalIconSpec>>;
})();

export const MONITOR_TONES: Readonly<Record<ToneId, ToneSpec>> = (() => {
  const out: Record<number, ToneSpec> = Object.create(null) as Record<number, ToneSpec>;
  for (const tone of getTones()) {
    out[tone.id] = tone;
  }
  return Object.freeze(out) as Readonly<Record<ToneId, ToneSpec>>;
})();

/**
 * Splitter alternate model specs indexed by `modelIndex` (`38 | 39 | 40`).
 * Relies on `alternateModels[0..2]` matching `SplitterLayout` `0 | 1 | 2` (`modelIndex = 38 + layout`).
 */
export const SPLITTER_MODEL_PORTS: Readonly<Record<SplitterModelIndex, SplitterModelSpec>> =
  (() => {
    const splitter = getPrefab(ItemId.Splitter);
    const out: Record<number, SplitterModelSpec> = Object.create(null) as Record<
      number,
      SplitterModelSpec
    >;
    for (let i = 0; i < splitter.alternateModels.length; i += 1) {
      const alt = splitter.alternateModels[i];
      if (alt !== undefined) {
        out[alt.modelIndex] = Object.freeze({
          modelIndex: alt.modelIndex as SplitterModelIndex,
          layout: i as 0 | 1 | 2,
          lapJoint: alt.lapJoint,
          cullingHeight: alt.cullingHeight,
          portPoses: alt.portPoses,
          colliders: alt.colliders,
          buildColliders: alt.buildColliders,
          landPoints: alt.landPoints,
        });
      }
    }
    return Object.freeze(out) as Readonly<Record<SplitterModelIndex, SplitterModelSpec>>;
  })();

export const BUILDING_SPECS: Readonly<Record<BuildingItemId, BuildingSpec>> = (() => {
  const out: Record<number, BuildingSpec> = Object.create(null) as Record<number, BuildingSpec>;
  for (const [idStr, kind] of Object.entries(BUILDING_ITEM_ID_TO_KIND)) {
    const itemId = Number(idStr) as BuildingItemId;
    const prefab = getPrefab(itemId);
    out[itemId] = buildBuildingSpec(itemId, kind, prefab);
  }
  return Object.freeze(out) as Readonly<Record<BuildingItemId, BuildingSpec>>;
})();
