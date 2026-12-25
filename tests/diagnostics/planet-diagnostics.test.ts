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
import { eulerYawPitchTiltToQuat, toWorld, vec3DistanceSq } from "../../src/math/vec3.js";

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
    const band2Step = PLANET_ZONES[13]!.stepX; // Band 2 North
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
        anchor: { x: 0, y: 250, z: 0 },
      }).map((d) => d.code),
    ).toContain(DiagnosticCode.BLUEPRINT_AREA_NOT_ENOUGH_SPACE);

    // Polar cap 2-area (8 -> 4) must NOT ratio-reuse onto 16 -> 8 (same 2:1 ratio)
    const polar84 = createFactory();
    editFactory(polar84, (d) => {
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkIII, position: { x: 0, y: 244, z: 2 } });
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkIII, position: { x: 0, y: 247, z: 2 } });
    });
    expect(
      diagnoseMerge(createFactory(), polar84, {
        origin: { x: 0, y: 245, z: 0 },
        anchor: { x: 50, y: 245, z: 0 },
      }),
    ).toEqual([]);
    expect(
      diagnoseMerge(createFactory(), polar84, {
        origin: { x: 0, y: 245, z: 0 },
        anchor: { x: 0, y: -245, z: 0 },
        yaw: 180,
      }),
    ).toEqual([]);
    expect(
      diagnoseMerge(createFactory(), polar84, {
        origin: { x: 0, y: 245, z: 0 },
        anchor: { x: 0, y: 240, z: 0 },
      }).map((d) => d.code),
    ).toContain(DiagnosticCode.BLUEPRINT_WRONG_TROPIC_RATIO);

    // Non-polar-cap 2-area source (16 -> 8) MAY ratio-reuse onto polar-cap target (8 -> 4, 2:1)
    const nonPolar168 = createFactory();
    editFactory(nonPolar168, (d) => {
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkIII, position: { x: 0, y: 240, z: 2 } });
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkIII, position: { x: 25, y: 241, z: 2 } });
    });
    const toPolarOpts = {
      origin: { x: 0, y: 240, z: 0 },
      anchor: { x: 0, y: 245, z: 0 },
    };
    expect(diagnoseMerge(createFactory(), nonPolar168, toPolarOpts)).toEqual([]);
    const mergedToPolar = createFactory();
    editFactory(mergedToPolar, (d) => {
      d.merge(nonPolar168, toPolarOpts);
    });
    const mergedXs = [...mergedToPolar.buildings].map((b) =>
      b.kind === BuildingKind.ConveyorBelt ? b.position.x : -1,
    );
    expect(mergedXs).toEqual([0, 50]);
    expect(diagnoseFactory(mergedToPolar)).toEqual([]);
  });

  it("rotates rigidly around exact poles without spurious yaw compensation or collapsing off-pole parts", () => {
    // Pure in-place rotation at exact North and South Poles with non-zero origin.x === anchor.x
    for (const poleY of [250, -250] as const) {
      const single = createFactory();
      editFactory(single, (d) => {
        d.buildings.add({
          itemId: ItemId.AssemblingMachineMkI,
          position: { x: 100, y: poleY, z: 0 },
          yaw: 0,
        });
      });
      for (const yaw of [90, 180, 270] as const) {
        const merged = createFactory();
        editFactory(merged, (d) => {
          d.merge(single, {
            origin: { x: 100, y: poleY, z: 0 },
            anchor: { x: 100, y: poleY, z: 0 },
            yaw,
          });
        });
        const [asm] = [...merged.buildings];
        expect(
          asm?.kind === BuildingKind.AssemblingMachine && asm.yaw,
          `poleY=${poleY} yaw=${yaw}`,
        ).toBe(yaw);
      }
    }

    // Off-pole belt + exact-pole belt rotated around North Pole must preserve 3D separation (~3.824m)
    const polarPair = createFactory();
    editFactory(polarPair, (d) => {
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkIII, position: { x: 0, y: 247, z: 2 } });
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkIII, position: { x: 0, y: 250, z: 2 } });
    });
    const srcDist = Math.sqrt(
      vec3DistanceSq(toWorld({ x: 0, y: 247, z: 2 }), toWorld({ x: 0, y: 250, z: 2 })),
    );
    for (const yaw of [90, 180, 270] as const) {
      const opts = {
        origin: { x: 0, y: 250, z: 0 },
        anchor: { x: 0, y: 250, z: 0 },
        yaw,
      };
      expect(diagnoseMerge(createFactory(), polarPair, opts)).toEqual([]);
      const merged = createFactory();
      editFactory(merged, (d) => {
        d.merge(polarPair, opts);
      });
      const [a, b] = [...merged.buildings];
      expect(a?.kind === BuildingKind.ConveyorBelt && b?.kind === BuildingKind.ConveyorBelt).toBe(
        true,
      );
      if (a?.kind === BuildingKind.ConveyorBelt && b?.kind === BuildingKind.ConveyorBelt) {
        expect(a.position.y).toBe(247);
        expect(b.position.y).toBe(250);
        expect(Math.sqrt(vec3DistanceSq(toWorld(a.position), toWorld(b.position)))).toBeCloseTo(
          srcDist,
          3,
        );
      }
      expect(diagnoseFactory(merged)).toEqual([]);
    }

    // Off-pole single-zone vertical pair rotated 90° onto anchor y=250 follows native DSP lat/lon
    // placement (collapsing the east-west span onto the degenerate pole) and is flagged as BELT_OVERLAP.
    const offPoleLine = createFactory();
    editFactory(offPoleLine, (d) => {
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkIII, position: { x: 0, y: 246, z: 2 } });
      d.buildings.add({ itemId: ItemId.ConveyorBeltMkIII, position: { x: 0, y: 249, z: 2 } });
    });
    expect(
      diagnoseMerge(createFactory(), offPoleLine, {
        origin: { x: 0, y: 246, z: 0 },
        anchor: { x: 0, y: 250, z: 0 },
        yaw: 90,
      }).map((d) => d.code),
    ).toContain(DiagnosticCode.BELT_OVERLAP);
  });

  it("keeps near-pole meridian basis (y=249.96) uncompensated under east-west shifts", () => {
    // Near-pole y=249.96 still has a full meridian basis in sphericalBasis -> east-west shift must keep yaw=0
    const nearPole = createFactory();
    editFactory(nearPole, (d) => {
      const asmPos = { x: 0, y: 249.96, z: 0 };
      const asm = d.buildings.add({
        itemId: ItemId.AssemblingMachineMkI,
        position: asmPos,
        yaw: 0,
      });
      const belt = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 247, z: 0 },
      });
      const spec = BUILDING_SPECS[ItemId.AssemblingMachineMkI];
      let bestSlot = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < spec.slotPoses.length; i += 1) {
        const sg = slotGridAt(ItemId.AssemblingMachineMkI, asmPos, 0, i);
        const dist = vec3DistanceSq(toWorld(sg), toWorld({ x: 0, y: 247, z: 0 }));
        if (dist < bestDist) {
          bestDist = dist;
          bestSlot = i;
        }
      }
      const sPos = slotGridAt(ItemId.AssemblingMachineMkI, asmPos, 0, bestSlot);
      const rot = eulerYawPitchTiltToQuat(0, 0, 0);
      const sorter = d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: sPos, rotation: rot },
        output: { position: { x: 0, y: 247, z: 0 }, rotation: rot },
      });
      d.buildings.connect(asm.slots[bestSlot]!, sorter);
      d.buildings.connect(sorter, belt);
    });
    expect(diagnoseFactory(nearPole)).toEqual([]);

    const shiftOpts = {
      origin: { x: 0, y: 249.96, z: 0 },
      anchor: { x: 250, y: 249.96, z: 0 },
      yaw: 0,
    };
    expect(diagnoseMerge(createFactory(), nearPole, shiftOpts)).toEqual([]);
    const shiftedNear = createFactory();
    editFactory(shiftedNear, (d) => {
      d.merge(nearPole, shiftOpts);
    });
    const shiftedAsm = [...shiftedNear.buildings].find(
      (b) => b.kind === BuildingKind.AssemblingMachine,
    );
    expect(shiftedAsm?.kind === BuildingKind.AssemblingMachine && shiftedAsm.yaw).toBe(0);
    expect(diagnoseFactory(shiftedNear)).toEqual([]);
  });

  it("compensates exact-pole building yaw (including real-game South Pole -249.99975) when rotating polar layouts or spinning around a pole", () => {
    for (const poleY of [250, -250, -249.99975] as const) {
      const ringY = poleY > 0 ? 247 : -247;
      const source = createFactory();
      editFactory(source, (d) => {
        const asmPos = { x: 0, y: poleY, z: 0 };
        const asm = d.buildings.add({
          itemId: ItemId.AssemblingMachineMkI,
          position: asmPos,
          yaw: 0,
        });
        const belt = d.buildings.add({
          itemId: ItemId.ConveyorBeltMkIII,
          position: { x: 0, y: ringY, z: 0 },
        });
        // Pick the slot closest to the belt at (x=0, y=ringY)
        const spec = BUILDING_SPECS[ItemId.AssemblingMachineMkI];
        let bestSlot = 0;
        let bestDy = Number.POSITIVE_INFINITY;
        for (let i = 0; i < spec.slotPoses.length; i += 1) {
          const sg = slotGridAt(ItemId.AssemblingMachineMkI, asmPos, 0, i);
          const dist = Math.abs(sg.y - ringY) + Math.min(Math.abs(sg.x), Math.abs(sg.x - 1000));
          if (dist < bestDy) {
            bestDy = dist;
            bestSlot = i;
          }
        }
        const sPos = slotGridAt(ItemId.AssemblingMachineMkI, asmPos, 0, bestSlot);
        const rot = eulerYawPitchTiltToQuat(0, 0, 0);
        const sorter = d.buildings.add({
          itemId: ItemId.SorterMkIII,
          input: { position: sPos, rotation: rot },
          output: { position: { x: 0, y: ringY, z: 0 }, rotation: rot },
        });
        d.buildings.connect(asm.slots[bestSlot]!, sorter);
        d.buildings.connect(sorter, belt);
      });

      // Longitude shift and same-pole yaw rotations must keep the pole building aligned with its belt
      for (const shiftX of [50, 250, 750]) {
        const merged = createFactory();
        editFactory(merged, (d) => {
          d.merge(source, {
            origin: { x: 0, y: poleY, z: 0 },
            anchor: { x: shiftX, y: poleY, z: 0 },
          });
        });
        expect(diagnoseFactory(merged), `poleY=${poleY} shiftX=${shiftX}`).toEqual([]);
        expect(
          diagnoseMerge(createFactory(), source, {
            origin: { x: 0, y: poleY, z: 0 },
            anchor: { x: shiftX, y: poleY, z: 0 },
          }),
          `diagnoseMerge poleY=${poleY} shiftX=${shiftX}`,
        ).toEqual([]);
      }
      for (const yaw of [90, 180, 270] as const) {
        const opts = {
          origin: { x: 0, y: poleY, z: 0 },
          anchor: { x: 0, y: poleY, z: 0 },
          yaw,
        };
        expect(
          diagnoseMerge(createFactory(), source, opts),
          `spin diag poleY=${poleY} yaw=${yaw}`,
        ).toEqual([]);
        const merged = createFactory();
        editFactory(merged, (d) => {
          d.merge(source, opts);
        });
        expect(diagnoseFactory(merged), `spin merged poleY=${poleY} yaw=${yaw}`).toEqual([]);
      }
    }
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
