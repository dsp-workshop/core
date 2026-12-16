import {
  type BuildingCollection,
  type BuildingDraftCollection,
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
  SplitterLayout,
} from "@dspws/core";
import { describe, expect, it } from "vitest";
import { BUILDING_SPECS } from "../src/catalog.js";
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
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 0, y: 0, z: 0 },
      });
      const b2 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 0, y: 1, z: 0 },
      });
      const b3 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 0, y: 2, z: 0 },
      });
      const bSide = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: -1, y: 1, z: 0 },
      });
      d.buildings.connect(b1, b2);
      d.buildings.connect(bSide, b2);
      d.buildings.connect(b2, b3);

      const mon = d.buildings.add({
        itemId: ItemId.TrafficMonitor,
        position: { x: 0, y: 1, z: 0 },
      });
      const coater = d.buildings.add({
        itemId: ItemId.SprayCoater,
        position: { x: 0, y: 2, z: 0 },
      });

      const spBase = d.buildings.add({
        itemId: ItemId.Splitter,
        layout: SplitterLayout.A,
        position: { x: 20, y: 0, z: 0 },
      });
      const spTop = d.buildings.add({
        itemId: ItemId.Splitter,
        layout: SplitterLayout.A,
        position: { x: 20, y: 0, z: 2 },
      });
      d.buildings.stack(spTop, spBase);
      const spOut = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 20, y: 1, z: 0 },
      });
      const spP0 = spBase.ports[0];
      if (!spP0) throw new Error("Expected splitter port 0");
      d.buildings.connect(spP0, spOut);

      const asm = d.buildings.add({ itemId: ItemId.AssemblingMachineMkI, position: asmPos });
      const sorter = d.buildings.add({
        itemId: ItemId.SorterMkI,
        input: { position: { x: 0, y: 2, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        output: { position: slot0Pos, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      });
      d.buildings.connect(b3, sorter);
      const asmSlot0 = asm.slots[0];
      if (!asmSlot0) throw new Error("Expected asm slot 0");
      d.buildings.connect(sorter, asmSlot0);

      const t1 = d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 9, y: 0, z: 0 } });
      const t2 = d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 18, y: 0, z: 0 } });

      // BuildingDraftCollection is assignable to BuildingCollection and supports has(id)
      const draftAsReadOnly: BuildingCollection = d.buildings;
      const draftTyped: BuildingDraftCollection = d.buildings;
      expect(draftAsReadOnly.size).toBe(13);
      expect(draftTyped.has(b1.id)).toBe(true);
      expect(draftTyped.has(99999)).toBe(false);
      expect(draftAsReadOnly.has(t2.id)).toBe(true);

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
    expect(factory.buildings.has(b1Id)).toBe(true);
    expect(factory.buildings.has(b2Id)).toBe(true);
    expect(factory.buildings.has(99999)).toBe(false);
    const b2Handle = factory.buildings.get(b2Id)!;
    const arrayView = filterFactory(factory, [b2Handle, b3Id, spTopId, asmId, monId, t1Id]);
    expect(arrayView.buildings.size).toBe(6);
    expect(arrayView.buildings.has(b1Id)).toBe(false);
    expect(arrayView.buildings.has(b2Id)).toBe(true);
    expect([...arrayView.buildings].map((b) => b.id)).toEqual([
      b2Id,
      b3Id,
      monId,
      spTopId,
      asmId,
      t1Id,
    ]);
    expect(arrayView.buildings.get(b1Id)).toBeUndefined();
    expect(arrayView.buildings.get(b2Id)?.id).toBe(b2Id);

    // Chained filter intersects predicates
    const chainedView = filterFactory(arrayView, new Set([b2Id, b3Id, asmId, bSideId, t1Id]));
    expect(chainedView.buildings.has(monId)).toBe(false);
    expect(chainedView.buildings.has(asmId)).toBe(true);
    expect([...chainedView.buildings].map((b) => b.id)).toEqual([b2Id, b3Id, asmId, t1Id]);

    const predView = filterFactory(factory, (id) => id === b2Id || id === monId || id === t1Id);
    expect([...predView.buildings].map((b) => b.id)).toEqual([b2Id, monId, t1Id]);

    // 2. ROI link masking across navigation getters
    const vB2 = arrayView.buildings.get(b2Id) as ConveyorBelt;
    const vB3 = arrayView.buildings.get(b3Id) as ConveyorBelt;
    const vSpTop = arrayView.buildings.get(spTopId);
    const vAsm = arrayView.buildings.get(asmId);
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
    const vSorter = sorterOnly.buildings.get(sorterId);
    if (vSorter?.kind !== BuildingKind.Sorter) throw new Error("Expected sorter");
    expect(vSorter.input.belt).toBeUndefined();
    expect(vSorter.output.slot).toBeUndefined();

    // Port masking when spOut excluded
    const spOnly = filterFactory(factory, [spBaseId, spTopId]);
    const vSpBase = spOnly.buildings.get(spBaseId);
    if (vSpBase?.kind !== BuildingKind.Splitter) throw new Error("Expected splitter");
    expect(vSpBase.stackTop?.id).toBe(spTopId);
    expect(vSpBase.ports[0]?.outputBelt).toBeUndefined();
    expect(spOutId).toBeGreaterThan(0);

    // 3. ROI respected by analysis resolvers
    const beltMonOnly = filterFactory(factory, [b3Id, monId, coaterId]);
    const roMon = beltMonOnly.buildings.get(monId)!;
    const roCoater = beltMonOnly.buildings.get(coaterId)!;
    const roB3 = beltMonOnly.buildings.get(b3Id)!;
    if (
      roMon.kind !== BuildingKind.TrafficMonitor ||
      roCoater.kind !== BuildingKind.SprayCoater ||
      roB3.kind !== BuildingKind.ConveyorBelt
    ) {
      throw new Error("Expected monitor, coater, and belt");
    }
    expect(roMon.resolveMonitoredBelt()).toBeUndefined(); // b2 is outside view
    expect(roCoater.resolveCargoBelt()?.id).toBe(b3Id);
    expect(roB3.resolveAttachedSprayCoaters("cargo").map((c) => c.id)).toEqual([coaterId]);
    expect(vB2.resolveMainInputBelt()).toBeUndefined(); // b1 & bSide outside

    const powerSub = filterFactory(factory, [t1Id, asmId]);
    const roT1 = powerSub.buildings.get(t1Id);
    const roAsm = powerSub.buildings.get(asmId);
    if (roT1?.kind !== BuildingKind.TeslaTower) throw new Error("Expected TeslaTower");
    if (roAsm?.kind !== BuildingKind.AssemblingMachine) {
      throw new Error("Expected AssemblingMachine");
    }
    expect(roT1.resolveConnectedPowerNodes()).toEqual([]); // t2 excluded
    expect(roT1.resolvePoweredBuildings().map((b) => b.id)).toEqual([asmId]);
    expect(roAsm.resolvePowerSuppliers().map((n) => n.id)).toEqual([t1Id]);
    expect(t2Id).toBeGreaterThan(0);

    // 4. ROI respected by cloneFactory, encodeFactory/decodeFactory, and factoryToBlueprint
    const clonedSub = cloneFactory(chainedView);
    expect([...clonedSub.buildings].map((b) => b.id)).toEqual([b2Id, b3Id, asmId, t1Id]);
    expect((clonedSub.buildings.get(b2Id) as ConveyorBelt).inputBelts).toEqual([]);
    expect((clonedSub.buildings.get(b2Id) as ConveyorBelt).outputBelt?.id).toBe(b3Id);

    const encodedSub = decodeFactory(encodeFactory(chainedView));
    expect([...encodedSub.buildings].map((b) => b.id)).toEqual([b2Id, b3Id, asmId, t1Id]);

    const bpSub = blueprintToFactory(factoryToBlueprint(chainedView));
    expect(bpSub.buildings.size).toBe(4);
    expect(vB3.resolveAttachedTrafficMonitors()).toEqual([]);
  });

  it("merges with rigid origin/anchor/yaw transforms, supports self-merge, and rolls back atomically on throw", () => {
    const source = createFactory();
    let sBelt1 = 0;
    let sBelt2 = 0;
    let sSp = 0;
    let sDepot = 0;

    editFactory(source, (d) => {
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 1, y: 0, z: 0 },
        yaw: 0,
      });
      const b2 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkII,
        position: { x: 2, y: 0, z: 0 },
        yaw: 90,
      });
      d.buildings.connect(b1, b2);

      const sp = d.buildings.add({
        itemId: ItemId.Splitter,
        layout: SplitterLayout.A,
        position: { x: 3, y: 0, z: 0 },
        yaw: 0,
      });
      const depot = d.buildings.add({
        itemId: ItemId.DepotMkI,
        position: { x: 3, y: 0, z: 2 },
        yaw: 0,
      });
      d.buildings.stack(depot, sp);
      d.buildings.connect(b2, sp.ports[3]!);

      sBelt1 = b1.id;
      sBelt2 = b2.id;
      sSp = sp.id;
      sDepot = depot.id;
    });

    const target = createFactory();
    for (const yaw of [0, 90, 180, 270] as const) {
      const anchor = { x: yaw, y: 10, z: 0 };
      const origin = { x: 1, y: 0, z: 0 };
      const { buildings: mapped } = editFactory(target, (d) => {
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
    const countBeforeSelfMerge = target.buildings.size;
    const { buildings: selfMap } = editFactory(target, (d) =>
      d.merge(target, { anchor: { x: 500, y: 0, z: 0 } }),
    );
    expect(selfMap.size).toBe(countBeforeSelfMerge);
    expect(target.buildings.size).toBe(countBeforeSelfMerge * 2);

    // Full rollback when throwing after draft.merge in the same editFactory call
    const beforeCount = target.buildings.size;
    let rolledBackHandleId = 0;
    expect(() =>
      editFactory(target, (d) => {
        const res = d.merge(source, { anchor: { x: 800, y: 0, z: 0 } });
        rolledBackHandleId = res.buildings.get(sBelt1)?.id ?? 0;
        throw new Error("abort-merge");
      }),
    ).toThrow("abort-merge");
    expect(target.buildings.size).toBe(beforeCount);
    expect(target.buildings.get(rolledBackHandleId)).toBeUndefined();
    expect(target.buildings.has(rolledBackHandleId)).toBe(false);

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

  it("disambiguates co-located smelter corner slots by outward direction during diagnoseMerge", async () => {
    const { BUILDING_SPECS } = await import("../src/catalog.js");
    const { GRID_METRES, LAYER_METRES } = await import("../src/catalog.js");
    const { DiagnosticCode, diagnoseMerge, filterFactory } = await import("../src/index.js");

    const poses = BUILDING_SPECS[ItemId.ArcSmelter].slotPoses;
    const p5 = poses[5]!.position;
    const p6 = poses[6]!.position;
    const g5 = {
      x: Math.fround(p5.x / GRID_METRES),
      y: Math.fround(p5.z / GRID_METRES),
      z: Math.fround(p5.y / LAYER_METRES),
    };
    const g6 = {
      x: Math.fround(p6.x / GRID_METRES),
      y: Math.fround(p6.z / GRID_METRES),
      z: Math.fround(p6.y / LAYER_METRES),
    };

    const target = createFactory();
    editFactory(target, (d) => {
      const sm = d.buildings.add({
        itemId: ItemId.ArcSmelter,
        position: { x: 0, y: 0, z: 0 },
        yaw: 0,
      });
      const southBelt = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: g6.x, y: g6.y - 1.5, z: 0 },
        yaw: 0,
      });
      const existingSouth = d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: g6, rotation: poses[6]!.rotation },
        output: { position: southBelt.position, rotation: poses[6]!.rotation },
      });
      d.buildings.connect(sm.slots[6]!, existingSouth);
      d.buildings.connect(existingSouth, southBelt);
    });

    // Adding a perpendicular East sorter on co-located corner slot 5 must NOT trigger SLOT_OCCUPIED.
    const eastFactory = createFactory();
    let eastId = 0;
    editFactory(eastFactory, (d) => {
      const eastBelt = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: g5.x + 1.5, y: g5.y, z: 0 },
        yaw: 90,
      });
      const eastSorter = d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: g5, rotation: poses[5]!.rotation },
        output: { position: eastBelt.position, rotation: poses[5]!.rotation },
      });
      eastId = eastSorter.id;
    });
    const eastDiags = diagnoseMerge(target, filterFactory(eastFactory, new Set([eastId])));
    expect(eastDiags.some((d) => d.code === DiagnosticCode.SLOT_OCCUPIED)).toBe(false);

    // Targeting the already-occupied South direction (slot 6) STILL reports SLOT_OCCUPIED.
    const dupSouthFactory = createFactory();
    let dupSouthId = 0;
    editFactory(dupSouthFactory, (d) => {
      const dupSouth = d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: g6, rotation: poses[6]!.rotation },
        output: { position: { x: g6.x, y: g6.y - 1.5, z: 0 }, rotation: poses[6]!.rotation },
      });
      dupSouthId = dupSouth.id;
    });
    const southDiags = diagnoseMerge(target, filterFactory(dupSouthFactory, new Set([dupSouthId])));
    expect(southDiags.some((d) => d.code === DiagnosticCode.SLOT_OCCUPIED)).toBe(true);
  });
});
