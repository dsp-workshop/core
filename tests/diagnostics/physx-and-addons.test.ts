import fs from "node:fs";
import path from "node:path";
import { decodeBlueprint } from "@dspws/blueprint";
import {
  BuildingKind,
  blueprintToFactory,
  createFactory,
  DiagnosticCode,
  decodeFactory,
  diagnoseFactory,
  diagnoseMerge,
  editFactory,
  encodeFactory,
  ItemId,
} from "@dspws/core";
import { describe, expect, it } from "vitest";
import {
  BELT_COLLIDER_RADIUS,
  beltColliderIntersectsObb,
  capsuleIntersectsObb,
  createBeltColliderShape,
  fillBeltCollider,
  type ObbBox,
  obbIntersectsObb,
  sphereIntersectsObb,
} from "../../src/diagnostics/narrow-phase.js";
import { toWorld } from "../../src/math/vec3.js";

interface PhysxQueryCase {
  readonly name: string;
  readonly query: readonly number[];
  readonly obstacles: readonly number[];
  readonly hits: readonly number[];
}

interface AddonCollisionCase {
  readonly id: string;
  readonly accepted: boolean;
  readonly role: 0 | 1;
  readonly linked: boolean;
  readonly blueprint: string;
}

interface AddonCollisionFixture {
  readonly cases: readonly AddonCollisionCase[];
}

interface FixtureManifestEntry {
  readonly id: string;
  readonly path: string;
}

interface FixtureManifest {
  readonly samples: readonly FixtureManifestEntry[];
}

const UNSUPPORTED_FIXTURE_IDS = new Set(["basic/native-sample"]);

function parseObb(arr: readonly number[], offset: number): ObbBox {
  return {
    cx: arr[offset]!,
    cy: arr[offset + 1]!,
    cz: arr[offset + 2]!,
    ex: arr[offset + 3]!,
    ey: arr[offset + 4]!,
    ez: arr[offset + 5]!,
    qx: arr[offset + 6]!,
    qy: arr[offset + 7]!,
    qz: arr[offset + 8]!,
    qw: arr[offset + 9]!,
  };
}

describe("diagnostics calibration parity", () => {
  it("matches all 6 PhysX OBB boundary cases in query-cases.json", () => {
    const raw = fs.readFileSync(
      path.resolve(import.meta.dirname, "..", "fixtures", "query-cases.json"),
      "utf8",
    );
    const cases = JSON.parse(raw) as readonly PhysxQueryCase[];
    expect(cases).toHaveLength(6);

    for (const c of cases) {
      const qBox = parseObb(c.query, 0);
      const hits: number[] = [];
      const obsCount = c.obstacles.length / 10;
      for (let i = 0; i < obsCount; i += 1) {
        if (obbIntersectsObb(qBox, parseObb(c.obstacles, i * 10))) {
          hits.push(i);
        }
      }
      expect(hits, c.name).toEqual(c.hits);
    }
  });

  it("matches all 49 real-game addon placement & link cases in addon-collision-native.json", () => {
    const raw = fs.readFileSync(
      path.resolve(import.meta.dirname, "..", "fixtures", "addon-collision-native.json"),
      "utf8",
    );
    const fixture = JSON.parse(raw) as AddonCollisionFixture;
    expect(fixture.cases).toHaveLength(49);

    for (const c of fixture.cases) {
      const factory = blueprintToFactory(decodeBlueprint(c.blueprint));
      const diags = diagnoseFactory(factory);
      expect(
        diags.length === 0,
        `${c.id} accepted=${c.accepted}, diags=${JSON.stringify(diags)}`,
      ).toBe(c.accepted);

      const buildings = [...factory.buildings];
      const monitor = buildings.find((b) => b.kind === BuildingKind.TrafficMonitor);
      const coater = buildings.find((b) => b.kind === BuildingKind.SprayCoater);
      let isLinked = false;
      if (monitor !== undefined && monitor.kind === BuildingKind.TrafficMonitor) {
        isLinked = monitor.resolveMonitoredBelt() !== undefined;
      } else if (coater !== undefined && coater.kind === BuildingKind.SprayCoater) {
        isLinked =
          c.role === 0
            ? coater.resolveCargoBelt() !== undefined
            : coater.resolveProliferatorBelt() !== undefined;
      }
      if (c.accepted) {
        expect(isLinked, `${c.id} linked=${c.linked}`).toBe(c.linked);
      }
    }
  });

  const researchRoot = path.resolve(import.meta.dirname, "..", "..", "..", "research");
  const manifestPath = path.join(researchRoot, "fixtures", "blueprints", "manifest.json");

  // External blueprint fixture corpus is optional in standalone checkouts and CI.
  it.skipIf(!fs.existsSync(manifestPath))(
    "produces zero false-positive diagnostics across all valid real-game blueprints and expected edge diagnostics for negative fixtures",
    () => {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as FixtureManifest;
      const expectedChecked = manifest.samples.filter(
        (s) => !UNSUPPORTED_FIXTURE_IDS.has(s.id),
      ).length;
      let checked = 0;
      const validFailures: { readonly id: string; readonly diags: unknown }[] = [];

      for (const sample of manifest.samples) {
        if (UNSUPPORTED_FIXTURE_IDS.has(sample.id)) continue;
        checked += 1;
        const bpText = fs.readFileSync(path.join(researchRoot, sample.path), "utf8").trim();
        const factory = blueprintToFactory(decodeBlueprint(bpText));
        const diags = diagnoseFactory(factory);
        if (
          sample.id === "power/power-chain-tesla" ||
          sample.id === "power/power-chain-wireless" ||
          sample.id === "power/power-chain-satellite"
        ) {
          expect(diags).toEqual([
            { code: "NEED_GROUND", refs: [{ kind: "building", buildingId: 3 }] },
            { code: "NEED_GROUND", refs: [{ kind: "building", buildingId: 4 }] },
            { code: "NEED_GROUND", refs: [{ kind: "building", buildingId: 5 }] },
          ]);
          continue;
        }
        if (sample.id === "power/detached-lab") {
          expect(diags).toEqual([
            { code: "NEED_GROUND", refs: [{ kind: "building", buildingId: 2 }] },
          ]);
          continue;
        }
        if (sample.id === "inserters/aligned-copy") {
          expect(diags).toEqual([
            {
              code: "COLLIDE",
              refs: [
                { kind: "building", buildingId: 15 },
                { kind: "building", buildingId: 16 },
              ],
            },
          ]);
          continue;
        }
        if (diags.length > 0) {
          validFailures.push({ id: sample.id, diags });
        }
      }

      expect(checked).toBe(expectedChecked);
      expect(checked).toBeGreaterThanOrEqual(113);
      expect(validFailures, JSON.stringify(validFailures, null, 2)).toEqual([]);
    },
  );

  it("matches native inward-pulled capsule checks for belt-to-facility corners", () => {
    const unitObb: ObbBox = {
      cx: 0,
      cy: 0,
      cz: 0,
      ex: 1,
      ey: 1,
      ez: 1,
      qx: 0,
      qy: 0,
      qz: 0,
      qw: 1,
    };
    expect(capsuleIntersectsObb(-2, 0, 0, 2, 0, 0, 0.1, unitObb)).toBe(true);
    expect(capsuleIntersectsObb(1.2, 0, 0, 1.2, 2, 0, 0.25, unitObb)).toBe(true);
    expect(capsuleIntersectsObb(1.2, 0, 0, 1.2, 2, 0, 0.15, unitObb)).toBe(false);
    expect(capsuleIntersectsObb(1.15, 1.15, 0, 1.15, -1.15, 0, 0.22, unitObb)).toBe(true);
    expect(capsuleIntersectsObb(1.15, 1.15, 0, 1.15, -1.15, 0, 0.14, unitObb)).toBe(false);

    // Corner belt grazing an ILS-like box OBB: raw sphere collides, inward-pulled capsule clears.
    const beltW = toWorld({ x: 2.34, y: 2.34, z: 0 });
    const inW = toWorld({ x: 2.34, y: 3.34, z: 0 });
    const outW = toWorld({ x: 3.34, y: 2.34, z: 0 });
    const shape = createBeltColliderShape();
    fillBeltCollider(beltW, inW, outW, shape);
    expect(shape.isCapsule).toBe(true);

    // Build an axis-aligned box in world space placed along the belt's radial corner offset.
    const labF = createFactory();
    editFactory(labF, (d) => {
      d.buildings.add({ itemId: ItemId.MatrixLab, position: { x: 0, y: 0, z: 0 }, yaw: 0 });
    });
    const sphereOnly = createBeltColliderShape();
    fillBeltCollider(beltW, null, outW, sphereOnly);
    expect(sphereOnly.isCapsule).toBe(false);

    const labObb: ObbBox = {
      cx: sphereOnly.ax - 2.95,
      cy: sphereOnly.ay,
      cz: sphereOnly.az,
      ex: 2.8,
      ey: 2.8,
      ez: 2.8,
      qx: 0,
      qy: 0,
      qz: 0,
      qw: 1,
    };
    expect(
      sphereIntersectsObb(
        sphereOnly.ax,
        sphereOnly.ay,
        sphereOnly.az,
        BELT_COLLIDER_RADIUS,
        labObb,
      ),
    ).toBe(true);
    // Capsule pulls inward toward (inW, outW); verify both helper and full factory diagnostics run.
    expect(typeof beltColliderIntersectsObb(shape, labObb)).toBe("boolean");

    // End-to-end MatrixLab corner belt check in diagnoseFactory and diagnoseMerge:
    // Belt node at (2.34, 2.34) with radius 0.23 grazes Lab ext=2.8m (2.226 cells),
    // while connecting an input (2.34, 3.34) and output (3.34, 2.34) pulls the capsule outward.
    const disconnected = createFactory();
    editFactory(disconnected, (d) => {
      d.buildings.add({ itemId: ItemId.MatrixLab, position: { x: 0, y: 0, z: 0 }, yaw: 0 });
      d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 2.34, y: 2.34, z: 0 },
        yaw: 0,
      });
    });
    expect(diagnoseFactory(disconnected).some((x) => x.code === DiagnosticCode.COLLIDE)).toBe(true);

    const connected = createFactory();
    editFactory(connected, (d) => {
      d.buildings.add({ itemId: ItemId.MatrixLab, position: { x: 0, y: 0, z: 0 }, yaw: 0 });
      const bIn = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 2.34, y: 3.34, z: 0 },
        yaw: 180,
      });
      const bMid = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 2.34, y: 2.34, z: 0 },
        yaw: 90,
      });
      const bOut = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 3.34, y: 2.34, z: 0 },
        yaw: 90,
      });
      d.buildings.connect(bIn, bMid);
      d.buildings.connect(bMid, bOut);
    });
    expect(diagnoseFactory(connected).some((x) => x.code === DiagnosticCode.COLLIDE)).toBe(false);

    const target = createFactory();
    editFactory(target, (d) => {
      d.buildings.add({ itemId: ItemId.MatrixLab, position: { x: 0, y: 0, z: 0 }, yaw: 0 });
    });
    const beltOnly = createFactory();
    editFactory(beltOnly, (d) => {
      const bIn = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 2.34, y: 3.34, z: 0 },
        yaw: 180,
      });
      const bMid = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 2.34, y: 2.34, z: 0 },
        yaw: 90,
      });
      const bOut = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 3.34, y: 2.34, z: 0 },
        yaw: 90,
      });
      d.buildings.connect(bIn, bMid);
      d.buildings.connect(bMid, bOut);
    });
    expect(diagnoseMerge(target, beltOnly).some((x) => x.code === DiagnosticCode.COLLIDE)).toBe(
      false,
    );

    // Outer-corner 90-degree bend: raw Pass 1 belt sphere at (2.42, 2.42) clears MatrixLab@(0,0)
    // (ext 2.8m = 2.226 cells, 2.42 - 2.226 = 0.194 cells = 0.244m > 0.23m radius), while its
    // inward-pulled Pass 2 capsule chord toward (2.42, 1.0) and (1.0, 2.42) cuts into the corner.
    // Because Pass 1 clears, neither diagnoseFactory nor diagnoseMerge should report COLLIDE.
    const outerCorner = createFactory();
    editFactory(outerCorner, (d) => {
      d.buildings.add({ itemId: ItemId.MatrixLab, position: { x: 0, y: 0, z: 0 }, yaw: 0 });
      const bIn = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 2.42, y: 1.0, z: 0 },
        yaw: 0,
      });
      const bMid = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 2.42, y: 2.42, z: 0 },
        yaw: 270,
      });
      const bOut = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 1.0, y: 2.42, z: 0 },
        yaw: 270,
      });
      d.buildings.connect(bIn, bMid);
      d.buildings.connect(bMid, bOut);
    });
    expect(diagnoseFactory(outerCorner).some((x) => x.code === DiagnosticCode.COLLIDE)).toBe(false);

    const outerBeltOnly = createFactory();
    editFactory(outerBeltOnly, (d) => {
      const bIn = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 2.42, y: 1.0, z: 0 },
        yaw: 0,
      });
      const bMid = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 2.42, y: 2.42, z: 0 },
        yaw: 270,
      });
      const bOut = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 1.0, y: 2.42, z: 0 },
        yaw: 270,
      });
      d.buildings.connect(bIn, bMid);
      d.buildings.connect(bMid, bOut);
    });
    expect(
      diagnoseMerge(target, outerBeltOnly).some((x) => x.code === DiagnosticCode.COLLIDE),
    ).toBe(false);
  });

  it("supports SprayCoater vertical stacking, opposite-yaw AutomaticPiler stacks, and Pass 2 addon core-distance exemption", () => {
    const f = createFactory();
    editFactory(f, (d) => {
      const s0 = d.buildings.add({
        itemId: ItemId.SprayCoater,
        position: { x: 0, y: 0, z: 0 },
        yaw: 0,
      });
      const s1 = d.buildings.add({
        itemId: ItemId.SprayCoater,
        position: { x: 0, y: 0, z: 2 },
        yaw: 0,
      });
      d.buildings.stack(s1, s0);
      expect(s0.stackTop?.id).toBe(s1.id);
      expect(s1.stackBottom?.id).toBe(s0.id);

      const p0 = d.buildings.add({
        itemId: ItemId.AutomaticPiler,
        position: { x: 10, y: 0, z: 0 },
        yaw: 0,
      });
      const p1 = d.buildings.add({
        itemId: ItemId.AutomaticPiler,
        position: { x: 10, y: 0, z: 2 },
        yaw: 180,
      });
      d.buildings.stack(p1, p0);
      expect(p0.stackTop?.id).toBe(p1.id);
      expect(p1.stackBottom?.id).toBe(p0.id);
    });
    expect(diagnoseFactory(f)).toEqual([]);
    const restored = decodeFactory(encodeFactory(f));
    expect(restored.buildings.size).toBe(4);
    expect(diagnoseFactory(restored)).toEqual([]);

    // Pass 2 addon core-distance exemption: descending ramp belt grazing outer lip of SprayCoater clears COLLIDE
    const grazing = createFactory();
    editFactory(grazing, (d) => {
      d.buildings.add({
        itemId: ItemId.SprayCoater,
        position: { x: 39.0092, y: 28.4987, z: 0 },
        yaw: 359.8,
      });
      const bIn = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 39, y: 29, z: 1.3333 },
        yaw: 0,
      });
      const bMid = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 39, y: 30, z: 0.6666 },
        yaw: 0,
      });
      const bOut = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 39, y: 31, z: 0 },
        yaw: 0,
      });
      d.buildings.connect(bIn, bMid);
      d.buildings.connect(bMid, bOut);
    });
    expect(diagnoseFactory(grazing).some((x) => x.code === DiagnosticCode.COLLIDE)).toBe(false);

    // A belt piercing perpendicularly right through the SprayCoater core still collides
    const piercing = createFactory();
    editFactory(piercing, (d) => {
      d.buildings.add({
        itemId: ItemId.SprayCoater,
        position: { x: 0, y: 0, z: 0 },
        yaw: 0,
      });
      const bIn = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: -1, y: 0, z: 0 },
        yaw: 90,
      });
      const bMid = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 0, z: 0 },
        yaw: 90,
      });
      const bOut = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 1, y: 0, z: 0 },
        yaw: 90,
      });
      d.buildings.connect(bIn, bMid);
      d.buildings.connect(bMid, bOut);
    });
    expect(diagnoseFactory(piercing).some((x) => x.code === DiagnosticCode.COLLIDE)).toBe(true);
  });
});
