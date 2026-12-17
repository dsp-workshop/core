/**
 * Planetary latitude-zone grid geometry and East-West compression model matching native DSP
 * spherical planet bands (`PlanetGrid.cs` / `BuildTool_BlueprintPaste.cs`).
 *
 * Design intent:
 * - Models all 11 native spherical planet longitude bands (`1000` grids at the equator down to
 *   `40` near the poles, `0.36°/row`, buildable up to row `245` / `88.2°`).
 * - Accepts any continuous `maxLatitude` in `[0, 90]` (clamped to `88.2°`) without snapping to
 *   UI slider ticks:
 *   - `0` (or omitted): pure `0°` equatorial baseline — unlimited capacity, `scaleX = 1`,
 *     diagnostics invariant to latitude.
 *   - `(0°, 28.8°]`: equatorial band (`1000` grids, both hemispheres connected, `capacityRows = 2r`).
 *   - `(28.8°, 90°]`: enclosing non-equatorial band (`capacityRows = max(1, r - firstRow + 1)`).
 * - Supports two evaluation modes centered at `latitudeCenterY` (or factory `midY` when omitted):
 *   - `Dynamic`: maps each building's `y` relative to `centerY` onto its exact meridional row
 *     (clamping `scaleX <= 1` so wider equator-ward edges never mask equatorial collisions).
 *   - `Narrowest`: uniformly applies the cumulative tightest `scaleX` across `[0°, maxLatitude]`.
 */
import { DiagnosticLatitudeMode } from "../contracts.js";

/** Angular latitude increment per meridional grid row in radians (`0.36 deg`). */
export const LATITUDE_STEP_RAD = (2 * Math.PI) / 1000;

/** Degrees per meridional grid row (`360 / 1000 = 0.36 deg`). */
export const DEGREES_PER_ROW = 0.36;

/** Pole-most buildable meridional row index (`245 * 0.36° = 88.2°`). */
export const MAX_BUILDABLE_ROW = 245;

/** Pole-most buildable planetary latitude in degrees (`88.2°`). */
export const MAX_BUILDABLE_LATITUDE_DEG = 88.2;

/** Native DSP spherical planet latitude band definition. */
export interface LatitudeBand {
  readonly index: number;
  readonly firstRow: number;
  readonly lastRow: number;
  readonly longitudeGrids: number;
  readonly maxLatitudeDeg: number;
  /** North-south row capacity (band 0 spans both hemispheres continuously: 160 rows). */
  readonly capacityRows: number;
  /** Minimum East-West cell scale factor relative to the equator inside this band. */
  readonly minScaleX: number;
  /** Maximum East-West cell scale factor relative to the equator inside this band. */
  readonly maxScaleX: number;
}

/** Resolved continuous target planetary latitude zone parameters. */
export interface ResolvedLatitudeZone {
  readonly active: boolean;
  /** Clamped target latitude in degrees (`0` to `88.2`). */
  readonly maxLatitudeDeg: number;
  /** Highest native DSP latitude band index (`0..10`) containing `maxLatitudeDeg`. */
  readonly bandIndex: number;
  /** First meridional row of the target zone (`0` for equatorial, `band.firstRow` otherwise). */
  readonly firstRow: number;
  /** Effective pole-ward meridional row of the target zone (`<= band.lastRow`). */
  readonly lastRow: number;
  /** Longitude grid count of the target band (`1000` down to `40`). */
  readonly longitudeGrids: number;
  /** North-south row capacity for this target zone (`null` for `0°` unlimited mode). */
  readonly capacityRows: number | null;
  /** Cumulative tightest East-West compression factor across `[0°, maxLatitudeDeg]` (`<= 1`). */
  readonly minScaleX: number;
  /** Meridional row producing `minScaleX` across `[0°, maxLatitudeDeg]`. */
  readonly worstRow: number;
  /** Longitude grid count of the band producing `minScaleX`. */
  readonly worstLongitudeGrids: number;
  /** True for `0°` and equatorial zones (`<= 28.8°`). */
  readonly isEquatorial: boolean;
}

/** Pinned spherical pose (`row`, `longitudeGrids`) for per-belt `BELT_OVERLAP` evaluation. */
export interface LatitudeBeltPose {
  readonly row: number;
  readonly longitudeGrids: number;
}

/** Native DSP 11 planetary latitude bands (`firstRow`, `lastRow`, `longitudeGrids`). */
const RAW_BANDS: readonly (readonly [number, number, number])[] = [
  [0, 80, 1000],
  [81, 130, 800],
  [131, 155, 600],
  [156, 180, 500],
  [181, 195, 400],
  [196, 210, 300],
  [211, 220, 200],
  [221, 230, 160],
  [231, 235, 100],
  [236, 240, 80],
  [241, 245, 40],
];

/** Computes East-West cell width scale relative to equator at meridional `row` in `longitudeGrids`. */
export function scaleXAtRow(row: number, longitudeGrids: number): number {
  return (1000 / longitudeGrids) * Math.cos(Math.abs(row) * LATITUDE_STEP_RAD);
}

/** Precomputed native DSP latitude bands (`0..10`). */
export const LATITUDE_BANDS: readonly LatitudeBand[] = Object.freeze(
  RAW_BANDS.map(([firstRow, lastRow, longitudeGrids], index) =>
    Object.freeze({
      index,
      firstRow,
      lastRow,
      longitudeGrids,
      maxLatitudeDeg: Math.round(lastRow * DEGREES_PER_ROW * 10) / 10,
      capacityRows: index === 0 ? lastRow * 2 : lastRow - firstRow + 1,
      minScaleX: scaleXAtRow(lastRow, longitudeGrids),
      maxScaleX: scaleXAtRow(firstRow, longitudeGrids),
    }),
  ),
);

const INACTIVE_ZONE: ResolvedLatitudeZone = Object.freeze({
  active: false,
  maxLatitudeDeg: 0,
  bandIndex: 0,
  firstRow: 0,
  lastRow: 0,
  longitudeGrids: 1000,
  capacityRows: null,
  minScaleX: 1,
  worstRow: 0,
  worstLongitudeGrids: 1000,
  isEquatorial: true,
});

const ROW_EPS = 1e-6;

/** Resolves any continuous `maxLatitudeDeg` (`0..90`) to its physical DSP latitude zone. */
export function resolveLatitudeZone(maxLatitudeDeg: number | undefined): ResolvedLatitudeZone {
  if (maxLatitudeDeg === undefined || !Number.isFinite(maxLatitudeDeg) || maxLatitudeDeg <= 0) {
    return INACTIVE_ZONE;
  }
  const clampedDeg = Math.min(MAX_BUILDABLE_LATITUDE_DEG, Math.max(0, maxLatitudeDeg));
  const targetRow = Math.min(MAX_BUILDABLE_ROW, clampedDeg / DEGREES_PER_ROW);

  // Equatorial band 0 (0°..28.8°, both hemispheres connected, 1000 longitude grids)
  if (targetRow <= 80 + ROW_EPS) {
    const lastRow = Math.min(80, targetRow);
    const minScaleX = Math.min(1, scaleXAtRow(lastRow, 1000));
    return {
      active: true,
      maxLatitudeDeg: clampedDeg,
      bandIndex: 0,
      firstRow: 0,
      lastRow,
      longitudeGrids: 1000,
      capacityRows: lastRow * 2,
      minScaleX,
      worstRow: lastRow,
      worstLongitudeGrids: 1000,
      isEquatorial: true,
    };
  }

  // Non-equatorial bands 1..10: locate enclosing band and cumulative tightest scale in [0°, maxLat]
  let worstScale = Math.min(1, scaleXAtRow(80, 1000));
  let worstRow = 80;
  let worstLongitudeGrids = 1000;
  let targetBand = LATITUDE_BANDS[LATITUDE_BANDS.length - 1]!;

  for (let b = 1; b < LATITUDE_BANDS.length; b += 1) {
    const band = LATITUDE_BANDS[b]!;
    if (targetRow <= band.lastRow + ROW_EPS || b === LATITUDE_BANDS.length - 1) {
      targetBand = band;
      break;
    }
    if (band.minScaleX < worstScale) {
      worstScale = band.minScaleX;
      worstRow = band.lastRow;
      worstLongitudeGrids = band.longitudeGrids;
    }
  }

  const effectiveLastRow = Math.max(targetBand.firstRow, Math.min(targetBand.lastRow, targetRow));
  const targetBandScale = Math.min(1, scaleXAtRow(effectiveLastRow, targetBand.longitudeGrids));
  if (targetBandScale < worstScale) {
    worstScale = targetBandScale;
    worstRow = effectiveLastRow;
    worstLongitudeGrids = targetBand.longitudeGrids;
  }

  return {
    active: true,
    maxLatitudeDeg: clampedDeg,
    bandIndex: targetBand.index,
    firstRow: targetBand.firstRow,
    lastRow: effectiveLastRow,
    longitudeGrids: targetBand.longitudeGrids,
    capacityRows: effectiveLastRow - targetBand.firstRow + 1,
    minScaleX: worstScale,
    worstRow,
    worstLongitudeGrids,
    isEquatorial: false,
  };
}

/** Evaluated planetary latitude & longitude context for a factory under target latitude options. */
export interface LatitudeEvaluationContext {
  readonly zone: ResolvedLatitudeZone;
  readonly mode: DiagnosticLatitudeMode;
  readonly active: boolean;
  readonly centerY: number;
  readonly safeMinY: number;
  readonly safeMaxY: number;
  readonly safeMinX: number;
  readonly safeMaxX: number;
  readonly isLongitudeOverflow: boolean;
  /** Tightest East-West compression factor anywhere in `[0°, maxLatitudeDeg]` (`<= 1`). */
  readonly rangeMinScaleX: number;
  /** Returns true when a building at grid `y` lies outside the fixed target zone safe strip. */
  isOutOfBoundsY(y: number): boolean;
  /** Returns true when the factory overflows East-West circumference and `x` lies outside `[safeMinX, safeMaxX]`. */
  isOutOfBoundsX(x: number): boolean;
  /**
   * Computes the East-West compression factor `scaleX <= 1` for a building at grid `y`.
   * - `Narrowest`: uniformly returns `rangeMinScaleX`.
   * - `Dynamic`: maps `y` relative to `centerY` (`0` for public calls) onto its meridional row
   *   (clamped `<= 1`), falling back to `rangeMinScaleX` outside the safe strip.
   */
  scaleXAtY(y: number): number;
  /**
   * Returns the pinned spherical `(row, longitudeGrids)` used for `BELT_OVERLAP` evaluation at
   * grid `y`, consistent with `scaleXAtY(y)` (never wider than the `0°` equator).
   */
  beltPoseAtY(y: number): LatitudeBeltPose;
}

const BOUNDS_EPS = 1e-4;
const EQUATOR_BELT_POSE: LatitudeBeltPose = Object.freeze({ row: 0, longitudeGrids: 1000 });

/**
 * Creates a planetary latitude & longitude zone evaluation context for diagnostics.
 *
 * The north-south safe strip is always centered at `internalCenterY` (`0` for all public calls;
 * shifted internally by `diagnoseMerge` when checking translated `source` self-collisions).
 * East-West longitude overflow is strictly translation-invariant (`maxX - minX > longitudeGrids`).
 */
export function createLatitudeEvaluationContext(
  maxLatitudeDeg: number | undefined,
  latitudeMode?: DiagnosticLatitudeMode,
  minX?: number,
  maxX?: number,
  internalCenterY = 0,
): LatitudeEvaluationContext {
  const zone = resolveLatitudeZone(maxLatitudeDeg);
  const mode =
    latitudeMode === DiagnosticLatitudeMode.Narrowest
      ? DiagnosticLatitudeMode.Narrowest
      : DiagnosticLatitudeMode.Dynamic;

  if (!zone.active || zone.capacityRows === null) {
    return {
      zone,
      mode,
      active: false,
      centerY: 0,
      safeMinY: Number.NEGATIVE_INFINITY,
      safeMaxY: Number.POSITIVE_INFINITY,
      safeMinX: Number.NEGATIVE_INFINITY,
      safeMaxX: Number.POSITIVE_INFINITY,
      isLongitudeOverflow: false,
      rangeMinScaleX: 1,
      isOutOfBoundsY: () => false,
      isOutOfBoundsX: () => false,
      scaleXAtY: () => 1,
      beltPoseAtY: () => EQUATOR_BELT_POSE,
    };
  }

  const centerY = Number.isFinite(internalCenterY) ? internalCenterY : 0;
  const cap = zone.capacityRows;
  const safeMinY = centerY - cap * 0.5;
  const safeMaxY = centerY + cap * 0.5;

  const hasFiniteX =
    minX !== undefined && maxX !== undefined && Number.isFinite(minX) && Number.isFinite(maxX);
  const spanX = hasFiniteX ? Math.max(0, maxX - minX) : 0;
  const lonCap = zone.longitudeGrids;
  const isLongitudeOverflow = spanX > lonCap + BOUNDS_EPS;
  const midX = hasFiniteX ? (minX + maxX) * 0.5 : 0;
  const safeMinX = midX - lonCap * 0.5;
  const safeMaxX = midX + lonCap * 0.5;

  const rangeMinScaleX = zone.minScaleX;
  const midRow = (zone.firstRow + zone.lastRow) * 0.5;
  const worstBeltPose: LatitudeBeltPose = Object.freeze({
    row: zone.worstRow,
    longitudeGrids: zone.worstLongitudeGrids,
  });

  const isOutOfBoundsY = (y: number): boolean =>
    y < safeMinY - BOUNDS_EPS || y > safeMaxY + BOUNDS_EPS;
  const isOutOfBoundsX = (x: number): boolean =>
    isLongitudeOverflow && (x < safeMinX - BOUNDS_EPS || x > safeMaxX + BOUNDS_EPS);

  if (mode === DiagnosticLatitudeMode.Narrowest) {
    return {
      zone,
      mode,
      active: true,
      centerY,
      safeMinY,
      safeMaxY,
      safeMinX,
      safeMaxX,
      isLongitudeOverflow,
      rangeMinScaleX,
      isOutOfBoundsY,
      isOutOfBoundsX,
      scaleXAtY: () => rangeMinScaleX,
      beltPoseAtY: () => worstBeltPose,
    };
  }

  const dynamicRowAtY = (y: number): number => {
    if (zone.isEquatorial) {
      return Math.min(zone.lastRow, Math.abs(y - centerY));
    }
    return Math.max(zone.firstRow, Math.min(zone.lastRow, midRow + (y - centerY)));
  };

  const scaleXAtY = (y: number): number => {
    if (isOutOfBoundsY(y)) {
      return rangeMinScaleX;
    }
    const row = dynamicRowAtY(y);
    return Math.min(1, scaleXAtRow(row, zone.longitudeGrids));
  };

  const beltPoseAtY = (y: number): LatitudeBeltPose => {
    if (isOutOfBoundsY(y)) {
      return worstBeltPose;
    }
    const row = dynamicRowAtY(y);
    if (scaleXAtRow(row, zone.longitudeGrids) > 1) {
      return EQUATOR_BELT_POSE;
    }
    return { row, longitudeGrids: zone.longitudeGrids };
  };

  return {
    zone,
    mode,
    active: true,
    centerY,
    safeMinY,
    safeMaxY,
    safeMinX,
    safeMaxX,
    isLongitudeOverflow,
    rangeMinScaleX,
    isOutOfBoundsY,
    isOutOfBoundsX,
    scaleXAtY,
    beltPoseAtY,
  };
}
