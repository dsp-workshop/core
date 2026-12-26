import { type Blueprint, type BlueprintBuilding, BlueprintLayout } from "@dspws/blueprint";
import { describe, expect, it } from "vitest";
import { BUILDING_SPECS } from "../../src/catalog.js";
import {
  BuildingKind,
  blueprintToFactory,
  createFactory,
  DiagnosticCode,
  decodeFactory,
  diagnoseFactory,
  diagnoseMerge,
  editFactory,
  encodeFactory,
  FactoryError,
  FactoryErrorCode,
  factoryToBlueprint,
  ItemId,
  RecipeId,
  type SprayCoater,
} from "../../src/index.js";
import { LAYER_METRES } from "../../src/math/vec3.js";

function makeRecord(
  index: number,
  itemId: ItemId,
  overrides: Partial<BlueprintBuilding> = {},
): BlueprintBuilding {
  const spec = BUILDING_SPECS[itemId as keyof typeof BUILDING_SPECS];
  return {
    index,
    areaIndex: 0,
    localOffsetX: 0,
    localOffsetY: 0,
    localOffsetZ: 0,
    yaw: 0,
    itemId,
    modelIndex: spec.modelIndex,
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

function makeSingleArea(
  areaSegments: number,
  width: number,
  height: number,
  buildings: BlueprintBuilding[],
): Blueprint {
  return {
    layout: BlueprintLayout.OneIcon,
    icon0: 0,
    icon1: 0,
    icon2: 0,
    icon3: 0,
    icon4: 0,
    timeTicks: 638000000000000000n,
    gameVersion: "0.10.35.29659",
    shortDesc: "parity",
    desc: "",
    cursorOffsetX: Math.trunc(width / 2),
    cursorOffsetY: Math.trunc(height / 2),
    cursorTargetArea: 0,
    dragBoxSizeX: width,
    dragBoxSizeY: height,
    primaryAreaIdx: 0,
    areas: [
      {
        index: 0,
        parentIndex: -1,
        tropicAnchor: 0,
        areaSegments,
        anchorLocalOffsetX: 0,
        anchorLocalOffsetY: 0,
        width,
        height,
      },
    ],
    buildings,
    patch: 1,
  };
}

describe("DSP blueprint-paste parity", () => {
  it("distinguishes exact BELT_OVERLAP hash buckets from >0.2m parallel belts", () => {
    const clearFactory = createFactory();
    editFactory(clearFactory, (d) => {
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 10, y: 0, z: 0 } });
      // 0.16 grid ~= 0.2013 m > BUCKET_WIDTH (0.200001234567891 m)
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 10.16, y: 0, z: 0 } });
    });
    expect(
      diagnoseFactory(clearFactory).filter((d) => d.code === DiagnosticCode.BELT_OVERLAP),
    ).toEqual([]);

    const overlapFactory = createFactory();
    editFactory(overlapFactory, (d) => {
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 10, y: 0, z: 0 } });
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 10.05, y: 0, z: 0 } });
    });
    expect(
      diagnoseFactory(overlapFactory).filter((d) => d.code === DiagnosticCode.BELT_OVERLAP),
    ).toHaveLength(1);
  });

  it("allows negative-z belts in OUT_OF_HEIGHT and applies ±0.5m NEED_GROUND tolerance", () => {
    const factory = createFactory();
    editFactory(factory, (d) => {
      // Negative belt elevation is valid in DSP CheckBuildConditions (no -0.1 lower bound).
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 0, z: -0.15 } });
      // Tiny natural terrain offset (0.0112 layers ~= 1.5 cm) passes NEED_GROUND.
      d.buildings.add({ itemId: ItemId.PlasmaTurret, position: { x: 20, y: 0, z: 0.0112 } });
      // Floating non-stackable building (z = 1) still triggers NEED_GROUND.
      d.buildings.add({ itemId: ItemId.AssemblingMachineMkI, position: { x: 40, y: 0, z: 1 } });
      // Illegal underground miner (z = -1.5) still triggers NEED_GROUND.
      d.buildings.add({ itemId: ItemId.MiningMachine, position: { x: 60, y: 0, z: -1.5 } });
      // Planet-center degeneracy (< 1.0 m radius) triggers OUT_OF_HEIGHT.
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 80, y: 0, z: -150 } });
    });
    const diags = diagnoseFactory(factory);
    const outOfHeight = diags.filter((d) => d.code === DiagnosticCode.OUT_OF_HEIGHT);
    const needGround = diags.filter((d) => d.code === DiagnosticCode.NEED_GROUND);
    expect(outOfHeight).toHaveLength(1);
    expect(needGround).toHaveLength(2);
  });

  it("accepts PLS stale storageIdx=6 from ILS downgrade and round-trips through snapshot codec", () => {
    const params = new Int32Array(2048);
    params[192] = 1; // Output
    params[193] = 6; // Stale ILS warper storageIdx on PLS
    const bp = makeSingleArea(200, 10, 10, [
      makeRecord(0, ItemId.PlanetaryLogisticsStation, { parameters: params }),
    ]);
    const factory = blueprintToFactory(bp);
    const pls = [...factory.buildings][0];
    expect(pls?.kind).toBe(BuildingKind.PlanetaryLogisticsStation);
    const decoded = decodeFactory(encodeFactory(factory));
    expect(decoded.buildings.size).toBe(1);
  });

  it("tolerates 0.2-row single-area boundary contraction on primary localOffsetY only", () => {
    const bp = makeSingleArea(120, 20, 25, [
      makeRecord(0, ItemId.TeslaTower, { localOffsetX: 0, localOffsetY: -0.74 }),
      makeRecord(1, ItemId.TeslaTower, { localOffsetX: 5, localOffsetY: 24.0 }),
    ]);
    const factory = blueprintToFactory(bp);
    expect(factory.buildings.size).toBe(2);
  });

  it("auto-syncs stacked Labs when base Lab is idle and infers Lab mode from short params", () => {
    const lapZ = BUILDING_SPECS[ItemId.MatrixLab].lapJoint.y / (4 / 3);
    const bp = makeSingleArea(200, 10, 10, [
      makeRecord(0, ItemId.MatrixLab, { parameters: new Int32Array(0) }),
      makeRecord(1, ItemId.MatrixLab, {
        localOffsetZ: lapZ,
        inputObjIndex: 0,
        inputFromSlot: 15,
        inputToSlot: 14,
        recipeId: RecipeId.ElectromagneticMatrix,
        parameters: Int32Array.of(1),
      }),
    ]);
    const factory = blueprintToFactory(bp);
    const labs = [...factory.buildings];
    expect(labs).toHaveLength(2);
    for (const lab of labs) {
      expect(lab.kind === BuildingKind.Lab && lab.recipeId).toBe(RecipeId.ElectromagneticMatrix);
    }
  });

  it("enforces STACK_LIMIT altitude index for DepotMkII stacked atop BattlefieldAnalysisBase", () => {
    const babJointZ = BUILDING_SPECS[ItemId.BattlefieldAnalysisBase].lapJoint.y / (4 / 3);
    const depotJointZ = BUILDING_SPECS[ItemId.DepotMkII].lapJoint.y / (4 / 3);
    const factory = createFactory();
    editFactory(factory, (d) => {
      const base = d.buildings.add({
        itemId: ItemId.BattlefieldAnalysisBase,
        position: { x: 0, y: 0, z: 0 },
      });
      // 6 depots on a BAB (altitude indices 2..7) fit cleanly.
      const first = d.buildings.add({
        itemId: ItemId.DepotMkII,
        position: { x: 0, y: 0, z: babJointZ },
        yaw: 90,
      });
      d.buildings.stack(first, base);
      let prev = first;
      for (let i = 1; i < 6; i += 1) {
        const next = d.buildings.add({
          itemId: ItemId.DepotMkII,
          position: { x: 0, y: 0, z: babJointZ + i * depotJointZ },
          yaw: 90,
        });
        d.buildings.stack(next, prev);
        prev = next;
      }
    });
    expect(diagnoseFactory(factory).filter((d) => d.code === DiagnosticCode.STACK_LIMIT)).toEqual(
      [],
    );

    // Adding a 7th depot at altitude index 8 triggers STACK_LIMIT in diagnoseMerge.
    const topDepot = createFactory();
    editFactory(topDepot, (d) => {
      d.buildings.add({
        itemId: ItemId.DepotMkII,
        position: { x: 0, y: 0, z: babJointZ + 6 * depotJointZ },
        yaw: 90,
      });
    });
    expect(
      diagnoseMerge(factory, topDepot).some((d) => d.code === DiagnosticCode.STACK_LIMIT),
    ).toBe(true);
  });

  it("checks POWER_TOO_CLOSE against Accumulator while exempting Accumulator-Accumulator", () => {
    const pair = createFactory();
    editFactory(pair, (d) => {
      d.buildings.add({ itemId: ItemId.Accumulator, position: { x: 0, y: 0, z: 0 } });
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 2.2, y: 0, z: 0 } });
    });
    expect(diagnoseFactory(pair).some((d) => d.code === DiagnosticCode.POWER_TOO_CLOSE)).toBe(true);

    // Incoming Accumulator is exempt in diagnoseMerge outer guard (BuildTool_BlueprintPaste.CheckBuildConditions).
    const existingTower = createFactory();
    const incomingAcc = createFactory();
    editFactory(existingTower, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 0, z: 0 } });
    });
    editFactory(incomingAcc, (d) => {
      d.buildings.add({ itemId: ItemId.Accumulator, position: { x: 2.2, y: 0, z: 0 } });
    });
    expect(
      diagnoseMerge(existingTower, incomingAcc).some(
        (d) => d.code === DiagnosticCode.POWER_TOO_CLOSE,
      ),
    ).toBe(false);
  });

  it("merges cover-paste duplicate out-of-range RayReceiver belt stubs and rewires sorters", () => {
    const bp = makeSingleArea(200, 10, 10, [
      makeRecord(0, ItemId.RayReceiver, { localOffsetX: 0, localOffsetY: 0 }),
      // Duplicate stub belt targeting inert out-of-range port slot 2
      makeRecord(1, ItemId.ConveyorBeltMkI, {
        localOffsetX: 0,
        localOffsetY: 1,
        outputObjIndex: 0,
        outputFromSlot: 0,
        outputToSlot: 2,
      }),
      // Coincident valid stub belt targeting slot 0
      makeRecord(2, ItemId.ConveyorBeltMkI, {
        localOffsetX: 0,
        localOffsetY: 1,
        outputObjIndex: 0,
        outputFromSlot: 0,
        outputToSlot: 0,
      }),
      // Sorter originally attached to duplicate stub 1 should rewire onto surviving belt 2
      makeRecord(3, ItemId.SorterMkI, {
        localOffsetX: 0,
        localOffsetY: 2,
        localOffsetX2: 0,
        localOffsetY2: 1,
        outputObjIndex: 1,
        outputFromSlot: 0,
        outputToSlot: -1,
      }),
    ]);
    const factory = blueprintToFactory(bp);
    expect(factory.buildings.size).toBe(3);
    // Sorter slot index is 2 because duplicate belt 1 was omitted (0=RR, 1=belt 2, 2=sorter 3).
    const belts = [...factory.buildings].filter((b) => b.kind === BuildingKind.ConveyorBelt);
    expect(belts).toHaveLength(1);
    const sorters = [...factory.buildings].filter((b) => b.kind === BuildingKind.Sorter);
    expect(sorters).toHaveLength(1);
    expect(sorters[0]?.output.belt?.id).toBe(belts[0]?.id);
  });

  it("computes negative multi-area cursorOffsetY for southern hemisphere blueprints", () => {
    const factory = createFactory();
    editFactory(factory, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: -120, z: 0 } });
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: -70, z: 0 } });
    });
    const bp = factoryToBlueprint(factory);
    expect(bp.areas.length).toBeGreaterThan(1);
    expect(bp.primaryAreaIdx).toBeGreaterThan(0);
    expect(bp.cursorOffsetY).toBeLessThan(0);
  });

  it("realigns non-equatorial single-area south-hemisphere blueprints and polar 18-degree yaw", () => {
    const bp = makeSingleArea(4, 20, 5, [
      makeRecord(0, ItemId.InterstellarLogisticsStation, { localOffsetX: 0, localOffsetY: 0 }),
      makeRecord(1, ItemId.TeslaTower, { localOffsetX: 5, localOffsetY: 0 }),
    ]);
    // Both at localOffsetY=0 collapse onto a pole if placed north, so strategy selects south band.
    const f = blueprintToFactory(bp);
    expect(f.buildings.size).toBe(2);
  });

  it("supports SprayCoater stack/unstack with narrowed stackBottom/stackTop handles", () => {
    const stepLayers = Math.fround(2.666667 / LAYER_METRES);
    const factory = createFactory();
    let s0Id = 0;
    let s1Id = 0;
    editFactory(factory, (d) => {
      const s0 = d.buildings.add({ itemId: ItemId.SprayCoater, position: { x: 0, y: 0, z: 0 } });
      const s1 = d.buildings.add({
        itemId: ItemId.SprayCoater,
        position: { x: 0, y: 0, z: stepLayers },
      });
      d.buildings.stack(s1, s0);
      s0Id = s0.id;
      s1Id = s1.id;
    });
    const r0 = factory.buildings.get(s0Id) as SprayCoater;
    const r1 = factory.buildings.get(s1Id) as SprayCoater;
    expect(r0.stackTop?.id).toBe(s1Id);
    expect(r1.stackBottom?.id).toBe(s0Id);
    editFactory(factory, (d) => {
      d.buildings.unstack(d.buildings.get(s1Id) as SprayCoater);
    });
    expect((factory.buildings.get(s0Id) as SprayCoater).stackTop).toBeUndefined();
    expect((factory.buildings.get(s1Id) as SprayCoater).stackBottom).toBeUndefined();
  });

  it("syncs all intermediate layers on 3-layer Lab stacks and survives snapshot round-trip", () => {
    const labStep = Math.fround(BUILDING_SPECS[ItemId.MatrixLab].lapJoint.y / LAYER_METRES);
    const bp = makeSingleArea(200, 10, 10, [
      makeRecord(0, ItemId.MatrixLab, {
        localOffsetZ: 0,
        recipeId: 0,
        parameters: Int32Array.of(0, 0),
      }),
      makeRecord(1, ItemId.MatrixLab, {
        localOffsetZ: labStep,
        inputObjIndex: 0,
        inputFromSlot: 15,
        inputToSlot: 14,
        recipeId: 0,
        parameters: Int32Array.of(0, 0),
      }),
      makeRecord(2, ItemId.MatrixLab, {
        localOffsetZ: Math.fround(labStep * 2),
        inputObjIndex: 1,
        inputFromSlot: 15,
        inputToSlot: 14,
        recipeId: RecipeId.ElectromagneticMatrix,
        parameters: Int32Array.of(1, 0),
      }),
    ]);
    const factory = blueprintToFactory(bp);
    for (const b of factory.buildings) {
      expect(b.kind).toBe(BuildingKind.Lab);
      if (b.kind === BuildingKind.Lab) {
        expect(b.recipeId).toBe(RecipeId.ElectromagneticMatrix);
      }
    }
    const decoded = decodeFactory(encodeFactory(factory));
    expect(decoded.buildings.size).toBe(3);
  });

  it("enforces LogisticsDistributor <= 0.01 deg yaw match on edit and emits NEED_DEPOT on diagnose", () => {
    const distOffset = Math.fround(
      ((BUILDING_SPECS[ItemId.DepotMkI].colliders[0]?.pos.y ?? 0) +
        (BUILDING_SPECS[ItemId.DepotMkI].colliders[0]?.ext.y ?? 0)) /
        LAYER_METRES,
    );
    const factory = createFactory();
    expect(() => {
      editFactory(factory, (d) => {
        const depot = d.buildings.add({
          itemId: ItemId.DepotMkI,
          position: { x: 0, y: 0, z: 0 },
          yaw: 0,
        });
        const dist = d.buildings.add({
          itemId: ItemId.LogisticsDistributor,
          position: { x: 0, y: 0, z: distOffset },
          yaw: 90,
        });
        d.buildings.stack(dist, depot);
      });
    }).toThrowError(FactoryError);

    try {
      editFactory(factory, (d) => {
        const depot = d.buildings.add({
          itemId: ItemId.DepotMkI,
          position: { x: 0, y: 0, z: 0 },
          yaw: 0,
        });
        const dist = d.buildings.add({
          itemId: ItemId.LogisticsDistributor,
          position: { x: 0, y: 0, z: distOffset },
          yaw: 90,
        });
        d.buildings.stack(dist, depot);
      });
    } catch (err) {
      expect(err).toBeInstanceOf(FactoryError);
      expect((err as FactoryError).code).toBe(FactoryErrorCode.OUT_OF_RANGE);
    }

    const bp = makeSingleArea(200, 10, 10, [
      makeRecord(0, ItemId.DepotMkI, { yaw: 0 }),
      makeRecord(1, ItemId.LogisticsDistributor, {
        localOffsetZ: distOffset,
        yaw: 90,
        inputObjIndex: 0,
        inputFromSlot: 13,
        inputToSlot: 0,
      }),
    ]);
    const imported = blueprintToFactory(bp);
    expect(diagnoseFactory(imported).some((d) => d.code === DiagnosticCode.NEED_DEPOT)).toBe(true);
    expect(
      diagnoseMerge(createFactory(), imported).some((d) => d.code === DiagnosticCode.NEED_DEPOT),
    ).toBe(true);
  });

  it("ignores invalid-logic station storage slots before checking seenItems duplicates", () => {
    const params = new Int32Array(2048);
    // Slot 0 has invalid localLogic=99 (ignored), slot 1 validly stores IronIngot.
    params[0] = ItemId.IronIngot;
    params[1] = 99;
    params[6] = ItemId.IronIngot;
    params[7] = 1;
    params[9] = 100;
    const bp = makeSingleArea(200, 10, 10, [
      makeRecord(0, ItemId.PlanetaryLogisticsStation, { parameters: params }),
    ]);
    const f = blueprintToFactory(bp);
    expect(f.buildings.size).toBe(1);
  });

  it("emits non-negative cursorOffsetY when multi-area midpoint lands on primaryAreaIdx south edge", () => {
    const factory = createFactory();
    editFactory(factory, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: -120, z: 0 } });
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 120, z: 0 } });
    });
    const bp = factoryToBlueprint(factory);
    expect(Object.is(bp.cursorOffsetY, -0)).toBe(false);
  });

  it("keeps incremental diagnostics consistent when moving a port-host facility", () => {
    const factory = createFactory();
    let stationId = 0;
    editFactory(factory, (d) => {
      const station = d.buildings.add({
        itemId: ItemId.PlanetaryLogisticsStation,
        position: { x: 0, y: 0, z: 0 },
      });
      stationId = station.id;
      const belt = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 0, y: 3, z: 0 },
      });
      d.buildings.connect(belt, station.ports[0]!);
    });
    const initialIncr = diagnoseFactory(factory);
    editFactory(factory, (d) => {
      const st = d.buildings.get(stationId);
      if (st !== undefined && st.kind === BuildingKind.PlanetaryLogisticsStation) {
        st.maxChargePower = 60;
      }
    });
    const afterIncr = diagnoseFactory(factory);
    expect(afterIncr).toEqual(initialIncr);
  });
});
