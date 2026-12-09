import { describe, expect, it } from "vitest";
import { createFactoryColumns } from "../../src/engine/columns-view.js";
import { FactoryError, FactoryErrorCode } from "../../src/engine/error.js";
import {
  addBuildingDirect,
  BUILDING_FLAGS,
  BuildingKind,
  connectEdgeDirect,
  createFactoryStore,
  disconnectEdgeDirect,
  EDGE_KIND,
  KIND_CODE,
  removeBuildingSlotDirect,
  requireSlot,
  slotOf,
  stackDirect,
  unstackDirect,
} from "../../src/engine/factory-store.js";
import {
  BUILDING_SPECS,
  type BuildingItemId,
  ItemId,
  RecipeId,
} from "../../src/generated/catalog.js";
import { crc32 } from "../../src/math/crc32.js";
import {
  eulerYawPitchTiltToQuat,
  exchangeRotation,
  quatToEulerYawPitchTilt,
  toGrid,
  toMetres,
  toWorld,
  transformVec3ByQuat,
  vec3,
  yawQuaternion,
} from "../../src/math/vec3.js";

describe("FactoryError and math utilities", () => {
  it("exposes frozen FactoryErrorCode and FactoryError without private/hash fields", () => {
    expect(Object.isFrozen(FactoryErrorCode)).toBe(true);
    expect(Object.keys(FactoryErrorCode)).toHaveLength(10);

    const err = new FactoryError(FactoryErrorCode.BUILDING_REMOVED, "Building removed.");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("FactoryError");
    expect(err.code).toBe("BUILDING_REMOVED");
    expect(Object.keys(err).sort()).toEqual(["code", "name"]);
  });

  it("computes standard IEEE 802.3 CRC32 and handles subarray byteOffset", () => {
    const ascii = new TextEncoder().encode("123456789");
    expect(crc32(ascii)).toBe(0xcbf43926);

    const padded = new Uint8Array(ascii.length + 7);
    padded.set(ascii, 4);
    const sub = padded.subarray(4, 4 + ascii.length);
    expect(crc32(sub)).toBe(0xcbf43926);
  });

  it("aligns coordinate transforms and Euler/quaternion conversions to float32", () => {
    const pos = vec3(12.3456789, -4.1234567, 2.5);
    expect(pos.x).toBe(Math.fround(12.3456789));
    expect(pos.y).toBe(Math.fround(-4.1234567));
    expect(pos.z).toBe(Math.fround(2.5));

    const metres = toMetres(pos);
    const back = toGrid(metres);
    expect(back.x).toBeCloseTo(pos.x, 5);
    expect(back.y).toBeCloseTo(pos.y, 5);
    expect(back.z).toBeCloseTo(pos.z, 5);

    const world = toWorld(vec3(0, 0, 0));
    expect(world.x).toBe(0);
    expect(world.y).toBe(0);
    expect(world.z).toBe(Math.fround(-200.2));

    const q90 = yawQuaternion(90);
    const rotated = transformVec3ByQuat({ x: 0, y: 0, z: 1 }, q90);
    expect(rotated.x).toBeCloseTo(1, 5);
    expect(rotated.y).toBeCloseTo(0, 5);
    expect(rotated.z).toBeCloseTo(0, 5);

    const localQ = eulerYawPitchTiltToQuat(45, -15, 30);
    const euler = quatToEulerYawPitchTilt(localQ);
    expect(euler.yaw).toBeCloseTo(45, 3);
    expect(euler.pitch).toBeCloseTo(-15, 3);
    expect(euler.tilt).toBeCloseTo(30, 3);

    const ex = exchangeRotation({ x: 0.1, y: 0.2, z: 0.3, w: 0.9 });
    expect(ex).toEqual({
      x: Math.fround(-0.1),
      y: Math.fround(-0.3),
      z: Math.fround(-0.2),
      w: Math.fround(0.9),
    });
  });
});

describe("SoA FactoryStore and zero-copy FactoryColumns", () => {
  it("supports all 30 building item IDs across 18 kinds with Math.fround alignment", () => {
    const store = createFactoryStore();
    const columns = createFactoryColumns(store);
    const allIds = Object.keys(BUILDING_SPECS).map(Number) as BuildingItemId[];
    expect(allIds).toHaveLength(30);

    const createdIds: number[] = [];
    for (let i = 0; i < allIds.length; i += 1) {
      const itemId = allIds[i] as BuildingItemId;
      const spec = BUILDING_SPECS[itemId];
      if (spec.kind === BuildingKind.Sorter) {
        const res = addBuildingDirect(store, {
          itemId,
          input: {
            position: { x: i, y: 0.12345678, z: 0 },
            rotation: { x: 0, y: 0, z: 0, w: 1 },
          },
          output: {
            position: { x: i + 1, y: 1.87654321, z: 1 },
            rotation: { x: 0, y: 0, z: 0, w: 1 },
          },
        });
        createdIds.push(res.id);
      } else if (spec.kind === BuildingKind.Splitter) {
        const res = addBuildingDirect(store, {
          itemId,
          layout: (i % 3) as 0 | 1 | 2,
          position: { x: i, y: 0, z: 0 },
          yaw: 90,
        });
        createdIds.push(res.id);
      } else if (spec.kind === BuildingKind.ConveyorBelt) {
        const res = addBuildingDirect(store, {
          itemId,
          position: { x: i, y: 0.5, z: 0 },
          tilt: 12.345678,
        });
        createdIds.push(res.id);
      } else {
        const res = addBuildingDirect(store, {
          itemId,
          position: { x: i, y: 0, z: 0 },
          yaw: 45,
        });
        createdIds.push(res.id);
      }
    }

    expect(columns.count).toBe(30);
    expect(columns.buildingId.length).toBe(30);
    expect(columns.posX.buffer).toBe(store.posX.buffer);
    expect(columns.itemId.buffer).toBe(store.itemId.buffer);
    expect(columns.variant.buffer).toBe(store.variant.buffer);

    for (let slot = 0; slot < 30; slot += 1) {
      const id = createdIds[slot] ?? -1;
      expect(columns.buildingId[slot]).toBe(id);
      expect(columns.slotOf(id)).toBe(slot);
      if (store.kind[slot] === KIND_CODE.Sorter) {
        expect(columns.endPosX[slot]).not.toBe(columns.posX[slot]);
        expect(columns.endPosY[slot]).toBe(Math.fround(1.87654321));
      } else {
        expect(columns.endPosX[slot]).toBe(columns.posX[slot]);
        expect(columns.endPosY[slot]).toBe(columns.posY[slot]);
        expect(columns.endPosZ[slot]).toBe(columns.posZ[slot]);
      }
    }
  });

  it("rejects unsupported buildings and non-finite coordinates or zero quaternions", () => {
    const store = createFactoryStore();
    for (const badItemId of [
      ItemId.PlanetaryLogisticsStation,
      ItemId.InterstellarLogisticsStation,
      ItemId.WindTurbine,
      ItemId.SignalTower,
      ItemId.BattlefieldAnalysisBase,
      9999,
    ]) {
      expect(() =>
        addBuildingDirect(store, { itemId: badItemId, position: { x: 0, y: 0, z: 0 } }),
      ).toThrowError(FactoryError);
      try {
        addBuildingDirect(store, { itemId: badItemId, position: { x: 0, y: 0, z: 0 } });
      } catch (e) {
        expect((e as FactoryError).code).toBe(FactoryErrorCode.UNSUPPORTED_BUILDING);
      }
    }

    expect(() =>
      addBuildingDirect(store, {
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: Number.NaN, y: 0, z: 0 },
      }),
    ).toThrowError(FactoryError);

    expect(() =>
      addBuildingDirect(store, {
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 1e38, y: 0, z: 0 },
        yaw: 0,
      }),
    ).not.toThrow();

    expect(() =>
      addBuildingDirect(store, {
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 1e39, y: 0, z: 0 },
      }),
    ).toThrowError(FactoryError);

    expect(() =>
      addBuildingDirect(store, {
        itemId: ItemId.SorterMkI,
        input: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 0 } },
        output: { position: { x: 1, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      }),
    ).toThrowError(FactoryError);

    expect(() =>
      addBuildingDirect(store, {
        itemId: ItemId.Splitter,
        layout: 5,
        position: { x: 0, y: 0, z: 0 },
      }),
    ).toThrowError(FactoryError);
  });

  it("grows capacity seamlessly beyond initial capacity while preserving zero-copy views", () => {
    const store = createFactoryStore();
    const columns = createFactoryColumns(store);
    const total = 150;
    for (let i = 0; i < total; i += 1) {
      addBuildingDirect(store, {
        itemId: ItemId.TeslaTower,
        position: { x: i * 2, y: 0, z: 0 },
      });
    }
    expect(columns.count).toBe(total);
    expect(columns.posX.length).toBe(total);
    expect(columns.posX.buffer).toBe(store.posX.buffer);
    expect(columns.posX[149]).toBe(Math.fround(149 * 2));
    expect(columns.slotOf(150)).toBe(149);
    expect(columns.slotOf(151)).toBe(-1);
    expect(columns.slotOf(0)).toBe(-1);
  });

  it("maintains dense contiguous slots on swap-remove and updates all adjacent slot refs", () => {
    const store = createFactoryStore();
    const columns = createFactoryColumns(store);

    const a = addBuildingDirect(store, {
      itemId: ItemId.ConveyorBeltMkI,
      position: { x: 0, y: 0, z: 0 },
    });
    const b = addBuildingDirect(store, {
      itemId: ItemId.TeslaTower,
      position: { x: 10, y: 0, z: 0 },
    });
    const c = addBuildingDirect(store, {
      itemId: ItemId.ConveyorBeltMkII,
      position: { x: 1, y: 0, z: 0 },
    });
    const d = addBuildingDirect(store, {
      itemId: ItemId.MatrixLab,
      position: { x: 20, y: 0, z: 0 },
    });
    const e = addBuildingDirect(store, {
      itemId: ItemId.MatrixLab,
      position: { x: 20, y: 0, z: 3 },
    });

    connectEdgeDirect(store, EDGE_KIND.BeltToBelt, a.slot, 0, c.slot, 1);
    stackDirect(store, e.slot, d.slot);
    expect(columns.beltOutSlot[a.slot]).toBe(c.slot);
    expect(columns.beltMainInSlot[c.slot]).toBe(a.slot);
    expect(columns.yaw[a.slot]).toBeCloseTo(90, 4);
    expect(columns.stackTopSlot[d.slot]).toBe(e.slot);
    expect(columns.stackBottomSlot[e.slot]).toBe(d.slot);

    // Removing connected/stacked building throws INVALID_STATE
    expect(() => removeBuildingSlotDirect(store, a.slot)).toThrowError(FactoryError);
    try {
      removeBuildingSlotDirect(store, d.slot);
    } catch (err) {
      expect((err as FactoryError).code).toBe(FactoryErrorCode.INVALID_STATE);
    }

    // Remove isolated middle building `b` (slot 1): last building `e` (slot 4) swaps into slot 1
    removeBuildingSlotDirect(store, b.slot);
    expect(columns.count).toBe(4);
    expect(slotOf(store, b.id)).toBe(-1);
    expect(columns.slotOf(b.id)).toBe(-1);
    expect(() => requireSlot(store, b.id)).toThrowError(FactoryError);
    try {
      requireSlot(store, b.id);
    } catch (err) {
      expect((err as FactoryError).code).toBe(FactoryErrorCode.BUILDING_REMOVED);
    }

    // `e` moved into slot 1; stack links between `d` (slot 3) and `e` (now slot 1) must be updated!
    expect(columns.slotOf(e.id)).toBe(1);
    expect(columns.stackTopSlot[d.slot]).toBe(1);
    expect(columns.stackBottomSlot[1]).toBe(d.slot);

    // Unstack and disconnect, then remove `d` and `c`
    unstackDirect(store, 1);
    expect(columns.stackTopSlot[d.slot]).toBe(-1);
    expect(columns.stackBottomSlot[1]).toBe(-1);

    const edgeId = store.beltPool.outEdgeId[store.sparseIndex[a.slot] ?? -1] ?? -1;
    expect(edgeId).toBe(0);
    disconnectEdgeDirect(store, edgeId);
    expect(columns.beltOutSlot[a.slot]).toBe(-1);
    expect(columns.beltMainInSlot[c.slot]).toBe(-1);
  });

  it("synchronizes lab stack settings and derives deterministic belt routing yaw", () => {
    const store = createFactoryStore();
    const lab1 = addBuildingDirect(store, {
      itemId: ItemId.MatrixLab,
      position: { x: 0, y: 0, z: 0 },
    });
    store.recipeId[lab1.slot] = RecipeId.ElectromagneticMatrix;
    store.flags[lab1.slot] = BUILDING_FLAGS.FORCE_ACCELERATION;

    const lab2 = addBuildingDirect(store, {
      itemId: ItemId.SelfEvolutionLab,
      position: { x: 0, y: 0, z: 3 },
    });
    stackDirect(store, lab2.slot, lab1.slot);
    expect(store.recipeId[lab2.slot]).toBe(RecipeId.ElectromagneticMatrix);
    expect(store.flags[lab2.slot]).toBe(BUILDING_FLAGS.FORCE_ACCELERATION);

    // 3-way belt merge routing
    const center = addBuildingDirect(store, {
      itemId: ItemId.ConveyorBeltMkIII,
      position: { x: 10, y: 10, z: 0 },
    });
    const back = addBuildingDirect(store, {
      itemId: ItemId.ConveyorBeltMkIII,
      position: { x: 10, y: 9, z: 0 },
    });
    const left = addBuildingDirect(store, {
      itemId: ItemId.ConveyorBeltMkIII,
      position: { x: 9, y: 10, z: 0 },
    });
    const out = addBuildingDirect(store, {
      itemId: ItemId.ConveyorBeltMkIII,
      position: { x: 10, y: 11, z: 0 },
      yaw: 0,
    });
    connectEdgeDirect(store, EDGE_KIND.BeltToBelt, center.slot, 0, out.slot, 1);
    connectEdgeDirect(store, EDGE_KIND.BeltToBelt, left.slot, 0, center.slot, 1);
    connectEdgeDirect(store, EDGE_KIND.BeltToBelt, back.slot, 0, center.slot, 2);

    expect(store.beltMainInSlot[center.slot]).toBe(back.slot);
    expect(store.yaw[center.slot]).toBeCloseTo(0, 4);
  });
});
