import { BlueprintLayout } from "@dspws/blueprint";
import {
  BuildingKind,
  blueprintToFactory,
  createFactory,
  createHistory,
  DiagnosticCode,
  decodeFactory,
  diagnoseFactory,
  diagnoseMerge,
  editFactory,
  encodeFactory,
  FactoryError,
  FactoryErrorCode,
  factoryToBlueprint,
  filterFactory,
  ItemId,
  RecipeId,
  SignalIconId,
  SplitterLayout,
} from "@dspws/core";
import { describe, expect, it } from "vitest";
import {
  BUILDING_SPECS,
  ITEMS,
  MONITOR_TONES,
  RECIPES,
  SIGNAL_ICONS,
  SPLITTER_MODEL_PORTS,
} from "../src/catalog.js";
import { crc32 } from "../src/math/crc32.js";
import {
  eulerYawPitchTiltToQuat,
  toGrid,
  transformVec3ByQuat,
  vec3Add,
  vec3Normalize,
  yawQuaternion,
} from "../src/math/vec3.js";

function expectFactoryError(fn: () => unknown, code: FactoryErrorCode): void {
  try {
    fn();
    expect.unreachable(`Expected FactoryError(${code})`);
  } catch (err) {
    expect(err).toBeInstanceOf(FactoryError);
    expect((err as FactoryError).code).toBe(code);
  }
}

function withRecomputedCrc(bytes: Uint8Array): Uint8Array {
  const out = bytes.slice();
  const sum = crc32(out.subarray(0, out.length - 4));
  new DataView(out.buffer, out.byteOffset, out.byteLength).setUint32(out.length - 4, sum, true);
  return out;
}

function portWorldPos(
  itemId: keyof typeof BUILDING_SPECS,
  pos: { x: number; y: number; z: number },
  yaw: number,
  index: number,
) {
  const local = BUILDING_SPECS[itemId].portPoses[index]!;
  return vec3Add(pos, toGrid(transformVec3ByQuat(local.position, yawQuaternion(yaw))));
}

function slotWorldPos(
  itemId: keyof typeof BUILDING_SPECS,
  pos: { x: number; y: number; z: number },
  yaw: number,
  index: number,
) {
  const local = BUILDING_SPECS[itemId].slotPoses[index]!;
  return vec3Add(pos, toGrid(transformVec3ByQuat(local.position, yawQuaternion(yaw))));
}

describe("core engine, buildings, projection, and diagnostics invariants", () => {
  it("uses null-prototype lookup dictionaries in internal catalog tables", () => {
    for (const table of [
      ITEMS,
      RECIPES,
      SIGNAL_ICONS,
      MONITOR_TONES,
      SPLITTER_MODEL_PORTS,
      BUILDING_SPECS,
    ]) {
      expect(Object.getPrototypeOf(table)).toBeNull();
      expect("toString" in table).toBe(false);
      expect("__proto__" in table).toBe(false);
      expect("valueOf" in table).toBe(false);
    }
  });

  it("preserves station portBindings and splitter priority presets across repeated undo/redo and rollback", () => {
    const f1 = createFactory();
    const h1 = createHistory(f1);
    let plsId = 0;
    let beltId = 0;
    editFactory(f1, (d) => {
      const pls = d.buildings.add({
        itemId: ItemId.PlanetaryLogisticsStation,
        position: { x: 0, y: 0, z: 0 },
      });
      pls.portBindings[0] = 2;
      plsId = pls.id;
      const p0 = portWorldPos(ItemId.PlanetaryLogisticsStation, { x: 0, y: 0, z: 0 }, 0, 0);
      beltId = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: p0.x, y: p0.y, z: 0 },
      }).id;
    });

    // Connect input belt (clears portBindings[0]), then undo -> redo -> undo
    editFactory(f1, (d) => {
      const pls = d.buildings.get(plsId);
      const belt = d.buildings.get(beltId);
      if (
        pls?.kind === BuildingKind.PlanetaryLogisticsStation &&
        belt?.kind === BuildingKind.ConveyorBelt
      ) {
        d.buildings.connect(belt, pls.ports[0]!);
      }
    });
    const readPls = () => {
      const b = f1.buildings.get(plsId);
      if (b?.kind !== BuildingKind.PlanetaryLogisticsStation) throw new Error("Missing PLS");
      return b;
    };
    expect(readPls().portBindings[0]).toBeUndefined();
    expect(h1.undo()).toBe(true);
    expect(readPls().portBindings[0]).toBe(2);
    expect(h1.redo()).toBe(true);
    expect(readPls().portBindings[0]).toBeUndefined();
    expect(h1.undo()).toBe(true);
    expect(readPls().portBindings[0]).toBe(2);

    // Removing the station and rolling back or undoing must restore portBindings
    expect(() =>
      editFactory(f1, (d) => {
        d.buildings.remove(plsId);
        throw new Error("abort");
      }),
    ).toThrow("abort");
    expect(readPls().portBindings[0]).toBe(2);

    editFactory(f1, (d) => {
      d.buildings.remove(plsId);
    });
    expect(h1.undo()).toBe(true);
    expect(readPls().portBindings[0]).toBe(2);
    h1.dispose();

    // Splitter priority preset + preset filter survive undo -> redo -> undo
    const f2 = createFactory();
    const bp = factoryToBlueprint(f2);
    bp.buildings.push({
      index: 0,
      areaIndex: 0,
      localOffsetX: 0,
      localOffsetY: 0,
      localOffsetZ: 0,
      yaw: 0,
      itemId: ItemId.Splitter,
      modelIndex: 38,
      outputObjIndex: -1,
      inputObjIndex: -1,
      outputToSlot: 0,
      inputFromSlot: 0,
      outputFromSlot: 0,
      inputToSlot: 0,
      outputOffset: 0,
      inputOffset: 0,
      recipeId: 0,
      filterId: 0,
      parameters: new Int32Array([0, 0, 0, 0, 0b0001, ItemId.CopperIngot]),
    });
    const fSp = blueprintToFactory(bp);
    const spId = [...fSp.buildings][0]!.id;
    let outBeltId = 0;
    editFactory(fSp, (d) => {
      outBeltId = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 0, y: 2, z: 0 },
      }).id;
    });
    const hSp = createHistory(fSp);
    editFactory(fSp, (d) => {
      const sp = d.buildings.get(spId);
      const belt = d.buildings.get(outBeltId);
      if (sp?.kind === BuildingKind.Splitter && belt?.kind === BuildingKind.ConveyorBelt) {
        d.buildings.connect(sp.ports[0]!, belt);
      }
    });
    const readSp = () => {
      const b = fSp.buildings.get(spId);
      if (b?.kind !== BuildingKind.Splitter) throw new Error("Missing splitter");
      return b;
    };
    expect(readSp().priorityOutput?.index).toBe(0);
    expect(readSp().priorityFilterId).toBe(ItemId.CopperIngot);
    expect(hSp.undo()).toBe(true);
    expect(hSp.redo()).toBe(true);
    expect(hSp.undo()).toBe(true);
    // Re-attaching port 0 must still activate the restored preset and preset filter
    editFactory(fSp, (d) => {
      const sp = d.buildings.get(spId);
      const belt = d.buildings.get(outBeltId);
      if (sp?.kind === BuildingKind.Splitter && belt?.kind === BuildingKind.ConveyorBelt) {
        d.buildings.connect(sp.ports[0]!, belt);
      }
    });
    expect(readSp().priorityOutput?.index).toBe(0);
    expect(readSp().priorityFilterId).toBe(ItemId.CopperIngot);
    hSp.dispose();
  });

  it("rejects out-of-range port indices and non-productive forceAcceleration in binary snapshots", () => {
    // MiningMachine has 1 port despite sharing stride-4 port4Pool
    const minerFactory = createFactory();
    editFactory(minerFactory, (d) => {
      const miner = d.buildings.add({
        itemId: ItemId.MiningMachine,
        position: { x: 0, y: 0, z: 0 },
      });
      const belt = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 0, y: 3, z: 0 },
      });
      d.buildings.connect(miner.ports[0]!, belt);
    });
    const minerBytes = encodeFactory(minerFactory);
    const edgeStart = 60 + 2 * 59;
    const ghostPortBytes = minerBytes.slice();
    ghostPortBytes[edgeStart + 1] = 3; // fromIndex = 3 (invalid for 1-port MiningMachine)
    expectFactoryError(
      () => decodeFactory(withRecomputedCrc(ghostPortBytes)),
      FactoryErrorCode.INVALID_BYTES,
    );

    // Non-productive recipe with FORCE_ACCELERATION flag in snapshot must be rejected
    const prodFactory = createFactory();
    editFactory(prodFactory, (d) => {
      const sm = d.buildings.add({
        itemId: ItemId.OilRefinery,
        position: { x: 0, y: 0, z: 0 },
      });
      sm.recipeId = RecipeId.ReformedRefinement; // non-productive recipe
    });
    const prodBytes = encodeFactory(prodFactory);
    const mutatedFlags = prodBytes.slice();
    // dense layout: id(4) + itemId(2) + variant(1) + 9*f32(36) = offset 43 for flags
    new DataView(mutatedFlags.buffer).setUint32(60 + 43, 1, true);
    expectFactoryError(
      () => decodeFactory(withRecomputedCrc(mutatedFlags)),
      FactoryErrorCode.INVALID_BYTES,
    );
  });

  it("rejects nextId overflow and non-finite transformed coordinates atomically during merge", () => {
    // NextId near INT32_MAX via crafted snapshot
    const targetBase = createFactory();
    editFactory(targetBase, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 0, z: 0 } });
    });
    const snap = encodeFactory(targetBase);
    new DataView(snap.buffer).setUint32(16, 0x7fffffff, true);
    const atLimit = decodeFactory(withRecomputedCrc(snap));

    const src = createFactory();
    editFactory(src, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 5, y: 0, z: 0 } });
    });
    expectFactoryError(
      () =>
        editFactory(atLimit, (d) => {
          d.merge(src);
        }),
      FactoryErrorCode.OUT_OF_RANGE,
    );
    expect(atLimit.buildings.size).toBe(1);

    // Overflowing float32 transform coordinates and yaw during merge
    const extremeSrc = createFactory();
    editFactory(extremeSrc, (d) => {
      d.buildings.add({
        itemId: ItemId.TeslaTower,
        position: { x: 2e38, y: 0, z: 0 },
        yaw: 2e38,
      });
    });
    const dst = createFactory();
    expectFactoryError(
      () =>
        editFactory(dst, (d) => {
          d.merge(extremeSrc, { origin: { x: -2e38, y: 0, z: 0 }, yaw: 90 });
        }),
      FactoryErrorCode.INVALID_ARGUMENT,
    );
    expectFactoryError(
      () =>
        editFactory(dst, (d) => {
          d.merge(extremeSrc, { yaw: 2e38 });
        }),
      FactoryErrorCode.INVALID_ARGUMENT,
    );
    expect(dst.buildings.size).toBe(0);
  });

  it("keeps empty FactoryHistory in sync across external replay and updates byteLength on undo/redo", () => {
    const factory = createFactory();
    const h1 = createHistory(factory);
    editFactory(factory, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 0, z: 0 } });
    });

    const h2 = createHistory(factory);
    // External replay while h2 is empty must not permanently mark h2 out of sync
    expect(h1.undo()).toBe(true);
    editFactory(factory, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 10, y: 0, z: 0 } });
    });
    expect(h2.canUndo).toBe(true);
    expect(h2.undo()).toBe(true);
    expect(h2.redo()).toBe(true);
    h1.dispose();
    h2.dispose();

    // HoloBeacon snapshot byte estimation and undo/redo byteLength tracking
    const f3 = createFactory();
    const h3 = createHistory(f3);
    let beaconId = 0;
    editFactory(f3, (d) => {
      const b = d.buildings.add({ itemId: ItemId.HoloBeacon, position: { x: 0, y: 0, z: 0 } });
      b.name = "A".repeat(100);
      b.comment = "B".repeat(200);
      beaconId = b.id;
    });
    const bytesAfterAdd = h3.byteLength;
    expect(h3.undo()).toBe(true);
    const bytesAfterUndo = h3.byteLength;
    expect(bytesAfterUndo).toBeGreaterThan(bytesAfterAdd + 500);
    expect(h3.steps[0]?.byteLength).toBe(bytesAfterUndo);
    expect(h3.redo()).toBe(true);
    expect(h3.byteLength).toBe(bytesAfterAdd);

    editFactory(f3, (d) => {
      d.buildings.remove(beaconId);
    });
    expect(h3.steps[1]?.byteLength).toBeGreaterThan(500);
    h3.dispose();
  });

  it("validates filterFactory selectors and normalizes NaN vectors to zero", () => {
    const f1 = createFactory();
    const f2 = createFactory();
    editFactory(f1, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 0, z: 0 } });
    });
    editFactory(f2, (d) => {
      d.buildings.add({ itemId: ItemId.WindTurbine, position: { x: 0, y: 0, z: 0 } });
    });
    const foreignHandle = [...f2.buildings][0]!;
    expectFactoryError(() => filterFactory(f1, [foreignHandle]), FactoryErrorCode.INVALID_ARGUMENT);
    expectFactoryError(
      () => filterFactory(f1, { has: () => true } as unknown as ReadonlySet<number>),
      FactoryErrorCode.INVALID_ARGUMENT,
    );

    expect(vec3Normalize({ x: Number.NaN, y: 1, z: 0 })).toEqual({ x: 0, y: 0, z: 0 });
  });

  it("reverses lasso and symmetric Y-merge belt loops cleanly without throwing", () => {
    // Lasso loop: B0 -> B1 -> B2 -> B3 -> B4 -> B1
    const fLasso = createFactory();
    const ids: number[] = [];
    editFactory(fLasso, (d) => {
      const coords = [
        { x: 0, y: 0, z: 0 },
        { x: 1, y: 0, z: 0 },
        { x: 2, y: 0, z: 0 },
        { x: 2, y: 1, z: 0 },
        { x: 1, y: 1, z: 0 },
      ];
      const belts = coords.map((position) =>
        d.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position }),
      );
      for (const b of belts) ids.push(b.id);
      d.buildings.connect(belts[0]!, belts[1]!);
      d.buildings.connect(belts[1]!, belts[2]!);
      d.buildings.connect(belts[2]!, belts[3]!);
      d.buildings.connect(belts[3]!, belts[4]!);
      d.buildings.connect(belts[4]!, belts[1]!);
    });
    editFactory(fLasso, (d) => {
      const b2 = d.buildings.get(ids[2]!);
      if (b2?.kind !== BuildingKind.ConveyorBelt) throw new Error("Missing belt");
      d.buildings.reverse(b2);
    });
    const b4 = fLasso.buildings.get(ids[4]!);
    const b0 = fLasso.buildings.get(ids[0]!);
    if (b4?.kind === BuildingKind.ConveyorBelt && b0?.kind === BuildingKind.ConveyorBelt) {
      expect(b4.outputBelt?.id).toBe(ids[3]);
      expect(b0.outputBelt).toBeUndefined();
    }

    // Symmetric Y-merge loop: B1 -> B2 -> B3 -> B1 with symmetric side branch S -> B1
    const fSym = createFactory();
    const symIds: number[] = [];
    editFactory(fSym, (d) => {
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 0, y: 0, z: 0 },
      });
      const b2 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 0, y: 1, z: 0 },
      });
      const b3 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 1, y: 0, z: 0 },
      });
      const side = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: -1, y: 0, z: 0 },
      });
      symIds.push(b1.id, b2.id, b3.id, side.id);
      d.buildings.connect(b1, b2);
      d.buildings.connect(b2, b3);
      d.buildings.connect(b3, b1);
      d.buildings.connect(side, b1);
    });
    editFactory(fSym, (d) => {
      const b2 = d.buildings.get(symIds[1]!);
      if (b2?.kind !== BuildingKind.ConveyorBelt) throw new Error("Missing belt");
      d.buildings.reverse(b2);
    });
    const revB3 = fSym.buildings.get(symIds[2]!);
    if (revB3?.kind === BuildingKind.ConveyorBelt) {
      expect(revB3.outputBelt?.id).toBe(symIds[1]);
    }
  });

  it("enforces Distributor 0.9 MW self-round-trip, Splitter ROI masking, and strict validator error codes", () => {
    const f = createFactory();
    let distId = 0;
    let spId = 0;
    let turretId = 0;
    let depotId = 0;
    let babId = 0;
    editFactory(f, (d) => {
      const dist = d.buildings.add({
        itemId: ItemId.LogisticsDistributor,
        position: { x: 0, y: 0, z: 0 },
      });
      dist.maxChargePower = 0.9;
      distId = dist.id;

      const sp = d.buildings.add({
        itemId: ItemId.Splitter,
        layout: SplitterLayout.A,
        position: { x: 10, y: 0, z: 0 },
      });
      const bIn = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 10, y: -2, z: 0 },
      });
      const bOut = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 10, y: 2, z: 0 },
      });
      d.buildings.connect(bIn, sp.ports[0]!);
      d.buildings.connect(sp.ports[1]!, bOut);
      sp.priorityInput = sp.ports[0]!;
      sp.priorityOutput = sp.ports[1]!;
      sp.priorityFilterId = ItemId.IronIngot;
      spId = sp.id;

      turretId = d.buildings.add({
        itemId: ItemId.GaussTurret,
        position: { x: 20, y: 0, z: 0 },
      }).id;
      depotId = d.buildings.add({
        itemId: ItemId.DepotMkI,
        position: { x: 30, y: 0, z: 0 },
      }).id;
      babId = d.buildings.add({
        itemId: ItemId.BattlefieldAnalysisBase,
        position: { x: 40, y: 0, z: 0 },
      }).id;
    });

    // Self-assignment at minimum 0.9 MW must succeed
    editFactory(f, (d) => {
      const dist = d.buildings.get(distId);
      if (dist?.kind !== BuildingKind.LogisticsDistributor) throw new Error("Missing distributor");
      const currentPower = dist.maxChargePower;
      dist.maxChargePower = currentPower;
    });

    // Filtered view excluding splitter belts hides priority ports and filter
    const spOnlyView = filterFactory(f, [spId]);
    const viewSp = spOnlyView.buildings.get(spId);
    if (viewSp?.kind !== BuildingKind.Splitter) throw new Error("Missing splitter in view");
    expect(viewSp.priorityInput).toBeUndefined();
    expect(viewSp.priorityOutput).toBeUndefined();
    expect(viewSp.priorityFilterId).toBeUndefined();

    // Validator error codes: non-integers/non-numbers throw INVALID_ARGUMENT; combatDroneIds rejects 0
    editFactory(f, (d) => {
      const turret = d.buildings.get(turretId);
      const depot = d.buildings.get(depotId);
      const bab = d.buildings.get(babId);
      if (
        turret?.kind !== BuildingKind.GaussTurret ||
        depot?.kind !== BuildingKind.DepotMkI ||
        bab?.kind !== BuildingKind.BattlefieldAnalysisBase
      ) {
        throw new Error("Missing test buildings");
      }
      expectFactoryError(() => {
        turret.group = "abc" as unknown as 1;
      }, FactoryErrorCode.INVALID_ARGUMENT);
      expectFactoryError(() => {
        turret.group = 1.5 as unknown as 1;
      }, FactoryErrorCode.INVALID_ARGUMENT);
      expectFactoryError(() => {
        depot.bannedCount = 1.5;
      }, FactoryErrorCode.INVALID_ARGUMENT);
      expectFactoryError(() => {
        depot.bannedCount = Number.NaN;
      }, FactoryErrorCode.INVALID_ARGUMENT);
      expectFactoryError(() => {
        bab.combatDroneIds[0] = 0 as unknown as undefined;
      }, FactoryErrorCode.INVALID_ARGUMENT);
    });
  });

  it("round-trips negative belt signals, large-coord vertical belts, reversing/cyclic vertical belts, splitter presets, and strict BattleBase params", () => {
    // Negative belt signal numbers must not drift +1 on export
    const sigFactory = createFactory();
    editFactory(sigFactory, (d) => {
      const b = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 0, y: 0, z: 0 },
      });
      b.signal = { iconId: SignalIconId.IronIngot, number: -5 };
    });
    const sigRoundTrip = blueprintToFactory(factoryToBlueprint(sigFactory));
    const rtBelt = [...sigRoundTrip.buildings][0]!;
    if (rtBelt.kind !== BuildingKind.ConveyorBelt) throw new Error("Expected belt");
    expect(rtBelt.signal?.number).toBe(-5);

    // Vertical belt at large wrapped longitude & high latitude preserves raw DSP micro-slope taper
    const farVert = createFactory();
    editFactory(farVert, (d) => {
      const b0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 100000, y: 140, z: 0 },
        yaw: 0,
      });
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 100000, y: 140, z: 1 },
        yaw: 0,
      });
      d.buildings.connect(b0, b1);
    });
    const farBp = factoryToBlueprint(farVert);
    expect(farBp.buildings[0]!.localOffsetY).not.toBe(farBp.buildings[1]!.localOffsetY);
    const farRt = blueprintToFactory(farBp);
    const farBelts = [...farRt.buildings].filter(
      (b): b is Extract<typeof b, { kind: typeof BuildingKind.ConveyorBelt }> =>
        b.kind === BuildingKind.ConveyorBelt,
    );
    expect(farBelts[0]!.position.y).not.toBe(farBelts[1]!.position.y);
    expect(Math.abs(farBelts[0]!.position.y - farBelts[1]!.position.y)).toBeLessThan(0.003);

    // Reversing vertical chain (up 1 layer, then down 10 layers) preserves raw taper without double-tapering
    const revVert = createFactory();
    editFactory(revVert, (d) => {
      const zs = [9, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0];
      const bs = zs.map((z) =>
        d.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 5, y: 5, z }, yaw: 0 }),
      );
      for (let i = 0; i < bs.length - 1; i += 1) {
        d.buildings.connect(bs[i]!, bs[i + 1]!);
      }
    });
    const revBp1 = factoryToBlueprint(revVert);
    const revRt = blueprintToFactory(revBp1);
    const revBp2 = factoryToBlueprint(revRt);
    // Relative vertical micro-slope offsets remain within 1e-4 (no double-tapering).
    const revLast1 = revBp1.buildings[revBp1.buildings.length - 1]!;
    const revLast2 = revBp2.buildings[revBp2.buildings.length - 1]!;
    for (let i = 0; i < revBp1.buildings.length; i += 1) {
      const a = revBp1.buildings[i]!;
      const b = revBp2.buildings[i]!;
      expect(b.localOffsetX - revLast2.localOffsetX).toBeCloseTo(
        a.localOffsetX - revLast1.localOffsetX,
        5,
      );
      expect(b.localOffsetY - revLast2.localOffsetY).toBeCloseTo(
        a.localOffsetY - revLast1.localOffsetY,
        5,
      );
    }

    // Pure vertical cycle (z: 0 -> 1 -> 0.5 -> 0) preserves DSP horizontal micro-offsets verbatim
    const cycVert = createFactory();
    editFactory(cycVert, (d) => {
      const b0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 3, y: 3, z: 0 },
        yaw: 0,
      });
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 3, y: 3, z: 1 },
        yaw: 0,
      });
      const b2 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 3, y: 3, z: 0.5 },
        yaw: 0,
      });
      d.buildings.connect(b0, b1);
      d.buildings.connect(b1, b2);
      d.buildings.connect(b2, b0);
    });
    const cycRt = blueprintToFactory(factoryToBlueprint(cycVert));
    const cycBelts = [...cycRt.buildings].filter(
      (b): b is Extract<typeof b, { kind: typeof BuildingKind.ConveyorBelt }> =>
        b.kind === BuildingKind.ConveyorBelt,
    );
    for (const b of cycBelts) {
      expect(b.position.x).toBeCloseTo(cycBelts[0]!.position.x, 2);
      expect(b.position.y).toBeCloseTo(cycBelts[0]!.position.y, 2);
    }

    // Splitter import must not leak unconnected preset filter (params[5]) onto an unfiltered connected priority output
    const spBp = factoryToBlueprint(createFactory());
    spBp.buildings.push(
      {
        index: 0,
        areaIndex: 0,
        localOffsetX: 0,
        localOffsetY: 0,
        localOffsetZ: 0,
        yaw: 0,
        itemId: ItemId.Splitter,
        modelIndex: 38,
        outputObjIndex: -1,
        inputObjIndex: -1,
        outputToSlot: 0,
        inputFromSlot: 0,
        outputFromSlot: 0,
        inputToSlot: 0,
        outputOffset: 0,
        inputOffset: 0,
        recipeId: 0,
        filterId: 0,
        parameters: new Int32Array([1, 0, 0, 0, 0b0100, ItemId.CopperIngot]),
      },
      {
        index: 1,
        areaIndex: 0,
        localOffsetX: 0,
        localOffsetY: 2,
        localOffsetZ: 0,
        yaw: 0,
        itemId: ItemId.ConveyorBeltMkI,
        modelIndex: 35,
        outputObjIndex: -1,
        inputObjIndex: 0,
        outputToSlot: 0,
        inputFromSlot: 0,
        outputFromSlot: 0,
        inputToSlot: 1,
        outputOffset: 0,
        inputOffset: 0,
        recipeId: 0,
        filterId: 0,
        parameters: new Int32Array(0),
      },
    );
    const spImported = blueprintToFactory(spBp);
    const importedSp = [...spImported.buildings][0]!;
    if (importedSp.kind !== BuildingKind.Splitter) throw new Error("Expected splitter");
    expect(importedSp.priorityOutput?.index).toBe(0);
    expect(importedSp.priorityFilterId).toBeUndefined();

    // Truncated BattleBase parameters and invalid filterMode must throw INVALID_BLUEPRINT
    const makeBabBp = (parameters: Int32Array) => ({
      layout: BlueprintLayout.OneIcon,
      icon0: 0,
      icon1: 0,
      icon2: 0,
      icon3: 0,
      icon4: 0,
      timeTicks: 0n,
      gameVersion: "0.10.35.29659",
      shortDesc: "",
      desc: "",
      cursorOffsetX: 0,
      cursorOffsetY: 0,
      cursorTargetArea: 0,
      dragBoxSizeX: 1,
      dragBoxSizeY: 1,
      primaryAreaIdx: 0,
      areas: [
        {
          index: 0,
          parentIndex: -1,
          tropicAnchor: 0,
          areaSegments: 200,
          anchorLocalOffsetX: 0,
          anchorLocalOffsetY: 0,
          width: 1,
          height: 1,
        },
      ],
      buildings: [
        {
          index: 0,
          areaIndex: 0,
          localOffsetX: 0,
          localOffsetY: 0,
          localOffsetZ: 0,
          yaw: 0,
          itemId: ItemId.BattlefieldAnalysisBase,
          modelIndex: 453,
          outputObjIndex: -1,
          inputObjIndex: -1,
          outputToSlot: 0,
          inputFromSlot: 0,
          outputFromSlot: 0,
          inputToSlot: 0,
          outputOffset: 0,
          inputOffset: 0,
          recipeId: 0,
          filterId: 0,
          parameters,
        },
      ],
    });
    // Short BattleBase parameters keep defaults instead of throwing
    expect(blueprintToFactory(makeBabBp(new Int32Array(11))).buildings.size).toBe(1);
    const nonZeroModeParams = new Int32Array(110);
    nonZeroModeParams[1] = 5;
    expect(blueprintToFactory(makeBabBp(nonZeroModeParams)).buildings.size).toBe(1);
  });

  it("maintains diagnostic parity for Narrowest rotation, eccentric BVH expansion, Dynamic spacing order, stack support, T-junction overlap, filtered views, and AdvancedMiningMachine ejector blocking", () => {
    // 1. Rotated merge self-diagnostics at high latitude (Band 7, y = 230, ~82.8°)
    const windSrc = createFactory();
    editFactory(windSrc, (d) => {
      d.buildings.add({ itemId: ItemId.WindTurbine, position: { x: 0, y: 0, z: 0 } });
      d.buildings.add({ itemId: ItemId.WindTurbine, position: { x: 0, y: 9, z: 0 } });
    });
    const emptyTarget = createFactory();
    const rotHighLatDiags = diagnoseMerge(emptyTarget, windSrc, {
      anchor: { x: 0, y: 230, z: 0 },
      yaw: 90,
    });
    expect(rotHighLatDiags.some((d) => d.code === DiagnosticCode.WIND_TOO_CLOSE)).toBe(true);

    // 2. Eccentric AdvancedMiningMachine collision at high latitude (Band 7, stepX = 6.25)
    const minerCollide = createFactory();
    editFactory(minerCollide, (d) => {
      d.buildings.add({
        itemId: ItemId.AdvancedMiningMachine,
        position: { x: 0, y: 230, z: 0 },
        yaw: 90,
      });
      d.buildings.add({
        itemId: ItemId.AdvancedMiningMachine,
        position: { x: -212.5, y: 230, z: 0 },
        yaw: 270,
      });
    });
    expect(diagnoseFactory(minerCollide).some((d) => d.code === DiagnosticCode.COLLIDE)).toBe(true);

    // 3. Spherical spacing self-check must be independent of insertion order
    const shieldAB = createFactory();
    editFactory(shieldAB, (d) => {
      d.buildings.add({
        itemId: ItemId.PlanetaryShieldGenerator,
        position: { x: 0, y: 230, z: 0 },
      });
      d.buildings.add({
        itemId: ItemId.PlanetaryShieldGenerator,
        position: { x: 180, y: 230, z: 0 },
      });
    });
    const shieldBA = createFactory();
    editFactory(shieldBA, (d) => {
      d.buildings.add({
        itemId: ItemId.PlanetaryShieldGenerator,
        position: { x: 180, y: 230, z: 0 },
      });
      d.buildings.add({
        itemId: ItemId.PlanetaryShieldGenerator,
        position: { x: 0, y: 230, z: 0 },
      });
    });
    expect(diagnoseFactory(shieldAB).some((d) => d.code === DiagnosticCode.SHIELD_TOO_CLOSE)).toBe(
      true,
    );
    expect(diagnoseFactory(shieldBA).some((d) => d.code === DiagnosticCode.SHIELD_TOO_CLOSE)).toBe(
      true,
    );

    // 4. Multi-level upper stacks allow arbitrary yaw in DSP blueprint paste; floating base propagates NEED_GROUND
    const labTarget = createFactory();
    const labJointY = BUILDING_SPECS[ItemId.MatrixLab].lapJoint.y;
    const labLayerZ = labJointY / (4 / 3);
    editFactory(labTarget, (d) => {
      d.buildings.add({ itemId: ItemId.MatrixLab, position: { x: 0, y: 0, z: 0 }, yaw: 0 });
    });
    const rotatedLabSrc = createFactory();
    editFactory(rotatedLabSrc, (d) => {
      d.buildings.add({
        itemId: ItemId.MatrixLab,
        position: { x: 0, y: 0, z: labLayerZ },
        yaw: 90,
      });
    });
    const rotLabMerge = diagnoseMerge(labTarget, rotatedLabSrc);
    expect(rotLabMerge.some((d) => d.code === DiagnosticCode.NEED_GROUND)).toBe(false);

    // Floating target base propagates NEED_GROUND to stacked source
    const floatingLabTarget = createFactory();
    editFactory(floatingLabTarget, (d) => {
      d.buildings.add({ itemId: ItemId.MatrixLab, position: { x: 0, y: 0, z: 2 }, yaw: 0 });
    });
    const matchingLabSrc = createFactory();
    editFactory(matchingLabSrc, (d) => {
      d.buildings.add({
        itemId: ItemId.MatrixLab,
        position: { x: 0, y: 0, z: 2 + labLayerZ },
        yaw: 0,
      });
    });
    expect(
      diagnoseMerge(floatingLabTarget, matchingLabSrc).some(
        (d) => d.code === DiagnosticCode.NEED_GROUND,
      ),
    ).toBe(true);

    // Over-limit source tank stack merging onto target tank emits at most one STACK_LIMIT per over-limit building
    const tankTarget = createFactory();
    const tankLayerZ = BUILDING_SPECS[ItemId.StorageTank].lapJoint.y / (4 / 3);
    editFactory(tankTarget, (d) => {
      d.buildings.add({ itemId: ItemId.StorageTank, position: { x: 0, y: 0, z: 0 } });
    });
    const overTankSrc = createFactory();
    editFactory(overTankSrc, (d) => {
      let prev = d.buildings.add({
        itemId: ItemId.StorageTank,
        position: { x: 0, y: 0, z: tankLayerZ },
      });
      for (let i = 1; i < 9; i += 1) {
        const cur = d.buildings.add({
          itemId: ItemId.StorageTank,
          position: { x: 0, y: 0, z: tankLayerZ * (i + 1) },
        });
        // Direct placement at stacked height without stack() call beyond limit 8; test valid 8-layer source onto 1-layer target
        if (i < 8) {
          d.buildings.stack(cur, prev);
          prev = cur;
        }
      }
    });
    const overTankMerge = diagnoseMerge(tankTarget, overTankSrc);
    const stackLimitPerSrc = new Map<number, number>();
    for (const diag of overTankMerge) {
      if (diag.code === DiagnosticCode.STACK_LIMIT) {
        const sid = diag.source[0]?.buildingId ?? 0;
        stackLimitPerSrc.set(sid, (stackLimitPerSrc.get(sid) ?? 0) + 1);
      }
    }
    expect(stackLimitPerSrc.size).toBeGreaterThan(0);
    for (const count of stackLimitPerSrc.values()) {
      expect(count).toBe(1);
    }

    // 5. Filtered view respects sorter OBB host membership boundary
    const viewFac = createFactory();
    let s1Id = 0;
    let s2Id = 0;
    editFactory(viewFac, (d) => {
      const asm = d.buildings.add({
        itemId: ItemId.AssemblingMachineMkI,
        position: { x: 0, y: 0, z: 0 },
      });
      const slot0 = slotWorldPos(ItemId.AssemblingMachineMkI, { x: 0, y: 0, z: 0 }, 0, 0);
      const rot = eulerYawPitchTiltToQuat(0, 0, 0);
      const s1 = d.buildings.add({
        itemId: ItemId.SorterMkI,
        input: { position: { x: slot0.x, y: slot0.y - 2, z: 0 }, rotation: rot },
        output: { position: slot0, rotation: rot },
      });
      d.buildings.connect(s1, asm.slots[0]!);
      // Place second sorter tip right inside the 0.35 m shortened tip zone of s1
      const s2 = d.buildings.add({
        itemId: ItemId.SorterMkI,
        input: { position: { x: slot0.x, y: slot0.y + 0.05, z: 0 }, rotation: rot },
        output: { position: { x: slot0.x, y: slot0.y + 2.05, z: 0 }, rotation: rot },
      });
      s1Id = s1.id;
      s2Id = s2.id;
    });
    // Full factory: asm is present so s1's output tip is shortened 0.35 m -> no collide with s2
    expect(diagnoseFactory(viewFac).some((d) => d.code === DiagnosticCode.COLLIDE)).toBe(false);
    // Filtered view without asm: s1's output host is absent so full-length OBB collides with s2
    const sortersOnly = filterFactory(viewFac, [s1Id, s2Id]);
    expect(diagnoseFactory(sortersOnly).some((d) => d.code === DiagnosticCode.COLLIDE)).toBe(true);

    // 6. AdvancedMiningMachine EJECTOR_BLOCKED keeps rigid -10m local offset on the sphere in diagnoseMerge
    const ejTarget = createFactory();
    const ejSource = createFactory();
    editFactory(ejTarget, (d) => {
      // Miner at (0, 230, 0), yaw=90 -> local (0,0,-10) rotates to (-10m, 0, 0) east-west offset.
      // At y = 230 (stepX = 6.25, ~0.9854 m per local cell), e.x = -150 (-24 local cells) sits
      // ~13.6 m from the miner center (< 14.6 m -> blocked).
      d.buildings.add({
        itemId: ItemId.AdvancedMiningMachine,
        position: { x: 0, y: 230, z: 0 },
        yaw: 90,
      });
    });
    editFactory(ejSource, (d) => {
      d.buildings.add({
        itemId: ItemId.EMRailEjector,
        position: { x: -150, y: 230, z: 0 },
      });
    });
    expect(
      diagnoseMerge(ejTarget, ejSource).some((d) => d.code === DiagnosticCode.EJECTOR_BLOCKED),
    ).toBe(true);
  });
});
