import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  type AssemblingMachineItemId,
  type AssemblingMachineRecipeId,
  BUILDING_SPECS,
  type BuildingItemId,
  type BuildingKind,
  CATALOG_META,
  type ChemicalPlantItemId,
  type ChemicalPlantRecipeId,
  type ConveyorBeltItemId,
  EXTRA_PRODUCT_RECIPE_IDS,
  GAME_VERSION,
  ITEMS,
  ItemId,
  type LabItemId,
  type LabRecipeId,
  type MiniatureParticleColliderRecipeId,
  MONITOR_COMPARISON,
  MONITOR_PALETTE_COLORS,
  MONITOR_SANDBOX_MODE,
  MONITOR_TONES,
  MONITOR_TRIGGER,
  type OilRefineryRecipeId,
  RECIPES,
  RecipeId,
  RecipeType,
  SIGNAL_ICONS,
  SignalIconId,
  type SmelterItemId,
  type SmelterRecipeId,
  type SorterItemId,
  SPLITTER_MODEL_PORTS,
  StandardPaletteColor,
  TECH_CAPS,
  ToneId,
} from "../src/generated/catalog.js";

const packageRoot = path.resolve(import.meta.dirname, "..");
const catalogJsonPath = path.resolve(packageRoot, "..", "research", "catalog", "core-catalog.json");
const codegenScriptPath = path.join(packageRoot, "tools", "codegen", "generate.ts");

describe("generated catalog", () => {
  it("matches catalog provenance metadata and terminal tech caps", () => {
    expect(GAME_VERSION).toBe("0.10.35.29659");
    expect(CATALOG_META).toEqual({
      schema: "dspws.catalog/1",
      gameVersion: "0.10.35.29659",
      assemblyMvid: "a3d02def-bb21-4a0a-8d49-f164919b9105",
    });
    expect(TECH_CAPS).toEqual({
      storageLevel: 8,
      labLevel: 15,
      stationPilerLevel: 4,
      localStationExtraStorage: 5000,
      remoteStationExtraStorage: 10000,
      logisticShipWarpDrive: true,
      warperMaxCount: 50,
    });
  });

  it("includes all 175 items, 162 recipes with DarkFogLens and multi-ingredient recipes, and 706 signal icons", () => {
    expect(Object.keys(ItemId)).toHaveLength(175);
    expect(Object.keys(ITEMS)).toHaveLength(175);
    for (const item of Object.values(ITEMS)) {
      expect(item.stackSize).toBeGreaterThan(0);
      expect("englishName" in item).toBe(false);
      expect("nameKey" in item).toBe(false);
    }

    expect(Object.keys(RecipeId)).toHaveLength(162);
    expect(Object.keys(RECIPES)).toHaveLength(162);
    expect(RecipeId.DarkFogLens).toBe(162);
    expect(RecipeId.CasimirCrystal).toBe(28);
    expect(RecipeId.SmallCarrierRocket).toBe(83);
    expect(RecipeId.SuperMagneticRing).toBe(103);
    expect(RecipeId.AssemblingMachineMkIII).toBe(47);
    const darkFogAssemblerRecipe: AssemblingMachineRecipeId = RecipeId.DarkFogLens;
    const casimirRecipe: AssemblingMachineRecipeId = RecipeId.CasimirCrystal;
    const rocketRecipe: AssemblingMachineRecipeId = RecipeId.SmallCarrierRocket;
    const superMagneticRecipe: AssemblingMachineRecipeId = RecipeId.SuperMagneticRing;
    const mk3AssemblerRecipe: AssemblingMachineRecipeId = RecipeId.AssemblingMachineMkIII;
    const smelterRecipe: SmelterRecipeId = RecipeId.IronIngot;
    const chemRecipe: ChemicalPlantRecipeId = RecipeId.Plastic;
    const refineryRecipe: OilRefineryRecipeId = RecipeId.PlasmaRefining;
    const colliderRecipe: MiniatureParticleColliderRecipeId = RecipeId.Deuterium;
    const labRecipe: LabRecipeId = RecipeId.ElectromagneticMatrix;
    expect([
      darkFogAssemblerRecipe,
      casimirRecipe,
      rocketRecipe,
      superMagneticRecipe,
      mk3AssemblerRecipe,
      smelterRecipe,
      chemRecipe,
      refineryRecipe,
      colliderRecipe,
      labRecipe,
    ]).toEqual([162, 28, 83, 103, 47, 1, 23, 16, 40, 9]);
    expect(RECIPES[RecipeId.DarkFogLens].productive).toBe(true);
    expect(RECIPES[RecipeId.CasimirCrystal].items.length).toBeGreaterThanOrEqual(3);
    expect(RECIPES[RecipeId.SmallCarrierRocket].items.length).toBeGreaterThanOrEqual(3);
    const allRecipes = Object.values(RECIPES);
    expect(allRecipes.filter((recipe) => recipe.type === RecipeType.Assemble)).toHaveLength(126);
    expect(allRecipes.filter((recipe) => recipe.type === RecipeType.Smelt)).toHaveLength(14);
    expect(allRecipes.filter((recipe) => recipe.type === RecipeType.Chemical)).toHaveLength(9);
    expect(allRecipes.filter((recipe) => recipe.type === RecipeType.Refine)).toHaveLength(3);
    expect(allRecipes.filter((recipe) => recipe.type === RecipeType.Particle)).toHaveLength(3);
    expect(allRecipes.filter((recipe) => recipe.type === RecipeType.Fractionate)).toHaveLength(1);
    expect(allRecipes.filter((recipe) => recipe.type === RecipeType.Research)).toHaveLength(6);
    expect(EXTRA_PRODUCT_RECIPE_IDS).toHaveLength(139);
    expect(EXTRA_PRODUCT_RECIPE_IDS).toContain(RecipeId.DarkFogLens);
    expect(EXTRA_PRODUCT_RECIPE_IDS).toContain(RecipeId.CasimirCrystal);
    expect(EXTRA_PRODUCT_RECIPE_IDS).toContain(RecipeId.SmallCarrierRocket);
    expect(EXTRA_PRODUCT_RECIPE_IDS).toContain(RecipeId.SuperMagneticRing);
    for (const recipe of Object.values(RECIPES)) {
      expect("gridIndex" in recipe).toBe(false);
    }

    expect(Object.keys(SignalIconId)).toHaveLength(706);
    expect(Object.keys(SIGNAL_ICONS)).toHaveLength(706);
  });

  it("includes 256 monitor palette colors, 25 standard swatches, 24 tones, and monitor options", () => {
    expect(MONITOR_PALETTE_COLORS).toHaveLength(256);
    expect(Object.keys(StandardPaletteColor)).toHaveLength(25);
    expect(StandardPaletteColor.White).toBe(2);
    expect(StandardPaletteColor.Red).toBe(13);
    expect(StandardPaletteColor.SpringGreen).toBe(113);
    expect(StandardPaletteColor.Rose).toBe(247);

    expect(Object.keys(ToneId)).toHaveLength(24);
    expect(Object.keys(MONITOR_TONES)).toHaveLength(24);
    expect(ToneId.Alarm1).toBe(20);
    for (const tone of Object.values(MONITOR_TONES)) {
      expect(tone.pitchRange).toHaveLength(2);
      expect("englishName" in tone).toBe(false);
      expect("midiName" in tone).toBe(false);
    }

    expect(MONITOR_COMPARISON.LessThan).toBe(5);
    expect(MONITOR_TRIGGER.Disabled).toBe(0);
    expect(MONITOR_SANDBOX_MODE.Disabled).toBe(0);
  });

  it("includes exactly 37 building kinds and 49 building specs while excluding 3007 and 3009", () => {
    expect(Object.keys(BUILDING_SPECS)).toHaveLength(49);

    const beltId: ConveyorBeltItemId = ItemId.ConveyorBeltMkI;
    const sorterId: SorterItemId = ItemId.SorterMkI;
    const assemblerId: AssemblingMachineItemId = ItemId.AssemblingMachineMkI;
    const smelterId: SmelterItemId = ItemId.ArcSmelter;
    const chemId: ChemicalPlantItemId = ItemId.ChemicalPlant;
    const labId: LabItemId = ItemId.MatrixLab;
    const buildingIds: readonly BuildingItemId[] = [
      beltId,
      sorterId,
      assemblerId,
      smelterId,
      chemId,
      labId,
    ];
    expect(buildingIds).toHaveLength(6);

    const allBuildings = Object.values(BUILDING_SPECS);
    const allKinds: ReadonlySet<BuildingKind> = new Set(allBuildings.map((b) => b.kind));
    expect(allKinds.size).toBe(37);
    expect(allBuildings.filter((b) => b.kind === "ConveyorBelt")).toHaveLength(3);
    expect(allBuildings.filter((b) => b.kind === "Sorter")).toHaveLength(4);
    expect(allBuildings.filter((b) => b.kind === "AssemblingMachine")).toHaveLength(4);
    expect(allBuildings.filter((b) => b.kind === "Smelter")).toHaveLength(3);
    expect(allBuildings.filter((b) => b.kind === "ChemicalPlant")).toHaveLength(2);
    expect(allBuildings.filter((b) => b.kind === "Lab")).toHaveLength(2);

    expect("2103" in BUILDING_SPECS).toBe(true);
    expect("2104" in BUILDING_SPECS).toBe(true);
    expect("3007" in BUILDING_SPECS).toBe(false);
    expect("3009" in BUILDING_SPECS).toBe(false);
    expect(allBuildings.map((b) => b.itemId)).not.toContain(3007);
    expect(allBuildings.map((b) => b.itemId)).not.toContain(3009);
    expect(BUILDING_SPECS[ItemId.DepotMkII].multiLevelAlternativeIds).toEqual([]);
    expect(BUILDING_SPECS[ItemId.DepotMkI].multiLevelAlternativeIds).toEqual([ItemId.Splitter]);
    expect(BUILDING_SPECS[ItemId.StorageTank].portPoses).toHaveLength(4);
    expect(BUILDING_SPECS[ItemId.PlanetaryLogisticsStation].portPoses).toHaveLength(12);
    expect(BUILDING_SPECS[ItemId.InterstellarLogisticsStation].portPoses).toHaveLength(12);
    expect(BUILDING_SPECS[ItemId.WindTurbine].isPowerNode).toBe(true);
    expect(BUILDING_SPECS[ItemId.WindTurbine].powerCoverRadius).toBeGreaterThan(0);
    expect(BUILDING_SPECS[ItemId.ThermalPowerPlant].slotPoses).toHaveLength(5);
    expect(BUILDING_SPECS[ItemId.SolarPanel].isPowerNode).toBe(true);
    expect(BUILDING_SPECS[ItemId.SolarPanel].powerCoverRadius).toBe(0);
    expect(BUILDING_SPECS[ItemId.Accumulator].isPowerNode).toBe(true);
    expect(BUILDING_SPECS[ItemId.Accumulator].powerCoverRadius).toBe(0);
    expect("2207" in BUILDING_SPECS).toBe(false);
    expect(BUILDING_SPECS[ItemId.RayReceiver].portPoses).toHaveLength(2);
    expect(BUILDING_SPECS[ItemId.EnergyExchanger].portPoses).toHaveLength(4);
    expect(BUILDING_SPECS[ItemId.ArtificialStar].slotPoses).toHaveLength(4);
    expect(BUILDING_SPECS[ItemId.MiniFusionPowerPlant].slotPoses).toHaveLength(5);
    expect(BUILDING_SPECS[ItemId.GeothermalPowerStation].isPowerNode).toBe(true);
    expect(BUILDING_SPECS[ItemId.GeothermalPowerStation].powerCoverRadius).toBe(0);
    expect(BUILDING_SPECS[ItemId.MiningMachine].portPoses).toHaveLength(1);
    expect(BUILDING_SPECS[ItemId.WaterPump].portPoses).toHaveLength(1);
    expect(BUILDING_SPECS[ItemId.WaterPump].waterPoints).toHaveLength(4);
    expect(BUILDING_SPECS[ItemId.OilExtractor].portPoses).toHaveLength(1);
    expect(BUILDING_SPECS[ItemId.AdvancedMiningMachine].portPoses).toHaveLength(9);
    expect(BUILDING_SPECS[ItemId.EMRailEjector].slotPoses).toHaveLength(4);
    expect(BUILDING_SPECS[ItemId.VerticalLaunchingSilo].slotPoses).toHaveLength(3);
    expect(BUILDING_SPECS[ItemId.AutomaticPiler].portPoses).toHaveLength(2);
    expect(BUILDING_SPECS[ItemId.AutomaticPiler].multiLevel).toBe(true);
    expect(BUILDING_SPECS[ItemId.LogisticsDistributor].portPoses).toHaveLength(0);
    expect(BUILDING_SPECS[ItemId.LogisticsDistributor].addonType).toBe(2);
    expect(BUILDING_SPECS[ItemId.TeslaTower].buildColliderExt.x).toBeGreaterThan(0);
  });

  it("defines splitter model port variants from real alternateModels for models 38, 39, and 40", () => {
    expect(Object.keys(SPLITTER_MODEL_PORTS)).toEqual(["38", "39", "40"]);

    const elevatedY = Math.fround(1.33333337);
    expect(SPLITTER_MODEL_PORTS[38].layout).toBe(0);
    expect(SPLITTER_MODEL_PORTS[38].lapJoint.y).toBe(Math.fround(2.666667));
    expect(SPLITTER_MODEL_PORTS[38].cullingHeight).toBe(Math.fround(2.8));
    expect(SPLITTER_MODEL_PORTS[38].portPoses.map((p) => p.position.y)).toEqual([0, 0, 0, 0]);
    expect(SPLITTER_MODEL_PORTS[38].colliders).toHaveLength(4);
    expect(SPLITTER_MODEL_PORTS[38].buildColliders).toHaveLength(2);
    expect(SPLITTER_MODEL_PORTS[38].landPoints).toHaveLength(4);

    expect(SPLITTER_MODEL_PORTS[39].layout).toBe(1);
    expect(SPLITTER_MODEL_PORTS[39].lapJoint.y).toBe(Math.fround(2.666667));
    expect(SPLITTER_MODEL_PORTS[39].cullingHeight).toBe(Math.fround(3.4));
    expect(SPLITTER_MODEL_PORTS[39].portPoses.map((p) => p.position.y)).toEqual([
      0,
      elevatedY,
      0,
      elevatedY,
    ]);
    expect(SPLITTER_MODEL_PORTS[39].colliders).toHaveLength(2);
    expect(SPLITTER_MODEL_PORTS[39].buildColliders).toHaveLength(1);
    expect(SPLITTER_MODEL_PORTS[39].landPoints).toHaveLength(6);

    expect(SPLITTER_MODEL_PORTS[40].layout).toBe(2);
    expect(SPLITTER_MODEL_PORTS[40].lapJoint.y).toBe(Math.fround(2.666667));
    expect(SPLITTER_MODEL_PORTS[40].cullingHeight).toBe(Math.fround(3.4));
    expect(SPLITTER_MODEL_PORTS[40].portPoses.map((p) => p.position.y)).toEqual([
      elevatedY,
      0,
      elevatedY,
      0,
    ]);
    expect(SPLITTER_MODEL_PORTS[40].colliders).toHaveLength(4);
    expect(SPLITTER_MODEL_PORTS[40].buildColliders).toHaveLength(2);
    expect(SPLITTER_MODEL_PORTS[40].landPoints).toHaveLength(4);
  });

  it("freezes exported catalog objects against mutation", () => {
    expect(Object.isFrozen(ItemId)).toBe(true);
    expect(Object.isFrozen(ITEMS)).toBe(true);
    expect(Object.isFrozen(RECIPES)).toBe(true);
    expect(Object.isFrozen(BUILDING_SPECS)).toBe(true);
    expect(Object.isFrozen(BUILDING_SPECS[ItemId.Splitter].portPoses)).toBe(true);
    expect(Object.isFrozen(SPLITTER_MODEL_PORTS[39].portPoses)).toBe(true);
  });

  it("matches deterministic codegen --check output when core-catalog.json is available", () => {
    if (!fs.existsSync(catalogJsonPath)) {
      return;
    }
    const result = spawnSync(process.execPath, [codegenScriptPath, "--check"], {
      cwd: packageRoot,
      encoding: "utf8",
    });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("Catalog check passed");
  });
});
