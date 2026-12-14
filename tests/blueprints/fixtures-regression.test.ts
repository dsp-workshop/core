import fs from "node:fs";
import path from "node:path";
import { type Blueprint, decodeBlueprint, encodeBlueprint } from "@dspws/blueprint";
import {
  type AnyBuilding,
  BuildingKind,
  blueprintToFactory,
  decodeFactory,
  encodeFactory,
  type Factory,
  FactoryError,
  FactoryErrorCode,
  factoryToBlueprint,
  type SorterEndpoint,
} from "@dspws/core";
import { describe, expect, it } from "vitest";

interface FixtureManifestEntry {
  readonly id: string;
  readonly category: string;
  readonly path: string;
  readonly bytes: number;
  readonly description: string;
}

interface FixtureManifest {
  readonly version: number;
  readonly sampleCount: number;
  readonly samples: readonly FixtureManifestEntry[];
}

const researchRoot = path.resolve(import.meta.dirname, "..", "..", "..", "research");
const manifestPath = path.join(researchRoot, "fixtures", "blueprints", "manifest.json");
const hasFixtures = fs.existsSync(manifestPath);

const manifest: FixtureManifest | null = hasFixtures
  ? (JSON.parse(fs.readFileSync(manifestPath, "utf8")) as FixtureManifest)
  : null;

/**
 * Hand-constructed binary envelope fixture (`basic/native-sample`) with `PileSorter` `modelIndex = 0`
 * (real game model `483`) for binary decoder coverage; strict model validation rejects it as unsupported.
 */
const CONSTRUCTED_INVALID_MODEL_FIXTURE_IDS = new Set(["basic/native-sample"]);

function kindHistogram(buildings: readonly AnyBuilding[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const b of buildings) {
    counts[b.kind] = (counts[b.kind] ?? 0) + 1;
  }
  return counts;
}

function sorterEndpointIdentity(endpoint: SorterEndpoint): string {
  if (endpoint.belt !== undefined) {
    return `belt:${endpoint.belt.id}:${endpoint.offset ?? 0}`;
  }
  if (endpoint.slot !== undefined) {
    return `slot:${endpoint.slot.building.id}:${endpoint.slot.index}`;
  }
  return "none";
}

function wrappedAngleDelta(a: number, b: number): number {
  let d = (a - b) % 360;
  if (d > 180) d -= 360;
  else if (d < -180) d += 360;
  return Math.abs(d);
}

function assertBlueprintRecordsMatch(
  expected: Blueprint,
  actual: Blueprint,
  fixtureId: string,
): void {
  expect(actual.buildings, fixtureId).toHaveLength(expected.buildings.length);
  for (let i = 0; i < expected.buildings.length; i += 1) {
    const a = expected.buildings[i];
    const b = actual.buildings[i];
    expect(a, `${fixtureId}[${i}]`).toBeDefined();
    expect(b, `${fixtureId}[${i}]`).toBeDefined();
    if (!a || !b) continue;

    expect(b.itemId, `${fixtureId}[${i}].itemId`).toBe(a.itemId);
    expect(b.modelIndex, `${fixtureId}[${i}].modelIndex`).toBe(a.modelIndex);
    expect(b.recipeId, `${fixtureId}[${i}].recipeId`).toBe(a.recipeId);
    expect(b.filterId, `${fixtureId}[${i}].filterId`).toBe(a.filterId);
    expect([...b.parameters], `${fixtureId}[${i}].parameters`).toEqual([...a.parameters]);
    expect(b.outputObjIndex, `${fixtureId}[${i}].outputObjIndex`).toBe(a.outputObjIndex);
    expect(b.outputFromSlot, `${fixtureId}[${i}].outputFromSlot`).toBe(a.outputFromSlot);
    expect(b.outputToSlot, `${fixtureId}[${i}].outputToSlot`).toBe(a.outputToSlot);
    expect(b.inputObjIndex, `${fixtureId}[${i}].inputObjIndex`).toBe(a.inputObjIndex);
    expect(b.inputFromSlot, `${fixtureId}[${i}].inputFromSlot`).toBe(a.inputFromSlot);
    expect(b.inputToSlot, `${fixtureId}[${i}].inputToSlot`).toBe(a.inputToSlot);
    expect(b.outputOffset, `${fixtureId}[${i}].outputOffset`).toBe(a.outputOffset);
    expect(b.inputOffset, `${fixtureId}[${i}].inputOffset`).toBe(a.inputOffset);

    expect(Math.abs(b.localOffsetX - a.localOffsetX), `${fixtureId}[${i}].x`).toBeLessThan(1e-4);
    expect(Math.abs(b.localOffsetY - a.localOffsetY), `${fixtureId}[${i}].y`).toBeLessThan(1e-4);
    expect(Math.abs(b.localOffsetZ - a.localOffsetZ), `${fixtureId}[${i}].z`).toBeLessThan(1e-5);
    expect(wrappedAngleDelta(b.yaw, a.yaw), `${fixtureId}[${i}].yaw`).toBeLessThan(2e-3);
  }
}

function assertFactorySemanticsMatch(
  f1: Factory,
  f2: Factory,
  fixtureId: string,
  requireExactPosition = false,
): void {
  expect(f2.buildings, fixtureId).toHaveLength(f1.buildings.length);
  expect(kindHistogram(f2.buildings), fixtureId).toEqual(kindHistogram(f1.buildings));

  let originShiftX: number | undefined;
  let originShiftY: number | undefined;

  const assertPosMatch = (
    p1: { readonly x: number; readonly y: number; readonly z: number },
    p2: { readonly x: number; readonly y: number; readonly z: number },
    label: string,
  ): void => {
    if (requireExactPosition) {
      expect(p2.x, `${label}.x`).toBe(p1.x);
      expect(p2.y, `${label}.y`).toBe(p1.y);
      expect(p2.z, `${label}.z`).toBe(p1.z);
      return;
    }
    if (originShiftX === undefined || originShiftY === undefined) {
      originShiftX = p1.x - p2.x;
      originShiftY = p1.y - p2.y;
    }
    expect(Math.abs(p1.x - p2.x - originShiftX), `${label}.x`).toBeLessThan(2e-4);
    expect(Math.abs(p1.y - p2.y - originShiftY), `${label}.y`).toBeLessThan(2e-4);
    expect(Math.abs(p1.z - p2.z), `${label}.z`).toBeLessThan(1e-5);
  };

  for (let i = 0; i < f1.buildings.length; i += 1) {
    const b1 = f1.buildings[i];
    const b2 = f2.buildings[i];
    expect(b1, `${fixtureId}[${i}]`).toBeDefined();
    expect(b2, `${fixtureId}[${i}]`).toBeDefined();
    if (!b1 || !b2) continue;

    expect(b2.kind, `${fixtureId}[${i}].kind`).toBe(b1.kind);
    expect(b2.itemId, `${fixtureId}[${i}].itemId`).toBe(b1.itemId);

    if (b1.kind !== BuildingKind.Sorter && b2.kind !== BuildingKind.Sorter) {
      assertPosMatch(b1.position, b2.position, `${fixtureId}[${i}].pos`);
      expect(wrappedAngleDelta(b2.yaw, b1.yaw), `${fixtureId}[${i}].yaw`).toBeLessThan(2e-3);
    }

    if (b1.kind === BuildingKind.ConveyorBelt && b2.kind === BuildingKind.ConveyorBelt) {
      expect(wrappedAngleDelta(b2.tilt, b1.tilt), `${fixtureId}[${i}].tilt`).toBeLessThan(2e-3);
      expect(b2.signal, `${fixtureId}[${i}].signal`).toEqual(b1.signal);
      expect(b2.resolveMainInputBelt()?.id ?? null, `${fixtureId}[${i}].mainInput`).toBe(
        b1.resolveMainInputBelt()?.id ?? null,
      );
      expect(b2.outputBelt?.id ?? null).toBe(b1.outputBelt?.id ?? null);
      expect(b2.inputBelts.map((x) => x.id)).toEqual(b1.inputBelts.map((x) => x.id));
      expect(b2.inputPort?.building.id ?? null).toBe(b1.inputPort?.building.id ?? null);
      expect(b2.inputPort?.index ?? -1).toBe(b1.inputPort?.index ?? -1);
      expect(b2.outputPort?.building.id ?? null).toBe(b1.outputPort?.building.id ?? null);
      expect(b2.outputPort?.index ?? -1).toBe(b1.outputPort?.index ?? -1);
      expect(b2.inputSorters.map((s) => s.id)).toEqual(b1.inputSorters.map((s) => s.id));
      expect(b2.outputSorters.map((s) => s.id)).toEqual(b1.outputSorters.map((s) => s.id));
    } else if (b1.kind === BuildingKind.Sorter && b2.kind === BuildingKind.Sorter) {
      expect(b2.filterId).toBe(b1.filterId);
      assertPosMatch(b1.input.position, b2.input.position, `${fixtureId}[${i}].inPos`);
      assertPosMatch(b1.output.position, b2.output.position, `${fixtureId}[${i}].outPos`);
      const inDot = Math.abs(
        b1.input.rotation.x * b2.input.rotation.x +
          b1.input.rotation.y * b2.input.rotation.y +
          b1.input.rotation.z * b2.input.rotation.z +
          b1.input.rotation.w * b2.input.rotation.w,
      );
      const outDot = Math.abs(
        b1.output.rotation.x * b2.output.rotation.x +
          b1.output.rotation.y * b2.output.rotation.y +
          b1.output.rotation.z * b2.output.rotation.z +
          b1.output.rotation.w * b2.output.rotation.w,
      );
      expect(inDot, `${fixtureId}[${i}].inRot`).toBeGreaterThan(1 - 1e-4);
      expect(outDot, `${fixtureId}[${i}].outRot`).toBeGreaterThan(1 - 1e-4);
      expect(sorterEndpointIdentity(b2.input)).toBe(sorterEndpointIdentity(b1.input));
      expect(sorterEndpointIdentity(b2.output)).toBe(sorterEndpointIdentity(b1.output));
    } else if (
      (b1.kind === BuildingKind.TeslaTower ||
        b1.kind === BuildingKind.WirelessPowerTower ||
        b1.kind === BuildingKind.SatelliteSubstation ||
        b1.kind === BuildingKind.WindTurbine ||
        b1.kind === BuildingKind.ThermalPowerPlant ||
        b1.kind === BuildingKind.RayReceiver ||
        b1.kind === BuildingKind.EnergyExchanger ||
        b1.kind === BuildingKind.ArtificialStar ||
        b1.kind === BuildingKind.MiniFusionPowerPlant) &&
      b2.kind === b1.kind
    ) {
      expect(
        b2
          .resolveConnectedPowerNodes()
          .map((n) => n.id)
          .sort((a, b) => a - b),
        `${fixtureId}[${i}].connectedNodes`,
      ).toEqual(
        b1
          .resolveConnectedPowerNodes()
          .map((n) => n.id)
          .sort((a, b) => a - b),
      );
      expect(
        b2
          .resolvePoweredBuildings()
          .map((b) => b.id)
          .sort((a, b) => a - b),
        `${fixtureId}[${i}].coveredBuildings`,
      ).toEqual(
        b1
          .resolvePoweredBuildings()
          .map((b) => b.id)
          .sort((a, b) => a - b),
      );
    } else if (
      (b1.kind === BuildingKind.SolarPanel ||
        b1.kind === BuildingKind.Accumulator ||
        b1.kind === BuildingKind.GeothermalPowerStation) &&
      b2.kind === b1.kind
    ) {
      expect(
        b2
          .resolveConnectedPowerNodes()
          .map((n) => n.id)
          .sort((a, b) => a - b),
        `${fixtureId}[${i}].connectedNodes`,
      ).toEqual(
        b1
          .resolveConnectedPowerNodes()
          .map((n) => n.id)
          .sort((a, b) => a - b),
      );
    } else if (b1.kind === BuildingKind.Splitter && b2.kind === BuildingKind.Splitter) {
      expect(b2.layout).toBe(b1.layout);
      expect(b2.priorityInput?.index ?? -1).toBe(b1.priorityInput?.index ?? -1);
      expect(b2.priorityOutput?.index ?? -1).toBe(b1.priorityOutput?.index ?? -1);
      expect(b2.priorityFilterId).toBe(b1.priorityFilterId);
      expect(b2.stackBottom?.id ?? null).toBe(b1.stackBottom?.id ?? null);
      expect(b2.stackTop?.id ?? null).toBe(b1.stackTop?.id ?? null);
      expect(b2.ports.map((p) => `${p.inputBelt?.id ?? 0}:${p.outputBelt?.id ?? 0}`)).toEqual(
        b1.ports.map((p) => `${p.inputBelt?.id ?? 0}:${p.outputBelt?.id ?? 0}`),
      );
    } else if (b1.kind === BuildingKind.Lab && b2.kind === BuildingKind.Lab) {
      expect(b2.researchMode).toBe(b1.researchMode);
      expect(b2.recipeId).toBe(b1.recipeId);
      expect(b2.forceAcceleration).toBe(b1.forceAcceleration);
      expect(b2.stackBottom?.id ?? null).toBe(b1.stackBottom?.id ?? null);
      expect(b2.stackTop?.id ?? null).toBe(b1.stackTop?.id ?? null);
      expect(b2.slots.map((s) => `${s.inputSorter?.id ?? 0}:${s.outputSorter?.id ?? 0}`)).toEqual(
        b1.slots.map((s) => `${s.inputSorter?.id ?? 0}:${s.outputSorter?.id ?? 0}`),
      );
    } else if (b1.kind === BuildingKind.TrafficMonitor && b2.kind === BuildingKind.TrafficMonitor) {
      expect(b2.resolveMonitoredBelt()?.id ?? null).toBe(b1.resolveMonitoredBelt()?.id ?? null);
      expect(b2.offset).toBe(b1.offset);
      expect(b2.filterId).toBe(b1.filterId);
      expect(b2.period).toBe(b1.period);
      expect(b2.targetRate).toBe(b1.targetRate);
      expect(b2.comparison).toBe(b1.comparison);
      expect(b2.warningTrigger).toBe(b1.warningTrigger);
      expect(b2.speakerTrigger).toBe(b1.speakerTrigger);
      expect(b2.passColor).toBe(b1.passColor);
      expect(b2.failColor).toBe(b1.failColor);
      expect(b2.toneId).toBe(b1.toneId);
      expect(b2.volume).toBe(b1.volume);
      expect(b2.soundPitch).toBe(b1.soundPitch);
      expect(b2.repeatSound).toBe(b1.repeatSound);
      expect(b2.soundLength).toBe(b1.soundLength);
      expect(b2.warningIconId).toBe(b1.warningIconId);
      expect(b2.soundFalloff).toEqual(b1.soundFalloff);
      expect(b2.sandboxMode).toBe(b1.sandboxMode);
      expect(b2.digitalSignalChannel).toBe(b1.digitalSignalChannel);
    } else if (
      (b1.kind === BuildingKind.DepotMkI || b1.kind === BuildingKind.DepotMkII) &&
      b2.kind === b1.kind
    ) {
      expect(b2.bannedCount).toBe(b1.bannedCount);
      expect(b2.filterIds).toEqual(b1.filterIds);
      expect(b2.stackBottom?.id ?? null).toBe(b1.stackBottom?.id ?? null);
      expect(b2.stackTop?.id ?? null).toBe(b1.stackTop?.id ?? null);
      expect(b2.slots.map((s) => `${s.inputSorter?.id ?? 0}:${s.outputSorter?.id ?? 0}`)).toEqual(
        b1.slots.map((s) => `${s.inputSorter?.id ?? 0}:${s.outputSorter?.id ?? 0}`),
      );
    } else if (b1.kind === BuildingKind.StorageTank && b2.kind === BuildingKind.StorageTank) {
      expect(b2.inputEnabled).toBe(b1.inputEnabled);
      expect(b2.outputEnabled).toBe(b1.outputEnabled);
      expect(b2.stackBottom?.id ?? null).toBe(b1.stackBottom?.id ?? null);
      expect(b2.stackTop?.id ?? null).toBe(b1.stackTop?.id ?? null);
      expect(b2.ports.map((p) => `${p.inputBelt?.id ?? 0}:${p.outputBelt?.id ?? 0}`)).toEqual(
        b1.ports.map((p) => `${p.inputBelt?.id ?? 0}:${p.outputBelt?.id ?? 0}`),
      );
    } else if (b1.kind === BuildingKind.Fractionator && b2.kind === BuildingKind.Fractionator) {
      expect(b2.ports.map((p) => `${p.inputBelt?.id ?? 0}:${p.outputBelt?.id ?? 0}`)).toEqual(
        b1.ports.map((p) => `${p.inputBelt?.id ?? 0}:${p.outputBelt?.id ?? 0}`),
      );
    } else if (b1.kind === BuildingKind.SprayCoater && b2.kind === BuildingKind.SprayCoater) {
      expect(b2.resolveCargoBelt()?.id ?? null).toBe(b1.resolveCargoBelt()?.id ?? null);
      expect(b2.resolveProliferatorBelt()?.id ?? null).toBe(
        b1.resolveProliferatorBelt()?.id ?? null,
      );
    } else if (
      (b1.kind === BuildingKind.PlanetaryLogisticsStation ||
        b1.kind === BuildingKind.InterstellarLogisticsStation) &&
      b2.kind === b1.kind
    ) {
      expect(b2.maxChargePower).toBe(b1.maxChargePower);
      expect(b2.outputStackSize).toBe(b1.outputStackSize);
      expect(b2.droneRange).toBe(b1.droneRange);
      expect(b2.minDroneLoad).toBe(b1.minDroneLoad);
      expect(b2.droneAutoReplenish).toBe(b1.droneAutoReplenish);
      expect(b2.localModes).toEqual(b1.localModes);
      expect(b2.portBindings).toEqual(b1.portBindings);
      expect(
        b2.storage.map((s) => ({
          itemId: s.itemId,
          maxCount: s.maxCount,
          sandboxMode: s.sandboxMode,
          sandboxProliferator: s.sandboxProliferator,
        })),
      ).toEqual(
        b1.storage.map((s) => ({
          itemId: s.itemId,
          maxCount: s.maxCount,
          sandboxMode: s.sandboxMode,
          sandboxProliferator: s.sandboxProliferator,
        })),
      );
      expect(b2.ports.map((p) => `${p.inputBelt?.id ?? 0}:${p.outputBelt?.id ?? 0}`)).toEqual(
        b1.ports.map((p) => `${p.inputBelt?.id ?? 0}:${p.outputBelt?.id ?? 0}`),
      );
      if (
        b1.kind === BuildingKind.InterstellarLogisticsStation &&
        b2.kind === BuildingKind.InterstellarLogisticsStation
      ) {
        expect(b2.remoteModes).toEqual(b1.remoteModes);
        expect(b2.vesselRange).toBe(b1.vesselRange);
        expect(b2.includeOrbitalCollector).toBe(b1.includeOrbitalCollector);
        expect(b2.warpDistance).toBe(b1.warpDistance);
        expect(b2.warperRequired).toBe(b1.warperRequired);
        expect(b2.minVesselLoad).toBe(b1.minVesselLoad);
        expect(b2.vesselAutoReplenish).toBe(b1.vesselAutoReplenish);
      }
    } else if (
      (b1.kind === BuildingKind.AssemblingMachine ||
        b1.kind === BuildingKind.Smelter ||
        b1.kind === BuildingKind.ChemicalPlant ||
        b1.kind === BuildingKind.OilRefinery ||
        b1.kind === BuildingKind.MiniatureParticleCollider) &&
      b2.kind === b1.kind
    ) {
      expect(b2.recipeId).toBe(b1.recipeId);
      expect(b2.forceAcceleration).toBe(b1.forceAcceleration);
      expect(b2.slots.map((s) => `${s.inputSorter?.id ?? 0}:${s.outputSorter?.id ?? 0}`)).toEqual(
        b1.slots.map((s) => `${s.inputSorter?.id ?? 0}:${s.outputSorter?.id ?? 0}`),
      );
    } else if (
      b1.kind === BuildingKind.BattlefieldAnalysisBase &&
      b2.kind === BuildingKind.BattlefieldAnalysisBase
    ) {
      expect(b2.autoPick).toBe(b1.autoPick);
      expect(b2.autoReconstruct).toBe(b1.autoReconstruct);
      expect(b2.constructionDroneEnabled).toBe(b1.constructionDroneEnabled);
      expect(b2.combatDroneEnabled).toBe(b1.combatDroneEnabled);
      expect(b2.combatDroneAutoReplenish).toBe(b1.combatDroneAutoReplenish);
      expect(b2.constructionDronePriority).toBe(b1.constructionDronePriority);
      expect(b2.maxChargePower).toBe(b1.maxChargePower);
      expect(b2.bannedCount).toBe(b1.bannedCount);
      expect(b2.filterIds).toEqual(b1.filterIds);
      expect(b2.combatDroneIds).toEqual(b1.combatDroneIds);
      expect(b2.stackBottom).toBeUndefined();
      expect(b2.stackTop?.id ?? null).toBe(b1.stackTop?.id ?? null);
      expect(b2.slots.map((s) => `${s.inputSorter?.id ?? 0}:${s.outputSorter?.id ?? 0}`)).toEqual(
        b1.slots.map((s) => `${s.inputSorter?.id ?? 0}:${s.outputSorter?.id ?? 0}`),
      );
    } else if (b1.kind === BuildingKind.SignalTower && b2.kind === BuildingKind.SignalTower) {
      expect(
        b2
          .resolveConnectedPowerNodes()
          .map((n) => n.id)
          .sort((a, b) => a - b),
      ).toEqual(
        b1
          .resolveConnectedPowerNodes()
          .map((n) => n.id)
          .sort((a, b) => a - b),
      );
      expect(
        b2
          .resolvePoweredBuildings()
          .map((b) => b.id)
          .sort((a, b) => a - b),
      ).toEqual(
        b1
          .resolvePoweredBuildings()
          .map((b) => b.id)
          .sort((a, b) => a - b),
      );
    }
  }
}

describe.skipIf(!hasFixtures)("Real-game 101 blueprint fixtures regression suite", () => {
  it("accounts for all 101 fixtures (1 synthetic invalid model + 100 supported captures)", () => {
    expect(manifest).not.toBeNull();
    if (!manifest) return;

    expect(manifest.samples).toHaveLength(101);
    const invalidModelSamples = manifest.samples.filter((s) =>
      CONSTRUCTED_INVALID_MODEL_FIXTURE_IDS.has(s.id),
    );
    const supportedSamples = manifest.samples.filter(
      (s) => !CONSTRUCTED_INVALID_MODEL_FIXTURE_IDS.has(s.id),
    );

    expect(invalidModelSamples).toHaveLength(1);
    expect(supportedSamples).toHaveLength(100);

    for (const sample of invalidModelSamples) {
      const raw = fs.readFileSync(path.join(researchRoot, sample.path), "utf8");
      const decoded = decodeBlueprint(raw);
      try {
        blueprintToFactory(decoded);
        expect.unreachable(`Expected UNSUPPORTED_BUILDING for ${sample.id}`);
      } catch (err) {
        expect(err, sample.id).toBeInstanceOf(FactoryError);
        expect((err as FactoryError).code, sample.id).toBe(FactoryErrorCode.UNSUPPORTED_BUILDING);
      }
    }

    for (const sample of supportedSamples) {
      const raw = fs.readFileSync(path.join(researchRoot, sample.path), "utf8");
      const bp0 = decodeBlueprint(raw);
      const f1 = blueprintToFactory(bp0);
      expect(f1.buildings, sample.id).toHaveLength(bp0.buildings.length);

      const snapshotCopy = decodeFactory(encodeFactory(f1));
      assertFactorySemanticsMatch(f1, snapshotCopy, `${sample.id} (snapshot)`, true);

      const bp1 = factoryToBlueprint(f1);
      const encodedText = encodeBlueprint(bp1);
      const bp1Decoded = decodeBlueprint(encodedText);
      const f2 = blueprintToFactory(bp1Decoded);
      const bp2 = factoryToBlueprint(f2);

      assertFactorySemanticsMatch(f1, f2, sample.id);
      assertBlueprintRecordsMatch(bp1, bp2, sample.id);
    }
  });
});
