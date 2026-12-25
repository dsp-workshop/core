/**
 * Resource-extraction footprint geometry resolvers for `MiningMachine`, `AdvancedMiningMachine`,
 * and `WaterPump` in unified planetary grid coordinates.
 *
 * Game-rule fidelity:
 * - `MiningMachine`: circular sector centered `1.2 m` behind the origin (`local -Z`, rotated
 *   by `yaw`, facing `yaw + 180 deg`) with `7.75 m` radius and `acos(0.73)` (~43.1 deg) half-angle.
 * - `AdvancedMiningMachine`: oriented rectangle centered `10 m` behind origin with `7.75 m`
 *   half-length and `6.25 m` half-width.
 * - `WaterPump`: transforms the four prefab `waterPoints` from `BUILDING_SPECS` via spherical
 *   tangent-frame coordinates back into planetary grid units.
 */
import { BUILDING_SPECS, ItemId, LAYER_METRES } from "../catalog.js";
import type { FactoryStore } from "../engine/factory-store.js";
import { localOffsetToWorld, worldToPlanetGrid } from "../math/planet.js";
import { type CircularSector, GRID_METRES, type OrientedRect, type Vector3 } from "../math/vec3.js";

const MINING_MACHINE_OFFSET_M: Vector3 = Object.freeze({ x: 0, y: 0, z: Math.fround(-1.2) });
const MINING_MACHINE_RADIUS_GRIDS: number = Math.fround(7.75 / GRID_METRES);
const MINING_MACHINE_HALF_ANGLE_DEG: number = Math.fround((Math.acos(0.73) * 180) / Math.PI);

const ADVANCED_MINER_OFFSET_M: Vector3 = Object.freeze({ x: 0, y: 0, z: Math.fround(-10) });
const ADVANCED_MINER_HALF_LENGTH_GRIDS: number = Math.fround(7.75 / GRID_METRES);
const ADVANCED_MINER_HALF_WIDTH_GRIDS: number = Math.fround(6.25 / GRID_METRES);

function normalizeDegrees360(deg: number): number {
  const mod = ((deg % 360) + 360) % 360;
  const rounded = Math.fround(mod);
  return rounded >= 360 || rounded === 0 ? 0 : rounded;
}

/** Resolves a mining machine's horizontal vein-coverage circular sector in planetary grid coordinates. */
export function resolveMiningMachineArea(store: FactoryStore, slot: number): CircularSector {
  const pos: Vector3 = {
    x: store.posX[slot] ?? 0,
    y: store.posY[slot] ?? 0,
    z: store.posZ[slot] ?? 0,
  };
  const yaw = store.yaw[slot] ?? 0;
  const projected = worldToPlanetGrid(localOffsetToWorld(pos, yaw, MINING_MACHINE_OFFSET_M), pos.x);
  // Keep pos.z rather than projected.z to discard the slight chord lift from the spherical tangent plane.
  return {
    center: { x: projected.x, y: projected.y, z: pos.z },
    yaw: normalizeDegrees360(yaw + 180),
    radius: MINING_MACHINE_RADIUS_GRIDS,
    halfAngle: MINING_MACHINE_HALF_ANGLE_DEG,
  };
}

/** Resolves an advanced mining machine's horizontal vein-coverage oriented rectangle in planetary grid coordinates. */
export function resolveAdvancedMiningMachineArea(store: FactoryStore, slot: number): OrientedRect {
  const pos: Vector3 = {
    x: store.posX[slot] ?? 0,
    y: store.posY[slot] ?? 0,
    z: store.posZ[slot] ?? 0,
  };
  const yaw = store.yaw[slot] ?? 0;
  const projected = worldToPlanetGrid(localOffsetToWorld(pos, yaw, ADVANCED_MINER_OFFSET_M), pos.x);
  return {
    center: { x: projected.x, y: projected.y, z: pos.z },
    yaw: normalizeDegrees360(yaw + 180),
    halfLength: ADVANCED_MINER_HALF_LENGTH_GRIDS,
    halfWidth: ADVANCED_MINER_HALF_WIDTH_GRIDS,
  };
}

/** Resolves a water pump's four water-intake locations in planetary grid coordinates. */
export function resolveWaterPumpIntakes(store: FactoryStore, slot: number): readonly Vector3[] {
  const pos: Vector3 = {
    x: store.posX[slot] ?? 0,
    y: store.posY[slot] ?? 0,
    z: store.posZ[slot] ?? 0,
  };
  const yaw = store.yaw[slot] ?? 0;
  const localPoints = BUILDING_SPECS[ItemId.WaterPump].waterPoints;
  const out: Vector3[] = new Array(localPoints.length);
  for (let i = 0; i < localPoints.length; i += 1) {
    const wp = localPoints[i];
    if (wp !== undefined) {
      const projected = worldToPlanetGrid(localOffsetToWorld(pos, yaw, wp), pos.x);
      out[i] = { x: projected.x, y: projected.y, z: Math.fround(pos.z + wp.y / LAYER_METRES) };
    }
  }
  return out;
}
