/**
 * Narrow-phase collision primitives and geometric alignment checks matching Unity PhysX and
 * DSP's `BuildTool_BlueprintPaste` placement rules.
 *
 * Key geometric fidelity details:
 * - Closed-set SAT & Sphere-vs-OBB (`obbIntersectsObb`, `sphereIntersectsObb`): Uses strict
 *   `|t| > ra + rb` separation (touching faces/edges count as overlapping, matching PhysX
 *   `OverlapBox` / `OverlapSphere`), with optional `deltaCx` / `deltaSx` world-X center offsets
 *   (default `0`) to translate `b` or the sphere relative to `a` without rebuilding cached OBBs.
 * - Dynamic sorter OBBs (`buildBuildingObbs`): Stretches each sorter's collider along its
 *   endpoint span (`span * 0.5 - 0.5`), extends each non-slot end by `0.35 m`, and orients
 *   the frame with a Unity-compatible `LookRotation(forward, avgUp)` preserving roll.
 * - Port approach corridors (`ownsBeltPortApproachPose`, `matchBeltToFacilityPort`): Distinguishes
 *   legitimate belt-port entry/exit and exterior 90-degree elbows (`along > 0.44 m`) from
 *   illegal side penetrations (`PORT_CONFLICT`) or double occupancy (`PORT_OCCUPIED`).
 * - Sorter geometry constraints (`checkSorterGeometry`): Enforces DSP's four endpoint-pair
 *   regimes (belt-belt, belt-slot, free-end, slot-slot) for minimum/maximum physical distance,
 *   grid span, vertical level delta, and endpoint skew.
 */
import {
  BUILDING_SPECS,
  type BuildingItemId,
  type ColliderSpec,
  SPLITTER_MODEL_PORTS,
  type SplitterModelIndex,
} from "../catalog.js";
import { DiagnosticCode } from "../contracts.js";
import type { FactoryStore } from "../engine/factory-store.js";
import { KIND_CODE } from "../engine/factory-store.js";
import {
  calcSegmentsAcross,
  computeSphericalSlotGrid,
  computeSphericalSlotWorld,
  isPoleY,
  localDirectionToWorld,
  localOffsetToWorld,
  sphericalLocalQuatToWorld,
} from "../math/planet.js";
import {
  GRID_ANGLE,
  LAYER_METRES,
  type Quaternion,
  quatMultiply,
  quatNormalize,
  SURFACE_RADIUS,
  toWorld,
  transformVec3ByQuat,
  type Vector3,
  vec3DistanceSq,
  vec3Length,
  vec3LengthSq,
  vec3Normalize,
  vec3Sub,
} from "../math/vec3.js";

// Non-reentrant scratch buffer shared across synchronous narrow-phase calls.
const POSE_SCRATCH = new Float64Array(7);
const DEG_TO_RAD_F32 = Math.fround(Math.PI / 180);

/**
 * Zero-allocation scalar spherical pose solver writing `[wx, wy, wz, qx, qy, qz, qw]` into `out`.
 * Kept in exact float32 parity with `toWorld(pos)` and `sphericalBuildingQuat(pos, yawDeg)` in `math/planet.ts`.
 */
function fillSphericalPose(
  posX: number,
  posY: number,
  posZ: number,
  yawDeg: number,
  out: Float64Array,
): void {
  const lat = Math.fround(Math.fround(posY) * GRID_ANGLE);
  const lon = Math.fround(Math.fround(posX) * GRID_ANGLE);
  const cosLat = Math.fround(Math.cos(lat));
  const sinLat = Math.fround(Math.sin(lat));
  const sinLon = Math.fround(Math.sin(lon));
  const cosLon = Math.fround(Math.cos(lon));
  const radius = Math.fround(SURFACE_RADIUS + Math.fround(Math.fround(posZ) * LAYER_METRES));

  const wx = Math.fround(Math.fround(cosLat * sinLon) * radius);
  const wy = Math.fround(sinLat * radius);
  const wz = Math.fround(Math.fround(-cosLat * cosLon) * radius);
  out[0] = wx;
  out[1] = wy;
  out[2] = wz;

  const upLen = Math.hypot(wx, wy, wz);
  const ux = upLen > 0 ? wx / upLen : 0;
  const uy = upLen > 0 ? wy / upLen : 1;
  const uz = upLen > 0 ? wz / upLen : 0;

  let ex = -uz;
  let ez = ux;
  const eLenSq = ex * ex + ez * ez;
  if (!isPoleY(posY) && eLenSq > 1e-10) {
    const invE = 1 / Math.sqrt(eLenSq);
    ex *= invE;
    ez *= invE;
  } else {
    ex = 1;
    ez = 0;
  }
  const ey = 0;
  // north = east x up
  const nx = ey * uz - ez * uy;
  const ny = ez * ux - ex * uz;
  const nz = ex * uy - ey * ux;

  // Rotation matrix [east | up | north] -> base quaternion (matches rotationMatrixToQuat)
  const trace = ex + uy + nz;
  let bqx: number;
  let bqy: number;
  let bqz: number;
  let bqw: number;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    bqw = 0.25 * s;
    bqx = (uz - ny) / s;
    bqy = (nx - ez) / s;
    bqz = (ey - ux) / s;
  } else if (ex > uy && ex > nz) {
    const s = Math.sqrt(1 + ex - uy - nz) * 2;
    bqw = (uz - ny) / s;
    bqx = 0.25 * s;
    bqy = (ux + ey) / s;
    bqz = (nx + ez) / s;
  } else if (uy > nz) {
    const s = Math.sqrt(1 + uy - ex - nz) * 2;
    bqw = (nx - ez) / s;
    bqx = (ux + ey) / s;
    bqy = 0.25 * s;
    bqz = (ny + uz) / s;
  } else {
    const s = Math.sqrt(1 + nz - ex - uy) * 2;
    bqw = (ey - ux) / s;
    bqx = (nx + ez) / s;
    bqy = (ny + uz) / s;
    bqz = 0.25 * s;
  }
  const bLen = Math.hypot(bqx, bqy, bqz, bqw);
  if (bLen > 0) {
    const invB = 1 / bLen;
    bqx *= invB;
    bqy *= invB;
    bqz *= invB;
    bqw *= invB;
  }

  // Multiply by yawQuaternion(yawDeg) = (0, sin(half), 0, cos(half))
  const yawRad = Math.fround(Math.fround(Math.fround(yawDeg) % 360) * DEG_TO_RAD_F32);
  const half = Math.fround(yawRad * 0.5);
  const sy = Math.fround(Math.sin(half));
  const cy = Math.fround(Math.cos(half));
  out[3] = bqx * cy - bqz * sy;
  out[4] = bqw * sy + bqy * cy;
  out[5] = bqz * cy + bqx * sy;
  out[6] = bqw * cy - bqy * sy;
}

/** World-metre Oriented Bounding Box (`float32` / Unity Y-up frame). */
export interface ObbBox {
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly ex: number;
  readonly ey: number;
  readonly ez: number;
  readonly qx: number;
  readonly qy: number;
  readonly qz: number;
  readonly qw: number;
  readonly a00?: number;
  readonly a01?: number;
  readonly a02?: number;
  readonly a10?: number;
  readonly a11?: number;
  readonly a12?: number;
  readonly a20?: number;
  readonly a21?: number;
  readonly a22?: number;
  readonly minX?: number;
  readonly minY?: number;
  readonly minZ?: number;
  readonly maxX?: number;
  readonly maxY?: number;
  readonly maxZ?: number;
}

/** Mutable world-metre Axis-Aligned Bounding Box for zero-allocation broad-phase scratch reuse. */
export interface MutableAabb3 {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

function createObbBox(
  cx: number,
  cy: number,
  cz: number,
  ex: number,
  ey: number,
  ez: number,
  qx: number,
  qy: number,
  qz: number,
  qw: number,
): ObbBox {
  const x2 = qx + qx;
  const y2 = qy + qy;
  const z2 = qz + qz;
  const wx = qw * x2;
  const wy = qw * y2;
  const wz = qw * z2;
  const xx = qx * x2;
  const xy = qx * y2;
  const xz = qx * z2;
  const yy = qy * y2;
  const yz = qy * z2;
  const zz = qz * z2;

  const a00 = 1 - yy - zz;
  const a01 = xy + wz;
  const a02 = xz - wy;
  const a10 = xy - wz;
  const a11 = 1 - xx - zz;
  const a12 = yz + wx;
  const a20 = xz + wy;
  const a21 = yz - wx;
  const a22 = 1 - xx - yy;

  const rx = Math.abs(a00) * ex + Math.abs(a10) * ey + Math.abs(a20) * ez;
  const ry = Math.abs(a01) * ex + Math.abs(a11) * ey + Math.abs(a21) * ez;
  const rz = Math.abs(a02) * ex + Math.abs(a12) * ey + Math.abs(a22) * ez;

  return {
    cx,
    cy,
    cz,
    ex,
    ey,
    ez,
    qx,
    qy,
    qz,
    qw,
    a00,
    a01,
    a02,
    a10,
    a11,
    a12,
    a20,
    a21,
    a22,
    minX: cx - rx,
    minY: cy - ry,
    minZ: cz - rz,
    maxX: cx + rx,
    maxY: cy + ry,
    maxZ: cz + rz,
  };
}

/** Fills `out` with the union world-metre AABB of `obbs` without allocating. */
export function fillObbsAabb(obbs: readonly ObbBox[], out: MutableAabb3): void {
  const first = obbs[0]!;
  if (first.minX !== undefined) {
    out.minX = first.minX;
    out.minY = first.minY!;
    out.minZ = first.minZ!;
    out.maxX = first.maxX!;
    out.maxY = first.maxY!;
    out.maxZ = first.maxZ!;
  } else {
    const a = obbToAabb(first);
    out.minX = a.minX;
    out.minY = a.minY;
    out.minZ = a.minZ;
    out.maxX = a.maxX;
    out.maxY = a.maxY;
    out.maxZ = a.maxZ;
  }
  for (let i = 1; i < obbs.length; i += 1) {
    const obb = obbs[i]!;
    if (obb.minX !== undefined) {
      if (obb.minX < out.minX) out.minX = obb.minX;
      if (obb.minY! < out.minY) out.minY = obb.minY!;
      if (obb.minZ! < out.minZ) out.minZ = obb.minZ!;
      if (obb.maxX! > out.maxX) out.maxX = obb.maxX!;
      if (obb.maxY! > out.maxY) out.maxY = obb.maxY!;
      if (obb.maxZ! > out.maxZ) out.maxZ = obb.maxZ!;
    } else {
      const a = obbToAabb(obb);
      if (a.minX < out.minX) out.minX = a.minX;
      if (a.minY < out.minY) out.minY = a.minY;
      if (a.minZ < out.minZ) out.minZ = a.minZ;
      if (a.maxX > out.maxX) out.maxX = a.maxX;
      if (a.maxY > out.maxY) out.maxY = a.maxY;
      if (a.maxZ > out.maxZ) out.maxZ = a.maxZ;
    }
  }
}

/** World-metre Axis-Aligned Bounding Box. */
export interface Aabb3 {
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
}

export const BELT_COLLIDER_RADIUS = 0.23;
export const BELT_COLLIDER_OFFSET_Y = 0.2;
const SAT_EPS = 1e-6;
const PORT_APPROACH_MIN_FORWARD = Math.fround(0.64278761); // cos(50 deg)
const PORT_APPROACH_MAX_ALONG_M = 1.26;
const PORT_APPROACH_MIN_ALONG_M = -0.02;

function getBuildCollidersForSlot(
  itemId: number,
  kindCode: number,
  variant: number,
): readonly ColliderSpec[] {
  if (kindCode === KIND_CODE.Splitter) {
    const modelIndex: SplitterModelIndex = variant === 1 ? 39 : variant === 2 ? 40 : 38;
    return SPLITTER_MODEL_PORTS[modelIndex].buildColliders;
  }
  return BUILDING_SPECS[itemId as BuildingItemId].buildColliders;
}

const IDENTITY_QUAT: Quaternion = { x: 0, y: 0, z: 0, w: 1 };

/**
 * Unity-compatible `Quaternion.LookRotation(forward, up)` in Y-up prefab metre coordinates.
 * Guarantees `+Y` remains upright (even for southward `(0, 0, -1)` sorters) and preserves sorter roll.
 */
function quatLookRotation(
  fx: number,
  fy: number,
  fz: number,
  ux: number,
  uy: number,
  uz: number,
): Quaternion {
  const fLen = Math.hypot(fx, fy, fz);
  if (fLen <= 1e-6) {
    return IDENTITY_QUAT;
  }
  const zx = fx / fLen;
  const zy = fy / fLen;
  const zz = fz / fLen;

  // xAxis = normalize(cross(up, zAxis))
  let xx = uy * zz - uz * zy;
  let xy = uz * zx - ux * zz;
  let xz = ux * zy - uy * zx;
  let xLen = Math.hypot(xx, xy, xz);
  if (xLen <= 1e-6) {
    // Forward is collinear with up; choose a deterministic orthogonal fallback up axis
    const fallbackUx = Math.abs(zx) < 0.9 ? 1 : 0;
    const fallbackUz = Math.abs(zx) < 0.9 ? 0 : 1;
    xx = -fallbackUz * zy;
    xy = fallbackUz * zx - fallbackUx * zz;
    xz = fallbackUx * zy;
    xLen = Math.hypot(xx, xy, xz);
    if (xLen <= 1e-6) {
      return IDENTITY_QUAT;
    }
  }
  xx /= xLen;
  xy /= xLen;
  xz /= xLen;

  // yAxis = cross(zAxis, xAxis)
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  // Orthonormal rotation matrix M = [X | Y | Z] -> unit quaternion
  const m00 = xx;
  const m10 = xy;
  const m20 = xz;
  const m01 = yx;
  const m11 = yy;
  const m21 = yz;
  const m02 = zx;
  const m12 = zy;
  const m22 = zz;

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

function resolveSorterUpVectorWorld(
  fromPos: Vector3,
  toPos: Vector3,
  inRot?: Quaternion,
  outRot?: Quaternion,
): Vector3 {
  if (inRot === undefined && outRot === undefined) {
    const mid: Vector3 = {
      x: (fromPos.x + toPos.x) * 0.5,
      y: (fromPos.y + toPos.y) * 0.5,
      z: (fromPos.z + toPos.z) * 0.5,
    };
    return vec3Normalize(toWorld(mid));
  }
  const a =
    inRot !== undefined
      ? sphericalLocalQuatToWorld(fromPos, inRot)
      : sphericalLocalQuatToWorld(fromPos, IDENTITY_QUAT);
  const b = outRot !== undefined ? sphericalLocalQuatToWorld(toPos, outRot) : a;
  const upA = transformVec3ByQuat({ x: 0, y: 1, z: 0 }, a);
  const upB = transformVec3ByQuat({ x: 0, y: 1, z: 0 }, b);
  const ux = upA.x + upB.x;
  const uy = upA.y + upB.y;
  const uz = upA.z + upB.z;
  const len = Math.hypot(ux, uy, uz);
  if (len <= 1e-6) {
    return vec3Normalize(toWorld(fromPos));
  }
  return { x: ux / len, y: uy / len, z: uz / len };
}

/**
 * Extracts 3D spherical world-metre OBBs for a building given explicit planetary pose, sorter
 * endpoint slot flags, and optional sorter endpoint rotations (factory local frame).
 */
export function buildBuildingObbs(
  itemId: number,
  kindCode: number,
  variant: number,
  pos: Vector3,
  endPos: Vector3,
  yaw: number,
  inIsSlot: boolean,
  outIsSlot: boolean,
  inRot?: Quaternion,
  outRot?: Quaternion,
): readonly ObbBox[] {
  // Conveyor belts use a lightweight sphere collider instead of box OBBs; callers test them separately.
  if (kindCode === KIND_CODE.ConveyorBelt) {
    return [];
  }

  if (kindCode === KIND_CODE.Sorter) {
    const start = toWorld(pos);
    const end = toWorld(endPos);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const dz = end.z - start.z;
    const span = Math.hypot(dx, dy, dz);
    if (span <= 1e-6) {
      return [];
    }
    const origin: Vector3 = {
      x: start.x + dx * 0.5,
      y: start.y + dy * 0.5,
      z: start.z + dz * 0.5,
    };
    const up = resolveSorterUpVectorWorld(pos, endPos, inRot, outRot);
    const rot = quatLookRotation(dx, dy, dz, up.x, up.y, up.z);
    const specs = BUILDING_SPECS[itemId as BuildingItemId].buildColliders;
    const out: ObbBox[] = [];
    for (let i = 0; i < specs.length; i += 1) {
      const c = specs[i]!;
      let pz = c.pos.z;
      let ez = c.ext.z + span * 0.5 - 0.5;
      if (!inIsSlot) {
        pz -= 0.35;
        ez += 0.35;
      }
      if (!outIsSlot) {
        pz += 0.35;
        ez += 0.35;
      }
      if (ez < 0.1) {
        ez = 0.1;
      }
      const rotatedOffset = transformVec3ByQuat({ x: c.pos.x, y: c.pos.y, z: pz }, rot);
      const q = quatNormalize(quatMultiply(rot, c.q));
      out.push(
        createObbBox(
          origin.x + rotatedOffset.x,
          origin.y + rotatedOffset.y,
          origin.z + rotatedOffset.z,
          c.ext.x,
          c.ext.y,
          ez,
          q.x,
          q.y,
          q.z,
          q.w,
        ),
      );
    }
    return out;
  }

  fillSphericalPose(pos.x, pos.y, pos.z, yaw, POSE_SCRATCH);
  const ox = POSE_SCRATCH[0]!;
  const oy = POSE_SCRATCH[1]!;
  const oz = POSE_SCRATCH[2]!;
  const rx = POSE_SCRATCH[3]!;
  const ry = POSE_SCRATCH[4]!;
  const rz = POSE_SCRATCH[5]!;
  const rw = POSE_SCRATCH[6]!;
  const colliders = getBuildCollidersForSlot(itemId, kindCode, variant);
  const out: ObbBox[] = new Array(colliders.length);
  for (let i = 0; i < colliders.length; i += 1) {
    const c = colliders[i]!;
    const cp = c.pos;
    const tx = 2 * (ry * cp.z - rz * cp.y);
    const ty = 2 * (rz * cp.x - rx * cp.z);
    const tz = 2 * (rx * cp.y - ry * cp.x);
    const px = ox + cp.x + rw * tx + (ry * tz - rz * ty);
    const py = oy + cp.y + rw * ty + (rz * tx - rx * tz);
    const pz = oz + cp.z + rw * tz + (rx * ty - ry * tx);
    const cq = c.q;
    let qx = rw * cq.x + rx * cq.w + ry * cq.z - rz * cq.y;
    let qy = rw * cq.y - rx * cq.z + ry * cq.w + rz * cq.x;
    let qz = rw * cq.z + rx * cq.y - ry * cq.x + rz * cq.w;
    let qw = rw * cq.w - rx * cq.x - ry * cq.y - rz * cq.z;
    const qLen = Math.hypot(qx, qy, qz, qw);
    if (qLen > 0) {
      const invQ = 1 / qLen;
      qx *= invQ;
      qy *= invQ;
      qz *= invQ;
      qw *= invQ;
    }
    out[i] = createObbBox(
      Math.fround(px),
      Math.fround(py),
      Math.fround(pz),
      c.ext.x,
      c.ext.y,
      c.ext.z,
      Math.fround(qx),
      Math.fround(qy),
      Math.fround(qz),
      Math.fround(qw),
    );
  }
  return out;
}

/** Extracts 3D spherical world-metre OBBs for an existing slot in `store`. */
export function buildBuildingObbsForSlot(
  store: FactoryStore,
  slot: number,
  includesSlot?: (slot: number) => boolean,
): readonly ObbBox[] {
  const kindCode = store.kind[slot] ?? 0;
  let inIsSlot = true;
  let outIsSlot = true;
  let inRot: Quaternion | undefined;
  let outRot: Quaternion | undefined;
  if (kindCode === KIND_CODE.Sorter) {
    const sIdx = store.sparseIndex[slot] ?? -1;
    if (sIdx >= 0) {
      const sp = store.sorterPool;
      const inSlot = sp.inTargetSlot[sIdx] ?? -1;
      const outSlot = sp.outTargetSlot[sIdx] ?? -1;
      // 2 === SORTER_TARGET_KIND.Slot; exclude host endpoints filtered out by includesSlot so
      // the free-end extension matches the padded sorter leaf AABB in bvh.ts.
      inIsSlot =
        (sp.inTargetKind[sIdx] ?? 0) === 2 &&
        inSlot >= 0 &&
        (includesSlot === undefined || includesSlot(inSlot));
      outIsSlot =
        (sp.outTargetKind[sIdx] ?? 0) === 2 &&
        outSlot >= 0 &&
        (includesSlot === undefined || includesSlot(outSlot));
      inRot = {
        x: sp.inRotX[sIdx] ?? 0,
        y: sp.inRotY[sIdx] ?? 0,
        z: sp.inRotZ[sIdx] ?? 0,
        w: sp.inRotW[sIdx] ?? 1,
      };
      outRot = {
        x: sp.outRotX[sIdx] ?? 0,
        y: sp.outRotY[sIdx] ?? 0,
        z: sp.outRotZ[sIdx] ?? 0,
        w: sp.outRotW[sIdx] ?? 1,
      };
    } else {
      inIsSlot = false;
      outIsSlot = false;
    }
  }
  return buildBuildingObbs(
    store.itemId[slot] ?? 0,
    kindCode,
    store.variant[slot] ?? 0,
    { x: store.posX[slot] ?? 0, y: store.posY[slot] ?? 0, z: store.posZ[slot] ?? 0 },
    { x: store.endPosX[slot] ?? 0, y: store.endPosY[slot] ?? 0, z: store.endPosZ[slot] ?? 0 },
    store.yaw[slot] ?? 0,
    inIsSlot,
    outIsSlot,
    inRot,
    outRot,
  );
}

/** Computes tight world-metre AABB enclosing `obb`. */
export function obbToAabb(obb: ObbBox): Aabb3 {
  if (obb.minX !== undefined) {
    return {
      minX: obb.minX,
      minY: obb.minY!,
      minZ: obb.minZ!,
      maxX: obb.maxX!,
      maxY: obb.maxY!,
      maxZ: obb.maxZ!,
    };
  }
  const x2 = obb.qx + obb.qx;
  const y2 = obb.qy + obb.qy;
  const z2 = obb.qz + obb.qz;
  const wx2 = obb.qw * x2;
  const wy2 = obb.qw * y2;
  const wz2 = obb.qw * z2;
  const xx2 = obb.qx * x2;
  const xy2 = obb.qx * y2;
  const xz2 = obb.qx * z2;
  const yy2 = obb.qy * y2;
  const yz2 = obb.qy * z2;
  const zz2 = obb.qz * z2;

  const axx = 1 - yy2 - zz2;
  const axy = xy2 + wz2;
  const axz = xz2 - wy2;
  const ayx = xy2 - wz2;
  const ayy = 1 - xx2 - zz2;
  const ayz = yz2 + wx2;
  const azx = xz2 + wy2;
  const azy = yz2 - wx2;
  const azz = 1 - xx2 - yy2;

  const rx = Math.abs(axx) * obb.ex + Math.abs(ayx) * obb.ey + Math.abs(azx) * obb.ez;
  const ry = Math.abs(axy) * obb.ex + Math.abs(ayy) * obb.ey + Math.abs(azy) * obb.ez;
  const rz = Math.abs(axz) * obb.ex + Math.abs(ayz) * obb.ey + Math.abs(azz) * obb.ez;

  return {
    minX: obb.cx - rx,
    minY: obb.cy - ry,
    minZ: obb.cz - rz,
    maxX: obb.cx + rx,
    maxY: obb.cy + ry,
    maxZ: obb.cz + rz,
  };
}

/** Merges two AABBs into `out` bounds. */
export function unionAabb(a: Aabb3, b: Aabb3): Aabb3 {
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    minZ: Math.min(a.minZ, b.minZ),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
    maxZ: Math.max(a.maxZ, b.maxZ),
  };
}

/**
 * Exact 15-axis SAT OBB-vs-OBB overlap test matching PhysX closed-set touching boundary semantics (`|t| > ra + rb`).
 * Optional `deltaCx` adds a world-X center offset to `b.cx - a.cx` (default `0`) without allocating new OBBs.
 */
export function obbIntersectsObb(a: ObbBox, b: ObbBox, deltaCx = 0): boolean {
  // Basis A (use precomputed rotation matrix when present)
  let a00: number;
  let a01: number;
  let a02: number;
  let a10: number;
  let a11: number;
  let a12: number;
  let a20: number;
  let a21: number;
  let a22: number;
  if (a.a00 !== undefined) {
    a00 = a.a00;
    a01 = a.a01!;
    a02 = a.a02!;
    a10 = a.a10!;
    a11 = a.a11!;
    a12 = a.a12!;
    a20 = a.a20!;
    a21 = a.a21!;
    a22 = a.a22!;
  } else {
    const ax2 = a.qx + a.qx;
    const ay2 = a.qy + a.qy;
    const az2 = a.qz + a.qz;
    const awx = a.qw * ax2;
    const awy = a.qw * ay2;
    const awz = a.qw * az2;
    const axx = a.qx * ax2;
    const axy = a.qx * ay2;
    const axz = a.qx * az2;
    const ayy = a.qy * ay2;
    const ayz = a.qy * az2;
    const azz = a.qz * az2;
    a00 = 1 - ayy - azz;
    a01 = axy + awz;
    a02 = axz - awy;
    a10 = axy - awz;
    a11 = 1 - axx - azz;
    a12 = ayz + awx;
    a20 = axz + awy;
    a21 = ayz - awx;
    a22 = 1 - axx - ayy;
  }

  // Basis B
  let b00: number;
  let b01: number;
  let b02: number;
  let b10: number;
  let b11: number;
  let b12: number;
  let b20: number;
  let b21: number;
  let b22: number;
  if (b.a00 !== undefined) {
    b00 = b.a00;
    b01 = b.a01!;
    b02 = b.a02!;
    b10 = b.a10!;
    b11 = b.a11!;
    b12 = b.a12!;
    b20 = b.a20!;
    b21 = b.a21!;
    b22 = b.a22!;
  } else {
    const bx2 = b.qx + b.qx;
    const by2 = b.qy + b.qy;
    const bz2 = b.qz + b.qz;
    const bwx = b.qw * bx2;
    const bwy = b.qw * by2;
    const bwz = b.qw * bz2;
    const bxx = b.qx * bx2;
    const bxy = b.qx * by2;
    const bxz = b.qx * bz2;
    const byy = b.qy * by2;
    const byz = b.qy * bz2;
    const bzz = b.qz * bz2;
    b00 = 1 - byy - bzz;
    b01 = bxy + bwz;
    b02 = bxz - bwy;
    b10 = bxy - bwz;
    b11 = 1 - bxx - bzz;
    b12 = byz + bwx;
    b20 = bxz + bwy;
    b21 = byz - bwx;
    b22 = 1 - bxx - byy;
  }

  // R_ij = A_i . B_j
  const r00 = a00 * b00 + a01 * b01 + a02 * b02;
  const r01 = a00 * b10 + a01 * b11 + a02 * b12;
  const r02 = a00 * b20 + a01 * b21 + a02 * b22;
  const r10 = a10 * b00 + a11 * b01 + a12 * b02;
  const r11 = a10 * b10 + a11 * b11 + a12 * b12;
  const r12 = a10 * b20 + a11 * b21 + a12 * b22;
  const r20 = a20 * b00 + a21 * b01 + a22 * b02;
  const r21 = a20 * b10 + a21 * b11 + a22 * b12;
  const r22 = a20 * b20 + a21 * b21 + a22 * b22;

  const ar00 = Math.abs(r00) + SAT_EPS;
  const ar01 = Math.abs(r01) + SAT_EPS;
  const ar02 = Math.abs(r02) + SAT_EPS;
  const ar10 = Math.abs(r10) + SAT_EPS;
  const ar11 = Math.abs(r11) + SAT_EPS;
  const ar12 = Math.abs(r12) + SAT_EPS;
  const ar20 = Math.abs(r20) + SAT_EPS;
  const ar21 = Math.abs(r21) + SAT_EPS;
  const ar22 = Math.abs(r22) + SAT_EPS;

  // Translation in A's local frame
  const dx = b.cx - a.cx + deltaCx;
  const dy = b.cy - a.cy;
  const dz = b.cz - a.cz;
  const tx = dx * a00 + dy * a01 + dz * a02;
  const ty = dx * a10 + dy * a11 + dz * a12;
  const tz = dx * a20 + dy * a21 + dz * a22;

  let ra: number;
  let rb: number;

  // A axes
  ra = a.ex;
  rb = b.ex * ar00 + b.ey * ar01 + b.ez * ar02;
  if (Math.abs(tx) > ra + rb) return false;

  ra = a.ey;
  rb = b.ex * ar10 + b.ey * ar11 + b.ez * ar12;
  if (Math.abs(ty) > ra + rb) return false;

  ra = a.ez;
  rb = b.ex * ar20 + b.ey * ar21 + b.ez * ar22;
  if (Math.abs(tz) > ra + rb) return false;

  // B axes
  ra = a.ex * ar00 + a.ey * ar10 + a.ez * ar20;
  rb = b.ex;
  if (Math.abs(tx * r00 + ty * r10 + tz * r20) > ra + rb) return false;

  ra = a.ex * ar01 + a.ey * ar11 + a.ez * ar21;
  rb = b.ey;
  if (Math.abs(tx * r01 + ty * r11 + tz * r21) > ra + rb) return false;

  ra = a.ex * ar02 + a.ey * ar12 + a.ez * ar22;
  rb = b.ez;
  if (Math.abs(tx * r02 + ty * r12 + tz * r22) > ra + rb) return false;

  // 9 cross axes: A0 x B0..B2
  ra = a.ey * ar20 + a.ez * ar10;
  rb = b.ey * ar02 + b.ez * ar01;
  if (Math.abs(tz * r10 - ty * r20) > ra + rb) return false;

  ra = a.ey * ar21 + a.ez * ar11;
  rb = b.ex * ar02 + b.ez * ar00;
  if (Math.abs(tz * r11 - ty * r21) > ra + rb) return false;

  ra = a.ey * ar22 + a.ez * ar12;
  rb = b.ex * ar01 + b.ey * ar00;
  if (Math.abs(tz * r12 - ty * r22) > ra + rb) return false;

  // A1 x B0..B2
  ra = a.ex * ar20 + a.ez * ar00;
  rb = b.ey * ar12 + b.ez * ar11;
  if (Math.abs(tx * r20 - tz * r00) > ra + rb) return false;

  ra = a.ex * ar21 + a.ez * ar01;
  rb = b.ex * ar12 + b.ez * ar10;
  if (Math.abs(tx * r21 - tz * r01) > ra + rb) return false;

  ra = a.ex * ar22 + a.ez * ar02;
  rb = b.ex * ar11 + b.ey * ar10;
  if (Math.abs(tx * r22 - tz * r02) > ra + rb) return false;

  // A2 x B0..B2
  ra = a.ex * ar10 + a.ey * ar00;
  rb = b.ey * ar22 + b.ez * ar21;
  if (Math.abs(ty * r00 - tx * r10) > ra + rb) return false;

  ra = a.ex * ar11 + a.ey * ar01;
  rb = b.ex * ar22 + b.ez * ar20;
  if (Math.abs(ty * r01 - tx * r11) > ra + rb) return false;

  ra = a.ex * ar12 + a.ey * ar02;
  rb = b.ex * ar21 + b.ey * ar20;
  if (Math.abs(ty * r02 - tx * r12) > ra + rb) return false;

  return true;
}

/**
 * Exact closed-set sphere-vs-OBB intersection test in metres.
 * Optional `deltaSx` adds a world-X center offset to `sx - obb.cx` (default `0`).
 */
export function sphereIntersectsObb(
  sx: number,
  sy: number,
  sz: number,
  radius: number,
  obb: ObbBox,
  deltaSx = 0,
): boolean {
  let ax0: number;
  let ax1: number;
  let ax2: number;
  let ay0: number;
  let ay1: number;
  let ay2: number;
  let az0: number;
  let az1: number;
  let az2: number;
  if (obb.a00 !== undefined) {
    ax0 = obb.a00;
    ax1 = obb.a01!;
    ax2 = obb.a02!;
    ay0 = obb.a10!;
    ay1 = obb.a11!;
    ay2 = obb.a12!;
    az0 = obb.a20!;
    az1 = obb.a21!;
    az2 = obb.a22!;
  } else {
    const x2 = obb.qx + obb.qx;
    const y2 = obb.qy + obb.qy;
    const z2 = obb.qz + obb.qz;
    const wx = obb.qw * x2;
    const wy = obb.qw * y2;
    const wz = obb.qw * z2;
    const xx = obb.qx * x2;
    const xy = obb.qx * y2;
    const xz = obb.qx * z2;
    const yy = obb.qy * y2;
    const yz = obb.qy * z2;
    const zz = obb.qz * z2;
    ax0 = 1 - yy - zz;
    ax1 = xy + wz;
    ax2 = xz - wy;
    ay0 = xy - wz;
    ay1 = 1 - xx - zz;
    ay2 = yz + wx;
    az0 = xz + wy;
    az1 = yz - wx;
    az2 = 1 - xx - yy;
  }

  const dx = sx - obb.cx + deltaSx;
  const dy = sy - obb.cy;
  const dz = sz - obb.cz;

  const lx = dx * ax0 + dy * ax1 + dz * ax2;
  const ly = dx * ay0 + dy * ay1 + dz * ay2;
  const lz = dx * az0 + dy * az1 + dz * az2;

  const cx = Math.max(-obb.ex, Math.min(obb.ex, lx));
  const cy = Math.max(-obb.ey, Math.min(obb.ey, ly));
  const cz = Math.max(-obb.ez, Math.min(obb.ez, lz));

  const rx = lx - cx;
  const ry = ly - cy;
  const rz = lz - cz;
  return rx * rx + ry * ry + rz * rz <= radius * radius;
}

const CAPSULE_BREAKPOINTS = new Float64Array(8);

/**
 * Exact closed-set capsule-vs-OBB intersection test in metres (`minDist(seg AB, OBB) <= radius`).
 * Uses a fast AABB + slab test followed by exact convex piecewise-quadratic minimization across
 * all sub-intervals separated by the OBB's six local face planes.
 */
export function capsuleIntersectsObb(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  radius: number,
  obb: ObbBox,
  deltaX = 0,
): boolean {
  let a00: number;
  let a01: number;
  let a02: number;
  let a10: number;
  let a11: number;
  let a12: number;
  let a20: number;
  let a21: number;
  let a22: number;
  if (obb.a00 !== undefined) {
    a00 = obb.a00;
    a01 = obb.a01!;
    a02 = obb.a02!;
    a10 = obb.a10!;
    a11 = obb.a11!;
    a12 = obb.a12!;
    a20 = obb.a20!;
    a21 = obb.a21!;
    a22 = obb.a22!;
  } else {
    const x2 = obb.qx + obb.qx;
    const y2 = obb.qy + obb.qy;
    const z2 = obb.qz + obb.qz;
    const wx = obb.qw * x2;
    const wy = obb.qw * y2;
    const wz = obb.qw * z2;
    const xx = obb.qx * x2;
    const xy = obb.qx * y2;
    const xz = obb.qx * z2;
    const yy = obb.qy * y2;
    const yz = obb.qy * z2;
    const zz = obb.qz * z2;
    a00 = 1 - yy - zz;
    a01 = xy + wz;
    a02 = xz - wy;
    a10 = xy - wz;
    a11 = 1 - xx - zz;
    a12 = yz + wx;
    a20 = xz + wy;
    a21 = yz - wx;
    a22 = 1 - xx - yy;
  }

  const dax = ax - obb.cx + deltaX;
  const day = ay - obb.cy;
  const daz = az - obb.cz;
  const p0x = dax * a00 + day * a01 + daz * a02;
  const p0y = dax * a10 + day * a11 + daz * a12;
  const p0z = dax * a20 + day * a21 + daz * a22;

  const dbx = bx - obb.cx + deltaX;
  const dby = by - obb.cy;
  const dbz = bz - obb.cz;
  const p1x = dbx * a00 + dby * a01 + dbz * a02;
  const p1y = dbx * a10 + dby * a11 + dbz * a12;
  const p1z = dbx * a20 + dby * a21 + dbz * a22;

  const ex = obb.ex;
  const ey = obb.ey;
  const ez = obb.ez;

  if (
    Math.max(p0x, p1x) + radius < -ex ||
    Math.min(p0x, p1x) - radius > ex ||
    Math.max(p0y, p1y) + radius < -ey ||
    Math.min(p0y, p1y) - radius > ey ||
    Math.max(p0z, p1z) + radius < -ez ||
    Math.min(p0z, p1z) - radius > ez
  ) {
    return false;
  }

  const dx = p1x - p0x;
  const dy = p1y - p0y;
  const dz = p1z - p0z;

  // Slab test: if the segment intersects the OBB directly, distance is 0.
  let tEnter = 0;
  let tExit = 1;
  let slabHit = true;
  if (Math.abs(dx) < 1e-12) {
    if (p0x < -ex || p0x > ex) slabHit = false;
  } else {
    const inv = 1 / dx;
    let t0 = (-ex - p0x) * inv;
    let t1 = (ex - p0x) * inv;
    if (t0 > t1) {
      const tmp = t0;
      t0 = t1;
      t1 = tmp;
    }
    if (t0 > tEnter) tEnter = t0;
    if (t1 < tExit) tExit = t1;
    if (tEnter > tExit) slabHit = false;
  }
  if (slabHit) {
    if (Math.abs(dy) < 1e-12) {
      if (p0y < -ey || p0y > ey) slabHit = false;
    } else {
      const inv = 1 / dy;
      let t0 = (-ey - p0y) * inv;
      let t1 = (ey - p0y) * inv;
      if (t0 > t1) {
        const tmp = t0;
        t0 = t1;
        t1 = tmp;
      }
      if (t0 > tEnter) tEnter = t0;
      if (t1 < tExit) tExit = t1;
      if (tEnter > tExit) slabHit = false;
    }
  }
  if (slabHit) {
    if (Math.abs(dz) < 1e-12) {
      if (p0z < -ez || p0z > ez) slabHit = false;
    } else {
      const inv = 1 / dz;
      let t0 = (-ez - p0z) * inv;
      let t1 = (ez - p0z) * inv;
      if (t0 > t1) {
        const tmp = t0;
        t0 = t1;
        t1 = tmp;
      }
      if (t0 > tEnter) tEnter = t0;
      if (t1 < tExit) tExit = t1;
      if (tEnter > tExit) slabHit = false;
    }
  }
  if (slabHit) return true;

  const rSq = radius * radius;
  const distSqAt = (t: number): number => {
    const x = p0x + dx * t;
    const y = p0y + dy * t;
    const z = p0z + dz * t;
    const rx = x < -ex ? x + ex : x > ex ? x - ex : 0;
    const ry = y < -ey ? y + ey : y > ey ? y - ey : 0;
    const rz = z < -ez ? z + ez : z > ez ? z - ez : 0;
    return rx * rx + ry * ry + rz * rz;
  };

  let bpCount = 2;
  CAPSULE_BREAKPOINTS[0] = 0;
  CAPSULE_BREAKPOINTS[1] = 1;
  if (Math.abs(dx) >= 1e-12) {
    const tLo = (-ex - p0x) / dx;
    const tHi = (ex - p0x) / dx;
    if (tLo > 0 && tLo < 1) CAPSULE_BREAKPOINTS[bpCount++] = tLo;
    if (tHi > 0 && tHi < 1) CAPSULE_BREAKPOINTS[bpCount++] = tHi;
  }
  if (Math.abs(dy) >= 1e-12) {
    const tLo = (-ey - p0y) / dy;
    const tHi = (ey - p0y) / dy;
    if (tLo > 0 && tLo < 1) CAPSULE_BREAKPOINTS[bpCount++] = tLo;
    if (tHi > 0 && tHi < 1) CAPSULE_BREAKPOINTS[bpCount++] = tHi;
  }
  if (Math.abs(dz) >= 1e-12) {
    const tLo = (-ez - p0z) / dz;
    const tHi = (ez - p0z) / dz;
    if (tLo > 0 && tLo < 1) CAPSULE_BREAKPOINTS[bpCount++] = tLo;
    if (tHi > 0 && tHi < 1) CAPSULE_BREAKPOINTS[bpCount++] = tHi;
  }

  // Insertion sort (<= 8 breakpoints)
  for (let i = 1; i < bpCount; i += 1) {
    const v = CAPSULE_BREAKPOINTS[i]!;
    let j = i - 1;
    while (j >= 0 && CAPSULE_BREAKPOINTS[j]! > v) {
      CAPSULE_BREAKPOINTS[j + 1] = CAPSULE_BREAKPOINTS[j]!;
      j -= 1;
    }
    CAPSULE_BREAKPOINTS[j + 1] = v;
  }

  for (let i = 0; i < bpCount; i += 1) {
    if (distSqAt(CAPSULE_BREAKPOINTS[i]!) <= rSq) return true;
  }

  for (let i = 0; i < bpCount - 1; i += 1) {
    const t0 = CAPSULE_BREAKPOINTS[i]!;
    const t1 = CAPSULE_BREAKPOINTS[i + 1]!;
    if (t1 - t0 <= 1e-12) continue;
    const tm = (t0 + t1) * 0.5;
    let c1 = 0;
    let c2 = 0;

    const mx = p0x + dx * tm;
    if (mx < -ex) {
      c2 += dx * dx;
      c1 += (p0x + ex) * dx;
    } else if (mx > ex) {
      c2 += dx * dx;
      c1 += (p0x - ex) * dx;
    }
    const my = p0y + dy * tm;
    if (my < -ey) {
      c2 += dy * dy;
      c1 += (p0y + ey) * dy;
    } else if (my > ey) {
      c2 += dy * dy;
      c1 += (p0y - ey) * dy;
    }
    const mz = p0z + dz * tm;
    if (mz < -ez) {
      c2 += dz * dz;
      c1 += (p0z + ez) * dz;
    } else if (mz > ez) {
      c2 += dz * dz;
      c1 += (p0z - ez) * dz;
    }

    if (c2 > 1e-12) {
      const tStar = -c1 / c2;
      if (tStar > t0 && tStar < t1 && distSqAt(tStar) <= rSq) {
        return true;
      }
    }
  }

  return false;
}

/** Mutable scratch container for a belt segment's native Pass 1 sphere and Pass 2 capsule shapes. */
export interface BeltColliderShape {
  isCapsule: boolean;
  sx: number;
  sy: number;
  sz: number;
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
}

/** Creates an initialized {@link BeltColliderShape} scratch object. */
export function createBeltColliderShape(): BeltColliderShape {
  return { isCapsule: false, sx: 0, sy: 0, sz: 0, ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0 };
}

/**
 * Computes a conveyor belt's native `BuildTool_BlueprintPaste` collision shapes in world metres.
 *
 * Why: DSP runs a two-pass belt-vs-facility check. Pass 1 tests a raw sphere at
 * `beltWorld + 0.2 m * normal` (`sx, sy, sz`, radius `0.23 m`). Only when Pass 1 collides does
 * Pass 2 run an inward-pulled capsule rescue check projected back onto `|pos|` plus
 * `0.2 m * normal` (`ax..bz`) for belts with both a belt input and a belt output. Keeping both
 * shapes avoids false-positive collisions on outer-corner bends where the raw sphere clears the
 * facility while the capsule chord cuts into the corner.
 */
export function fillBeltCollider(
  beltWorld: Vector3,
  inBeltWorld: Vector3 | null,
  outBeltWorld: Vector3 | null,
  out: BeltColliderShape,
): void {
  const bx = beltWorld.x;
  const by = beltWorld.y;
  const bz = beltWorld.z;
  const mag = Math.hypot(bx, by, bz);
  const invMag = mag > 0 ? 1 / mag : 0;
  const offX = bx * invMag * BELT_COLLIDER_OFFSET_Y;
  const offY = by * invMag * BELT_COLLIDER_OFFSET_Y;
  const offZ = bz * invMag * BELT_COLLIDER_OFFSET_Y;

  out.sx = bx + offX;
  out.sy = by + offY;
  out.sz = bz + offZ;

  if (inBeltWorld === null || outBeltWorld === null || mag === 0) {
    out.isCapsule = false;
    out.ax = out.sx;
    out.ay = out.sy;
    out.az = out.sz;
    out.bx = out.sx;
    out.by = out.sy;
    out.bz = out.sz;
    return;
  }

  let inPullX = (inBeltWorld.x - bx) * 0.65 + bx;
  let inPullY = (inBeltWorld.y - by) * 0.65 + by;
  let inPullZ = (inBeltWorld.z - bz) * 0.65 + bz;

  let outPullX = (outBeltWorld.x - bx) * 0.65 + bx;
  let outPullY = (outBeltWorld.y - by) * 0.65 + by;
  let outPullZ = (outBeltWorld.z - bz) * 0.65 + bz;

  const chordX = outPullX - inPullX;
  const chordY = outPullY - inPullY;
  const chordZ = outPullZ - inPullZ;

  inPullX += chordX * 0.45;
  inPullY += chordY * 0.45;
  inPullZ += chordZ * 0.45;

  outPullX -= chordX * 0.45;
  outPullY -= chordY * 0.45;
  outPullZ -= chordZ * 0.45;

  const inPullLen = Math.hypot(inPullX, inPullY, inPullZ);
  if (inPullLen > 1e-8) {
    const scale = mag / inPullLen;
    inPullX = inPullX * scale + offX;
    inPullY = inPullY * scale + offY;
    inPullZ = inPullZ * scale + offZ;
  } else {
    inPullX = out.sx;
    inPullY = out.sy;
    inPullZ = out.sz;
  }

  const outPullLen = Math.hypot(outPullX, outPullY, outPullZ);
  if (outPullLen > 1e-8) {
    const scale = mag / outPullLen;
    outPullX = outPullX * scale + offX;
    outPullY = outPullY * scale + offY;
    outPullZ = outPullZ * scale + offZ;
  } else {
    outPullX = out.sx;
    outPullY = out.sy;
    outPullZ = out.sz;
  }

  out.isCapsule = true;
  out.ax = inPullX;
  out.ay = inPullY;
  out.az = inPullZ;
  out.bx = outPullX;
  out.by = outPullY;
  out.bz = outPullZ;
}

/**
 * Tests whether a belt's native two-pass collision shape intersects `obb`.
 *
 * Why: Pass 1 requires the raw belt sphere to intersect `obb`; only then does Pass 2 run the
 * inward-pulled capsule rescue check for belts with both belt input and belt output.
 */
export function beltColliderIntersectsObb(
  shape: BeltColliderShape,
  obb: ObbBox,
  deltaX = 0,
): boolean {
  if (!sphereIntersectsObb(shape.sx, shape.sy, shape.sz, BELT_COLLIDER_RADIUS, obb, deltaX)) {
    return false;
  }
  if (!shape.isCapsule) return true;
  return capsuleIntersectsObb(
    shape.ax,
    shape.ay,
    shape.az,
    shape.bx,
    shape.by,
    shape.bz,
    BELT_COLLIDER_RADIUS,
    obb,
    deltaX,
  );
}

/**
 * Tests whether a belt's native two-pass collision shape intersects any OBB in `obbs`.
 *
 * Why: Mirrors `BuildTool_BlueprintPaste`: if no OBB in the facility intersects the raw Pass 1
 * sphere, the belt clears without colliding; otherwise, for a connected belt (`isCapsule`),
 * the collision stands only if the inward-pulled Pass 2 capsule still intersects at least one OBB.
 */
export function beltColliderIntersectsObbs(
  shape: BeltColliderShape,
  obbs: readonly ObbBox[],
  deltaX = 0,
): boolean {
  let sphereHit = false;
  for (let i = 0; i < obbs.length; i += 1) {
    if (sphereIntersectsObb(shape.sx, shape.sy, shape.sz, BELT_COLLIDER_RADIUS, obbs[i]!, deltaX)) {
      sphereHit = true;
      break;
    }
  }
  if (!sphereHit) return false;
  if (!shape.isCapsule) return true;
  for (let i = 0; i < obbs.length; i += 1) {
    if (
      capsuleIntersectsObb(
        shape.ax,
        shape.ay,
        shape.az,
        shape.bx,
        shape.by,
        shape.bz,
        BELT_COLLIDER_RADIUS,
        obbs[i]!,
        deltaX,
      )
    ) {
      return true;
    }
  }
  return false;
}

/** Returns 3D spherical world-metre port poses for a building (`index`, `posMetres`, `forwardMetres`, `gridPos`). */
export function getPortPosesWorld(
  itemId: number,
  kindCode: number,
  variant: number,
  pos: Vector3,
  yaw: number,
): readonly {
  readonly index: number;
  readonly posMetres: Vector3;
  readonly forwardMetres: Vector3;
  readonly gridPos: Vector3;
}[] {
  const portSpecs =
    kindCode === KIND_CODE.Splitter
      ? SPLITTER_MODEL_PORTS[variant === 1 ? 39 : variant === 2 ? 40 : 38].portPoses
      : BUILDING_SPECS[itemId as BuildingItemId].portPoses;
  if (portSpecs.length === 0) return [];
  const out = [];
  for (let i = 0; i < portSpecs.length; i += 1) {
    const p = portSpecs[i]!;
    const posMetres = localOffsetToWorld(pos, yaw, p.position);
    const forwardMetres = localDirectionToWorld(pos, yaw, p.forward);
    const gridPos = computeSphericalSlotGrid(pos, yaw, p.position);
    out.push({ index: i, posMetres, forwardMetres, gridPos });
  }
  return out;
}

/** Returns planetary grid sorter slot poses and 3D world outward normals for a facility. */
export function getSlotPosesWorld(
  itemId: number,
  pos: Vector3,
  yaw: number,
): readonly {
  readonly index: number;
  readonly gridPos: Vector3;
  readonly worldPos: Vector3;
  readonly outwardNormal: Vector3;
}[] {
  const slotSpecs = BUILDING_SPECS[itemId as BuildingItemId].slotPoses;
  if (slotSpecs.length === 0) return [];
  const out = [];
  for (let i = 0; i < slotSpecs.length; i += 1) {
    const s = slotSpecs[i]!;
    const localFwd = transformVec3ByQuat({ x: 0, y: 0, z: 1 }, s.rotation);
    out.push({
      index: i,
      gridPos: computeSphericalSlotGrid(pos, yaw, s.position),
      worldPos: computeSphericalSlotWorld(pos, yaw, s.position),
      outwardNormal: localDirectionToWorld(pos, yaw, localFwd),
    });
  }
  return out;
}

/**
 * Packed world-only slot pose buffer for a facility: `[wx, wy, wz, nx, ny, nz]` per slot (stride 6).
 * Computes `fillSphericalPose` once per facility instead of three spherical basis builds per slot.
 */
export function fillSlotPosesWorldPacked(
  itemId: number,
  posX: number,
  posY: number,
  posZ: number,
  yaw: number,
  out: Float64Array,
): number {
  const slotSpecs = BUILDING_SPECS[itemId as BuildingItemId].slotPoses;
  const len = slotSpecs.length;
  if (len === 0) return 0;
  fillSphericalPose(posX, posY, posZ, yaw, POSE_SCRATCH);
  const wx = POSE_SCRATCH[0]!;
  const wy = POSE_SCRATCH[1]!;
  const wz = POSE_SCRATCH[2]!;
  const qx = POSE_SCRATCH[3]!;
  const qy = POSE_SCRATCH[4]!;
  const qz = POSE_SCRATCH[5]!;
  const qw = POSE_SCRATCH[6]!;
  // Precompute quaternion rotation matrix columns once for all slots of this building.
  const x2 = qx + qx;
  const y2 = qy + qy;
  const z2 = qz + qz;
  const xx = qx * x2;
  const xy = qx * y2;
  const xz = qx * z2;
  const yy = qy * y2;
  const yz = qy * z2;
  const zz = qz * z2;
  const wx2 = qw * x2;
  const wy2 = qw * y2;
  const wz2 = qw * z2;
  const m00 = 1 - (yy + zz);
  const m01 = xy - wz2;
  const m02 = xz + wy2;
  const m10 = xy + wz2;
  const m11 = 1 - (xx + zz);
  const m12 = yz - wx2;
  const m20 = xz - wy2;
  const m21 = yz + wx2;
  const m22 = 1 - (xx + yy);

  for (let i = 0; i < len; i += 1) {
    const s = slotSpecs[i]!;
    const sp = s.position;
    const lx = sp.x;
    const ly = sp.y;
    const lz = sp.z;
    const base = i * 6;
    out[base] = wx + m00 * lx + m01 * ly + m02 * lz;
    out[base + 1] = wy + m10 * lx + m11 * ly + m12 * lz;
    out[base + 2] = wz + m20 * lx + m21 * ly + m22 * lz;
    // Rotate local forward (0, 0, 1) by slot.rotation -> third column of slot rotation matrix.
    const sr = s.rotation;
    const fx = 2 * (sr.x * sr.z + sr.w * sr.y);
    const fy = 2 * (sr.y * sr.z - sr.w * sr.x);
    const fz = 1 - 2 * (sr.x * sr.x + sr.y * sr.y);
    out[base + 3] = m00 * fx + m01 * fy + m02 * fz;
    out[base + 4] = m10 * fx + m11 * fy + m12 * fz;
    out[base + 5] = m20 * fx + m21 * fy + m22 * fz;
  }
  return len;
}

/** Checks whether a candidate belt aligns with a facility's 3D spherical port corridor (zero-allocation except hit result). */
export function matchBeltToFacilityPort(
  hostItemId: number,
  hostKindCode: number,
  hostVariant: number,
  hostPos: Vector3,
  hostYaw: number,
  beltPos: Vector3,
  beltDirWorld: Vector3 | null,
  beltInDirWorld: Vector3 | null = null,
): { readonly portIndex: number; readonly directionConflict: boolean } | null {
  const portSpecs =
    hostKindCode === KIND_CODE.Splitter
      ? SPLITTER_MODEL_PORTS[hostVariant === 1 ? 39 : hostVariant === 2 ? 40 : 38].portPoses
      : BUILDING_SPECS[hostItemId as BuildingItemId].portPoses;
  if (portSpecs.length === 0) return null;
  fillSphericalPose(hostPos.x, hostPos.y, hostPos.z, hostYaw, POSE_SCRATCH);
  const hostWx = POSE_SCRATCH[0]!;
  const hostWy = POSE_SCRATCH[1]!;
  const hostWz = POSE_SCRATCH[2]!;
  const qx = POSE_SCRATCH[3]!;
  const qy = POSE_SCRATCH[4]!;
  const qz = POSE_SCRATCH[5]!;
  const qw = POSE_SCRATCH[6]!;
  const bLat = Math.fround(Math.fround(beltPos.y) * GRID_ANGLE);
  const bLon = Math.fround(Math.fround(beltPos.x) * GRID_ANGLE);
  const bCos = Math.fround(Math.cos(bLat));
  const bRad = Math.fround(SURFACE_RADIUS + Math.fround(Math.fround(beltPos.z) * LAYER_METRES));
  const beltWx = Math.fround(Math.fround(bCos * Math.fround(Math.sin(bLon))) * bRad);
  const beltWy = Math.fround(Math.fround(Math.sin(bLat)) * bRad);
  const beltWz = Math.fround(Math.fround(-bCos * Math.fround(Math.cos(bLon))) * bRad);
  // Unconnected port-encroachment uses a tight 0.1 * GRID_METRES lateral radius (stricter than
  // the 0.23 m connected approach exemption in ownsBeltPortApproachPose).
  const maxLatSq = 0.01 * 1.25789 * 1.25789;

  for (let i = 0; i < portSpecs.length; i += 1) {
    const ps = portSpecs[i]!;
    const lp = ps.position;
    const lf = ps.forward;

    const tx = 2 * (qy * lp.z - qz * lp.y);
    const ty = 2 * (qz * lp.x - qx * lp.z);
    const tz = 2 * (qx * lp.y - qy * lp.x);
    const px = hostWx + lp.x + qw * tx + (qy * tz - qz * ty);
    const py = hostWy + lp.y + qw * ty + (qz * tx - qx * tz);
    const pz = hostWz + lp.z + qw * tz + (qx * ty - qy * tx);

    const ftx = 2 * (qy * lf.z - qz * lf.y);
    const fty = 2 * (qz * lf.x - qx * lf.z);
    const ftz = 2 * (qx * lf.y - qy * lf.x);
    let fx = lf.x + qw * ftx + (qy * ftz - qz * fty);
    let fy = lf.y + qw * fty + (qz * ftx - qx * ftz);
    let fz = lf.z + qw * ftz + (qx * fty - qy * ftx);
    const fLen = Math.hypot(fx, fy, fz);
    if (fLen > 1e-8) {
      fx /= fLen;
      fy /= fLen;
      fz /= fLen;
    }

    const ox = beltWx - px;
    const oy = beltWy - py;
    const oz = beltWz - pz;
    const along = ox * fx + oy * fy + oz * fz;
    const lx = ox - fx * along;
    const ly = oy - fy * along;
    const lz = oz - fz * along;
    const latSq = lx * lx + ly * ly + lz * lz;
    if (
      along >= PORT_APPROACH_MIN_ALONG_M &&
      along <= PORT_APPROACH_MAX_ALONG_M &&
      latSq <= maxLatSq
    ) {
      const outAligned =
        beltDirWorld === null ||
        Math.abs(beltDirWorld.x * fx + beltDirWorld.y * fy + beltDirWorld.z * fz) >=
          PORT_APPROACH_MIN_FORWARD;
      const inAligned =
        beltInDirWorld !== null &&
        Math.abs(beltInDirWorld.x * fx + beltInDirWorld.y * fy + beltInDirWorld.z * fz) >=
          PORT_APPROACH_MIN_FORWARD;
      // Exterior 90° elbows entering/leaving past the port mouth (along > 0.44 m) are valid
      // when either the incoming or outgoing belt direction aligns with the port axis.
      const directionConflict = !outAligned && !(along > 0.44 && inAligned);
      return { portIndex: i, directionConflict };
    }
  }
  return null;
}

const BURIED_LIMIT_SQ = 199.9 * 199.9;

/** Validates DSP sorter length, span, skew, and ground-burial constraints in 3D spherical metres. */
export function checkSorterGeometry(
  fromPos: Vector3,
  toPos: Vector3,
  inRot: Quaternion,
  outRot: Quaternion,
  inIsBelt: boolean,
  inIsSlot: boolean,
  outIsBelt: boolean,
  outIsSlot: boolean,
  refWorld?: Vector3,
): readonly (
  | typeof DiagnosticCode.SORTER_TOO_CLOSE
  | typeof DiagnosticCode.SORTER_TOO_FAR
  | typeof DiagnosticCode.SORTER_TOO_SKEW
  | typeof DiagnosticCode.SORTER_BURIED
)[] {
  const inIsFree = !inIsBelt && !inIsSlot;
  const outIsFree = !outIsBelt && !outIsSlot;

  let minDist: number;
  let maxDist: number;
  let minSpan: number;
  let maxSpan: number;

  if (inIsBelt && outIsBelt) {
    minDist = 0.4;
    maxDist = 5;
    minSpan = 0.8;
    maxSpan = 3.2;
  } else if (inIsBelt || outIsBelt) {
    minDist = 0.6;
    maxDist = 5.5;
    minSpan = 0.88;
    maxSpan = 3.499;
  } else if (inIsFree || outIsFree) {
    minDist = 0.9;
    maxDist = 7.5;
    minSpan = 0.9999;
    maxSpan = 3.799;
  } else {
    minDist = 0.9;
    maxDist = 7.5;
    minSpan = 1.451;
    maxSpan = 3.799;
  }

  const fromWorld = toWorld(fromPos);
  const toWorldPos = toWorld(toPos);
  const phys = vec3Sub(toWorldPos, fromWorld);
  const dist = vec3Length(phys);
  const resolvedRefWorld = refWorld ?? {
    x: (fromWorld.x + toWorldPos.x) * 0.5,
    y: (fromWorld.y + toWorldPos.y) * 0.5,
    z: (fromWorld.z + toWorldPos.z) * 0.5,
  };
  const span = calcSegmentsAcross(resolvedRefWorld, fromWorld, toWorldPos);
  // DSP expresses vertical sorter clearance in 0.2 m elevation steps.
  const levels = Math.abs(Math.fround((toPos.z - fromPos.z) * LAYER_METRES)) / 0.2;

  const issues: (
    | typeof DiagnosticCode.SORTER_TOO_CLOSE
    | typeof DiagnosticCode.SORTER_TOO_FAR
    | typeof DiagnosticCode.SORTER_TOO_SKEW
    | typeof DiagnosticCode.SORTER_BURIED
  )[] = [];

  if (dist > maxDist || span > maxSpan) {
    issues.push(DiagnosticCode.SORTER_TOO_FAR);
  } else if (dist < minDist || Math.hypot(span, levels) < minSpan) {
    issues.push(DiagnosticCode.SORTER_TOO_CLOSE);
  }

  const a = sphericalLocalQuatToWorld(fromPos, inRot);
  const b = sphericalLocalQuatToWorld(toPos, outRot);
  if (dist > 1e-8) {
    const line: Vector3 = { x: phys.x / dist, y: phys.y / dist, z: phys.z / dist };
    const dotAB = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
    const fwdA = transformVec3ByQuat({ x: 0, y: 0, z: 1 }, a);
    const fwdB = transformVec3ByQuat({ x: 0, y: 0, z: 1 }, b);
    const dotLineA = line.x * fwdA.x + line.y * fwdA.y + line.z * fwdA.z;
    const dotLineB = line.x * fwdB.x + line.y * fwdB.y + line.z * fwdB.z;
    // DSP skew limits: cos(15°) = 0.96592583 between endpoint rotations,
    // cos(24°) = 0.91354546 between each endpoint forward axis and the sorter span line.
    if (
      Math.abs(dotAB) < 0.96592583 ||
      Math.abs(dotLineA) < 0.91354546 ||
      Math.abs(dotLineB) < 0.91354546
    ) {
      issues.push(DiagnosticCode.SORTER_TOO_SKEW);
    }
  }

  // Native DSP BuildTool_BlueprintPaste MayBeBuried check: both endpoint top normals fall below
  // realRadius - 0.1 (199.9 m). Under exchangeRotation(q) = (-qx, -qz, -qy, qw), Unity local up.y
  // is 1 - 2 * (qx^2 + qy^2), aligned with the planet radial normal by sphericalLocalQuatToWorld.
  const rIn = SURFACE_RADIUS + fromPos.z * LAYER_METRES;
  const rOut = SURFACE_RADIUS + toPos.z * LAYER_METRES;
  const upInY = 1 - 2 * (inRot.x * inRot.x + inRot.y * inRot.y);
  const upOutY = 1 - 2 * (outRot.x * outRot.x + outRot.y * outRot.y);
  if (
    rIn * rIn + 2 * rIn * upInY + 1 < BURIED_LIMIT_SQ &&
    rOut * rOut + 2 * rOut * upOutY + 1 < BURIED_LIMIT_SQ
  ) {
    issues.push(DiagnosticCode.SORTER_BURIED);
  }

  return issues;
}

export { toWorld, vec3DistanceSq, vec3LengthSq, vec3Sub };
