import { describe, expect, it } from "vitest";
import { cloneFactoryStore, cloneFactoryStoreSelection } from "../../src/engine/clone.js";
import { createFactoryColumns } from "../../src/engine/columns-view.js";
import { applyPatch, runEdit } from "../../src/engine/edit-patch.js";
import { FactoryError, FactoryErrorCode } from "../../src/engine/error.js";
import {
  BUILDING_FLAGS,
  createFactoryStore,
  EDGE_KIND,
  requireSlot,
  slotOf,
} from "../../src/engine/factory-store.js";
import { ItemId, RecipeId } from "../../src/generated/catalog.js";

describe("Atomic EditSession and FactoryPatch undo/redo", () => {
  it("returns undefined for no-op edits without bumping revisions", () => {
    const store = createFactoryStore();
    const cols = createFactoryColumns(store);

    runEdit(store, (d) => {
      d.add({ itemId: ItemId.AssemblingMachineMkI, position: { x: 0, y: 0, z: 0 } });
    });
    const rev = cols.revision;
    const gRev = cols.geometryRevision;
    const tRev = cols.topologyRevision;

    const p1 = runEdit(store, () => {});
    const p2 = runEdit(store, (d) => {
      d.setDenseField(1, "recipeId", 0);
      expect(d.remove(999)).toBe(false);
      d.disconnectAll(1);
      d.unstack(1);
    });

    expect(p1).toBeUndefined();
    expect(p2).toBeUndefined();
    expect(cols.revision).toBe(rev);
    expect(cols.geometryRevision).toBe(gRev);
    expect(cols.topologyRevision).toBe(tRev);
  });

  it("throws EDIT_ACTIVE on nested edit/apply and DRAFT_CLOSED after close", () => {
    const store = createFactoryStore();
    const seedPatch = runEdit(store, (d) => {
      d.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 0, z: 0 } });
    });
    expect(seedPatch).toBeDefined();

    let leakedDraft: Parameters<Parameters<typeof runEdit>[1]>[0] | undefined;

    runEdit(store, (d) => {
      leakedDraft = d;
      try {
        runEdit(store, () => {});
        expect.unreachable("Nested runEdit should throw EDIT_ACTIVE");
      } catch (err) {
        expect(err).toBeInstanceOf(FactoryError);
        expect((err as FactoryError).code).toBe(FactoryErrorCode.EDIT_ACTIVE);
      }

      if (seedPatch) {
        try {
          applyPatch(store, seedPatch);
          expect.unreachable("Nested applyPatch should throw EDIT_ACTIVE");
        } catch (err) {
          expect((err as FactoryError).code).toBe(FactoryErrorCode.EDIT_ACTIVE);
        }
      }

      // Outer edit remains intact and usable
      d.add({ itemId: ItemId.TeslaTower, position: { x: 5, y: 0, z: 0 } });
    });

    expect(store.count).toBe(2);

    expect(() =>
      leakedDraft?.add({ itemId: ItemId.TeslaTower, position: { x: 10, y: 0, z: 0 } }),
    ).toThrowError(FactoryError);
    try {
      leakedDraft?.remove(1);
    } catch (err) {
      expect((err as FactoryError).code).toBe(FactoryErrorCode.DRAFT_CLOSED);
    }
  });

  it("performs exact LIFO rollback on exception, restoring swap-removes, nextId, and invalidating new handles", () => {
    const store = createFactoryStore();
    const cols = createFactoryColumns(store);

    let belt1 = 0;
    let belt2 = 0;
    let monitor1 = 0;
    let depot1 = 0;
    let lab1 = 0;
    let lab2 = 0;

    runEdit(store, (d) => {
      belt1 = d.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 0, z: 0 } }).id;
      belt2 = d.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 1, y: 0, z: 0 } }).id;
      monitor1 = d.add({ itemId: ItemId.TrafficMonitor, position: { x: 0, y: 0, z: 0 } }).id;
      depot1 = d.add({ itemId: ItemId.DepotMkI, position: { x: 5, y: 0, z: 0 } }).id;
      lab1 = d.add({ itemId: ItemId.MatrixLab, position: { x: 10, y: 0, z: 0 } }).id;
      lab2 = d.add({ itemId: ItemId.MatrixLab, position: { x: 10, y: 0, z: 3 } }).id;

      d.connect(EDGE_KIND.BeltToBelt, belt1, 0, belt2, 1);
      d.setAddonBeltLink(monitor1, "monitor", belt1);
      d.setDepotCellFilter(depot1, 2, ItemId.IronIngot);
      d.setDenseField(lab1, "recipeId", RecipeId.ElectromagneticMatrix);
      d.stack(lab2, lab1);
    });

    const preNextId = store.nextId;
    const preRev = cols.revision;
    const preGeomRev = cols.geometryRevision;
    const preTopoRev = cols.topologyRevision;
    const preCount = store.count;
    const preMonitorSlot = slotOf(store, monitor1);

    let createdBeforeThrow = 0;
    let closedDraftRef: Parameters<Parameters<typeof runEdit>[1]>[0] | undefined;

    expect(() =>
      runEdit(store, (d) => {
        closedDraftRef = d;
        createdBeforeThrow = d.add({
          itemId: ItemId.TeslaTower,
          position: { x: 99, y: 99, z: 0 },
        }).id;
        d.disconnect(EDGE_KIND.BeltToBelt, belt1, 0, belt2, 1);
        expect(d.remove(monitor1)).toBe(true); // swap-removes slot 2
        d.setDepotCellFilter(depot1, 2, ItemId.CopperIngot);
        d.unstack(lab2);
        d.setDenseField(lab2, "recipeId", RecipeId.EnergyMatrix);
        throw new RangeError("Intentional failure");
      }),
    ).toThrowError("Intentional failure");

    // Draft is closed even after rollback
    try {
      closedDraftRef?.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 0, z: 0 } });
      expect.unreachable();
    } catch (err) {
      expect((err as FactoryError).code).toBe(FactoryErrorCode.DRAFT_CLOSED);
    }

    // Exact state restored
    expect(store.count).toBe(preCount);
    expect(store.nextId).toBe(preNextId);
    expect(cols.revision).toBe(preRev);
    expect(cols.geometryRevision).toBe(preGeomRev);
    expect(cols.topologyRevision).toBe(preTopoRev);

    // Newly created building invalidated
    expect(slotOf(store, createdBeforeThrow)).toBe(-1);
    expect(() => requireSlot(store, createdBeforeThrow)).toThrowError(FactoryError);

    // Removed monitor resurrected at exact original slot with derived belt target intact
    expect(slotOf(store, monitor1)).toBe(preMonitorSlot);
    const mIdx = store.sparseIndex[preMonitorSlot] ?? -1;
    expect(store.monitorPool.targetBeltSlot[mIdx]).toBe(slotOf(store, belt1));

    // Connection, depot filter, and lab stack restored
    expect(cols.beltOutSlot[slotOf(store, belt1)]).toBe(slotOf(store, belt2));
    const dIdx = store.sparseIndex[slotOf(store, depot1)] ?? -1;
    expect(store.depotPool.cellFilters[dIdx * 60 + 2]).toBe(ItemId.IronIngot);
    expect(cols.stackBottomSlot[slotOf(store, lab2)]).toBe(slotOf(store, lab1));
    expect(cols.recipeId[slotOf(store, lab2)]).toBe(RecipeId.ElectromagneticMatrix);
  });

  it("supports arbitrary O(delta) undo/redo involutions and rejects foreign/stale patches", () => {
    const storeA = createFactoryStore();
    const storeB = createFactoryStore();
    const colsA = createFactoryColumns(storeA);

    let b1 = 0;
    let b2 = 0;
    let splitter = 0;

    const p1 = runEdit(storeA, (d) => {
      b1 = d.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 0, z: 0 } }).id;
      b2 = d.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 1, y: 0, z: 0 } }).id;
      splitter = d.add({
        itemId: ItemId.Splitter,
        layout: 0,
        position: { x: 2, y: 0, z: 0 },
      }).id;
      d.connect(EDGE_KIND.BeltToPort, b1, 0, splitter, 0);
      d.connect(EDGE_KIND.PortToBelt, splitter, 2, b2, 1);
      d.setSplitterPriority(splitter, {
        priorityInputPort: 0,
        priorityOutputPort: 2,
        priorityFilterId: ItemId.IronOre,
        priorityPresets: 0,
        priorityFilterPresetId: 0,
      });
      d.setBeltSignal(b1, ItemId.IronOre, 42);
    });

    expect(p1).toBeDefined();
    if (p1 === undefined) throw new Error("Expected patch");
    expect(p1.byteLength).toBeGreaterThan(0);
    expect(Object.keys(p1)).toEqual(["byteLength"]);

    // Reject foreign factory
    expect(() => applyPatch(storeB, p1)).toThrowError(FactoryError);
    try {
      applyPatch(storeB, p1);
    } catch (err) {
      expect((err as FactoryError).code).toBe(FactoryErrorCode.INVALID_PATCH);
    }

    // Reject forged patch object
    expect(() => applyPatch(storeA, { byteLength: 64 })).toThrowError(FactoryError);

    const p2 = runEdit(storeA, (d) => {
      d.disconnect(EDGE_KIND.PortToBelt, splitter, 2, b2, 1);
      expect(d.remove(b2)).toBe(true);
      d.setDenseField(b1, "itemId", ItemId.ConveyorBeltMkIII);
    });
    expect(p2).toBeDefined();
    if (p2 === undefined) throw new Error("Expected patch");

    // Old patch p1 is now stale
    try {
      applyPatch(storeA, p1);
      expect.unreachable("Stale patch must throw INVALID_PATCH");
    } catch (err) {
      expect((err as FactoryError).code).toBe(FactoryErrorCode.INVALID_PATCH);
    }

    // Undo p2 -> Redo p2 -> Undo p2
    const revBeforeUndo = colsA.revision;
    const redo2 = applyPatch(storeA, p2);
    expect(colsA.revision).toBe(revBeforeUndo + 1); // monotonic!
    expect(storeA.count).toBe(3);
    expect(slotOf(storeA, b2)).toBeGreaterThanOrEqual(0);
    expect(storeA.itemId[slotOf(storeA, b1)]).toBe(ItemId.ConveyorBeltMkI);
    const spIdx = storeA.sparseIndex[slotOf(storeA, splitter)] ?? -1;
    expect(storeA.splitterPool.priorityOutputPort[spIdx]).toBe(2);
    expect(storeA.filterId[slotOf(storeA, splitter)]).toBe(ItemId.IronOre);

    // Re-applying p2 now fails as stale
    expect(() => applyPatch(storeA, p2)).toThrowError(FactoryError);

    const undo2Again = applyPatch(storeA, redo2);
    expect(colsA.revision).toBe(revBeforeUndo + 2);
    expect(storeA.count).toBe(2);
    expect(slotOf(storeA, b2)).toBe(-1);
    expect(storeA.itemId[slotOf(storeA, b1)]).toBe(ItemId.ConveyorBeltMkIII);

    const redo2Again = applyPatch(storeA, undo2Again);
    expect(storeA.count).toBe(3);
    expect(redo2Again.byteLength).toBeGreaterThan(0);
  });
});

describe("Direct Memory Cloning and Selection Subsetting", () => {
  it("clones a complete factory with isolated memory and preserved IDs", () => {
    const source = createFactoryStore();
    runEdit(source, (d) => {
      const b1 = d.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 0, z: 0 } }).id;
      const b2 = d.add({ itemId: ItemId.ConveyorBeltMkII, position: { x: 1, y: 0, z: 0 } }).id;
      d.connect(EDGE_KIND.BeltToBelt, b1, 0, b2, 1);
      d.setBeltSignal(b1, ItemId.Coal, 100);
      const depot = d.add({ itemId: ItemId.DepotMkI, position: { x: 5, y: 0, z: 0 } }).id;
      d.setDepotBannedCount(depot, 5);
      d.setDepotCellFilter(depot, 0, ItemId.Steel);
    });

    const copy = cloneFactoryStore(source);
    expect(copy.count).toBe(source.count);
    expect(copy.nextId).toBe(source.nextId);
    expect(copy.edgeCount).toBe(source.edgeCount);
    expect(copy.posX.buffer).not.toBe(source.posX.buffer);

    // Mutate copy and confirm source is completely unaffected
    runEdit(copy, (d) => {
      d.setBeltSignal(1, ItemId.IronOre, 7);
      d.setDepotCellFilter(3, 0, ItemId.CopperIngot);
    });

    expect(source.beltPool.signalIconId[source.sparseIndex[0] ?? 0]).toBe(ItemId.Coal);
    expect(source.depotPool.cellFilters[(source.sparseIndex[2] ?? 0) * 60]).toBe(ItemId.Steel);
  });

  it("clones a selection preserving IDs, nextId, internal edges, adjacent stacks, and Splitter priority presets", () => {
    const source = createFactoryStore();
    let inBelt = 0;
    let outBeltKeep = 0;
    let outBeltDrop = 0;
    let splitter = 0;
    let lab1 = 0;
    let lab2 = 0;
    let lab3 = 0;

    runEdit(source, (d) => {
      inBelt = d.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 0, z: 0 } }).id;
      splitter = d.add({
        itemId: ItemId.Splitter,
        layout: 0,
        position: { x: 1, y: 0, z: 0 },
      }).id;
      outBeltKeep = d.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 2, y: 0, z: 0 } }).id;
      outBeltDrop = d.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 1, y: 1, z: 0 } }).id;
      lab1 = d.add({ itemId: ItemId.MatrixLab, position: { x: 10, y: 0, z: 0 } }).id;
      lab2 = d.add({ itemId: ItemId.MatrixLab, position: { x: 10, y: 0, z: 3 } }).id;
      lab3 = d.add({ itemId: ItemId.SelfEvolutionLab, position: { x: 10, y: 0, z: 6 } }).id;

      d.connect(EDGE_KIND.BeltToPort, inBelt, 0, splitter, 0);
      d.connect(EDGE_KIND.PortToBelt, splitter, 1, outBeltKeep, 1);
      d.connect(EDGE_KIND.PortToBelt, splitter, 2, outBeltDrop, 1);
      d.setSplitterPriority(splitter, {
        priorityInputPort: 0,
        priorityOutputPort: 2,
        priorityFilterId: ItemId.TitaniumIngot,
        priorityPresets: 0,
        priorityFilterPresetId: 0,
      });

      d.setDenseField(lab1, "recipeId", RecipeId.InformationMatrix);
      d.setDenseField(lab1, "flags", BUILDING_FLAGS.FORCE_ACCELERATION);
      d.stack(lab2, lab1);
      d.stack(lab3, lab2);
    });

    // Reject invalid selection upfront without side effects
    expect(() => cloneFactoryStoreSelection(source, [999])).toThrowError(FactoryError);
    expect(() => cloneFactoryStoreSelection(source, [0])).toThrowError(FactoryError);

    // Clone subset with duplicates: keep inBelt, splitter, outBeltKeep, lab2, lab3 (drop outBeltDrop and lab1)
    const sub = cloneFactoryStoreSelection(source, [
      lab3,
      splitter,
      inBelt,
      splitter,
      outBeltKeep,
      lab2,
    ]);
    expect(sub.count).toBe(5);
    expect(sub.nextId).toBe(source.nextId);

    // Preserved IDs
    expect(slotOf(sub, inBelt)).toBeGreaterThanOrEqual(0);
    expect(slotOf(sub, outBeltDrop)).toBe(-1);
    expect(slotOf(sub, lab1)).toBe(-1);

    // Adjacent stack: lab2 is now base layer, lab3 remains stacked on lab2
    const sLab2 = slotOf(sub, lab2);
    const sLab3 = slotOf(sub, lab3);
    expect(sub.stackBottomSlot[sLab2]).toBe(-1);
    expect(sub.stackTopSlot[sLab2]).toBe(sLab3);
    expect(sub.stackBottomSlot[sLab3]).toBe(sLab2);

    // Disconnected Splitter priorityOutput port 2 became a preset while connected priorityInput port 0 stayed active
    const sSplit = slotOf(sub, splitter);
    const spIdx = sub.sparseIndex[sSplit] ?? -1;
    expect(sub.splitterPool.priorityInputPort[spIdx]).toBe(0);
    expect(sub.splitterPool.priorityOutputPort[spIdx]).toBe(-1);
    expect(sub.filterId[sSplit]).toBe(0);
    expect(sub.splitterPool.priorityPresets[spIdx]).toBe(1 << 2);
    expect(sub.splitterPool.priorityFilterPresetId[spIdx]).toBe(ItemId.TitaniumIngot);

    // Reconnecting a new belt to port 2 restores priority output & filter from preset!
    runEdit(sub, (d) => {
      const newBelt = d.add({ itemId: ItemId.ConveyorBeltMkII, position: { x: 1, y: 1, z: 0 } }).id;
      expect(newBelt).toBe(source.nextId); // high-water mark preserved!
      d.connect(EDGE_KIND.PortToBelt, splitter, 2, newBelt, 1);
    });
    expect(sub.splitterPool.priorityOutputPort[spIdx]).toBe(2);
    expect(sub.filterId[sSplit]).toBe(ItemId.TitaniumIngot);

    // Non-adjacent stack selection [lab1, lab3] detaches both
    const nonAdj = cloneFactoryStoreSelection(source, [lab1, lab3]);
    expect(nonAdj.stackTopSlot[slotOf(nonAdj, lab1)]).toBe(-1);
    expect(nonAdj.stackBottomSlot[slotOf(nonAdj, lab3)]).toBe(-1);
  });
});
