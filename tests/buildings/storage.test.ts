import {
  BuildingKind,
  createFactory,
  decodeFactory,
  editFactory,
  encodeFactory,
  FactoryError,
  FactoryErrorCode,
  ItemId,
  SplitterLayout,
} from "@dspws/core";
import { describe, expect, it } from "vitest";
import { BUILDING_SPECS } from "../../src/catalog.js";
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

describe("Storage buildings: DepotMkI, DepotMkII, StorageTank", () => {
  it("supports DepotMkI cell filters, bannedCount, 12 slots per stacked layer, and DepotMkI-on-Splitter up to 8 layers", () => {
    const factory = createFactory();
    const stackIds: number[] = [];
    let upperDepotSlotPos = { x: 0, y: 0, z: 0 };

    editFactory(factory, (d) => {
      const splitter = d.buildings.add({
        itemId: ItemId.Splitter,
        layout: SplitterLayout.A,
        position: { x: 0, y: 0, z: 0 },
        yaw: 90,
      });
      stackIds.push(splitter.id);

      // 7 DepotMkI stacked on Splitter -> combined height = 8 layers
      for (let i = 1; i <= 7; i += 1) {
        const depot = d.buildings.add({
          itemId: ItemId.DepotMkI,
          position: { x: 0, y: 0, z: i * 2 },
          yaw: 90,
        });
        stackIds.push(depot.id);
        const lower = d.buildings.get(stackIds[i - 1] ?? 0);
        if (lower?.kind === BuildingKind.Splitter || lower?.kind === BuildingKind.DepotMkI) {
          d.buildings.stack(depot, lower);
        }
        depot.bannedCount = i * 3;
        depot.filterIds[0] = ItemId.IronIngot;
        depot.filterIds[29] = ItemId.CopperIngot;
      }

      // 9th combined layer exceeds limit 8
      const overflowDepot = d.buildings.add({
        itemId: ItemId.DepotMkI,
        position: { x: 0, y: 0, z: 16 },
        yaw: 90,
      });
      const layer8 = d.buildings.get(stackIds[7] ?? 0);
      if (layer8?.kind === BuildingKind.DepotMkI) {
        expectFactoryError(
          () => d.buildings.stack(overflowDepot, layer8),
          FactoryErrorCode.OUT_OF_RANGE,
        );
      }
      d.buildings.remove(overflowDepot);

      // Arbitrary upper-layer yaw is accepted on stacked pairs; wrong stacking kind is still rejected
      const rotatedDepot = d.buildings.add({
        itemId: ItemId.DepotMkI,
        position: { x: 0, y: 0, z: 2 },
        yaw: 180,
      });
      const standaloneSplitter = d.buildings.add({
        itemId: ItemId.Splitter,
        layout: SplitterLayout.A,
        position: { x: 0, y: 0, z: 0 },
        yaw: 90,
      });
      d.buildings.stack(rotatedDepot, standaloneSplitter);
      expect(rotatedDepot.stackBottom?.id).toBe(standaloneSplitter.id);
      d.buildings.unstack(rotatedDepot);
      expectFactoryError(
        () => d.buildings.stack(standaloneSplitter as never, rotatedDepot as never),
        FactoryErrorCode.INVALID_ARGUMENT,
      );
      d.buildings.remove(rotatedDepot);
      d.buildings.remove(standaloneSplitter);

      // Every DepotMkI layer has 12 active slots: connect a sorter to upper layer index 2
      const upperDepot = d.buildings.get(stackIds[2] ?? 0);
      if (upperDepot?.kind !== BuildingKind.DepotMkI) throw new Error("Expected depot");
      expect(upperDepot.slots.length).toBe(12);
      expectFactoryError(() => {
        upperDepot.bannedCount = 31;
      }, FactoryErrorCode.OUT_OF_RANGE);
      expectFactoryError(() => {
        upperDepot.filterIds[30] = ItemId.Coal;
      }, FactoryErrorCode.OUT_OF_RANGE);

      upperDepotSlotPos = slotWorldPos(ItemId.DepotMkI, upperDepot.position, upperDepot.yaw, 2);
      const belt = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 2, y: 0, z: 4 },
      });
      const sorter = d.buildings.add({
        itemId: ItemId.SorterMkI,
        input: { position: { x: 2, y: 0, z: 4 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        output: { position: upperDepotSlotPos, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      });
      d.buildings.connect(belt, sorter);
      d.buildings.connect(sorter, mustAt(upperDepot.slots, 2));
    });

    const layer2 = factory.buildings.get(stackIds[2] ?? 0);
    if (layer2?.kind !== BuildingKind.DepotMkI) throw new Error("Expected depot");
    expect(layer2.filterIds.length).toBe(30);
    expect(layer2.filterIds[0]).toBe(ItemId.IronIngot);
    expect(layer2.filterIds[29]).toBe(ItemId.CopperIngot);
    expect(layer2.filterIds[1]).toBeUndefined();
    expect(layer2.bannedCount).toBe(6);
    expect(layer2.slots[2]?.inputSorter).toBeDefined();

    const roundTripped = decodeFactory(encodeFactory(factory));
    const rtLayer2 = roundTripped.buildings.get(stackIds[2] ?? 0);
    if (rtLayer2?.kind !== BuildingKind.DepotMkI) throw new Error("Expected depot");
    expect(rtLayer2.filterIds[29]).toBe(ItemId.CopperIngot);
    expect(rtLayer2.slots[2]?.inputSorter).toBeDefined();
  });

  it("supports DepotMkII 60-cell storage and stacking up to 8 layers with 12 slots per layer", () => {
    const factory = createFactory();
    const ids: number[] = [];

    editFactory(factory, (d) => {
      for (let i = 0; i < 8; i += 1) {
        const depot = d.buildings.add({
          itemId: ItemId.DepotMkII,
          position: { x: 10, y: 0, z: i * 3 },
        });
        ids.push(depot.id);
        if (i > 0) {
          const prev = d.buildings.get(ids[i - 1] ?? 0);
          if (prev?.kind === BuildingKind.DepotMkII) {
            d.buildings.stack(depot, prev);
          }
        }
      }
      const dTop = d.buildings.get(ids[7] ?? 0);
      if (dTop?.kind !== BuildingKind.DepotMkII) throw new Error("Expected DepotMkII");
      dTop.bannedCount = 60;
      dTop.filterIds[59] = ItemId.TitaniumAlloy;
      expect(dTop.slots.length).toBe(12);

      const d9 = d.buildings.add({ itemId: ItemId.DepotMkII, position: { x: 10, y: 0, z: 24 } });
      expectFactoryError(() => d.buildings.stack(d9, dTop), FactoryErrorCode.OUT_OF_RANGE);
      d.buildings.remove(d9);
    });

    const top = factory.buildings.get(ids[7] ?? 0);
    if (top?.kind !== BuildingKind.DepotMkII) throw new Error("Expected DepotMkII");
    expect(top.filterIds.length).toBe(60);
    expect(top.filterIds[59]).toBe(ItemId.TitaniumAlloy);
    expect(top.bannedCount).toBe(60);
  });

  it("supports StorageTank stacking up to 8 layers, 4 independent ports per layer, and input/output switches", () => {
    const factory = createFactory();
    const tankIds: number[] = [];
    let upperBeltInId = 0;
    let upperBeltOutId = 0;

    editFactory(factory, (d) => {
      for (let i = 0; i < 8; i += 1) {
        const tank = d.buildings.add({
          itemId: ItemId.StorageTank,
          position: { x: 30, y: 0, z: i * 3 },
        });
        tankIds.push(tank.id);
        if (i > 0) {
          const prev = d.buildings.get(tankIds[i - 1] ?? 0);
          if (prev?.kind === BuildingKind.StorageTank) {
            d.buildings.stack(tank, prev);
          }
        }
      }

      const topTank = d.buildings.get(tankIds[7] ?? 0);
      if (topTank?.kind !== BuildingKind.StorageTank) throw new Error("Expected StorageTank");
      expect(topTank.inputEnabled).toBe(true);
      expect(topTank.outputEnabled).toBe(true);
      topTank.inputEnabled = false;
      topTank.outputEnabled = false;

      // Upper layer exposes 4 independent belt ports
      expect(topTank.ports.length).toBe(4);
      const bIn = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 30, y: 1, z: 21 },
      });
      const bOut = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 31, y: 0, z: 21 },
      });
      d.buildings.connect(bIn, mustAt(topTank.ports, 0));
      d.buildings.connect(mustAt(topTank.ports, 1), bOut);
      upperBeltInId = bIn.id;
      upperBeltOutId = bOut.id;

      // 9th tank rejected
      const overflowTank = d.buildings.add({
        itemId: ItemId.StorageTank,
        position: { x: 30, y: 0, z: 24 },
      });
      expectFactoryError(
        () => d.buildings.stack(overflowTank, topTank),
        FactoryErrorCode.OUT_OF_RANGE,
      );
      d.buildings.remove(overflowTank);
    });

    const encoded = encodeFactory(factory);
    const decoded = decodeFactory(encoded);
    const rtTop = decoded.buildings.get(tankIds[7] ?? 0);
    if (rtTop?.kind !== BuildingKind.StorageTank) throw new Error("Expected StorageTank");
    expect(rtTop.inputEnabled).toBe(false);
    expect(rtTop.outputEnabled).toBe(false);
    expect(rtTop.ports[0]?.inputBelt?.id).toBe(upperBeltInId);
    expect(rtTop.ports[1]?.outputBelt?.id).toBe(upperBeltOutId);
  });
});
