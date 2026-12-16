import {
  BuildingKind,
  blueprintToFactory,
  cloneFactory,
  createFactory,
  createHistory,
  decodeFactory,
  diagnoseFactory,
  diagnoseMerge,
  editFactory,
  encodeFactory,
  type Factory,
  factoryToBlueprint,
  filterFactory,
  ItemId,
  RecipeId,
  SignalIconId,
  SplitterLayout,
} from "@dspws/core";
import { describe, expect, it } from "vitest";
import { BUILDING_SPECS, type BuildingItemId } from "../../src/catalog.js";

interface BenchmarkRow {
  readonly scale: number;
  readonly soaBytes: number;
  readonly bytesPerBuilding: number;
  readonly scanMs: number;
  readonly encodeMs: number;
  readonly decodeMs: number;
  readonly snapshotBytes: number;
  readonly editMs: number;
  readonly patchBytes: number;
  readonly undoMs: number;
  readonly redoMs: number;
  readonly fullCloneMs: number;
  readonly subsetCloneMs: number;
  readonly bpExportMs?: number;
  readonly bpImportMs?: number;
}

/**
 * Deterministically synthesizes a valid factory across all 18 supported building kinds:
 * 56% belts (chained in local segments), 24% sorters, 10% assemblers, 6% smelters, 2% splitters,
 * 1% power nodes (Tesla, Wireless, Substation), and 1% specialty logistics/chemical/oil/collider/lab/storage.
 */
function synthesizeFactory(targetBuildings: number): {
  readonly factory: Factory;
  readonly beltIds: readonly number[];
  readonly asmIds: readonly number[];
  readonly expectedChecksum: number;
} {
  const beltCount = Math.round(targetBuildings * 0.56);
  const sorterCount = Math.round(targetBuildings * 0.24);
  const asmCount = Math.round(targetBuildings * 0.1);
  const smelterCount = Math.round(targetBuildings * 0.06);
  const splitterCount = Math.round(targetBuildings * 0.02);
  const teslaCount = Math.floor(targetBuildings * 0.005);
  const wirelessCount = Math.floor(targetBuildings * 0.0025);
  const subCount = Math.floor(targetBuildings * 0.0025);
  const remaining =
    targetBuildings -
    (beltCount +
      sorterCount +
      asmCount +
      smelterCount +
      splitterCount +
      teslaCount +
      wirelessCount +
      subCount);

  const otherPerKind = Math.floor(remaining / 10);
  const otherRem = remaining - otherPerKind * 10;

  const beltIds: number[] = [];
  const asmIds: number[] = [];
  let expectedChecksum = 0;

  const factory = createFactory();
  editFactory(factory, (d) => {
    const gridWidth = 2000;
    let placed = 0;

    const placeCoord = (idx: number, z = 0) => {
      const col = idx % gridWidth;
      const row = Math.floor(idx / gridWidth);
      const x = Math.fround(col * 2);
      const y = Math.fround(350 + row * 2);
      expectedChecksum += x + y + z;
      return { x, y, z };
    };

    // 1. Conveyor belts (Mk.I / Mk.II / Mk.III), paired adjacently per 8-segment lane
    const beltItems = [
      ItemId.ConveyorBeltMkI,
      ItemId.ConveyorBeltMkII,
      ItemId.ConveyorBeltMkIII,
    ] as const;
    let prevBelt: ReturnType<typeof d.buildings.add> | null = null;
    for (let i = 0; i < beltCount; i += 1) {
      const laneIdx = Math.floor(i / 8);
      const stepInLane = i % 8;
      const baseCol = (laneIdx % 1000) * 2;
      const baseRow = Math.floor(laneIdx / 1000) * 9;
      const x = Math.fround(baseCol);
      const y = Math.fround(baseRow + stepInLane);
      const z = 0;
      expectedChecksum += x + y + z;
      const belt = d.buildings.add({
        itemId: beltItems[i % 3] ?? ItemId.ConveyorBeltMkIII,
        position: { x, y, z },
        yaw: 0,
      });
      if (i % 64 === 0) {
        belt.signal = { iconId: SignalIconId.IronIngot, number: 1 + (i % 9) };
      }
      if (
        stepInLane > 0 &&
        prevBelt !== null &&
        prevBelt.kind === BuildingKind.ConveyorBelt &&
        belt.kind === BuildingKind.ConveyorBelt
      ) {
        d.buildings.connect(prevBelt, belt);
      }
      prevBelt = belt;
      beltIds.push(belt.id);
      placed += 1;
    }

    // 2. Sorters
    const sorterItems = [
      ItemId.SorterMkI,
      ItemId.SorterMkII,
      ItemId.SorterMkIII,
      ItemId.PileSorter,
    ] as const;
    const identity = { x: 0, y: 0, z: 0, w: 1 } as const;
    for (let i = 0; i < sorterCount; i += 1) {
      const pos = placeCoord(placed, 0);
      const outPos = { x: Math.fround(pos.x + 1), y: pos.y, z: pos.z };
      const s = d.buildings.add({
        itemId: sorterItems[i % 4] ?? ItemId.SorterMkIII,
        input: { position: pos, rotation: identity },
        output: { position: outPos, rotation: identity },
      });
      if (i % 16 === 0) {
        s.filterId = ItemId.CopperIngot;
      }
      placed += 1;
    }

    // 3. Assembling machines
    const asmItems = [
      ItemId.AssemblingMachineMkI,
      ItemId.AssemblingMachineMkII,
      ItemId.AssemblingMachineMkIII,
      ItemId.ReComposingAssembler,
    ] as const;
    for (let i = 0; i < asmCount; i += 1) {
      const pos = placeCoord(placed, 0);
      const asm = d.buildings.add({
        itemId: asmItems[i % 4] ?? ItemId.AssemblingMachineMkIII,
        position: pos,
        yaw: ((i % 4) * 90) as number,
      });
      if (asm.kind === BuildingKind.AssemblingMachine) {
        asm.recipeId = RecipeId.Gear;
        if (i % 4 === 0) asm.forceAcceleration = true;
      }
      asmIds.push(asm.id);
      placed += 1;
    }

    // 4. Smelters
    const smelterItems = [
      ItemId.ArcSmelter,
      ItemId.PlaneSmelter,
      ItemId.NegentropySmelter,
    ] as const;
    for (let i = 0; i < smelterCount; i += 1) {
      const pos = placeCoord(placed, 0);
      const sm = d.buildings.add({
        itemId: smelterItems[i % 3] ?? ItemId.ArcSmelter,
        position: pos,
      });
      if (sm.kind === BuildingKind.Smelter) {
        sm.recipeId = RecipeId.IronIngot;
      }
      placed += 1;
    }

    // 5. Splitters
    const splitterLayouts = [SplitterLayout.A, SplitterLayout.B, SplitterLayout.C] as const;
    for (let i = 0; i < splitterCount; i += 1) {
      const pos = placeCoord(placed, 0);
      d.buildings.add({
        itemId: ItemId.Splitter,
        layout: splitterLayouts[i % 3] ?? SplitterLayout.A,
        position: pos,
      });
      placed += 1;
    }

    // 6. Power grid
    for (let i = 0; i < teslaCount; i += 1) {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: placeCoord(placed, 0) });
      placed += 1;
    }
    for (let i = 0; i < wirelessCount; i += 1) {
      d.buildings.add({ itemId: ItemId.WirelessPowerTower, position: placeCoord(placed, 0) });
      placed += 1;
    }
    for (let i = 0; i < subCount; i += 1) {
      d.buildings.add({ itemId: ItemId.SatelliteSubstation, position: placeCoord(placed, 0) });
      placed += 1;
    }

    // 7. Remaining 10 building kinds
    const specialtyItems = [
      ItemId.ChemicalPlant,
      ItemId.OilRefinery,
      ItemId.MiniatureParticleCollider,
      ItemId.MatrixLab,
      ItemId.TrafficMonitor,
      ItemId.SprayCoater,
      ItemId.Fractionator,
      ItemId.DepotMkI,
      ItemId.DepotMkII,
      ItemId.StorageTank,
    ] as const;
    for (let k = 0; k < specialtyItems.length; k += 1) {
      const countForKind = otherPerKind + (k < otherRem ? 1 : 0);
      const itemId = specialtyItems[k] ?? ItemId.StorageTank;
      for (let i = 0; i < countForKind; i += 1) {
        const pos = placeCoord(placed, 0);
        const b = d.buildings.add({ itemId, position: pos });
        if (b.kind === BuildingKind.Lab) {
          b.recipeId = RecipeId.ElectromagneticMatrix;
        } else if (b.kind === BuildingKind.ChemicalPlant) {
          b.recipeId = RecipeId.Plastic;
        } else if (b.kind === BuildingKind.OilRefinery) {
          b.recipeId = RecipeId.PlasmaRefining;
        } else if (b.kind === BuildingKind.MiniatureParticleCollider) {
          b.recipeId = RecipeId.Deuterium;
        }
        placed += 1;
      }
    }
  });

  return { factory, beltIds, asmIds, expectedChecksum };
}

function measureSoaFootprintBytes(factory: Factory): number {
  const c = factory.buildings.columns;
  return (
    c.buildingId.byteLength +
    c.itemId.byteLength +
    c.variant.byteLength +
    c.posX.byteLength +
    c.posY.byteLength +
    c.posZ.byteLength +
    c.endPosX.byteLength +
    c.endPosY.byteLength +
    c.endPosZ.byteLength +
    c.yaw.byteLength +
    c.tilt.byteLength +
    c.recipeId.byteLength +
    c.filterId.byteLength +
    c.beltOutSlot.byteLength +
    c.stackBottomSlot.byteLength +
    c.stackTopSlot.byteLength
  );
}

interface BenchmarkRow {
  readonly scale: number;
  readonly soaBytes: number;
  readonly bytesPerBuilding: number;
  readonly scanMs: number;
  readonly encodeMs: number;
  readonly decodeMs: number;
  readonly snapshotBytes: number;
  readonly editMs: number;
  readonly patchBytes: number;
  readonly undoMs: number;
  readonly redoMs: number;
  readonly fullCloneMs: number;
  readonly subsetCloneMs: number;
  readonly diagnoseMs?: number;
  readonly diagnoseMergeMs?: number;
  readonly bpExportMs?: number;
  readonly bpImportMs?: number;
}

function runScaleBenchmark(scale: number, includeBlueprintRoundTrip: boolean): BenchmarkRow {
  const { factory, beltIds, asmIds, expectedChecksum } = synthesizeFactory(scale);
  expect(factory.buildings.columns.count).toBe(scale);
  if (scale >= 10_000) {
    const kindsSeen = new Set<BuildingKind>();
    const itemIds = factory.buildings.columns.itemId;
    for (let i = 0; i < itemIds.length; i += 1) {
      const id = itemIds[i] as BuildingItemId | undefined;
      if (id !== undefined) {
        kindsSeen.add(BUILDING_SPECS[id].kind);
      }
    }
    expect(kindsSeen.size).toBe(18);
  }

  const soaBytes = measureSoaFootprintBytes(factory);
  const bytesPerBuilding = soaBytes / scale;

  // 1. Zero-copy dense columns linear scan
  const tScan0 = performance.now();
  const { posX, posY, posZ, count } = factory.buildings.columns;
  let sum = 0;
  for (let i = 0; i < count; i += 1) {
    sum += (posX[i] ?? 0) + (posY[i] ?? 0) + (posZ[i] ?? 0);
  }
  const scanMs = performance.now() - tScan0;
  expect(sum).toBeCloseTo(expectedChecksum, 0);

  // 2. Binary v1 encode/decode
  let encodeMs = 0;
  let decodeMs = 0;
  let snapshotBytesLen = 0;
  {
    const tEnc0 = performance.now();
    const snapshotBytes = encodeFactory(factory);
    encodeMs = performance.now() - tEnc0;
    snapshotBytesLen = snapshotBytes.byteLength;

    const tDec0 = performance.now();
    const decoded = decodeFactory(snapshotBytes);
    decodeMs = performance.now() - tDec0;
    expect(decoded.buildings.columns.count).toBe(scale);
  }

  // 3. Incremental editFactory() + createHistory() undo/redo
  const history = createHistory(factory);
  const sampleBelts = beltIds.slice(0, Math.min(100, beltIds.length));
  const sampleAsms = asmIds.slice(0, Math.min(50, asmIds.length));
  const tEdit0 = performance.now();
  editFactory(factory, (d) => {
    for (const id of sampleBelts) {
      const b = d.buildings.get(id);
      if (b?.kind === BuildingKind.ConveyorBelt) {
        b.itemId = ItemId.ConveyorBeltMkI;
      }
    }
    for (const id of sampleAsms) {
      const a = d.buildings.get(id);
      if (a?.kind === BuildingKind.AssemblingMachine) {
        a.recipeId = RecipeId.MagneticCoil;
      }
    }
  });
  const editMs = performance.now() - tEdit0;
  expect(history.cursor).toBe(1);
  const patchBytes = history.steps[0]?.byteLength ?? 0;

  const tUndo0 = performance.now();
  const undone = history.undo();
  const undoMs = performance.now() - tUndo0;
  expect(undone).toBe(true);

  const tRedo0 = performance.now();
  const redone = history.redo();
  const redoMs = performance.now() - tRedo0;
  expect(redone).toBe(true);
  history.undo();
  history.dispose();

  // 4. Full clone & subset clone
  let fullCloneMs = 0;
  {
    const tClone0 = performance.now();
    const fullClone = cloneFactory(factory);
    fullCloneMs = performance.now() - tClone0;
    expect(fullClone.buildings.columns.count).toBe(scale);
  }

  let subsetCloneMs = 0;
  {
    const selection = Array.from(
      factory.buildings.columns.buildingId.subarray(0, Math.min(1000, scale)),
    );
    const tSub0 = performance.now();
    const subClone = cloneFactory(filterFactory(factory, selection));
    subsetCloneMs = performance.now() - tSub0;
    expect(subClone.buildings.columns.count).toBe(selection.length);
  }

  // 5. Incremental BVH diagnostics & ghost merge diagnostics (up to 100k target scale)
  let diagnoseMs: number | undefined;
  let diagnoseMergeMs: number | undefined;
  if (scale <= 100_000) {
    const ghost = createFactory();
    editFactory(ghost, (d) => {
      for (let i = 0; i < 4; i += 1) {
        d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: i * 4, y: 0, z: 0 } });
        d.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: i, y: 1, z: 0 } });
      }
    });
    // Warm up BVH once, then measure incremental diagnoseFactory + diagnoseMerge
    diagnoseFactory(factory);
    editFactory(factory, (d) => {
      const first = d.buildings.get(beltIds[0] ?? 1);
      if (first?.kind === BuildingKind.ConveyorBelt) {
        first.itemId = ItemId.ConveyorBeltMkII;
      }
    });
    const tDiag0 = performance.now();
    diagnoseFactory(factory);
    diagnoseMs = performance.now() - tDiag0;

    const tMergeDiag0 = performance.now();
    diagnoseMerge(factory, ghost, { origin: { x: 0, y: 0, z: 0 } });
    diagnoseMergeMs = performance.now() - tMergeDiag0;
  }

  let bpExportMs: number | undefined;
  let bpImportMs: number | undefined;
  if (includeBlueprintRoundTrip) {
    const tBpOut0 = performance.now();
    const bp = factoryToBlueprint(factory, { shortDesc: `Benchmark ${scale}` });
    bpExportMs = performance.now() - tBpOut0;
    expect(bp.buildings).toHaveLength(scale);

    const tBpIn0 = performance.now();
    const roundTripped = blueprintToFactory(bp);
    bpImportMs = performance.now() - tBpIn0;
    expect(roundTripped.buildings.columns.count).toBe(scale);
  }

  return {
    scale,
    soaBytes,
    bytesPerBuilding,
    scanMs,
    encodeMs,
    decodeMs,
    snapshotBytes: snapshotBytesLen,
    editMs,
    patchBytes,
    undoMs,
    redoMs,
    fullCloneMs,
    subsetCloneMs,
    diagnoseMs,
    diagnoseMergeMs,
    bpExportMs,
    bpImportMs,
  };
}

describe("@dspws/core 10k-500k SoA & Blueprint projection benchmarks", () => {
  it("benchmarks 10k, 50k, 100k (with blueprint round-trip), and 500k synthetic 18-kind factories", {
    timeout: 60_000,
  }, () => {
    const scales: Array<{ readonly n: number; readonly withBlueprint: boolean }> = [
      { n: 10_000, withBlueprint: true },
      { n: 50_000, withBlueprint: false },
      { n: 100_000, withBlueprint: true },
      { n: 500_000, withBlueprint: false },
    ];

    const rows: BenchmarkRow[] = [];
    for (const spec of scales) {
      rows.push(runScaleBenchmark(spec.n, spec.withBlueprint));
    }

    const lines = [
      "",
      "| Scale | SoA Bytes (B/bldg) | Scan (ms) | Encode (ms) | Decode (ms) | Snapshot | Edit (ms) | Patch (B) | Undo/Redo (ms) | Full Clone (ms) | Subset Clone 1k (ms) | Diag / Merge (ms) | BP Export / Import (ms) |",
      "| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ];
    for (const r of rows) {
      const bpCol =
        r.bpExportMs !== undefined && r.bpImportMs !== undefined
          ? `${r.bpExportMs.toFixed(1)} / ${r.bpImportMs.toFixed(1)}`
          : "—";
      const diagCol =
        r.diagnoseMs !== undefined && r.diagnoseMergeMs !== undefined
          ? `${r.diagnoseMs.toFixed(2)} / ${r.diagnoseMergeMs.toFixed(2)}`
          : "—";
      lines.push(
        `| ${r.scale.toLocaleString("en-US")} | ${r.soaBytes.toLocaleString("en-US")} (${r.bytesPerBuilding.toFixed(1)}) | ${r.scanMs.toFixed(2)} | ${r.encodeMs.toFixed(1)} | ${r.decodeMs.toFixed(1)} | ${(r.snapshotBytes / (1024 * 1024)).toFixed(2)} MB | ${r.editMs.toFixed(2)} | ${r.patchBytes} | ${r.undoMs.toFixed(2)} / ${r.redoMs.toFixed(2)} | ${r.fullCloneMs.toFixed(1)} | ${r.subsetCloneMs.toFixed(2)} | ${diagCol} | ${bpCol} |`,
      );
    }
    const mem = process.memoryUsage();
    lines.push(
      "",
      `Process memory after 500k suite: heapUsed=${(mem.heapUsed / (1024 * 1024)).toFixed(1)} MB, arrayBuffers=${(mem.arrayBuffers / (1024 * 1024)).toFixed(1)} MB`,
    );
    console.info(lines.join("\n"));

    expect(rows).toHaveLength(4);
    expect(mem.heapUsed).toBeLessThan(1024 * 1024 * 1024);
    for (const row of rows) {
      expect(row.bytesPerBuilding).toBeCloseTo(55, 0);
    }
  });
});
