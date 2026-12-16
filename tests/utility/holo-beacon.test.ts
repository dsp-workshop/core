import { decodeBlueprint, encodeBlueprint } from "@dspws/blueprint";
import {
  BuildingKind,
  blueprintToFactory,
  cloneFactory,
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
  type HoloBeacon,
  HoloBeaconDetailLevel,
  HoloBeaconVisibility,
  ItemId,
  SignalIconId,
} from "@dspws/core";
import { describe, expect, it } from "vitest";
import { crc32 } from "../../src/math/crc32.js";

function expectFactoryError(fn: () => unknown, code: FactoryErrorCode): void {
  try {
    fn();
    expect.unreachable(`Expected FactoryError(${code})`);
  } catch (err) {
    expect(err).toBeInstanceOf(FactoryError);
    expect((err as FactoryError).code).toBe(code);
  }
}

function getHoloBeacon(factory: ReturnType<typeof createFactory>, id: number): HoloBeacon {
  const b = factory.buildings.get(id);
  expect(b?.kind).toBe(BuildingKind.HoloBeacon);
  if (b === undefined || b.kind !== BuildingKind.HoloBeacon) {
    throw new Error("Expected HoloBeacon");
  }
  return b;
}

describe("HoloBeacon (2401)", () => {
  it("initializes with native defaults and validates all property mutations", () => {
    const factory = createFactory();
    let beaconId = 0;

    editFactory(factory, (d) => {
      const b = d.buildings.add({
        itemId: ItemId.HoloBeacon,
        position: { x: 2, y: 3, z: 0 },
        yaw: 90,
      });
      beaconId = b.id;

      // Native defaults
      expect(b.kind).toBe(BuildingKind.HoloBeacon);
      expect(b.itemId).toBe(ItemId.HoloBeacon);
      expect(b.color).toBe(83);
      expect(b.height).toBe(12.5);
      expect(b.radius).toBe(1.5);
      expect(b.visibility).toBe(HoloBeaconVisibility.LocalPlanet);
      expect(b.detailLevel).toBe(HoloBeaconDetailLevel.Header);
      expect(b.iconId).toBeUndefined();
      expect(b.digitalSignalChannel).toBe(0);
      expect(b.attractDarkFogRelay).toBe(false);
      expect(b.word).toBe("");
      expect(b.tags).toEqual([]);
      expect(b.name).toBe("");
      expect(b.comment).toBe("");
      expect(b.commentColors).toEqual([]);

      // Valid mutations + 0.01m quantization
      b.color = 0;
      b.height = 20.126;
      b.radius = 3.454;
      b.visibility = HoloBeaconVisibility.EntireCluster;
      b.detailLevel = HoloBeaconDetailLevel.DetailedInfo;
      b.iconId = SignalIconId.IronIngot;
      b.digitalSignalChannel = 42;
      b.attractDarkFogRelay = true;
      b.word = "SMELT";
      b.tags = ["iron", "smelting", "tier-1"];
      b.name = "Iron Bus \\iron-ingot;";
      b.comment = "[-] Build smelters\n[+] Wire power \\tesla-tower;";
      b.commentColors = [12, 12, 12, undefined, 45];

      expect(b.color).toBe(0);
      expect(b.height).toBe(20.13);
      expect(b.radius).toBe(3.45);
      expect(b.visibility).toBe(HoloBeaconVisibility.EntireCluster);
      expect(b.detailLevel).toBe(HoloBeaconDetailLevel.DetailedInfo);
      expect(b.iconId).toBe(SignalIconId.IronIngot);
      expect(b.digitalSignalChannel).toBe(42);
      expect(b.attractDarkFogRelay).toBe(true);
      expect(b.word).toBe("SMELT");
      expect(b.tags).toEqual(["iron", "smelting", "tier-1"]);
      expect(b.name).toBe("Iron Bus \\iron-ingot;");
      expect(b.commentColors).toHaveLength(b.comment.length);
      expect(b.commentColors.slice(0, 6)).toEqual([12, 12, 12, undefined, 45, undefined]);

      // Resizing comment truncates or pads commentColors automatically
      b.comment = "[-] OK";
      expect(b.commentColors).toEqual([12, 12, 12, undefined, 45, undefined]);
      b.comment = "[-]";
      expect(b.commentColors).toEqual([12, 12, 12]);
      b.comment = "[-] done";
      expect(b.commentColors).toEqual([
        12,
        12,
        12,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
      ]);

      // Clearing iconId and commentColors
      b.iconId = undefined;
      expect(b.iconId).toBeUndefined();
      b.commentColors = [];
      expect(b.commentColors).toEqual(new Array(b.comment.length).fill(undefined));

      // Validation errors
      expectFactoryError(() => {
        b.color = -1;
      }, FactoryErrorCode.OUT_OF_RANGE);
      expectFactoryError(() => {
        b.color = 256;
      }, FactoryErrorCode.OUT_OF_RANGE);
      expectFactoryError(() => {
        b.height = 4.99;
      }, FactoryErrorCode.OUT_OF_RANGE);
      expectFactoryError(() => {
        b.height = 37.51;
      }, FactoryErrorCode.OUT_OF_RANGE);
      expectFactoryError(() => {
        b.radius = -0.01;
      }, FactoryErrorCode.OUT_OF_RANGE);
      expectFactoryError(() => {
        b.radius = 5.01;
      }, FactoryErrorCode.OUT_OF_RANGE);
      expectFactoryError(() => {
        b.visibility = 5 as HoloBeaconVisibility;
      }, FactoryErrorCode.INVALID_ARGUMENT);
      expectFactoryError(() => {
        b.detailLevel = 4 as HoloBeaconDetailLevel;
      }, FactoryErrorCode.INVALID_ARGUMENT);
      expectFactoryError(() => {
        b.iconId = 99999 as SignalIconId;
      }, FactoryErrorCode.INVALID_ARGUMENT);
      expectFactoryError(() => {
        b.digitalSignalChannel = 1000;
      }, FactoryErrorCode.OUT_OF_RANGE);
      expectFactoryError(() => {
        b.tags = ["bad;tag"];
      }, FactoryErrorCode.INVALID_ARGUMENT);
      expectFactoryError(() => {
        b.tags = ["bad\ntag"];
      }, FactoryErrorCode.INVALID_ARGUMENT);
      expectFactoryError(() => {
        b.tags = [""];
      }, FactoryErrorCode.INVALID_ARGUMENT);
      expectFactoryError(() => {
        b.comment = "a".repeat(2001);
      }, FactoryErrorCode.OUT_OF_RANGE);
      expectFactoryError(() => {
        b.commentColors = new Array(b.comment.length + 1).fill(0);
      }, FactoryErrorCode.OUT_OF_RANGE);
      expectFactoryError(() => {
        b.commentColors = [168];
      }, FactoryErrorCode.OUT_OF_RANGE);
      expectFactoryError(() => {
        b.commentColors = [-1];
      }, FactoryErrorCode.OUT_OF_RANGE);
    });

    const ro = getHoloBeacon(factory, beaconId);
    expect(ro.word).toBe("SMELT");
    expect(ro.tags).toEqual(["iron", "smelting", "tier-1"]);
  });

  it("participates in power supply queries, collision, ground checks, and 256 per-planet EXCEEDED_MAXIMUM", () => {
    const factory = createFactory();
    let towerId = 0;
    let beaconId = 0;

    editFactory(factory, (d) => {
      const tower = d.buildings.add({
        itemId: ItemId.TeslaTower,
        position: { x: 0, y: 0, z: 0 },
      });
      const beacon = d.buildings.add({
        itemId: ItemId.HoloBeacon,
        position: { x: 3, y: 0, z: 0 },
      });
      towerId = tower.id;
      beaconId = beacon.id;
    });

    const beacon = getHoloBeacon(factory, beaconId);
    expect(beacon.resolvePowerSuppliers().map((s) => s.id)).toEqual([towerId]);
    expect(beacon.resolvePowerPlug()).toEqual({ x: 3, y: 0, z: 0 });
    expect(diagnoseFactory(factory)).toEqual([]);

    // Base collider collision (0.5m x 0.5m) and NEED_GROUND on elevated beacon
    const badFactory = createFactory();
    let b1Id = 0;
    let b2Id = 0;
    let elevatedId = 0;
    editFactory(badFactory, (d) => {
      b1Id = d.buildings.add({ itemId: ItemId.HoloBeacon, position: { x: 0, y: 0, z: 0 } }).id;
      b2Id = d.buildings.add({ itemId: ItemId.HoloBeacon, position: { x: 0.2, y: 0, z: 0 } }).id;
      elevatedId = d.buildings.add({
        itemId: ItemId.HoloBeacon,
        position: { x: 10, y: 0, z: 2 },
      }).id;
    });
    const diags = diagnoseFactory(badFactory);
    expect(diags).toContainEqual({
      code: DiagnosticCode.COLLIDE,
      refs: [
        { kind: "building", buildingId: b1Id },
        { kind: "building", buildingId: b2Id },
      ],
    });
    expect(diags).toContainEqual({
      code: DiagnosticCode.NEED_GROUND,
      refs: [{ kind: "building", buildingId: elevatedId }],
    });

    // 257 holo beacons triggers EXCEEDED_MAXIMUM for the 257th
    const capFactory = createFactory();
    let extraId = 0;
    editFactory(capFactory, (d) => {
      for (let i = 0; i < 257; i += 1) {
        const b = d.buildings.add({
          itemId: ItemId.HoloBeacon,
          position: { x: (i % 32) * 2, y: Math.floor(i / 32) * 2, z: 0 },
        });
        if (i === 256) {
          extraId = b.id;
        }
      }
    });
    expect(diagnoseFactory(capFactory)).toEqual([
      { code: DiagnosticCode.EXCEEDED_MAXIMUM, refs: [{ kind: "building", buildingId: extraId }] },
    ]);

    // diagnoseMerge EXCEEDED_MAXIMUM across target (255) + source (2)
    const target = createFactory();
    editFactory(target, (d) => {
      for (let i = 0; i < 255; i += 1) {
        d.buildings.add({
          itemId: ItemId.HoloBeacon,
          position: { x: (i % 32) * 2, y: Math.floor(i / 32) * 2, z: 0 },
        });
      }
    });
    const source = createFactory();
    let s2Id = 0;
    editFactory(source, (d) => {
      d.buildings.add({ itemId: ItemId.HoloBeacon, position: { x: 0, y: 0, z: 0 } });
      s2Id = d.buildings.add({ itemId: ItemId.HoloBeacon, position: { x: 2, y: 0, z: 0 } }).id;
    });
    const mergeDiags = diagnoseMerge(target, source, { anchor: { x: 0, y: 40, z: 0 } });
    expect(mergeDiags).toEqual([
      {
        code: DiagnosticCode.EXCEEDED_MAXIMUM,
        source: [{ kind: "building", buildingId: s2Id }],
        target: [],
      },
    ]);
  });

  it("round-trips through blueprint encoding/decoding with escaped text, checkboxes, icon tags, and comment colors", () => {
    const factory = createFactory();
    let beaconId = 0;
    const rawComment = "[-] Check \\iron-ingot; line 1\n[+] Line 2 \\\\ literal backslash";

    editFactory(factory, (d) => {
      const b = d.buildings.add({
        itemId: ItemId.HoloBeacon,
        position: { x: 4, y: 5, z: 0 },
        yaw: 180,
      });
      beaconId = b.id;
      b.color = 142;
      b.height = 37.5;
      b.radius = 4.75;
      b.visibility = HoloBeaconVisibility.LocalStar;
      b.detailLevel = HoloBeaconDetailLevel.BriefInfo;
      b.iconId = SignalIconId.Signal402;
      b.digitalSignalChannel = 123;
      b.attractDarkFogRelay = true;
      b.word = "HUB\\1\nA";
      b.tags = ["铁矿", "黑雾", "alpha"];
      b.name = "Main Hub \\iron-ingot;";
      b.comment = rawComment;
      b.commentColors = [10, 10, 10, undefined, 167, 0];
    });

    const bp1 = factoryToBlueprint(factory);
    expect(bp1.buildings).toHaveLength(1);
    const rec = bp1.buildings[0];
    expect(rec?.parameters).toHaveLength(2048);
    expect(rec?.content).toBeDefined();

    const encoded = encodeBlueprint(bp1);
    const decoded = decodeBlueprint(encoded);
    const restored = blueprintToFactory(decoded);
    const b1 = getHoloBeacon(factory, beaconId);
    const b2 = getHoloBeacon(restored, [...restored.buildings][0]?.id ?? -1);

    expect(b2.color).toBe(b1.color);
    expect(b2.height).toBe(b1.height);
    expect(b2.radius).toBe(b1.radius);
    expect(b2.visibility).toBe(b1.visibility);
    expect(b2.detailLevel).toBe(b1.detailLevel);
    expect(b2.iconId).toBe(b1.iconId);
    expect(b2.digitalSignalChannel).toBe(b1.digitalSignalChannel);
    expect(b2.attractDarkFogRelay).toBe(b1.attractDarkFogRelay);
    expect(b2.word).toBe(b1.word);
    expect(b2.tags).toEqual(b1.tags);
    expect(b2.name).toBe(b1.name);
    expect(b2.comment).toBe(rawComment);
    expect(b2.commentColors).toEqual(b1.commentColors);
  });

  it("round-trips through binary snapshot codec, clone, merge, rollback, and history undo/redo", () => {
    const factory = createFactory();
    const history = createHistory(factory);
    let id1 = 0;

    editFactory(factory, (d) => {
      const b = d.buildings.add({ itemId: ItemId.HoloBeacon, position: { x: 1, y: 2, z: 0 } });
      id1 = b.id;
      b.name = "First";
      b.tags = ["a", "b"];
      b.comment = "hello";
      b.commentColors = [5, undefined, 9];
    });

    editFactory(factory, (d) => {
      const b = d.buildings.get(id1);
      if (b?.kind === BuildingKind.HoloBeacon) {
        b.color = 200;
        b.height = 30;
        b.radius = 2.5;
        b.visibility = HoloBeaconVisibility.None;
        b.detailLevel = HoloBeaconDetailLevel.DetailedInfo;
        b.iconId = SignalIconId.CopperIngot;
        b.digitalSignalChannel = 77;
        b.attractDarkFogRelay = true;
        b.word = "W2";
        b.tags = ["c"];
        b.name = "Second";
        b.comment = "world!";
        b.commentColors = [100, 101];
      }
    });

    // Binary snapshot round-trip
    const bytes = encodeFactory(factory);
    const snap = decodeFactory(bytes);
    const sb = getHoloBeacon(snap, id1);
    expect(sb.color).toBe(200);
    expect(sb.height).toBe(30);
    expect(sb.radius).toBe(2.5);
    expect(sb.visibility).toBe(HoloBeaconVisibility.None);
    expect(sb.detailLevel).toBe(HoloBeaconDetailLevel.DetailedInfo);
    expect(sb.iconId).toBe(SignalIconId.CopperIngot);
    expect(sb.digitalSignalChannel).toBe(77);
    expect(sb.attractDarkFogRelay).toBe(true);
    expect(sb.word).toBe("W2");
    expect(sb.tags).toEqual(["c"]);
    expect(sb.name).toBe("Second");
    expect(sb.comment).toBe("world!");
    expect(sb.commentColors).toEqual([100, 101, undefined, undefined, undefined, undefined]);

    // Snapshot rejects unknown header flag bits
    const badFlags = bytes.slice();
    new DataView(badFlags.buffer, badFlags.byteOffset, badFlags.byteLength).setUint32(8, 2, true);
    const badCrc = crc32(badFlags, 0, badFlags.byteLength - 4);
    new DataView(badFlags.buffer, badFlags.byteOffset, badFlags.byteLength).setUint32(
      badFlags.byteLength - 4,
      badCrc,
      true,
    );
    expectFactoryError(() => decodeFactory(badFlags), FactoryErrorCode.INVALID_BYTES);

    // Clone (full + filtered) and merge
    const fullClone = cloneFactory(factory);
    expect(getHoloBeacon(fullClone, id1).commentColors).toEqual(sb.commentColors);
    const filteredClone = cloneFactory(filterFactory(factory, [id1]));
    expect(getHoloBeacon(filteredClone, id1).name).toBe("Second");

    const merged = createFactory();
    let mergedId = 0;
    editFactory(merged, (d) => {
      const { buildings: map } = d.merge(factory, { anchor: { x: 10, y: 0, z: 0 } });
      mergedId = map.get(id1)?.id ?? -1;
    });
    const mb = getHoloBeacon(merged, mergedId);
    expect(mb.position).toEqual({ x: 11, y: 2, z: 0 });
    expect(mb.comment).toBe("world!");
    expect(mb.commentColors).toEqual(sb.commentColors);

    // Rollback on error restores all text & color fields
    expect(() =>
      editFactory(factory, (d) => {
        const b = d.buildings.get(id1);
        if (b?.kind === BuildingKind.HoloBeacon) {
          b.name = "ShouldRollback";
          b.tags = ["rolled"];
          b.comment = "ab";
          b.commentColors = [1, 2];
        }
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(getHoloBeacon(factory, id1).name).toBe("Second");
    expect(getHoloBeacon(factory, id1).tags).toEqual(["c"]);
    expect(getHoloBeacon(factory, id1).comment).toBe("world!");
    expect(getHoloBeacon(factory, id1).commentColors).toEqual(sb.commentColors);

    // Undo / redo through FactoryHistory
    expect(history.undo()).toBe(true);
    const afterUndo = getHoloBeacon(factory, id1);
    expect(afterUndo.name).toBe("First");
    expect(afterUndo.tags).toEqual(["a", "b"]);
    expect(afterUndo.comment).toBe("hello");
    expect(afterUndo.commentColors).toEqual([5, undefined, 9, undefined, undefined]);

    expect(history.redo()).toBe(true);
    const afterRedo = getHoloBeacon(factory, id1);
    expect(afterRedo.name).toBe("Second");
    expect(afterRedo.tags).toEqual(["c"]);
    expect(afterRedo.comment).toBe("world!");
    expect(afterRedo.commentColors).toEqual(sb.commentColors);

    // Remove and undo removal restores HoloBeacon settings cleanly
    editFactory(factory, (d) => {
      expect(d.buildings.remove(id1)).toBe(true);
    });
    expect(factory.buildings.size).toBe(0);
    expect(history.undo()).toBe(true);
    expect(getHoloBeacon(factory, id1).commentColors).toEqual(sb.commentColors);
  });
});
