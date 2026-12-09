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

/** Axis-aligned 3D bounding box in factory coordinates (`float32`). */
export interface Box3 {
  /** Minimum coordinate corner along each axis. */
  readonly min: Vector3;
  /** Maximum coordinate corner along each axis. */
  readonly max: Vector3;
}

/** 3D cubic Bezier curve segment in factory coordinates (`float32`). */
export interface CubicBezier3 {
  /** Curve start point. */
  readonly start: Vector3;
  /** First cubic Bezier control point. */
  readonly startControl: Vector3;
  /** Second cubic Bezier control point. */
  readonly endControl: Vector3;
  /** Curve end point. */
  readonly end: Vector3;
}
