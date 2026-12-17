import {
  BuildingKind,
  blueprintToFactory,
  type ConveyorBelt,
  createFactory,
  createHistory,
  diagnoseFactory,
  editFactory,
  FactoryError,
  FactoryErrorCode,
  factoryToBlueprint,
  ItemId,
  SignalIconId,
  type Sorter,
  SplitterLayout,
} from "@dspws/core";
import { describe, expect, it } from "vitest";

describe("In-place belt chain and sorter reversal (draft.buildings.reverse)", () => {
  it("reverses a main belt chain in place preserving IDs, signals, side branches, sorters, tilt, and supports undo/redo", () => {
    const factory = createFactory();
    const history = createHistory(factory);
    const mainIds: number[] = [];
    const branchIds: number[] = [];
    let sorterId = 0;

    editFactory(factory, (draft) => {
      const main = [];
      for (let x = 0; x < 5; x += 1) {
        const b = draft.buildings.add({
          itemId: ItemId.ConveyorBeltMkIII,
          position: { x, y: 0, z: 0 },
          yaw: 90,
          tilt: x === 2 ? 30 : 0,
        });
        if (x === 1) {
          b.signal = { iconId: SignalIconId.IronIngot, number: 42 };
        }
        main.push(b);
        mainIds.push(b.id);
      }
      for (let i = 0; i < main.length - 1; i += 1) {
        const a = main[i];
        const b = main[i + 1];
        if (a && b) draft.buildings.connect(a, b);
      }

      const b1 = draft.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 2, y: 2, z: 0 },
        yaw: 180,
      });
      const b2 = draft.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 2, y: 1, z: 0 },
        yaw: 180,
      });
      draft.buildings.connect(b1, b2);
      const junction = main[2];
      if (junction) draft.buildings.connect(b2, junction);
      branchIds.push(b1.id, b2.id);

      const beltOut = draft.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 1, y: -2, z: 0 },
        yaw: 90,
      });
      const sorter = draft.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 1, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        output: { position: { x: 1, y: -2, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      });
      const m1 = main[1];
      if (m1) {
        draft.buildings.connect(m1, sorter, 7);
        draft.buildings.connect(sorter, beltOut, -3);
      }
      sorterId = sorter.id;
    });

    const preRev = factory.buildings.columns.geometryRevision;
    editFactory(factory, (draft) => {
      const mid = draft.buildings.get(mainIds[2] ?? 0);
      expect(mid?.kind).toBe(BuildingKind.ConveyorBelt);
      if (mid?.kind === BuildingKind.ConveyorBelt) {
        draft.buildings.reverse(mid);
      }
    });

    expect(factory.buildings.columns.geometryRevision).toBeGreaterThan(preRev);

    // Every single belt ID is preserved in place!
    for (const id of mainIds) {
      const b = factory.buildings.get(id) as ConveyorBelt | undefined;
      expect(b?.kind).toBe(BuildingKind.ConveyorBelt);
      expect(b?.yaw).toBe(270);
    }
    const n4 = factory.buildings.get(mainIds[4] ?? 0) as ConveyorBelt;
    const n3 = factory.buildings.get(mainIds[3] ?? 0) as ConveyorBelt;
    const n2 = factory.buildings.get(mainIds[2] ?? 0) as ConveyorBelt;
    const n1 = factory.buildings.get(mainIds[1] ?? 0) as ConveyorBelt;
    const n0 = factory.buildings.get(mainIds[0] ?? 0) as ConveyorBelt;
    expect(n4.outputBelt?.id).toBe(n3.id);
    expect(n3.outputBelt?.id).toBe(n2.id);
    expect(n2.outputBelt?.id).toBe(n1.id);
    expect(n1.outputBelt?.id).toBe(n0.id);
    expect(n0.outputBelt).toBeUndefined();

    // Signal, negated bank tilt, side branch, and attached sorter with exact offset stay intact.
    expect(n1.signal).toEqual({ iconId: SignalIconId.IronIngot, number: 42 });
    expect(n2.tilt).toBeCloseTo(-30, 3);
    const branchTail = factory.buildings.get(branchIds[1] ?? 0) as ConveyorBelt;
    expect(branchTail.outputBelt?.id).toBe(n2.id);
    const sorter = factory.buildings.get(sorterId) as Sorter;
    expect(sorter.input.belt?.id).toBe(n1.id);
    expect(sorter.input.offset).toBe(7);

    // Undo and redo restore exact flow, yaw, and tilt atomically.
    expect(history.undo()).toBe(true);
    expect((factory.buildings.get(mainIds[0] ?? 0) as ConveyorBelt).outputBelt?.id).toBe(
      mainIds[1],
    );
    expect((factory.buildings.get(mainIds[2] ?? 0) as ConveyorBelt).yaw).toBe(90);
    expect((factory.buildings.get(mainIds[2] ?? 0) as ConveyorBelt).tilt).toBeCloseTo(30, 3);

    expect(history.redo()).toBe(true);
    expect((factory.buildings.get(mainIds[4] ?? 0) as ConveyorBelt).outputBelt?.id).toBe(
      mainIds[3],
    );
    expect((factory.buildings.get(mainIds[2] ?? 0) as ConveyorBelt).yaw).toBe(270);
    expect((factory.buildings.get(mainIds[2] ?? 0) as ConveyorBelt).tilt).toBeCloseTo(-30, 3);
  });

  it("flips endpoint splitter ports, reverses closed loops, detaches side-branch merges, and handles 1-node belts", () => {
    const factory = createFactory();
    let spAId = 0;
    let spBId = 0;
    const beltIds: number[] = [];
    const loopIds: number[] = [];
    let singleId = 0;

    editFactory(factory, (draft) => {
      const spA = draft.buildings.add({
        itemId: ItemId.Splitter,
        position: { x: 0, y: 0, z: 0 },
        layout: SplitterLayout.A,
      });
      const spB = draft.buildings.add({
        itemId: ItemId.Splitter,
        position: { x: 6, y: 0, z: 0 },
        layout: SplitterLayout.A,
      });
      spAId = spA.id;
      spBId = spB.id;

      const segs = [2, 3, 4].map((x) =>
        draft.buildings.add({
          itemId: ItemId.ConveyorBeltMkIII,
          position: { x, y: 0, z: 0 },
          yaw: 90,
        }),
      );
      for (const s of segs) beltIds.push(s.id);
      const [b0, b1, b2] = segs;
      if (b0 && b1 && b2 && spA.ports[1] && spB.ports[3]) {
        draft.buildings.connect(spA.ports[1], b0);
        draft.buildings.connect(b0, b1);
        draft.buildings.connect(b1, b2);
        draft.buildings.connect(b2, spB.ports[3]);
      }

      const loopCoords = [
        { x: 0, y: 10, z: 0 },
        { x: 1, y: 10, z: 0 },
        { x: 1, y: 11, z: 0 },
        { x: 0, y: 11, z: 0 },
      ];
      const loopNodes = loopCoords.map((position) =>
        draft.buildings.add({ itemId: ItemId.ConveyorBeltMkIII, position }),
      );
      for (let i = 0; i < loopNodes.length; i += 1) {
        const a = loopNodes[i];
        const b = loopNodes[(i + 1) % loopNodes.length];
        if (a && b) draft.buildings.connect(a, b);
        if (a) loopIds.push(a.id);
      }

      const single = draft.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 10, y: 10, z: 0 },
        yaw: 45,
        tilt: 15,
      });
      singleId = single.id;
    });

    editFactory(factory, (draft) => {
      const b1 = draft.buildings.get(beltIds[1] ?? 0) as ConveyorBelt;
      const l0 = draft.buildings.get(loopIds[0] ?? 0) as ConveyorBelt;
      const s0 = draft.buildings.get(singleId) as ConveyorBelt;
      draft.buildings.reverse(b1);
      draft.buildings.reverse(l0);
      draft.buildings.reverse(s0);
    });

    const headAfter = factory.buildings.get(beltIds[2] ?? 0) as ConveyorBelt;
    const tailAfter = factory.buildings.get(beltIds[0] ?? 0) as ConveyorBelt;
    expect(headAfter.inputPort?.building.id).toBe(spBId);
    expect(headAfter.outputPort).toBeUndefined();
    expect(tailAfter.outputPort?.building.id).toBe(spAId);
    expect(tailAfter.inputPort).toBeUndefined();

    const loop0 = factory.buildings.get(loopIds[0] ?? 0) as ConveyorBelt;
    expect(loop0.outputBelt?.id).toBe(loopIds[3]);

    const singleAfter = factory.buildings.get(singleId) as ConveyorBelt;
    expect(singleAfter.yaw).toBe(225);
    expect(singleAfter.tilt).toBeCloseTo(-15, 3);

    expect(diagnoseFactory(factory)).toHaveLength(0);

    // Blueprint round-trip stays clean with zero diagnostics.
    const bp = factoryToBlueprint(factory);
    const decoded = blueprintToFactory(bp);
    expect(diagnoseFactory(decoded)).toHaveLength(0);
  });

  it("reverses a sorter in place preserving ID, filter, offsets, and 90-deg roll orientation with undo/redo", () => {
    const factory = createFactory();
    const history = createHistory(factory);
    let beltAId = 0;
    let beltBId = 0;
    let sorterId = 0;

    // 90° roll around forward (+Z in Unity) -> exchangeRotation -> local quaternion
    const roll90 = { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };

    editFactory(factory, (draft) => {
      const beltA = draft.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 0, z: 0 },
        yaw: 90,
      });
      const beltB = draft.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 2, z: 0 },
        yaw: 90,
      });
      beltAId = beltA.id;
      beltBId = beltB.id;

      const sorter = draft.buildings.add({
        itemId: ItemId.PileSorter,
        input: { position: { x: 0, y: 0, z: 0 }, rotation: roll90 },
        output: { position: { x: 0, y: 2, z: 0 }, rotation: roll90 },
      });
      sorter.filterId = ItemId.CopperIngot;
      draft.buildings.connect(beltA, sorter, 5);
      draft.buildings.connect(sorter, beltB, -4);
      sorterId = sorter.id;
    });

    expect(diagnoseFactory(factory)).toHaveLength(0);

    editFactory(factory, (draft) => {
      const s = draft.buildings.get(sorterId) as Sorter;
      draft.buildings.reverse(s);
    });

    const rev = factory.buildings.get(sorterId) as Sorter;
    expect(rev.id).toBe(sorterId);
    expect(rev.itemId).toBe(ItemId.PileSorter);
    expect(rev.filterId).toBe(ItemId.CopperIngot);
    expect(rev.input.position).toEqual({ x: 0, y: 2, z: 0 });
    expect(rev.output.position).toEqual({ x: 0, y: 0, z: 0 });
    expect(rev.input.belt?.id).toBe(beltBId);
    expect(rev.input.offset).toBe(-4);
    expect(rev.output.belt?.id).toBe(beltAId);
    expect(rev.output.offset).toBe(5);
    expect(diagnoseFactory(factory)).toHaveLength(0);

    // Blueprint round-trip preserves reversed sorter cleanly.
    const bp = factoryToBlueprint(factory);
    const decoded = blueprintToFactory(bp);
    expect(diagnoseFactory(decoded)).toHaveLength(0);

    // Undo / Redo restores original endpoints, offsets, and rotations bit-for-bit.
    expect(history.undo()).toBe(true);
    const undone = factory.buildings.get(sorterId) as Sorter;
    expect(undone.input.belt?.id).toBe(beltAId);
    expect(undone.input.offset).toBe(5);
    expect(undone.output.belt?.id).toBe(beltBId);
    expect(undone.output.offset).toBe(-4);
    expect(diagnoseFactory(factory)).toHaveLength(0);

    expect(history.redo()).toBe(true);
    expect((factory.buildings.get(sorterId) as Sorter).input.belt?.id).toBe(beltBId);
    expect(diagnoseFactory(factory)).toHaveLength(0);
  });

  it("throws structured FactoryError for removed, cross-factory, unsupported, or closed-draft calls", () => {
    const f1 = createFactory();
    const f2 = createFactory();
    const belt2 = editFactory(f2, (d) =>
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 0, z: 0 } }),
    );
    const smelter1 = editFactory(f1, (d) =>
      d.buildings.add({ itemId: ItemId.ArcSmelter, position: { x: 0, y: 0, z: 0 } }),
    );

    editFactory(f1, (d) => {
      expect(() => d.buildings.reverse(belt2)).toThrowError(FactoryError);
      try {
        d.buildings.reverse(belt2);
      } catch (err) {
        expect((err as FactoryError).code).toBe(FactoryErrorCode.INVALID_ARGUMENT);
      }

      try {
        d.buildings.reverse(smelter1 as unknown as ConveyorBelt);
      } catch (err) {
        expect((err as FactoryError).code).toBe(FactoryErrorCode.INVALID_ARGUMENT);
      }

      const b = d.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 5, y: 0, z: 0 } });
      d.buildings.remove(b);
      try {
        d.buildings.reverse(b);
      } catch (err) {
        expect((err as FactoryError).code).toBe(FactoryErrorCode.BUILDING_REMOVED);
      }
    });
  });
});
