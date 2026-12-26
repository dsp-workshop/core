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
  cloneFactory,
  createFactory,
  createHistory,
  DiagnosticCode,
  decodeFactory,
  diagnoseFactory,
  diagnoseMerge,
  EnergyExchangerMode,
  editFactory,
  encodeFactory,
  FactoryError,
  FactoryErrorCode,
  factoryToBlueprint,
  filterFactory,
  ItemId,
  RayReceiverMode,
} from "@dspws/core";
import { describe, expect, it } from "vitest";
import { BUILDING_SPECS } from "../../src/catalog.js";
import { crc32 } from "../../src/math/crc32.js";
import { computeSphericalSlotGrid } from "../../src/math/planet.js";
import {
  GRID_METRES,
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
  return computeSphericalSlotGrid(pos, yaw, local.position);
}

function expectFactoryError(fn: () => void, code: FactoryErrorCode): void {
  try {
    fn();
    expect.unreachable(`Expected FactoryError(${code})`);
  } catch (err) {
    expect(err).toBeInstanceOf(FactoryError);
    expect((err as FactoryError).code).toBe(code);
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
    localOffsetX: index * 10,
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
    shortDesc: "Power Test Blueprint",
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

describe("Power & energy buildings and 3-layer power capabilities", () => {
  it("supports all 9 power & energy buildings with ports, slots, mutable modes, validation, and undo/redo", () => {
    const factory = createFactory();
    const history = createHistory(factory);

    let windId = 0;
    let thermalId = 0;
    let solarId = 0;
    let accId = 0;
    let rayId = 0;
    let exchangerId = 0;
    let starId = 0;
    let fusionId = 0;
    let geoId = 0;

    editFactory(factory, (d) => {
      const wind = d.buildings.add({ itemId: ItemId.WindTurbine, position: { x: 0, y: 0, z: 0 } });
      const thermal = d.buildings.add({
        itemId: ItemId.ThermalPowerPlant,
        position: { x: 10, y: 0, z: 0 },
      });
      const solar = d.buildings.add({ itemId: ItemId.SolarPanel, position: { x: 20, y: 0, z: 0 } });
      const acc = d.buildings.add({ itemId: ItemId.Accumulator, position: { x: 30, y: 0, z: 0 } });
      const ray = d.buildings.add({
        itemId: ItemId.RayReceiver,
        position: { x: 40, y: 0, z: 0 },
        yaw: 90,
      });
      const exchanger = d.buildings.add({
        itemId: ItemId.EnergyExchanger,
        position: { x: 55, y: 0, z: 0 },
        yaw: 0,
      });
      const star = d.buildings.add({
        itemId: ItemId.ArtificialStar,
        position: { x: 70, y: 0, z: 0 },
      });
      const fusion = d.buildings.add({
        itemId: ItemId.MiniFusionPowerPlant,
        position: { x: 85, y: 0, z: 0 },
      });
      const geo = d.buildings.add({
        itemId: ItemId.GeothermalPowerStation,
        position: { x: 100, y: 0, z: 0 },
      });

      expect(wind.kind).toBe(BuildingKind.WindTurbine);
      expect(thermal.kind).toBe(BuildingKind.ThermalPowerPlant);
      expect(thermal.slots).toHaveLength(5);
      expect(solar.kind).toBe(BuildingKind.SolarPanel);
      expect(acc.kind).toBe(BuildingKind.Accumulator);
      expect(ray.kind).toBe(BuildingKind.RayReceiver);
      expect(ray.ports).toHaveLength(2);
      expect(ray.mode).toBe(RayReceiverMode.PowerGeneration);
      expect(exchanger.kind).toBe(BuildingKind.EnergyExchanger);
      expect(exchanger.ports).toHaveLength(4);
      expect(exchanger.mode).toBe(EnergyExchangerMode.Idle);
      expect(star.kind).toBe(BuildingKind.ArtificialStar);
      expect(star.slots).toHaveLength(4);
      expect(star.sandboxBoost).toBe(false);
      expect(fusion.kind).toBe(BuildingKind.MiniFusionPowerPlant);
      expect(fusion.slots).toHaveLength(5);
      expect(geo.kind).toBe(BuildingKind.GeothermalPowerStation);

      // Mutate modes and validate invalid values
      ray.mode = RayReceiverMode.PhotonGeneration;
      expect(ray.mode).toBe(RayReceiverMode.PhotonGeneration);
      expectFactoryError(() => {
        ray.mode = 99 as unknown as RayReceiverMode;
      }, FactoryErrorCode.INVALID_ARGUMENT);

      exchanger.mode = EnergyExchangerMode.Charge;
      expect(exchanger.mode).toBe(EnergyExchangerMode.Charge);
      exchanger.mode = EnergyExchangerMode.Discharge;
      expect(exchanger.mode).toBe(EnergyExchangerMode.Discharge);
      expectFactoryError(() => {
        exchanger.mode = 2 as unknown as EnergyExchangerMode;
      }, FactoryErrorCode.INVALID_ARGUMENT);

      star.sandboxBoost = true;
      expect(star.sandboxBoost).toBe(true);
      expectFactoryError(() => {
        star.sandboxBoost = 1 as unknown as boolean;
      }, FactoryErrorCode.INVALID_ARGUMENT);

      // Connect belts to RayReceiver (2 ports) and EnergyExchanger (4 ports)
      const rayIn = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: portWorldPos(ItemId.RayReceiver, { x: 40, y: 0, z: 0 }, 90, 0),
      });
      const rayOut = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: portWorldPos(ItemId.RayReceiver, { x: 40, y: 0, z: 0 }, 90, 1),
      });
      d.buildings.connect(rayIn, mustAt(ray.ports, 0));
      d.buildings.connect(mustAt(ray.ports, 1), rayOut);

      const exIn = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: portWorldPos(ItemId.EnergyExchanger, { x: 55, y: 0, z: 0 }, 0, 0),
      });
      const exOut = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: portWorldPos(ItemId.EnergyExchanger, { x: 55, y: 0, z: 0 }, 0, 3),
      });
      d.buildings.connect(exIn, mustAt(exchanger.ports, 0));
      d.buildings.connect(mustAt(exchanger.ports, 3), exOut);

      // Connect sorters to ThermalPowerPlant, ArtificialStar, and MiniFusionPowerPlant slots
      for (const [building, itemId, pos] of [
        [thermal, ItemId.ThermalPowerPlant, { x: 10, y: 0, z: 0 }],
        [star, ItemId.ArtificialStar, { x: 70, y: 0, z: 0 }],
        [fusion, ItemId.MiniFusionPowerPlant, { x: 85, y: 0, z: 0 }],
      ] as const) {
        const sPos = slotWorldPos(itemId, pos, 0, 0);
        const belt = d.buildings.add({
          itemId: ItemId.ConveyorBeltMkI,
          position: { x: sPos.x, y: sPos.y - 1, z: sPos.z },
        });
        const sorter = d.buildings.add({
          itemId: ItemId.SorterMkI,
          input: {
            position: { x: sPos.x, y: sPos.y - 1, z: sPos.z },
            rotation: { x: 0, y: 0, z: 0, w: 1 },
          },
          output: { position: sPos, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        });
        d.buildings.connect(belt, sorter);
        d.buildings.connect(sorter, mustAt(building.slots, 0));
      }

      windId = wind.id;
      thermalId = thermal.id;
      solarId = solar.id;
      accId = acc.id;
      rayId = ray.id;
      exchangerId = exchanger.id;
      starId = star.id;
      fusionId = fusion.id;
      geoId = geo.id;
    });

    // Undo/redo on mutable power settings
    editFactory(factory, (d) => {
      const ray = d.buildings.get(rayId);
      const ex = d.buildings.get(exchangerId);
      const star = d.buildings.get(starId);
      if (
        ray?.kind !== BuildingKind.RayReceiver ||
        ex?.kind !== BuildingKind.EnergyExchanger ||
        star?.kind !== BuildingKind.ArtificialStar
      ) {
        throw new Error("Expected ray, exchanger, star");
      }
      ray.mode = RayReceiverMode.PowerGeneration;
      ex.mode = EnergyExchangerMode.Charge;
      star.sandboxBoost = false;
    });

    expect(history.undo()).toBe(true);
    {
      const ray = factory.buildings.get(rayId);
      const ex = factory.buildings.get(exchangerId);
      const star = factory.buildings.get(starId);
      if (
        ray?.kind !== BuildingKind.RayReceiver ||
        ex?.kind !== BuildingKind.EnergyExchanger ||
        star?.kind !== BuildingKind.ArtificialStar
      ) {
        throw new Error("Expected ray, exchanger, star");
      }
      expect(ray.mode).toBe(RayReceiverMode.PhotonGeneration);
      expect(ex.mode).toBe(EnergyExchangerMode.Discharge);
      expect(star.sandboxBoost).toBe(true);
    }

    // Clone, filter, merge, snapshot codec, and blueprint round-trip
    const cloned = cloneFactory(factory);
    expect(cloned.buildings.size).toBe(factory.buildings.size);

    const subset = cloneFactory(filterFactory(factory, [windId, solarId, accId, geoId]));
    expect([...subset.buildings].map((b) => b.kind)).toEqual([
      BuildingKind.WindTurbine,
      BuildingKind.SolarPanel,
      BuildingKind.Accumulator,
      BuildingKind.GeothermalPowerStation,
    ]);

    const merged = createFactory();
    const { buildings: idMap } = editFactory(merged, (d) =>
      d.merge(factory, { anchor: { x: 200, y: 0, z: 0 } }),
    );
    expect(idMap.size).toBe(factory.buildings.size);

    const snapshotRt = decodeFactory(encodeFactory(factory));
    const snapRay = snapshotRt.buildings.get(rayId);
    const snapEx = snapshotRt.buildings.get(exchangerId);
    const snapStar = snapshotRt.buildings.get(starId);
    expect(snapRay?.kind === BuildingKind.RayReceiver && snapRay.mode).toBe(
      RayReceiverMode.PhotonGeneration,
    );
    expect(snapEx?.kind === BuildingKind.EnergyExchanger && snapEx.mode).toBe(
      EnergyExchangerMode.Discharge,
    );
    expect(snapStar?.kind === BuildingKind.ArtificialStar && snapStar.sandboxBoost).toBe(true);

    const bp1 = factoryToBlueprint(factory);
    // Verify exact native blueprint parameter encodings
    const rayRec = bp1.buildings.find((b) => b.itemId === ItemId.RayReceiver);
    const exRec = bp1.buildings.find((b) => b.itemId === ItemId.EnergyExchanger);
    const starRec = bp1.buildings.find((b) => b.itemId === ItemId.ArtificialStar);
    const geoRec = bp1.buildings.find((b) => b.itemId === ItemId.GeothermalPowerStation);
    expect([...(rayRec?.parameters ?? [])]).toEqual([ItemId.CriticalPhoton]);
    expect([...(exRec?.parameters ?? [])]).toEqual([-1]);
    expect([...(starRec?.parameters ?? [])]).toEqual([1]);
    expect([...(geoRec?.parameters ?? [])]).toEqual([0]);

    const bpRt = blueprintToFactory(decodeBlueprint(encodeBlueprint(bp1)));
    expect(bpRt.buildings.size).toBe(factory.buildings.size);
    const bpBuildings = [...bpRt.buildings];
    const bpRay = bpBuildings.find((b) => b.kind === BuildingKind.RayReceiver);
    const bpEx = bpBuildings.find((b) => b.kind === BuildingKind.EnergyExchanger);
    const bpStar = bpBuildings.find((b) => b.kind === BuildingKind.ArtificialStar);
    const bpThermal = bpBuildings.find((b) => b.kind === BuildingKind.ThermalPowerPlant);
    const bpFusion = bpBuildings.find((b) => b.kind === BuildingKind.MiniFusionPowerPlant);
    if (
      bpRay?.kind !== BuildingKind.RayReceiver ||
      bpEx?.kind !== BuildingKind.EnergyExchanger ||
      bpStar?.kind !== BuildingKind.ArtificialStar ||
      bpThermal?.kind !== BuildingKind.ThermalPowerPlant ||
      bpFusion?.kind !== BuildingKind.MiniFusionPowerPlant
    ) {
      throw new Error("Expected round-tripped power buildings");
    }
    expect(bpRay.mode).toBe(RayReceiverMode.PhotonGeneration);
    expect(bpRay.ports[0]?.inputBelt).toBeDefined();
    expect(bpRay.ports[1]?.outputBelt).toBeDefined();
    expect(bpEx.mode).toBe(EnergyExchangerMode.Discharge);
    expect(bpEx.ports[0]?.inputBelt).toBeDefined();
    expect(bpEx.ports[3]?.outputBelt).toBeDefined();
    expect(bpStar.sandboxBoost).toBe(true);
    expect(bpStar.slots[0]?.inputSorter).toBeDefined();
    expect(bpThermal.slots[0]?.inputSorter).toBeDefined();
    expect(bpFusion.slots[0]?.inputSorter).toBeDefined();

    // Verify all 9 IDs were created
    expect(
      [windId, thermalId, solarId, accId, rayId, exchangerId, starId, fusionId, geoId].every(
        (id) => id > 0,
      ),
    ).toBe(true);

    history.dispose();
  });

  it("enforces 3-layer power capabilities: CanConnectPower vs CanSupplyPower vs CanConsumePower, terminals, and plugs", () => {
    const factory = createFactory();
    let windId = 0;
    let solarId = 0;
    let accId = 0;
    let geoId = 0;
    let asmNearWindId = 0;
    let asmNearSolarId = 0;
    let sorterId = 0;

    editFactory(factory, (d) => {
      // WindTurbine (connect=16.5m, cover=10.5m) at x=0
      const wind = d.buildings.add({ itemId: ItemId.WindTurbine, position: { x: 0, y: 0, z: 0 } });
      // SolarPanel (connect=6.75m, cover=0) at x=10 (~12.57m from wind <= max(16.5, 6.75))
      const solar = d.buildings.add({ itemId: ItemId.SolarPanel, position: { x: 10, y: 0, z: 0 } });
      // Accumulator (connect=4.2m, cover=0) at x=14 (~5.03m from solar <= 6.75m, ~17.59m > 16.5m from wind)
      const acc = d.buildings.add({ itemId: ItemId.Accumulator, position: { x: 14, y: 0, z: 0 } });
      // Geothermal (connect=22.0m, cover=0) at x=30 (~20.11m from acc <= 22.0m, ~25.13m > 22.0m from solar)
      const geo = d.buildings.add({
        itemId: ItemId.GeothermalPowerStation,
        position: { x: 30, y: 0, z: 0 },
      });

      // Assembler inside WindTurbine cover (x=4 -> ~5.03m <= 10.5m)
      const asmNearWind = d.buildings.add({
        itemId: ItemId.AssemblingMachineMkI,
        position: { x: 4, y: 0, z: 0 },
      });
      // Assembler next to SolarPanel (x=12 -> ~15.08m > 10.5m from wind, ~2.51m from solar) -> NOT powered because solar coverRadius === 0
      const asmNearSolar = d.buildings.add({
        itemId: ItemId.AssemblingMachineMkI,
        position: { x: 12, y: 0, z: 0 },
      });
      // Sorter with input inside WindTurbine cover
      const sorter = d.buildings.add({
        itemId: ItemId.SorterMkI,
        input: { position: { x: 2, y: 1, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        output: { position: { x: 2, y: 2, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      });

      windId = wind.id;
      solarId = solar.id;
      accId = acc.id;
      geoId = geo.id;
      asmNearWindId = asmNearWind.id;
      asmNearSolarId = asmNearSolar.id;
      sorterId = sorter.id;
    });

    const wind = factory.buildings.get(windId);
    const solar = factory.buildings.get(solarId);
    const acc = factory.buildings.get(accId);
    const geo = factory.buildings.get(geoId);
    const asmNearWind = factory.buildings.get(asmNearWindId);
    const asmNearSolar = factory.buildings.get(asmNearSolarId);
    const sorter = factory.buildings.get(sorterId);

    if (
      wind?.kind !== BuildingKind.WindTurbine ||
      solar?.kind !== BuildingKind.SolarPanel ||
      acc?.kind !== BuildingKind.Accumulator ||
      geo?.kind !== BuildingKind.GeothermalPowerStation ||
      asmNearWind?.kind !== BuildingKind.AssemblingMachine ||
      asmNearSolar?.kind !== BuildingKind.AssemblingMachine ||
      sorter?.kind !== BuildingKind.Sorter
    ) {
      throw new Error("Expected power network test buildings");
    }

    // CanConnectPower chain: wind <-> solar <-> acc <-> geo
    expect(wind.resolveConnectedPowerNodes().map((n) => n.id)).toEqual([solarId]);
    expect(
      solar
        .resolveConnectedPowerNodes()
        .map((n) => n.id)
        .sort((a, b) => a - b),
    ).toEqual([windId, accId]);
    expect(
      acc
        .resolveConnectedPowerNodes()
        .map((n) => n.id)
        .sort((a, b) => a - b),
    ).toEqual([solarId, geoId]);
    expect(geo.resolveConnectedPowerNodes().map((n) => n.id)).toEqual([accId]);

    // Zero-radius power nodes do NOT expose resolvePoweredBuildings
    expect("resolvePoweredBuildings" in solar).toBe(false);
    expect("resolvePoweredBuildings" in acc).toBe(false);
    expect("resolvePoweredBuildings" in geo).toBe(false);

    // WindTurbine supplies asmNearWind and sorter, NOT asmNearSolar (out of wind radius, solar doesn't supply)
    expect(
      wind
        .resolvePoweredBuildings()
        .map((b) => b.id)
        .sort((a, b) => a - b),
    ).toEqual([asmNearWindId, sorterId]);
    expect(asmNearWind.resolvePowerSuppliers().map((n) => n.id)).toEqual([windId]);
    expect(asmNearSolar.resolvePowerSuppliers()).toEqual([]);
    expect(sorter.resolvePowerSuppliers().map((n) => n.id)).toEqual([windId]);

    // resolvePowerTerminal and resolvePowerPlug return world grid coordinates
    const windTerminal = wind.resolvePowerTerminal();
    const expectedWindOffset = toGrid(BUILDING_SPECS[ItemId.WindTurbine].powerPoint);
    expect(windTerminal.x).toBeCloseTo(expectedWindOffset.x, 4);
    expect(windTerminal.y).toBeCloseTo(expectedWindOffset.y, 4);
    expect(windTerminal.z).toBeCloseTo(expectedWindOffset.z, 4);

    expect(asmNearWind.resolvePowerPlug()).toEqual({ x: 4, y: 0, z: 0 });
    expect(sorter.resolvePowerPlug()).toEqual({ x: 2, y: 1, z: 0 });
  });

  it("normalizes AccumulatorFull (2207) on blueprint import and validates native parameters", () => {
    // AccumulatorFull (2207) placed in a blueprint normalizes to Accumulator (2206)
    const bpFullAcc = makeSingleAreaBlueprint([
      makeBlueprintRecord(0, ItemId.AccumulatorFull, BUILDING_SPECS[ItemId.Accumulator].modelIndex),
    ]);
    const factory = blueprintToFactory(bpFullAcc);
    const acc = mustAt([...factory.buildings], 0);
    expect(acc.kind).toBe(BuildingKind.Accumulator);
    expect(acc.itemId).toBe(ItemId.Accumulator);
    const reexported = factoryToBlueprint(factory);
    expect(mustAt(reexported.buildings, 0).itemId).toBe(ItemId.Accumulator);

    // Geothermal ignores non-zero runtime baseRuinId on import and always exports [0]
    const bpGeo = makeSingleAreaBlueprint([
      makeBlueprintRecord(
        0,
        ItemId.GeothermalPowerStation,
        BUILDING_SPECS[ItemId.GeothermalPowerStation].modelIndex,
        { parameters: Int32Array.of(42) },
      ),
    ]);
    const geoFactory = blueprintToFactory(bpGeo);
    expect(mustAt([...geoFactory.buildings], 0).kind).toBe(BuildingKind.GeothermalPowerStation);
    expect([...mustAt(factoryToBlueprint(geoFactory).buildings, 0).parameters]).toEqual([0]);

    // Out-of-range blueprint parameters normalize to match DSP ApplyPrebuildParametersToEntity
    const rrIgnored = blueprintToFactory(
      makeSingleAreaBlueprint([
        makeBlueprintRecord(0, ItemId.RayReceiver, BUILDING_SPECS[ItemId.RayReceiver].modelIndex, {
          parameters: Int32Array.of(ItemId.IronIngot),
        }),
      ]),
    );
    const rrB = mustAt([...rrIgnored.buildings], 0);
    expect(rrB.kind === BuildingKind.RayReceiver && rrB.mode).toBe(0);

    const eeClamped = blueprintToFactory(
      makeSingleAreaBlueprint([
        makeBlueprintRecord(
          0,
          ItemId.EnergyExchanger,
          BUILDING_SPECS[ItemId.EnergyExchanger].modelIndex,
          { parameters: Int32Array.of(5) },
        ),
        makeBlueprintRecord(
          1,
          ItemId.EnergyExchanger,
          BUILDING_SPECS[ItemId.EnergyExchanger].modelIndex,
          { localOffsetX: 10, parameters: Int32Array.of(-5) },
        ),
      ]),
    );
    const eeBuildings = [...eeClamped.buildings];
    expect(eeBuildings[0]?.kind === BuildingKind.EnergyExchanger && eeBuildings[0].mode).toBe(1);
    expect(eeBuildings[1]?.kind === BuildingKind.EnergyExchanger && eeBuildings[1].mode).toBe(-1);

    const starIgnored = blueprintToFactory(
      makeSingleAreaBlueprint([
        makeBlueprintRecord(
          0,
          ItemId.ArtificialStar,
          BUILDING_SPECS[ItemId.ArtificialStar].modelIndex,
          { parameters: Int32Array.of(2) },
        ),
      ]),
    );
    const starB = mustAt([...starIgnored.buildings], 0);
    expect(starB.kind === BuildingKind.ArtificialStar && starB.sandboxBoost).toBe(false);
  });

  it("diagnoses WIND_TOO_CLOSE (10.5m), GEOTHERMAL_TOO_CLOSE (12m), POWER_TOO_CLOSE (3.5m), and Accumulator exemption", () => {
    // WindTurbine - WindTurbine: < 10.5m -> WIND_TOO_CLOSE; > 10.5m -> OK
    const fWindClose = createFactory();
    editFactory(fWindClose, (d) => {
      d.buildings.add({ itemId: ItemId.WindTurbine, position: { x: 0, y: 0, z: 0 } });
      d.buildings.add({
        itemId: ItemId.WindTurbine,
        position: { x: 10.4 / GRID_METRES, y: 0, z: 0 },
      });
    });
    expect(diagnoseFactory(fWindClose).some((d) => d.code === DiagnosticCode.WIND_TOO_CLOSE)).toBe(
      true,
    );

    const fWindOk = createFactory();
    editFactory(fWindOk, (d) => {
      d.buildings.add({ itemId: ItemId.WindTurbine, position: { x: 0, y: 0, z: 0 } });
      d.buildings.add({
        itemId: ItemId.WindTurbine,
        position: { x: 10.6 / GRID_METRES, y: 0, z: 0 },
      });
    });
    expect(diagnoseFactory(fWindOk)).toEqual([]);

    // Geothermal - Geothermal: < 12.0m -> GEOTHERMAL_TOO_CLOSE; > 12.0m -> OK
    const fGeoClose = createFactory();
    editFactory(fGeoClose, (d) => {
      d.buildings.add({ itemId: ItemId.GeothermalPowerStation, position: { x: 0, y: 0, z: 0 } });
      d.buildings.add({
        itemId: ItemId.GeothermalPowerStation,
        position: { x: 11.9 / GRID_METRES, y: 0, z: 0 },
      });
    });
    expect(
      diagnoseFactory(fGeoClose).some((d) => d.code === DiagnosticCode.GEOTHERMAL_TOO_CLOSE),
    ).toBe(true);

    const fGeoOk = createFactory();
    editFactory(fGeoOk, (d) => {
      d.buildings.add({ itemId: ItemId.GeothermalPowerStation, position: { x: 0, y: 0, z: 0 } });
      d.buildings.add({
        itemId: ItemId.GeothermalPowerStation,
        position: { x: 12.1 / GRID_METRES, y: 0, z: 0 },
      });
    });
    expect(diagnoseFactory(fGeoOk)).toEqual([]);

    // Non-accumulator power nodes < 3.5m -> POWER_TOO_CLOSE; > 3.5m -> OK
    const fPowerClose = createFactory();
    editFactory(fPowerClose, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 0, z: 0 } });
      d.buildings.add({
        itemId: ItemId.TeslaTower,
        position: { x: 3.4 / GRID_METRES, y: 0, z: 0 },
      });
    });
    expect(
      diagnoseFactory(fPowerClose).some((d) => d.code === DiagnosticCode.POWER_TOO_CLOSE),
    ).toBe(true);

    const fPowerOk = createFactory();
    editFactory(fPowerOk, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 0, z: 0 } });
      d.buildings.add({
        itemId: ItemId.TeslaTower,
        position: { x: 3.6 / GRID_METRES, y: 0, z: 0 },
      });
    });
    expect(diagnoseFactory(fPowerOk)).toEqual([]);

    // Accumulator is exempt from POWER_TOO_CLOSE (adjacent Accumulators at 3.2m don't trigger POWER_TOO_CLOSE)
    const fAccClose = createFactory();
    editFactory(fAccClose, (d) => {
      d.buildings.add({ itemId: ItemId.Accumulator, position: { x: 0, y: 0, z: 0 } });
      d.buildings.add({
        itemId: ItemId.Accumulator,
        position: { x: 3.2 / GRID_METRES, y: 0, z: 0 },
      });
    });
    expect(diagnoseFactory(fAccClose).some((d) => d.code === DiagnosticCode.POWER_TOO_CLOSE)).toBe(
      false,
    );

    // Cross-factory diagnoseMerge catches WIND_TOO_CLOSE and POWER_TOO_CLOSE
    const target = createFactory();
    const source = createFactory();
    editFactory(target, (d) => {
      d.buildings.add({ itemId: ItemId.WindTurbine, position: { x: 0, y: 0, z: 0 } });
    });
    editFactory(source, (d) => {
      d.buildings.add({ itemId: ItemId.WindTurbine, position: { x: 0, y: 0, z: 0 } });
    });
    expect(
      diagnoseMerge(target, source, { anchor: { x: 10.4 / GRID_METRES, y: 0, z: 0 } }).some(
        (d) => d.code === DiagnosticCode.WIND_TOO_CLOSE,
      ),
    ).toBe(true);
    expect(
      diagnoseMerge(target, source, { anchor: { x: 10.6 / GRID_METRES, y: 0, z: 0 } }),
    ).toEqual([]);
  });

  it("rejects corrupted EnergyExchanger mutually exclusive flags in snapshot codec-v1", () => {
    const factory = createFactory();
    editFactory(factory, (d) => {
      const ex = d.buildings.add({
        itemId: ItemId.EnergyExchanger,
        position: { x: 0, y: 0, z: 0 },
      });
      ex.mode = EnergyExchangerMode.Charge;
    });
    const encoded = encodeFactory(factory);
    const mutated = encoded.slice();
    const view = new DataView(mutated.buffer, mutated.byteOffset, mutated.byteLength);
    // Single-building dense record layout: HEADER (60) + id(4)+itemId(2)+variant(1)+9*f32(36) = 103
    const flagsOffset = 103;
    expect(view.getUint32(flagsOffset, true)).toBe(0x40);
    view.setUint32(flagsOffset, 0x40 | 0x80, true);
    view.setUint32(mutated.byteLength - 4, crc32(mutated, 0, mutated.byteLength - 4), true);

    expectFactoryError(() => decodeFactory(mutated), FactoryErrorCode.INVALID_BYTES);
  });
});
