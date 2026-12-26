/**
 * Spatial attachment resolution for belt-mounted addon buildings (`TrafficMonitor`,
 * `SprayCoater` cargo & proliferator layers, and belt-fed `AmmoTurret`s).
 *
 * Game-rule & caching design:
 * - Native laser-probe geometry (`probeAddonPose`, `canAttachProbe`, `addonPassesBeltPose`):
 *   Mirrors DSP's `AddonPass` rules: each addon projects a world-space probe point and lateral
 *   tube (axis aligned along local `+Z` for monitors/spray cargo or `+X` for spray proliferator
 *   and ammo turrets), requiring `< 1.0 m^2` distance, `< 0.3 m` lateral offset, and `|dot| > 0.95`
 *   alignment with the belt's outgoing direction. Ties within `1e-6` distance-squared reject
 *   attachment deterministically.
 * - Lazy spatial-hash cache (`ADDON_CACHE_MAP` WeakMap): Buckets belts and addons into `4 m`
 *   3D cells using 53-bit-safe integer keys (`packAddonCoords`) so repeated queries do O(1)
 *   3x3x3 cell probes. Invalidates automatically on `store.geometryRevision` changes, or
 *   mid-transaction whenever `activeEdit.undoOps.length` advances.
 * - View-scoped resolution: Every public resolver respects `viewBinding.includesSlot` so
 *   filtered `FactoryView` subsets never leak attachments to out-of-view buildings.
 */
import type {
  AmmoTurret,
  ConveyorBelt,
  SprayCoater,
  SprayCoaterBeltRole,
  TrafficMonitor,
} from "../contracts.js";
import type { EditSession } from "../engine/edit-patch.js";
import { FactoryError, FactoryErrorCode } from "../engine/error.js";
import {
  BuildingKind,
  type FactoryStore,
  isAmmoTurretKindCode,
  KIND_CODE,
  slotOf,
} from "../engine/factory-store.js";
import { getBuildingHandleBySlot, requireLiveHandleInfo } from "../facade/read.js";
import { isPoleY } from "../math/planet.js";
import {
  toWorld,
  transformVec3ByQuat,
  type Vector3,
  vec3Add,
  vec3Cross,
  vec3DistanceSq,
  vec3Dot,
  vec3LengthSq,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
  yawQuaternion,
} from "../math/vec3.js";

// Why: 3x3x3 cell probes require cell size >= max horizontal probe reach. Largest addon probe
// reach is `Math.hypot(TURRET_LARGE_HALF_LEN = 3.9, 0.3) ~= 3.91 m < 4 m`.
const ADDON_CELL_METRES = 4;
const MAX_ADDON_LATERAL_SQ = Math.fround(Math.fround(0.3) * Math.fround(0.3));
// Prefab half-extents are scaled by 1.5x to match DSP's runtime addon probe tube length.
const SPRAY_CARGO_HALF_LEN = Math.fround(Math.fround(2.4) * Math.fround(1.5));
const DEFAULT_ADDON_HALF_LEN = Math.fround(Math.fround(0.7) * Math.fround(1.5));
const TURRET_SMALL_HALF_LEN = Math.fround(Math.fround(1.258) * Math.fround(1.5));
const TURRET_MED_HALF_LEN = Math.fround(Math.fround(2.516) * Math.fround(1.5));
const TURRET_LARGE_HALF_LEN = Math.fround(Math.fround(2.6) * Math.fround(1.5));
const SPRAY_PROLIF_POS: Vector3 = { x: 0, y: Math.fround(1.3333), z: Math.fround(-1.25) };
const SPRAY_CARGO_COL: Vector3 = { x: 0, y: 0, z: Math.fround(-0.25) };
const SR_PLASMA_COL: Vector3 = { x: 0, y: Math.fround(0.1), z: 0 };
const UNIT_X: Vector3 = { x: 1, y: 0, z: 0 };
const UNIT_Y: Vector3 = { x: 0, y: 1, z: 0 };
const UNIT_Z: Vector3 = { x: 0, y: 0, z: 1 };
const ZERO_VEC: Vector3 = { x: 0, y: 0, z: 0 };

const ADDON_AXIS_MIN = -0x10000;
const ADDON_AXIS_MAX = 0xffff;
const ADDON_AXIS_BIAS = 0x10000;
const ADDON_AXIS_STRIDE = 0x20000;

type BucketKey = number | string;

export interface AddonProbe {
  readonly position: Vector3;
  readonly collisionCenter: Vector3;
  readonly axis: Vector3;
  readonly halfLength: number;
  readonly areaSizeZ: number;
}

// Caches only raw spatial buckets keyed by geometryRevision (never resolved topology), so
// filtered views sharing a store stay isolated and apply includesSlot during lookup.
interface AddonSpatialCache {
  readonly geometryRevision: number;
  readonly editRef: unknown;
  readonly editOpCount: number;
  beltCells: Map<BucketKey, number[]> | null;
  monitorCells: Map<BucketKey, number[]> | null;
  sprayCargoCells: Map<BucketKey, number[]> | null;
  sprayProlifCells: Map<BucketKey, number[]> | null;
  turretCells: Map<BucketKey, number[]> | null;
}

const ADDON_CACHE_MAP = new WeakMap<FactoryStore, AddonSpatialCache>();
const EMPTY_MONITORS: readonly TrafficMonitor[] = Object.freeze([]);
const EMPTY_SPRAY_COATERS: readonly SprayCoater[] = Object.freeze([]);
const EMPTY_TURRETS: readonly AmmoTurret[] = Object.freeze([]);

const AMMO_TURRET_KINDS = [
  BuildingKind.GaussTurret,
  BuildingKind.ImplosionCannon,
  BuildingKind.PlasmaTurret,
  BuildingKind.MissileTurret,
  BuildingKind.JammerTower,
  BuildingKind.SRPlasmaTurret,
] as const;

function packAddonCoords(cx: number, cy: number, cz: number): BucketKey {
  if (
    cx >= ADDON_AXIS_MIN &&
    cx <= ADDON_AXIS_MAX &&
    cy >= ADDON_AXIS_MIN &&
    cy <= ADDON_AXIS_MAX &&
    cz >= ADDON_AXIS_MIN &&
    cz <= ADDON_AXIS_MAX
  ) {
    return (
      ((cx + ADDON_AXIS_BIAS) * ADDON_AXIS_STRIDE + (cy + ADDON_AXIS_BIAS)) * ADDON_AXIS_STRIDE +
      (cz + ADDON_AXIS_BIAS)
    );
  }
  return `${cx},${cy},${cz}`;
}

function addonBucketKey(worldPos: Vector3): BucketKey {
  return packAddonCoords(
    Math.floor(worldPos.x / ADDON_CELL_METRES),
    Math.floor(worldPos.y / ADDON_CELL_METRES),
    Math.floor(worldPos.z / ADDON_CELL_METRES),
  );
}

/** Computes the native DSP laser probe position and lateral collision axis for a belt addon building. */
export function probeAddonPose(
  pos: Vector3,
  yaw: number,
  kindCode: number,
  role: 0 | 1,
): AddonProbe {
  const isAgent = kindCode === KIND_CODE.SprayCoater && role === 1;
  const isAmmoTurret = isAmmoTurretKindCode(kindCode);
  const localPos = isAgent ? SPRAY_PROLIF_POS : ZERO_VEC;
  const localCollision = isAgent
    ? SPRAY_PROLIF_POS
    : kindCode === KIND_CODE.SprayCoater
      ? SPRAY_CARGO_COL
      : kindCode === KIND_CODE.SRPlasmaTurret
        ? SR_PLASMA_COL
        : ZERO_VEC;
  const localAxis = isAgent || isAmmoTurret ? UNIT_X : UNIT_Z;

  const center = toWorld(pos);
  const up = vec3Normalize(center);
  const eastRaw = vec3Cross(up, UNIT_Y);
  const east = !isPoleY(pos.y) && vec3LengthSq(eastRaw) > 1e-10 ? vec3Normalize(eastRaw) : UNIT_X;
  const north = vec3Cross(east, up);
  const yawQuat = yawQuaternion(yaw);

  const transformLocal = (v: Vector3): Vector3 => {
    const r = transformVec3ByQuat(v, yawQuat);
    return vec3Add(vec3Add(vec3Scale(east, r.x), vec3Scale(up, r.y)), vec3Scale(north, r.z));
  };

  let halfLength = DEFAULT_ADDON_HALF_LEN;
  let areaSizeZ = Math.fround(0.7);
  if (kindCode === KIND_CODE.SprayCoater && !isAgent) {
    halfLength = SPRAY_CARGO_HALF_LEN;
    areaSizeZ = Math.fround(2.4);
  } else if (kindCode === KIND_CODE.GaussTurret || kindCode === KIND_CODE.SRPlasmaTurret) {
    halfLength = TURRET_SMALL_HALF_LEN;
    areaSizeZ = Math.fround(1.258);
  } else if (kindCode === KIND_CODE.ImplosionCannon || kindCode === KIND_CODE.PlasmaTurret) {
    halfLength = TURRET_MED_HALF_LEN;
    areaSizeZ = Math.fround(2.516);
  } else if (kindCode === KIND_CODE.MissileTurret || kindCode === KIND_CODE.JammerTower) {
    halfLength = TURRET_LARGE_HALF_LEN;
    areaSizeZ = Math.fround(2.6);
  }

  return {
    position: vec3Add(center, transformLocal(localPos)),
    collisionCenter: vec3Add(center, transformLocal(localCollision)),
    axis: transformLocal(localAxis),
    halfLength,
    areaSizeZ,
  };
}

/** Computes the native DSP laser probe position and lateral collision axis at `slot`. */
export function probeAddonAtSlot(store: FactoryStore, slot: number, role: 0 | 1): AddonProbe {
  return probeAddonPose(
    {
      x: store.posX[slot] ?? 0,
      y: store.posY[slot] ?? 0,
      z: store.posZ[slot] ?? 0,
    },
    store.yaw[slot] ?? 0,
    store.kind[slot] ?? 0,
    role,
  );
}

function withinTubeSq(
  point: Vector3,
  center: Vector3,
  axis: Vector3,
  halfLength: number,
  squaredRadius: number,
): boolean {
  const delta = vec3Sub(point, center);
  const along = Math.max(-halfLength, Math.min(halfLength, vec3Dot(delta, axis)));
  const lateral = vec3Sub(delta, vec3Scale(axis, along));
  return vec3LengthSq(lateral) < squaredRadius;
}

/** Returns `true` if a conveyor belt at `beltWorldPos` satisfies attachment bounds for `probe`. */
export function canAttachProbe(beltWorldPos: Vector3, probe: AddonProbe): boolean {
  if (vec3DistanceSq(beltWorldPos, probe.position) >= 1.0) {
    return false;
  }
  return withinTubeSq(
    beltWorldPos,
    probe.collisionCenter,
    probe.axis,
    probe.halfLength,
    MAX_ADDON_LATERAL_SQ,
  );
}

/**
 * Exact native DSP `AddonPass` check: verifies proximity/tube around `addon` and alignment with `belt`'s outgoing direction.
 * Uses a widened `halfLength * 2` collision-exemption corridor (plus a `< 0.05 m²` probe-center fast pass)
 * and accepts dead-end belts (`beltOutPos === null`) so unlinked endpoints inside the corridor do not collide.
 */
export function addonPassesBeltPose(
  addonPos: Vector3,
  addonYaw: number,
  addonKindCode: number,
  beltPos: Vector3,
  beltOutPos: Vector3 | null,
  role?: 0 | 1,
  beltInPos: Vector3 | null = null,
): boolean {
  if (
    addonKindCode !== KIND_CODE.TrafficMonitor &&
    addonKindCode !== KIND_CODE.SprayCoater &&
    !isAmmoTurretKindCode(addonKindCode)
  ) {
    return false;
  }
  if (role === undefined) {
    return (
      addonPassesBeltPose(addonPos, addonYaw, addonKindCode, beltPos, beltOutPos, 0, beltInPos) ||
      (addonKindCode === KIND_CODE.SprayCoater &&
        addonPassesBeltPose(addonPos, addonYaw, addonKindCode, beltPos, beltOutPos, 1, beltInPos))
    );
  }
  const probe = probeAddonPose(addonPos, addonYaw, addonKindCode, role);
  const beltWorld = toWorld(beltPos);
  if (
    vec3DistanceSq(beltWorld, probe.position) >= 0.05 &&
    !withinTubeSq(
      beltWorld,
      probe.collisionCenter,
      probe.axis,
      probe.halfLength * 2,
      MAX_ADDON_LATERAL_SQ,
    )
  ) {
    return false;
  }
  if (beltOutPos === null) {
    // Match DSP BuildTool_BlueprintPaste.AddonPass:4456-4460 for input-fed dead-end belts.
    if (beltInPos === null) {
      return true;
    }
    const inDir = vec3Sub(beltWorld, toWorld(beltInPos));
    const inLenSq = vec3LengthSq(inDir);
    if (inLenSq <= 1e-8) {
      return false;
    }
    return Math.abs(vec3Dot(vec3Normalize(inDir), probe.axis)) > 0.95;
  }
  const dir = vec3Sub(toWorld(beltOutPos), beltWorld);
  const lenSq = vec3LengthSq(dir);
  if (lenSq <= 1e-8) {
    return false;
  }
  return Math.abs(vec3Dot(vec3Normalize(dir), probe.axis)) > 0.95;
}

/**
 * Mirrors DSP `BuildTool_BlueprintPaste.CheckBuildConditions` Pass 2 core-distance exemption for belts
 * grazing `EAddonType.Belt` addon buildings (`TrafficMonitor`, `SprayCoater`, `AmmoTurret`).
 *
 * Why: When Pass 1 flags a belt collider touching an addon's outer shell, DSP computes
 * `sqrt(|lpos - areaPos|^2 + distPointLine(lpos, colStart, colEnd)^2) < addonAreaSize.z` for each
 * addon area role and exempts the belt if it stays outside every core zone.
 */
export function addonPass2ExemptsBeltPose(
  addonPos: Vector3,
  addonYaw: number,
  addonKindCode: number,
  beltWorldPos: Vector3,
): boolean {
  if (
    addonKindCode !== KIND_CODE.TrafficMonitor &&
    addonKindCode !== KIND_CODE.SprayCoater &&
    !isAmmoTurretKindCode(addonKindCode)
  ) {
    return false;
  }
  const mag = Math.hypot(beltWorldPos.x, beltWorldPos.y, beltWorldPos.z);
  const invMag = mag > 0 ? 1 / mag : 0;
  const lx = beltWorldPos.x + beltWorldPos.x * invMag * 0.2;
  const ly = beltWorldPos.y + beltWorldPos.y * invMag * 0.2;
  const lz = beltWorldPos.z + beltWorldPos.z * invMag * 0.2;
  const roleCount = addonKindCode === KIND_CODE.SprayCoater ? 2 : 1;

  for (let r = 0; r < roleCount; r += 1) {
    const probe = probeAddonPose(addonPos, addonYaw, addonKindCode, r as 0 | 1);
    const sizeZ = probe.areaSizeZ;
    const halfSeg = sizeZ * 2.5;
    const startX = probe.collisionCenter.x + probe.axis.x * halfSeg;
    const startY = probe.collisionCenter.y + probe.axis.y * halfSeg;
    const startZ = probe.collisionCenter.z + probe.axis.z * halfSeg;
    const segLen = halfSeg * 2;
    const dx = lx - startX;
    const dy = ly - startY;
    const dz = lz - startZ;
    // Direction from lineStart to lineEnd is `-probe.axis`.
    const proj = Math.max(
      0,
      Math.min(segLen, -(dx * probe.axis.x + dy * probe.axis.y + dz * probe.axis.z)),
    );
    const px = -probe.axis.x * proj - dx;
    const py = -probe.axis.y * proj - dy;
    const pz = -probe.axis.z * proj - dz;
    const distLineSq = px * px + py * py + pz * pz;
    const ax = lx - probe.position.x;
    const ay = ly - probe.position.y;
    const az = lz - probe.position.z;
    const distAreaSq = ax * ax + ay * ay + az * az;
    if (distAreaSq + distLineSq < sizeZ * sizeZ) {
      return false;
    }
  }
  return true;
}

/** Returns `true` if the belt at `beltSlot` passes cleanly through the addon at `addonSlot`. */
export function addonPassesBeltWorld(
  store: FactoryStore,
  addonSlot: number,
  beltSlot: number,
  role?: 0 | 1,
  includesSlot?: (slot: number) => boolean,
): boolean {
  const beltPos: Vector3 = {
    x: store.posX[beltSlot] ?? 0,
    y: store.posY[beltSlot] ?? 0,
    z: store.posZ[beltSlot] ?? 0,
  };
  const rawOut = store.beltOutSlot[beltSlot] ?? -1;
  const outSlot = rawOut >= 0 && (includesSlot === undefined || includesSlot(rawOut)) ? rawOut : -1;
  const beltOutPos: Vector3 | null =
    outSlot >= 0
      ? {
          x: store.posX[outSlot] ?? 0,
          y: store.posY[outSlot] ?? 0,
          z: store.posZ[outSlot] ?? 0,
        }
      : null;

  // DSP ArrangeOverlapBP clears belt-to-belt inputs before CheckBuildConditions, so AddonPass
  // only checks input-side alignment for port-fed dead-end belts (inPortBuildingSlot).
  const bIdx = store.sparseIndex[beltSlot] ?? -1;
  const rawInPort = bIdx >= 0 ? (store.beltPool.inPortBuildingSlot[bIdx] ?? -1) : -1;
  const inPortSlot =
    rawInPort >= 0 && (includesSlot === undefined || includesSlot(rawInPort)) ? rawInPort : -1;
  const beltInPos: Vector3 | null =
    inPortSlot >= 0
      ? {
          x: store.posX[inPortSlot] ?? 0,
          y: store.posY[inPortSlot] ?? 0,
          z: store.posZ[inPortSlot] ?? 0,
        }
      : null;

  return addonPassesBeltPose(
    {
      x: store.posX[addonSlot] ?? 0,
      y: store.posY[addonSlot] ?? 0,
      z: store.posZ[addonSlot] ?? 0,
    },
    store.yaw[addonSlot] ?? 0,
    store.kind[addonSlot] ?? 0,
    beltPos,
    beltOutPos,
    role,
    beltInPos,
  );
}

function getOrCreateAddonCache(store: FactoryStore): AddonSpatialCache {
  const activeEdit = store.activeEdit as EditSession | null;
  const editOpCount = activeEdit !== null ? activeEdit.undoOps.length : -1;
  const existing = ADDON_CACHE_MAP.get(store);

  if (existing !== undefined) {
    if (activeEdit === null) {
      if (existing.editRef === null && existing.geometryRevision === store.geometryRevision) {
        return existing;
      }
    } else if (existing.editRef === activeEdit && existing.editOpCount === editOpCount) {
      return existing;
    }
  }

  const fresh: AddonSpatialCache = {
    geometryRevision: store.geometryRevision,
    editRef: activeEdit,
    editOpCount,
    beltCells: null,
    monitorCells: null,
    sprayCargoCells: null,
    sprayProlifCells: null,
    turretCells: null,
  };
  ADDON_CACHE_MAP.set(store, fresh);
  return fresh;
}

function pushBucket(map: Map<BucketKey, number[]>, key: BucketKey, slot: number): void {
  let list = map.get(key);
  if (list === undefined) {
    list = [slot];
    map.set(key, list);
  } else {
    list.push(slot);
  }
}

function ensureBeltCells(store: FactoryStore, cache: AddonSpatialCache): Map<BucketKey, number[]> {
  if (cache.beltCells !== null) {
    return cache.beltCells;
  }
  const map = new Map<BucketKey, number[]>();
  for (let slot = 0; slot < store.count; slot += 1) {
    if ((store.kind[slot] ?? 0) !== KIND_CODE.ConveyorBelt) continue;
    const worldPos = toWorld({
      x: store.posX[slot] ?? 0,
      y: store.posY[slot] ?? 0,
      z: store.posZ[slot] ?? 0,
    });
    pushBucket(map, addonBucketKey(worldPos), slot);
  }
  cache.beltCells = map;
  return map;
}

function ensureMonitorCells(
  store: FactoryStore,
  cache: AddonSpatialCache,
): Map<BucketKey, number[]> {
  if (cache.monitorCells !== null) {
    return cache.monitorCells;
  }
  const map = new Map<BucketKey, number[]>();
  for (let slot = 0; slot < store.count; slot += 1) {
    if ((store.kind[slot] ?? 0) !== KIND_CODE.TrafficMonitor) continue;
    pushBucket(map, addonBucketKey(probeAddonAtSlot(store, slot, 0).position), slot);
  }
  cache.monitorCells = map;
  return map;
}

function ensureSprayCells(
  store: FactoryStore,
  cache: AddonSpatialCache,
  role: 0 | 1,
): Map<BucketKey, number[]> {
  if (role === 0 && cache.sprayCargoCells !== null) return cache.sprayCargoCells;
  if (role === 1 && cache.sprayProlifCells !== null) return cache.sprayProlifCells;

  const cargoMap = new Map<BucketKey, number[]>();
  const prolifMap = new Map<BucketKey, number[]>();
  for (let slot = 0; slot < store.count; slot += 1) {
    if ((store.kind[slot] ?? 0) !== KIND_CODE.SprayCoater) continue;
    pushBucket(cargoMap, addonBucketKey(probeAddonAtSlot(store, slot, 0).position), slot);
    pushBucket(prolifMap, addonBucketKey(probeAddonAtSlot(store, slot, 1).position), slot);
  }
  cache.sprayCargoCells = cargoMap;
  cache.sprayProlifCells = prolifMap;
  return role === 0 ? cargoMap : prolifMap;
}

function ensureTurretCells(
  store: FactoryStore,
  cache: AddonSpatialCache,
): Map<BucketKey, number[]> {
  if (cache.turretCells !== null) {
    return cache.turretCells;
  }
  const map = new Map<BucketKey, number[]>();
  for (let slot = 0; slot < store.count; slot += 1) {
    if (!isAmmoTurretKindCode(store.kind[slot] ?? 0)) continue;
    pushBucket(map, addonBucketKey(probeAddonAtSlot(store, slot, 0).position), slot);
  }
  cache.turretCells = map;
  return map;
}

function findNearestBeltSlot(
  store: FactoryStore,
  beltCells: Map<BucketKey, number[]>,
  addonSlot: number,
  role: 0 | 1,
  includesSlot?: (slot: number) => boolean,
): number {
  const probe = probeAddonAtSlot(store, addonSlot, role);
  const cx = Math.floor(probe.position.x / ADDON_CELL_METRES);
  const cy = Math.floor(probe.position.y / ADDON_CELL_METRES);
  const cz = Math.floor(probe.position.z / ADDON_CELL_METRES);
  let nearestSlot = -1;
  let bestDistSq = Number.POSITIVE_INFINITY;
  let secondDistSq = Number.POSITIVE_INFINITY;

  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const bucket = beltCells.get(packAddonCoords(cx + dx, cy + dy, cz + dz));
        if (bucket === undefined) continue;
        for (let i = 0; i < bucket.length; i += 1) {
          const beltSlot = bucket[i];
          if (beltSlot === undefined) continue;
          if (includesSlot !== undefined && !includesSlot(beltSlot)) {
            continue;
          }
          const beltWorld = toWorld({
            x: store.posX[beltSlot] ?? 0,
            y: store.posY[beltSlot] ?? 0,
            z: store.posZ[beltSlot] ?? 0,
          });
          const distSq = vec3DistanceSq(beltWorld, probe.position);
          if (
            distSq >= 1.0 ||
            !canAttachProbe(beltWorld, probe) ||
            !addonPassesBeltWorld(store, addonSlot, beltSlot, role, includesSlot)
          ) {
            continue;
          }
          if (distSq < bestDistSq) {
            secondDistSq = bestDistSq;
            bestDistSq = distSq;
            nearestSlot = beltSlot;
          } else if (distSq < secondDistSq) {
            secondDistSq = distSq;
          }
        }
      }
    }
  }

  if (nearestSlot < 0 || Math.abs(bestDistSq - secondDistSq) < 1e-6) {
    return -1;
  }
  return nearestSlot;
}

function findAddonsForBelt(
  store: FactoryStore,
  beltSlot: number,
  addonCells: Map<BucketKey, number[]>,
  beltCells: Map<BucketKey, number[]>,
  role: 0 | 1,
  includesSlot?: (slot: number) => boolean,
): number[] {
  const beltWorld = toWorld({
    x: store.posX[beltSlot] ?? 0,
    y: store.posY[beltSlot] ?? 0,
    z: store.posZ[beltSlot] ?? 0,
  });
  const cx = Math.floor(beltWorld.x / ADDON_CELL_METRES);
  const cy = Math.floor(beltWorld.y / ADDON_CELL_METRES);
  const cz = Math.floor(beltWorld.z / ADDON_CELL_METRES);

  const matchedSlots: number[] = [];
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const bucket = addonCells.get(packAddonCoords(cx + dx, cy + dy, cz + dz));
        if (bucket === undefined) continue;
        for (let i = 0; i < bucket.length; i += 1) {
          const addonSlot = bucket[i];
          if (addonSlot === undefined) continue;
          if (includesSlot !== undefined && !includesSlot(addonSlot)) {
            continue;
          }
          // Confirm belt is the addon's nearest matched target (matching DSP one-belt-per-probe rule)
          const nearest = findNearestBeltSlot(store, beltCells, addonSlot, role, includesSlot);
          if (nearest === beltSlot) {
            matchedSlots.push(addonSlot);
          }
        }
      }
    }
  }
  if (matchedSlots.length > 1) {
    matchedSlots.sort((a, b) => a - b);
    // Deduplicate if two probes shared a cell (SprayCoater has separate role cells, so safe)
    let write = 1;
    for (let read = 1; read < matchedSlots.length; read += 1) {
      const slot = matchedSlots[read];
      if (slot !== undefined && slot !== matchedSlots[write - 1]) {
        matchedSlots[write++] = slot;
      }
    }
    matchedSlots.length = write;
  }
  return matchedSlots;
}

/** Resolves the conveyor belt monitored by `monitor` within its owning factory or {@link FactoryView}. */
export function resolveMonitoredBelt(monitor: TrafficMonitor): ConveyorBelt | undefined {
  const { viewBinding, store, slot } = requireLiveHandleInfo(
    monitor,
    [BuildingKind.TrafficMonitor],
    "traffic monitor",
  );
  if (store.count === 0) return undefined;
  const cache = getOrCreateAddonCache(store);
  const beltCells = ensureBeltCells(store, cache);
  const includesFn = viewBinding.isFiltered
    ? (s: number) => viewBinding.includesSlot(s)
    : undefined;
  const beltSlot = findNearestBeltSlot(store, beltCells, slot, 0, includesFn);
  return beltSlot >= 0
    ? (getBuildingHandleBySlot(viewBinding, beltSlot) as ConveyorBelt)
    : undefined;
}

/** Resolves all traffic monitors spatially attached to `belt` within its owning factory or {@link FactoryView}. */
export function resolveAttachedTrafficMonitors(belt: ConveyorBelt): readonly TrafficMonitor[] {
  const { viewBinding, store, slot } = requireLiveHandleInfo(
    belt,
    [BuildingKind.ConveyorBelt],
    "conveyor belt",
  );
  if (store.monitorPool.count === 0) return EMPTY_MONITORS;
  const cache = getOrCreateAddonCache(store);
  const monitorCells = ensureMonitorCells(store, cache);
  const beltCells = ensureBeltCells(store, cache);
  const includesFn = viewBinding.isFiltered
    ? (s: number) => viewBinding.includesSlot(s)
    : undefined;
  const slots = findAddonsForBelt(store, slot, monitorCells, beltCells, 0, includesFn);
  if (slots.length === 0) return EMPTY_MONITORS;
  const out = new Array<TrafficMonitor>(slots.length);
  for (let i = 0; i < slots.length; i += 1) {
    const mSlot = slots[i];
    if (mSlot !== undefined) {
      out[i] = getBuildingHandleBySlot(viewBinding, mSlot) as TrafficMonitor;
    }
  }
  return Object.freeze(out);
}

/** Resolves the lower cargo belt sprayed by `sprayCoater` within its owning factory or {@link FactoryView}. */
export function resolveCargoBelt(sprayCoater: SprayCoater): ConveyorBelt | undefined {
  const { viewBinding, store, slot } = requireLiveHandleInfo(
    sprayCoater,
    [BuildingKind.SprayCoater],
    "spray coater",
  );
  const cache = getOrCreateAddonCache(store);
  const beltCells = ensureBeltCells(store, cache);
  const includesFn = viewBinding.isFiltered
    ? (s: number) => viewBinding.includesSlot(s)
    : undefined;
  const beltSlot = findNearestBeltSlot(store, beltCells, slot, 0, includesFn);
  return beltSlot >= 0
    ? (getBuildingHandleBySlot(viewBinding, beltSlot) as ConveyorBelt)
    : undefined;
}

/** Resolves the upper proliferator supply belt feeding `sprayCoater` within its owning factory or {@link FactoryView}. */
export function resolveProliferatorBelt(sprayCoater: SprayCoater): ConveyorBelt | undefined {
  const { viewBinding, store, slot } = requireLiveHandleInfo(
    sprayCoater,
    [BuildingKind.SprayCoater],
    "spray coater",
  );
  const cache = getOrCreateAddonCache(store);
  const beltCells = ensureBeltCells(store, cache);
  const includesFn = viewBinding.isFiltered
    ? (s: number) => viewBinding.includesSlot(s)
    : undefined;
  const beltSlot = findNearestBeltSlot(store, beltCells, slot, 1, includesFn);
  return beltSlot >= 0
    ? (getBuildingHandleBySlot(viewBinding, beltSlot) as ConveyorBelt)
    : undefined;
}

/** Resolves spray coaters spatially attached to `belt`, optionally filtered by attachment `role`. */
export function resolveAttachedSprayCoaters(
  belt: ConveyorBelt,
  role?: SprayCoaterBeltRole,
): readonly SprayCoater[] {
  if (role !== undefined && role !== "cargo" && role !== "proliferator") {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `Invalid SprayCoaterBeltRole: ${String(role)}.`,
    );
  }
  const { viewBinding, store, slot } = requireLiveHandleInfo(
    belt,
    [BuildingKind.ConveyorBelt],
    "conveyor belt",
  );
  if (store.sprayCoaterPool.count === 0) return EMPTY_SPRAY_COATERS;
  const cache = getOrCreateAddonCache(store);
  const beltCells = ensureBeltCells(store, cache);
  const includesFn = viewBinding.isFiltered
    ? (s: number) => viewBinding.includesSlot(s)
    : undefined;

  let slots: number[];
  if (role === "cargo") {
    slots = findAddonsForBelt(
      store,
      slot,
      ensureSprayCells(store, cache, 0),
      beltCells,
      0,
      includesFn,
    );
  } else if (role === "proliferator") {
    slots = findAddonsForBelt(
      store,
      slot,
      ensureSprayCells(store, cache, 1),
      beltCells,
      1,
      includesFn,
    );
  } else {
    const cargoSlots = findAddonsForBelt(
      store,
      slot,
      ensureSprayCells(store, cache, 0),
      beltCells,
      0,
      includesFn,
    );
    const prolifSlots = findAddonsForBelt(
      store,
      slot,
      ensureSprayCells(store, cache, 1),
      beltCells,
      1,
      includesFn,
    );
    if (cargoSlots.length === 0) {
      slots = prolifSlots;
    } else if (prolifSlots.length === 0) {
      slots = cargoSlots;
    } else {
      const merged = [...cargoSlots, ...prolifSlots];
      merged.sort((a, b) => a - b);
      let write = 1;
      for (let read = 1; read < merged.length; read += 1) {
        const cur = merged[read];
        if (cur !== undefined && cur !== merged[write - 1]) {
          merged[write++] = cur;
        }
      }
      merged.length = write;
      slots = merged;
    }
  }

  if (slots.length === 0) return EMPTY_SPRAY_COATERS;
  const out = new Array<SprayCoater>(slots.length);
  for (let i = 0; i < slots.length; i += 1) {
    const sSlot = slots[i];
    if (sSlot !== undefined) {
      out[i] = getBuildingHandleBySlot(viewBinding, sSlot) as SprayCoater;
    }
  }
  return Object.freeze(out);
}

/** Resolves the conveyor belt supplying ammunition to `turret` within its owning factory or {@link FactoryView}. */
export function resolveAmmoBelt(turret: AmmoTurret): ConveyorBelt | undefined {
  const { viewBinding, store, slot } = requireLiveHandleInfo(
    turret,
    AMMO_TURRET_KINDS,
    "ammo turret",
  );
  if (store.count === 0) return undefined;
  const cache = getOrCreateAddonCache(store);
  const beltCells = ensureBeltCells(store, cache);
  const includesFn = viewBinding.isFiltered
    ? (s: number) => viewBinding.includesSlot(s)
    : undefined;
  const beltSlot = findNearestBeltSlot(store, beltCells, slot, 0, includesFn);
  return beltSlot >= 0
    ? (getBuildingHandleBySlot(viewBinding, beltSlot) as ConveyorBelt)
    : undefined;
}

/** Resolves all belt-fed ammo-loading turrets spatially attached to `belt` within its owning factory or {@link FactoryView}. */
export function resolveAttachedTurrets(belt: ConveyorBelt): readonly AmmoTurret[] {
  const { viewBinding, store, slot } = requireLiveHandleInfo(
    belt,
    [BuildingKind.ConveyorBelt],
    "conveyor belt",
  );
  if (store.count === 0) return EMPTY_TURRETS;
  const cache = getOrCreateAddonCache(store);
  const turretCells = ensureTurretCells(store, cache);
  if (turretCells.size === 0) return EMPTY_TURRETS;
  const beltCells = ensureBeltCells(store, cache);
  const includesFn = viewBinding.isFiltered
    ? (s: number) => viewBinding.includesSlot(s)
    : undefined;
  const slots = findAddonsForBelt(store, slot, turretCells, beltCells, 0, includesFn);
  if (slots.length === 0) return EMPTY_TURRETS;
  const out = new Array<AmmoTurret>(slots.length);
  for (let i = 0; i < slots.length; i += 1) {
    const tSlot = slots[i];
    if (tSlot !== undefined) {
      out[i] = getBuildingHandleBySlot(viewBinding, tSlot) as AmmoTurret;
    }
  }
  return Object.freeze(out);
}

export { slotOf };
