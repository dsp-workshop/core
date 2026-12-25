import {
  BuildingKind,
  createFactory,
  DiagnosticCode,
  diagnoseFactory,
  diagnoseMerge,
  editFactory,
  ItemId,
} from "@dspws/core";
import { describe, expect, it } from "vitest";
import { BUILDING_SPECS } from "../../src/catalog.js";
import { computeSphericalSlotGrid, PLANET_ZONES } from "../../src/math/planet.js";
import { eulerYawPitchTiltToQuat } from "../../src/math/vec3.js";

function slotGridAt(
  itemId: keyof typeof BUILDING_SPECS,
  pos: { x: number; y: number; z: number },
  yaw: number,
  index: number,
) {
  const local = BUILDING_SPECS[itemId].slotPoses[index];
  if (!local) throw new Error(`Missing slot ${index} on item ${itemId}`);
  return computeSphericalSlotGrid(pos, yaw, local.position);
}

describe("Planetary spherical diagnostics and cross-zone compatibility", () => {
  it("detects cross-pole ILS STATION_TOO_CLOSE at y=240 (opposite longitudes ~25.14m < 29m)", () => {
    const tooClose = createFactory();
    editFactory(tooClose, (d) => {
      d.buildings.add({
        itemId: ItemId.InterstellarLogisticsStation,
        position: { x: 0, y: 240, z: 0 },
      });
      d.buildings.add({
        itemId: ItemId.InterstellarLogisticsStation,
        position: { x: 500, y: 240, z: 0 },
      });
    });
    expect(diagnoseFactory(tooClose).map((d) => d.code)).toContain(
      DiagnosticCode.STATION_TOO_CLOSE,
    );

    const safe = createFactory();
    editFactory(safe, (d) => {
      d.buildings.add({
        itemId: ItemId.InterstellarLogisticsStation,
        position: { x: 0, y: 235, z: 0 },
      });
      d.buildings.add({
        itemId: ItemId.InterstellarLogisticsStation,
        position: { x: 500, y: 235, z: 0 },
      });
    });
    expect(diagnoseFactory(safe)).toEqual([]);
  });

  it("supports cross-pole SatelliteSubstation power coverage and 0/1000 seam power links", () => {
    const polar = createFactory();
    let subId = 0;
    let asmId = 0;
    editFactory(polar, (d) => {
      subId = d.buildings.add({
        itemId: ItemId.SatelliteSubstation,
        position: { x: 0, y: 240, z: 0 },
      }).id;
      asmId = d.buildings.add({
        itemId: ItemId.AssemblingMachineMkI,
        position: { x: 500, y: 240, z: 0 },
      }).id;
    });
    const sub = polar.buildings.get(subId);
    expect(
      sub?.kind === BuildingKind.SatelliteSubstation &&
        sub.resolvePoweredBuildings().map((b) => b.id),
    ).toContain(asmId);

    const seam = createFactory();
    let t1Id = 0;
    let t2Id = 0;
    editFactory(seam, (d) => {
      t1Id = d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 998, y: 0, z: 0 } }).id;
      t2Id = d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 2, y: 0, z: 0 } }).id;
    });
    const t1 = seam.buildings.get(t1Id);
    expect(
      t1?.kind === BuildingKind.TeslaTower && t1.resolveConnectedPowerNodes().map((b) => b.id),
    ).toContain(t2Id);
  });

  it("supports standalone single-band cross-latitude checks and 90-degree local rotation", () => {
    const band0Source = createFactory();
    editFactory(band0Source, (d) => {
      const b0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 0, z: 0 },
      });
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 1, y: 0, z: 0 },
      });
      d.buildings.connect(b0, b1);
    });

    // Band 0 -> Band 1 clean
    expect(diagnoseMerge(createFactory(), band0Source, { anchor: { x: 0, y: 125, z: 0 } })).toEqual(
      [],
    );

    // 90-degree rotation inside Band 1 keeps local square grid valid
    expect(
      diagnoseMerge(createFactory(), band0Source, { anchor: { x: 0, y: 125, z: 0 }, yaw: 90 }),
    ).toEqual([]);

    // Band 2 -> Band 1 (high-to-low) clean
    const band2Source = createFactory();
    const band2Step = PLANET_ZONES[12]!.stepX; // Band 2 North
    editFactory(band2Source, (d) => {
      const b0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 140, z: 0 },
      });
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: band2Step, y: 140, z: 0 },
      });
      d.buildings.connect(b0, b1);
    });
    expect(
      diagnoseMerge(createFactory(), band2Source, {
        origin: { x: 0, y: 140, z: 0 },
        anchor: { x: 0, y: 100, z: 0 },
      }),
    ).toEqual([]);

    // Crossing tropic during single-band paste emits BLUEPRINT_AREA_CROSS_TROPIC
    expect(
      diagnoseMerge(createFactory(), band0Source, {
        origin: { x: 0, y: 0, z: 0 },
        anchor: { x: 0, y: 80, z: 0 },
        yaw: -90,
      }).some((d) => d.code === DiagnosticCode.BLUEPRINT_AREA_CROSS_TROPIC),
    ).toBe(true);

    // Exceeding destination band circumference emits OUT_OF_LONGITUDE_BOUNDS
    const wideBelt = createFactory();
    editFactory(wideBelt, (d) => {
      for (const x of [0, 200, 400, 600, 800, 850]) {
        d.buildings.add({ itemId: ItemId.TeslaTower, position: { x, y: 0, z: 0 } });
      }
    });
    expect(
      diagnoseMerge(createFactory(), wideBelt, {
        origin: { x: 0, y: 0, z: 0 },
        anchor: { x: 0, y: 120, z: 0 },
      }).some((d) => d.code === DiagnosticCode.OUT_OF_LONGITUDE_BOUNDS),
    ).toBe(true);
  });

  it("enforces native multi-area ratio, flip, meridian anchor alignment, and polar space checks", () => {
    const ratio54 = createFactory();
    editFactory(ratio54, (d) => {
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 78, z: 0 } });
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 82, z: 0 } });
    });

    // Exact match at 28.8 deg N
    expect(
      diagnoseMerge(createFactory(), ratio54, {
        origin: { x: 0, y: 80, z: 0 },
        anchor: { x: 0, y: 80, z: 0 },
      }),
    ).toEqual([]);

    // Same 5:4 ratio reuse at 64.8 deg N (100:80, xScale = 2)
    expect(
      diagnoseMerge(createFactory(), ratio54, {
        origin: { x: 0, y: 80, z: 0 },
        anchor: { x: 0, y: 180, z: 0 },
      }),
    ).toEqual([]);

    // Hemisphere flip yaw=180 at -28.8 deg S (160:200)
    expect(
      diagnoseMerge(createFactory(), ratio54, {
        origin: { x: 0, y: 80, z: 0 },
        anchor: { x: 0, y: -80, z: 0 },
        yaw: 180,
      }),
    ).toEqual([]);

    // Wrong ratio at 46.8 deg N (160:120 = 4:3)
    expect(
      diagnoseMerge(createFactory(), ratio54, {
        origin: { x: 0, y: 80, z: 0 },
        anchor: { x: 0, y: 130, z: 0 },
      }).map((d) => d.code),
    ).toContain(DiagnosticCode.BLUEPRINT_WRONG_TROPIC_RATIO);

    // Non-0/180 rotation rejected with BLUEPRINT_WRONG_TROPIC_RATIO
    expect(
      diagnoseMerge(createFactory(), ratio54, {
        origin: { x: 0, y: 80, z: 0 },
        anchor: { x: 0, y: 80, z: 0 },
        yaw: 90,
      }).map((d) => d.code),
    ).toContain(DiagnosticCode.BLUEPRINT_WRONG_TROPIC_RATIO);

    // Misaligned meridian anchor (x=1 on 200:160, x=2 on 100:80)
    expect(
      diagnoseMerge(createFactory(), ratio54, {
        origin: { x: 0, y: 80, z: 0 },
        anchor: { x: 1, y: 80, z: 0 },
      }).map((d) => d.code),
    ).toContain(DiagnosticCode.BLUEPRINT_NOT_ALIGN_TROPIC_ANCHOR);
    expect(
      diagnoseMerge(createFactory(), ratio54, {
        origin: { x: 0, y: 80, z: 0 },
        anchor: { x: 2, y: 180, z: 0 },
      }).map((d) => d.code),
    ).toContain(DiagnosticCode.BLUEPRINT_NOT_ALIGN_TROPIC_ANCHOR);

    // Pushed past polar cap -> BLUEPRINT_AREA_NOT_ENOUGH_SPACE
    expect(
      diagnoseMerge(createFactory(), ratio54, {
        origin: { x: 0, y: 80, z: 0 },
        anchor: { x: 0, y: 245, z: 0 },
      }).map((d) => d.code),
    ).toContain(DiagnosticCode.BLUEPRINT_AREA_NOT_ENOUGH_SPACE);
  });

  it("handles high-latitude (y=240, 86.4 deg N) sorter slot connection and vertical stacking cleanly", () => {
    const factory = createFactory();
    const labLayerZ = BUILDING_SPECS[ItemId.MatrixLab].lapJoint.y / (4 / 3);
    editFactory(factory, (d) => {
      const asmPos = { x: 0, y: 240, z: 0 };
      const asm = d.buildings.add({
        itemId: ItemId.AssemblingMachineMkI,
        position: asmPos,
        yaw: 0,
      });
      const sPos = slotGridAt(ItemId.AssemblingMachineMkI, asmPos, 0, 0);
      const rot = eulerYawPitchTiltToQuat(0, 0, 0);
      const sorter = d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: sPos, rotation: rot },
        output: { position: { x: sPos.x, y: sPos.y - 1, z: sPos.z }, rotation: rot },
      });
      d.buildings.connect(asm.slots[0]!, sorter);

      const lab0 = d.buildings.add({
        itemId: ItemId.MatrixLab,
        position: { x: 250, y: 240, z: 0 },
      });
      const lab1 = d.buildings.add({
        itemId: ItemId.MatrixLab,
        position: { x: 250, y: 240, z: labLayerZ },
      });
      d.buildings.stack(lab1, lab0);
    });

    expect(diagnoseFactory(factory)).toEqual([]);
  });
});
