import {
  BuildingKind,
  blueprintToFactory,
  type ConveyorBelt,
  cloneFactory,
  createFactory,
  decodeFactory,
  editFactory,
  encodeFactory,
  FactoryError,
  FactoryErrorCode,
  factoryToBlueprint,
  filterFactory,
  ItemId,
  resolveBeltPath,
  resolveCargoBelt,
  resolveCargoSprayCoaters,
  resolveConnectedPowerNodes,
  resolveMainInputBelt,
  resolvePoweredBuildings,
  resolvePowerNodes,
  resolveTargetBelt,
  resolveTrafficMonitors,
  SplitterLayout,
} from "@dspws/core";
import { describe, expect, it } from "vitest";
import { BUILDING_SPECS } from "../src/generated/catalog.js";
import { toGrid, transformVec3ByQuat, vec3Add, yawQuaternion } from "../src/math/vec3.js";

function slotWorldPos(
  itemId: keyof typeof BUILDING_SPECS,
  pos: { x: number; y: number; z: number },
  yaw: number,
  index: number,
) {
  const local = BUILDING_SPECS[itemId].slotPoses[index];
  if (local === undefined) throw new Error(`Missing slot ${index}`);
  return vec3Add(pos, toGrid(transformVec3ByQuat(local.position, yawQuaternion(yaw))));
}

describe("Zero-copy FactoryView (filterFactory) and Draft.merge", () => {
  it("supports array, Set, predicate, and chained filterFactory selectors with full ROI link masking", () => {
    const factory = createFactory();
    const asmPos = { x: 10, y: 0, z: 0 };
    const slot0Pos = slotWorldPos(ItemId.AssemblingMachineMkI, asmPos, 0, 0);

    let b1Id = 0;
    let b2Id = 0;
    let b3Id = 0;
    let bSideId = 0;
    let spBaseId = 0;
    let spTopId = 0;
    let spOutId = 0;
    let asmId = 0;
    let sorterId = 0;
    let monId = 0;
    let coaterId = 0;
    let t1Id = 0;
    let t2Id = 0;

    editFactory(factory, (d) => {
      const b1 = d.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 0, z: 0 } });
      const b2 = d.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 1, z: 0 } });
      const b3 = d.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 2, z: 0 } });
      const bSide = d.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: -1, y: 1, z: 0 } });
      d.connect(b1, b2);
      d.connect(bSide, b2);
      d.connect(b2, b3);

      const mon = d.add({ itemId: ItemId.TrafficMonitor, position: { x: 0, y: 1, z: 0 } });
      const coater = d.add({ itemId: ItemId.SprayCoater, position: { x: 0, y: 2, z: 0 } });

      const spBase = d.add({
        itemId: ItemId.Splitter,
        layout: SplitterLayout.A,
        position: { x: 20, y: 0, z: 0 },
      });
      const spTop = d.add({
        itemId: ItemId.Splitter,
        layout: SplitterLayout.A,
        position: { x: 20, y: 0, z: 2 },
      });
      d.stack(spTop, spBase);
      const spOut = d.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 20, y: 1, z: 0 } });
      const spP0 = spBase.ports[0];
      if (!spP0) throw new Error("Expected splitter port 0");
      d.connect(spP0, spOut);

      const asm = d.add({ itemId: ItemId.AssemblingMachineMkI, position: asmPos });
      const sorter = d.add({
        itemId: ItemId.SorterMkI,
        input: { position: { x: 0, y: 2, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        output: { position: slot0Pos, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      });
      d.connect(b3, sorter);
      const asmSlot0 = asm.slots[0];
      if (!asmSlot0) throw new Error("Expected asm slot 0");
      d.connect(sorter, asmSlot0);

      const t1 = d.add({ itemId: ItemId.TeslaTower, position: { x: 9, y: 0, z: 0 } });
      const t2 = d.add({ itemId: ItemId.TeslaTower, position: { x: 18, y: 0, z: 0 } });

      b1Id = b1.id;
      b2Id = b2.id;
      b3Id = b3.id;
      bSideId = bSide.id;
      spBaseId = spBase.id;
      spTopId = spTop.id;
      spOutId = spOut.id;
      asmId = asm.id;
      sorterId = sorter.id;
      monId = mon.id;
      coaterId = coater.id;
      t1Id = t1.id;
      t2Id = t2.id;
    });

    // 1. Array of Building handles & numeric IDs + Set + predicate + chaining
    const b2Handle = factory.getBuilding(b2Id)!;
    const arrayView = filterFactory(factory, [b2Handle, b3Id, spTopId, asmId, monId, t1Id]);
    expect(arrayView.buildings.map((b) => b.id)).toEqual([b2Id, b3Id, monId, spTopId, asmId, t1Id]);
    expect(arrayView.getBuilding(b1Id)).toBeUndefined();
    expect(arrayView.getBuilding(b2Id)?.id).toBe(b2Id);

    // Chained filter intersects predicates
    const chainedView = filterFactory(arrayView, new Set([b2Id, b3Id, asmId, bSideId, t1Id]));
    expect(chainedView.buildings.map((b) => b.id)).toEqual([b2Id, b3Id, asmId, t1Id]);

    const predView = filterFactory(factory, (id) => id === b2Id || id === monId || id === t1Id);
    expect(predView.buildings.map((b) => b.id)).toEqual([b2Id, monId, t1Id]);

    // 2. ROI link masking across navigation getters
    const vB2 = arrayView.getBuilding(b2Id) as ConveyorBelt;
    const vB3 = arrayView.getBuilding(b3Id) as ConveyorBelt;
    const vSpTop = arrayView.getBuilding(spTopId);
    const vAsm = arrayView.getBuilding(asmId);
    expect(vB2.inputBelts).toEqual([]); // b1 & bSide excluded
    expect(vB2.outputBelt?.id).toBe(b3Id); // b3 included
    expect(vB3.inputBelts.map((b) => b.id)).toEqual([b2Id]);
    expect(vB3.outputSorters).toEqual([]); // sorter excluded
    expect(vSpTop?.kind === BuildingKind.Splitter && vSpTop.stackBottom).toBeUndefined(); // spBase excluded
    expect(
      vAsm?.kind === BuildingKind.AssemblingMachine && vAsm.slots[0]?.inputSorter,
    ).toBeUndefined();

    // Sorter-only view masks belt & slot links too
    const sorterOnly = filterFactory(factory, [sorterId]);
    const vSorter = sorterOnly.getBuilding(sorterId);
    if (vSorter?.kind !== BuildingKind.Sorter) throw new Error("Expected sorter");
    expect(vSorter.input.belt).toBeUndefined();
    expect(vSorter.output.slot).toBeUndefined();

    // Port masking when spOut excluded
    const spOnly = filterFactory(factory, [spBaseId, spTopId]);
    const vSpBase = spOnly.getBuilding(spBaseId);
    if (vSpBase?.kind !== BuildingKind.Splitter) throw new Error("Expected splitter");
    expect(vSpBase.stackTop?.id).toBe(spTopId);
    expect(vSpBase.ports[0]?.outputBelt).toBeUndefined();
    expect(spOutId).toBeGreaterThan(0);

    // 3. ROI respected by analysis resolvers
    const beltMonOnly = filterFactory(factory, [b3Id, monId, coaterId]);
    const roMon = beltMonOnly.getBuilding(monId)!;
    const roCoater = beltMonOnly.getBuilding(coaterId)!;
    const roB3 = beltMonOnly.getBuilding(b3Id)!;
    if (
      roMon.kind !== BuildingKind.TrafficMonitor ||
      roCoater.kind !== BuildingKind.SprayCoater ||
      roB3.kind !== BuildingKind.ConveyorBelt
    ) {
      throw new Error("Expected monitor, coater, and belt");
    }
    expect(resolveTargetBelt(roMon)).toBeUndefined(); // b2 is outside view
    expect(resolveCargoBelt(roCoater)?.id).toBe(b3Id);
    expect(resolveCargoSprayCoaters(roB3).map((c) => c.id)).toEqual([coaterId]);
    expect(resolveMainInputBelt(vB2)).toBeUndefined(); // b1 & bSide outside

    const powerSub = filterFactory(factory, [t1Id, asmId]);
    const roT1 = powerSub.getBuilding(t1Id);
    const roAsm = powerSub.getBuilding(asmId)!;
    if (roT1?.kind !== BuildingKind.TeslaTower) throw new Error("Expected TeslaTower");
    expect(resolveConnectedPowerNodes(roT1)).toEqual([]); // t2 excluded
    expect(resolvePoweredBuildings(roT1).map((b) => b.id)).toEqual([asmId]);
    expect(resolvePowerNodes(roAsm).map((n) => n.id)).toEqual([t1Id]);
    expect(t2Id).toBeGreaterThan(0);

    // 4. ROI respected by cloneFactory, encodeFactory/decodeFactory, and factoryToBlueprint
    const clonedSub = cloneFactory(chainedView);
    expect(clonedSub.buildings.map((b) => b.id)).toEqual([b2Id, b3Id, asmId, t1Id]);
    expect((clonedSub.getBuilding(b2Id) as ConveyorBelt).inputBelts).toEqual([]);
    expect((clonedSub.getBuilding(b2Id) as ConveyorBelt).outputBelt?.id).toBe(b3Id);

    const encodedSub = decodeFactory(encodeFactory(chainedView));
    expect(encodedSub.buildings.map((b) => b.id)).toEqual([b2Id, b3Id, asmId, t1Id]);

    const bpSub = blueprintToFactory(factoryToBlueprint(chainedView));
    expect(bpSub.buildings).toHaveLength(4);
    expect(resolveTrafficMonitors(vB3)).toEqual([]);
  });

  it("merges with rigid origin/anchor/yaw transforms, supports self-merge, and rolls back atomically on throw", () => {
    const source = createFactory();
    let sBelt1 = 0;
    let sBelt2 = 0;
    let sSp = 0;
    let sDepot = 0;

    editFactory(source, (d) => {
      const b1 = d.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 1, y: 0, z: 0 },
        yaw: 0,
      });
      const b2 = d.add({
        itemId: ItemId.ConveyorBeltMkII,
        position: { x: 2, y: 0, z: 0 },
        yaw: 90,
      });
      d.connect(b1, b2);

      const sp = d.add({
        itemId: ItemId.Splitter,
        layout: SplitterLayout.A,
        position: { x: 3, y: 0, z: 0 },
        yaw: 0,
      });
      const depot = d.add({
        itemId: ItemId.DepotMkI,
        position: { x: 3, y: 0, z: 2 },
        yaw: 0,
      });
      d.stack(depot, sp);
      d.connect(b2, sp.ports[3]!);

      sBelt1 = b1.id;
      sBelt2 = b2.id;
      sSp = sp.id;
      sDepot = depot.id;
    });

    const target = createFactory();
    for (const yaw of [0, 90, 180, 270] as const) {
      const anchor = { x: yaw, y: 10, z: 0 };
      const origin = { x: 1, y: 0, z: 0 };
      const mapped = editFactory(target, (d) => {
        return d.merge(source, { origin, anchor, yaw });
      });
      expect(mapped.size).toBe(4);
      const m1 = mapped.get(sBelt1)!;
      const m2 = mapped.get(sBelt2)!;
      const mSp = mapped.get(sSp)!;
      const mDep = mapped.get(sDepot)!;

      if (
        m1.kind !== BuildingKind.ConveyorBelt ||
        m2.kind !== BuildingKind.ConveyorBelt ||
        mSp.kind !== BuildingKind.Splitter ||
        mDep.kind !== BuildingKind.DepotMkI
      ) {
        throw new Error("Expected merged building kinds");
      }

      // origin maps directly onto anchor
      expect(m1.position.x).toBeCloseTo(anchor.x, 4);
      expect(m1.position.y).toBeCloseTo(anchor.y, 4);
      expect(m1.yaw).toBeCloseTo(yaw, 4);
      expect(((m2.yaw % 360) + 360) % 360).toBeCloseTo((90 + yaw) % 360, 4);
      expect(m2.inputBelts[0]?.id).toBe(m1.id);
      expect(mSp.ports[3]?.inputBelt?.id).toBe(m2.id);
      expect(mDep.stackBottom?.id).toBe(mSp.id);
    }

    // Self-merge snapshots source before mutating target so it never infinite-loops!
    const countBeforeSelfMerge = target.buildings.length;
    const selfMap = editFactory(target, (d) => d.merge(target, { anchor: { x: 500, y: 0, z: 0 } }));
    expect(selfMap.size).toBe(countBeforeSelfMerge);
    expect(target.buildings).toHaveLength(countBeforeSelfMerge * 2);

    // Full rollback when throwing after draft.merge in the same editFactory call
    const beforeCount = target.buildings.length;
    let rolledBackHandleId = 0;
    expect(() =>
      editFactory(target, (d) => {
        const res = d.merge(source, { anchor: { x: 800, y: 0, z: 0 } });
        rolledBackHandleId = res.get(sBelt1)?.id ?? 0;
        throw new Error("abort-merge");
      }),
    ).toThrow("abort-merge");
    expect(target.buildings).toHaveLength(beforeCount);
    expect(target.getBuilding(rolledBackHandleId)).toBeUndefined();

    // Non-finite yaw rejected with INVALID_ARGUMENT
    expect(() =>
      editFactory(target, (d) => {
        d.merge(source, { yaw: Number.POSITIVE_INFINITY });
      }),
    ).toThrowError(FactoryError);
    try {
      editFactory(target, (d) => {
        d.merge(source, { yaw: Number.NaN });
      });
    } catch (err) {
      expect((err as FactoryError).code).toBe(FactoryErrorCode.INVALID_ARGUMENT);
    }
  });
});
