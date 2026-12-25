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
import { BUILDING_SPECS, type BuildingItemId, GRID_METRES } from "../../src/catalog.js";
import { MAX_BUILDABLE_ROW, PLANET_ZONES } from "../../src/math/planet.js";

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
  readonly sparseMerge50Ms: number;
  readonly coldDiagMs?: number;
  readonly incrDiagMs?: number;
  readonly merge200Ms?: number;
  readonly merge2kMs?: number;
  readonly bpExportMs?: number;
  readonly bpImportMs?: number;
  readonly bpAreas?: number;
}

const ALL_SPECIALTY_ITEMS = [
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
  ItemId.PlanetaryLogisticsStation,
  ItemId.InterstellarLogisticsStation,
  ItemId.WindTurbine,
  ItemId.ThermalPowerPlant,
  ItemId.SolarPanel,
  ItemId.Accumulator,
  ItemId.RayReceiver,
  ItemId.EnergyExchanger,
  ItemId.ArtificialStar,
  ItemId.MiniFusionPowerPlant,
  ItemId.GeothermalPowerStation,
  ItemId.MiningMachine,
  ItemId.WaterPump,
  ItemId.OilExtractor,
  ItemId.AdvancedMiningMachine,
  ItemId.EMRailEjector,
  ItemId.VerticalLaunchingSilo,
  ItemId.AutomaticPiler,
  ItemId.LogisticsDistributor,
  ItemId.GaussTurret,
  ItemId.LaserTurret,
  ItemId.ImplosionCannon,
  ItemId.PlasmaTurret,
  ItemId.MissileTurret,
  ItemId.JammerTower,
  ItemId.SignalTower,
  ItemId.PlanetaryShieldGenerator,
  ItemId.BattlefieldAnalysisBase,
  ItemId.SRPlasmaTurret,
  ItemId.HoloBeacon,
] as const;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1] ?? 0;
}

/**
 * Generates deterministic non-overlapping planetary coordinates covering all 23 zones
 * (`y in [-250, +250]`). Steps `z` layers only when a scale exceeds single-layer surface capacity.
 */
function buildPlanetCoordCursor(): () => { x: number; y: number; z: number } {
  // Latitude-compensated spherical grid cursor on z = 0 starting at the equator-most band
  // so 10k-100k facilities sit cleanly on ground with genuinely non-overlapping spacing across
  // all 23 zones (emitting at most 1 coordinate per layer at exact poles `±250` and respecting
  // true circle-of-latitude circumference near the poles).
  const usableZones = [...PLANET_ZONES]
    .sort((a, b) => Math.abs(a.minRow + a.maxRow) - Math.abs(b.minRow + b.maxRow))
    .map((zone) => ({
      minRow: zone.minRow,
      maxRow: zone.maxRow,
      longitudeGrids: zone.longitudeGrids,
      stepX: zone.stepX,
    }));
  let zLayer = 0;
  let zoneIdx = 0;
  let row = usableZones[0]!.minRow;
  let col = 0;
  const rowStep = 3;

  return () => {
    const z = usableZones[zoneIdx]!;
    const out = { x: Math.fround(col * z.stepX), y: Math.fround(row), z: zLayer };
    const absRow = Math.abs(row);
    let colStep: number;
    if (absRow >= MAX_BUILDABLE_ROW) {
      // Exact pole collapses every longitude onto a single 3D point; emit at most once per layer.
      colStep = z.longitudeGrids;
    } else {
      const cosLat = Math.cos((absRow * 2 * Math.PI) / 1000);
      const cellMetres = GRID_METRES * z.stepX * cosLat;
      const circumferenceMetres = z.longitudeGrids * cellMetres;
      colStep =
        circumferenceMetres < 14
          ? z.longitudeGrids
          : Math.max(3, Math.ceil(4.5 / Math.max(1e-6, cellMetres)));
    }
    col += colStep;
    // Stop before wrapping too close to `col = 0` across the `0 / 1000` seam.
    if (col + colStep > z.longitudeGrids) {
      col = 0;
      row += rowStep;
      if (row > z.maxRow) {
        zoneIdx += 1;
        if (zoneIdx >= usableZones.length) {
          zoneIdx = 0;
          zLayer += 4;
        }
        row = usableZones[zoneIdx]!.minRow;
      }
    }
    return out;
  };
}

function buildSpacedCoordCursor(): () => { x: number; y: number; z: number } {
  // Places wide-spacing buildings >= 38 m apart across mid/equatorial latitude rows on z = 0.
  const rows = [-60, -25, 10, 45, 95, -95, 135, -135];
  let rowIdx = 0;
  let lonDeg = 0;
  return () => {
    const y = rows[rowIdx % rows.length]!;
    const cosLat = Math.max(0.25, Math.cos((Math.abs(y) * 2 * Math.PI) / 1000));
    const x = Math.fround(lonDeg % 1000);
    lonDeg += Math.ceil(38 / (1.25789 * cosLat));
    if (lonDeg >= 960) {
      lonDeg = (rowIdx * 17) % 30;
      rowIdx += 1;
    }
    return { x, y: Math.fround(y), z: 0 };
  };
}

/**
 * Deterministically synthesizes a full-planet factory covering ALL 48 supported `BuildingKind`s
 * across all 23 planetary zones (`[-250, +250]`).
 */
function synthesizeFactory(targetBuildings: number): {
  readonly factory: Factory;
  readonly beltIds: readonly number[];
  readonly asmIds: readonly number[];
  readonly expectedChecksum: number;
} {
  const beltCount = Math.round(targetBuildings * 0.54);
  const sorterCount = Math.round(targetBuildings * 0.22);
  let asmCount = Math.round(targetBuildings * 0.09);
  const smelterCount = Math.round(targetBuildings * 0.05);
  const splitterCount = Math.round(targetBuildings * 0.02);
  const teslaCount = Math.max(1, Math.floor(targetBuildings * 0.004));
  const wirelessCount = Math.max(1, Math.floor(targetBuildings * 0.002));
  const subCount = Math.max(1, Math.floor(targetBuildings * 0.002));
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

  const otherPerKind = Math.floor(remaining / ALL_SPECIALTY_ITEMS.length);
  const otherRem = remaining - otherPerKind * ALL_SPECIALTY_ITEMS.length;

  // Cap planet-limited and wide-spacing kinds at realistic counts; route surplus to assemblers.
  const isWideSpacing = (itemId: number): boolean =>
    itemId === ItemId.PlanetaryShieldGenerator ||
    itemId === ItemId.InterstellarLogisticsStation ||
    itemId === ItemId.PlanetaryLogisticsStation ||
    itemId === ItemId.AdvancedMiningMachine ||
    itemId === ItemId.WindTurbine ||
    itemId === ItemId.GeothermalPowerStation ||
    itemId === ItemId.EMRailEjector ||
    itemId === ItemId.PlasmaTurret ||
    itemId === ItemId.SRPlasmaTurret ||
    itemId === ItemId.BattlefieldAnalysisBase;
  const specialtyCap = (itemId: number): number => {
    if (isWideSpacing(itemId)) return 10;
    if (itemId === ItemId.HoloBeacon) return 120;
    return 15;
  };
  const specialtyCounts = ALL_SPECIALTY_ITEMS.map((itemId, k) => {
    const raw = Math.max(1, otherPerKind + (k < otherRem ? 1 : 0));
    const cap = specialtyCap(itemId);
    if (raw > cap) {
      asmCount += raw - cap;
      return cap;
    }
    return raw;
  });

  const beltIds: number[] = [];
  const asmIds: number[] = [];
  let expectedChecksum = 0;

  const nextCoord = buildPlanetCoordCursor();
  const nextSpacedCoord = buildSpacedCoordCursor();
  const factory = createFactory();
  editFactory(factory, (d) => {
    const placeCoord = (zOffset = 0) => {
      const p = nextCoord();
      const z = zOffset === 0 ? p.z : Math.fround(p.z + zOffset);
      expectedChecksum += p.x + p.y + z;
      return { x: p.x, y: p.y, z };
    };

    // 1. Conveyor belts (seed 1 belt per zone so all 23 zones are guaranteed populated)
    const beltItems = [
      ItemId.ConveyorBeltMkI,
      ItemId.ConveyorBeltMkII,
      ItemId.ConveyorBeltMkIII,
    ] as const;
    let placedBelts = 0;
    for (let zIdx = 0; zIdx < PLANET_ZONES.length && placedBelts < beltCount; zIdx += 1) {
      const zone = PLANET_ZONES[zIdx]!;
      const x = 0;
      const y = Math.fround(Math.floor((zone.minRow + zone.maxRow) / 2));
      const z = 20;
      expectedChecksum += x + y + z;
      const belt = d.buildings.add({
        itemId: beltItems[zIdx % 3] ?? ItemId.ConveyorBeltMkIII,
        position: { x, y, z },
        yaw: 0,
      });
      beltIds.push(belt.id);
      placedBelts += 1;
    }

    let prevBelt: ReturnType<typeof d.buildings.add> | null = null;
    for (let i = placedBelts; i < beltCount; i += 1) {
      const localIdx = i - placedBelts;
      const laneIdx = Math.floor(localIdx / 8);
      const stepInLane = localIdx % 8;
      const meridianIdx = laneIdx % 200;
      const stripe = Math.floor(laneIdx / 200);
      const rowBands = [-158, -133, -83, -40, 0, 40, 77, 127, 152, 177];
      const baseRow = rowBands[stripe % rowBands.length]!;
      const z = 20 + Math.floor(stripe / rowBands.length) * 2;
      const x = Math.fround((meridianIdx * 5) % 1000);
      const y = Math.fround(baseRow + stepInLane);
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
    }

    // 2. Sorters on elevated z = 1 (ground-optional) along meridional north-south spans
    //    (x = meridian * 5 + 2, offset cleanly from elevated belt lanes at meridian * 5, z = 2+).
    const sorterItems = [
      ItemId.SorterMkI,
      ItemId.SorterMkII,
      ItemId.SorterMkIII,
      ItemId.PileSorter,
    ] as const;
    const identity = { x: 0, y: 0, z: 0, w: 1 } as const;
    const sorterRowBands = [-158, -133, -83, -40, 0, 40, 77, 127, 152, 177];
    for (let i = 0; i < sorterCount; i += 1) {
      const laneIdx = Math.floor(i / 4);
      const stepInLane = i % 4;
      const meridianIdx = laneIdx % 200;
      const stripe = Math.floor(laneIdx / 200);
      const baseRow = sorterRowBands[stripe % sorterRowBands.length]!;
      const z = 19 + Math.floor(stripe / sorterRowBands.length) * 2;
      const x = Math.fround((meridianIdx * 5 + 2) % 1000);
      const y = Math.fround(baseRow + stepInLane * 3);
      expectedChecksum += x + y + z;
      const pos = { x, y, z };
      const outPos = { x, y: Math.fround(y + 2), z };
      const s = d.buildings.add({
        itemId: sorterItems[i % 4] ?? ItemId.SorterMkIII,
        input: { position: pos, rotation: identity },
        output: { position: outPos, rotation: identity },
      });
      if (i % 16 === 0) {
        s.filterId = ItemId.CopperIngot;
      }
    }

    // 3. Assembling machines
    const asmItems = [
      ItemId.AssemblingMachineMkI,
      ItemId.AssemblingMachineMkII,
      ItemId.AssemblingMachineMkIII,
      ItemId.ReComposingAssembler,
    ] as const;
    for (let i = 0; i < asmCount; i += 1) {
      const pos = placeCoord(0);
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
    }

    // 4. Smelters
    const smelterItems = [
      ItemId.ArcSmelter,
      ItemId.PlaneSmelter,
      ItemId.NegentropySmelter,
    ] as const;
    for (let i = 0; i < smelterCount; i += 1) {
      const sm = d.buildings.add({
        itemId: smelterItems[i % 3] ?? ItemId.ArcSmelter,
        position: placeCoord(0),
      });
      if (sm.kind === BuildingKind.Smelter) {
        sm.recipeId = RecipeId.IronIngot;
      }
    }

    // 5. Splitters
    const splitterLayouts = [SplitterLayout.A, SplitterLayout.B, SplitterLayout.C] as const;
    for (let i = 0; i < splitterCount; i += 1) {
      d.buildings.add({
        itemId: ItemId.Splitter,
        layout: splitterLayouts[i % 3] ?? SplitterLayout.A,
        position: placeCoord(0),
      });
    }

    // 6. Power nodes
    for (let i = 0; i < teslaCount; i += 1) {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: placeCoord(0) });
    }
    for (let i = 0; i < wirelessCount; i += 1) {
      d.buildings.add({ itemId: ItemId.WirelessPowerTower, position: placeCoord(0) });
    }
    for (let i = 0; i < subCount; i += 1) {
      d.buildings.add({ itemId: ItemId.SatelliteSubstation, position: placeCoord(0) });
    }

    // 7. All remaining 40 building kinds (total 48/48 kinds)
    for (let k = 0; k < ALL_SPECIALTY_ITEMS.length; k += 1) {
      const countForKind = specialtyCounts[k]!;
      const itemId = ALL_SPECIALTY_ITEMS[k]!;
      const useSpaced = isWideSpacing(itemId);
      for (let i = 0; i < countForKind; i += 1) {
        const rawPos = useSpaced ? nextSpacedCoord() : placeCoord(0);
        if (useSpaced) {
          expectedChecksum += rawPos.x + rawPos.y + rawPos.z;
        }
        const b = d.buildings.add({
          itemId,
          position: rawPos,
        } as Parameters<typeof d.buildings.add>[0]);
        if (b.kind === BuildingKind.Lab) {
          b.recipeId = RecipeId.ElectromagneticMatrix;
        } else if (b.kind === BuildingKind.ChemicalPlant) {
          b.recipeId = RecipeId.Plastic;
        } else if (b.kind === BuildingKind.OilRefinery) {
          b.recipeId = RecipeId.PlasmaRefining;
        } else if (b.kind === BuildingKind.MiniatureParticleCollider) {
          b.recipeId = RecipeId.Deuterium;
        } else if (b.kind === BuildingKind.HoloBeacon && i < 8) {
          b.comment = `Beacon #${i}`;
        }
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

function runScaleBenchmark(scale: number, includeBlueprintRoundTrip: boolean): BenchmarkRow {
  const { factory, beltIds, asmIds, expectedChecksum } = synthesizeFactory(scale);
  expect(factory.buildings.columns.count).toBeGreaterThanOrEqual(scale);
  const actualCount = factory.buildings.columns.count;

  const kindsSeen = new Set<BuildingKind>();
  const itemIds = factory.buildings.columns.itemId;
  for (let i = 0; i < itemIds.length; i += 1) {
    const id = itemIds[i] as BuildingItemId | undefined;
    if (id !== undefined) {
      kindsSeen.add(BUILDING_SPECS[id].kind);
    }
  }
  expect(kindsSeen.size).toBe(48);

  const soaBytes = measureSoaFootprintBytes(factory);
  const bytesPerBuilding = soaBytes / actualCount;

  // 1. Zero-copy dense columns linear scan (median of 3)
  const scanSamples: number[] = [];
  for (let r = 0; r < 3; r += 1) {
    const t0 = performance.now();
    const { posX, posY, posZ, count } = factory.buildings.columns;
    let sum = 0;
    for (let i = 0; i < count; i += 1) {
      sum += (posX[i] ?? 0) + (posY[i] ?? 0) + (posZ[i] ?? 0);
    }
    scanSamples.push(performance.now() - t0);
    if (r === 0) expect(sum).toBeCloseTo(expectedChecksum, 0);
  }
  const scanMs = median(scanSamples);

  // 2. Binary v1 encode/decode (median of 3)
  const encSamples: number[] = [];
  let snapshotBytes!: Uint8Array;
  for (let r = 0; r < 3; r += 1) {
    const tEnc0 = performance.now();
    snapshotBytes = encodeFactory(factory);
    encSamples.push(performance.now() - tEnc0);
  }
  const encodeMs = median(encSamples);
  const snapshotBytesLen = snapshotBytes.byteLength;

  const decSamples: number[] = [];
  let decoded!: Factory;
  for (let r = 0; r < 3; r += 1) {
    const tDec0 = performance.now();
    decoded = decodeFactory(snapshotBytes);
    decSamples.push(performance.now() - tDec0);
  }
  const decodeMs = median(decSamples);
  expect(decoded.buildings.columns.count).toBe(actualCount);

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
  expect(history.undo()).toBe(true);
  const undoMs = performance.now() - tUndo0;

  const tRedo0 = performance.now();
  expect(history.redo()).toBe(true);
  const redoMs = performance.now() - tRedo0;
  history.undo();
  history.dispose();

  // 4. Full clone, subset clone, and sparse 50-building merge into a draft
  const tClone0 = performance.now();
  const fullClone = cloneFactory(factory);
  const fullCloneMs = performance.now() - tClone0;
  expect(fullClone.buildings.columns.count).toBe(actualCount);

  const selection = Array.from(
    factory.buildings.columns.buildingId.subarray(0, Math.min(1000, actualCount)),
  );
  const tSub0 = performance.now();
  const subClone = cloneFactory(filterFactory(factory, selection));
  const subsetCloneMs = performance.now() - tSub0;
  expect(subClone.buildings.columns.count).toBe(selection.length);

  const sparse50 = filterFactory(factory, selection.slice(0, 50));
  const mergeDest = createFactory();
  const tSparse0 = performance.now();
  editFactory(mergeDest, (d) => {
    d.merge(sparse50);
  });
  const sparseMerge50Ms = performance.now() - tSparse0;
  expect(mergeDest.buildings.size).toBe(50);

  // 5. Cold vs incremental diagnoseFactory + realistic cross-zone diagnoseMerge workloads
  let coldDiagMs: number | undefined;
  let incrDiagMs: number | undefined;
  let merge200Ms: number | undefined;
  let merge2kMs: number | undefined;
  if (scale <= 100_000) {
    // 200-building 2-area blueprint crossing 28.8 deg N (with ejectors, ILS, Tesla, and belts)
    const ghost2Area = createFactory();
    editFactory(ghost2Area, (d) => {
      for (let i = 0; i < 50; i += 1) {
        const x = (i * 5) % 1000;
        const b0 = d.buildings.add({
          itemId: ItemId.ConveyorBeltMkIII,
          position: { x, y: 79, z: 0 },
        });
        const b1 = d.buildings.add({
          itemId: ItemId.ConveyorBeltMkIII,
          position: { x, y: 80, z: 0 },
        });
        const b2 = d.buildings.add({
          itemId: ItemId.ConveyorBeltMkIII,
          position: { x, y: 81, z: 0 },
        });
        d.buildings.connect(b0, b1);
        d.buildings.connect(b1, b2);
        const cap =
          i % 10 === 0
            ? ItemId.EMRailEjector
            : i % 15 === 0
              ? ItemId.InterstellarLogisticsStation
              : ItemId.TeslaTower;
        d.buildings.add({ itemId: cap, position: { x, y: 77, z: 0 } });
      }
    });

    // 2,000-building single-band blueprint pasted Band 0 -> Band 1 (yaw=90, xScale=1.25)
    const ghost2k = createFactory();
    editFactory(ghost2k, (d) => {
      for (let i = 0; i < 1000; i += 1) {
        const x = (i % 50) * 4;
        const y = -20 + Math.floor(i / 50) * 2;
        d.buildings.add({ itemId: ItemId.ConveyorBeltMkIII, position: { x, y, z: 0 } });
        d.buildings.add({
          itemId:
            i % 20 === 0
              ? ItemId.EMRailEjector
              : i % 5 === 0
                ? ItemId.TeslaTower
                : ItemId.AssemblingMachineMkI,
          position: { x: x + 2, y, z: 0 },
        });
      }
    });

    const coldSamples: number[] = [];
    for (let r = 0; r < 3; r += 1) {
      const fresh = cloneFactory(factory);
      const tCold0 = performance.now();
      diagnoseFactory(fresh);
      coldSamples.push(performance.now() - tCold0);
    }
    coldDiagMs = median(coldSamples);
    diagnoseFactory(factory);

    const incrSamples: number[] = [];
    for (let r = 0; r < 3; r += 1) {
      editFactory(factory, (d) => {
        const first = d.buildings.get(beltIds[r] ?? 1);
        if (first?.kind === BuildingKind.ConveyorBelt) {
          const { x, y, z } = first.position;
          d.buildings.remove(first);
          d.buildings.add({ itemId: ItemId.ConveyorBeltMkII, position: { x, y, z: z + 1 } });
        }
      });
      const tIncr0 = performance.now();
      diagnoseFactory(factory);
      incrSamples.push(performance.now() - tIncr0);
    }
    incrDiagMs = median(incrSamples);

    const tMerge200 = performance.now();
    diagnoseMerge(factory, ghost2Area, {
      origin: { x: 0, y: 80, z: 0 },
      anchor: { x: 0, y: 180, z: 0 },
    });
    merge200Ms = performance.now() - tMerge200;

    const tMerge2k = performance.now();
    diagnoseMerge(factory, ghost2k, {
      origin: { x: 0, y: 0, z: 0 },
      anchor: { x: 0, y: 105, z: 0 },
      yaw: 90,
    });
    merge2kMs = performance.now() - tMerge2k;
  }

  let bpExportMs: number | undefined;
  let bpImportMs: number | undefined;
  let bpAreas: number | undefined;
  if (includeBlueprintRoundTrip) {
    const tBpOut0 = performance.now();
    const bp = factoryToBlueprint(factory, { shortDesc: `Benchmark ${scale}` });
    bpExportMs = performance.now() - tBpOut0;
    bpAreas = bp.areas.length;
    expect(bp.buildings).toHaveLength(actualCount);
    expect(bp.areas).toHaveLength(23);

    const tBpIn0 = performance.now();
    const roundTripped = blueprintToFactory(bp);
    bpImportMs = performance.now() - tBpIn0;
    expect(roundTripped.buildings.columns.count).toBe(actualCount);
  }

  return {
    scale: actualCount,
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
    sparseMerge50Ms,
    coldDiagMs,
    incrDiagMs,
    merge200Ms,
    merge2kMs,
    bpExportMs,
    bpImportMs,
    bpAreas,
  };
}

describe("@dspws/core 10k-500k full-planet 48-kind 23-zone benchmarks", () => {
  it("benchmarks 10k, 50k, 100k (with 23-area blueprint round-trip), and 500k full-planet 48-kind factories", {
    timeout: 60_000,
  }, () => {
    // JIT warm-up across all 48 kinds before collecting timed rows
    const warmup = synthesizeFactory(2_000).factory;
    diagnoseFactory(warmup);
    decodeFactory(encodeFactory(warmup));
    blueprintToFactory(factoryToBlueprint(warmup));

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
      "| Scale | SoA (B/bldg) | Scan (ms) | Enc / Dec (ms) | Snapshot | Edit / Patch | Undo/Redo (ms) | Clone / Sub1k / Merge50 (ms) | Cold / Incr Diag (ms) | Merge 200b / 2k (ms) | 23z BP Exp / Imp (ms) |",
      "| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ];
    for (const r of rows) {
      const bpCol =
        r.bpExportMs !== undefined && r.bpImportMs !== undefined
          ? `${r.bpExportMs.toFixed(1)} / ${r.bpImportMs.toFixed(1)} (${r.bpAreas}z)`
          : "—";
      const diagCol =
        r.coldDiagMs !== undefined && r.incrDiagMs !== undefined
          ? `${r.coldDiagMs.toFixed(1)} / ${r.incrDiagMs.toFixed(2)}`
          : "—";
      const mergeCol =
        r.merge200Ms !== undefined && r.merge2kMs !== undefined
          ? `${r.merge200Ms.toFixed(2)} / ${r.merge2kMs.toFixed(2)}`
          : "—";
      lines.push(
        `| ${r.scale.toLocaleString("en-US")} | ${r.bytesPerBuilding.toFixed(1)} | ${r.scanMs.toFixed(2)} | ${r.encodeMs.toFixed(1)} / ${r.decodeMs.toFixed(1)} | ${(r.snapshotBytes / (1024 * 1024)).toFixed(2)} MB | ${r.editMs.toFixed(2)} / ${r.patchBytes}B | ${r.undoMs.toFixed(2)} / ${r.redoMs.toFixed(2)} | ${r.fullCloneMs.toFixed(1)} / ${r.subsetCloneMs.toFixed(2)} / ${r.sparseMerge50Ms.toFixed(2)} | ${diagCol} | ${mergeCol} | ${bpCol} |`,
      );
    }
    const mem = process.memoryUsage();
    lines.push(
      "",
      `Process memory after 500k 48-kind suite: heapUsed=${(mem.heapUsed / (1024 * 1024)).toFixed(1)} MB, arrayBuffers=${(mem.arrayBuffers / (1024 * 1024)).toFixed(1)} MB`,
    );
    console.info(lines.join("\n"));

    expect(rows).toHaveLength(4);
    expect(mem.heapUsed).toBeLessThan(1024 * 1024 * 1024);
    for (const row of rows) {
      expect(row.bytesPerBuilding).toBeCloseTo(55, 0);
    }
    const row100k = rows[2]!;
    const row500k = rows[3]!;
    // Jitter-resilient regression guardrails for default CI / `pnpm check`
    expect(row100k.coldDiagMs).toBeLessThan(1000);
    expect(row100k.incrDiagMs).toBeLessThan(20);
    expect(row100k.sparseMerge50Ms).toBeLessThan(10);
    expect(row500k.decodeMs).toBeLessThan(350);
    expect(row500k.sparseMerge50Ms).toBeLessThan(10);
    expect(row100k.merge200Ms).toBeLessThan(150);
    expect(row100k.merge2kMs).toBeLessThan(500);
    expect(row100k.bpExportMs).toBeLessThan(2000);
    expect(row100k.bpImportMs).toBeLessThan(2000);
    // Strict hardware target gates (opt-in via `DSPWS_BENCH_STRICT=1 pnpm bench`)
    if (process.env.DSPWS_BENCH_STRICT === "1") {
      expect(row100k.coldDiagMs).toBeLessThan(441.6);
      expect(row100k.incrDiagMs).toBeLessThan(5);
      expect(row100k.sparseMerge50Ms).toBeLessThan(5);
      expect(row500k.decodeMs).toBeLessThan(150);
      expect(row500k.sparseMerge50Ms).toBeLessThan(5);
    }
  });
});
