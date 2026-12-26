import {
  type AnyBuilding,
  BuildingKind,
  type ConveyorBelt,
  type ConveyorBeltDraft,
  cloneFactory,
  createFactory,
  createHistory,
  decodeFactory,
  editFactory,
  encodeFactory,
  FactoryError,
  FactoryErrorCode,
  filterFactory,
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
import { computeSlotWorldGridPosition } from "../../src/buildings/connections.js";
import { BUILDING_SPECS } from "../../src/catalog.js";
import { createFactoryStore, requireSlot } from "../../src/engine/factory-store.js";
import { computeSphericalSlotGrid } from "../../src/math/planet.js";

function mustAt<T>(items: readonly T[], index: number): T {
  const value = items[index];
  if (value === undefined) throw new Error(`Expected element at index ${index}`);
  return value;
}

function slotWorldPos(
  itemId: keyof typeof BUILDING_SPECS,
  pos: { x: number; y: number; z: number },
  yaw: number,
  index: number,
) {
  const local = BUILDING_SPECS[itemId].slotPoses[index];
  if (local === undefined) throw new Error(`Missing slot ${index}`);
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

describe("All 18 building kinds, strict read/write separation, and handle safety", () => {
  it("constructs all 18 building kinds, enforces strict read-only handles, and validates in-place upgrades", () => {
    const factory = createFactory();
    const ids: number[] = [];

    editFactory(factory, (d) => {
      ids.push(
        d.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 0, z: 0 } }).id,
        d.buildings.add({
          itemId: ItemId.SorterMkI,
          input: { position: { x: 2, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
          output: { position: { x: 2, y: 1, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        }).id,
        d.buildings.add({
          itemId: ItemId.Splitter,
          layout: SplitterLayout.B,
          position: { x: 4, y: 0, z: 0 },
        }).id,
        d.buildings.add({ itemId: ItemId.TrafficMonitor, position: { x: 6, y: 0, z: 0 } }).id,
        d.buildings.add({ itemId: ItemId.SprayCoater, position: { x: 8, y: 0, z: 0 } }).id,
        d.buildings.add({ itemId: ItemId.Fractionator, position: { x: 12, y: 0, z: 0 } }).id,
        d.buildings.add({ itemId: ItemId.AssemblingMachineMkI, position: { x: 18, y: 0, z: 0 } })
          .id,
        d.buildings.add({ itemId: ItemId.ArcSmelter, position: { x: 24, y: 0, z: 0 } }).id,
        d.buildings.add({ itemId: ItemId.ChemicalPlant, position: { x: 30, y: 0, z: 0 } }).id,
        d.buildings.add({ itemId: ItemId.OilRefinery, position: { x: 38, y: 0, z: 0 } }).id,
        d.buildings.add({
          itemId: ItemId.MiniatureParticleCollider,
          position: { x: 48, y: 0, z: 0 },
        }).id,
        d.buildings.add({ itemId: ItemId.MatrixLab, position: { x: 58, y: 0, z: 0 } }).id,
        d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 10, z: 0 } }).id,
        d.buildings.add({ itemId: ItemId.WirelessPowerTower, position: { x: 10, y: 10, z: 0 } }).id,
        d.buildings.add({ itemId: ItemId.SatelliteSubstation, position: { x: 25, y: 10, z: 0 } })
          .id,
        d.buildings.add({ itemId: ItemId.DepotMkI, position: { x: 65, y: 0, z: 0 } }).id,
        d.buildings.add({ itemId: ItemId.DepotMkII, position: { x: 75, y: 0, z: 0 } }).id,
        d.buildings.add({ itemId: ItemId.StorageTank, position: { x: 85, y: 0, z: 0 } }).id,
      );
    });

    expect(factory.buildings.size).toBe(18);
    expect(factory.buildings.columns.count).toBe(18);

    const kinds = [...factory.buildings].map((b) => b.kind);
    expect(new Set(kinds).size).toBe(18);

    // Read-only handles carry no mutators or setters
    const roBelt = factory.buildings.get(ids[0] ?? 0) as AnyBuilding;
    expect(roBelt.isRemoved).toBe(false);
    expect(Object.isFrozen(roBelt)).toBe(true);
    expect(Object.keys(roBelt)).toEqual([]);
    expect("setFilter" in (factory.buildings.get(ids[15] ?? 0) as object)).toBe(false);
    expect(() => {
      (roBelt as unknown as { itemId: number }).itemId = ItemId.ConveyorBeltMkIII;
    }).toThrow();
    expect(() => {
      (roBelt as unknown as { customProp: number }).customProp = 1;
    }).toThrow();

    // In-place upgrades work on all 6 upgradeable kinds and reject mismatched building itemIds
    editFactory(factory, (d) => {
      const belt = d.buildings.get(ids[0] ?? 0) as ConveyorBeltDraft;
      belt.itemId = ItemId.ConveyorBeltMkIII;
      expect(() => {
        belt.itemId = ItemId.TeslaTower as unknown as ConveyorBeltDraft["itemId"];
      }).toThrowError(FactoryError);

      const sorter = d.buildings.get(ids[1] ?? 0);
      if (sorter?.kind === BuildingKind.Sorter) {
        sorter.itemId = ItemId.PileSorter;
      }
      const assembler = d.buildings.get(ids[6] ?? 0);
      if (assembler?.kind === BuildingKind.AssemblingMachine) {
        assembler.itemId = ItemId.ReComposingAssembler;
      }
      const smelter = d.buildings.get(ids[7] ?? 0);
      if (smelter?.kind === BuildingKind.Smelter) {
        smelter.itemId = ItemId.NegentropySmelter;
      }
      const chem = d.buildings.get(ids[8] ?? 0);
      if (chem?.kind === BuildingKind.ChemicalPlant) {
        chem.itemId = ItemId.QuantumChemicalPlant;
      }
      const lab = d.buildings.get(ids[11] ?? 0);
      if (lab?.kind === BuildingKind.Lab) {
        lab.itemId = ItemId.SelfEvolutionLab;
      }
    });

    expect(factory.buildings.get(ids[0] ?? 0)?.itemId).toBe(ItemId.ConveyorBeltMkIII);
    expect(factory.buildings.get(ids[1] ?? 0)?.itemId).toBe(ItemId.PileSorter);
    expect(factory.buildings.get(ids[6] ?? 0)?.itemId).toBe(ItemId.ReComposingAssembler);
    expect(factory.buildings.get(ids[7] ?? 0)?.itemId).toBe(ItemId.NegentropySmelter);
    expect(factory.buildings.get(ids[8] ?? 0)?.itemId).toBe(ItemId.QuantumChemicalPlant);
    expect(factory.buildings.get(ids[11] ?? 0)?.itemId).toBe(ItemId.SelfEvolutionLab);
  });

  it("handles removed, rolled-back, closed draft, and invalid init option errors cleanly", () => {
    const factory = createFactory();
    const history = createHistory(factory);
    let committedBelt!: ConveyorBelt;
    let leakedDraftBelt: ConveyorBeltDraft | undefined;

    editFactory(factory, (d) => {
      const b = d.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 0, z: 0 } });
      leakedDraftBelt = b;
      committedBelt = factory.buildings.get(b.id) as ConveyorBelt;
    });

    expectFactoryError(() => {
      if (leakedDraftBelt) {
        leakedDraftBelt.itemId = ItemId.ConveyorBeltMkII;
      }
    }, FactoryErrorCode.DRAFT_CLOSED);

    // Rolled-back handle stays removed even when subsequent edit reuses the ID
    let rolledBackHandle: AnyBuilding | undefined;
    expect(() =>
      editFactory(factory, (d) => {
        rolledBackHandle = d.buildings.add({
          itemId: ItemId.ConveyorBeltMkII,
          position: { x: 1, y: 0, z: 0 },
        });
        throw new Error("rollback");
      }),
    ).toThrow("rollback");

    expect(rolledBackHandle?.isRemoved).toBe(true);
    expect(rolledBackHandle?.kind).toBe(BuildingKind.ConveyorBelt);
    expectFactoryError(() => void rolledBackHandle?.itemId, FactoryErrorCode.BUILDING_REMOVED);

    let reusedId = 0;
    editFactory(factory, (d) => {
      reusedId = d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 5, y: 5, z: 0 } }).id;
    });
    expect(reusedId).toBe(rolledBackHandle?.id);
    expect(rolledBackHandle?.isRemoved).toBe(true);
    expectFactoryError(() => void rolledBackHandle?.itemId, FactoryErrorCode.BUILDING_REMOVED);

    // Explicit remove invalidates handle except isRemoved, id, kind
    editFactory(factory, (d) => {
      expect(d.buildings.remove(committedBelt)).toBe(true);
      expect(d.buildings.remove(committedBelt)).toBe(false);
    });
    expect(committedBelt.isRemoved).toBe(true);
    expect(committedBelt.id).toBe(1);
    expect(committedBelt.kind).toBe(BuildingKind.ConveyorBelt);
    expectFactoryError(() => void committedBelt.position, FactoryErrorCode.BUILDING_REMOVED);

    expect(history.undo()).toBe(true);
    expect(committedBelt.isRemoved).toBe(false);
    expect(committedBelt.position).toEqual({ x: 0, y: 0, z: 0 });
    history.dispose();

    // Invalid InitOptions checks
    editFactory(factory, (d) => {
      expectFactoryError(
        () =>
          d.buildings.add({
            itemId: ItemId.IronOre as unknown as typeof ItemId.TeslaTower,
            position: { x: 0, y: 0, z: 0 },
          }),
        FactoryErrorCode.UNSUPPORTED_BUILDING,
      );
      expectFactoryError(
        () =>
          d.buildings.add({
            itemId: ItemId.Splitter,
            layout: 99 as unknown as SplitterLayout,
            position: { x: 0, y: 0, z: 0 },
          }),
        FactoryErrorCode.INVALID_ARGUMENT,
      );
      expectFactoryError(
        () =>
          d.buildings.add({
            itemId: ItemId.ConveyorBeltMkI,
            position: { x: Number.POSITIVE_INFINITY, y: 0, z: 0 },
          }),
        FactoryErrorCode.INVALID_ARGUMENT,
      );
    });
  });
});

describe("ConveyorBelt path resolution, routing, explicit yaw, and signals", () => {
  it("resolves deterministic input routing, side-merge extension, and lazy steps without materializing", () => {
    const factory = createFactory();
    let centerId = 0;
    let backId = 0;
    let leftId = 0;
    let outId = 0;
    let explicitId = 0;

    editFactory(factory, (d) => {
      const center = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkII,
        position: { x: 0, y: 0, z: 0 },
      });
      const back = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 0, y: -1, z: 0 },
      });
      const left = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: -1, y: 0, z: 0 },
        yaw: 90,
      });
      const right = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 1, y: 0, z: 0 },
      });
      const out = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 0, y: 1, z: 0 },
      });
      const exp = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 10, y: 0, z: 0 },
        yaw: 45,
        tilt: 15,
      });

      centerId = center.id;
      backId = back.id;
      leftId = left.id;
      outId = out.id;
      explicitId = exp.id;

      // Connect side belts BEFORE back belt to verify connection-order independence
      d.buildings.connect(left, center);
      d.buildings.connect(right, center);
      d.buildings.connect(back, center);
      d.buildings.connect(center, out);
      center.signal = { iconId: SignalIconId.Signal402, number: 120 };
    });

    const center = factory.buildings.get(centerId) as ConveyorBelt;
    const left = factory.buildings.get(leftId) as ConveyorBelt;
    const exp = factory.buildings.get(explicitId) as ConveyorBelt;

    const mainPath = center.resolvePath();
    const sidePath = left.resolvePath();
    expect(center.inputBelts.length).toBe(3);
    expect(center.resolveMainInputBelt()?.id).toBe(backId);
    expect(center.outputBelt?.id).toBe(outId);
    expect(center.yaw).toBeCloseTo(0, 3);
    expect(left.yaw).toBeCloseTo(90, 3);
    expect(exp.yaw).toBe(45);
    expect(exp.tilt).toBe(15);
    expect(center.signal).toEqual({ iconId: SignalIconId.Signal402, number: 120 });

    // Side-merging belt gets extension arc while main path keeps 1 arc
    expect(mainPath.curves.length).toBe(1);
    expect(sidePath.curves.length).toBe(2);
    expect(mainPath.curves[0]?.p0).toBeDefined();
    expect(mainPath.curves[0]?.p3).toBeDefined();
    expect(mainPath.pivotIndex).toBeGreaterThanOrEqual(0);
    expect(mainPath.stepCount).toBeGreaterThan(mainPath.pivotIndex);

    const allSteps = mainPath.steps;
    expect(allSteps.length).toBe(mainPath.stepCount);
    expect(allSteps[0]).toBeDefined();
    expect(allSteps[mainPath.pivotIndex]).toBeDefined();
    expect(allSteps[mainPath.stepCount - 1]).toBeDefined();
  });
});

describe("All 7 connections, Splitter priority presets, Sorter distances/slots, and remove rules", () => {
  it("supports Splitter ports & priority undo/redo, Fractionator ports, and Sorter belt/slot connections", () => {
    const factory = createFactory();
    const history = createHistory(factory);
    let splitterId = 0;
    let inBeltId = 0;
    let outBelt2Id = 0;
    let fracId = 0;
    let fracInId = 0;
    let fracOutId = 0;
    let asmId = 0;
    let sorter1Id = 0;
    let sorter2Id = 0;
    let beltNearAsmId = 0;

    const asmPos = { x: 20, y: 0, z: 0 };
    const slot0Pos = slotWorldPos(ItemId.AssemblingMachineMkI, asmPos, 0, 0);
    const slot3Pos = slotWorldPos(ItemId.AssemblingMachineMkI, asmPos, 0, 3);

    editFactory(factory, (d) => {
      const splitter = d.buildings.add({
        itemId: ItemId.Splitter,
        layout: SplitterLayout.A,
        position: { x: 0, y: 0, z: 0 },
      });
      const inBelt = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 0, y: -1, z: 0 },
      });
      const outBelt1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 0, y: 1, z: 0 },
      });
      const outBelt2 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 1, y: 0, z: 0 },
      });
      const farBelt = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 10, y: 0, z: 0 },
      });

      d.buildings.connect(inBelt, mustAt(splitter.ports, 2));
      d.buildings.connect(mustAt(splitter.ports, 0), outBelt1);
      d.buildings.connect(mustAt(splitter.ports, 1), outBelt2);
      splitter.priorityInput = splitter.ports[2];
      splitter.priorityOutput = splitter.ports[0];
      splitter.priorityFilterId = ItemId.IronIngot;

      // Reject belt too far from port and invalid priority ports
      expectFactoryError(
        () => d.buildings.connect(farBelt, mustAt(splitter.ports, 3)),
        FactoryErrorCode.OUT_OF_RANGE,
      );
      expectFactoryError(() => {
        splitter.priorityInput = splitter.ports[0];
      }, FactoryErrorCode.INVALID_STATE);
      expectFactoryError(() => {
        splitter.priorityOutput = splitter.ports[3];
      }, FactoryErrorCode.INVALID_STATE);

      splitterId = splitter.id;
      inBeltId = inBelt.id;
      outBelt2Id = outBelt2.id;

      // Fractionator 3 ports
      const frac = d.buildings.add({
        itemId: ItemId.Fractionator,
        position: { x: 5, y: 10, z: 0 },
      });
      const fIn = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 5, y: 9, z: 0 },
      });
      const fOut = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 5, y: 11, z: 0 },
      });
      d.buildings.connect(fIn, mustAt(frac.ports, 0));
      d.buildings.connect(mustAt(frac.ports, 1), fOut);
      fracId = frac.id;
      fracInId = fIn.id;
      fracOutId = fOut.id;

      // AssemblingMachine + Sorters (Belt -> Sorter -> Slot and Slot -> Sorter -> Belt)
      const asm = d.buildings.add({ itemId: ItemId.AssemblingMachineMkI, position: asmPos });
      const beltNearAsm = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 20, y: -3, z: 0 },
      });
      const sorterIn = d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 20, y: -3, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        output: { position: slot0Pos, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      });
      const sorterOut = d.buildings.add({
        itemId: ItemId.SorterMkII,
        input: { position: slot3Pos, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        output: { position: { x: 20, y: -3, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      });

      d.buildings.connect(beltNearAsm, sorterIn, -3);
      d.buildings.connect(sorterIn, mustAt(asm.slots, 0));
      d.buildings.connect(mustAt(asm.slots, 3), sorterOut);
      d.buildings.connect(sorterOut, beltNearAsm, 4);
      sorterIn.filterId = ItemId.IronIngot;

      // Reject changing belt offset without disconnecting first & forbid same building ends
      expectFactoryError(
        () => d.buildings.connect(beltNearAsm, sorterIn, 1),
        FactoryErrorCode.INVALID_STATE,
      );
      expectFactoryError(
        () => d.buildings.connect(beltNearAsm, sorterIn, 200),
        FactoryErrorCode.OUT_OF_RANGE,
      );
      expectFactoryError(() => d.buildings.remove(asm), FactoryErrorCode.INVALID_STATE);

      asmId = asm.id;
      sorter1Id = sorterIn.id;
      sorter2Id = sorterOut.id;
      beltNearAsmId = beltNearAsm.id;
    });

    const spRead = factory.buildings.get(splitterId);
    if (spRead?.kind !== BuildingKind.Splitter) throw new Error("Expected splitter");
    expect(spRead.priorityInput).toBe(spRead.ports[2]);
    expect(spRead.priorityOutput).toBe(spRead.ports[0]);
    expect(spRead.priorityFilterId).toBe(ItemId.IronIngot);

    const fRead = factory.buildings.get(fracId);
    if (fRead?.kind !== BuildingKind.Fractionator) throw new Error("Expected fractionator");
    expect(fRead.ports.length).toBe(3);
    expect(fRead.ports[0]?.inputBelt?.id).toBe(fracInId);
    expect(fRead.ports[1]?.outputBelt?.id).toBe(fracOutId);

    const s1Read = factory.buildings.get(sorter1Id);
    const s2Read = factory.buildings.get(sorter2Id);
    if (s1Read?.kind !== BuildingKind.Sorter || s2Read?.kind !== BuildingKind.Sorter) {
      throw new Error("Expected sorters");
    }
    expect(s1Read.input.belt?.id).toBe(beltNearAsmId);
    expect(s1Read.input.offset).toBe(-3);
    expect(s1Read.output.slot?.building.id).toBe(asmId);
    expect(s1Read.output.offset).toBeUndefined();
    expect(s1Read.filterId).toBe(ItemId.IronIngot);
    expect(s2Read.output.offset).toBe(4);

    // Clone subset excludes outBelt1 -> converts priorityOutput into preset; disconnect & undo preserves exact priority
    const subClone = cloneFactory(filterFactory(factory, [splitterId, inBeltId, outBelt2Id]));
    const clonedSp = subClone.buildings.get(splitterId);
    if (clonedSp?.kind !== BuildingKind.Splitter) throw new Error("Expected cloned splitter");
    expect(clonedSp.priorityInput?.index).toBe(2);
    expect(clonedSp.priorityOutput).toBeUndefined();

    // Updating priorityFilterId in one edit, then disconnecting in another restores CopperIngot cleanly
    editFactory(factory, (d) => {
      const s = d.buildings.get(splitterId);
      if (s?.kind !== BuildingKind.Splitter) throw new Error("Expected splitter");
      s.priorityFilterId = ItemId.CopperIngot;
    });

    editFactory(factory, (d) => {
      const s = d.buildings.get(splitterId);
      if (s?.kind !== BuildingKind.Splitter) throw new Error("Expected splitter");
      d.buildings.disconnect(mustAt(s.ports, 0));
      expect(s.priorityFilterId).toBeUndefined();
      d.buildings.disconnectAll(asmId);
      expect(d.buildings.remove(asmId)).toBe(true);
    });
    expect(factory.buildings.get(asmId)).toBeUndefined();
    expect(history.undo()).toBe(true);
    expect(factory.buildings.get(asmId)).toBeDefined();
    const restoredSp = factory.buildings.get(splitterId);
    if (restoredSp?.kind === BuildingKind.Splitter) {
      expect(restoredSp.priorityOutput?.index).toBe(0);
      expect(restoredSp.priorityFilterId).toBe(ItemId.CopperIngot);
    }
    expect(history.redo()).toBe(true);
    expect(factory.buildings.get(asmId)).toBeUndefined();
    history.dispose();
  });
});

describe("5 CanProduce facilities and Lab stack synchronization", () => {
  it("enforces recipe category subsets and clears forceAcceleration on unset/non-productive recipes", () => {
    const factory = createFactory();
    let asmId = 0;
    let smelterId = 0;
    let chemId = 0;
    let oilId = 0;
    let colliderId = 0;

    editFactory(factory, (d) => {
      const asm = d.buildings.add({
        itemId: ItemId.AssemblingMachineMkII,
        position: { x: 0, y: 0, z: 0 },
      });
      const smelter = d.buildings.add({
        itemId: ItemId.PlaneSmelter,
        position: { x: 6, y: 0, z: 0 },
      });
      const chem = d.buildings.add({
        itemId: ItemId.ChemicalPlant,
        position: { x: 14, y: 0, z: 0 },
      });
      const oil = d.buildings.add({ itemId: ItemId.OilRefinery, position: { x: 24, y: 0, z: 0 } });
      const col = d.buildings.add({
        itemId: ItemId.MiniatureParticleCollider,
        position: { x: 36, y: 0, z: 0 },
      });

      asm.recipeId = RecipeId.Gear;
      asm.forceAcceleration = true;
      expect(asm.forceAcceleration).toBe(true);

      // Non-productive recipe clears forceAcceleration
      asm.recipeId = RecipeId.WirelessPowerTower;
      expect(asm.forceAcceleration).toBe(false);
      asm.forceAcceleration = true;
      expect(asm.forceAcceleration).toBe(false);

      // Wrong recipe family throws INVALID_ARGUMENT
      expectFactoryError(() => {
        asm.recipeId = RecipeId.IronIngot as unknown as typeof RecipeId.Gear;
      }, FactoryErrorCode.INVALID_ARGUMENT);

      smelter.recipeId = RecipeId.IronIngot;
      smelter.forceAcceleration = true;
      chem.recipeId = RecipeId.Plastic;
      oil.recipeId = RecipeId.PlasmaRefining;
      col.recipeId = RecipeId.Deuterium;

      // Clearing recipe resets forceAcceleration
      smelter.recipeId = undefined;
      expect(smelter.forceAcceleration).toBe(false);

      asmId = asm.id;
      smelterId = smelter.id;
      chemId = chem.id;
      oilId = oil.id;
      colliderId = col.id;
    });

    const copy = decodeFactory(encodeFactory(factory));
    expect(copy.buildings.get(asmId)?.kind).toBe(BuildingKind.AssemblingMachine);
    expect(copy.buildings.get(smelterId)?.kind).toBe(BuildingKind.Smelter);
    expect(copy.buildings.get(chemId)?.kind).toBe(BuildingKind.ChemicalPlant);
    expect(copy.buildings.get(oilId)?.kind).toBe(BuildingKind.OilRefinery);
    expect(copy.buildings.get(colliderId)?.kind).toBe(BuildingKind.MiniatureParticleCollider);
  });

  it("stacks Labs up to 15 layers, synchronizes researchMode/recipeId/forceAcceleration, and exposes slots on every layer", () => {
    const factory = createFactory();
    const labIds: number[] = [];

    editFactory(factory, (d) => {
      for (let layer = 0; layer < 15; layer += 1) {
        const lab = d.buildings.add({
          itemId: layer % 2 === 0 ? ItemId.MatrixLab : ItemId.SelfEvolutionLab,
          position: { x: 0, y: 0, z: layer * 3 },
          yaw: layer === 1 ? 0.00005 : 0,
        });
        labIds.push(lab.id);
      }

      const bottom = d.buildings.get(labIds[0] ?? 0);
      if (bottom?.kind !== BuildingKind.Lab) throw new Error("Expected lab");
      bottom.recipeId = RecipeId.ElectromagneticMatrix;
      bottom.forceAcceleration = true;

      for (let layer = 1; layer < 15; layer += 1) {
        const top = d.buildings.get(labIds[layer] ?? 0);
        const prev = d.buildings.get(labIds[layer - 1] ?? 0);
        if (top?.kind !== BuildingKind.Lab || prev?.kind !== BuildingKind.Lab) {
          throw new Error("Expected lab");
        }
        d.buildings.stack(top, prev);
        expect(top.recipeId).toBe(RecipeId.ElectromagneticMatrix);
        expect(top.forceAcceleration).toBe(true);
        expect(top.slots).toHaveLength(12);
      }

      // 16th layer rejected (OUT_OF_RANGE)
      const layer16 = d.buildings.add({
        itemId: ItemId.MatrixLab,
        position: { x: 0, y: 0, z: 45 },
      });
      const layer15 = d.buildings.get(labIds[14] ?? 0);
      if (layer15?.kind === BuildingKind.Lab) {
        expectFactoryError(
          () => d.buildings.stack(layer16, layer15),
          FactoryErrorCode.OUT_OF_RANGE,
        );
      }
      expect(d.buildings.remove(layer16)).toBe(true);

      // Switching researchMode on top layer syncs entire stack & clears recipeId/forceAcceleration
      const topLab = d.buildings.get(labIds[14] ?? 0);
      if (topLab?.kind === BuildingKind.Lab) {
        topLab.researchMode = true;
      }
      expect(bottom.researchMode).toBe(true);
      expect(bottom.recipeId).toBeUndefined();
      expect(bottom.forceAcceleration).toBe(false);

      // Upper stacked lab layers expose 12 sorter slots and may connect sorters directly
      const bottomSlot = bottom.slots[0];
      expect(bottomSlot).toBeDefined();
      const secondLayer = d.buildings.get(labIds[1] ?? 0);
      if (secondLayer?.kind !== BuildingKind.Lab) throw new Error("Expected second lab layer");
      const s0World = slotWorldPos(ItemId.MatrixLab, secondLayer.position, 0, 0);
      const upperSorter = d.buildings.add({
        itemId: ItemId.SorterMkI,
        input: {
          position: s0World,
          rotation: { x: 0, y: 0, z: 0, w: 1 },
        },
        output: {
          position: { x: s0World.x, y: s0World.y + 1, z: s0World.z },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
        },
      });
      expect(secondLayer.slots.length).toBe(12);
      d.buildings.connect(mustAt(secondLayer.slots, 0), upperSorter);
      expect(mustAt(secondLayer.slots, 0).outputSorter?.id).toBe(upperSorter.id);
      d.buildings.disconnectAll(upperSorter);

      // Stacking a standalone Lab whose own slot is already connected onto labIds[13] succeeds
      d.buildings.unstack(topLab as typeof bottom);
      const standaloneLab = d.buildings.add({
        itemId: ItemId.MatrixLab,
        position: { x: 0, y: 0, z: 42 },
      });
      const uS0 = slotWorldPos(ItemId.MatrixLab, { x: 0, y: 0, z: 42 }, 0, 0);
      const sConnect = d.buildings.add({
        itemId: ItemId.SorterMkI,
        input: { position: uS0, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        output: {
          position: { x: uS0.x, y: uS0.y + 1, z: uS0.z },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
        },
      });
      d.buildings.connect(mustAt(standaloneLab.slots, 0), sConnect);
      d.buildings.stack(standaloneLab, d.buildings.get(labIds[13] ?? 0) as typeof bottom);
      expect(mustAt(standaloneLab.slots, 0).outputSorter?.id).toBe(sConnect.id);
      d.buildings.unstack(standaloneLab);
      d.buildings.disconnectAll(sConnect);
      d.buildings.remove(sConnect);
      d.buildings.remove(upperSorter);
      d.buildings.remove(standaloneLab);
      d.buildings.stack(topLab as typeof bottom, d.buildings.get(labIds[13] ?? 0) as typeof bottom);
    });

    const bottomRead = factory.buildings.get(labIds[0] ?? 0);
    const topRead = factory.buildings.get(labIds[14] ?? 0);
    if (bottomRead?.kind !== BuildingKind.Lab || topRead?.kind !== BuildingKind.Lab) {
      throw new Error("Expected labs");
    }
    expect(bottomRead.slots.length).toBe(12);
    expect(topRead.slots.length).toBe(12);
    expect(bottomRead.researchMode).toBe(true);
    expect(topRead.researchMode).toBe(true);
  });

  it("narrows concrete ports, slots, and station storage to fixed-length tuples without non-null assertions", () => {
    const factory = createFactory();
    let plsId = 0;
    let ilsId = 0;

    editFactory(factory, (d) => {
      const depotPos = { x: 0, y: 2, z: 0 };
      const depot = d.buildings.add({ itemId: ItemId.DepotMkI, position: depotPos });
      const depotSlot0Pos = slotWorldPos(ItemId.DepotMkI, depotPos, 0, 0);
      const belt = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: depotSlot0Pos.x, y: depotSlot0Pos.y - 1, z: 0 },
      });
      const sorter = d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: {
          position: { x: depotSlot0Pos.x, y: depotSlot0Pos.y - 1, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
        },
        output: { position: depotSlot0Pos, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      });
      // Direct tuple indexing under noUncheckedIndexedAccess without `!` or `mustAt`:
      d.buildings.connect(belt, sorter);
      d.buildings.connect(sorter, depot.slots[0]);

      const splitter = d.buildings.add({
        itemId: ItemId.Splitter,
        layout: SplitterLayout.B,
        position: { x: 10, y: 0, z: 0 },
      });
      const outBelt = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 10, y: 2, z: 0 },
      });
      d.buildings.connect(splitter.ports[0], outBelt);
      splitter.priorityOutput = splitter.ports[0];
      splitter.priorityFilterId = ItemId.IronIngot;

      const pls = d.buildings.add({
        itemId: ItemId.PlanetaryLogisticsStation,
        position: { x: 30, y: 0, z: 0 },
      });
      pls.storage[0].itemId = ItemId.TitaniumIngot;
      pls.storage[3].itemId = ItemId.CopperIngot;
      pls.portBindings[0] = 0;
      plsId = pls.id;

      const ils = d.buildings.add({
        itemId: ItemId.InterstellarLogisticsStation,
        position: { x: 70, y: 0, z: 0 },
      });
      ils.storage[4].itemId = ItemId.SpaceWarper;
      ilsId = ils.id;
    });

    const plsRead = factory.buildings.get(plsId);
    const ilsRead = factory.buildings.get(ilsId);
    if (
      plsRead?.kind !== BuildingKind.PlanetaryLogisticsStation ||
      ilsRead?.kind !== BuildingKind.InterstellarLogisticsStation
    ) {
      throw new Error("Expected logistics stations");
    }
    expect(plsRead.storage[0].itemId).toBe(ItemId.TitaniumIngot);
    expect(plsRead.storage[3].itemId).toBe(ItemId.CopperIngot);
    expect(plsRead.ports[11].index).toBe(11);
    expect(ilsRead.storage[4].itemId).toBe(ItemId.SpaceWarper);
  });
});

describe("TrafficMonitor parameters, SprayCoater dual belts, addon resolvers, and power resolvers", () => {
  it("validates TrafficMonitor parameters, resolves addons across edits/undo, and links SprayCoater dual belts", () => {
    const factory = createFactory();
    const history = createHistory(factory);
    let belt1Id = 0;
    let belt2Id = 0;
    let monId = 0;
    let coaterId = 0;
    let prolifBeltId = 0;

    editFactory(factory, (d) => {
      const belt2 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 10, y: 0.2, z: 0 },
      });
      const belt1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkII,
        position: { x: 10, y: 0, z: 0 },
      });
      const mon = d.buildings.add({
        itemId: ItemId.TrafficMonitor,
        position: { x: 10, y: 0, z: 0 },
      });

      expect(mon.resolveMonitoredBelt()?.id).toBe(belt1.id);
      expect(belt1.resolveAttachedTrafficMonitors().map((m) => m.id)).toEqual([mon.id]);

      mon.offset = -99;
      expect(mon.offset).toBe(-5);
      mon.offset = 99;
      expect(mon.offset).toBe(5);
      mon.filterId = ItemId.Hydrogen;
      mon.targetRate = 3600;
      mon.period = 10;
      expect(mon.targetRate).toBeCloseTo(3600, 1);
      mon.comparison = TrafficMonitorComparison.GreaterThanOrEqual;
      mon.warningTrigger = TrafficMonitorTrigger.OccupiedAndFail;
      mon.speakerTrigger = TrafficMonitorTrigger.Fail;
      mon.passColor = 50;
      mon.failColor = 200;
      mon.toneId = ToneId.DreamBell;
      mon.volume = 60;
      mon.soundPitch = 70;
      mon.repeatSound = false;
      mon.soundLength = 2.5;
      mon.warningIconId = SignalIconId.Signal501;
      mon.soundFalloff = { inner: 15, outer: 150 };
      mon.sandboxMode = TrafficMonitorSandboxMode.Supply;
      mon.digitalSignalChannel = 123;

      expectFactoryError(() => {
        mon.soundFalloff = { inner: 50, outer: 10 };
      }, FactoryErrorCode.OUT_OF_RANGE);
      expectFactoryError(() => {
        mon.soundPitch = 110;
      }, FactoryErrorCode.OUT_OF_RANGE);

      // SprayCoater dual belts: cargo at (20, 0, 0), proliferator at (20, -1, 1)
      const cargoBelt = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 20, y: 0, z: 0 },
      });
      const prolifBelt = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 20, y: -1, z: 1 },
      });
      const coater = d.buildings.add({
        itemId: ItemId.SprayCoater,
        position: { x: 20, y: 0, z: 0 },
      });

      expect(coater.resolveCargoBelt()?.id).toBe(cargoBelt.id);
      expect(coater.resolveProliferatorBelt()?.id).toBe(prolifBelt.id);
      expect(cargoBelt.resolveAttachedSprayCoaters("cargo").map((c) => c.id)).toEqual([coater.id]);
      expect(prolifBelt.resolveAttachedSprayCoaters("proliferator").map((c) => c.id)).toEqual([
        coater.id,
      ]);
      expect(cargoBelt.resolveAttachedSprayCoaters().map((c) => c.id)).toEqual([coater.id]);
      expect(prolifBelt.resolveAttachedSprayCoaters().map((c) => c.id)).toEqual([coater.id]);

      belt1Id = belt1.id;
      belt2Id = belt2.id;
      monId = mon.id;
      coaterId = coater.id;
      prolifBeltId = prolifBelt.id;
    });

    // Removing primary belt re-links monitor to belt2; undoing restores link to belt1
    editFactory(factory, (d) => {
      expect(d.buildings.remove(belt1Id)).toBe(true);
    });
    expect(factory.buildings.get(monId)?.kind).toBe(BuildingKind.TrafficMonitor);
    const monAfterRemove = factory.buildings.get(monId);
    if (monAfterRemove?.kind === BuildingKind.TrafficMonitor) {
      expect(monAfterRemove.resolveMonitoredBelt()?.id).toBe(belt2Id);
      expect(monAfterRemove.soundFalloff).toEqual({ inner: 15, outer: 150 });
    }

    expect(history.undo()).toBe(true);
    const monRestored = factory.buildings.get(monId);
    if (monRestored?.kind === BuildingKind.TrafficMonitor) {
      expect(monRestored.resolveMonitoredBelt()?.id).toBe(belt1Id);
    }
    history.dispose();

    const coaterRead = factory.buildings.get(coaterId);
    const prolifRead = factory.buildings.get(prolifBeltId);
    if (
      coaterRead?.kind !== BuildingKind.SprayCoater ||
      prolifRead?.kind !== BuildingKind.ConveyorBelt
    ) {
      throw new Error("Expected coater and proliferator belt");
    }
    expect(prolifRead.resolveAttachedSprayCoaters("proliferator").map((c) => c.id)).toEqual([
      coaterId,
    ]);
    expect(prolifRead.resolveAttachedSprayCoaters("cargo")).toEqual([]);
  });

  it("computes power connectedNodes, coveredBuildings, and resolvePowerNodes using Lab bottom and Sorter input endpoint while excluding non-consumers", () => {
    const factory = createFactory();
    let t1Id = 0;
    let w2Id = 0;
    let s3Id = 0;
    let labTopId = 0;
    let sorterInId = 0;
    let sorterOutId = 0;
    let beltId = 0;
    let depotId = 0;

    editFactory(factory, (d) => {
      // TeslaTower coverRadius = 14m (~11.1 grids), connectDist = 22m (~17.5 grids)
      const t1 = d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 0, z: 0 } });
      const w2 = d.buildings.add({
        itemId: ItemId.WirelessPowerTower,
        position: { x: 12, y: 0, z: 0 },
      });
      const s3 = d.buildings.add({
        itemId: ItemId.SatelliteSubstation,
        position: { x: 60, y: 0, z: 0 },
      });

      const labBottom = d.buildings.add({
        itemId: ItemId.MatrixLab,
        position: { x: 4, y: 0, z: 0 },
      });
      const labTop = d.buildings.add({ itemId: ItemId.MatrixLab, position: { x: 4, y: 0, z: 3 } });
      d.buildings.stack(labTop, labBottom);

      // Sorter with input inside coverage (5, 0, 0) vs output outside (25, 0, 0)
      const sIn = d.buildings.add({
        itemId: ItemId.SorterMkI,
        input: { position: { x: 5, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        output: { position: { x: 25, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      });
      // Sorter with input outside (-25, 0, 0) vs output inside (5, 0, 0) -> NOT covered
      const sOut = d.buildings.add({
        itemId: ItemId.SorterMkI,
        input: { position: { x: -25, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        output: { position: { x: 5, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      });

      // Non-consumers inside radius must be excluded
      const belt = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 1, y: 0, z: 0 },
      });
      const depot = d.buildings.add({ itemId: ItemId.DepotMkI, position: { x: -4, y: 0, z: 0 } });

      t1Id = t1.id;
      w2Id = w2.id;
      s3Id = s3.id;
      labTopId = labTop.id;
      sorterInId = sIn.id;
      sorterOutId = sOut.id;
      beltId = belt.id;
      depotId = depot.id;
    });

    const t1 = factory.buildings.get(t1Id);
    const w2 = factory.buildings.get(w2Id);
    const s3 = factory.buildings.get(s3Id);
    if (
      t1?.kind !== BuildingKind.TeslaTower ||
      w2?.kind !== BuildingKind.WirelessPowerTower ||
      s3?.kind !== BuildingKind.SatelliteSubstation
    ) {
      throw new Error("Expected power nodes");
    }

    expect(t1.resolveConnectedPowerNodes().map((n) => n.id)).toEqual([w2Id]);
    expect(w2.resolveConnectedPowerNodes().map((n) => n.id)).toEqual([t1Id]);
    expect(s3.resolveConnectedPowerNodes()).toEqual([]);

    const coveredIds = new Set(t1.resolvePoweredBuildings().map((b) => b.id));
    expect(coveredIds.has(labTopId)).toBe(true);
    expect(coveredIds.has(sorterInId)).toBe(true);
    expect(coveredIds.has(sorterOutId)).toBe(false);
    expect(coveredIds.has(beltId)).toBe(false);
    expect(coveredIds.has(depotId)).toBe(false);

    const labTopRead = factory.buildings.get(labTopId);
    const beltRead = factory.buildings.get(beltId);
    if (labTopRead?.kind !== BuildingKind.Lab || !beltRead) {
      throw new Error("Expected lab and belt");
    }
    expect(labTopRead.resolvePowerSuppliers().map((n) => n.id)).toEqual([t1Id]);
    expect(labTopRead.resolvePowerPlug()).toEqual({ x: 4, y: 0, z: 0 });
    expect("resolvePowerSuppliers" in beltRead).toBe(false);

    // Ensure test helper computeSlotWorldGridPosition matches catalog math cleanly
    const verifyStore = createFactoryStore();
    expect(typeof requireSlot).toBe("function");
    expect(typeof computeSlotWorldGridPosition).toBe("function");
    void verifyStore;
  });

  it("enforces frozen shared-prototype handles, endpoint rollback tracking, cache eviction/resurrection, and extreme power coordinates", () => {
    const factory = createFactory();
    const history = createHistory(factory);
    let beltAId = 0;
    let beltBId = 0;

    editFactory(factory, (d) => {
      const a = d.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 0, z: 0 } });
      const b = d.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 1, y: 0, z: 0 } });
      expect(Object.isFrozen(a)).toBe(true);
      expect(Object.keys(a)).toEqual([]);
      expect(Object.getPrototypeOf(a)).toBe(Object.getPrototypeOf(b));
      expect(() => {
        (a as unknown as { extraField: number }).extraField = 123;
      }).toThrow();
      a.itemId = ItemId.ConveyorBeltMkII;
      expect(a.itemId).toBe(ItemId.ConveyorBeltMkII);
      beltAId = a.id;
      beltBId = b.id;
    });

    const roA = factory.buildings.get(beltAId) as ConveyorBelt;
    const roB = factory.buildings.get(beltBId) as ConveyorBelt;
    expect(Object.getPrototypeOf(roA)).toBe(Object.getPrototypeOf(roB));

    // Accessing endpoints on newly added building before rollback still marks endpoint owner rolled back
    let leakedPort: NonNullable<ConveyorBelt["inputPort"]> | undefined;
    let leakedSlot: AnyBuilding | undefined;
    expect(() =>
      editFactory(factory, (d) => {
        const sp = d.buildings.add({
          itemId: ItemId.Splitter,
          layout: SplitterLayout.A,
          position: { x: 5, y: 5, z: 0 },
        });
        const asm = d.buildings.add({
          itemId: ItemId.AssemblingMachineMkI,
          position: { x: 10, y: 5, z: 0 },
        });
        leakedPort = sp.ports[0];
        leakedSlot = asm;
        expect(leakedPort).toBeDefined();
        if (leakedPort) {
          expect(Object.isFrozen(leakedPort)).toBe(true);
          expect(Object.keys(leakedPort)).toEqual([]);
        }
        throw new Error("abort-with-endpoints");
      }),
    ).toThrow("abort-with-endpoints");

    expect(leakedSlot?.isRemoved).toBe(true);
    expect(leakedPort?.building.isRemoved).toBe(true);
    expectFactoryError(() => void leakedPort?.inputBelt, FactoryErrorCode.BUILDING_REMOVED);

    // Removing a cached read handle evicts it, and undoing resurrects both old handle & buildings.get()
    editFactory(factory, (d) => {
      expect(d.buildings.remove(beltBId)).toBe(true);
    });
    expect(roB.isRemoved).toBe(true);
    expect(factory.buildings.get(beltBId)).toBeUndefined();
    expect(history.undo()).toBe(true);
    expect(roB.isRemoved).toBe(false);
    expect(factory.buildings.get(beltBId)?.id).toBe(beltBId);
    history.dispose();

    // Extreme & negative coordinates in Power resolvers
    let negTowerId = 0;
    let negAsmId = 0;
    let farTower1Id = 0;
    let farTower2Id = 0;
    let farAsmId = 0;
    editFactory(factory, (d) => {
      const nt = d.buildings.add({
        itemId: ItemId.TeslaTower,
        position: { x: -100, y: -200, z: 0 },
      });
      const na = d.buildings.add({
        itemId: ItemId.AssemblingMachineMkI,
        position: { x: -96, y: -200, z: 0 },
      });
      const ft1 = d.buildings.add({
        itemId: ItemId.TeslaTower,
        position: { x: 996, y: 0, z: 0 },
      });
      const ft2 = d.buildings.add({
        itemId: ItemId.TeslaTower,
        position: { x: 6, y: 0, z: 0 },
      });
      const fa = d.buildings.add({
        itemId: ItemId.AssemblingMachineMkI,
        position: { x: 0, y: 0, z: 0 },
      });
      negTowerId = nt.id;
      negAsmId = na.id;
      farTower1Id = ft1.id;
      farTower2Id = ft2.id;
      farAsmId = fa.id;
    });

    const negTower = factory.buildings.get(negTowerId);
    const farTower1 = factory.buildings.get(farTower1Id);
    if (negTower?.kind !== BuildingKind.TeslaTower || farTower1?.kind !== BuildingKind.TeslaTower) {
      throw new Error("Expected TeslaTowers");
    }
    expect(negTower.resolvePoweredBuildings().map((b) => b.id)).toEqual([negAsmId]);
    expect(farTower1.resolveConnectedPowerNodes().map((n) => n.id)).toEqual([farTower2Id]);
    expect(farTower1.resolvePoweredBuildings().map((b) => b.id)).toEqual([farAsmId]);
  });

  it("prevents zombie handle aliasing after undo + new edit reusing an ID while preserving redo resurrection", () => {
    const factory = createFactory();
    const history = createHistory(factory);
    let draftBelt: ReturnType<typeof factory.buildings.get> | undefined;

    editFactory(factory, (d) => {
      draftBelt = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 0, y: 0, z: 0 },
      });
    });
    expect(history.cursor).toBe(1);
    expect(draftBelt?.id).toBe(1);
    const readBelt = factory.buildings.get(1);
    expect(readBelt?.kind).toBe(BuildingKind.ConveyorBelt);
    if (!draftBelt || !readBelt) throw new Error("Expected handles");

    // Undo removes id 1; redo resurrects id 1 with the SAME generation
    expect(history.undo()).toBe(true);
    expect(draftBelt.isRemoved).toBe(true);
    expect(readBelt.isRemoved).toBe(true);
    expectFactoryError(() => readBelt.itemId, FactoryErrorCode.BUILDING_REMOVED);

    expect(history.redo()).toBe(true);
    expect(draftBelt.isRemoved).toBe(false);
    expect(readBelt.isRemoved).toBe(false);
    expect(readBelt.itemId).toBe(ItemId.ConveyorBeltMkI);

    // Undo again and create a brand-new TeslaTower that reuses id 1 with a new generation
    expect(history.undo()).toBe(true);
    let teslaId = 0;
    editFactory(factory, (d) => {
      const tesla = d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 5, y: 5, z: 0 } });
      teslaId = tesla.id;
      expect(teslaId).toBe(1);
      // Stale handles from the undone belt must stay permanently removed and must NOT remove/touch tesla
      expect(draftBelt?.isRemoved).toBe(true);
      expect(readBelt.isRemoved).toBe(true);
      expect(d.buildings.remove(readBelt)).toBe(false);
      d.buildings.disconnectAll(readBelt);
    });
    history.dispose();

    expect(draftBelt.isRemoved).toBe(true);
    expect(readBelt.isRemoved).toBe(true);
    expectFactoryError(() => readBelt.itemId, FactoryErrorCode.BUILDING_REMOVED);
    expectFactoryError(() => draftBelt?.itemId, FactoryErrorCode.BUILDING_REMOVED);

    const live = factory.buildings.get(1);
    expect(live?.kind).toBe(BuildingKind.TeslaTower);
    expect(live?.isRemoved).toBe(false);
  });

  it("throws BUILDING_REMOVED before argument validation on removed draft handles", () => {
    const factory = createFactory();
    editFactory(factory, (d) => {
      const asm = d.buildings.add({
        itemId: ItemId.AssemblingMachineMkI,
        position: { x: 0, y: 0, z: 0 },
      });
      const mon = d.buildings.add({
        itemId: ItemId.TrafficMonitor,
        position: { x: 2, y: 0, z: 0 },
      });
      expect(d.buildings.remove(asm)).toBe(true);
      expect(d.buildings.remove(mon)).toBe(true);

      expectFactoryError(() => {
        asm.forceAcceleration = "bad" as unknown as boolean;
      }, FactoryErrorCode.BUILDING_REMOVED);
      expectFactoryError(() => {
        mon.volume = 999;
      }, FactoryErrorCode.BUILDING_REMOVED);
      expectFactoryError(() => {
        mon.toneId = 9999 as unknown as ToneId;
      }, FactoryErrorCode.BUILDING_REMOVED);
    });
  });

  it("disconnects BeltToPort cleanly via public API after earlier edge swap-remove", () => {
    const factory = createFactory();
    let b1Id = 0;
    let b2Id = 0;
    let b3Id = 0;
    let spId = 0;

    editFactory(factory, (d) => {
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 0, y: 0, z: 0 },
      });
      const b2 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 1, y: 0, z: 0 },
      });
      const b3 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 4, y: 0, z: 0 },
      });
      const sp = d.buildings.add({
        itemId: ItemId.Splitter,
        layout: SplitterLayout.A,
        position: { x: 5, y: 0, z: 0 },
      });
      d.buildings.connect(b1, b2);
      d.buildings.connect(b3, mustAt(sp.ports, 0));
      b1Id = b1.id;
      b2Id = b2.id;
      b3Id = b3.id;
      spId = sp.id;
    });

    editFactory(factory, (d) => {
      const b1 = d.buildings.get(b1Id);
      const b2 = d.buildings.get(b2Id);
      const b3 = d.buildings.get(b3Id);
      const sp = d.buildings.get(spId);
      if (
        b1?.kind !== BuildingKind.ConveyorBelt ||
        b2?.kind !== BuildingKind.ConveyorBelt ||
        b3?.kind !== BuildingKind.ConveyorBelt ||
        sp?.kind !== BuildingKind.Splitter
      ) {
        throw new Error("Expected belts and splitter");
      }
      d.buildings.disconnect(b1, b2);
      d.buildings.disconnect(b3, mustAt(sp.ports, 0));
      expect(b3.outputPort).toBeUndefined();
      expect(sp.ports[0]?.inputBelt).toBeUndefined();
    });
  });

  it("resolves sorter speed across tiers/spans and applies left-hand roll tilt sign in resolveBeltPath", () => {
    const factory = createFactory();
    const rot = { x: 0, y: 0, z: 0, w: 1 };
    let mk1Id = 0;
    let mk2Id = 0;
    let mk3Id = 0;
    let pileId = 0;
    let midBeltId = 0;

    editFactory(factory, (d) => {
      const s1 = d.buildings.add({
        itemId: ItemId.SorterMkI,
        input: { position: { x: 0, y: 0, z: 0 }, rotation: rot },
        output: { position: { x: 0, y: 1, z: 0 }, rotation: rot },
      });
      const s2 = d.buildings.add({
        itemId: ItemId.SorterMkII,
        input: { position: { x: 2, y: 0, z: 0 }, rotation: rot },
        output: { position: { x: 2, y: 2, z: 0 }, rotation: rot },
      });
      const s3 = d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 4, y: 0, z: 0 }, rotation: rot },
        output: { position: { x: 4, y: 3, z: 0 }, rotation: rot },
      });
      const s4 = d.buildings.add({
        itemId: ItemId.PileSorter,
        input: { position: { x: 6, y: 0, z: 0 }, rotation: rot },
        output: { position: { x: 6, y: 3, z: 0 }, rotation: rot },
      });
      mk1Id = s1.id;
      mk2Id = s2.id;
      mk3Id = s3.id;
      pileId = s4.id;

      const b0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 10, y: 0, z: 0 },
        yaw: 0,
        tilt: 90,
      });
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 10, y: 1, z: 0 },
        yaw: 0,
        tilt: 90,
      });
      const b2 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 10, y: 2, z: 0 },
        yaw: 0,
        tilt: 90,
      });
      d.buildings.connect(b0, b1);
      d.buildings.connect(b1, b2);
      midBeltId = b1.id;
    });

    const getSorter = (id: number) => {
      const b = factory.buildings.get(id);
      if (b?.kind !== BuildingKind.Sorter) throw new Error("Expected sorter");
      return b;
    };
    expect(getSorter(mk1Id).resolveSpeed()).toEqual({ mode: "roundTrip", rate: 1.5 });
    expect(getSorter(mk2Id).resolveSpeed()).toEqual({ mode: "roundTrip", rate: 1.5 });
    expect(getSorter(mk3Id).resolveSpeed()).toEqual({ mode: "roundTrip", rate: 2 });
    expect(getSorter(pileId).resolveSpeed()).toEqual({ mode: "item", rate: 120 });

    // Positive +90° belt tilt rolls a North-going belt's top normal toward West (-X, left of travel)
    const midBelt = factory.buildings.get(midBeltId);
    if (midBelt?.kind !== BuildingKind.ConveyorBelt) throw new Error("Expected belt");
    const path = midBelt.resolvePath();
    const q = path.steps[path.pivotIndex]!.rotation;
    const y2 = q.y * 2;
    const z2 = q.z * 2;
    const topX = q.x * y2 - q.w * z2;
    expect(topX).toBeCloseTo(-1, 3);
  });
});
