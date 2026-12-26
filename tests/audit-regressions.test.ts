import {
  BuildingKind,
  blueprintToFactory,
  cloneFactory,
  createFactory,
  createHistory,
  type Diagnostic,
  DiagnosticCode,
  decodeFactory,
  diagnoseFactory,
  diagnoseMerge,
  editFactory,
  encodeFactory,
  factoryToBlueprint,
  filterFactory,
  ItemId,
  SignalIconId,
  SplitterLayout,
} from "@dspws/core";
import { describe, expect, it } from "vitest";
import { BUILDING_SPECS } from "../src/catalog.js";
import { allocateNextGen } from "../src/engine/factory-store.js";
import { requireFactoryViewBinding } from "../src/engine/view.js";
import { requireFactoryStore, VIEW_READ_HANDLE_CACHE } from "../src/facade/registry.js";
import { computeSphericalSlotGrid } from "../src/math/planet.js";

function portGridAt(
  itemId: keyof typeof BUILDING_SPECS,
  pos: { x: number; y: number; z: number },
  yaw: number,
  index: number,
) {
  const local = BUILDING_SPECS[itemId].portPoses[index];
  if (!local) throw new Error(`Missing port ${index} on item ${itemId}`);
  return computeSphericalSlotGrid(pos, yaw, local.position);
}

function normalizeDiagnostics(diags: readonly Diagnostic[]): string[] {
  return diags
    .map((d) => {
      const refs = d.refs
        .map((r) =>
          r.kind === "building"
            ? `b:${r.buildingId}`
            : r.kind === "port"
              ? `p:${r.buildingId}:${r.portIndex}`
              : `s:${r.buildingId}:${r.slotIndex}`,
        )
        .sort()
        .join(",");
      return `${d.code}[${refs}]`;
    })
    .sort();
}

describe("Core audit regressions and incremental diagnostics parity", () => {
  it("exempts TrafficMonitor, SprayCoater, and GaussTurret pass-through belts in both diagnoseMerge directions", () => {
    const beltOnly = createFactory();
    editFactory(beltOnly, (d) => {
      const b0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 0, z: 0 },
        yaw: 0,
      });
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 1, z: 0 },
        yaw: 0,
      });
      const b2 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 2, z: 0 },
        yaw: 0,
      });
      d.buildings.connect(b0, b1);
      d.buildings.connect(b1, b2);
    });

    for (const addonItem of [ItemId.TrafficMonitor, ItemId.SprayCoater, ItemId.GaussTurret]) {
      const addonOnly = createFactory();
      editFactory(addonOnly, (d) => {
        d.buildings.add({
          itemId: addonItem,
          position: { x: 0, y: 1, z: 0 },
          yaw: addonItem === ItemId.GaussTurret ? 90 : 0,
        });
      });

      // Forward: incoming source belt passing through existing target addon
      const fwd = diagnoseMerge(addonOnly, beltOnly);
      expect(
        fwd.some((d) => d.code === DiagnosticCode.COLLIDE),
        `forward ${addonItem}: ${JSON.stringify(fwd)}`,
      ).toBe(false);

      // Reverse: incoming source addon placed onto existing target belt
      const rev = diagnoseMerge(beltOnly, addonOnly);
      expect(
        rev.some((d) => d.code === DiagnosticCode.COLLIDE),
        `reverse ${addonItem}: ${JSON.stringify(rev)}`,
      ).toBe(false);
    }
  });

  it("checks Splitter port exemption, PORT_OCCUPIED, and PORT_CONFLICT symmetrically in diagnoseMerge and diagnoseFactory", () => {
    const spPos = { x: 10, y: 0, z: 0 };
    const p0Pos = portGridAt(ItemId.Splitter, spPos, 0, 0);

    // 1. Aligned belt invading open port 0 -> exempt (no COLLIDE, no PORT_CONFLICT)
    const splitterOpen = createFactory();
    editFactory(splitterOpen, (d) => {
      d.buildings.add({
        itemId: ItemId.Splitter,
        layout: SplitterLayout.A,
        position: spPos,
        yaw: 0,
      });
    });
    const alignedBelt = createFactory();
    editFactory(alignedBelt, (d) => {
      const b0 = d.buildings.add({ itemId: ItemId.ConveyorBeltMkIII, position: p0Pos, yaw: 0 });
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: p0Pos.x, y: p0Pos.y + 1, z: 0 },
        yaw: 0,
      });
      d.buildings.connect(b0, b1);
    });
    expect(diagnoseMerge(alignedBelt, splitterOpen)).toEqual([]);

    // 2. Source splitter with port 0 already occupied over target belt -> PORT_OCCUPIED (not COLLIDE)
    const splitterOccupied = createFactory();
    editFactory(splitterOccupied, (d) => {
      const sp = d.buildings.add({
        itemId: ItemId.Splitter,
        layout: SplitterLayout.A,
        position: spPos,
        yaw: 0,
      });
      const occ = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: p0Pos.x, y: p0Pos.y + 1, z: 0 },
        yaw: 0,
      });
      d.buildings.connect(sp.ports[0]!, occ);
    });
    const occDiags = diagnoseMerge(alignedBelt, splitterOccupied);
    expect(occDiags.some((d) => d.code === DiagnosticCode.PORT_OCCUPIED)).toBe(true);
    expect(occDiags.some((d) => d.code === DiagnosticCode.COLLIDE)).toBe(false);

    // 3. Perpendicular belt invading port 0 -> PORT_CONFLICT in both reverse diagnoseMerge and single diagnoseFactory
    const perpBelt = createFactory();
    editFactory(perpBelt, (d) => {
      const b0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: p0Pos.x, y: p0Pos.y + 0.5, z: 0 },
        yaw: 90,
      });
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: p0Pos.x + 1, y: p0Pos.y + 0.5, z: 0 },
        yaw: 90,
      });
      d.buildings.connect(b0, b1);
    });
    const revConflict = diagnoseMerge(perpBelt, splitterOpen);
    expect(revConflict.some((d) => d.code === DiagnosticCode.PORT_CONFLICT)).toBe(true);
    expect(revConflict.some((d) => d.code === DiagnosticCode.COLLIDE)).toBe(false);

    const combined = createFactory();
    editFactory(combined, (d) => {
      d.buildings.add({
        itemId: ItemId.Splitter,
        layout: SplitterLayout.A,
        position: spPos,
        yaw: 0,
      });
      const b0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: p0Pos.x, y: p0Pos.y + 0.5, z: 0 },
        yaw: 90,
      });
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: p0Pos.x + 1, y: p0Pos.y + 0.5, z: 0 },
        yaw: 90,
      });
      d.buildings.connect(b0, b1);
    });
    const singleDiags = diagnoseFactory(combined);
    expect(singleDiags.some((d) => d.code === DiagnosticCode.PORT_CONFLICT)).toBe(true);
  });

  it("reverses belts across the 0/1000 longitude seam without 180-degree yaw flips", () => {
    const factory = createFactory();
    const ids: number[] = [];
    editFactory(factory, (d) => {
      const b0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 999, y: 0, z: 0 },
        yaw: 90,
      });
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 0, z: 0 },
        yaw: 90,
      });
      const b2 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 1, y: 0, z: 0 },
        yaw: 90,
      });
      d.buildings.connect(b0, b1);
      d.buildings.connect(b1, b2);
      ids.push(b0.id, b1.id, b2.id);
    });

    editFactory(factory, (d) => {
      const head = d.buildings.get(ids[0]!);
      if (head?.kind === BuildingKind.ConveyorBelt) {
        d.buildings.reverse(head);
      }
    });

    const b1 = factory.buildings.get(ids[1]!);
    const b2 = factory.buildings.get(ids[2]!);
    expect(b1?.kind === BuildingKind.ConveyorBelt && b1.yaw).toBe(270);
    expect(b2?.kind === BuildingKind.ConveyorBelt && b2.yaw).toBe(270);
  });

  it("evicts VIEW_READ_HANDLE_CACHE entries on undo/redo and filtered views, and wraps slotGen past 0", () => {
    const factory = createFactory();
    const history = createHistory(factory);
    let addedId = 0;

    editFactory(factory, (d) => {
      addedId = d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 0, z: 0 } }).id;
    });

    const roi = filterFactory(factory, [addedId]);
    expect(factory.buildings.get(addedId)?.id).toBe(addedId);
    expect(roi.buildings.get(addedId)?.id).toBe(addedId);
    expect(roi.buildings.size).toBe(1);

    const rootCache = VIEW_READ_HANDLE_CACHE.get(requireFactoryViewBinding(factory));
    const roiCache = VIEW_READ_HANDLE_CACHE.get(requireFactoryViewBinding(roi));
    expect(rootCache?.has(addedId)).toBe(true);
    expect(roiCache?.has(addedId)).toBe(true);

    history.undo();
    expect(rootCache?.has(addedId)).toBe(false);
    expect(roiCache?.has(addedId)).toBe(false);
    expect(roi.buildings.size).toBe(0);

    history.redo();
    expect(roi.buildings.size).toBe(1);

    // Wrap-around protection for Uint32 slotGen
    const store = requireFactoryStore(factory);
    store.nextGen = 0xffffffff;
    expect(allocateNextGen(store)).toBe(0xffffffff);
    expect(allocateNextGen(store)).toBe(1);
    expect(allocateNextGen(store)).toBe(2);
    history.dispose();
  });

  it("matches cold diagnoseFactory identically after incremental local edits, undo, and redo", () => {
    const factory = createFactory();
    const history = createHistory(factory);
    const seedIds: number[] = [];

    editFactory(factory, (d) => {
      for (let i = 0; i < 1200; i += 1) {
        const x = (i % 60) * 4;
        const y = -40 + Math.floor(i / 60) * 4;
        const item =
          i % 15 === 0
            ? ItemId.TeslaTower
            : i % 25 === 0
              ? ItemId.EMRailEjector
              : i % 2 === 0
                ? ItemId.ConveyorBeltMkIII
                : ItemId.AssemblingMachineMkI;
        seedIds.push(d.buildings.add({ itemId: item, position: { x, y, z: 0 } }).id);
      }
    });

    const assertMatchesCold = (label: string): void => {
      const inc = normalizeDiagnostics(diagnoseFactory(factory));
      const cold = normalizeDiagnostics(diagnoseFactory(cloneFactory(factory)));
      expect(inc, label).toEqual(cold);
    };

    assertMatchesCold("initial");

    // 1. Add colliding assembler + close tesla tower
    editFactory(factory, (d) => {
      d.buildings.add({ itemId: ItemId.AssemblingMachineMkI, position: { x: 4, y: -40, z: 0 } });
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 1, y: -40, z: 0 } });
    });
    assertMatchesCold("after colliding add");

    // 2. Replace one building with floating out-of-bounds tower
    editFactory(factory, (d) => {
      const b = d.buildings.get(seedIds[10]!);
      if (b) d.buildings.remove(b);
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 100, y: 248, z: 4 } });
    });
    assertMatchesCold("after move out of bounds");

    // 3. Remove a building
    editFactory(factory, (d) => {
      const b = d.buildings.get(seedIds[15]!);
      if (b) d.buildings.remove(b);
    });
    assertMatchesCold("after remove");

    // 4. Undo / redo steps
    history.undo();
    assertMatchesCold("after undo 1");
    history.undo();
    assertMatchesCold("after undo 2");
    history.undo();
    assertMatchesCold("after undo 3");
    history.redo();
    assertMatchesCold("after redo 1");
    history.dispose();
  });

  it("allows adding every building kind and connecting/signaling belts after decoding an empty or isolated-belt snapshot", () => {
    const emptyDecoded = decodeFactory(encodeFactory(createFactory()));
    const oneItemPerKind = new Map<BuildingKind, keyof typeof BUILDING_SPECS>();
    for (const spec of Object.values(BUILDING_SPECS)) {
      if (!oneItemPerKind.has(spec.kind)) {
        oneItemPerKind.set(spec.kind, spec.itemId);
      }
    }
    expect(oneItemPerKind.size).toBe(48);

    editFactory(emptyDecoded, (d) => {
      let i = 0;
      for (const itemId of oneItemPerKind.values()) {
        const pos = { x: (i % 10) * 10, y: Math.floor(i / 10) * 10, z: 0 };
        if (BUILDING_SPECS[itemId].kind === BuildingKind.Sorter) {
          d.buildings.add({
            itemId,
            input: { position: pos, rotation: { x: 0, y: 0, z: 0, w: 1 } },
            output: {
              position: { x: pos.x + 1, y: pos.y, z: 0 },
              rotation: { x: 0, y: 0, z: 0, w: 1 },
            },
          } as Parameters<typeof d.buildings.add>[0]);
        } else if (BUILDING_SPECS[itemId].kind === BuildingKind.Splitter) {
          d.buildings.add({
            itemId,
            layout: SplitterLayout.A,
            position: pos,
          } as Parameters<typeof d.buildings.add>[0]);
        } else {
          d.buildings.add({ itemId, position: pos } as Parameters<typeof d.buildings.add>[0]);
        }
        i += 1;
      }
    });
    expect(emptyDecoded.buildings.size).toBe(48);

    const isolated = createFactory();
    const beltIds: number[] = [];
    editFactory(isolated, (d) => {
      const b0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 0, z: 0 },
      });
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 1, z: 0 },
      });
      beltIds.push(b0.id, b1.id);
    });
    const isoDecoded = decodeFactory(encodeFactory(isolated));
    editFactory(isoDecoded, (d) => {
      const b0 = d.buildings.get(beltIds[0]!);
      const b1 = d.buildings.get(beltIds[1]!);
      if (b0?.kind === BuildingKind.ConveyorBelt && b1?.kind === BuildingKind.ConveyorBelt) {
        d.buildings.connect(b0, b1);
        b0.signal = { iconId: SignalIconId.IronIngot, number: 42 };
      }
    });
    const checkBelt = isoDecoded.buildings.get(beltIds[0]!);
    expect(checkBelt?.kind).toBe(BuildingKind.ConveyorBelt);
    if (checkBelt?.kind === BuildingKind.ConveyorBelt) {
      expect(checkBelt.outputBelt?.id).toBe(beltIds[1]);
      expect(checkBelt.signal?.iconId).toBe(SignalIconId.IronIngot);
    }
  });

  it("keeps incremental BELT_OVERLAP closed when neighbor belts lie outside the 1.5m local radius", () => {
    const factory = createFactory();
    let probeId = 0;
    editFactory(factory, (d) => {
      for (let i = 0; i < 1030; i += 1) {
        d.buildings.add({
          itemId: ItemId.AssemblingMachineMkI,
          position: { x: (i % 50) * 6, y: -40 + Math.floor(i / 50) * 4, z: 0 },
        });
      }
      // Chain whose next node pulls representative centroid away from probe belt.
      const a0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 400, y: 0, z: 0 },
        yaw: 0,
      });
      const a1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 400, y: 1.5, z: 0 },
        yaw: 0,
      });
      d.buildings.connect(a0, a1);
      const probe = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 400, y: 0.14, z: 0 },
        yaw: 0,
      });
      probeId = probe.id;
    });

    const coldBefore = normalizeDiagnostics(diagnoseFactory(cloneFactory(factory)));
    expect(normalizeDiagnostics(diagnoseFactory(factory))).toEqual(coldBefore);

    // Trigger incremental update by replacing the probe belt.
    editFactory(factory, (d) => {
      const old = d.buildings.get(probeId);
      if (old) d.buildings.remove(old);
      d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 400, y: 0.14, z: 0 },
        yaw: 0,
      });
    });

    const incr = normalizeDiagnostics(diagnoseFactory(factory));
    const coldAfter = normalizeDiagnostics(diagnoseFactory(cloneFactory(factory)));
    expect(incr).toEqual(coldAfter);
  });

  it("reports source-internal BELT_OVERLAP for all rotation yaws and never duplicates on east-west shifts", () => {
    const overlapSrc = createFactory();
    editFactory(overlapSrc, (d) => {
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkIII, position: { x: 0, y: 0, z: 0 }, yaw: 0 });
      d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 0.05, z: 0 },
        yaw: 0,
      });
    });
    expect(diagnoseFactory(overlapSrc).some((d) => d.code === DiagnosticCode.BELT_OVERLAP)).toBe(
      true,
    );

    const empty = createFactory();
    for (const yaw of [0, 90, 180, 270] as const) {
      const diags = diagnoseMerge(empty, overlapSrc, { yaw });
      const count = diags.filter((d) => d.code === DiagnosticCode.BELT_OVERLAP).length;
      expect(count, `yaw=${yaw}`).toBe(1);
    }

    const nonEmptyTarget = createFactory();
    editFactory(nonEmptyTarget, (d) => {
      d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 12, y: 0, z: 0 },
        yaw: 0,
      });
    });
    const shiftDiags = diagnoseMerge(nonEmptyTarget, overlapSrc, {
      origin: { x: 0, y: 0, z: 0 },
      anchor: { x: 10, y: 0, z: 0 },
      yaw: 0,
    });
    const shiftOverlaps = shiftDiags.filter((d) => d.code === DiagnosticCode.BELT_OVERLAP);
    expect(shiftOverlaps).toHaveLength(1);
  });

  it("matches BELT_OVERLAP on T-junction multi-input belts between diagnoseFactory and diagnoseMerge and transforms inDir on yaw=90", () => {
    const target = createFactory();
    const source = createFactory();
    editFactory(target, (d) => {
      const left = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: -1, y: 0, z: 0 },
        yaw: 90,
      });
      const right = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 1, y: 0, z: 0 },
        yaw: 270,
      });
      const mid = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 0, z: 0 },
        yaw: 0,
      });
      const out = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 1, z: 0 },
        yaw: 0,
      });
      d.buildings.connect(left, mid);
      d.buildings.connect(right, mid);
      d.buildings.connect(mid, out);
    });
    editFactory(source, (d) => {
      d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 0.1, z: 0 },
        yaw: 0,
      });
    });

    const mergeOverlap = diagnoseMerge(target, source).some(
      (d) => d.code === DiagnosticCode.BELT_OVERLAP,
    );
    const merged = cloneFactory(target);
    editFactory(merged, (d) => {
      d.merge(source);
    });
    const singleOverlap = diagnoseFactory(merged).some(
      (d) => d.code === DiagnosticCode.BELT_OVERLAP,
    );
    expect(mergeOverlap).toBe(singleOverlap);

    // Forward merge with yaw=90 verifying transformed inDir aligns with Splitter port 0.
    const spPos = { x: 20, y: 0, z: 0 };
    const p0Pos = portGridAt(ItemId.Splitter, spPos, 0, 0);
    const spTarget = createFactory();
    editFactory(spTarget, (d) => {
      d.buildings.add({
        itemId: ItemId.Splitter,
        layout: SplitterLayout.A,
        position: spPos,
        yaw: 0,
      });
    });
    // Source belt runs east-west (yaw=90); after rotating by yaw=90 it runs north-south into port 0.
    const beltSrc = createFactory();
    editFactory(beltSrc, (d) => {
      const prev = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: -1, y: 0, z: 0 },
        yaw: 90,
      });
      const head = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 0, z: 0 },
        yaw: 90,
      });
      d.buildings.connect(prev, head);
    });
    const rotatedMerge = diagnoseMerge(spTarget, beltSrc, {
      origin: { x: 0, y: 0, z: 0 },
      anchor: { x: p0Pos.x, y: p0Pos.y + 0.5, z: 0 },
      yaw: 90,
    });
    expect(rotatedMerge.some((d) => d.code === DiagnosticCode.PORT_CONFLICT)).toBe(false);
    expect(rotatedMerge.some((d) => d.code === DiagnosticCode.COLLIDE)).toBe(false);
  });

  it("matches EXCEEDED_MAXIMUM refs strictly between incremental and cold diagnostics after swap-remove", () => {
    const factory = createFactory();
    const shieldIds: number[] = [];
    editFactory(factory, (d) => {
      for (let i = 0; i < 943; i += 1) {
        d.buildings.add({
          itemId: ItemId.AssemblingMachineMkI,
          position: { x: (i % 50) * 6, y: -60 + Math.floor(i / 50) * 4, z: 0 },
        });
      }
      for (let i = 0; i < 82; i += 1) {
        const s = d.buildings.add({
          itemId: ItemId.PlanetaryShieldGenerator,
          position: { x: (i % 20) * 40, y: 10 + Math.floor(i / 20) * 35, z: 0 },
        });
        shieldIds.push(s.id);
      }
    });
    diagnoseFactory(factory);
    editFactory(factory, (d) => {
      const s = d.buildings.get(shieldIds[10]!);
      if (s) d.buildings.remove(s);
    });
    const incrExceeded = diagnoseFactory(factory).filter(
      (d) => d.code === DiagnosticCode.EXCEEDED_MAXIMUM,
    );
    const coldExceeded = diagnoseFactory(cloneFactory(factory)).filter(
      (d) => d.code === DiagnosticCode.EXCEEDED_MAXIMUM,
    );
    expect(incrExceeded).toEqual(coldExceeded);
  });

  it("enforces History maxBytes budget across undo and redo cycles", () => {
    const factory = createFactory();
    const history = createHistory(factory, { maxBytes: 1000 });
    for (let i = 0; i < 17; i += 1) {
      editFactory(factory, (d) => {
        d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: i * 10, y: 0, z: 0 } });
      });
    }
    expect(history.byteLength).toBeLessThanOrEqual(1000);
    while (history.undo()) {
      expect(history.byteLength).toBeLessThanOrEqual(1000);
    }
    while (history.redo()) {
      expect(history.byteLength).toBeLessThanOrEqual(1000);
    }
    history.dispose();
  });

  it("round-trips a single-area non-equatorial yaw=90 vertical belt idempotently", () => {
    const factory = createFactory();
    editFactory(factory, (d) => {
      const b0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 10, y: 100, z: 0 },
        yaw: 90,
      });
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 10, y: 100, z: 1 },
        yaw: 90,
      });
      d.buildings.connect(b0, b1);
    });
    const bp1 = factoryToBlueprint(factory);
    const rt1 = blueprintToFactory(bp1);
    const bp2 = factoryToBlueprint(rt1);
    const rt2 = blueprintToFactory(bp2);
    // Relative vertical micro-slope offsets remain within 1e-4 across round-trips (no double-taper).
    const rel = (bp: typeof bp1) =>
      bp.buildings.map((b) => [
        Number((b.localOffsetX - bp.buildings[1]!.localOffsetX).toFixed(4)),
        Number((b.localOffsetY - bp.buildings[1]!.localOffsetY).toFixed(4)),
        b.localOffsetZ,
      ]);
    expect(rel(bp2)).toEqual(rel(bp1));
    expect(
      [...rt2.buildings].map((b) => (b.kind === BuildingKind.ConveyorBelt ? b.position.z : null)),
    ).toEqual(
      [...rt1.buildings].map((b) => (b.kind === BuildingKind.ConveyorBelt ? b.position.z : null)),
    );
  });

  it("handles small filtered ROI diagnostics without failing on large factories", () => {
    const factory = createFactory();
    const asmIds: number[] = [];
    editFactory(factory, (d) => {
      for (let i = 0; i < 2000; i += 1) {
        const a = d.buildings.add({
          itemId: ItemId.AssemblingMachineMkI,
          position: { x: (i % 50) * 6, y: -40 + Math.floor(i / 50) * 4, z: 0 },
        });
        if (asmIds.length < 2) asmIds.push(a.id);
      }
    });
    const roi = filterFactory(factory, asmIds);
    expect(diagnoseFactory(roi)).toEqual([]);
  });

  it("matches filtered-view sorter collisions with cloned subsets across both sparse-ROI and BVH paths", () => {
    const buildTwoSortersFacing = (paddingCount: number) => {
      const f = createFactory();
      let s1Id = 0;
      let s2Id = 0;
      editFactory(f, (d) => {
        const a1 = d.buildings.add({
          itemId: ItemId.AssemblingMachineMkI,
          position: { x: 0, y: 0, z: 0 },
          yaw: 0,
        });
        const a2 = d.buildings.add({
          itemId: ItemId.AssemblingMachineMkI,
          position: { x: 0, y: 2.2, z: 0 },
          yaw: 0,
        });
        const slots = BUILDING_SPECS[ItemId.AssemblingMachineMkI].slotPoses;
        const p1 = computeSphericalSlotGrid({ x: 0, y: 0, z: 0 }, 0, slots[1]!.position);
        const p2 = computeSphericalSlotGrid({ x: 0, y: 2.2, z: 0 }, 0, slots[7]!.position);
        const idq = { x: 0, y: 0, z: 0, w: 1 };
        const s1 = d.buildings.add({
          itemId: ItemId.SorterMkI,
          input: { position: p1, rotation: idq },
          output: { position: { x: p1.x, y: p1.y - 1.0, z: 0 }, rotation: idq },
        });
        const s2 = d.buildings.add({
          itemId: ItemId.SorterMkI,
          input: { position: p2, rotation: idq },
          output: { position: { x: p2.x, y: p2.y + 1.0, z: 0 }, rotation: idq },
        });
        d.buildings.connect(a1.slots[1]!, s1);
        d.buildings.connect(a2.slots[7]!, s2);
        s1Id = s1.id;
        s2Id = s2.id;
        for (let i = 0; i < paddingCount; i += 1) {
          d.buildings.add({
            itemId: ItemId.AssemblingMachineMkI,
            position: { x: 20 + (i % 20) * 6, y: Math.floor(i / 20) * 6, z: 0 },
          });
        }
      });
      return { f, s1Id, s2Id };
    };

    // 1. BVH path (2 out of 4 buildings -> >= 1/8 of store.count)
    const dense = buildTwoSortersFacing(0);
    expect(
      diagnoseFactory(dense.f).some(
        (d) =>
          d.code === DiagnosticCode.COLLIDE &&
          d.refs.every((r) => r.buildingId === dense.s1Id || r.buildingId === dense.s2Id),
      ),
    ).toBe(false);
    const denseView = filterFactory(dense.f, [dense.s1Id, dense.s2Id]);
    const denseFiltered = normalizeDiagnostics(diagnoseFactory(denseView));
    const denseCloned = normalizeDiagnostics(diagnoseFactory(cloneFactory(denseView)));
    expect(denseFiltered).toEqual(denseCloned);
    expect(denseFiltered.some((s) => s.startsWith("COLLIDE["))).toBe(true);

    // 2. Sparse-ROI path (2 out of 44 buildings -> < 1/8 of store.count)
    const sparse = buildTwoSortersFacing(40);
    const sparseView = filterFactory(sparse.f, [sparse.s1Id, sparse.s2Id]);
    const sparseFiltered = normalizeDiagnostics(diagnoseFactory(sparseView));
    const sparseCloned = normalizeDiagnostics(diagnoseFactory(cloneFactory(sparseView)));
    expect(sparseFiltered).toEqual(sparseCloned);
    expect(sparseFiltered.some((s) => s.startsWith("COLLIDE["))).toBe(true);

    // 3. diagnoseMerge against filtered target sorter whose host is excluded
    const singleSorterSrc = createFactory();
    editFactory(singleSorterSrc, (d) => {
      const p1 = computeSphericalSlotGrid(
        { x: 0, y: 0, z: 0 },
        0,
        BUILDING_SPECS[ItemId.AssemblingMachineMkI].slotPoses[1]!.position,
      );
      d.buildings.add({
        itemId: ItemId.SorterMkI,
        input: {
          position: { x: p1.x, y: p1.y + 0.15, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
        },
        output: {
          position: { x: p1.x, y: p1.y + 1.15, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
        },
      });
    });
    const mergeDiags = diagnoseMerge(denseView, singleSorterSrc);
    expect(mergeDiags.some((d) => d.code === DiagnosticCode.COLLIDE)).toBe(true);
  });

  it("evaluates small filtered diagnoseMerge targets in O(k) matching cloned targets", () => {
    const bigTarget = createFactory();
    let targetAsmId = 0;
    let targetEjId = 0;
    editFactory(bigTarget, (d) => {
      for (let i = 0; i < 20_000; i += 1) {
        d.buildings.add({
          itemId: ItemId.AssemblingMachineMkI,
          position: { x: (i % 200) * 4, y: -120 + Math.floor(i / 200) * 4, z: 0 },
        });
      }
      const kept = d.buildings.add({
        itemId: ItemId.InterstellarLogisticsStation,
        position: { x: 500, y: 120, z: 0 },
      });
      targetAsmId = kept.id;
      const ej = d.buildings.add({
        itemId: ItemId.EMRailEjector,
        position: { x: 540, y: 120, z: 0 },
      });
      targetEjId = ej.id;
    });

    const filteredTarget = filterFactory(bigTarget, [targetAsmId, targetEjId]);
    const clonedTarget = cloneFactory(filteredTarget);

    // Source triggers both STATION_TOO_CLOSE (against ILS) and EJECTOR_BLOCKED (against Ejector)
    const src = createFactory();
    editFactory(src, (d) => {
      d.buildings.add({
        itemId: ItemId.PlanetaryLogisticsStation,
        position: { x: 502, y: 120, z: 0 },
      });
      d.buildings.add({
        itemId: ItemId.InterstellarLogisticsStation,
        position: { x: 542, y: 120, z: 0 },
      });
    });

    const t0 = performance.now();
    const sparseRes = diagnoseMerge(filteredTarget, src);
    const sparseMs = performance.now() - t0;
    const clonedRes = diagnoseMerge(clonedTarget, src);

    expect(sparseRes).toEqual(clonedRes);
    expect(sparseRes.some((d) => d.code === DiagnosticCode.STATION_TOO_CLOSE)).toBe(true);
    expect(sparseRes.some((d) => d.code === DiagnosticCode.EJECTOR_BLOCKED)).toBe(true);
    expect(sparseMs).toBeLessThan(20);

    // Empty filtered target fast exit
    const emptyFiltered = filterFactory(bigTarget, []);
    expect(diagnoseMerge(emptyFiltered, src)).toEqual(diagnoseMerge(createFactory(), src));
  });

  it("exports a 130,000-building single-zone equatorial factory without stack overflow", () => {
    const f = createFactory();
    editFactory(f, (d) => {
      for (let i = 0; i < 130_000; i += 1) {
        const x = i % 1000;
        const y = Math.floor(i / 1000) - 65;
        d.buildings.add({
          itemId: ItemId.ConveyorBeltMkI,
          position: { x, y, z: 0 },
          yaw: 90,
        });
      }
    });
    const bp = factoryToBlueprint(f);
    expect(bp.areas).toHaveLength(1);
    expect(bp.buildings).toHaveLength(130_000);
  });

  it("keeps BVH diagnostics valid across non-geometric recipe updates and emits deterministic ordering regardless of edit order", () => {
    const f1 = createFactory();
    let a1 = 0;
    editFactory(f1, (d) => {
      // Pad past the 1,024-building incremental diagnostic threshold.
      for (let i = 0; i < 1024; i += 1) {
        d.buildings.add({
          itemId: ItemId.ConveyorBeltMkI,
          position: { x: i % 100, y: Math.floor(i / 100) + 10, z: 0 },
          yaw: 90,
        });
      }
      a1 = d.buildings.add({
        itemId: ItemId.AssemblingMachineMkI,
        position: { x: 0, y: 0, z: 0 },
      }).id;
      d.buildings.add({
        itemId: ItemId.AssemblingMachineMkI,
        position: { x: 1, y: 0, z: 0 },
      });
    });
    // Warm incremental diagnostic state.
    const diagsBefore = diagnoseFactory(f1);
    expect(diagsBefore.some((d) => d.code === DiagnosticCode.COLLIDE)).toBe(true);

    // Non-geometric update (recipeId change) hits BVH fat-AABB skip path.
    editFactory(f1, (d) => {
      const b = d.buildings.get(a1);
      if (b && "recipeId" in b) {
        b.recipeId = 5; // Gear (valid AssemblingMachine recipe)
      }
    });
    const incAfter = diagnoseFactory(f1);
    const coldAfter = diagnoseFactory(cloneFactory(f1));
    expect(incAfter).toEqual(coldAfter);

    // Different edit order produces strictly identical ordered symmetric pair refs.
    const f2 = createFactory();
    editFactory(f2, (d) => {
      for (let i = 0; i < 1024; i += 1) {
        d.buildings.add({
          itemId: ItemId.ConveyorBeltMkI,
          position: { x: i % 100, y: Math.floor(i / 100) + 10, z: 0 },
          yaw: 90,
        });
      }
      d.buildings.add({
        itemId: ItemId.AssemblingMachineMkI,
        position: { x: 1, y: 0, z: 0 },
      });
      d.buildings.add({
        itemId: ItemId.AssemblingMachineMkI,
        position: { x: 0, y: 0, z: 0 },
      });
    });
    const diags2 = diagnoseFactory(f2);
    for (const d of diags2) {
      if (d.code === DiagnosticCode.COLLIDE) {
        expect(d.refs[0]!.buildingId).toBeLessThanOrEqual(d.refs[1]!.buildingId);
      }
    }
    expect(diags2).toEqual(diagnoseFactory(cloneFactory(f2)));
  });
});
