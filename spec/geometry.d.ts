/**
 * 3D coordinate or vector in factory units.
 *
 * Horizontal coordinates (`x`, `y`) are expressed in planet grid cells aligned to `float32`,
 * and vertical elevation (`z`) is expressed in height layers aligned to `float32`.
 */
export interface Vector3 {
  /** Horizontal X coordinate in grid cells (`float32`). */
  readonly x: number;
  /** Horizontal Y coordinate in grid cells (`float32`). */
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
