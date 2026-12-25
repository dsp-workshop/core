import { describe, expect, it } from "vitest";
import { ItemId, RecipeId, SignalIconId, ToneId } from "../../src/catalog.js";
import { createBuildingColumns } from "../../src/engine/columns-view.js";
import { runEdit } from "../../src/engine/edit-patch.js";
import { FactoryError, FactoryErrorCode } from "../../src/engine/error.js";
import {
  BUILDING_FLAGS,
  createFactoryStore,
  EDGE_KIND,
  slotOf,
} from "../../src/engine/factory-store.js";
import { crc32 } from "../../src/math/crc32.js";
import { eulerYawPitchTiltToQuat } from "../../src/math/vec3.js";
import { decodeFactoryStoreV1, encodeFactoryStoreV1 } from "../../src/snapshot/codec-v1.js";

function withRecomputedCrc(buf: Uint8Array): Uint8Array {
  const copy = buf.slice();
  const view = new DataView(copy.buffer, copy.byteOffset, copy.byteLength);
  const checksum = crc32(copy, 0, copy.byteLength - 4);
  view.setUint32(copy.byteLength - 4, checksum, true);
  return copy;
}

describe("DSPW v1 binary codec", () => {
  it("round-trips an empty factory cleanly", () => {
    const empty = createFactoryStore();
    const bytes = encodeFactoryStoreV1(empty);
    expect(String.fromCharCode(bytes[0] ?? 0, bytes[1] ?? 0, bytes[2] ?? 0, bytes[3] ?? 0)).toBe(
      "DSPW",
    );

    const decoded = decodeFactoryStoreV1(bytes);
    expect(decoded.count).toBe(0);
    expect(decoded.nextId).toBe(1);
    expect(decoded.edgeCount).toBe(0);
  });

  it("losslessly round-trips all 18 building kinds, connections, stacks, presets, and non-zero byteOffset subarrays", () => {
    const store = createFactoryStore();

    runEdit(store, (d) => {
      const b1 = d.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 0, y: 0, z: 0 },
        tilt: 5.5,
      }).id;
      const b2 = d.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 1, y: 0, z: 0 },
        yaw: 90,
      }).id;
      const b3 = d.add({
        itemId: ItemId.ConveyorBeltMkII,
        position: { x: 2, y: 0, z: 0 },
      }).id;
      d.setBeltSignal(b1, SignalIconId.Signal501, 123.5);
      d.connect(EDGE_KIND.BeltToBelt, b1, 0, b2, 1);

      const splitter = d.add({
        itemId: ItemId.Splitter,
        layout: 2,
        position: { x: 3, y: 0, z: 0 },
        yaw: 180,
      }).id;
      d.connect(EDGE_KIND.BeltToPort, b2, 0, splitter, 0);
      d.connect(EDGE_KIND.PortToBelt, splitter, 2, b3, 1);
      d.setSplitterPriority(splitter, {
        priorityInputPort: 0,
        priorityOutputPort: 2,
        priorityFilterId: ItemId.QuantumChip,
        priorityPresets: 1 << 3,
        priorityFilterPresetId: ItemId.Processor,
      });

      const depot1 = d.add({
        itemId: ItemId.DepotMkI,
        position: { x: 3, y: 0, z: 2 },
        yaw: 180,
      }).id;
      d.stack(depot1, splitter); // DepotMkI stacked on Splitter!
      d.setDepotBannedCount(depot1, 10);
      d.setDepotCellFilter(depot1, 0, ItemId.IronIngot);
      d.setDepotCellFilter(depot1, 29, ItemId.CopperIngot);

      const depot2 = d.add({
        itemId: ItemId.DepotMkII,
        position: { x: 8, y: 0, z: 0 },
      }).id;
      d.setDepotBannedCount(depot2, 25);
      d.setDepotCellFilter(depot2, 59, ItemId.TitaniumAlloy);

      const tank1 = d.add({ itemId: ItemId.StorageTank, position: { x: 14, y: 0, z: 0 } }).id;
      const tank2 = d.add({ itemId: ItemId.StorageTank, position: { x: 14, y: 0, z: 3 } }).id;
      d.stack(tank2, tank1);
      d.setDenseField(tank2, "flags", BUILDING_FLAGS.TANK_OUTPUT_ENABLED);

      const asm = d.add({
        itemId: ItemId.ReComposingAssembler,
        position: { x: 20, y: 0, z: 0 },
      }).id;
      d.setDenseField(asm, "recipeId", RecipeId.DarkFogLens);
      d.setDenseField(asm, "flags", BUILDING_FLAGS.FORCE_ACCELERATION);

      d.add({ itemId: ItemId.PlaneSmelter, position: { x: 25, y: 0, z: 0 } });
      d.add({ itemId: ItemId.QuantumChemicalPlant, position: { x: 30, y: 0, z: 0 } });
      d.add({ itemId: ItemId.OilRefinery, position: { x: 35, y: 0, z: 0 } });
      d.add({ itemId: ItemId.MiniatureParticleCollider, position: { x: 45, y: 0, z: 0 } });
      d.add({ itemId: ItemId.Fractionator, position: { x: 55, y: 0, z: 0 } });

      const lab1 = d.add({ itemId: ItemId.MatrixLab, position: { x: 60, y: 0, z: 0 } }).id;
      const lab2 = d.add({ itemId: ItemId.SelfEvolutionLab, position: { x: 60, y: 0, z: 3 } }).id;
      d.setDenseField(lab1, "flags", BUILDING_FLAGS.RESEARCH_MODE);
      d.stack(lab2, lab1);

      const sorter = d.add({
        itemId: ItemId.PileSorter,
        input: {
          position: { x: 2, y: 0, z: 0 },
          rotation: eulerYawPitchTiltToQuat(90, 0, 0),
        },
        output: {
          position: { x: 19, y: 0, z: 0 },
          rotation: eulerYawPitchTiltToQuat(-90, 0, 0),
        },
      }).id;
      d.setDenseField(sorter, "filterId", ItemId.CircuitBoard);
      d.connect(EDGE_KIND.BeltToSorter, b3, 0, sorter, 1, -12);
      d.connect(EDGE_KIND.SorterToSlot, sorter, 0, asm, 3);

      const mon = d.add({ itemId: ItemId.TrafficMonitor, position: { x: 0, y: 0, z: 0 } }).id;
      d.setDenseField(mon, "filterId", ItemId.IronOre);
      d.setMonitorField(mon, "offset", -3);
      d.setMonitorField(mon, "toneId", ToneId.Piano2);
      d.setMonitorField(mon, "volume", 55);

      d.add({ itemId: ItemId.SprayCoater, position: { x: 1, y: 0, z: 0 } });

      d.add({ itemId: ItemId.TeslaTower, position: { x: 70, y: 0, z: 0 } });
      d.add({ itemId: ItemId.WirelessPowerTower, position: { x: 75, y: 0, z: 0 } });
      d.add({ itemId: ItemId.SatelliteSubstation, position: { x: 80, y: 0, z: 0 } });
    });

    const encoded = encodeFactoryStoreV1(store);
    const padded = new Uint8Array(encoded.length + 11);
    padded.set(encoded, 3);
    const sliced = padded.subarray(3, 3 + encoded.length);

    const decoded = decodeFactoryStoreV1(sliced);
    const srcCols = createBuildingColumns(store);
    const dstCols = createBuildingColumns(decoded);

    expect(dstCols.count).toBe(srcCols.count);
    expect(decoded.nextId).toBe(store.nextId);
    expect(decoded.edgeCount).toBe(store.edgeCount);
    expect(Array.from(dstCols.buildingId)).toEqual(Array.from(srcCols.buildingId));
    expect(Array.from(dstCols.itemId)).toEqual(Array.from(srcCols.itemId));
    expect(Array.from(dstCols.variant)).toEqual(Array.from(srcCols.variant));
    expect(Array.from(dstCols.recipeId)).toEqual(Array.from(srcCols.recipeId));
    expect(Array.from(dstCols.filterId)).toEqual(Array.from(srcCols.filterId));
    expect(Array.from(dstCols.stackBottomSlot)).toEqual(Array.from(srcCols.stackBottomSlot));
    expect(Array.from(dstCols.stackTopSlot)).toEqual(Array.from(srcCols.stackTopSlot));
    expect(Array.from(dstCols.beltOutSlot)).toEqual(Array.from(srcCols.beltOutSlot));

    // Re-encoding produces byte-identical buffer
    const reEncoded = encodeFactoryStoreV1(decoded);
    expect(reEncoded).toEqual(encoded);

    // Check sparse values survived
    const monIdx = decoded.sparseIndex[slotOf(decoded, 18)] ?? -1;
    expect(decoded.monitorPool.offset[monIdx]).toBe(-3);
    expect(decoded.monitorPool.toneId[monIdx]).toBe(ToneId.Piano2);
    expect(decoded.monitorPool.volume[monIdx]).toBe(55);
  });

  it("strictly rejects corrupted, truncated, trailing, and invalidly structured snapshots with INVALID_BYTES", () => {
    const store = createFactoryStore();
    runEdit(store, (d) => {
      const b1 = d.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 0, z: 0 } }).id;
      const b2 = d.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 1, y: 0, z: 0 } }).id;
      d.connect(EDGE_KIND.BeltToBelt, b1, 0, b2, 1);
    });
    const valid = encodeFactoryStoreV1(store);

    const expectInvalidBytes = (fn: () => void) => {
      try {
        fn();
        expect.unreachable("Expected FactoryError(INVALID_BYTES)");
      } catch (err) {
        expect(err).toBeInstanceOf(FactoryError);
        expect((err as FactoryError).code).toBe(FactoryErrorCode.INVALID_BYTES);
      }
    };

    // 1. Non-Uint8Array
    expectInvalidBytes(() => decodeFactoryStoreV1(null as unknown as Uint8Array));

    // 2. Too short
    expectInvalidBytes(() => decodeFactoryStoreV1(valid.subarray(0, 12)));

    // 3. Bad magic
    const badMagic = valid.slice();
    badMagic[0] = 0x58;
    expectInvalidBytes(() => decodeFactoryStoreV1(withRecomputedCrc(badMagic)));

    // 4. Unsupported version
    const badVer = valid.slice();
    new DataView(badVer.buffer).setUint32(4, 2, true);
    expectInvalidBytes(() => decodeFactoryStoreV1(withRecomputedCrc(badVer)));

    // 5. Non-zero header flags
    const badFlags = valid.slice();
    new DataView(badFlags.buffer).setUint32(8, 1, true);
    expectInvalidBytes(() => decodeFactoryStoreV1(withRecomputedCrc(badFlags)));

    // 6. Bit flip in payload without updating CRC32
    const bitFlip = valid.slice();
    bitFlip[60] = (bitFlip[60] ?? 0) ^ 0x01;
    expectInvalidBytes(() => decodeFactoryStoreV1(bitFlip));

    // 7. Truncated payload with valid CRC32 over truncated slice
    expectInvalidBytes(() =>
      decodeFactoryStoreV1(withRecomputedCrc(valid.subarray(0, valid.length - 8))),
    );

    // 8. Trailing extra bytes with valid CRC32
    const withTrailing = new Uint8Array(valid.length + 4);
    withTrailing.set(valid.subarray(0, valid.length - 4), 0);
    expectInvalidBytes(() => decodeFactoryStoreV1(withRecomputedCrc(withTrailing)));

    // 9. Duplicate buildingId in dense block (first buildingId overwritten to 2)
    const dupId = valid.slice();
    new DataView(dupId.buffer).setInt32(60, 2, true);
    expectInvalidBytes(() => decodeFactoryStoreV1(withRecomputedCrc(dupId)));

    // 10. Out-of-range stackBottomSlot
    const badStack = valid.slice();
    const stackBottomOffset = 60 + 2 * 51; // buildingId(4)+itemId(2)+variant(1)+9*f32(36)+flags(4)+recipe(2)+filter(2)=51
    new DataView(badStack.buffer).setInt32(stackBottomOffset, 99, true);
    expectInvalidBytes(() => decodeFactoryStoreV1(withRecomputedCrc(badStack)));

    // 11. Unsupported itemId injected into snapshot (e.g. 2105 OrbitalCollector)
    const badItem = valid.slice();
    new DataView(badItem.buffer).setUint16(60 + 2 * 4, ItemId.OrbitalCollector, true);
    expectInvalidBytes(() => decodeFactoryStoreV1(withRecomputedCrc(badItem)));

    // 12. nextId = 0x80000000 (exceeds INT32_MAX)
    const badNextId = valid.slice();
    new DataView(badNextId.buffer).setUint32(16, 0x80000000, true);
    expectInvalidBytes(() => decodeFactoryStoreV1(withRecomputedCrc(badNextId)));

    // 13. Corrupt edge offset on BeltToBelt (must be 0)
    const edgeStart = 60 + 2 * 59;
    const badEdgeOffset = valid.slice();
    new DataView(badEdgeOffset.buffer).setInt8(edgeStart + 3, 5);
    expectInvalidBytes(() => decodeFactoryStoreV1(withRecomputedCrc(badEdgeOffset)));

    // 14. Corrupt edge fromIndex on BeltToBelt (must be 0)
    const badEdgeFromIndex = valid.slice();
    badEdgeFromIndex[edgeStart + 1] = 2;
    expectInvalidBytes(() => decodeFactoryStoreV1(withRecomputedCrc(badEdgeFromIndex)));
  });

  it("rejects corrupted sparse-pool records (monitor, splitter, sorter, depot) with INVALID_BYTES", () => {
    const expectInvalidBytes = (fn: () => void) => {
      try {
        fn();
        expect.unreachable("Expected FactoryError(INVALID_BYTES)");
      } catch (err) {
        expect(err).toBeInstanceOf(FactoryError);
        expect((err as FactoryError).code).toBe(FactoryErrorCode.INVALID_BYTES);
      }
    };

    // TrafficMonitor sparse corruption (targetCargoBytes > 72000, volume > 100)
    const monStore = createFactoryStore();
    runEdit(monStore, (d) => {
      d.add({ itemId: ItemId.TrafficMonitor, position: { x: 0, y: 0, z: 0 } });
    });
    const monBytes = encodeFactoryStoreV1(monStore);
    const monStart = 60 + 59;

    const badCargo = monBytes.slice();
    new DataView(badCargo.buffer).setInt32(monStart + 30, 72001, true);
    expectInvalidBytes(() => decodeFactoryStoreV1(withRecomputedCrc(badCargo)));

    const badVol = monBytes.slice();
    badVol[monStart + 15] = 101;
    expectInvalidBytes(() => decodeFactoryStoreV1(withRecomputedCrc(badVol)));

    // Splitter sparse corruption (presets = 16, invalid presetFilter = 9999)
    const spStore = createFactoryStore();
    runEdit(spStore, (d) => {
      d.add({ itemId: ItemId.Splitter, layout: 0, position: { x: 0, y: 0, z: 0 } });
    });
    const spBytes = encodeFactoryStoreV1(spStore);
    const spStart = 60 + 59;

    const badPresets = spBytes.slice();
    badPresets[spStart + 6] = 16;
    expectInvalidBytes(() => decodeFactoryStoreV1(withRecomputedCrc(badPresets)));

    const badPresetFilter = spBytes.slice();
    new DataView(badPresetFilter.buffer).setUint16(spStart + 8, 9999, true);
    expectInvalidBytes(() => decodeFactoryStoreV1(withRecomputedCrc(badPresetFilter)));

    // Sorter sparse corruption (zero-norm quaternion and non-zero yaw)
    const sStore = createFactoryStore();
    runEdit(sStore, (d) => {
      d.add({
        itemId: ItemId.SorterMkI,
        input: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        output: { position: { x: 1, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      });
    });
    const sBytes = encodeFactoryStoreV1(sStore);
    const sStart = 60 + 59;

    const badQuat = sBytes.slice();
    new DataView(badQuat.buffer).setFloat32(sStart + 16, 0, true); // inRotW = 0 -> zero norm
    expectInvalidBytes(() => decodeFactoryStoreV1(withRecomputedCrc(badQuat)));

    const badSorterYaw = sBytes.slice();
    // dense yaw offset for count=1: 60 + buildingId(4)+itemId(2)+variant(1)+pos(12)+endPos(12) = 91
    new DataView(badSorterYaw.buffer).setFloat32(60 + 31, 90, true);
    expectInvalidBytes(() => decodeFactoryStoreV1(withRecomputedCrc(badSorterYaw)));

    // Depot sparse corruption (invalid cell filter itemId = 9999)
    const depStore = createFactoryStore();
    runEdit(depStore, (d) => {
      const dep = d.add({ itemId: ItemId.DepotMkI, position: { x: 0, y: 0, z: 0 } }).id;
      d.setDepotCellFilter(dep, 0, ItemId.IronIngot);
    });
    const depBytes = encodeFactoryStoreV1(depStore);
    const depStart = 60 + 59;

    const badCellFilter = depBytes.slice();
    new DataView(badCellFilter.buffer).setUint16(depStart + 6, 9999, true);
    expectInvalidBytes(() => decodeFactoryStoreV1(withRecomputedCrc(badCellFilter)));

    // Position overflow after scaling by GRID_METRES / LAYER_METRES
    const bStore = createFactoryStore();
    runEdit(bStore, (d) => {
      d.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 0, z: 0 } });
    });
    const bBytes = encodeFactoryStoreV1(bStore);
    const overflowX = bBytes.slice();
    new DataView(overflowX.buffer).setFloat32(60 + 7, 2.8e38, true);
    new DataView(overflowX.buffer).setFloat32(60 + 19, 2.8e38, true);
    expectInvalidBytes(() => decodeFactoryStoreV1(withRecomputedCrc(overflowX)));

    const overflowZ = bBytes.slice();
    new DataView(overflowZ.buffer).setFloat32(60 + 15, 2.6e38, true);
    new DataView(overflowZ.buffer).setFloat32(60 + 27, 2.6e38, true);
    expectInvalidBytes(() => decodeFactoryStoreV1(withRecomputedCrc(overflowZ)));

    // Extreme finite quaternion (lenSq ≈ 2.25e38) stays accepted & normalized for v1 compatibility
    const extremeQuat = sBytes.slice();
    new DataView(extremeQuat.buffer).setFloat32(sStart + 4, 1.5e19, true);
    new DataView(extremeQuat.buffer).setFloat32(sStart + 8, 0, true);
    new DataView(extremeQuat.buffer).setFloat32(sStart + 12, 0, true);
    new DataView(extremeQuat.buffer).setFloat32(sStart + 16, 0, true);
    const decodedExtreme = decodeFactoryStoreV1(withRecomputedCrc(extremeQuat));
    expect(decodedExtreme.sorterPool.inRotX[0]).toBeCloseTo(1, 5);
    expect(decodedExtreme.sorterPool.inRotW[0]).toBeCloseTo(0, 5);
  });
});
