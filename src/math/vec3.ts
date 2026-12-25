/**
 * `float32`-aligned 3D geometry, coordinate-frame conversions, and quaternion math matching
 * Unity / Dyson Sphere Program numerical semantics.
 *
 * Coordinate systems:
 * - Factory grid frame (`Vector3`): `(x = east grids, y = north grids, z = height layers)`,
 *   with clockwise yaw in degrees from `+Y` (north).
 * - Prefab / Unity metre frame (`toMetres` / `toGrid`): Y-up `(x = east metres, y = height
 *   metres, z = north metres)`, scaled by `GRID_METRES` and `LAYER_METRES`.
 * - Spherical planet world frame (`toWorld`): Maps equatorial `(x, y)` grid coordinates onto
 *   a sphere of radius `SURFACE_RADIUS + z * LAYER_METRES` using `GRID_ANGLE = 2*pi / 1000`.
 * - `exchangeRotation` converts unit quaternions between Unity Y-up/Z-forward and local
 *   factory `(east, north, up)` frames (`(-x, -z, -y, w)`).
 * - All arithmetic rounds intermediates with `Math.fround` so geometric tolerances, belt
 *   centerlines, and blueprint round-trips match DSP's native single-precision math.
 */
import { GRID_METRES, LAYER_METRES, SURFACE_RADIUS } from "../catalog.js";
import { FactoryError, FactoryErrorCode } from "../engine/error.js";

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

/** Horizontal circular sector in factory grid coordinates. */
export interface CircularSector {
  /** Sector center (apex) in factory grid coordinates. */
  readonly center: Vector3;
  /** Central facing direction yaw in degrees (clockwise from `+Y`). */
  readonly yaw: number;
  /** Sector radius in horizontal grid cells. */
  readonly radius: number;
  /** Half opening angle in degrees (total opening angle is `2 * halfAngle`). */
  readonly halfAngle: number;
}

/** Horizontal oriented rectangle (2D OBB) in factory grid coordinates. */
export interface OrientedRect {
  /** Rectangle center in factory grid coordinates. */
  readonly center: Vector3;
  /** Primary axis orientation yaw in degrees (clockwise from `+Y`). */
  readonly yaw: number;
  /** Half length along the primary axis in horizontal grid cells. */
  readonly halfLength: number;
  /** Half width perpendicular to the primary axis in horizontal grid cells. */
  readonly halfWidth: number;
}

export { GRID_METRES, LAYER_METRES, SURFACE_RADIUS };

/** Equatorial angular width of a single planet grid cell in radians (`float32`). */
export const GRID_ANGLE: number = Math.fround((Math.PI * 2) / 1000);

const RADIANS_PER_DEGREE_F32 = Math.fround(Math.PI / 180);
const DEGREES_PER_RADIAN_F32 = Math.fround(180 / Math.PI);
// Used where DSP converts degrees to radians in double precision before rounding the result to float32.
const RADIANS_PER_DEGREE_F64 = Math.PI / 180;

/** Creates a `float32`-aligned {@link Vector3}. */
export function vec3(x: number, y: number, z: number): Vector3 {
  return {
    x: Math.fround(x),
    y: Math.fround(y),
    z: Math.fround(z),
  };
}

/** Creates a `float32`-aligned {@link Quaternion}. */
export function quat(x: number, y: number, z: number, w: number): Quaternion {
  return {
    x: Math.fround(x),
    y: Math.fround(y),
    z: Math.fround(z),
    w: Math.fround(w),
  };
}

/** Validates that `value` is a finite number representable in `float32`, returning the rounded angle. */
export function validateFiniteAngle(value: number, name = "angle"): number {
  if (typeof value !== "number") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, `${name} must be a finite number.`);
  }
  const rounded = Math.fround(value);
  if (!Number.isFinite(rounded)) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, `${name} must be finite in float32.`);
  }
  return rounded;
}

/** Validates that `value` is a finite `float32`-representable position vector whose metre conversion is also finite. */
export function validateFiniteVec3(value: Vector3, name = "position"): Vector3 {
  if (value === null || typeof value !== "object") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, `${name} must be a Vector3 object.`);
  }
  const { x, y, z } = value;
  if (typeof x !== "number" || typeof y !== "number" || typeof z !== "number") {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `${name} coordinates must be numbers.`,
    );
  }
  const fx = Math.fround(x);
  const fy = Math.fround(y);
  const fz = Math.fround(z);
  if (!Number.isFinite(fx) || !Number.isFinite(fy) || !Number.isFinite(fz)) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `${name} coordinates must be finite in float32.`,
    );
  }
  const mx = Math.fround(fx * GRID_METRES);
  const my = Math.fround(fz * LAYER_METRES);
  const mz = Math.fround(fy * GRID_METRES);
  if (!Number.isFinite(mx) || !Number.isFinite(my) || !Number.isFinite(mz)) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `${name} exceeds finite metre bounds in float32.`,
    );
  }
  return { x: fx, y: fy, z: fz };
}

/** Validates a quaternion for finiteness and non-zero norm, normalizing if needed. */
export function validateQuat(value: Quaternion, name = "rotation"): Quaternion {
  if (value === null || typeof value !== "object") {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `${name} must be a Quaternion object.`,
    );
  }
  const { x, y, z, w } = value;
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    typeof z !== "number" ||
    typeof w !== "number"
  ) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `${name} components must be numbers.`,
    );
  }
  const fx = Math.fround(x);
  const fy = Math.fround(y);
  const fz = Math.fround(z);
  const fw = Math.fround(w);
  const lenSq = Math.fround(
    Math.fround(fx * fx) + Math.fround(fy * fy) + Math.fround(fz * fz) + Math.fround(fw * fw),
  );
  if (
    !Number.isFinite(fx) ||
    !Number.isFinite(fy) ||
    !Number.isFinite(fz) ||
    !Number.isFinite(fw) ||
    !Number.isFinite(lenSq) ||
    lenSq <= 1e-12
  ) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `${name} must be finite with non-zero magnitude.`,
    );
  }
  if (Math.abs(lenSq - 1) <= 1e-6) {
    return { x: fx, y: fy, z: fz, w: fw };
  }
  // Re-normalize only when drift exceeds `1e-6` so already-unit quaternions stay bit-exact.
  const invLen = Math.fround(1 / Math.fround(Math.sqrt(lenSq)));
  return {
    x: Math.fround(fx * invLen),
    y: Math.fround(fy * invLen),
    z: Math.fround(fz * invLen),
    w: Math.fround(fw * invLen),
  };
}

/** Validates a {@link Pose} (position and orientation quaternion). */
export function validatePose(pose: Pose, name = "pose"): Pose {
  if (pose === null || typeof pose !== "object") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, `${name} must be a Pose object.`);
  }
  return {
    position: validateFiniteVec3(pose.position, `${name}.position`),
    rotation: validateQuat(pose.rotation, `${name}.rotation`),
  };
}

/** Converts factory grid coordinates `(east, north, layer)` into Y-up prefab metre coordinates. */
export function toMetres(position: Vector3): Vector3 {
  return {
    x: Math.fround(Math.fround(position.x) * GRID_METRES),
    y: Math.fround(Math.fround(position.z) * LAYER_METRES),
    z: Math.fround(Math.fround(position.y) * GRID_METRES),
  };
}

/** Converts Y-up prefab metre coordinates into factory grid coordinates `(east, north, layer)`. */
export function toGrid(metres: Vector3): Vector3 {
  return {
    x: Math.fround(Math.fround(metres.x) / GRID_METRES),
    y: Math.fround(Math.fround(metres.z) / GRID_METRES),
    z: Math.fround(Math.fround(metres.y) / LAYER_METRES),
  };
}

/** Maps local equatorial grid coordinates onto 3D spherical planet surface metres (DSP longitude `0` faces `-Z`). */
export function toWorld(local: Vector3): Vector3 {
  const latitude = Math.fround(Math.fround(local.y) * GRID_ANGLE);
  const longitude = Math.fround(Math.fround(local.x) * GRID_ANGLE);
  const cosine = Math.fround(Math.cos(latitude));
  const radius = Math.fround(SURFACE_RADIUS + Math.fround(Math.fround(local.z) * LAYER_METRES));
  return {
    x: Math.fround(Math.fround(cosine * Math.fround(Math.sin(longitude))) * radius),
    y: Math.fround(Math.fround(Math.sin(latitude)) * radius),
    z: Math.fround(Math.fround(-cosine * Math.fround(Math.cos(longitude))) * radius),
  };
}

/**
 * Computes the squared 3D spherical world distance between `(ax, ay, az)` and `(bx, by, bz)` in
 * `float32` without allocating intermediate `Vector3` objects. Bit-identical to
 * `vec3DistanceSq(toWorld({ x: ax, y: ay, z: az }), toWorld({ x: bx, y: by, z: bz }))`.
 */
export function toWorldDistanceSq(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
): number {
  const latA = Math.fround(Math.fround(ay) * GRID_ANGLE);
  const lonA = Math.fround(Math.fround(ax) * GRID_ANGLE);
  const cosA = Math.fround(Math.cos(latA));
  const radA = Math.fround(SURFACE_RADIUS + Math.fround(Math.fround(az) * LAYER_METRES));
  const wax = Math.fround(Math.fround(cosA * Math.fround(Math.sin(lonA))) * radA);
  const way = Math.fround(Math.fround(Math.sin(latA)) * radA);
  const waz = Math.fround(Math.fround(-cosA * Math.fround(Math.cos(lonA))) * radA);

  const latB = Math.fround(Math.fround(by) * GRID_ANGLE);
  const lonB = Math.fround(Math.fround(bx) * GRID_ANGLE);
  const cosB = Math.fround(Math.cos(latB));
  const radB = Math.fround(SURFACE_RADIUS + Math.fround(Math.fround(bz) * LAYER_METRES));
  const wbx = Math.fround(Math.fround(cosB * Math.fround(Math.sin(lonB))) * radB);
  const wby = Math.fround(Math.fround(Math.sin(latB)) * radB);
  const wbz = Math.fround(Math.fround(-cosB * Math.fround(Math.cos(lonB))) * radB);

  const dx = Math.fround(wax - wbx);
  const dy = Math.fround(way - wby);
  const dz = Math.fround(waz - wbz);
  return Math.fround(
    Math.fround(Math.fround(dx * dx) + Math.fround(dy * dy)) + Math.fround(dz * dz),
  );
}

/** Creates a Unity Y-up axis yaw quaternion from `degrees`. */
export function yawQuaternion(degrees: number): Quaternion {
  const radians = Math.fround(Math.fround(Math.fround(degrees) % 360) * RADIANS_PER_DEGREE_F32);
  const half = Math.fround(radians * 0.5);
  return {
    x: 0,
    y: Math.fround(Math.sin(half)),
    z: 0,
    w: Math.fround(Math.cos(half)),
  };
}

/** Creates a normalized axis-angle quaternion around unit axis `(ax, ay, az)` in `float32`. */
export function quatFromAxisAngle(ax: number, ay: number, az: number, radians: number): Quaternion {
  const half = Math.fround(Math.fround(radians) * 0.5);
  const s = Math.fround(Math.sin(half));
  return {
    x: Math.fround(Math.fround(ax) * s),
    y: Math.fround(Math.fround(ay) * s),
    z: Math.fround(Math.fround(az) * s),
    w: Math.fround(Math.cos(half)),
  };
}

/** Exchanges Unity Y-up / Z-forward axes with local factory `(east, north, up)` coordinates. */
export function exchangeRotation(rotation: Quaternion): Quaternion {
  return {
    x: Math.fround(-rotation.x),
    y: Math.fround(-rotation.z),
    z: Math.fround(-rotation.y),
    w: Math.fround(rotation.w),
  };
}

/** Transforms a 3D vector by unit quaternion `q` using `float32` arithmetic. */
export function transformVec3ByQuat(v: Vector3, q: Quaternion): Vector3 {
  const x2 = Math.fround(q.x + q.x);
  const y2 = Math.fround(q.y + q.y);
  const z2 = Math.fround(q.z + q.z);
  const wx2 = Math.fround(q.w * x2);
  const wy2 = Math.fround(q.w * y2);
  const wz2 = Math.fround(q.w * z2);
  const xx2 = Math.fround(q.x * x2);
  const xy2 = Math.fround(q.x * y2);
  const xz2 = Math.fround(q.x * z2);
  const yy2 = Math.fround(q.y * y2);
  const yz2 = Math.fround(q.y * z2);
  const zz2 = Math.fround(q.z * z2);

  return {
    x: Math.fround(
      Math.fround(v.x * Math.fround(1 - yy2 - zz2)) +
        Math.fround(v.y * Math.fround(xy2 - wz2)) +
        Math.fround(v.z * Math.fround(xz2 + wy2)),
    ),
    y: Math.fround(
      Math.fround(v.x * Math.fround(xy2 + wz2)) +
        Math.fround(v.y * Math.fround(1 - xx2 - zz2)) +
        Math.fround(v.z * Math.fround(yz2 - wx2)),
    ),
    z: Math.fround(
      Math.fround(v.x * Math.fround(xz2 - wy2)) +
        Math.fround(v.y * Math.fround(yz2 + wx2)) +
        Math.fround(v.z * Math.fround(1 - xx2 - yy2)),
    ),
  };
}

/** Multiplies two quaternions (`a * b`) in `float32`. */
export function quatMultiply(a: Quaternion, b: Quaternion): Quaternion {
  return {
    x: Math.fround(
      Math.fround(a.w * b.x) +
        Math.fround(a.x * b.w) +
        Math.fround(a.y * b.z) -
        Math.fround(a.z * b.y),
    ),
    y: Math.fround(
      Math.fround(a.w * b.y) -
        Math.fround(a.x * b.z) +
        Math.fround(a.y * b.w) +
        Math.fround(a.z * b.x),
    ),
    z: Math.fround(
      Math.fround(a.w * b.z) +
        Math.fround(a.x * b.y) -
        Math.fround(a.y * b.x) +
        Math.fround(a.z * b.w),
    ),
    w: Math.fround(
      Math.fround(a.w * b.w) -
        Math.fround(a.x * b.x) -
        Math.fround(a.y * b.y) -
        Math.fround(a.z * b.z),
    ),
  };
}

/** Normalizes a non-zero quaternion to unit length in `float32`. */
export function quatNormalize(q: Quaternion): Quaternion {
  const lenSq = Math.fround(
    Math.fround(q.x * q.x) +
      Math.fround(q.y * q.y) +
      Math.fround(q.z * q.z) +
      Math.fround(q.w * q.w),
  );
  if (!Number.isFinite(lenSq) || lenSq <= 0) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Cannot normalize a zero-length or non-finite quaternion.",
    );
  }
  const invLen = Math.fround(1 / Math.fround(Math.sqrt(lenSq)));
  return {
    x: Math.fround(q.x * invLen),
    y: Math.fround(q.y * invLen),
    z: Math.fround(q.z * invLen),
    w: Math.fround(q.w * invLen),
  };
}

/** Converts Unity-convention Euler angles `(yaw, pitch, tilt)` in degrees to local factory quaternion. */
export function eulerYawPitchTiltToQuat(yaw: number, pitch: number, tilt: number): Quaternion {
  const fyaw = validateFiniteAngle(yaw, "yaw");
  const fpitch = validateFiniteAngle(pitch, "pitch");
  const ftilt = validateFiniteAngle(tilt, "tilt");

  const halfRoll = Math.fround(ftilt * RADIANS_PER_DEGREE_F64) * 0.5;
  const halfPitch = Math.fround(fpitch * RADIANS_PER_DEGREE_F64) * 0.5;
  const halfYaw = Math.fround(fyaw * RADIANS_PER_DEGREE_F64) * 0.5;

  const sr = Math.fround(Math.sin(halfRoll));
  const cr = Math.fround(Math.cos(halfRoll));
  const sp = Math.fround(Math.sin(halfPitch));
  const cp = Math.fround(Math.cos(halfPitch));
  const sy = Math.fround(Math.sin(halfYaw));
  const cy = Math.fround(Math.cos(halfYaw));

  const unityQuat: Quaternion = {
    x: Math.fround(Math.fround(cy * sp) * cr + Math.fround(sy * cp) * sr),
    y: Math.fround(Math.fround(sy * cp) * cr - Math.fround(cy * sp) * sr),
    z: Math.fround(Math.fround(cy * cp) * sr - Math.fround(sy * sp) * cr),
    w: Math.fround(Math.fround(cy * cp) * cr + Math.fround(sy * sp) * sr),
  };
  return exchangeRotation(unityQuat);
}

/** Converts a local factory quaternion to Unity-convention Euler angles `(yaw, pitch, tilt)` in degrees. */
export function quatToEulerYawPitchTilt(local: Quaternion): {
  readonly yaw: number;
  readonly pitch: number;
  readonly tilt: number;
} {
  const normalized = validateQuat(local, "rotation");
  const rotation = exchangeRotation(normalized);
  const forward = transformVec3ByQuat({ x: 0, y: 0, z: 1 }, rotation);
  const right = transformVec3ByQuat({ x: 1, y: 0, z: 0 }, rotation);
  const up = transformVec3ByQuat({ x: 0, y: 1, z: 0 }, rotation);

  const horizontal = Math.sqrt(forward.x * forward.x + forward.z * forward.z);
  const pitchRad = Math.atan2(-forward.y, horizontal);
  // Degenerate near-vertical pitch falls back to `right` vector to recover yaw around the gimbal pole.
  const yawRad =
    horizontal > 1e-6 ? Math.atan2(forward.x, forward.z) : Math.atan2(-right.z, right.x);
  const tiltRad = horizontal > 1e-6 ? Math.atan2(right.y, up.y) : 0;

  return {
    yaw: Math.fround(yawRad / RADIANS_PER_DEGREE_F64),
    pitch: Math.fround(pitchRad / RADIANS_PER_DEGREE_F64),
    tilt: Math.fround(tiltRad / RADIANS_PER_DEGREE_F64),
  };
}

/** Vector addition in `float32`. */
export function vec3Add(a: Vector3, b: Vector3): Vector3 {
  return {
    x: Math.fround(a.x + b.x),
    y: Math.fround(a.y + b.y),
    z: Math.fround(a.z + b.z),
  };
}

/** Vector subtraction (`a - b`) in `float32`. */
export function vec3Sub(a: Vector3, b: Vector3): Vector3 {
  return {
    x: Math.fround(a.x - b.x),
    y: Math.fround(a.y - b.y),
    z: Math.fround(a.z - b.z),
  };
}

/** Vector scalar multiplication in `float32`. */
export function vec3Scale(v: Vector3, s: number): Vector3 {
  const fs = Math.fround(s);
  return {
    x: Math.fround(v.x * fs),
    y: Math.fround(v.y * fs),
    z: Math.fround(v.z * fs),
  };
}

/** Dot product in `float32`. */
export function vec3Dot(a: Vector3, b: Vector3): number {
  return Math.fround(
    Math.fround(Math.fround(a.x * b.x) + Math.fround(a.y * b.y)) + Math.fround(a.z * b.z),
  );
}

/** Cross product (`a x b`) in `float32`. */
export function vec3Cross(a: Vector3, b: Vector3): Vector3 {
  return {
    x: Math.fround(Math.fround(a.y * b.z) - Math.fround(a.z * b.y)),
    y: Math.fround(Math.fround(a.z * b.x) - Math.fround(a.x * b.z)),
    z: Math.fround(Math.fround(a.x * b.y) - Math.fround(a.y * b.x)),
  };
}

/** Squared Euclidean length in `float32`. */
export function vec3LengthSq(v: Vector3): number {
  return vec3Dot(v, v);
}

/** Euclidean length in `float32`. */
export function vec3Length(v: Vector3): number {
  return Math.fround(Math.sqrt(vec3LengthSq(v)));
}

/** Squared Euclidean distance between `a` and `b` in `float32`. */
export function vec3DistanceSq(a: Vector3, b: Vector3): number {
  return vec3LengthSq(vec3Sub(a, b));
}

/** Normalizes `v` in `float32`, returning the zero vector if magnitude is `<= 1e-5`. */
export function vec3Normalize(v: Vector3): Vector3 {
  const mag = vec3Length(v);
  // Match Unity Vector3.Normalize: non-positive and NaN magnitudes collapse to zero.
  if (!(mag > 1e-5)) {
    return { x: 0, y: 0, z: 0 };
  }
  return {
    x: Math.fround(v.x / mag),
    y: Math.fround(v.y / mag),
    z: Math.fround(v.z / mag),
  };
}

export { DEGREES_PER_RADIAN_F32 };
