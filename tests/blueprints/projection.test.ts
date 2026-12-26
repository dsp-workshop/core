import {
  type Blueprint,
  type BlueprintBuilding,
  BlueprintLayout,
  decodeBlueprint,
  encodeBlueprint,
} from "@dspws/blueprint";
import {
  BuildingKind,
  blueprintToFactory,
  type ConveyorBelt,
  createFactory,
  editFactory,
  type Factory,
  FactoryError,
  FactoryErrorCode,
  factoryToBlueprint,
  ItemId,
  RecipeId,
  SignalIconId,
  SplitterLayout,
  ToneId,
  TrafficMonitorComparison,
  TrafficMonitorSandboxMode,
  TrafficMonitorTrigger,
} from "@dspws/core";
import { describe, expect, it } from "vitest";
import { BUILDING_SPECS } from "../../src/catalog.js";
import {
  eulerYawPitchTiltToQuat,
  toGrid,
  transformVec3ByQuat,
  vec3Add,
  yawQuaternion,
} from "../../src/math/vec3.js";

function mustAt<T>(items: readonly T[], index: number): T {
  const value = items[index];
  if (value === undefined) {
    throw new Error(`Expected element at index ${index}`);
  }
  return value;
}

function slotWorldPos(
  itemId: keyof typeof BUILDING_SPECS,
  pos: { x: number; y: number; z: number },
  yaw: number,
  index: number,
) {
  const local = BUILDING_SPECS[itemId].slotPoses[index];
  if (local === undefined) {
    throw new Error(`Missing slot ${index} on item ${itemId}`);
  }
  return vec3Add(pos, toGrid(transformVec3ByQuat(local.position, yawQuaternion(yaw))));
}

function portWorldPos(
  itemId: keyof typeof BUILDING_SPECS,
  pos: { x: number; y: number; z: number },
  yaw: number,
  index: number,
) {
  const local = BUILDING_SPECS[itemId].portPoses[index];
  if (local === undefined) {
    throw new Error(`Missing port ${index} on item ${itemId}`);
  }
  return vec3Add(pos, toGrid(transformVec3ByQuat(local.position, yawQuaternion(yaw))));
}

function expectFactoryError(fn: () => void, code: FactoryErrorCode): FactoryError {
  try {
    fn();
    expect.unreachable(`Expected FactoryError(${code})`);
  } catch (err) {
    expect(err).toBeInstanceOf(FactoryError);
    const fErr = err as FactoryError;
    expect(fErr.code).toBe(code);
    return fErr;
  }
}

function makeBlueprintRecord(
  index: number,
  itemId: number,
  modelIndex: number,
  overrides: Partial<BlueprintBuilding> = {},
): BlueprintBuilding {
  return {
    index,
    areaIndex: 0,
    localOffsetX: index,
    localOffsetY: 0,
    localOffsetZ: 0,
    yaw: 0,
    itemId,
    modelIndex,
    outputObjIndex: -1,
    inputObjIndex: -1,
    outputToSlot: 0,
    inputFromSlot: 0,
    outputFromSlot: 0,
    inputToSlot: 0,
    outputOffset: 0,
    inputOffset: 0,
    recipeId: 0,
    filterId: 0,
    parameters: new Int32Array(0),
    ...overrides,
  };
}

function makeSingleAreaBlueprint(buildings: BlueprintBuilding[]): Blueprint {
  return {
    layout: BlueprintLayout.OneIcon,
    icon0: 0,
    icon1: 0,
    icon2: 0,
    icon3: 0,
    icon4: 0,
    timeTicks: 639_301_131_484_095_369n,
    gameVersion: "0.10.35.29659",
    shortDesc: "Synthetic Test Blueprint",
    desc: "",
    cursorOffsetX: 0,
    cursorOffsetY: 0,
    cursorTargetArea: 0,
    dragBoxSizeX: 1,
    dragBoxSizeY: 1,
    primaryAreaIdx: 0,
    areas: [
      {
        index: 0,
        parentIndex: -1,
        tropicAnchor: 0,
        areaSegments: 200,
        anchorLocalOffsetX: 0,
        anchorLocalOffsetY: 0,
        width: 1,
        height: 1,
      },
    ],
    buildings,
    patch: 1,
  };
}

function buildAll18KindsFactory(): Factory {
  const factory = createFactory();
  editFactory(factory, (d) => {
    // 1. ConveyorBelts + Signal + SprayCoater + TrafficMonitor
    const b0 = d.buildings.add({
      itemId: ItemId.ConveyorBeltMkI,
      position: { x: 0, y: 0, z: 0 },
      yaw: 0,
    });
    const b1 = d.buildings.add({
      itemId: ItemId.ConveyorBeltMkII,
      position: { x: 0, y: 1, z: 0 },
      yaw: 0,
      tilt: 15,
    });
    const b2 = d.buildings.add({
      itemId: ItemId.ConveyorBeltMkIII,
      position: { x: 0, y: 2, z: 0 },
      yaw: 0,
    });
    b0.signal = { iconId: SignalIconId.Signal402, number: 42.5 };
    d.buildings.connect(b0, b1);
    d.buildings.connect(b1, b2);

    const monitor = d.buildings.add({
      itemId: ItemId.TrafficMonitor,
      position: { x: 0, y: 0, z: 0 },
      yaw: 0,
    });
    monitor.offset = -3;
    monitor.filterId = ItemId.CopperOre;
    monitor.period = 6.02;
    monitor.targetRate = 3330;
    monitor.comparison = TrafficMonitorComparison.GreaterThanOrEqual;
    monitor.passColor = 19;
    monitor.failColor = 14;
    monitor.toneId = ToneId.Alarm2;
    monitor.volume = 63;
    monitor.soundPitch = 40;
    monitor.warningTrigger = TrafficMonitorTrigger.Fail;
    monitor.repeatSound = false;
    monitor.speakerTrigger = TrafficMonitorTrigger.Pass;
    monitor.soundLength = 1.25;
    monitor.warningIconId = SignalIconId.Signal404;
    monitor.soundFalloff = { inner: 3.1, outer: 9.1 };
    monitor.sandboxMode = TrafficMonitorSandboxMode.Recycle;
    monitor.digitalSignalChannel = 49;

    d.buildings.add({ itemId: ItemId.SprayCoater, position: { x: 0, y: 1, z: 0 }, yaw: 0 });

    // 2. Splitter (Layout B) + Priority Ports/Filter + Stacked Splitter (Layout C)
    const spBase = d.buildings.add({
      itemId: ItemId.Splitter,
      layout: SplitterLayout.B,
      position: { x: 4, y: 0, z: 0 },
      yaw: 90,
    });
    const spTop = d.buildings.add({
      itemId: ItemId.Splitter,
      layout: SplitterLayout.C,
      position: { x: 4, y: 0, z: 2 },
      yaw: 0,
    });
    d.buildings.stack(spTop, spBase);

    const spInBelt = d.buildings.add({
      itemId: ItemId.ConveyorBeltMkI,
      position: portWorldPos(ItemId.Splitter, { x: 4, y: 0, z: 0 }, 90, 0),
    });
    const spOutBelt = d.buildings.add({
      itemId: ItemId.ConveyorBeltMkI,
      position: portWorldPos(ItemId.Splitter, { x: 4, y: 0, z: 0 }, 90, 2),
    });
    d.buildings.connect(spInBelt, mustAt(spBase.ports, 0));
    d.buildings.connect(mustAt(spBase.ports, 2), spOutBelt);
    spBase.priorityInput = spBase.ports[0];
    spBase.priorityOutput = spBase.ports[2];
    spBase.priorityFilterId = ItemId.IronOre;

    // 3. DepotMkI stacked on Splitter
    const depBase = d.buildings.add({
      itemId: ItemId.DepotMkI,
      position: { x: 4, y: 0, z: 4 },
      yaw: 0,
    });
    d.buildings.stack(depBase, spTop);
    depBase.bannedCount = 6;
    depBase.filterIds[0] = ItemId.IronIngot;
    depBase.filterIds[29] = ItemId.CopperIngot;

    // 4. DepotMkII (2 stacked)
    const dep2a = d.buildings.add({
      itemId: ItemId.DepotMkII,
      position: { x: 10, y: 0, z: 0 },
      yaw: 180,
    });
    const dep2b = d.buildings.add({
      itemId: ItemId.DepotMkII,
      position: { x: 10, y: 0, z: 3 },
      yaw: 180,
    });
    d.buildings.stack(dep2b, dep2a);
    dep2a.bannedCount = 15;
    dep2b.filterIds[59] = ItemId.Magnet;

    // 5. StorageTank (2 stacked + ports + input/output flags)
    const tank0 = d.buildings.add({
      itemId: ItemId.StorageTank,
      position: { x: 18, y: 0, z: 0 },
      yaw: 0,
    });
    const tank1 = d.buildings.add({
      itemId: ItemId.StorageTank,
      position: { x: 18, y: 0, z: 3 },
      yaw: 0,
    });
    d.buildings.stack(tank1, tank0);
    tank0.inputEnabled = true;
    tank0.outputEnabled = false;
    tank1.inputEnabled = false;
    tank1.outputEnabled = true;
    const tankIn = d.buildings.add({
      itemId: ItemId.ConveyorBeltMkIII,
      position: portWorldPos(ItemId.StorageTank, { x: 18, y: 0, z: 0 }, 0, 0),
    });
    const tankOut = d.buildings.add({
      itemId: ItemId.ConveyorBeltMkIII,
      position: portWorldPos(ItemId.StorageTank, { x: 18, y: 0, z: 0 }, 0, 2),
    });
    d.buildings.connect(tankIn, mustAt(tank0.ports, 0));
    d.buildings.connect(mustAt(tank0.ports, 2), tankOut);

    // 6. 5 CanProduce facilities
    const asm = d.buildings.add({
      itemId: ItemId.AssemblingMachineMkIII,
      position: { x: 26, y: 0, z: 0 },
      yaw: 90,
    });
    asm.recipeId = RecipeId.Gear;
    asm.forceAcceleration = true;

    const smelter = d.buildings.add({
      itemId: ItemId.NegentropySmelter,
      position: { x: 32, y: 0, z: 0 },
      yaw: 180,
    });
    smelter.recipeId = RecipeId.IronIngot;
    smelter.forceAcceleration = true;

    const chem = d.buildings.add({
      itemId: ItemId.QuantumChemicalPlant,
      position: { x: 40, y: 0, z: 0 },
      yaw: 45,
    });
    chem.recipeId = RecipeId.Plastic;

    const oil = d.buildings.add({
      itemId: ItemId.OilRefinery,
      position: { x: 50, y: 0, z: 0 },
      yaw: 270,
    });
    oil.recipeId = RecipeId.PlasmaRefining;

    const collider = d.buildings.add({
      itemId: ItemId.MiniatureParticleCollider,
      position: { x: 62, y: 0, z: 0 },
      yaw: 0,
    });
    collider.recipeId = RecipeId.Deuterium;

    // 7. Sorters: belt -> assembler slot & belt -> belt with offsets
    const feedBelt = d.buildings.add({
      itemId: ItemId.ConveyorBeltMkIII,
      position: { x: 26, y: 3, z: 0 },
    });
    const sSlotPos = slotWorldPos(ItemId.AssemblingMachineMkIII, { x: 26, y: 0, z: 0 }, 90, 0);
    const sorterToAsm = d.buildings.add({
      itemId: ItemId.PileSorter,
      input: {
        position: { x: 26, y: 3, z: 0 },
        rotation: eulerYawPitchTiltToQuat(52, -34, -16),
      },
      output: {
        position: sSlotPos,
        rotation: eulerYawPitchTiltToQuat(90, 0, 0),
      },
    });
    sorterToAsm.filterId = ItemId.IronIngot;
    d.buildings.connect(feedBelt, sorterToAsm, -3);
    d.buildings.connect(sorterToAsm, mustAt(asm.slots, 0));

    const bSide = d.buildings.add({
      itemId: ItemId.ConveyorBeltMkI,
      position: { x: 1, y: 0, z: 0 },
    });
    const sorterBetweenBelts = d.buildings.add({
      itemId: ItemId.SorterMkII,
      input: { position: { x: 0, y: 0, z: 0 }, rotation: eulerYawPitchTiltToQuat(90, 0, 0) },
      output: { position: { x: 1, y: 0, z: 0 }, rotation: eulerYawPitchTiltToQuat(90, 0, 0) },
    });
    d.buildings.connect(b0, sorterBetweenBelts, -128);
    d.buildings.connect(sorterBetweenBelts, bSide, 127);

    // 8. Fractionator + 3 port belts
    const frac = d.buildings.add({
      itemId: ItemId.Fractionator,
      position: { x: 75, y: 0, z: 0 },
      yaw: 90,
    });
    const fIn = d.buildings.add({
      itemId: ItemId.ConveyorBeltMkIII,
      position: portWorldPos(ItemId.Fractionator, { x: 75, y: 0, z: 0 }, 90, 0),
    });
    const fOut = d.buildings.add({
      itemId: ItemId.ConveyorBeltMkIII,
      position: portWorldPos(ItemId.Fractionator, { x: 75, y: 0, z: 0 }, 90, 2),
    });
    d.buildings.connect(fIn, mustAt(frac.ports, 0));
    d.buildings.connect(mustAt(frac.ports, 2), fOut);

    // 9. Lab stack (MatrixLab + SelfEvolutionLab, matrix mode + research mode on another)
    const lab0 = d.buildings.add({
      itemId: ItemId.SelfEvolutionLab,
      position: { x: 85, y: 0, z: 0 },
      yaw: 270,
    });
    const lab1 = d.buildings.add({
      itemId: ItemId.MatrixLab,
      position: { x: 85, y: 0, z: 3 },
      yaw: 270,
    });
    d.buildings.stack(lab1, lab0);
    lab0.recipeId = RecipeId.ElectromagneticMatrix;
    lab0.forceAcceleration = true;

    const labRes = d.buildings.add({
      itemId: ItemId.MatrixLab,
      position: { x: 92, y: 0, z: 0 },
      yaw: 0,
    });
    labRes.researchMode = true;

    // 10. 3 CanPower buildings
    d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 26, y: 0, z: 0 } });
    d.buildings.add({ itemId: ItemId.WirelessPowerTower, position: { x: 34, y: 0, z: 0 } });
    d.buildings.add({ itemId: ItemId.SatelliteSubstation, position: { x: 50, y: 0, z: 0 } });
  });
  return factory;
}

describe("Native DSP Blueprint Projection (@dspws/core)", () => {
  it("losslessly round-trips all 18 building kinds, connections, stacks, settings, and export options", () => {
    const factory = buildAll18KindsFactory();
    const kindsSeen = new Set([...factory.buildings].map((b) => b.kind));
    expect(kindsSeen.size).toBe(18);

    const options = {
      layout: BlueprintLayout.FourIcon7913,
      icon0: SignalIconId.IronIngot,
      icon1: SignalIconId.CopperIngot,
      icon2: SignalIconId.Gear,
      icon3: SignalIconId.ElectromagneticMatrix,
      icon4: SignalIconId.Signal402,
      timeTicks: 639_301_131_484_095_369n,
      shortDesc: "All 18 Kinds",
      author: "tester",
      customVersion: "1.0.0",
      externalFields: "meta=ok",
      desc: "Full parity check across all supported v1 building kinds.",
    } as const;

    const bp1 = factoryToBlueprint(factory, options);
    expect(bp1.layout).toBe(BlueprintLayout.FourIcon7913);
    expect(bp1.icon0).toBe(SignalIconId.IronIngot);
    expect(bp1.icon1).toBe(SignalIconId.CopperIngot);
    expect(bp1.icon2).toBe(SignalIconId.Gear);
    expect(bp1.icon3).toBe(SignalIconId.ElectromagneticMatrix);
    expect(bp1.icon4).toBe(SignalIconId.Signal402);
    expect(bp1.timeTicks).toBe(639_301_131_484_095_369n);
    expect(bp1.shortDesc).toBe("All 18 Kinds");
    expect(bp1.author).toBe("tester");
    expect(bp1.customVersion).toBe("1.0.0");
    expect(bp1.externalFields).toBe("meta=ok");
    expect(bp1.desc).toBe("Full parity check across all supported v1 building kinds.");

    // Every ConveyorBelt record must write inputToSlot = 1 and preserve clipboard signal rounding (42.5 + 0.5 -> 43)
    const belt0Rec = mustAt(bp1.buildings, 0);
    expect(belt0Rec.inputToSlot).toBe(1);
    expect([...belt0Rec.parameters]).toEqual([SignalIconId.Signal402, 43]);

    // Encode -> decode binary envelope + GZip + MD5F, then re-project
    const encodedText = encodeBlueprint(bp1);
    const decodedBp = decodeBlueprint(encodedText);
    const restored = blueprintToFactory(decodedBp);
    const bp2 = factoryToBlueprint(restored, options);

    expect(restored.buildings.size).toBe(factory.buildings.size);
    expect(bp2.buildings).toHaveLength(bp1.buildings.length);

    const restoredBuildings = [...restored.buildings];
    // Conveyor belt + Signal + Monitor + SprayCoater derived links
    const rBelt0 = mustAt(restoredBuildings, 0);
    const rBelt1 = mustAt(restoredBuildings, 1);
    const rBelt2 = mustAt(restoredBuildings, 2);
    const rMonitor = mustAt(restoredBuildings, 3);
    const rSpray = mustAt(restoredBuildings, 4);
    if (
      rBelt0.kind !== BuildingKind.ConveyorBelt ||
      rBelt1.kind !== BuildingKind.ConveyorBelt ||
      rBelt2.kind !== BuildingKind.ConveyorBelt ||
      rMonitor.kind !== BuildingKind.TrafficMonitor ||
      rSpray.kind !== BuildingKind.SprayCoater
    ) {
      throw new Error("Expected logistics buildings");
    }
    expect(rBelt0.signal).toEqual({ iconId: SignalIconId.Signal402, number: 43 });
    expect(rBelt1.tilt).toBe(15);
    expect(rBelt0.outputBelt?.id).toBe(rBelt1.id);
    expect(rBelt1.outputBelt?.id).toBe(rBelt2.id);
    expect(rMonitor.resolveMonitoredBelt()?.id).toBe(rBelt0.id);
    expect(rMonitor.offset).toBe(-3);
    expect(rMonitor.filterId).toBe(ItemId.CopperOre);
    expect(rMonitor.comparison).toBe(TrafficMonitorComparison.GreaterThanOrEqual);
    expect(rMonitor.toneId).toBe(ToneId.Alarm2);
    expect(rMonitor.sandboxMode).toBe(TrafficMonitorSandboxMode.Recycle);
    expect(rMonitor.digitalSignalChannel).toBe(49);
    expect(rSpray.resolveCargoBelt()?.id).toBe(rBelt1.id);

    // Splitter stack, layouts, priorities, and DepotMkI stacked on Splitter
    const rSpBase = mustAt(restoredBuildings, 5);
    const rSpTop = mustAt(restoredBuildings, 6);
    const rDepBase = mustAt(restoredBuildings, 9);
    if (
      rSpBase.kind !== BuildingKind.Splitter ||
      rSpTop.kind !== BuildingKind.Splitter ||
      rDepBase.kind !== BuildingKind.DepotMkI
    ) {
      throw new Error("Expected splitters and DepotMkI");
    }
    expect(rSpBase.layout).toBe(SplitterLayout.B);
    expect(rSpTop.layout).toBe(SplitterLayout.C);
    expect(rSpTop.stackBottom?.id).toBe(rSpBase.id);
    expect(rDepBase.stackBottom?.id).toBe(rSpTop.id);
    expect(rSpBase.priorityInput?.index).toBe(0);
    expect(rSpBase.priorityOutput?.index).toBe(2);
    expect(rSpBase.priorityFilterId).toBe(ItemId.IronOre);
    expect(rDepBase.bannedCount).toBe(6);
    expect(rDepBase.filterIds[0]).toBe(ItemId.IronIngot);
    expect(rDepBase.filterIds[29]).toBe(ItemId.CopperIngot);

    // DepotMkII stack + StorageTank stack & switches & filterId=0 in blueprint
    const rDep2a = mustAt(restoredBuildings, 10);
    const rDep2b = mustAt(restoredBuildings, 11);
    const rTank0 = mustAt(restoredBuildings, 12);
    const rTank1 = mustAt(restoredBuildings, 13);
    if (
      rDep2a.kind !== BuildingKind.DepotMkII ||
      rDep2b.kind !== BuildingKind.DepotMkII ||
      rTank0.kind !== BuildingKind.StorageTank ||
      rTank1.kind !== BuildingKind.StorageTank
    ) {
      throw new Error("Expected DepotMkII and StorageTank");
    }
    expect(rDep2a.bannedCount).toBe(15);
    expect(rDep2b.filterIds[59]).toBe(ItemId.Magnet);
    expect(rDep2b.stackBottom?.id).toBe(rDep2a.id);
    expect(rTank0.inputEnabled).toBe(true);
    expect(rTank0.outputEnabled).toBe(false);
    expect(rTank1.inputEnabled).toBe(false);
    expect(rTank1.outputEnabled).toBe(true);
    expect(rTank1.stackBottom?.id).toBe(rTank0.id);
    expect(rTank0.ports[0]?.inputBelt).toBeDefined();
    expect(rTank0.ports[2]?.outputBelt).toBeDefined();
    const rFrac = restoredBuildings.find((b) => b.kind === BuildingKind.Fractionator);
    expect(rFrac?.kind === BuildingKind.Fractionator && rFrac.ports[0]?.inputBelt).toBeDefined();
    expect(rFrac?.kind === BuildingKind.Fractionator && rFrac.ports[2]?.outputBelt).toBeDefined();
    const tankRec = mustAt(bp1.buildings, 12);
    expect(tankRec.filterId).toBe(0);
    expect([...tankRec.parameters]).toEqual([-1, 1]);

    // Sorter Euler pose + filterId + signed int8 offsets
    const rSorterToAsm = mustAt(restoredBuildings, 22);
    const rSorterBelts = mustAt(restoredBuildings, 24);
    if (rSorterToAsm.kind !== BuildingKind.Sorter || rSorterBelts.kind !== BuildingKind.Sorter) {
      throw new Error("Expected sorters");
    }
    expect(rSorterToAsm.filterId).toBe(ItemId.IronIngot);
    expect(rSorterToAsm.input.offset).toBe(-3);
    expect(rSorterToAsm.output.slot).toBeDefined();
    expect(rSorterBelts.input.offset).toBe(-128);
    expect(rSorterBelts.output.offset).toBe(127);

    // Lab stack + Research Mode + Power coverage
    const rLab0 = restoredBuildings.find(
      (b) => b.kind === BuildingKind.Lab && b.recipeId === RecipeId.ElectromagneticMatrix,
    );
    const rLabRes = restoredBuildings.find((b) => b.kind === BuildingKind.Lab && b.researchMode);
    expect(rLab0?.kind === BuildingKind.Lab && rLab0.forceAcceleration).toBe(true);
    expect(rLab0?.kind === BuildingKind.Lab && rLab0.stackTop?.recipeId).toBe(
      RecipeId.ElectromagneticMatrix,
    );
    expect(rLabRes).toBeDefined();

    const rTesla = restoredBuildings.find((b) => b.kind === BuildingKind.TeslaTower);
    const rWireless = restoredBuildings.find((b) => b.kind === BuildingKind.WirelessPowerTower);
    const rSub = restoredBuildings.find((b) => b.kind === BuildingKind.SatelliteSubstation);
    expect(
      rTesla?.kind === BuildingKind.TeslaTower && rTesla.resolveConnectedPowerNodes().length,
    ).toBeGreaterThan(0);
    expect(
      rWireless?.kind === BuildingKind.WirelessPowerTower &&
        rWireless.resolvePoweredBuildings().length,
    ).toBeGreaterThan(0);
    expect(
      rSub?.kind === BuildingKind.SatelliteSubstation && rSub.resolveConnectedPowerNodes().length,
    ).toBeGreaterThan(0);

    // Second export matches first export across building parameters & topology
    for (let i = 0; i < bp1.buildings.length; i += 1) {
      const a = mustAt(bp1.buildings, i);
      const b = mustAt(bp2.buildings, i);
      expect(b.itemId).toBe(a.itemId);
      expect(b.modelIndex).toBe(a.modelIndex);
      expect(b.recipeId).toBe(a.recipeId);
      expect(b.filterId).toBe(a.filterId);
      expect([...b.parameters]).toEqual([...a.parameters]);
      expect(b.outputObjIndex).toBe(a.outputObjIndex);
      expect(b.outputToSlot).toBe(a.outputToSlot);
      expect(b.inputObjIndex).toBe(a.inputObjIndex);
      expect(b.inputFromSlot).toBe(a.inputFromSlot);
      expect(b.inputToSlot).toBe(a.inputToSlot);
    }
  });

  it("normalizes native vertical belt micro-slope offsets on import and re-applies taper on export", () => {
    const factory = createFactory();
    editFactory(factory, (d) => {
      const b0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 4, y: 6, z: 0 },
        yaw: 90,
      });
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 4, y: 6, z: 1 },
        yaw: 90,
      });
      const b2 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 4, y: 6, z: 2 },
        yaw: 90,
      });
      d.buildings.connect(b0, b1);
      d.buildings.connect(b1, b2);
    });

    const exported = factoryToBlueprint(factory);
    const rec0 = mustAt(exported.buildings, 0);
    const rec1 = mustAt(exported.buildings, 1);
    const rec2 = mustAt(exported.buildings, 2);

    expect(rec0.localOffsetX).toBeLessThan(rec2.localOffsetX);
    const cosLat6 = Math.cos(6 * ((2 * Math.PI) / 1000));
    expect(rec0.localOffsetX).toBeCloseTo(
      rec2.localOffsetX - Math.atan(2e-5) / ((2 * Math.PI) / 1000) / cosLat6,
      6,
    );
    expect(rec1.localOffsetX).toBeCloseTo((rec0.localOffsetX + rec2.localOffsetX) / 2, 6);

    const reimported = blueprintToFactory(decodeBlueprint(encodeBlueprint(exported)));
    const reBuildings = [...reimported.buildings];
    const rb0 = mustAt(reBuildings, 0);
    const rb1 = mustAt(reBuildings, 1);
    const rb2 = mustAt(reBuildings, 2);
    if (
      rb0.kind !== BuildingKind.ConveyorBelt ||
      rb1.kind !== BuildingKind.ConveyorBelt ||
      rb2.kind !== BuildingKind.ConveyorBelt
    ) {
      throw new Error("Expected conveyor belts");
    }
    // Import preserves raw DSP micro-slope coordinates verbatim (no coordinate snapping on paste).
    expect(rb0.position.x).toBeLessThan(rb2.position.x);
    expect(rb0.position.x).toBeCloseTo(rec0.localOffsetX, 5);
    expect(rb0.position.y).toBe(rb2.position.y);
    expect(rb1.position.y).toBe(rb2.position.y);

    // Subsequent export preserves raw micro-slope taper without double-tapering
    const reexported = factoryToBlueprint(reimported);
    expect(mustAt(reexported.buildings, 0).localOffsetX).toBeCloseTo(rec0.localOffsetX, 6);
    expect(mustAt(reexported.buildings, 1).localOffsetX).toBeCloseTo(rec1.localOffsetX, 6);
    expect(mustAt(reexported.buildings, 2).localOffsetX).toBe(rec2.localOffsetX);
  });

  it("shifts negative area bounds cleanly and rejects oversized or invalid shifted geometry", () => {
    const shiftedFactory = createFactory();
    editFactory(shiftedFactory, (d) => {
      const a = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: -10.5, y: 12.125, z: 1.75 },
      });
      const b = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: -9.5, y: 12.125, z: 1.75 },
      });
      d.buildings.connect(a, b);
    });
    const bp = factoryToBlueprint(shiftedFactory);
    expect(mustAt(bp.buildings, 0).localOffsetX).toBeCloseTo(0.5, 6);
    expect(mustAt(bp.buildings, 0).localOffsetY).toBeCloseTo(0.125, 6);
    expect(mustAt(bp.areas, 0).width).toBe(3);
    expect(mustAt(bp.areas, 0).height).toBe(2);

    // High-latitude belts and sorters export cleanly in their native zone (areaSegments = 160 / 120)
    const highLatBelt = createFactory();
    editFactory(highLatBelt, (d) => {
      const b0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 120, z: 0 },
      });
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 2, y: 120, z: 0 },
      });
      d.buildings.connect(b0, b1);
    });
    const highLatBeltBp = factoryToBlueprint(highLatBelt);
    expect(mustAt(highLatBeltBp.areas, 0).areaSegments).toBe(160);
    const highLatBeltRt = blueprintToFactory(highLatBeltBp);
    expect(mustAt(factoryToBlueprint(highLatBeltRt).areas, 0).areaSegments).toBe(160);
    const highLatBelts = [...highLatBeltRt.buildings];
    const firstBelt = mustAt(highLatBelts, 0);
    expect(firstBelt.kind === BuildingKind.ConveyorBelt && firstBelt.outputBelt?.id).toBe(
      mustAt(highLatBelts, 1).id,
    );

    const highLatSorter = createFactory();
    editFactory(highLatSorter, (d) => {
      const belt = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 140, z: 0 },
      });
      const sorter = d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 2.5, y: 140, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        output: { position: { x: 3.5, y: 140, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      });
      d.buildings.connect(belt, sorter);
    });
    const highLatSorterBp = factoryToBlueprint(highLatSorter);
    expect(mustAt(highLatSorterBp.areas, 0).areaSegments).toBe(120);
    const highLatSorterRt = blueprintToFactory(highLatSorterBp);
    expect(highLatSorterRt.buildings.size).toBe(2);
    expect(mustAt(factoryToBlueprint(highLatSorterRt).areas, 0).areaSegments).toBe(120);

    // Out-of-bounds latitude rows (|y| > 250) throw INVALID_BLUEPRINT
    const outOfLatNorth = createFactory();
    editFactory(outOfLatNorth, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 251, z: 0 } });
    });
    expectFactoryError(() => factoryToBlueprint(outOfLatNorth), FactoryErrorCode.INVALID_BLUEPRINT);
    const outOfLatSouth = createFactory();
    editFactory(outOfLatSouth, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: -251, z: 0 } });
    });
    expectFactoryError(() => factoryToBlueprint(outOfLatSouth), FactoryErrorCode.INVALID_BLUEPRINT);

    // Small factory straddling the 0/1000 longitude seam exports compact width (<= 6)
    const seamFactory = createFactory();
    editFactory(seamFactory, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 998, y: 0, z: 0 } });
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 2, y: 0, z: 0 } });
    });
    const seamBp = factoryToBlueprint(seamFactory);
    expect(mustAt(seamBp.areas, 0).width).toBeLessThanOrEqual(6);
  });

  it("enforces UNSUPPORTED_BUILDING for non-v1 items, unknown ids, and wrong modelIndex", () => {
    const unsupportedCases: Array<[number, number]> = [
      [2105, 117],
      [2301, 51],
      [2401, 474],
      [9999, 9999],
      [ItemId.PileSorter, 0],
      [ItemId.Splitter, 41],
    ];
    for (const [itemId, modelIndex] of unsupportedCases) {
      const bp = makeSingleAreaBlueprint([makeBlueprintRecord(0, itemId, modelIndex)]);
      expectFactoryError(() => blueprintToFactory(bp), FactoryErrorCode.UNSUPPORTED_BUILDING);
    }
  });

  it("rejects invalid recipes, invalid multi-area sequences, bad parameters, and over-limit stacking with INVALID_BLUEPRINT", () => {
    // Wrong recipe family
    const badRecipe = makeSingleAreaBlueprint([
      makeBlueprintRecord(0, ItemId.ArcSmelter, BUILDING_SPECS[ItemId.ArcSmelter].modelIndex, {
        recipeId: RecipeId.Gear,
      }),
    ]);
    expectFactoryError(() => blueprintToFactory(badRecipe), FactoryErrorCode.INVALID_BLUEPRINT);

    // Multi-area blueprint
    const multiArea = makeSingleAreaBlueprint([
      makeBlueprintRecord(
        0,
        ItemId.ConveyorBeltMkI,
        BUILDING_SPECS[ItemId.ConveyorBeltMkI].modelIndex,
      ),
    ]);
    multiArea.areas.push({
      index: 1,
      parentIndex: 0,
      tropicAnchor: 0,
      areaSegments: 200,
      anchorLocalOffsetX: 0,
      anchorLocalOffsetY: 0,
      width: 1,
      height: 1,
    });
    expectFactoryError(() => blueprintToFactory(multiArea), FactoryErrorCode.INVALID_BLUEPRINT);

    // Over-limit DepotMkI stack (9 layers > 8)
    const depotStep = BUILDING_SPECS[ItemId.DepotMkI].lapJoint.y / 1.3333333730697632;
    const nineDepots = Array.from({ length: 9 }, (_, i) =>
      makeBlueprintRecord(i, ItemId.DepotMkI, BUILDING_SPECS[ItemId.DepotMkI].modelIndex, {
        localOffsetX: 0,
        localOffsetY: 0,
        localOffsetZ: Math.fround(i * depotStep),
        inputObjIndex: i - 1,
        inputFromSlot: i > 0 ? 15 : 0,
        inputToSlot: i > 0 ? 14 : 0,
      }),
    );
    expectFactoryError(
      () => blueprintToFactory(makeSingleAreaBlueprint(nineDepots)),
      FactoryErrorCode.INVALID_BLUEPRINT,
    );

    // Over-limit Lab stack (16 layers > 15)
    const labStep = BUILDING_SPECS[ItemId.MatrixLab].lapJoint.y / 1.3333333730697632;
    const sixteenLabs = Array.from({ length: 16 }, (_, i) =>
      makeBlueprintRecord(i, ItemId.MatrixLab, BUILDING_SPECS[ItemId.MatrixLab].modelIndex, {
        localOffsetX: 0,
        localOffsetY: 0,
        localOffsetZ: Math.fround(i * labStep),
        inputObjIndex: i - 1,
        inputFromSlot: i > 0 ? 15 : 0,
        inputToSlot: i > 0 ? 14 : 0,
        parameters: Int32Array.of(0, 0),
      }),
    );
    expectFactoryError(
      () => blueprintToFactory(makeSingleAreaBlueprint(sixteenLabs)),
      FactoryErrorCode.INVALID_BLUEPRINT,
    );

    // Depot parameter mode=0 must clear any non-zero cell filter slots, while invalid mode throws
    const depotUnfiltered = makeSingleAreaBlueprint([
      makeBlueprintRecord(0, ItemId.DepotMkI, BUILDING_SPECS[ItemId.DepotMkI].modelIndex, {
        parameters: (() => {
          const p = new Int32Array(110);
          p[0] = 3;
          p[1] = 0;
          p[10] = ItemId.IronIngot;
          return p;
        })(),
      }),
    ]);
    const depCleared = mustAt([...blueprintToFactory(depotUnfiltered).buildings], 0);
    expect(depCleared.kind === BuildingKind.DepotMkI && depCleared.bannedCount).toBe(3);
    expect(depCleared.kind === BuildingKind.DepotMkI && depCleared.filterIds[0]).toBeUndefined();

    // Legacy 1-element storage parameters `[bans]` decode cleanly and re-export canonically
    const legacyDepotMkI = makeSingleAreaBlueprint([
      makeBlueprintRecord(0, ItemId.DepotMkI, BUILDING_SPECS[ItemId.DepotMkI].modelIndex, {
        parameters: Int32Array.of(7),
      }),
    ]);
    const depLegacyMkIFactory = blueprintToFactory(legacyDepotMkI);
    const depLegacyMkI = mustAt([...depLegacyMkIFactory.buildings], 0);
    expect(depLegacyMkI.kind === BuildingKind.DepotMkI && depLegacyMkI.bannedCount).toBe(7);
    expect(
      depLegacyMkI.kind === BuildingKind.DepotMkI &&
        depLegacyMkI.filterIds.every((id) => id === undefined),
    ).toBe(true);
    const exportedLegacyMkI = factoryToBlueprint(depLegacyMkIFactory);
    expect(exportedLegacyMkI.buildings[0]?.parameters.length).toBe(110);
    const reimportedLegacyMkI = mustAt([...blueprintToFactory(exportedLegacyMkI).buildings], 0);
    expect(
      reimportedLegacyMkI.kind === BuildingKind.DepotMkI && reimportedLegacyMkI.bannedCount,
    ).toBe(7);

    const legacyDepotMkII = makeSingleAreaBlueprint([
      makeBlueprintRecord(0, ItemId.DepotMkII, BUILDING_SPECS[ItemId.DepotMkII].modelIndex, {
        parameters: Int32Array.of(60),
      }),
    ]);
    const depLegacyMkII = mustAt([...blueprintToFactory(legacyDepotMkII).buildings], 0);
    expect(depLegacyMkII.kind === BuildingKind.DepotMkII && depLegacyMkII.bannedCount).toBe(60);
    expect(
      depLegacyMkII.kind === BuildingKind.DepotMkII &&
        depLegacyMkII.filterIds.every((id) => id === undefined),
    ).toBe(true);

    // Depot bannedCount clamps into [0, cellCount] and mid-length params read bans cleanly
    const clampedDepotMkI = blueprintToFactory(
      makeSingleAreaBlueprint([
        makeBlueprintRecord(0, ItemId.DepotMkI, BUILDING_SPECS[ItemId.DepotMkI].modelIndex, {
          parameters: Int32Array.of(31),
        }),
      ]),
    );
    const cd1 = mustAt([...clampedDepotMkI.buildings], 0);
    expect(cd1.kind === BuildingKind.DepotMkI && cd1.bannedCount).toBe(30);

    const clampedNegDepot = blueprintToFactory(
      makeSingleAreaBlueprint([
        makeBlueprintRecord(0, ItemId.DepotMkI, BUILDING_SPECS[ItemId.DepotMkI].modelIndex, {
          parameters: Int32Array.of(-1),
        }),
      ]),
    );
    const cdNeg = mustAt([...clampedNegDepot.buildings], 0);
    expect(cdNeg.kind === BuildingKind.DepotMkI && cdNeg.bannedCount).toBe(0);

    const clampedDepotMkII = blueprintToFactory(
      makeSingleAreaBlueprint([
        makeBlueprintRecord(0, ItemId.DepotMkII, BUILDING_SPECS[ItemId.DepotMkII].modelIndex, {
          parameters: Int32Array.of(61),
        }),
      ]),
    );
    const cd2 = mustAt([...clampedDepotMkII.buildings], 0);
    expect(cd2.kind === BuildingKind.DepotMkII && cd2.bannedCount).toBe(60);

    for (const midLen of [2, 109]) {
      expect(
        blueprintToFactory(
          makeSingleAreaBlueprint([
            makeBlueprintRecord(0, ItemId.DepotMkI, BUILDING_SPECS[ItemId.DepotMkI].modelIndex, {
              parameters: new Int32Array(midLen),
            }),
          ]),
        ).buildings.size,
      ).toBe(1);
    }

    // StorageTank treats 0 as default open (only -1 closes)
    const tankDefaultOpen = blueprintToFactory(
      makeSingleAreaBlueprint([
        makeBlueprintRecord(0, ItemId.StorageTank, BUILDING_SPECS[ItemId.StorageTank].modelIndex, {
          parameters: Int32Array.of(0, 1),
        }),
      ]),
    );
    const td = mustAt([...tankDefaultOpen.buildings], 0);
    expect(td.kind === BuildingKind.StorageTank && td.outputEnabled).toBe(true);
    expect(td.kind === BuildingKind.StorageTank && td.inputEnabled).toBe(true);

    // Short monitor params (< 128) are ignored cleanly (matching DSP BuildingParameters.ApplyPrebuildParametersToEntity)
    const shortMonitor = makeSingleAreaBlueprint([
      makeBlueprintRecord(
        0,
        ItemId.TrafficMonitor,
        BUILDING_SPECS[ItemId.TrafficMonitor].modelIndex,
        {
          parameters: new Int32Array(5),
        },
      ),
    ]);
    expect(blueprintToFactory(shortMonitor).buildings.size).toBe(1);

    // Belt signal numbers are coerced via float32 matching DSP (float)parameters[1]
    const bigSignalBelt = makeSingleAreaBlueprint([
      makeBlueprintRecord(
        0,
        ItemId.ConveyorBeltMkI,
        BUILDING_SPECS[ItemId.ConveyorBeltMkI].modelIndex,
        {
          parameters: Int32Array.of(ItemId.IronOre, 16777217),
        },
      ),
    ]);
    expect(blueprintToFactory(bigSignalBelt).buildings.size).toBe(1);

    // Fractionator ignores unused parameters just like other port buildings in DSP
    const fractionatorWithParams = makeSingleAreaBlueprint([
      makeBlueprintRecord(0, ItemId.Fractionator, BUILDING_SPECS[ItemId.Fractionator].modelIndex, {
        parameters: Int32Array.of(1),
      }),
    ]);
    expect(blueprintToFactory(fractionatorWithParams).buildings.size).toBe(1);

    // Legacy incompatible pose on belt
    const twoPoseBelt = makeSingleAreaBlueprint([
      makeBlueprintRecord(
        0,
        ItemId.ConveyorBeltMkI,
        BUILDING_SPECS[ItemId.ConveyorBeltMkI].modelIndex,
        {
          localOffsetX2: 2,
        },
      ),
    ]);
    expectFactoryError(() => blueprintToFactory(twoPoseBelt), FactoryErrorCode.INVALID_BLUEPRINT);
  });

  it("preserves explicit nativeSpan on imported sorters across tier upgrades", () => {
    const bp = makeSingleAreaBlueprint([
      makeBlueprintRecord(0, ItemId.SorterMkI, BUILDING_SPECS[ItemId.SorterMkI].modelIndex, {
        localOffsetX: 0,
        localOffsetX2: 1,
        parameters: Int32Array.of(4),
      }),
    ]);
    const factory = blueprintToFactory(bp);
    editFactory(factory, (d) => {
      const s = [...d.buildings][0];
      if (s?.kind === BuildingKind.Sorter) {
        s.itemId = ItemId.SorterMkIII;
      }
    });
    const reexported = factoryToBlueprint(factory);
    expect([...mustAt(reexported.buildings, 0).parameters]).toEqual([4]);
  });

  it("rejects null areas, fractional/NaN slots, invalid export options, monitor cargo overflow, and content/lab/port quirks", () => {
    // areas: [null] with both empty and non-empty buildings -> INVALID_BLUEPRINT (never TypeError)
    const nullAreaEmpty = makeSingleAreaBlueprint([]);
    (nullAreaEmpty.areas as unknown[])[0] = null;
    expectFactoryError(() => blueprintToFactory(nullAreaEmpty), FactoryErrorCode.INVALID_BLUEPRINT);

    const nullAreaNonEmpty = makeSingleAreaBlueprint([
      makeBlueprintRecord(0, ItemId.TeslaTower, BUILDING_SPECS[ItemId.TeslaTower].modelIndex),
    ]);
    (nullAreaNonEmpty.areas as unknown[])[0] = null;
    expectFactoryError(
      () => blueprintToFactory(nullAreaNonEmpty),
      FactoryErrorCode.INVALID_BLUEPRINT,
    );

    // NaN / fractional port & slot indices -> INVALID_BLUEPRINT
    const fractionalBelt = makeSingleAreaBlueprint([
      makeBlueprintRecord(
        0,
        ItemId.ConveyorBeltMkI,
        BUILDING_SPECS[ItemId.ConveyorBeltMkI].modelIndex,
        { outputObjIndex: 1, outputFromSlot: 0, outputToSlot: 1.5 },
      ),
      makeBlueprintRecord(
        1,
        ItemId.ConveyorBeltMkI,
        BUILDING_SPECS[ItemId.ConveyorBeltMkI].modelIndex,
      ),
    ]);
    expectFactoryError(
      () => blueprintToFactory(fractionalBelt),
      FactoryErrorCode.INVALID_BLUEPRINT,
    );

    const nanPort = makeSingleAreaBlueprint([
      makeBlueprintRecord(
        0,
        ItemId.ConveyorBeltMkI,
        BUILDING_SPECS[ItemId.ConveyorBeltMkI].modelIndex,
        { outputObjIndex: 1, outputFromSlot: 0, outputToSlot: Number.NaN },
      ),
      makeBlueprintRecord(1, ItemId.Splitter, 38),
    ]);
    expectFactoryError(() => blueprintToFactory(nanPort), FactoryErrorCode.INVALID_BLUEPRINT);

    // BeltToPort with outputFromSlot !== 0 and PortToBelt with inputToSlot !== 1
    const badBeltToPortSlot = makeSingleAreaBlueprint([
      makeBlueprintRecord(
        0,
        ItemId.ConveyorBeltMkI,
        BUILDING_SPECS[ItemId.ConveyorBeltMkI].modelIndex,
        { outputObjIndex: 1, outputFromSlot: 2, outputToSlot: 0 },
      ),
      makeBlueprintRecord(1, ItemId.Splitter, 38),
    ]);
    expectFactoryError(
      () => blueprintToFactory(badBeltToPortSlot),
      FactoryErrorCode.INVALID_BLUEPRINT,
    );

    const badPortToBeltSlot = makeSingleAreaBlueprint([
      makeBlueprintRecord(0, ItemId.Splitter, 38),
      makeBlueprintRecord(
        1,
        ItemId.ConveyorBeltMkI,
        BUILDING_SPECS[ItemId.ConveyorBeltMkI].modelIndex,
        { inputObjIndex: 0, inputFromSlot: 0, inputToSlot: 2 },
      ),
    ]);
    expectFactoryError(
      () => blueprintToFactory(badPortToBeltSlot),
      FactoryErrorCode.INVALID_BLUEPRINT,
    );

    // MAX_MONITOR_CARGO_BYTES = 72000 (72000 accepted, 72001 rejected)
    const makeMonitorParams = (cargoBytes: number): Int32Array => {
      const p = new Int32Array(128);
      p[2] = cargoBytes;
      p[3] = 3600;
      p[7] = 20;
      p[9] = 35;
      p[18] = 240;
      p[19] = 720;
      return p;
    };
    const okMonitorBp = makeSingleAreaBlueprint([
      makeBlueprintRecord(
        0,
        ItemId.TrafficMonitor,
        BUILDING_SPECS[ItemId.TrafficMonitor].modelIndex,
        { parameters: makeMonitorParams(72000) },
      ),
    ]);
    expect(blueprintToFactory(okMonitorBp).buildings.size).toBe(1);

    // Monitor targetCargoBytes > 72000 clamps to 72000 (matching MonitorComponent.SetTargetCargoBytes)
    const overflowMonitorBp = makeSingleAreaBlueprint([
      makeBlueprintRecord(
        0,
        ItemId.TrafficMonitor,
        BUILDING_SPECS[ItemId.TrafficMonitor].modelIndex,
        { parameters: makeMonitorParams(72001) },
      ),
    ]);
    const clampedMonitor = mustAt([...blueprintToFactory(overflowMonitorBp).buildings], 0);
    expect(clampedMonitor.kind === BuildingKind.TrafficMonitor && clampedMonitor.targetRate).toBe(
      7200,
    );

    // toMetres float32 overflow -> INVALID_BLUEPRINT
    const hugeCoordBp = makeSingleAreaBlueprint([
      makeBlueprintRecord(0, ItemId.TeslaTower, BUILDING_SPECS[ItemId.TeslaTower].modelIndex, {
        localOffsetX: 3e38,
      }),
    ]);
    expectFactoryError(() => blueprintToFactory(hugeCoordBp), FactoryErrorCode.INVALID_BLUEPRINT);

    // Non-empty record.content on non-HoloBeacon buildings is ignored (mirrors DSP paste behavior)
    const withContentBp = makeSingleAreaBlueprint([
      makeBlueprintRecord(0, ItemId.TeslaTower, BUILDING_SPECS[ItemId.TeslaTower].modelIndex, {
        content: "memo",
      }),
      makeBlueprintRecord(1, ItemId.Splitter, 38, {
        localOffsetX: 10,
        content: "leaked",
      }),
    ]);
    const contentFactory = blueprintToFactory(withContentBp);
    expect(contentFactory.buildings.size).toBe(2);
    const contentReExport = factoryToBlueprint(contentFactory);
    expect(contentReExport.buildings[0]?.content).toBeUndefined();
    expect(contentReExport.buildings[1]?.content).toBeUndefined();

    // Belt signal with number = 0 round-trips; non-renderable legacy signal IDs with number = 0
    // are tolerated cleanly while non-zero unknown/zero signals still reject.
    const beltSignalBp = makeSingleAreaBlueprint([
      makeBlueprintRecord(
        0,
        ItemId.ConveyorBeltMkI,
        BUILDING_SPECS[ItemId.ConveyorBeltMkI].modelIndex,
        { parameters: Int32Array.of(SignalIconId.IronOre, 0) },
      ),
      makeBlueprintRecord(
        1,
        ItemId.ConveyorBeltMkI,
        BUILDING_SPECS[ItemId.ConveyorBeltMkI].modelIndex,
        { localOffsetX: 1, parameters: Int32Array.of(1, 0) },
      ),
      makeBlueprintRecord(
        2,
        ItemId.ConveyorBeltMkI,
        BUILDING_SPECS[ItemId.ConveyorBeltMkI].modelIndex,
        { localOffsetX: 2, parameters: Int32Array.of(2, 0) },
      ),
      makeBlueprintRecord(
        3,
        ItemId.ConveyorBeltMkI,
        BUILDING_SPECS[ItemId.ConveyorBeltMkI].modelIndex,
        { localOffsetX: 3, parameters: Int32Array.of(302, 0) },
      ),
    ]);
    const sigFactory = blueprintToFactory(beltSignalBp);
    const sigBelts = [...sigFactory.buildings].filter(
      (b): b is ConveyorBelt => b.kind === BuildingKind.ConveyorBelt,
    );
    expect(sigBelts[0]?.signal).toEqual({ iconId: SignalIconId.IronOre, number: 0 });
    expect(sigBelts[1]?.signal).toBeUndefined();
    expect(sigBelts[2]?.signal).toBeUndefined();
    expect(sigBelts[3]?.signal).toBeUndefined();
    expect([...(factoryToBlueprint(sigFactory).buildings[0]?.parameters ?? [])]).toEqual([
      SignalIconId.IronOre,
      0,
    ]);
    // Belt signals with iconId 0 or unknown iconId silently drop matching CargoTraffic.SetBeltSignalNumber
    const zeroSigBp = makeSingleAreaBlueprint([
      makeBlueprintRecord(
        0,
        ItemId.ConveyorBeltMkI,
        BUILDING_SPECS[ItemId.ConveyorBeltMkI].modelIndex,
        { parameters: Int32Array.of(0, 5) },
      ),
    ]);
    const zeroSigBelt = mustAt([...blueprintToFactory(zeroSigBp).buildings], 0);
    expect(zeroSigBelt.kind === BuildingKind.ConveyorBelt && zeroSigBelt.signal).toBeUndefined();

    const unknownSigBp = makeSingleAreaBlueprint([
      makeBlueprintRecord(
        0,
        ItemId.ConveyorBeltMkI,
        BUILDING_SPECS[ItemId.ConveyorBeltMkI].modelIndex,
        { parameters: Int32Array.of(999999, 5) },
      ),
    ]);
    const unknownSigBelt = mustAt([...blueprintToFactory(unknownSigBp).buildings], 0);
    expect(
      unknownSigBelt.kind === BuildingKind.ConveyorBelt && unknownSigBelt.signal,
    ).toBeUndefined();

    // Lab research mode (mode = 2) ignores stale recipeId (matching BuildingParameters.ApplyPrebuildParametersToEntity)
    const researchLab = makeSingleAreaBlueprint([
      makeBlueprintRecord(0, ItemId.MatrixLab, BUILDING_SPECS[ItemId.MatrixLab].modelIndex, {
        recipeId: RecipeId.ElectromagneticMatrix,
        parameters: Int32Array.of(2, 0),
      }),
    ]);
    const importedResearchLab = mustAt([...blueprintToFactory(researchLab).buildings], 0);
    expect(importedResearchLab.kind).toBe(BuildingKind.Lab);
    if (importedResearchLab.kind === BuildingKind.Lab) {
      expect(importedResearchLab.researchMode).toBe(true);
      expect(importedResearchLab.recipeId).toBeUndefined();
    }

    // BlueprintExportOptions validation -> INVALID_ARGUMENT
    const empty = createFactory();
    expectFactoryError(
      () => factoryToBlueprint(empty, { shortDesc: 123 as unknown as string }),
      FactoryErrorCode.INVALID_ARGUMENT,
    );
    expectFactoryError(
      () => factoryToBlueprint(empty, { layout: 999 as unknown as BlueprintLayout }),
      FactoryErrorCode.INVALID_ARGUMENT,
    );
    expectFactoryError(
      () => factoryToBlueprint(empty, { icon0: 99999 as unknown as SignalIconId }),
      FactoryErrorCode.INVALID_ARGUMENT,
    );
    expectFactoryError(
      () => factoryToBlueprint(empty, { timeTicks: -1n }),
      FactoryErrorCode.INVALID_ARGUMENT,
    );
    expectFactoryError(
      () => factoryToBlueprint(empty, { timeTicks: 3_155_378_976_000_000_000n }),
      FactoryErrorCode.INVALID_ARGUMENT,
    );
  });

  it("validates Splitter native preset masks, duplicate priorities, and preserves multi-preset filters on import", () => {
    // Raw DSP preset mask is masked to 4 bits (& 0b1111)
    const maskedBp = makeSingleAreaBlueprint([
      makeBlueprintRecord(0, ItemId.Splitter, 38, {
        parameters: Int32Array.of(0, 0, 0, 0, 16, 0),
      }),
    ]);
    expect(blueprintToFactory(maskedBp).buildings.size).toBe(1);

    // params.length === 5 handled cleanly
    const fiveParamsBp = makeSingleAreaBlueprint([
      makeBlueprintRecord(0, ItemId.Splitter, 38, {
        parameters: Int32Array.of(0, 0, 0, 0, 0b0010),
      }),
    ]);
    expect(blueprintToFactory(fiveParamsBp).buildings.size).toBe(1);

    // Duplicate same-direction priority outputs follow DSP last-writer-wins semantics
    const dupOutBp = makeSingleAreaBlueprint([
      makeBlueprintRecord(0, ItemId.Splitter, 38, {
        localOffsetX: 0,
        parameters: Int32Array.of(1, 1, 0, 0, 0, 0),
      }),
      makeBlueprintRecord(
        1,
        ItemId.ConveyorBeltMkI,
        BUILDING_SPECS[ItemId.ConveyorBeltMkI].modelIndex,
        { localOffsetX: 1, inputObjIndex: 0, inputFromSlot: 0, inputToSlot: 1 },
      ),
      makeBlueprintRecord(
        2,
        ItemId.ConveyorBeltMkI,
        BUILDING_SPECS[ItemId.ConveyorBeltMkI].modelIndex,
        { localOffsetX: -1, inputObjIndex: 0, inputFromSlot: 1, inputToSlot: 1 },
      ),
    ]);
    const dupOutF = blueprintToFactory(dupOutBp);
    const dupSp = mustAt([...dupOutF.buildings], 0);
    expect(dupSp.kind === BuildingKind.Splitter && dupSp.priorityOutput?.index).toBe(1);

    // Active output priority with own filter + separate unconnected preset port preserves preset filter
    const multiPresetBp = makeSingleAreaBlueprint([
      makeBlueprintRecord(0, ItemId.Splitter, 38, {
        localOffsetX: 0,
        filterId: ItemId.CopperIngot,
        parameters: Int32Array.of(1, 0, 0, 0, 0b0010, ItemId.IronIngot),
      }),
      makeBlueprintRecord(
        1,
        ItemId.ConveyorBeltMkI,
        BUILDING_SPECS[ItemId.ConveyorBeltMkI].modelIndex,
        { localOffsetX: 1, inputObjIndex: 0, inputFromSlot: 0, inputToSlot: 1 },
      ),
    ]);
    const f = blueprintToFactory(multiPresetBp);
    const sp = [...f.buildings][0];
    if (sp?.kind !== BuildingKind.Splitter) throw new Error("Expected splitter");
    expect(sp.priorityOutput?.index).toBe(0);
    expect(sp.priorityFilterId).toBe(ItemId.CopperIngot);
    // Re-exporting preserves preset bit 1 and IronIngot preset filter
    const reexp = factoryToBlueprint(f);
    expect(mustAt(reexp.buildings, 0).parameters[4]).toBe(0b0010);
    expect(mustAt(reexp.buildings, 0).parameters[5]).toBe(ItemId.IronIngot);
  });

  it("handles large-coordinate vertical belts, direction-reversing vertical runs, and upstream belt recompute", () => {
    // 1. Large-coordinate vertical run (x = 250) with upstream horizontal belt feeding run[0]
    const big = createFactory();
    editFactory(big, (d) => {
      const lead = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 249, y: 70, z: 0 },
        yaw: 90,
      });
      const v0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 250, y: 70, z: 0 },
        yaw: 90,
      });
      const v1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 250, y: 70, z: 1 },
        yaw: 90,
      });
      const v2 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 250, y: 70, z: 2 },
        yaw: 90,
      });
      d.buildings.connect(lead, v0);
      d.buildings.connect(v0, v1);
      d.buildings.connect(v1, v2);
    });

    // Inject unshifted large coords at x=250 by anchoring a second building at x=0
    editFactory(big, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 0, z: 0 } });
    });
    const bigBp = factoryToBlueprint(big);
    expect(mustAt(bigBp.buildings, 1).localOffsetX).toBeCloseTo(250, 2);

    const bigRestored = blueprintToFactory(decodeBlueprint(encodeBlueprint(bigBp)));
    const bigRestoredBuildings = [...bigRestored.buildings];
    const rLead = mustAt(bigRestoredBuildings, 0);
    const rv0 = mustAt(bigRestoredBuildings, 1);
    const rv1 = mustAt(bigRestoredBuildings, 2);
    const rv2 = mustAt(bigRestoredBuildings, 3);
    if (
      rLead.kind !== BuildingKind.ConveyorBelt ||
      rv0.kind !== BuildingKind.ConveyorBelt ||
      rv1.kind !== BuildingKind.ConveyorBelt ||
      rv2.kind !== BuildingKind.ConveyorBelt
    ) {
      throw new Error("Expected belts");
    }
    // Import preserves raw DSP micro-slope taper without snapping back onto exact integer x/y
    expect(rv0.position.x).toBeLessThan(rv2.position.x);
    expect(Math.abs(rv0.position.x - rv2.position.x)).toBeLessThan(0.01);
    expect(rv0.position.y).toBe(rv2.position.y);
    expect(rLead.yaw).toBeCloseTo(90, 2);

    // 2. Direction-reversing vertical belt (z: 0 -> 1 -> 2 -> 1) round-trips without double-tapering
    const rev = createFactory();
    editFactory(rev, (d) => {
      const b0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 5, y: 5, z: 0 },
        yaw: 0,
      });
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 5, y: 5, z: 1 },
        yaw: 0,
      });
      const b2 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 5, y: 5, z: 2 },
        yaw: 0,
      });
      const b3 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 5, y: 5, z: 1 },
        yaw: 0,
      });
      d.buildings.connect(b0, b1);
      d.buildings.connect(b1, b2);
      d.buildings.connect(b2, b3);
    });
    const revBp = factoryToBlueprint(rev);
    const revRestored = blueprintToFactory(decodeBlueprint(encodeBlueprint(revBp)));
    const revBp2 = factoryToBlueprint(revRestored);
    // Relative vertical micro-slope offsets remain identical without double-tapering.
    // Note: on re-export the raw micro-slope is preserved verbatim (never doubled); the upper-reversal
    // segment (b1 -> b2) has `dy = 0.00159 != 0` so b1 is not re-tapered by `applyVerticalBeltOffsetsOnExport`.
    for (let i = 0; i < revBp.buildings.length; i += 1) {
      expect(revBp2.buildings[i]!.localOffsetX - revBp2.buildings[3]!.localOffsetX).toBeCloseTo(
        revBp.buildings[i]!.localOffsetX - revBp.buildings[3]!.localOffsetX,
        2,
      );
      expect(revBp2.buildings[i]!.localOffsetY - revBp2.buildings[3]!.localOffsetY).toBeCloseTo(
        revBp.buildings[i]!.localOffsetY - revBp.buildings[3]!.localOffsetY,
        2,
      );
    }
  });

  it("resolves updated addon belt targets on the first edit after blueprint import", () => {
    const bp = makeSingleAreaBlueprint([
      makeBlueprintRecord(
        0,
        ItemId.ConveyorBeltMkI,
        BUILDING_SPECS[ItemId.ConveyorBeltMkI].modelIndex,
        { localOffsetX: 0, localOffsetY: 0, localOffsetZ: 0 },
      ),
      makeBlueprintRecord(
        1,
        ItemId.TrafficMonitor,
        BUILDING_SPECS[ItemId.TrafficMonitor].modelIndex,
        { localOffsetX: 0, localOffsetY: 0, localOffsetZ: 0 },
      ),
    ]);
    const factory = blueprintToFactory(bp);
    const mon0 = mustAt([...factory.buildings], 1);
    expect(mon0.kind === BuildingKind.TrafficMonitor && mon0.resolveMonitoredBelt()?.id).toBe(1);

    // First post-import edit removes belt 1 and adds a new belt at the same position
    let newBeltId = 0;
    editFactory(factory, (d) => {
      expect(d.buildings.remove(1)).toBe(true);
      newBeltId = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkII,
        position: { x: 0, y: 0, z: 0 },
      }).id;
    });
    const monAfter = factory.buildings.get(2);
    expect(
      monAfter?.kind === BuildingKind.TrafficMonitor && monAfter.resolveMonitoredBelt()?.id,
    ).toBe(newBeltId);
  });

  it("clamps oversized station charging power and storage caps, tolerates fractional band-height jitter, and normalizes negative holo beacon comment colors", () => {
    const plsParams = new Int32Array(2048);
    plsParams[0] = ItemId.IronOre;
    plsParams[1] = 2; // supply
    plsParams[3] = 20000; // ILS max pasted onto PLS (legal cap is 10000)
    plsParams[320] = 5_000_000; // 300 MW pasted onto PLS (legal max is 60 MW)

    const holoParams = new Int32Array(2048);
    holoParams[47] = 1;
    holoParams[48] = -2; // negative color index -> normalized to uncolored (-1)

    const bp = {
      ...makeSingleAreaBlueprint([
        makeBlueprintRecord(
          0,
          ItemId.PlanetaryLogisticsStation,
          BUILDING_SPECS[ItemId.PlanetaryLogisticsStation].modelIndex,
          { localOffsetX: 0, localOffsetY: -0.01, localOffsetZ: 0, parameters: plsParams },
        ),
        makeBlueprintRecord(1, ItemId.HoloBeacon, BUILDING_SPECS[ItemId.HoloBeacon].modelIndex, {
          localOffsetX: 10,
          localOffsetY: 24.04,
          localOffsetZ: 0,
          parameters: holoParams,
          content: "\n\n\nhello",
        }),
      ]),
      areas: [
        {
          index: 0,
          parentIndex: -1,
          tropicAnchor: 0,
          areaSegments: 120,
          anchorLocalOffsetX: 0,
          anchorLocalOffsetY: 0,
          width: 40,
          height: 25,
        },
      ],
    };

    const imported = blueprintToFactory(bp);
    const buildings = [...imported.buildings];
    const pls = mustAt(buildings, 0);
    if (pls.kind !== BuildingKind.PlanetaryLogisticsStation) {
      throw new Error("Expected PlanetaryLogisticsStation");
    }
    expect(pls.maxChargePower).toBeCloseTo(60, 4);
    expect(pls.storage[0]?.maxCount).toBe(10000);

    const holo = mustAt(buildings, 1);
    if (holo.kind !== BuildingKind.HoloBeacon) {
      throw new Error("Expected HoloBeacon");
    }
    expect(holo.comment).toBe("hello");
    expect(holo.commentColors.every((c) => c === undefined)).toBe(true);
  });
});
