import fs from "node:fs";
import path from "node:path";
import { decodeBlueprint } from "@dspws/blueprint";
import { BuildingKind, blueprintToFactory, diagnoseFactory } from "@dspws/core";
import { describe, expect, it } from "vitest";
import { type ObbBox, obbIntersectsObb } from "../../src/diagnostics/narrow-phase.js";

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
        if (sample.id === "belts/near-parallel") {
          expect(diags).toHaveLength(4);
          expect(diags.every((d) => d.code === "BELT_OVERLAP")).toBe(true);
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
});
