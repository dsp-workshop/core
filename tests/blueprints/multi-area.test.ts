import {
  type Blueprint,
  type BlueprintBuilding,
  BlueprintLayout,
  decodeBlueprint,
  decodeBlueprintPayload,
  encodeBlueprint,
  encodeBlueprintPayload,
} from "@dspws/blueprint";
import {
  BuildingKind,
  blueprintToFactory,
  createFactory,
  diagnoseFactory,
  editFactory,
  factoryToBlueprint,
  ItemId,
} from "@dspws/core";
import { describe, expect, it } from "vitest";
import { BUILDING_SPECS } from "../../src/catalog.js";

function makeRecord(
  index: number,
  itemId: keyof typeof BUILDING_SPECS,
  overrides: Partial<BlueprintBuilding> = {},
): BlueprintBuilding {
  return {
    index,
    areaIndex: 0,
    localOffsetX: 0,
    localOffsetY: 0,
    localOffsetZ: 0,
    yaw: 0,
    itemId,
    modelIndex: BUILDING_SPECS[itemId].modelIndex,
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
    parameters: new Int32Array(0),
    ...overrides,
  };
}

function makeBlueprintEnvelope(
  areas: Blueprint["areas"],
  buildings: BlueprintBuilding[],
): Blueprint {
  return {
    layout: BlueprintLayout.OneIcon,
    icon0: 0,
    icon1: 0,
    icon2: 0,
    icon3: 0,
    icon4: 0,
    timeTicks: 639_301_131_484_095_369n,
    gameVersion: "0.10.35.29659",
    shortDesc: "multi-area-test",
    desc: "",
    cursorOffsetX: 0,
    cursorOffsetY: 0,
    cursorTargetArea: 0,
    dragBoxSizeX: areas[0]?.width ?? 1,
    dragBoxSizeY: areas[0]?.height ?? 1,
    primaryAreaIdx: Math.max(
      0,
      areas.findIndex((a) => a.parentIndex === -1),
    ),
    areas,
    buildings,
  };
}

describe("Multi-area and planetary blueprint projection", () => {
  it("exports and round-trips a 2-area 200->160 blueprint across 28.8 deg N", () => {
    const factory = createFactory();
    editFactory(factory, (d) => {
      const b0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 78, z: 0 },
      });
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 79, z: 0 },
      });
      const b2 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 80, z: 0 },
      });
      const b3 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 81, z: 0 },
      });
      const b4 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 82, z: 0 },
      });
      d.buildings.connect(b0, b1);
      d.buildings.connect(b1, b2);
      d.buildings.connect(b2, b3);
      d.buildings.connect(b3, b4);
    });

    const bp = factoryToBlueprint(factory);
    expect(bp.areas).toHaveLength(2);
    expect(bp.primaryAreaIdx).toBe(0);
    expect(bp.areas.map((a) => a.areaSegments)).toEqual([200, 160]);
    expect(bp.areas[1]?.parentIndex).toBe(0);
    expect(bp.areas[1]?.anchorLocalOffsetY).toBeGreaterThan(0);

    const decoded = decodeBlueprint(encodeBlueprint(bp));
    const roundTripped = blueprintToFactory(decoded);
    expect(roundTripped.buildings.size).toBe(5);
    expect(diagnoseFactory(roundTripped)).toEqual([]);

    const belts = [...roundTripped.buildings];
    for (let i = 0; i < belts.length - 1; i += 1) {
      const cur = belts[i]!;
      const next = belts[i + 1]!;
      expect(cur.kind === BuildingKind.ConveyorBelt && cur.outputBelt?.id).toBe(next.id);
    }
  });

  it("imports native areaIndex=0 overflow offsets into the northern area cleanly", () => {
    const bp = makeBlueprintEnvelope(
      [
        {
          index: 0,
          parentIndex: -1,
          tropicAnchor: 0,
          areaSegments: 200,
          anchorLocalOffsetX: 0,
          anchorLocalOffsetY: 0,
          width: 6,
          height: 2,
        },
        {
          index: 1,
          parentIndex: 0,
          tropicAnchor: 0,
          areaSegments: 160,
          anchorLocalOffsetX: 0,
          anchorLocalOffsetY: 2,
          width: 5,
          height: 3,
        },
      ],
      [
        makeRecord(0, ItemId.ConveyorBeltMkIII, {
          areaIndex: 0,
          localOffsetX: 0,
          localOffsetY: 0,
        }),
        makeRecord(1, ItemId.ConveyorBeltMkIII, {
          areaIndex: 0,
          localOffsetX: 0,
          localOffsetY: 3,
        }),
      ],
    );

    const factory = blueprintToFactory(bp);
    const [south, north] = [...factory.buildings];
    expect(south?.kind === BuildingKind.ConveyorBelt && south.position.y).toBe(79);
    expect(north?.kind === BuildingKind.ConveyorBelt && north.position.y).toBe(82);
    expect(diagnoseFactory(factory)).toEqual([]);
  });

  it("aligns non-zero tropicAnchor and anchorLocalOffsetX on 4:3 import and round-trips", () => {
    const bp = makeBlueprintEnvelope(
      [
        {
          index: 0,
          parentIndex: -1,
          tropicAnchor: 0,
          areaSegments: 160,
          anchorLocalOffsetX: 0,
          anchorLocalOffsetY: 0,
          width: 10,
          height: 2,
        },
        {
          index: 1,
          parentIndex: 0,
          tropicAnchor: 3,
          areaSegments: 120,
          anchorLocalOffsetX: 2,
          anchorLocalOffsetY: 2,
          width: 8,
          height: 2,
        },
      ],
      [
        makeRecord(0, ItemId.TeslaTower, {
          areaIndex: 0,
          localOffsetX: 0,
          localOffsetY: 0,
        }),
        makeRecord(1, ItemId.TeslaTower, {
          areaIndex: 1,
          localOffsetX: 0,
          localOffsetY: 3,
        }),
      ],
    );

    const factory = blueprintToFactory(bp);
    expect(factory.buildings.size).toBe(2);
    expect(diagnoseFactory(factory)).toEqual([]);

    const reexported = factoryToBlueprint(factory);
    expect(reexported.areas).toHaveLength(2);
    expect(reexported.areas.map((a) => a.areaSegments)).toEqual([160, 120]);
    const reimported = blueprintToFactory(decodeBlueprint(encodeBlueprint(reexported)));
    expect(reimported.buildings.size).toBe(2);
  });

  it("round-trips a 3-area 160->120->100 blueprint across two tropics", () => {
    const factory = createFactory();
    editFactory(factory, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 128, z: 0 } });
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 145, z: 0 } });
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 162, z: 0 } });
    });

    const bp = factoryToBlueprint(factory);
    expect(bp.areas).toHaveLength(3);
    expect(bp.areas.map((a) => a.areaSegments)).toEqual([160, 120, 100]);
    expect(bp.primaryAreaIdx).toBe(0);

    const rt = blueprintToFactory(decodeBlueprint(encodeBlueprint(bp)));
    expect(rt.buildings.size).toBe(3);
    expect(diagnoseFactory(rt)).toEqual([]);
  });

  it("exports southern hemisphere 160->200 with primaryAreaIdx=1 and negative anchorLocalOffsetY", () => {
    const factory = createFactory();
    editFactory(factory, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: -82, z: 0 } });
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: -78, z: 0 } });
    });

    const bp = factoryToBlueprint(factory);
    expect(bp.areas).toHaveLength(2);
    expect(bp.primaryAreaIdx).toBe(1);
    expect(bp.areas.map((a) => a.areaSegments)).toEqual([160, 200]);
    expect(bp.areas[0]?.parentIndex).toBe(1);
    expect(bp.areas[0]?.anchorLocalOffsetY).toBeLessThan(0);

    const rt = blueprintToFactory(decodeBlueprint(encodeBlueprint(bp)));
    expect(rt.buildings.size).toBe(2);
    expect(diagnoseFactory(rt)).toEqual([]);
  });

  it("round-trips a polar Band 9<->10 (16->8) crossing", () => {
    const factory = createFactory();
    editFactory(factory, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 238, z: 0 } });
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 243, z: 0 } });
    });

    const bp = factoryToBlueprint(factory);
    expect(bp.areas).toHaveLength(2);
    expect(bp.areas.map((a) => a.areaSegments)).toEqual([16, 8]);

    const rt = blueprintToFactory(decodeBlueprint(encodeBlueprint(bp)));
    expect(rt.buildings.size).toBe(2);
    expect(diagnoseFactory(rt)).toEqual([]);
  });

  it("round-trips North and South polar cap Band 10<->11 (8<->4) including exact pole rows ±250", () => {
    // North Pole: Band 10 (y=244..245) + Band 11 (y=246..250, exact pole with arbitrary x=500 that must not inflate width)
    const north = createFactory();
    editFactory(north, (d) => {
      const b244 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 244, z: 2 },
      });
      const b245 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 245, z: 2 },
      });
      const b246 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 246, z: 2 },
      });
      const b247 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 247, z: 2 },
      });
      const b248 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 248, z: 2 },
      });
      const b249 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 249, z: 2 },
      });
      const b250 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 500, y: 250, z: 2 },
      });
      d.buildings.connect(b244, b245);
      d.buildings.connect(b245, b246);
      d.buildings.connect(b246, b247);
      d.buildings.connect(b247, b248);
      d.buildings.connect(b248, b249);
      d.buildings.connect(b249, b250);
    });

    const northBp = factoryToBlueprint(north);
    expect(northBp.areas.map((a) => a.areaSegments)).toEqual([8, 4]);
    expect(northBp.primaryAreaIdx).toBe(0);
    expect(northBp.areas[0]?.width).toBe(1);
    expect(northBp.areas[1]?.width).toBe(1);
    expect(northBp.buildings[6]?.localOffsetX).toBe(0);

    const northRt = blueprintToFactory(decodeBlueprint(encodeBlueprint(northBp)));
    expect(northRt.buildings.size).toBe(7);
    expect(diagnoseFactory(northRt)).toEqual([]);

    // South Pole: Band 11 (y=-250..-246) -> Band 10 (y=-245..-244)
    const south = createFactory();
    editFactory(south, (d) => {
      const s250 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: -250, z: 2 },
      });
      const s249 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: -249, z: 2 },
      });
      const s248 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: -248, z: 2 },
      });
      const s247 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: -247, z: 2 },
      });
      const s246 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: -246, z: 2 },
      });
      const s245 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: -245, z: 2 },
      });
      d.buildings.connect(s245, s246);
      d.buildings.connect(s246, s247);
      d.buildings.connect(s247, s248);
      d.buildings.connect(s248, s249);
      d.buildings.connect(s249, s250);
    });

    const southBp = factoryToBlueprint(south);
    expect(southBp.areas.map((a) => a.areaSegments)).toEqual([4, 8]);
    expect(southBp.primaryAreaIdx).toBe(1);
    expect(southBp.areas[0]?.parentIndex).toBe(1);
    expect(southBp.areas[0]?.anchorLocalOffsetY).toBeLessThan(0);

    const southRt = blueprintToFactory(decodeBlueprint(encodeBlueprint(southBp)));
    expect(southRt.buildings.size).toBe(6);
    expect(diagnoseFactory(southRt)).toEqual([]);
  });

  it("round-trips a full 23-zone planetary blueprint spanning South Pole to North Pole", () => {
    const factory = createFactory();
    editFactory(factory, (d) => {
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkIII, position: { x: 0, y: -249, z: 4 } });
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkIII, position: { x: 0, y: 0, z: 4 } });
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkIII, position: { x: 0, y: 249, z: 4 } });
    });

    const bp = factoryToBlueprint(factory);
    expect(bp.areas).toHaveLength(23);
    expect(bp.primaryAreaIdx).toBe(11);
    expect(bp.areas[0]?.areaSegments).toBe(4);
    expect(bp.areas[11]?.areaSegments).toBe(200);
    expect(bp.areas[22]?.areaSegments).toBe(4);

    const rt = blueprintToFactory(decodeBlueprint(encodeBlueprint(bp)));
    expect(rt.buildings.size).toBe(3);
    expect(diagnoseFactory(rt)).toEqual([]);
    const ys = [...rt.buildings]
      .map((b) => (b.kind === BuildingKind.ConveyorBelt ? b.position.y : 0))
      .sort((a, b) => a - b);
    expect(ys).toEqual([-249, 0, 249]);
  });

  it("normalizes exact-pole localOffsetX to 0 and round-trips single-area polar layouts cleanly", () => {
    // Belt at (0, 249, 2) connected to exact North Pole (500, 250, 2)
    const poleSingle = createFactory();
    editFactory(poleSingle, (d) => {
      const a = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 249, z: 2 },
      });
      const b = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 500, y: 250, z: 2 },
      });
      d.buildings.connect(a, b);
    });
    expect(diagnoseFactory(poleSingle)).toEqual([]);

    const poleBp = factoryToBlueprint(poleSingle);
    expect(poleBp.areas).toHaveLength(1);
    expect(poleBp.areas[0]?.areaSegments).toBe(4);
    expect(poleBp.areas[0]?.width).toBe(1);
    expect(poleBp.areas[0]?.height).toBe(2);
    expect(poleBp.buildings.map((b) => b.localOffsetX)).toEqual([0, 0]);

    const poleRt = blueprintToFactory(decodeBlueprint(encodeBlueprint(poleBp)));
    expect(poleRt.buildings.size).toBe(2);
    expect(diagnoseFactory(poleRt)).toEqual([]);

    // Tight near-pole east-west belt on row 249 (3 polar cells = 1.14m; >2.30m if stretched onto row 246)
    const tightPolar = createFactory();
    editFactory(tightPolar, (d) => {
      const a = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 249, z: 2 },
      });
      const b = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 150, y: 249, z: 2 },
      });
      d.buildings.connect(a, b);
    });
    expect(diagnoseFactory(tightPolar)).toEqual([]);
    const tightBp = factoryToBlueprint(tightPolar);
    const tightRt = blueprintToFactory(decodeBlueprint(encodeBlueprint(tightBp)));
    expect(tightRt.buildings.size).toBe(2);
    expect(diagnoseFactory(tightRt)).toEqual([]);

    // Vertical belt at the exact North Pole (yaw=90) must keep localOffsetX === 0 after vertical taper
    const poleVert = createFactory();
    editFactory(poleVert, (d) => {
      const low = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 250, z: 0 },
        yaw: 90,
      });
      const high = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 250, z: 1 },
        yaw: 90,
      });
      d.buildings.connect(low, high);
    });
    const poleVertBp = factoryToBlueprint(poleVert);
    expect(poleVertBp.buildings.map((b) => b.localOffsetX)).toEqual([0, 0]);
    const poleVertRt = blueprintToFactory(decodeBlueprint(encodeBlueprint(poleVertBp)));
    expect(poleVertRt.buildings.size).toBe(2);
    expect(diagnoseFactory(poleVertRt)).toEqual([]);
  });

  it("preserves valid modern v2 patch=0 anchorLocalOffsetX=17 on polar-cap areas", () => {
    const factory = createFactory();
    editFactory(factory, (d) => {
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkIII, position: { x: 0, y: 245, z: 2 } });
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkIII, position: { x: 0, y: 247, z: 2 } });
    });
    const canonical = factoryToBlueprint(factory);
    const patch1Bp: Blueprint = {
      ...canonical,
      patch: 1,
      areas: canonical.areas.map((a, idx) =>
        idx === 1 ? { ...a, anchorLocalOffsetX: 17 } : { ...a },
      ),
    };
    const patch0Bp: Blueprint = {
      ...patch1Bp,
      patch: 0,
    };

    const fromPatch1 = blueprintToFactory(patch1Bp);
    const fromPatch0 = blueprintToFactory(patch0Bp);
    const xs1 = [...fromPatch1.buildings].map((b) =>
      b.kind === BuildingKind.ConveyorBelt ? b.position.x : -1,
    );
    const xs0 = [...fromPatch0.buildings].map((b) =>
      b.kind === BuildingKind.ConveyorBelt ? b.position.x : -1,
    );
    expect(xs0).toEqual(xs1);
    expect(xs0).toEqual([0, 150]);

    // Meanwhile, a genuine legacy binary v0 payload (version=0, omitting v2 patch+hasReform tail)
    // is repaired by `@dspws/blueprint` during binary decoding before reaching `blueprintToFactory`.
    const v2Bytes = encodeBlueprintPayload(patch1Bp);
    const v0Bytes = v2Bytes.slice(0, v2Bytes.length - 5);
    new DataView(v0Bytes.buffer, v0Bytes.byteOffset, v0Bytes.byteLength).setInt32(0, 0, true);
    const decodedV0Payload = decodeBlueprintPayload(v0Bytes);
    expect(decodedV0Payload.areas[1]?.anchorLocalOffsetX).toBe(0);
    const fromLegacyV0 = blueprintToFactory({ ...patch1Bp, ...decodedV0Payload });
    const xsLegacy = [...fromLegacyV0.buildings].map((b) =>
      b.kind === BuildingKind.ConveyorBelt ? b.position.x : -1,
    );
    expect(xsLegacy).toEqual([0, 0]);
  });

  it("does not falsely expand a gapped Band 10 ring when paired with a Band 11 point, and validates empty single-area metadata", () => {
    const gapped = createFactory();
    editFactory(gapped, (d) => {
      // 39 of 40 cells in Band 10 (missing x=975 -> gap=50 > band10.stepX=25)
      for (let i = 0; i < 39; i += 1) {
        d.buildings.add({
          itemId: ItemId.ConveyorBeltMkIII,
          position: { x: i * 25, y: 243, z: 2 },
        });
      }
      d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 247, z: 2 },
      });
    });

    const gappedBp = factoryToBlueprint(gapped);
    expect(gappedBp.areas.map((a) => a.areaSegments)).toEqual([8, 4]);
    expect(gappedBp.areas[0]?.width).toBe(39);

    // Empty single-area blueprints must still enforce parentIndex, known areaSegments, and band capacity
    const emptyBase = makeBlueprintEnvelope(
      [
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
      [],
    );
    expect(blueprintToFactory(emptyBase).buildings.size).toBe(0);
    expect(() =>
      blueprintToFactory({
        ...emptyBase,
        areas: [{ ...emptyBase.areas[0]!, areaSegments: 99 }],
      }),
    ).toThrow();
    expect(() =>
      blueprintToFactory({
        ...emptyBase,
        areas: [{ ...emptyBase.areas[0]!, parentIndex: 3 }],
      }),
    ).toThrow();
    expect(() =>
      blueprintToFactory({
        ...emptyBase,
        areas: [{ ...emptyBase.areas[0]!, areaSegments: 4, height: 10 }],
      }),
    ).toThrow();
  });

  it("preserves non-equatorial single-area areaSegments, 360-deg rings, and vertical belt idempotency", () => {
    // Full 200-cell closed belt ring in Band 6 (areaSegments = 40, stepX = 5)
    const band6 = createFactory();
    editFactory(band6, (d) => {
      const belts = [];
      for (let i = 0; i < 200; i += 1) {
        belts.push(
          d.buildings.add({
            itemId: ItemId.ConveyorBeltMkIII,
            position: { x: i * 5, y: 215, z: 2 },
          }),
        );
      }
      for (let i = 0; i < 200; i += 1) {
        d.buildings.connect(belts[i]!, belts[(i + 1) % 200]!);
      }
    });

    const bp1 = factoryToBlueprint(band6);
    expect(bp1.areas).toHaveLength(1);
    expect(bp1.areas[0]?.areaSegments).toBe(40);
    expect(bp1.areas[0]?.width).toBe(200);

    const rt1 = blueprintToFactory(decodeBlueprint(encodeBlueprint(bp1)));
    expect(rt1.buildings.size).toBe(200);
    expect(diagnoseFactory(rt1)).toEqual([]);
    const bp2 = factoryToBlueprint(rt1);
    expect(bp2.areas).toHaveLength(1);
    expect(bp2.areas[0]?.areaSegments).toBe(40);
    expect(bp2.areas[0]?.width).toBe(200);

    // Non-equatorial single-area vertical belt (y=100, yaw=90) must be idempotent across round-trips
    const vert = createFactory();
    editFactory(vert, (d) => {
      const b0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 100, z: 0 },
        yaw: 90,
      });
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 100, z: 1 },
        yaw: 90,
      });
      d.buildings.connect(b0, b1);
    });
    const vbp1 = factoryToBlueprint(vert);
    expect(vbp1.areas[0]?.areaSegments).toBe(160);
    const vrt1 = blueprintToFactory(decodeBlueprint(encodeBlueprint(vbp1)));
    const vbp2 = factoryToBlueprint(vrt1);
    const vrt2 = blueprintToFactory(decodeBlueprint(encodeBlueprint(vbp2)));
    const xs1 = [...vrt1.buildings].map((b) =>
      b.kind === BuildingKind.ConveyorBelt ? b.position.x : 0,
    );
    const xs2 = [...vrt2.buildings].map((b) =>
      b.kind === BuildingKind.ConveyorBelt ? b.position.x : 0,
    );
    expect(xs2).toEqual(xs1);

    // Reject unknown single-area areaSegments and single-area layouts taller than their band
    const badSeg: Blueprint = {
      ...vbp1,
      areas: [{ ...vbp1.areas[0]!, areaSegments: 99 }],
    };
    expect(() => blueprintToFactory(badSeg)).toThrow();
    const oversized: Blueprint = {
      ...vbp1,
      areas: [{ ...vbp1.areas[0]!, areaSegments: 4, height: 10 }],
      buildings: [
        { ...vbp1.buildings[0]!, localOffsetY: 0 },
        { ...vbp1.buildings[1]!, localOffsetY: 8 },
      ],
    };
    expect(() => blueprintToFactory(oversized)).toThrow();
    // Non-empty single-area blueprints must also reject declared area.height exceeding band capacity
    // even when all building records sit on row 0.
    const declaredOversized: Blueprint = {
      ...vbp1,
      areas: [{ ...vbp1.areas[0]!, areaSegments: 4, height: 10 }],
    };
    expect(() => blueprintToFactory(declaredOversized)).toThrow();

    // Short single-area layouts carry no absolute latitude anchor, so non-equatorial re-import
    // lands on `band.firstRow` (`81` for Band 1) while preserving relative geometry.
    const vrt1Rows = [...vrt1.buildings].map((b) =>
      b.kind === BuildingKind.ConveyorBelt ? b.position.y : -1,
    );
    expect(vrt1Rows).toEqual([81, 81]);

    // When no row inside a non-equatorial band can satisfy an explicit link's native distance cap,
    // row selection falls back to `band.firstRow` and connection validation rejects with INVALID_BLUEPRINT.
    const unreachableBand10 = makeBlueprintEnvelope(
      [
        {
          index: 0,
          parentIndex: -1,
          tropicAnchor: 0,
          areaSegments: 8,
          anchorLocalOffsetX: 0,
          anchorLocalOffsetY: 0,
          width: 21,
          height: 1,
        },
      ],
      [
        {
          index: 0,
          areaIndex: 0,
          localOffsetX: 0,
          localOffsetY: 0,
          localOffsetZ: 0,
          yaw: 0,
          itemId: ItemId.ConveyorBeltMkIII,
          modelIndex: 37,
          outputObjIndex: 1,
          inputObjIndex: -1,
          outputToSlot: 1,
          inputFromSlot: 0,
          outputFromSlot: 0,
          inputToSlot: 1,
          outputOffset: 0,
          inputOffset: 0,
          recipeId: 0,
          filterId: 0,
          parameters: new Int32Array(0),
        },
        {
          index: 1,
          areaIndex: 0,
          localOffsetX: 20,
          localOffsetY: 0,
          localOffsetZ: 0,
          yaw: 0,
          itemId: ItemId.ConveyorBeltMkIII,
          modelIndex: 37,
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
      ],
    );
    expect(() => blueprintToFactory(unreachableBand10)).toThrow(
      /exceeds native placement distance/i,
    );
  });

  it("exports a 360-degree Band 11 polar-cap belt ring with width=20 and preserves the closed loop", () => {
    const band11 = createFactory();
    editFactory(band11, (d) => {
      const belts = [];
      for (let i = 0; i < 20; i += 1) {
        belts.push(
          d.buildings.add({
            itemId: ItemId.ConveyorBeltMkIII,
            position: { x: i * 50, y: 246, z: 2 },
          }),
        );
      }
      for (let i = 0; i < 20; i += 1) {
        d.buildings.connect(belts[i]!, belts[(i + 1) % 20]!);
      }
    });

    const bp1 = factoryToBlueprint(band11);
    expect(bp1.areas).toHaveLength(1);
    expect(bp1.areas[0]?.areaSegments).toBe(4);
    expect(bp1.areas[0]?.width).toBe(20);

    const rt1 = blueprintToFactory(decodeBlueprint(encodeBlueprint(bp1)));
    expect(rt1.buildings.size).toBe(20);
    expect(diagnoseFactory(rt1)).toEqual([]);
    const rtBelts = [...rt1.buildings];
    const last = rtBelts[19]!;
    const first = rtBelts[0]!;
    expect(last.kind === BuildingKind.ConveyorBelt && last.outputBelt?.id).toBe(first.id);

    const bp2 = factoryToBlueprint(rt1);
    expect(bp2.areas).toHaveLength(1);
    expect(bp2.areas[0]?.areaSegments).toBe(4);
    expect(bp2.areas[0]?.width).toBe(20);
  });

  it("exports a 360-degree equatorial belt ring with width=1000 and preserves the closed loop", () => {
    const factory = createFactory();
    editFactory(factory, (d) => {
      const belts = [];
      for (let x = 0; x < 1000; x += 1) {
        belts.push(
          d.buildings.add({
            itemId: ItemId.ConveyorBeltMkIII,
            position: { x, y: 0, z: 0 },
          }),
        );
      }
      for (let x = 0; x < 1000; x += 1) {
        d.buildings.connect(belts[x]!, belts[(x + 1) % 1000]!);
      }
    });

    const bp = factoryToBlueprint(factory);
    expect(bp.areas).toHaveLength(1);
    expect(bp.areas[0]?.width).toBe(1000);

    const rt = blueprintToFactory(decodeBlueprint(encodeBlueprint(bp)));
    expect(rt.buildings.size).toBe(1000);
    expect(diagnoseFactory(rt)).toEqual([]);
    const rtBelts = [...rt.buildings];
    const last = rtBelts[999]!;
    const first = rtBelts[0]!;
    expect(last.kind === BuildingKind.ConveyorBelt && last.outputBelt?.id).toBe(first.id);
  });

  it("exports a small factory straddling the 0/1000 seam with compact width", () => {
    const factory = createFactory();
    editFactory(factory, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 998, y: 0, z: 0 } });
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 2, y: 0, z: 0 } });
    });

    const bp = factoryToBlueprint(factory);
    expect(bp.areas).toHaveLength(1);
    expect(bp.areas[0]?.width).toBeLessThanOrEqual(6);

    const rt = blueprintToFactory(decodeBlueprint(encodeBlueprint(bp)));
    expect(rt.buildings.size).toBe(2);
    expect(diagnoseFactory(rt)).toEqual([]);
  });

  it("preserves vertical belt micro-slope taper on a non-equatorial band and across 0/1000 seam", () => {
    const factory = createFactory();
    editFactory(factory, (d) => {
      const a0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 0, y: 140, z: 0 },
      });
      const a1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 0, y: 140, z: 1 },
      });
      d.buildings.connect(a0, a1);

      const s0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 999, y: 0, z: 0 },
      });
      const s1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 999, y: 0, z: 1 },
      });
      d.buildings.connect(s0, s1);
    });

    const bp = factoryToBlueprint(factory);
    const rt = blueprintToFactory(decodeBlueprint(encodeBlueprint(bp)));
    expect(rt.buildings.size).toBe(4);
    expect(diagnoseFactory(rt)).toEqual([]);
  });
});
