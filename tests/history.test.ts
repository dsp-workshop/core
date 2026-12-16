import {
  BuildingKind,
  createFactory,
  createHistory,
  editFactory,
  FactoryError,
  FactoryErrorCode,
  ItemId,
  SplitterLayout,
} from "@dspws/core";
import { describe, expect, it } from "vitest";

describe("Standalone FactoryHistory (createHistory)", () => {
  it("tracks monotonic steps, cursor, byteLength, undo/redo booleans, and redo truncation", () => {
    const factory = createFactory();
    const history = createHistory(factory);

    expect(history.factory).toBe(factory);
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(false);
    expect(history.cursor).toBe(0);
    expect(history.steps).toEqual([]);
    expect(history.byteLength).toBe(0);
    expect(history.disposed).toBe(false);
    expect(history.undo()).toBe(false);
    expect(history.redo()).toBe(false);

    // No-op edit does not record a step
    editFactory(factory, () => {});
    expect(history.steps).toHaveLength(0);

    // Step 1
    const id1 = editFactory(factory, (d) => {
      return d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 0, z: 0 } }).id;
    });
    // Step 2
    const id2 = editFactory(factory, (d) => {
      return d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 10, y: 0, z: 0 } }).id;
    });

    expect(history.canUndo).toBe(true);
    expect(history.canRedo).toBe(false);
    expect(history.cursor).toBe(2);
    expect(history.steps).toHaveLength(2);
    expect(history.steps[0]?.id).toBe(1);
    expect(history.steps[1]?.id).toBe(2);
    expect(history.steps[0]?.byteLength).toBeGreaterThan(0);
    expect(history.byteLength).toBe(
      (history.steps[0]?.byteLength ?? 0) + (history.steps[1]?.byteLength ?? 0),
    );

    expect(history.undo()).toBe(true);
    expect(history.cursor).toBe(1);
    expect(history.canUndo).toBe(true);
    expect(history.canRedo).toBe(true);
    expect(factory.buildings.get(id2)).toBeUndefined();
    expect(factory.buildings.get(id1)).toBeDefined();

    // Branching new edit after undo truncates redo steps while keeping step IDs monotonic
    const id3 = editFactory(factory, (d) => {
      return d.buildings.add({
        itemId: ItemId.WirelessPowerTower,
        position: { x: 20, y: 0, z: 0 },
      }).id;
    });
    expect(history.canRedo).toBe(false);
    expect(history.cursor).toBe(2);
    expect(history.steps).toHaveLength(2);
    expect(history.steps.map((s) => s.id)).toEqual([1, 3]);
    expect(factory.buildings.get(id3)?.kind).toBe(BuildingKind.WirelessPowerTower);

    expect(history.redo()).toBe(false);
    expect(history.undo()).toBe(true);
    expect(history.undo()).toBe(true);
    expect(history.undo()).toBe(false);
    expect(factory.buildings.size).toBe(0);

    expect(history.redo()).toBe(true);
    expect(history.redo()).toBe(true);
    expect(history.redo()).toBe(false);
    expect(factory.buildings.size).toBe(2);

    history.clear();
    expect(history.cursor).toBe(0);
    expect(history.steps).toEqual([]);
    expect(history.byteLength).toBe(0);
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(false);

    // Still attached after clear()
    editFactory(factory, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 30, y: 0, z: 0 } });
    });
    expect(history.steps).toHaveLength(1);
    expect(history.steps[0]?.id).toBe(4);

    // Dispose is idempotent and stops recording
    history.dispose();
    history.dispose();
    expect(history.disposed).toBe(true);
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(false);
    expect(history.steps).toEqual([]);
    expect(history.byteLength).toBe(0);

    editFactory(factory, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 40, y: 0, z: 0 } });
    });
    expect(history.steps).toEqual([]);
  });

  it("enforces maxSteps and soft maxBytes retention while always keeping at least 1 step", () => {
    const f1 = createFactory();
    const hMaxSteps = createHistory(f1, { maxSteps: 2 });
    for (let i = 0; i < 4; i += 1) {
      editFactory(f1, (d) => {
        d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: i * 5, y: 0, z: 0 } });
      });
    }
    expect(hMaxSteps.steps.map((s) => s.id)).toEqual([3, 4]);
    expect(hMaxSteps.cursor).toBe(2);
    expect(hMaxSteps.undo()).toBe(true);
    expect(hMaxSteps.undo()).toBe(true);
    expect(hMaxSteps.undo()).toBe(false);
    expect(f1.buildings.size).toBe(2);
    hMaxSteps.dispose();

    // Soft maxBytes: 1 byte retains at least the latest single step even when it exceeds maxBytes
    const f2 = createFactory();
    const hMaxBytes = createHistory(f2, { maxBytes: 1 });
    editFactory(f2, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 0, z: 0 } });
    });
    expect(hMaxBytes.steps).toHaveLength(1);
    expect(hMaxBytes.byteLength).toBeGreaterThan(1);

    editFactory(f2, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 5, y: 0, z: 0 } });
    });
    expect(hMaxBytes.steps).toHaveLength(1);
    expect(hMaxBytes.steps[0]?.id).toBe(2);
    hMaxBytes.dispose();
  });

  it("throws documented FactoryError codes for invalid options, active edits, and disposed state", () => {
    const factory = createFactory();

    for (const bad of [
      null,
      { maxSteps: 0 },
      { maxSteps: -2 },
      { maxSteps: 1.5 },
      { maxBytes: 0 },
      { maxBytes: Number.POSITIVE_INFINITY },
    ]) {
      try {
        createHistory(factory, bad as never);
        expect.unreachable("Expected INVALID_ARGUMENT");
      } catch (err) {
        expect(err).toBeInstanceOf(FactoryError);
        expect((err as FactoryError).code).toBe(FactoryErrorCode.INVALID_ARGUMENT);
      }
    }

    const history = createHistory(factory);
    editFactory(factory, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 0, z: 0 } });
      try {
        history.undo();
        expect.unreachable("Expected EDIT_ACTIVE");
      } catch (err) {
        expect((err as FactoryError).code).toBe(FactoryErrorCode.EDIT_ACTIVE);
      }
      try {
        history.redo();
        expect.unreachable("Expected EDIT_ACTIVE");
      } catch (err) {
        expect((err as FactoryError).code).toBe(FactoryErrorCode.EDIT_ACTIVE);
      }
    });

    history.dispose();
    for (const op of [() => history.undo(), () => history.redo(), () => history.clear()]) {
      try {
        op();
        expect.unreachable("Expected INVALID_STATE");
      } catch (err) {
        expect((err as FactoryError).code).toBe(FactoryErrorCode.INVALID_STATE);
      }
    }
  });

  it("undoes and redoes draft.merge in 1 atomic step including Splitter priorities and filters", () => {
    const source = createFactory();
    editFactory(source, (d) => {
      const bIn = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 0, y: -1, z: 0 },
      });
      const sp = d.buildings.add({
        itemId: ItemId.Splitter,
        layout: SplitterLayout.A,
        position: { x: 0, y: 0, z: 0 },
      });
      const bOut = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 0, y: 1, z: 0 },
      });
      const p0 = sp.ports[0];
      const p2 = sp.ports[2];
      if (!p0 || !p2) throw new Error("Expected ports");
      d.buildings.connect(bIn, p2);
      d.buildings.connect(p0, bOut);
      sp.priorityInput = p2;
      sp.priorityOutput = p0;
      sp.priorityFilterId = ItemId.QuantumChip;
    });

    const target = createFactory();
    const history = createHistory(target);
    let mergedIds: number[] = [];

    editFactory(target, (d) => {
      const { buildings: created } = d.merge(source, { anchor: { x: 20, y: 10, z: 0 }, yaw: 90 });
      mergedIds = [...created.values()].map((b) => b.id);
    });

    expect(history.steps).toHaveLength(1);
    expect(target.buildings.size).toBe(3);
    const mergedSp = target.buildings.get(mergedIds[1] ?? 0);
    if (mergedSp?.kind !== BuildingKind.Splitter) throw new Error("Expected merged splitter");
    expect(mergedSp.priorityInput?.index).toBe(2);
    expect(mergedSp.priorityOutput?.index).toBe(0);
    expect(mergedSp.priorityFilterId).toBe(ItemId.QuantumChip);

    expect(history.undo()).toBe(true);
    expect(target.buildings.size).toBe(0);

    expect(history.redo()).toBe(true);
    expect(target.buildings.size).toBe(3);
    const restoredSp = target.buildings.get(mergedIds[1] ?? 0);
    if (restoredSp?.kind !== BuildingKind.Splitter) throw new Error("Expected restored splitter");
    expect(restoredSp.priorityInput?.index).toBe(2);
    expect(restoredSp.priorityOutput?.index).toBe(0);
    expect(restoredSp.priorityFilterId).toBe(ItemId.QuantumChip);

    history.dispose();
  });
});
