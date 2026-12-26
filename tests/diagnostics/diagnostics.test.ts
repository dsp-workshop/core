import {
  BuildingKind,
  cloneFactory,
  createFactory,
  createHistory,
  DiagnosticCode,
  diagnoseFactory,
  diagnoseMerge,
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
import { BUILDING_SPECS } from "../../src/catalog.js";
import { computeSphericalSlotGrid } from "../../src/math/planet.js";
import {
  eulerYawPitchTiltToQuat,
  toGrid,
  transformVec3ByQuat,
  vec3Add,
  yawQuaternion,
} from "../../src/math/vec3.js";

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

function portWorldPos(
  itemId: keyof typeof BUILDING_SPECS,
  pos: { x: number; y: number; z: number },
  yaw: number,
  index: number,
) {
  const local = BUILDING_SPECS[itemId].portPoses[index];
  if (local === undefined) throw new Error(`Missing port ${index}`);
  return computeSphericalSlotGrid(pos, yaw, local.position);
}

describe("Diagnostics: diagnoseFactory, diagnoseMerge, ROI views, and incremental BVH sync", () => {
  it("reports single-factory spatial, height, ground, stack, port, belt, and sorter diagnostics", () => {
    const factory = createFactory();
    let elevatedAsmId = 0;
    let outOfHeightId = 0;
    let collideAsmA = 0;
    let collideAsmB = 0;
    let closeSorterId = 0;
    let farSorterId = 0;
    let skewSorterId = 0;
    let overflowTankTopId = 0;
    let stackTankIds: number[] = [];

    editFactory(factory, (d) => {
      // 1. NEED_GROUND: elevated assembling machine without support
      elevatedAsmId = d.buildings.add({
        itemId: ItemId.AssemblingMachineMkI,
        position: { x: 0, y: 0, z: 3 },
      }).id;

      // 2. OUT_OF_HEIGHT: building above max build altitude
      outOfHeightId = d.buildings.add({
        itemId: ItemId.TeslaTower,
        position: { x: 10, y: 0, z: 60 },
      }).id;

      // 3. COLLIDE: two overlapping assembling machines
      collideAsmA = d.buildings.add({
        itemId: ItemId.AssemblingMachineMkI,
        position: { x: 20, y: 0, z: 0 },
      }).id;
      collideAsmB = d.buildings.add({
        itemId: ItemId.AssemblingMachineMkI,
        position: { x: 21, y: 0, z: 0 },
      }).id;

      // 4. BELT_OVERLAP: two near-parallel same-tier belts inside native hash_one/hash_two bucket (0.10 m < 0.20 m)
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 35, y: 0, z: 0 } });
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 35.08, y: 0, z: 0 } });

      // 5. STACK_LIMIT: 9 StorageTanks stacked (> 8)
      const tankIds: number[] = [];
      for (let i = 0; i < 9; i += 1) {
        const t = d.buildings.add({
          itemId: ItemId.StorageTank,
          position: { x: 50, y: 0, z: i * 3 },
        });
        tankIds.push(t.id);
        if (i > 0 && i < 8) {
          const prev = d.buildings.get(tankIds[i - 1] ?? 0);
          if (prev?.kind === BuildingKind.StorageTank) {
            d.buildings.stack(t, prev);
          }
        }
      }
      // Make 9th tank reference 8th stack depth via another factory or direct unstacked height check:
      // Note: draft.buildings.stack enforces <= 8 on edit, so verify STACK_LIMIT via diagnoseMerge stacking onto an 8-high stack!
      overflowTankTopId = tankIds[7] ?? 0;
      d.buildings.remove(tankIds[8] ?? 0);
      stackTankIds = tankIds.slice(0, 8);

      // 6. Sorter geometry issues: SORTER_TOO_CLOSE, SORTER_TOO_FAR, SORTER_TOO_SKEW, SORTER_BELT_TOO_FAR
      const identity = { x: 0, y: 0, z: 0, w: 1 } as const;
      closeSorterId = d.buildings.add({
        itemId: ItemId.SorterMkI,
        input: { position: { x: 70, y: 0, z: 0 }, rotation: identity },
        output: { position: { x: 70.2, y: 0, z: 0 }, rotation: identity },
      }).id;
      farSorterId = d.buildings.add({
        itemId: ItemId.SorterMkI,
        input: { position: { x: 80, y: 0, z: 0 }, rotation: identity },
        output: { position: { x: 88, y: 0, z: 0 }, rotation: identity },
      }).id;
      skewSorterId = d.buildings.add({
        itemId: ItemId.SorterMkI,
        input: { position: { x: 100, y: 0, z: 0 }, rotation: eulerYawPitchTiltToQuat(0, 0, 0) },
        output: { position: { x: 101, y: 0, z: 0 }, rotation: eulerYawPitchTiltToQuat(45, 0, 0) },
      }).id;
    });

    const diags = diagnoseFactory(factory);
    const codes = new Set(diags.map((d) => d.code));

    expect(codes.has(DiagnosticCode.NEED_GROUND)).toBe(true);
    expect(codes.has(DiagnosticCode.OUT_OF_HEIGHT)).toBe(true);
    expect(codes.has(DiagnosticCode.COLLIDE)).toBe(true);
    expect(codes.has(DiagnosticCode.BELT_OVERLAP)).toBe(true);
    expect(codes.has(DiagnosticCode.SORTER_TOO_CLOSE)).toBe(true);
    expect(codes.has(DiagnosticCode.SORTER_TOO_FAR)).toBe(true);
    expect(codes.has(DiagnosticCode.SORTER_TOO_SKEW)).toBe(true);

    // Check specific refs
    expect(
      diags.some(
        (d) =>
          d.code === DiagnosticCode.NEED_GROUND &&
          d.refs.some((r) => r.kind === "building" && r.buildingId === elevatedAsmId),
      ),
    ).toBe(true);
    expect(
      diags.some(
        (d) =>
          d.code === DiagnosticCode.OUT_OF_HEIGHT &&
          d.refs.some((r) => r.kind === "building" && r.buildingId === outOfHeightId),
      ),
    ).toBe(true);
    expect(
      diags.some(
        (d) =>
          d.code === DiagnosticCode.COLLIDE &&
          d.refs.some((r) => r.kind === "building" && r.buildingId === collideAsmA) &&
          d.refs.some((r) => r.kind === "building" && r.buildingId === collideAsmB),
      ),
    ).toBe(true);
    expect(
      diags.some(
        (d) =>
          d.code === DiagnosticCode.SORTER_TOO_CLOSE && d.refs[0]?.buildingId === closeSorterId,
      ),
    ).toBe(true);
    expect(
      diags.some(
        (d) => d.code === DiagnosticCode.SORTER_TOO_FAR && d.refs[0]?.buildingId === farSorterId,
      ),
    ).toBe(true);
    expect(
      diags.some(
        (d) => d.code === DiagnosticCode.SORTER_TOO_SKEW && d.refs[0]?.buildingId === skewSorterId,
      ),
    ).toBe(true);

    // Filtered ROI view containing all 8 stacked tanks returns empty diagnostics; isolating only the top tank masks its support and reports NEED_GROUND
    const cleanView = filterFactory(factory, stackTankIds);
    expect(diagnoseFactory(cleanView)).toEqual([]);
    expect(diagnoseFactory(filterFactory(factory, [overflowTankTopId])).map((d) => d.code)).toEqual(
      [DiagnosticCode.NEED_GROUND],
    );

    // STACK_LIMIT & SLOT_OCCUPIED via diagnoseMerge
    const singleTankSource = createFactory();
    editFactory(singleTankSource, (d) => {
      d.buildings.add({ itemId: ItemId.StorageTank, position: { x: 0, y: 0, z: 0 } });
    });
    const overflowTankTop = factory.buildings.get(overflowTankTopId);
    const tankBaseZ =
      overflowTankTop?.kind === BuildingKind.StorageTank ? overflowTankTop.position.z : 21;
    const stackLimitDiags = diagnoseMerge(factory, singleTankSource, {
      anchor: { x: 50, y: 0, z: tankBaseZ + 3 },
    });
    expect(stackLimitDiags.some((d) => d.code === DiagnosticCode.STACK_LIMIT)).toBe(true);

    // SORTER_BELT_TOO_FAR: uses true 3D spherical distance at high latitude (y = 140, stepX = 5/3)
    const highLatSource = createFactory();
    editFactory(highLatSource, (d) => {
      const b = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 140, z: 0 },
      });
      const rotX = eulerYawPitchTiltToQuat(90, 0, 0);
      const s = d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 2.0, y: 140, z: 0 }, rotation: rotX },
        output: { position: { x: 3.0, y: 140, z: 0 }, rotation: rotX },
      });
      d.buildings.connect(b, s);
    });
    // At y = 140 (50.4°), 2.0 equatorial angle grids ≈ 1.60 m -> squared dist 2.57 <= 5 -> valid.
    expect(
      diagnoseFactory(highLatSource).some((d) => d.code === DiagnosticCode.SORTER_BELT_TOO_FAR),
    ).toBe(false);
    // Moving a Band-0 1.7-grid link (valid at equator, 2.13 m) to Band 2 south edge (y = 131, scaleX = 1.133) stretches it past sqrt(5) m.
    const eqTightSorter = createFactory();
    editFactory(eqTightSorter, (d) => {
      const b = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 0, z: 0 },
      });
      const rotX = eulerYawPitchTiltToQuat(90, 0, 0);
      const s = d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 1.7, y: 0, z: 0 }, rotation: rotX },
        output: { position: { x: 2.7, y: 0, z: 0 }, rotation: rotX },
      });
      d.buildings.connect(b, s);
    });
    expect(
      diagnoseMerge(createFactory(), eqTightSorter, {
        origin: { x: 0, y: 0, z: 0 },
        anchor: { x: 0, y: 131, z: 0 },
      }).some((d) => d.code === DiagnosticCode.SORTER_BELT_TOO_FAR),
    ).toBe(true);
  });

  it("reports cross-factory SLOT_OCCUPIED, BELT_OVERLAP, COLLIDE, stacked support, transformed merge, and ROI masking in diagnoseMerge", () => {
    const target = createFactory();
    const source = createFactory();

    const asmPos = { x: 0, y: 0, z: 0 };
    const slot0Pos = slotWorldPos(ItemId.AssemblingMachineMkI, asmPos, 0, 0);

    let targetAsmId = 0;
    let targetDepotBaseId = 0;
    let targetBeltId = 0;
    let sourceSorterId = 0;
    let sourceDepotId = 0;
    let sourceBeltId = 0;

    editFactory(target, (d) => {
      const asm = d.buildings.add({ itemId: ItemId.AssemblingMachineMkI, position: asmPos });
      const b = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 0, y: -3, z: 0 },
      });
      const s = d.buildings.add({
        itemId: ItemId.SorterMkI,
        input: { position: { x: 0, y: -3, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        output: { position: slot0Pos, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      });
      d.buildings.connect(b, s);
      const slot0 = asm.slots[0];
      if (!slot0) throw new Error("Expected slot 0");
      d.buildings.connect(s, slot0);

      const depot = d.buildings.add({ itemId: ItemId.DepotMkI, position: { x: 10, y: 0, z: 0 } });
      const belt = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkII,
        position: { x: 20, y: 0, z: 0 },
      });

      targetAsmId = asm.id;
      targetDepotBaseId = depot.id;
      targetBeltId = belt.id;
    });

    editFactory(source, (d) => {
      // Sorter targeting already-occupied slot 0 of target assembler -> SLOT_OCCUPIED
      sourceSorterId = d.buildings.add({
        itemId: ItemId.SorterMkI,
        input: { position: { x: 0, y: -2, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        output: { position: slot0Pos, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      }).id;
      // Elevated DepotMkI at (10, 0, 2) -> cleanly stacks onto target DepotMkI (no NEED_GROUND!)
      sourceDepotId = d.buildings.add({
        itemId: ItemId.DepotMkI,
        position: { x: 10, y: 0, z: 2 },
      }).id;
      // Near-parallel belt at (20.08, 0, 0) -> cross-factory BELT_OVERLAP (0.10 m < 0.20 m)
      sourceBeltId = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkII,
        position: { x: 20.08, y: 0, z: 0 },
      }).id;
    });

    const mergeDiags = diagnoseMerge(target, source);
    expect(
      mergeDiags.some(
        (d) =>
          d.code === DiagnosticCode.SLOT_OCCUPIED &&
          d.source.some((r) => r.kind === "building" && r.buildingId === sourceSorterId) &&
          d.target.some(
            (r) => r.kind === "slot" && r.buildingId === targetAsmId && r.slotIndex === 0,
          ),
      ),
    ).toBe(true);
    expect(
      mergeDiags.some(
        (d) =>
          d.code === DiagnosticCode.BELT_OVERLAP &&
          d.source.some((r) => r.buildingId === sourceBeltId) &&
          d.target.some((r) => r.buildingId === targetBeltId),
      ),
    ).toBe(true);
    // Stacked source DepotMkI resting on target DepotMkI must NOT report NEED_GROUND or COLLIDE
    expect(
      mergeDiags.some(
        (d) =>
          d.source.some((r) => r.buildingId === sourceDepotId) ||
          d.target.some((r) => r.buildingId === targetDepotBaseId),
      ),
    ).toBe(false);

    // Filtered source containing only sourceDepotId -> completely clean merge!
    expect(diagnoseMerge(target, filterFactory(source, [sourceDepotId]))).toEqual([]);

    // Filtered target excluding targetBeltId -> eliminates BELT_OVERLAP!
    const targetNoBelt = filterFactory(target, (id) => id !== targetBeltId);
    const diagsNoBelt = diagnoseMerge(targetNoBelt, filterFactory(source, [sourceBeltId]));
    expect(diagsNoBelt).toEqual([]);

    // Internal self-conflict in source appears with empty target refs
    const collidingSource = createFactory();
    editFactory(collidingSource, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 0, z: 0 } });
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0.2, y: 0, z: 0 } });
    });
    const selfConflict = diagnoseMerge(target, collidingSource, {
      anchor: { x: 100, y: 100, z: 0 },
      yaw: 90,
    });
    expect(
      selfConflict.some((d) => d.code === DiagnosticCode.COLLIDE && d.target.length === 0),
    ).toBe(true);

    // PORT_OCCUPIED & PORT_CONFLICT in diagnoseMerge
    const portTarget = createFactory();
    let targetSpId = 0;
    const spPos = { x: 0, y: 0, z: 0 };
    const p0Pos = portWorldPos(ItemId.Splitter, spPos, 0, 0);
    const p2Pos = portWorldPos(ItemId.Splitter, spPos, 0, 2);
    editFactory(portTarget, (d) => {
      const sp = d.buildings.add({
        itemId: ItemId.Splitter,
        layout: SplitterLayout.A,
        position: spPos,
      });
      targetSpId = sp.id;
      const bConnected = d.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: p0Pos });
      d.buildings.connect(bConnected, sp.ports[0]!);
    });

    const portSource = createFactory();
    let srcOccBeltId = 0;
    let srcConflictBeltId = 0;
    editFactory(portSource, (d) => {
      srcOccBeltId = d.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: p0Pos }).id;
      const cLead = d.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: p2Pos });
      const cSide = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: p2Pos.x + 1, y: p2Pos.y, z: p2Pos.z },
      });
      d.buildings.connect(cLead, cSide);
      srcConflictBeltId = cLead.id;
    });

    const portDiags = diagnoseMerge(portTarget, portSource);
    expect(
      portDiags.some(
        (d) =>
          d.code === DiagnosticCode.PORT_OCCUPIED &&
          d.source.some((r) => r.buildingId === srcOccBeltId) &&
          d.target.some(
            (r) => r.kind === "port" && r.buildingId === targetSpId && r.portIndex === 0,
          ),
      ),
    ).toBe(true);
    expect(
      portDiags.some(
        (d) =>
          d.code === DiagnosticCode.PORT_CONFLICT &&
          d.source.some((r) => r.buildingId === srcConflictBeltId) &&
          d.target.some(
            (r) => r.kind === "port" && r.buildingId === targetSpId && r.portIndex === 2,
          ),
      ),
    ).toBe(true);
  });

  it("keeps BVH synchronized incrementally across editFactory, undo, and redo", () => {
    const factory = createFactory();
    const history = createHistory(factory);
    let tesla1Id = 0;
    let tesla2Id = 0;

    editFactory(factory, (d) => {
      tesla1Id = d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 0, z: 0 } }).id;
    });
    expect(diagnoseFactory(factory)).toEqual([]);

    editFactory(factory, (d) => {
      tesla2Id = d.buildings.add({
        itemId: ItemId.TeslaTower,
        position: { x: 0.2, y: 0, z: 0 },
      }).id;
    });
    expect(diagnoseFactory(factory).map((d) => d.code)).toEqual([
      DiagnosticCode.COLLIDE,
      DiagnosticCode.POWER_TOO_CLOSE,
    ]);

    // Undo removes colliding tower -> BVH updates cleanly
    expect(history.undo()).toBe(true);
    expect(diagnoseFactory(factory)).toEqual([]);

    // Redo restores colliding tower -> BVH detects collision again
    expect(history.redo()).toBe(true);
    const afterRedo = diagnoseFactory(factory);
    expect(afterRedo).toHaveLength(2);
    expect(afterRedo[0]?.code).toBe(DiagnosticCode.COLLIDE);
    expect(afterRedo[0]?.refs.map((r) => r.buildingId).sort((a, b) => a - b)).toEqual([
      tesla1Id,
      tesla2Id,
    ]);
    expect(afterRedo[1]?.code).toBe(DiagnosticCode.POWER_TOO_CLOSE);

    history.dispose();
  });

  it("evaluates planetary latitude compression, dynamic edge-push, non-blocking bounds, and upright-only orientation", () => {
    // 1. Two parallel North-South sorters separated by 0.5 grid cells along East-West (X):
    // clean at equator (0.629m > 0.52m) and 28.8°, COLLIDE at 82.8° (0.517m < 0.52m)
    const parallelSorters = createFactory();
    const rotNorth = eulerYawPitchTiltToQuat(0, 0, 0);
    editFactory(parallelSorters, (d) => {
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 0, z: 0 },
      });
      const b2 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 2, z: 0 },
      });
      const b3 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 1, y: 0, z: 0 },
      });
      const b4 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 1, y: 2, z: 0 },
      });
      d.buildings.connect(b1, b3);
      d.buildings.connect(b2, b4);

      const s1 = d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 0, y: 0, z: 0 }, rotation: rotNorth },
        output: { position: { x: 0, y: 2, z: 0 }, rotation: rotNorth },
      });
      const s2 = d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 0.5, y: 0, z: 0 }, rotation: rotNorth },
        output: { position: { x: 0.5, y: 2, z: 0 }, rotation: rotNorth },
      });
      d.buildings.connect(b1, s1);
      d.buildings.connect(s1, b2);
      d.buildings.connect(b1, s2);
      d.buildings.connect(s2, b2);
    });

    expect(diagnoseFactory(parallelSorters)).toEqual([]);
    // Placing the same half-grid parallel sorters at the northern edge of Band 7 (y = 228..230, ~82.8°)
    // compresses their local longitude pitch to ~0.783x and triggers COLLIDE.
    const band7MergeDiags = diagnoseMerge(createFactory(), parallelSorters, {
      anchor: { x: 0, y: 228, z: 0 },
    });
    expect(band7MergeDiags.some((d) => d.code === DiagnosticCode.COLLIDE)).toBe(true);

    // Same check works directly on real Band 7 coordinates (y = 228..230, stepX = 6.25).
    const northEdgeSorters = createFactory();
    editFactory(northEdgeSorters, (d) => {
      d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 0, y: 228, z: 0 }, rotation: rotNorth },
        output: { position: { x: 0, y: 230, z: 0 }, rotation: rotNorth },
      });
      d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 3.125, y: 228, z: 0 }, rotation: rotNorth },
        output: { position: { x: 3.125, y: 230, z: 0 }, rotation: rotNorth },
      });
    });
    expect(diagnoseFactory(northEdgeSorters).some((d) => d.code === DiagnosticCode.COLLIDE)).toBe(
      true,
    );

    // Same check works live in diagnoseMerge preview between target & source at Band 7.
    const mergeTarget = createFactory();
    const mergeSource = createFactory();
    editFactory(mergeTarget, (d) => {
      d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 0, y: 228, z: 0 }, rotation: rotNorth },
        output: { position: { x: 0, y: 230, z: 0 }, rotation: rotNorth },
      });
    });
    editFactory(mergeSource, (d) => {
      d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 3.125, y: 228, z: 0 }, rotation: rotNorth },
        output: { position: { x: 3.125, y: 230, z: 0 }, rotation: rotNorth },
      });
    });
    expect(
      diagnoseMerge(mergeTarget, mergeSource).some((d) => d.code === DiagnosticCode.COLLIDE),
    ).toBe(true);

    // 2. Two East-West sorters separated by 0.5 along Y do NOT collide at any latitude.
    const ewSorters = createFactory();
    const rotEast = eulerYawPitchTiltToQuat(90, 0, 0);
    editFactory(ewSorters, (d) => {
      d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 0, y: 0, z: 0 }, rotation: rotEast },
        output: { position: { x: 2, y: 0, z: 0 }, rotation: rotEast },
      });
      d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 0, y: 0.5, z: 0 }, rotation: rotEast },
        output: { position: { x: 2, y: 0.5, z: 0 }, rotation: rotEast },
      });
    });
    expect(diagnoseFactory(ewSorters)).toEqual([]);

    // 2b. Overlapping ArcSmelters collide at both equator and non-equatorial latitudes.
    const overlappingPair = createFactory();
    editFactory(overlappingPair, (d) => {
      d.buildings.add({ itemId: ItemId.ArcSmelter, position: { x: 0, y: 0, z: 0 } });
      d.buildings.add({ itemId: ItemId.ArcSmelter, position: { x: 2.1, y: 0, z: 0 } });
    });
    expect(diagnoseFactory(overlappingPair).some((d) => d.code === DiagnosticCode.COLLIDE)).toBe(
      true,
    );
    expect(
      diagnoseMerge(createFactory(), overlappingPair, { anchor: { x: 0, y: 130, z: 0 } }).some(
        (d) => d.code === DiagnosticCode.COLLIDE,
      ),
    ).toBe(true);

    // 2c. Real planetary latitude bounds: |y| > 250 emits OUT_OF_LATITUDE_BOUNDS.
    const offsetFactory = createFactory();
    let inBoundsId = 0;
    let outBoundsId = 0;
    editFactory(offsetFactory, (d) => {
      inBoundsId = d.buildings.add({
        itemId: ItemId.TeslaTower,
        position: { x: 0, y: 250, z: 0 },
      }).id;
      outBoundsId = d.buildings.add({
        itemId: ItemId.TeslaTower,
        position: { x: 0, y: 251, z: 0 },
      }).id;
    });
    const fixedOriginDiags = diagnoseFactory(offsetFactory);
    const fixedOutDiag = fixedOriginDiags.find(
      (d) => d.code === DiagnosticCode.OUT_OF_LATITUDE_BOUNDS,
    );
    expect(fixedOutDiag?.refs.map((r) => r.buildingId)).toEqual([outBoundsId]);
    expect(inBoundsId).toBeGreaterThan(0);

    // 3. Splitter opposing port belts at high latitude remain cleanly separated without BELT_OVERLAP.
    const highLatSplitter = createFactory();
    editFactory(highLatSplitter, (d) => {
      const spPos = { x: 0, y: 215, z: 0 };
      const sp = d.buildings.add({
        itemId: ItemId.Splitter,
        layout: SplitterLayout.A,
        position: spPos,
        yaw: 0,
      });
      const p1 = portWorldPos(ItemId.Splitter, spPos, 0, 1);
      const p3 = portWorldPos(ItemId.Splitter, spPos, 0, 3);
      const b1 = d.buildings.add({ itemId: ItemId.ConveyorBeltMkIII, position: p1 });
      const b3 = d.buildings.add({ itemId: ItemId.ConveyorBeltMkIII, position: p3 });
      d.buildings.connect(sp.ports[1]!, b1);
      d.buildings.connect(b3, sp.ports[3]!);
    });
    expect(
      diagnoseFactory(highLatSplitter).some((d) => d.code === DiagnosticCode.BELT_OVERLAP),
    ).toBe(false);

    // 4. Exterior 90° elbow right outside a Fractionator port does NOT falsely emit PORT_CONFLICT
    const fracTarget = createFactory();
    const fracPos = { x: 5, y: -26, z: 0 };
    editFactory(fracTarget, (d) => {
      d.buildings.add({ itemId: ItemId.Fractionator, position: fracPos, yaw: 0 });
    });
    const fracBeltSource = createFactory();
    const fracPortPos = portWorldPos(ItemId.Fractionator, fracPos, 0, 0);
    editFactory(fracBeltSource, (d) => {
      const b0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: fracPortPos,
        yaw: 0,
      });
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: fracPortPos.x, y: Math.ceil(fracPortPos.y), z: 0 },
        yaw: 0,
      });
      const b2 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: fracPortPos.x + 1, y: Math.ceil(fracPortPos.y), z: 0 },
        yaw: 90,
      });
      d.buildings.connect(b0, b1);
      d.buildings.connect(b1, b2);
    });
    expect(
      diagnoseMerge(fracTarget, fracBeltSource).some(
        (d) => d.code === DiagnosticCode.PORT_CONFLICT,
      ),
    ).toBe(false);
  });

  it("enforces EDIT_ACTIVE guards and planetary diagnoseMerge parity", () => {
    const expectCode = (fn: () => unknown, code: FactoryErrorCode) => {
      try {
        fn();
        expect.unreachable(`Expected FactoryError(${code})`);
      } catch (err) {
        expect(err).toBeInstanceOf(FactoryError);
        expect((err as FactoryError).code).toBe(code);
      }
    };

    // 1. EDIT_ACTIVE guards on read/export/diagnostic APIs while editFactory is open
    const active = createFactory();
    const other = createFactory();
    editFactory(active, () => {
      expectCode(() => diagnoseFactory(active), FactoryErrorCode.EDIT_ACTIVE);
      expectCode(() => diagnoseMerge(active, other), FactoryErrorCode.EDIT_ACTIVE);
      expectCode(() => diagnoseMerge(other, active), FactoryErrorCode.EDIT_ACTIVE);
      expectCode(() => encodeFactory(active), FactoryErrorCode.EDIT_ACTIVE);
      expectCode(() => cloneFactory(active), FactoryErrorCode.EDIT_ACTIVE);
      expectCode(() => factoryToBlueprint(active), FactoryErrorCode.EDIT_ACTIVE);
    });

    // 2. diagnoseMerge emits OUT_OF_LATITUDE_BOUNDS and BLUEPRINT_AREA_CROSS_TROPIC on transformed coords
    const latSource = createFactory();
    let srcPoleId = 0;
    editFactory(latSource, (d) => {
      srcPoleId = d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 0, z: 0 } }).id;
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 5, z: 0 } });
    });
    const latBoundsDiags = diagnoseMerge(createFactory(), latSource, {
      anchor: { x: 100, y: 248, z: 0 },
    });
    expect(
      latBoundsDiags.some(
        (d) =>
          d.code === DiagnosticCode.OUT_OF_LATITUDE_BOUNDS && d.source.length > 0 && srcPoleId > 0,
      ),
    ).toBe(true);
    const crossTropicDiags = diagnoseMerge(createFactory(), latSource, {
      anchor: { x: 100, y: 78, z: 0 },
    });
    expect(
      crossTropicDiags.some((d) => d.code === DiagnosticCode.BLUEPRINT_AREA_CROSS_TROPIC),
    ).toBe(true);

    // 3. Rotated planetary merge self-check matches post-merge diagnoseFactory
    const rotSource = createFactory();
    editFactory(rotSource, (d) => {
      // Two wind turbines 9 grids (11.32 m) apart along Y -> valid at equator, but rotated 90°
      // onto X at the equatorial edge (y = 80, scaleX ≈ 0.876) they compress to 9.92 m (< 10.5 m)
      // and trigger WIND_TOO_CLOSE — matching post-merge diagnoseFactory.
      d.buildings.add({ itemId: ItemId.WindTurbine, position: { x: 0, y: 0, z: 0 } });
      d.buildings.add({ itemId: ItemId.WindTurbine, position: { x: 0, y: 9, z: 0 } });
    });
    const emptyTarget = createFactory();
    const rotMergeDiags = diagnoseMerge(emptyTarget, rotSource, {
      anchor: { x: 0, y: 80, z: 0 },
      yaw: 90,
    });
    expect(rotMergeDiags.some((d) => d.code === DiagnosticCode.WIND_TOO_CLOSE)).toBe(true);

    // 4. Pasting a facility with an occupied slot over an existing unconnected target sorter emits SLOT_OCCUPIED
    const slotTarget = createFactory();
    let freeSorterId = 0;
    const facPos = { x: 0, y: 0, z: 0 };
    const slot0Pos = slotWorldPos(ItemId.AssemblingMachineMkI, facPos, 0, 0);
    editFactory(slotTarget, (d) => {
      freeSorterId = d.buildings.add({
        itemId: ItemId.SorterMkI,
        input: { position: slot0Pos, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        output: {
          position: { x: slot0Pos.x, y: slot0Pos.y + 1, z: slot0Pos.z },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
        },
      }).id;
    });
    const slotSource = createFactory();
    let srcAsmId = 0;
    editFactory(slotSource, (d) => {
      const asm = d.buildings.add({
        itemId: ItemId.AssemblingMachineMkI,
        position: facPos,
        yaw: 0,
      });
      srcAsmId = asm.id;
      const srcSorter = d.buildings.add({
        itemId: ItemId.SorterMkI,
        input: { position: slot0Pos, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        output: {
          position: { x: slot0Pos.x, y: slot0Pos.y + 2, z: slot0Pos.z },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
        },
      });
      d.buildings.connect(asm.slots[0]!, srcSorter);
    });
    const slotMergeDiags = diagnoseMerge(slotTarget, slotSource);
    expect(
      slotMergeDiags.some(
        (d) =>
          d.code === DiagnosticCode.SLOT_OCCUPIED &&
          d.source.some(
            (r) => r.kind === "slot" && r.buildingId === srcAsmId && r.slotIndex === 0,
          ) &&
          d.target.some((r) => r.buildingId === freeSorterId),
      ),
    ).toBe(true);
  });

  it("reuses cached diagnostics on recipe/filter edits and invalidates on itemId/geometry/topology/replay changes", () => {
    const factory = createFactory();
    const history = createHistory(factory);
    let asmId = 0;
    let beltAId = 0;
    let beltBId = 0;

    editFactory(factory, (d) => {
      asmId = d.buildings.add({
        itemId: ItemId.AssemblingMachineMkI,
        position: { x: 0, y: 0, z: 0 },
      }).id;
      beltAId = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 10, y: 0, z: 0 },
      }).id;
      beltBId = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 10.08, y: 0, z: 0 },
      }).id;
    });

    const initial = diagnoseFactory(factory);
    expect(initial.some((d) => d.code === DiagnosticCode.BELT_OVERLAP)).toBe(true);

    // Pure metadata edits (recipeId) must preserve cached diagnostics reference.
    editFactory(factory, (d) => {
      const asm = d.buildings.get(asmId);
      if (asm?.kind !== "AssemblingMachine") throw new Error("Expected assembler");
      asm.recipeId = 5;
    });
    const afterRecipe = diagnoseFactory(factory);
    expect(afterRecipe).toBe(initial);

    // Changing belt itemId tier changes BELT_OVERLAP and must invalidate the cache.
    editFactory(factory, (d) => {
      const belt = d.buildings.get(beltAId);
      if (belt?.kind !== "ConveyorBelt") throw new Error("Expected belt");
      belt.itemId = ItemId.ConveyorBeltMkII;
    });
    const afterTier = diagnoseFactory(factory);
    expect(afterTier).not.toBe(initial);
    expect(afterTier.some((d) => d.code === DiagnosticCode.BELT_OVERLAP)).toBe(false);

    // Undo / redo must also invalidate diagnostics cache for itemId changes.
    history.undo();
    const afterUndo = diagnoseFactory(factory);
    expect(afterUndo).not.toBe(afterTier);
    expect(afterUndo.some((d) => d.code === DiagnosticCode.BELT_OVERLAP)).toBe(true);

    history.redo();
    const afterRedo = diagnoseFactory(factory);
    expect(afterRedo).not.toBe(afterUndo);
    expect(afterRedo.some((d) => d.code === DiagnosticCode.BELT_OVERLAP)).toBe(false);

    // Topology changes must invalidate cache even when itemId and positions are unchanged.
    editFactory(factory, (d) => {
      const a = d.buildings.get(beltAId);
      const b = d.buildings.get(beltBId);
      if (a?.kind !== "ConveyorBelt" || b?.kind !== "ConveyorBelt") {
        throw new Error("Expected belts");
      }
      d.buildings.connect(a, b);
    });
    const afterConnect = diagnoseFactory(factory);
    expect(afterConnect).not.toBe(afterRedo);
  });

  it("exempts 2-hop belts connected to a station port from COLLIDE while flagging 3-hop overlaps", () => {
    const factory = createFactory();
    let stationId = 0;
    let hop3Id = 0;

    editFactory(factory, (d) => {
      const station = d.buildings.add({
        itemId: ItemId.PlanetaryLogisticsStation,
        position: { x: 0, y: 0, z: 0 },
        yaw: 0,
      });
      stationId = station.id;
      const portSpec = BUILDING_SPECS[ItemId.PlanetaryLogisticsStation].portPoses[0]!;
      const portPos = computeSphericalSlotGrid({ x: 0, y: 0, z: 0 }, 0, portSpec.position);
      const b0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: portPos.x, y: portPos.y - 0.5, z: 0 },
        yaw: 0,
      });
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: portPos.x, y: portPos.y - 1.5, z: 0 },
        yaw: 0,
      });
      const b2 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: portPos.x, y: portPos.y - 2.0, z: 0 },
        yaw: 0,
      });
      const b3 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: portPos.x, y: portPos.y - 2.5, z: 0 },
        yaw: 0,
      });
      hop3Id = b3.id;
      d.buildings.connect(station.ports[0]!, b0);
      d.buildings.connect(b0, b1);
      d.buildings.connect(b1, b2);
      d.buildings.connect(b2, b3);
    });

    const diags = diagnoseFactory(factory);
    const stationCollides = diags.filter(
      (d) =>
        d.code === DiagnosticCode.COLLIDE &&
        d.refs.some((r) => r.kind === "building" && r.buildingId === stationId),
    );
    expect(stationCollides).toHaveLength(1);
    expect(
      stationCollides[0]?.refs.some((r) => r.kind === "building" && r.buildingId === hop3Id),
    ).toBe(true);
  });

  it("uses band-local weighted grid cell size for east-west sorter span at mid-high latitude", () => {
    const factory = createFactory();
    let sorterId = 0;

    editFactory(factory, (d) => {
      const asm = d.buildings.add({
        itemId: ItemId.AssemblingMachineMkI,
        position: { x: 0, y: -75, z: 0 },
        yaw: 0,
      });
      const slotSpec = BUILDING_SPECS[ItemId.AssemblingMachineMkI].slotPoses[0]!;
      const slotPos = computeSphericalSlotGrid({ x: 0, y: -75, z: 0 }, 0, slotSpec.position);
      const belt = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: slotPos.x - 1.0, y: slotPos.y, z: 0 },
        yaw: 0,
      });
      const sorter = d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: {
          position: belt.position,
          rotation: { x: 0, y: 0, z: 0, w: 1 },
        },
        output: {
          position: slotPos,
          rotation: { x: 0, y: 0, z: 0, w: 1 },
        },
      });
      sorterId = sorter.id;
      d.buildings.connect(belt, sorter);
      d.buildings.connect(sorter, asm.slots[0]!);
    });

    const diags = diagnoseFactory(factory);
    expect(
      diags.some(
        (d) => d.code === DiagnosticCode.SORTER_TOO_CLOSE && d.refs[0]?.buildingId === sorterId,
      ),
    ).toBe(false);
  });
});
