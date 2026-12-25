/**
 * 3D coordinate or vector in unified planetary factory grid units.
 *
 * Horizontal coordinates are aligned to `float32` on the native DSP planet sphere (`R = 200.2 m`,
 * `0.36°/grid`): `x` is east-west equatorial angle grids (periodic modulo `1000`), `y` is
 * north-south absolute latitude rows (`[-245, +245]`, `0` at equator), and `z` is vertical
 * elevation in height layers (`4/3 m` per layer).
 */
export interface Vector3 {
  /** East-West equatorial angle coordinate in grid units (`float32`, periodic mod `1000`). */
  readonly x: number;
  /** North-South absolute latitude row coordinate (`float32`, buildable range `[-245, +245]`). */
  readonly y: number;
  /** Vertical elevation in height layers (`float32`). */
  readonly z: number;
}

/**
 * Unit quaternion representing 3D orientation in factory coordinates (`float32`).
 */
export interface Quaternion {
  /** X vector component (`float32`). */
  readonly x: number;
  /** Y vector component (`float32`). */
  readonly y: number;
  /** Z vector component (`float32`). */
  readonly z: number;
  /** W scalar component (`float32`). */
  readonly w: number;
}

/** 3D position and orientation in factory coordinates (`float32`). */
export interface Pose {
  /** Position in factory grid coordinates. */
  readonly position: Vector3;
  /** Orientation quaternion in factory coordinates. */
  readonly rotation: Quaternion;
}

/** 3D cubic Bezier curve segment in factory coordinates (`float32`). */
export interface CubicBezier3 {
  /** Start anchor point. */
  readonly p0: Vector3;
  /** First control point. */
  readonly p1: Vector3;
  /** Second control point. */
  readonly p2: Vector3;
  /** End anchor point. */
  readonly p3: Vector3;
}

/** Horizontal circular sector in factory grid coordinates. */
export interface CircularSector {
  /** Sector center (apex) in factory grid coordinates. */
  readonly center: Vector3;
  /** Central facing direction yaw in degrees (clockwise from `+Y`, matching {@link UprightBuilding.yaw}). */
  readonly yaw: number;
  /** Sector radius in equatorial grid cells (`metres / GRID_METRES`). */
  readonly radius: number;
  /** Half opening angle in degrees (total opening angle is `2 * halfAngle`). */
  readonly halfAngle: number;
}

/** Horizontal oriented rectangle (2D OBB) in factory grid coordinates. */
export interface OrientedRect {
  /** Rectangle center in factory grid coordinates. */
  readonly center: Vector3;
  /** Primary axis orientation yaw in degrees (clockwise from `+Y`, matching {@link UprightBuilding.yaw}). */
  readonly yaw: number;
  /** Half length along the primary axis in equatorial grid cells (`metres / GRID_METRES`). */
  readonly halfLength: number;
  /** Half width perpendicular to the primary axis in equatorial grid cells (`metres / GRID_METRES`). */
  readonly halfWidth: number;
}
