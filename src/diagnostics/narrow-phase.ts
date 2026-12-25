/**
 * Narrow-phase collision primitives and geometric alignment checks matching Unity PhysX and
 * DSP's `BuildTool_BlueprintPaste` placement rules.
 *
 * Key geometric fidelity details:
 * - Closed-set SAT & Sphere-vs-OBB (`obbIntersectsObb`, `sphereIntersectsObb`): Uses strict
 *   `|t| > ra + rb` separation (touching faces/edges count as overlapping, matching PhysX
 *   `OverlapBox` / `OverlapSphere`), plus zero-allocation `deltaCx` / `deltaSx` parameters
 *   to model East-West planetary latitude compression without re-building cached OBBs.
 * - Dynamic sorter OBBs (`buildBuildingObbs`): Stretches each sorter's collider along its
 *   endpoint span (`span * 0.5 - 0.5`), extends each non-slot end by `0.35 m`, and orients
 *   the frame with a Unity-compatible `LookRotation(forward, avgUp)` preserving roll.
 * - Port approach corridors (`ownsBeltPortApproachPose`, `matchBeltToFacilityPort`): Distinguishes
 *   legitimate belt-port entry/exit and exterior 90-degree elbows (`along > 0.35 m`) from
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
  exchangeRotation,
  GRID_METRES,
  type Quaternion,
  quatMultiply,
  quatNormalize,
  toGrid,
  toMetres,
  toWorld,
  transformVec3ByQuat,
  type Vector3,
  vec3Add,
  vec3DistanceSq,
  vec3LengthSq,
  vec3Sub,
  yawQuaternion,
} from "../math/vec3.js";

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
const PORT_APPROACH_MAX_LATERAL_M_SQ = 0.23 * 0.23;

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

function resolveSorterUpVector(inRot?: Quaternion, outRot?: Quaternion): Vector3 {
  if (inRot === undefined && outRot === undefined) {
    return { x: 0, y: 1, z: 0 };
  }
  const a = inRot !== undefined ? exchangeRotation(inRot) : IDENTITY_QUAT;
  const b = outRot !== undefined ? exchangeRotation(outRot) : a;
  const upA = transformVec3ByQuat({ x: 0, y: 1, z: 0 }, a);
  const upB = transformVec3ByQuat({ x: 0, y: 1, z: 0 }, b);
  const ux = upA.x + upB.x;
  const uy = upA.y + upB.y;
  const uz = upA.z + upB.z;
  const len = Math.hypot(ux, uy, uz);
  if (len <= 1e-6) {
    return { x: 0, y: 1, z: 0 };
  }
  return { x: ux / len, y: uy / len, z: uz / len };
}

/**
 * Extracts world-metre OBBs for a building given explicit pose, sorter endpoint slot flags,
 * optional sorter endpoint rotations (factory frame), and optional East-West compression `scaleX`.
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
  scaleX = 1,
): readonly ObbBox[] {
  if (kindCode === KIND_CODE.ConveyorBelt) {
    return [];
  }

  if (kindCode === KIND_CODE.Sorter) {
    const rawStart = toMetres(pos);
    const rawEnd = toMetres(endPos);
    const start: Vector3 =
      scaleX === 1 ? rawStart : { x: rawStart.x * scaleX, y: rawStart.y, z: rawStart.z };
    const end: Vector3 = scaleX === 1 ? rawEnd : { x: rawEnd.x * scaleX, y: rawEnd.y, z: rawEnd.z };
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
    const up = resolveSorterUpVector(inRot, outRot);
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
      out.push({
        cx: origin.x + rotatedOffset.x,
        cy: origin.y + rotatedOffset.y,
        cz: origin.z + rotatedOffset.z,
        ex: c.ext.x,
        ey: c.ext.y,
        ez,
        qx: q.x,
        qy: q.y,
        qz: q.z,
        qw: q.w,
      });
    }
    return out;
  }

  const rawOrigin = toMetres(pos);
  const origin: Vector3 =
    scaleX === 1 ? rawOrigin : { x: rawOrigin.x * scaleX, y: rawOrigin.y, z: rawOrigin.z };
  const rot = yawQuaternion(yaw);
  const colliders = getBuildCollidersForSlot(itemId, kindCode, variant);
  const out: ObbBox[] = new Array(colliders.length);
  for (let i = 0; i < colliders.length; i += 1) {
    const c = colliders[i]!;
    const offset = transformVec3ByQuat(c.pos, rot);
    const q = quatNormalize(quatMultiply(rot, c.q));
    out[i] = {
      cx: origin.x + offset.x,
      cy: origin.y + offset.y,
      cz: origin.z + offset.z,
      ex: c.ext.x,
      ey: c.ext.y,
      ez: c.ext.z,
      qx: q.x,
      qy: q.y,
      qz: q.z,
      qw: q.w,
    };
  }
  return out;
}

/** Extracts world-metre OBBs for an existing slot in `store`, optionally compressed in East-West X. */
export function buildBuildingObbsForSlot(
  store: FactoryStore,
  slot: number,
  scaleX = 1,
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
    scaleX,
  );
}

/** Computes tight world-metre AABB enclosing `obb`. */
export function obbToAabb(obb: ObbBox): Aabb3 {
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
 * Optional `deltaCx` shifts `b.cx - a.cx` along world X without allocating new OBBs (used for East-West latitude compression).
 */
export function obbIntersectsObb(a: ObbBox, b: ObbBox, deltaCx = 0): boolean {
  // Basis A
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

  const a00 = 1 - ayy - azz;
  const a01 = axy + awz;
  const a02 = axz - awy;
  const a10 = axy - awz;
  const a11 = 1 - axx - azz;
  const a12 = ayz + awx;
  const a20 = axz + awy;
  const a21 = ayz - awx;
  const a22 = 1 - axx - ayy;

  // Basis B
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

  const b00 = 1 - byy - bzz;
  const b01 = bxy + bwz;
  const b02 = bxz - bwy;
  const b10 = bxy - bwz;
  const b11 = 1 - bxx - bzz;
  const b12 = byz + bwx;
  const b20 = bxz + bwy;
  const b21 = byz - bwx;
  const b22 = 1 - bxx - byy;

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
 * Optional `deltaSx` shifts `sx - obb.cx` along world X (used for East-West latitude compression).
 */
export function sphereIntersectsObb(
  sx: number,
  sy: number,
  sz: number,
  radius: number,
  obb: ObbBox,
  deltaSx = 0,
): boolean {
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

  const ax0 = 1 - yy - zz;
  const ax1 = xy + wz;
  const ax2 = xz - wy;
  const ay0 = xy - wz;
  const ay1 = 1 - xx - zz;
  const ay2 = yz + wx;
  const az0 = xz + wy;
  const az1 = yz - wx;
  const az2 = 1 - xx - yy;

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

/** Returns world-metre port poses for a building (`index`, `posMetres`, `forwardMetres`, `gridPos`). */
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
  const hostM = toMetres(pos);
  const rot = yawQuaternion(yaw);
  const out = [];
  for (let i = 0; i < portSpecs.length; i += 1) {
    const p = portSpecs[i]!;
    const rotatedOffset = transformVec3ByQuat(p.position, rot);
    const posMetres = vec3Add(hostM, rotatedOffset);
    const forwardMetres = transformVec3ByQuat(p.forward, rot);
    const gridPos = vec3Add(pos, toGrid(rotatedOffset));
    out.push({ index: i, posMetres, forwardMetres, gridPos });
  }
  return out;
}

/** Returns world-grid sorter slot poses and Core-XY outward normals for a facility. */
export function getSlotPosesWorld(
  itemId: number,
  pos: Vector3,
  yaw: number,
): readonly {
  readonly index: number;
  readonly gridPos: Vector3;
  readonly outwardNormal: Vector3;
}[] {
  const slotSpecs = BUILDING_SPECS[itemId as BuildingItemId].slotPoses;
  if (slotSpecs.length === 0) return [];
  const rot = yawQuaternion(yaw);
  const out = [];
  for (let i = 0; i < slotSpecs.length; i += 1) {
    const s = slotSpecs[i]!;
    const fwd = transformVec3ByQuat({ x: 0, y: 0, z: 1 }, quatMultiply(rot, s.rotation));
    const nLen = Math.hypot(fwd.x, fwd.z) || 1;
    out.push({
      index: i,
      gridPos: vec3Add(pos, toGrid(transformVec3ByQuat(s.position, rot))),
      outwardNormal: { x: fwd.x / nLen, y: fwd.z / nLen, z: 0 },
    });
  }
  return out;
}

/** Checks whether `beltSlot` (or its immediate upstream/downstream neighbor) matches an aligned port approach on `hostSlot`. */
export function ownsBeltPortApproachPose(
  hostItemId: number,
  hostKindCode: number,
  hostVariant: number,
  hostPos: Vector3,
  hostYaw: number,
  beltPos: Vector3,
  connectedPortIndices?: readonly number[],
): boolean {
  const ports = getPortPosesWorld(hostItemId, hostKindCode, hostVariant, hostPos, hostYaw);
  if (ports.length === 0) return false;
  const beltM = toMetres(beltPos);

  for (let i = 0; i < ports.length; i += 1) {
    if (connectedPortIndices !== undefined && !connectedPortIndices.includes(i)) {
      continue;
    }
    const p = ports[i]!;
    const ox = beltM.x - p.posMetres.x;
    const oy = beltM.y - p.posMetres.y;
    const oz = beltM.z - p.posMetres.z;
    const fx = p.forwardMetres.x;
    const fz = p.forwardMetres.z;
    const fLen = Math.hypot(fx, fz);
    if (fLen <= 1e-6) continue;
    const nx = fx / fLen;
    const nz = fz / fLen;
    const along = ox * nx + oz * nz;
    const lx = ox - nx * along;
    const lz = oz - nz * along;
    const latSq = lx * lx + oy * oy + lz * lz;
    if (
      along >= PORT_APPROACH_MIN_ALONG_M &&
      along <= PORT_APPROACH_MAX_ALONG_M &&
      latSq <= PORT_APPROACH_MAX_LATERAL_M_SQ
    ) {
      return true;
    }
  }
  return false;
}

/** Checks whether a candidate belt aligns with a facility port corridor, reporting port index and direction conflict. */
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
  const ports = getPortPosesWorld(hostItemId, hostKindCode, hostVariant, hostPos, hostYaw);
  if (ports.length === 0) return null;
  const beltM = toMetres(beltPos);

  for (let i = 0; i < ports.length; i += 1) {
    const p = ports[i]!;
    const ox = beltM.x - p.posMetres.x;
    const oy = beltM.y - p.posMetres.y;
    const oz = beltM.z - p.posMetres.z;
    const fx = p.forwardMetres.x;
    const fy = p.forwardMetres.y;
    const fz = p.forwardMetres.z;
    const along = ox * fx + oy * fy + oz * fz;
    const lx = ox - fx * along;
    const ly = oy - fy * along;
    const lz = oz - fz * along;
    const latSq = lx * lx + ly * ly + lz * lz;
    if (
      along >= PORT_APPROACH_MIN_ALONG_M &&
      along <= PORT_APPROACH_MAX_ALONG_M &&
      latSq <= 0.01 * GRID_METRES * GRID_METRES
    ) {
      const outAligned =
        beltDirWorld === null ||
        Math.abs(beltDirWorld.x * fx + beltDirWorld.y * fy + beltDirWorld.z * fz) >=
          PORT_APPROACH_MIN_FORWARD;
      const inAligned =
        beltInDirWorld !== null &&
        Math.abs(beltInDirWorld.x * fx + beltInDirWorld.y * fy + beltInDirWorld.z * fz) >=
          PORT_APPROACH_MIN_FORWARD;
      // An exterior elbow node outside the port mouth (`along > 0.35m`) whose incoming segment
      // exits straight along the port axis is a valid 90-degree turn after the port.
      const directionConflict = !outAligned && !(along > 0.35 && inAligned);
      return { portIndex: i, directionConflict };
    }
  }
  return null;
}

const BURIED_LIMIT_SQ = 199.9 * 199.9;

/** Validates DSP sorter length, span, skew, and ground-burial constraints (with optional East-West `scaleX`). Returns error codes. */
export function checkSorterGeometry(
  fromPos: Vector3,
  toPos: Vector3,
  inRot: Quaternion,
  outRot: Quaternion,
  inIsBelt: boolean,
  inIsSlot: boolean,
  outIsBelt: boolean,
  outIsSlot: boolean,
  scaleX = 1,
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

  const dx = toPos.x - fromPos.x;
  const dy = toPos.y - fromPos.y;
  const dz = toPos.z - fromPos.z;
  const rawPhys = toMetres({ x: dx, y: dy, z: dz });
  const phys: Vector3 =
    scaleX === 1 ? rawPhys : { x: rawPhys.x * scaleX, y: rawPhys.y, z: rawPhys.z };
  const dist = Math.hypot(phys.x, phys.y, phys.z);
  const span = Math.hypot(dx, dy);
  const levels = Math.abs(phys.y) / 0.2;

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

  const a = exchangeRotation(inRot);
  const b = exchangeRotation(outRot);
  if (dist > 1e-8) {
    const line: Vector3 = { x: phys.x / dist, y: phys.y / dist, z: phys.z / dist };
    const dotAB = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
    const fwdA = transformVec3ByQuat({ x: 0, y: 0, z: 1 }, a);
    const fwdB = transformVec3ByQuat({ x: 0, y: 0, z: 1 }, b);
    const dotLineA = line.x * fwdA.x + line.y * fwdA.y + line.z * fwdA.z;
    const dotLineB = line.x * fwdB.x + line.y * fwdB.y + line.z * fwdB.z;
    if (
      Math.abs(dotAB) < 0.96592583 ||
      Math.abs(dotLineA) < 0.91354546 ||
      Math.abs(dotLineB) < 0.91354546
    ) {
      issues.push(DiagnosticCode.SORTER_TOO_SKEW);
    }
  }

  // Native DSP BuildTool_BlueprintPaste MayBeBuried check: both endpoint top normals fall below realRadius - 0.1.
  const rIn = 200.2 + fromPos.z * 1.3333333;
  const rOut = 200.2 + toPos.z * 1.3333333;
  const upInY = 1 - 2 * (a.x * a.x + a.z * a.z);
  const upOutY = 1 - 2 * (b.x * b.x + b.z * b.z);
  const tipInSq = rIn * rIn + 2 * rIn * upInY + 1;
  const tipOutSq = rOut * rOut + 2 * rOut * upOutY + 1;
  if (tipInSq < BURIED_LIMIT_SQ && tipOutSq < BURIED_LIMIT_SQ) {
    issues.push(DiagnosticCode.SORTER_BURIED);
  }

  return issues;
}

export { toWorld, vec3DistanceSq, vec3LengthSq, vec3Sub };
