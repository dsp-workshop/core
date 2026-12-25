import {
  type Blueprint,
  type BlueprintBuilding,
  BlueprintLayout,
  decodeBlueprint,
  encodeBlueprint,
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
