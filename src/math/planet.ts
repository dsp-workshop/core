/**
 * Unified DSP spherical planet geometry and tangent-frame primitives.
 *
 * Single source of truth for:
 * - The 12 native latitude bands (`0..11`) and 23 directed planetary zones (`0..22`, south to north)
 *   on DSP's standard `segment = 200` sphere (`R = 200.2 m`, `0.36°/row`, buildable `[-250, +250]`).
 * - Periodic equatorial-angle longitude helpers (`x mod 1000`, shortest signed delta in `[-500, 500)`).
 * - Exact 3D tangent-frame orthonormal basis (`east, up, north`), quaternions matching Unity's
 *   `Maths.SphericalRotation(pos, yaw)`, and inverse spherical projection (`worldToPlanetGrid`).
 *
 * `planet.ts` uses float64 for latitude/longitude band math and matches DSP `float32` rounding
 * inside `worldToPlanetGrid` and spherical basis transforms.
 */
import {
  exchangeRotation,
  GRID_ANGLE,
  LAYER_METRES,
  type Quaternion,
  quatMultiply,
  quatNormalize,
  SURFACE_RADIUS,
  toWorld,
  transformVec3ByQuat,
  type Vector3,
  vec3Add,
  vec3Cross,
  vec3Dot,
  vec3Length,
  vec3LengthSq,
  vec3Normalize,
  vec3Sub,
  yawQuaternion,
} from "./vec3.js";

/** Total equatorial longitude grid units around the planet (`200 * 5 = 1000`). */
export const EQUATORIAL_GRIDS = 1000;

/** Angular latitude increment per meridional grid row in radians (`0.36 deg`). */
export const LATITUDE_STEP_RAD = GRID_ANGLE;

/** Degrees per meridional grid row (`360 / 1000 = 0.36 deg`). */
export const DEGREES_PER_ROW = 0.36;

/** Pole-most buildable meridional row index (`250 * 0.36° = 90°`). */
export const MAX_BUILDABLE_ROW = 250;

/** Pole-most buildable planetary latitude in degrees (`90°`). */
export const MAX_BUILDABLE_LATITUDE_DEG = 90;

/** Native DSP tolerance for aligning two meridians across a tropic boundary (`0.001 rad`). */
export const TROPIC_OFFSET_RAD_EPSILON = 0.001;

/** Equivalent tolerance in equatorial grid units (`0.001 / GRID_ANGLE ≈ 0.159 grids`). */
export const TROPIC_OFFSET_EQ_EPSILON = TROPIC_OFFSET_RAD_EPSILON / GRID_ANGLE;

/** Symmetric latitude band definition (`0..11`, equator to polar). */
export interface PlanetBand {
  readonly index: number;
  readonly firstRow: number;
  readonly lastRow: number;
  readonly areaSegments: number;
  readonly longitudeGrids: number;
  /** Equatorial angle grid units per 1 local longitude cell (`1000 / longitudeGrids`). */
  readonly stepX: number;
  readonly maxLatitudeDeg: number;
  /** North-south row capacity (band 0 spans both hemispheres continuously: 161 rows `[-80, +80]`). */
  readonly capacityRows: number;
}

/** Directed planetary latitude zone (`0..22`, ordered south to north). */
export interface PlanetZone {
  readonly zoneIndex: number;
  readonly bandIndex: number;
  readonly hemisphere: -1 | 0 | 1;
  readonly minRow: number;
  readonly maxRow: number;
  readonly areaSegments: number;
  readonly longitudeGrids: number;
  readonly stepX: number;
  readonly rows: number;
}

/** Local orthonormal tangent basis on the DSP sphere at `pos`. */
export interface SphericalBasis {
  readonly center: Vector3;
  readonly up: Vector3;
  readonly east: Vector3;
  readonly north: Vector3;
}

const RAW_BANDS: readonly (readonly [number, number, number])[] = [
  [0, 80, 200],
  [81, 130, 160],
  [131, 155, 120],
  [156, 180, 100],
  [181, 195, 80],
  [196, 210, 60],
  [211, 220, 40],
  [221, 230, 32],
  [231, 235, 20],
  [236, 240, 16],
  [241, 245, 8],
  [246, 250, 4],
];

/** Precomputed symmetric DSP latitude bands (`0..11`). */
export const PLANET_BANDS: readonly PlanetBand[] = Object.freeze(
  RAW_BANDS.map(([firstRow, lastRow, areaSegments], index) => {
    const longitudeGrids = areaSegments * 5;
    return Object.freeze({
      index,
      firstRow,
      lastRow,
      areaSegments,
      longitudeGrids,
      stepX: EQUATORIAL_GRIDS / longitudeGrids,
      maxLatitudeDeg: Math.round(lastRow * DEGREES_PER_ROW * 10) / 10,
      capacityRows: index === 0 ? lastRow * 2 + 1 : lastRow - firstRow + 1,
    });
  }),
);

function buildPlanetZones(): readonly PlanetZone[] {
  const zones: PlanetZone[] = [];
  // Southern hemisphere: bands 11 down to 1 (ordered south -> north)
  for (let b = PLANET_BANDS.length - 1; b >= 1; b -= 1) {
    const band = PLANET_BANDS[b]!;
    zones.push(
      Object.freeze({
        zoneIndex: zones.length,
        bandIndex: b,
        hemisphere: -1,
        minRow: -band.lastRow,
        maxRow: -band.firstRow,
        areaSegments: band.areaSegments,
        longitudeGrids: band.longitudeGrids,
        stepX: band.stepX,
        rows: band.lastRow - band.firstRow + 1,
      }),
    );
  }
  // Equatorial band 0: rows [-80, +80]
  const eq = PLANET_BANDS[0]!;
  zones.push(
    Object.freeze({
      zoneIndex: zones.length,
      bandIndex: 0,
      hemisphere: 0,
      minRow: -eq.lastRow,
      maxRow: eq.lastRow,
      areaSegments: eq.areaSegments,
      longitudeGrids: eq.longitudeGrids,
      stepX: eq.stepX,
      rows: eq.lastRow * 2 + 1,
    }),
  );
  // Northern hemisphere: bands 1 up to 11 (ordered south -> north)
  for (let b = 1; b < PLANET_BANDS.length; b += 1) {
    const band = PLANET_BANDS[b]!;
    zones.push(
      Object.freeze({
        zoneIndex: zones.length,
        bandIndex: b,
        hemisphere: 1,
        minRow: band.firstRow,
        maxRow: band.lastRow,
        areaSegments: band.areaSegments,
        longitudeGrids: band.longitudeGrids,
        stepX: band.stepX,
        rows: band.lastRow - band.firstRow + 1,
      }),
    );
  }
  return Object.freeze(zones);
}

/** Precomputed directed planetary latitude zones (`0..22`, south to north). */
export const PLANET_ZONES: readonly PlanetZone[] = buildPlanetZones();

/** Index of the equatorial zone (`[-80, +80]`) in {@link PLANET_ZONES}. */
export const EQUATORIAL_ZONE_INDEX = PLANET_BANDS.length - 1;

/** Looks up the symmetric DSP latitude band (`0..11`) matching `areaSegments`, or `undefined`. */
export function findBandByAreaSegments(areaSegments: number): PlanetBand | undefined {
  for (let i = 0; i < PLANET_BANDS.length; i += 1) {
    const band = PLANET_BANDS[i]!;
    if (band.areaSegments === areaSegments) {
      return band;
    }
  }
  return undefined;
}

/**
 * Returns `true` when latitude row `y` sits on the exact North or South Pole where DSP's
 * `Maths.SphericalRotation` falls back from the meridian tangent frame to the fixed polar basis
 * (`|cos(lat)| <= 1e-5`, covering exact `±250` and native float32 pole offsets like `±249.99975`).
 */
export function isPoleY(y: number): boolean {
  if (!Number.isFinite(y) || Math.abs(Math.abs(y) - MAX_BUILDABLE_ROW) > 0.01) {
    return false;
  }
  const cosLat = Math.fround(Math.cos(Math.fround(Math.fround(y) * GRID_ANGLE)));
  return Math.abs(cosLat) <= 1e-5;
}

/**
 * Checks whether a 2-zone source tropic pair `(srcZ0, srcZ1)` (ordered south-to-north after any
 * 180° flip) may paste onto destination pair `(dstZ0, dstZ1)`.
 *
 * Mirrors native DSP `BlueprintUtils.SnapTropic`: ratio reuse is enabled only when the source's
 * non-primary (pole-side) zone has `areaSegments > 4`. Polar-cap sources (`areaSegments === 4`)
 * require exact segment equality, whereas non-polar sources (e.g. `16 -> 8`) may still paste
 * by ratio onto the polar-cap boundary (`8 -> 4`).
 */
export function isTwoZoneTropicCompatible(
  srcZ0: PlanetZone,
  srcZ1: PlanetZone,
  dstZ0: PlanetZone,
  dstZ1: PlanetZone,
): boolean {
  const sourceTouchesPolarCap = srcZ0.areaSegments <= 4 || srcZ1.areaSegments <= 4;
  if (sourceTouchesPolarCap) {
    return srcZ0.areaSegments === dstZ0.areaSegments && srcZ1.areaSegments === dstZ1.areaSegments;
  }
  return (
    Math.abs(srcZ0.areaSegments / srcZ1.areaSegments - dstZ0.areaSegments / dstZ1.areaSegments) <=
    1e-4
  );
}

/** Snaps a continuous latitude row `y` to the nearest integer row (half away from zero), matching DSP `GetSnappedLatitudeGridIdx`. */
export function snapLatitudeRow(y: number): number {
  if (y === 0) return 0;
  return Math.sign(y) * Math.floor(Math.abs(y) + 0.5);
}

const BAND_INDEX_BY_ABS_ROW = (() => {
  const table = new Int8Array(MAX_BUILDABLE_ROW + 1);
  for (let b = 0; b < PLANET_BANDS.length; b += 1) {
    const band = PLANET_BANDS[b]!;
    for (let r = band.firstRow; r <= band.lastRow; r += 1) {
      table[r] = b;
    }
  }
  return table;
})();

/** Returns the directed zone index (`0..22`) containing integer latitude `row`, or `-1` outside `[-250, +250]`. */
export function getZoneIndexForRow(row: number): number {
  const absRow = Math.abs(row);
  if (absRow > MAX_BUILDABLE_ROW) return -1;
  const band = BAND_INDEX_BY_ABS_ROW[absRow]!;
  if (band === 0) return EQUATORIAL_ZONE_INDEX;
  return row < 0 ? EQUATORIAL_ZONE_INDEX - band : EQUATORIAL_ZONE_INDEX + band;
}

/** Returns the directed zone index (`0..22`) for continuous latitude `y`, or `-1` outside buildable bounds. */
export function getZoneIndexForY(y: number): number {
  if (!Number.isFinite(y)) return -1;
  return getZoneIndexForRow(snapLatitudeRow(y));
}

/** Clamps continuous latitude `y` to the nearest valid zone index (`0..22`). */
export function clampZoneIndexForY(y: number): number {
  const row = snapLatitudeRow(Number.isFinite(y) ? y : 0);
  if (row < -MAX_BUILDABLE_ROW) return 0;
  if (row > MAX_BUILDABLE_ROW) return PLANET_ZONES.length - 1;
  return getZoneIndexForRow(row);
}

/** Returns `true` if `y` lies inside the buildable planetary latitude band range (`[-250, +250]`). */
export function isBuildableY(y: number): boolean {
  // Small `0.01` slack absorbs float32 rounding on entities placed at row `±250`.
  return Number.isFinite(y) && Math.abs(y) <= MAX_BUILDABLE_ROW + 0.01;
}

/**
 * Computes clockwise horizontal bearing in degrees from `(fromX, fromY)` to `(toX, toY)`,
 * respecting `[0, 1000)` longitude wraparound and latitude cosine compression.
 * Returns `null` when the two points coincide horizontally within `1e-4` grid units.
 */
export function computePlanetaryBearingYaw(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
): number | null {
  const dx = shortestLongitudeDelta(fromX, toX);
  const dy = toY - fromY;
  const midLatRad = (fromY + toY) * 0.5 * LATITUDE_STEP_RAD;
  const eastDist = dx * Math.cos(midLatRad);
  // Treat nearly coincident endpoints as degenerate so bearing yaw stays undefined instead of noisy.
  if (Math.hypot(eastDist, dy) <= 1e-4) {
    return null;
  }
  return Math.atan2(eastDist, dy) * (180 / Math.PI);
}

/** Wraps an equatorial-angle longitude coordinate into `[0, 1000)` in `float32`. */
export function wrapLongitude(x: number): number {
  const mod = ((x % EQUATORIAL_GRIDS) + EQUATORIAL_GRIDS) % EQUATORIAL_GRIDS;
  const rounded = Math.fround(mod);
  return rounded >= EQUATORIAL_GRIDS || rounded === 0 ? 0 : rounded;
}

/** Computes the shortest signed equatorial-angle delta `toX - fromX` in `[-500, +500)`. */
export function shortestLongitudeDelta(fromX: number, toX: number): number {
  let d = (toX - fromX) % EQUATORIAL_GRIDS;
  if (d >= 500) d -= EQUATORIAL_GRIDS;
  if (d < -500) d += EQUATORIAL_GRIDS;
  return d;
}

/**
 * Finds the starting directed zone index (`0..22`) whose contiguous sequence of `areaSegments`
 * matches `segments` exactly (south to north). Every contiguous multi-area sequence (`length >= 2`)
 * across the 23 buildable zones is globally unique.
 */
export function findZoneSequenceBySegments(segments: readonly number[]): number {
  const len = segments.length;
  if (len < 2 || len > PLANET_ZONES.length) return -1;
  const limit = PLANET_ZONES.length - len;
  for (let start = 0; start <= limit; start += 1) {
    let match = true;
    for (let j = 0; j < len; j += 1) {
      if (PLANET_ZONES[start + j]!.areaSegments !== segments[j]) {
        match = false;
        break;
      }
    }
    if (match) return start;
  }
  return -1;
}

/** Computes the local orthonormal spherical basis `(east, up, north)` at planetary grid `pos`. */
export function sphericalBasis(pos: Vector3): SphericalBasis {
  const center = toWorld(pos);
  const up = vec3Normalize(center);
  const eastRaw: Vector3 = { x: Math.fround(-up.z), y: 0, z: up.x };
  // Fall back to world `+X` at the poles using the exact same threshold as `isPoleY` and Unity's
  // `Maths.SphericalRotation` (`Vector3.Cross(up, Vector3.up).normalized` `1e-5` magnitude epsilon).
  const east =
    !isPoleY(pos.y) && vec3LengthSq(eastRaw) > 1e-10
      ? vec3Normalize(eastRaw)
      : ({ x: 1, y: 0, z: 0 } as Vector3);
  const north = vec3Cross(east, up);
  return { center, up, east, north };
}

/** Converts an orthonormal 3x3 column basis `[c0 | c1 | c2]` into a unit quaternion. */
export function rotationMatrixToQuat(c0: Vector3, c1: Vector3, c2: Vector3): Quaternion {
  const m00 = c0.x;
  const m10 = c0.y;
  const m20 = c0.z;
  const m01 = c1.x;
  const m11 = c1.y;
  const m21 = c1.z;
  const m02 = c2.x;
  const m12 = c2.y;
  const m22 = c2.z;

  const trace = m00 + m11 + m22;
  let qx: number;
  let qy: number;
  let qz: number;
  let qw: number;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    qw = 0.25 * s;
    qx = (m21 - m12) / s;
    qy = (m02 - m20) / s;
    qz = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    qw = (m21 - m12) / s;
    qx = 0.25 * s;
    qy = (m01 + m10) / s;
    qz = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    qw = (m02 - m20) / s;
    qx = (m01 + m10) / s;
    qy = 0.25 * s;
    qz = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    qw = (m10 - m01) / s;
    qx = (m02 + m20) / s;
    qy = (m12 + m21) / s;
    qz = 0.25 * s;
  }
  return quatNormalize({ x: qx, y: qy, z: qz, w: qw });
}

/** Returns the upright spherical orientation quaternion (`yaw = 0`, facing local north) at `pos`. */
export function sphericalBaseQuat(pos: Vector3): Quaternion {
  const { east, up, north } = sphericalBasis(pos);
  return rotationMatrixToQuat(east, up, north);
}

/** Returns the world-space orientation quaternion of an upright building at `pos` with clockwise `yawDeg`. */
export function sphericalBuildingQuat(pos: Vector3, yawDeg: number): Quaternion {
  return quatMultiply(sphericalBaseQuat(pos), yawQuaternion(yawDeg));
}

/** Converts a factory-local quaternion `(east, north, up)` at `pos` into a 3D world-space quaternion. */
export function sphericalLocalQuatToWorld(pos: Vector3, factoryLocalQuat: Quaternion): Quaternion {
  return quatMultiply(sphericalBaseQuat(pos), exchangeRotation(factoryLocalQuat));
}

/** Transforms a building-local Unity metre offset into 3D spherical world metres. */
export function localOffsetToWorld(pos: Vector3, yawDeg: number, localMetres: Vector3): Vector3 {
  const base = toWorld(pos);
  const offset = transformVec3ByQuat(localMetres, sphericalBuildingQuat(pos, yawDeg));
  return vec3Add(base, offset);
}

/** Transforms a building-local unit direction vector into 3D spherical world direction. */
export function localDirectionToWorld(pos: Vector3, yawDeg: number, localDir: Vector3): Vector3 {
  return vec3Normalize(transformVec3ByQuat(localDir, sphericalBuildingQuat(pos, yawDeg)));
}

/** Converts 3D spherical world metres back to unified planetary grid coordinates `(x_eq, y_lat, z)`. */
export function worldToPlanetGrid(world: Vector3, referenceLongitude?: number): Vector3 {
  const radius = vec3Length(world);
  if (radius === 0) {
    return {
      x: referenceLongitude !== undefined ? Math.fround(referenceLongitude) : 0,
      y: 0,
      z: Math.fround(-SURFACE_RADIUS / LAYER_METRES),
    };
  }
  let longitude = Math.fround(Math.fround(Math.atan2(world.x, -world.z)) / GRID_ANGLE);
  if (referenceLongitude !== undefined) {
    longitude = Math.fround(
      longitude +
        Math.fround(
          Math.round(Math.fround((referenceLongitude - longitude) / EQUATORIAL_GRIDS)) *
            EQUATORIAL_GRIDS,
        ),
    );
  } else {
    longitude = wrapLongitude(longitude);
  }
  const sinLat = Math.max(-1, Math.min(1, Math.fround(world.y / radius)));
  const latitude = Math.fround(Math.fround(Math.asin(sinLat)) / GRID_ANGLE);
  const rawDr = radius - SURFACE_RADIUS;
  // Snap tiny radial rounding residuals onto ground layer `0`.
  const layer = Math.abs(rawDr) < 1e-4 ? 0 : Math.fround(Math.fround(rawDr) / LAYER_METRES);
  return { x: longitude, y: latitude, z: layer };
}

/** Computes a facility slot's exact 3D spherical world-metre position. */
export function computeSphericalSlotWorld(
  buildingPos: Vector3,
  yawDeg: number,
  slotLocalPos: Vector3,
): Vector3 {
  return localOffsetToWorld(buildingPos, yawDeg, slotLocalPos);
}

/** Computes a facility slot's unified planetary grid position unwrapped near `buildingPos.x`. */
export function computeSphericalSlotGrid(
  buildingPos: Vector3,
  yawDeg: number,
  slotLocalPos: Vector3,
): Vector3 {
  const slotWorld = computeSphericalSlotWorld(buildingPos, yawDeg, slotLocalPos);
  return worldToPlanetGrid(slotWorld, buildingPos.x);
}

/** Returns the DSP longitude segment count for a zero-based 5-row latitude index (`segIdx`). */
export function longitudeSegmentsForLatitudeIndex(segIdx: number): number {
  const row = segIdx <= 0 ? 0 : Math.min(250, segIdx * 5 + 1);
  for (let i = 0; i < PLANET_BANDS.length; i += 1) {
    const band = PLANET_BANDS[i]!;
    if (row <= band.lastRow) {
      return band.areaSegments;
    }
  }
  return 4;
}

/**
 * Computes sorter span in native latitude-band-weighted grid segments, matching DSP's
 * `PlanetGrid.CalcSegmentsAcross(posR, posA, posB)` for the standard 200-segment planet.
 */
export function calcSegmentsAcross(
  refWorld: Vector3,
  fromWorld: Vector3,
  toWorldPos: Vector3,
): number {
  const posR = vec3Normalize(refWorld);
  const posA = vec3Normalize(fromWorld);
  const posB = vec3Normalize(toWorldPos);
  const latR = Math.asin(Math.max(-1, Math.min(1, posR.y)));
  const segIdx = Math.floor(Math.max(0, Math.abs((latR / (Math.PI * 2)) * 200) - 0.1));
  const lngSegments = longitudeSegmentsForLatitudeIndex(segIdx);
  const lngStep = Math.max(0.0048, (Math.cos(latR) * Math.PI * 2) / (lngSegments * 5));
  const latStep = GRID_ANGLE;

  const latA = Math.asin(Math.max(-1, Math.min(1, posA.y)));
  const lonA = Math.atan2(posA.x, -posA.z);
  const latB = Math.asin(Math.max(-1, Math.min(1, posB.y)));
  const lonB = Math.atan2(posB.x, -posB.z);

  let dLon = Math.abs(lonA - lonB);
  if (dLon > Math.PI) {
    dLon = Math.PI * 2 - dLon;
  }
  const dLat = Math.abs(latA - latB);
  const totalDelta = dLat + dLon;
  const wLon = totalDelta > 0 ? dLon / totalDelta : 0;
  const wLat = totalDelta > 0 ? dLat / totalDelta : 1;
  const stepAngle = lngStep * wLon + latStep * wLat;

  return vec3Length(vec3Sub(posB, posA)) / stepAngle;
}

/**
 * Computes the local physical grid step length (metres) at `posWorld` along `dirWorld`,
 * matching DSP's `PlanetGrid.CalcLocalGridSize(posR, dir)` for a 200-segment planet.
 */
export function calcLocalGridSize(posWorld: Vector3, dirWorld: Vector3): number {
  const mag = vec3Length(posWorld);
  if (mag <= 0) {
    return SURFACE_RADIUS * GRID_ANGLE;
  }
  const nY = posWorld.y / mag;
  const eastRaw: Vector3 = { x: -posWorld.z, y: 0, z: posWorld.x };
  const eastDot = vec3LengthSq(eastRaw) > 1e-10 ? vec3Dot(vec3Normalize(eastRaw), dirWorld) : 0;
  if (Math.abs(eastDot) < 0.7) {
    return mag * GRID_ANGLE;
  }
  const lat = Math.asin(Math.max(-1, Math.min(1, nY)));
  const segIdx = Math.floor(Math.max(0, Math.abs((lat / (Math.PI * 2)) * 200) - 0.1));
  const lngSeg = longitudeSegmentsForLatitudeIndex(segIdx);
  return mag * Math.max(Math.PI / 1000, (Math.cos(lat) * Math.PI * 2) / (lngSeg * 5));
}

/** Converts a 3D world-space Unity quaternion back to factory-local `(east, north, up)` at `pos`. */
export function worldQuatToFactoryLocal(pos: Vector3, worldRot: Quaternion): Quaternion {
  const base = sphericalBaseQuat(pos);
  const invBase: Quaternion = { x: -base.x, y: -base.y, z: -base.z, w: base.w };
  return exchangeRotation(quatNormalize(quatMultiply(invBase, worldRot)));
}
