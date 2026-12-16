/**
 * Planetary latitude-zone grid geometry and East-West compression model matching native DSP
 * spherical planet bands (`PlanetGrid.cs` / `BuildTool_BlueprintPaste.cs`).
 *
 * Design intent:
 * - Models all 11 spherical planet longitude bands (1000 grids at the equator down to 40 near
 *   the poles) and exposes 15 discrete target-latitude ticks (`0 deg` uncompressed through
 *   `88.2 deg`) shared between `diagnoseFactory` / `diagnoseMerge` and editor UI sliders.
 * - Dynamic worst-case compression (`createLatitudeEvaluationContext`): Rather than applying a
 *   single pessimistic global scale factor, computes per-row `scaleXAtY(y)` by pushing the
 *   blueprint's North-South span against both edges of every band up to `maxLatitudeDeg`,
 *   flagging overflow buildings outside the centered safe strip (`OUT_OF_LATITUDE_BOUNDS`)
 *   and falling back to `rangeMinScaleX` for overflowed rows.
 */

/** Angular latitude increment per meridional grid row in radians (`0.36 deg`). */
export const LATITUDE_STEP_RAD = (2 * Math.PI) / 1000;

/** Degrees per meridional grid row (`360 / 1000 = 0.36 deg`). */
export const DEGREES_PER_ROW = 0.36;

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

/** Discrete target latitude tick exposed to diagnostics and editor UI controls. */
export interface LatitudeZoneTick {
  /** Maximum target planetary latitude in degrees (`0` to `88.2`). */
  readonly maxLatitudeDeg: number;
  /** Highest native DSP latitude band index (`0..10`) included by this tick. */
  readonly bandIndex: number;
  /** Longitude grid count of the highest included band (`1000` down to `40`). */
  readonly longitudeGrids: number;
  /**
   * North-south capacity in grid cells for this target zone (`null` for `0°` uncompressed mode).
   * Equatorial ticks (`7.2°..28.8°`) use connected both-hemisphere `×2` capacity; higher bands use
   * single-hemisphere band capacity.
   */
  readonly capacityRows: number | null;
  /** Tightest East-West compression ratio across `[0°, maxLatitudeDeg]` relative to the equator. */
  readonly minScaleX: number;
  /** True for `0°` and equatorial sub-band ticks (`<= 28.8°`). */
  readonly isEquatorial: boolean;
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

function buildLatitudeZoneTicks(): readonly LatitudeZoneTick[] {
  const ticks: LatitudeZoneTick[] = [];
  // Equatorial ticks: 0° (uncompressed / unlimited) + 4 equatorial sub-steps (x2 N-S capacity)
  const eqRows = [0, 20, 40, 60, 80];
  for (let i = 0; i < eqRows.length; i += 1) {
    const row = eqRows[i]!;
    const deg = Math.round(row * DEGREES_PER_ROW * 10) / 10;
    ticks.push(
      Object.freeze({
        maxLatitudeDeg: deg,
        bandIndex: 0,
        longitudeGrids: 1000,
        capacityRows: row === 0 ? null : row * 2,
        minScaleX: scaleXAtRow(row, 1000),
        isEquatorial: true,
      }),
    );
  }

  // Non-equatorial bands 1..10: single-hemisphere capacity, running tightest compression in [0, maxLat]
  let runningMinScale = scaleXAtRow(80, 1000);
  for (let b = 1; b < LATITUDE_BANDS.length; b += 1) {
    const band = LATITUDE_BANDS[b]!;
    runningMinScale = Math.min(runningMinScale, band.minScaleX);
    ticks.push(
      Object.freeze({
        maxLatitudeDeg: band.maxLatitudeDeg,
        bandIndex: band.index,
        longitudeGrids: band.longitudeGrids,
        capacityRows: band.capacityRows,
        minScaleX: runningMinScale,
        isEquatorial: false,
      }),
    );
  }

  return Object.freeze(ticks);
}

/**
 * Fifteen discrete planetary latitude check ticks (`0°` through `88.2°`), aligned to DSP's
 * equatorial sub-divisions and non-equatorial latitude bands.
 */
export const LATITUDE_ZONE_TICKS: readonly LatitudeZoneTick[] = buildLatitudeZoneTicks();

/** Resolves any numeric `maxLatitudeDeg` (`0..90`) to its effective zone parameters. */
export function resolveLatitudeTick(maxLatitudeDeg: number | undefined): LatitudeZoneTick {
  if (maxLatitudeDeg === undefined || !Number.isFinite(maxLatitudeDeg) || maxLatitudeDeg <= 0) {
    return LATITUDE_ZONE_TICKS[0]!;
  }
  const clamped = Math.min(88.2, Math.max(0, maxLatitudeDeg));
  // Snap to the nearest tick whose maxLatitudeDeg >= clamped (or exact match within epsilon)
  for (let i = 1; i < LATITUDE_ZONE_TICKS.length; i += 1) {
    const tick = LATITUDE_ZONE_TICKS[i]!;
    if (clamped <= tick.maxLatitudeDeg + 1e-4) {
      return tick;
    }
  }
  return LATITUDE_ZONE_TICKS[LATITUDE_ZONE_TICKS.length - 1]!;
}

/** Evaluated north-south latitude context for a factory bounding span under a target latitude tick. */
export interface LatitudeEvaluationContext {
  readonly tick: LatitudeZoneTick;
  readonly active: boolean;
  readonly minY: number;
  readonly maxY: number;
  readonly spanY: number;
  readonly safeMinY: number;
  readonly safeMaxY: number;
  readonly isOverflow: boolean;
  /** Tightest East-West compression factor anywhere in `[0°, maxLatitudeDeg]`. */
  readonly rangeMinScaleX: number;
  /** Returns true when a building at grid `y` lies outside the centered target zone safe strip. */
  isOutOfBoundsY(y: number): boolean;
  /**
   * Computes the worst-case East-West compression factor `scaleX <= 1` for a building at grid `y`.
   * Inside the safe strip, uses dynamic edge-push across all target bands; outside the safe strip,
   * falls back to `rangeMinScaleX`.
   */
  scaleXAtY(y: number): number;
}

const BOUNDS_EPS = 1e-4;

/** Creates a dynamic latitude-zone evaluation context for a factory spanning `[minY, maxY]`. */
export function createLatitudeEvaluationContext(
  minY: number,
  maxY: number,
  maxLatitudeDeg: number | undefined,
): LatitudeEvaluationContext {
  const tick = resolveLatitudeTick(maxLatitudeDeg);
  if (tick.capacityRows === null || !Number.isFinite(minY) || !Number.isFinite(maxY)) {
    return {
      tick,
      active: false,
      minY: 0,
      maxY: 0,
      spanY: 0,
      safeMinY: Number.NEGATIVE_INFINITY,
      safeMaxY: Number.POSITIVE_INFINITY,
      isOverflow: false,
      rangeMinScaleX: 1,
      isOutOfBoundsY: () => false,
      scaleXAtY: () => 1,
    };
  }

  const spanY = Math.max(0, maxY - minY);
  const midY = (minY + maxY) * 0.5;
  const cap = tick.capacityRows;
  const safeMinY = midY - cap * 0.5;
  const safeMaxY = midY + cap * 0.5;
  const isOverflow = spanY > cap + BOUNDS_EPS;
  const rangeMinScaleX = tick.minScaleX;
  const eqMaxRow = tick.isEquatorial ? Math.round(tick.maxLatitudeDeg / DEGREES_PER_ROW) : 80;
  const eqCap = eqMaxRow * 2;
  const targetBandIdx = tick.bandIndex;

  const isOutOfBoundsY = (y: number): boolean =>
    isOverflow && (y < safeMinY - BOUNDS_EPS || y > safeMaxY + BOUNDS_EPS);

  const scaleXAtY = (y: number): number => {
    if (isOutOfBoundsY(y)) {
      return rangeMinScaleX;
    }

    // 1. Equatorial band contribution (connected N/S hemisphere)
    let eqRow: number;
    if (spanY <= eqCap + BOUNDS_EPS) {
      const rowN = eqMaxRow - (maxY - y);
      const rowS = -eqMaxRow + (y - minY);
      eqRow = Math.min(eqMaxRow, Math.max(Math.abs(rowN), Math.abs(rowS)));
    } else {
      eqRow = Math.min(eqMaxRow, Math.abs(y - midY));
    }
    let minScale = Math.min(1, scaleXAtRow(eqRow, 1000));

    // 2. Non-equatorial bands 1..targetBandIdx
    for (let b = 1; b <= targetBandIdx; b += 1) {
      const band = LATITUDE_BANDS[b]!;
      let row: number;
      if (spanY <= band.capacityRows + BOUNDS_EPS) {
        const rowA = band.lastRow - (maxY - y);
        const rowB = band.lastRow - (y - minY);
        row = Math.max(rowA, rowB);
      } else {
        // Blueprint overflows this band; map the centered safe slice [safeMinY, safeMaxY] to band edges
        const rowA = band.lastRow - (safeMaxY - y);
        const rowB = band.lastRow - (y - safeMinY);
        row = Math.max(rowA, rowB);
      }
      const clampedRow = Math.max(band.firstRow, Math.min(band.lastRow, row));
      const bandScale = scaleXAtRow(clampedRow, band.longitudeGrids);
      if (bandScale < minScale) {
        minScale = bandScale;
      }
    }

    return Math.min(1, Math.max(rangeMinScaleX, minScale));
  };

  return {
    tick,
    active: true,
    minY,
    maxY,
    spanY,
    safeMinY,
    safeMaxY,
    isOverflow,
    rangeMinScaleX,
    isOutOfBoundsY,
    scaleXAtY,
  };
}
