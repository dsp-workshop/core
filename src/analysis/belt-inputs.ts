/**
 * DSP conveyor belt merge-input classification (`[backSlot, leftSlot, rightSlot]`) and
 * primary ("main") upstream belt selection.
 *
 * Game-rule fidelity:
 * - Mirrors DSP's `CargoPath` / `PlanetFactory` belt junction heuristics in `float32`:
 *   1. Sorts up to 3 visible upstream belts deterministically by `(x, y, z, tilt, id)` so
 *      tie-breaking never depends on insertion order or swap-remove slot numbers.
 *   2. When an outgoing belt exists, flattens incoming deltas (`0.8 * dot(delta, up)`) against
 *      the local surface normal and classifies back vs. left/right by longitudinal projection
 *      (`<= -cos(45 deg)` for single-input straight-through) or cyclic `atan2` turn angles.
 *   3. When no outgoing belt exists (dead-end belt), resolves back vs. sides using inter-input
 *      angles (`>= 120 deg` T-junction vs. tilt continuity with the center belt).
 */
import type { FactoryStore } from "../engine/factory-store.js";
import {
  toWorld,
  type Vector3,
  vec3Cross,
  vec3Dot,
  vec3LengthSq,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
} from "../math/vec3.js";

function getBeltPos(store: FactoryStore, slot: number): Vector3 {
  return {
    x: store.posX[slot] ?? 0,
    y: store.posY[slot] ?? 0,
    z: store.posZ[slot] ?? 0,
  };
}

function compareBeltsForRouting(store: FactoryStore, a: number, b: number): number {
  const dx = (store.posX[a] ?? 0) - (store.posX[b] ?? 0);
  if (dx !== 0) return dx < 0 ? -1 : 1;
  const dy = (store.posY[a] ?? 0) - (store.posY[b] ?? 0);
  if (dy !== 0) return dy < 0 ? -1 : 1;
  const dz = (store.posZ[a] ?? 0) - (store.posZ[b] ?? 0);
  if (dz !== 0) return dz < 0 ? -1 : 1;
  const dt = (store.tilt[a] ?? 0) - (store.tilt[b] ?? 0);
  if (dt !== 0) return dt < 0 ? -1 : 1;
  return (store.buildingId[a] ?? 0) - (store.buildingId[b] ?? 0);
}

function flattenBeltDelta(delta: Vector3, up: Vector3): Vector3 {
  // 0.8 damping preserves gentle ramp elevation while projecting deltas mostly onto the tangent plane.
  const scale = Math.fround(0.8 * vec3Dot(delta, up));
  return vec3Normalize(vec3Sub(delta, vec3Scale(up, scale)));
}

function turnAngle(side: number, along: number): number {
  const angle = Math.fround(Math.atan2(side, along));
  return angle < 0 ? Math.fround(angle + Math.fround(Math.PI * 2)) : angle;
}

function angleBetweenDegrees(first: Vector3, second: Vector3): number {
  const denom = Math.fround(Math.sqrt(vec3LengthSq(first) * vec3LengthSq(second)));
  if (denom < 1e-15) return 0;
  const ratio = Math.max(-1, Math.min(1, Math.fround(vec3Dot(first, second) / denom)));
  return Math.fround(Math.fround(Math.acos(ratio)) * Math.fround(180 / Math.PI));
}

function withSide(back: number, side: number, sign: number): readonly [number, number, number] {
  return sign > 0 ? [back, -1, side] : [back, side, -1];
}

function assignThreeSides(
  back: number,
  backDelta: Vector3,
  a: number,
  aDelta: Vector3,
  b: number,
  bDelta: Vector3,
  up: Vector3,
): readonly [number, number, number] {
  const lateral = vec3Cross(up, vec3Scale(vec3Normalize(backDelta), -1));
  return vec3Dot(lateral, vec3Normalize(aDelta)) < vec3Dot(lateral, vec3Normalize(bDelta))
    ? [back, a, b]
    : [back, b, a];
}

/**
 * Classifies up to 3 visible upstream conveyor belts into `[backSlot, leftSlot, rightSlot]`.
 */
export function classifyBeltInputs(
  store: FactoryStore,
  beltSlot: number,
  includesSlot?: (slot: number) => boolean,
): readonly [number, number, number] {
  const sIdx = store.sparseIndex[beltSlot] ?? -1;
  if (sIdx < 0) {
    return [-1, -1, -1];
  }
  const bp = store.beltPool;
  const count = bp.inBeltCount[sIdx] ?? 0;
  if (count === 0) {
    return [-1, -1, -1];
  }

  const base3 = sIdx * 3;
  let first = -1;
  let second = -1;
  let third = -1;

  for (let i = 0; i < count; i += 1) {
    const upstream = bp.inBeltSlots[base3 + i] ?? -1;
    if (upstream < 0 || (includesSlot !== undefined && !includesSlot(upstream))) continue;
    if (first < 0 || compareBeltsForRouting(store, upstream, first) < 0) {
      third = second;
      second = first;
      first = upstream;
    } else if (second < 0 || compareBeltsForRouting(store, upstream, second) < 0) {
      third = second;
      second = upstream;
    } else {
      third = upstream;
    }
  }

  if (first < 0) {
    return [-1, -1, -1];
  }

  const center = toWorld(getBeltPos(store, beltSlot));
  const up = vec3Normalize(center);
  let a = vec3Sub(toWorld(getBeltPos(store, first)), center);
  let b = second >= 0 ? vec3Sub(toWorld(getBeltPos(store, second)), center) : { x: 0, y: 0, z: 0 };
  let c = third >= 0 ? vec3Sub(toWorld(getBeltPos(store, third)), center) : { x: 0, y: 0, z: 0 };

  const rawOutSlot = store.beltOutSlot[beltSlot] ?? -1;
  const outSlot =
    rawOutSlot >= 0 && (includesSlot === undefined || includesSlot(rawOutSlot)) ? rawOutSlot : -1;
  if (outSlot >= 0) {
    const forward = flattenBeltDelta(vec3Sub(toWorld(getBeltPos(store, outSlot)), center), up);
    const lateral = vec3Cross(up, forward);
    a = flattenBeltDelta(a, up);
    const sideA = vec3Dot(lateral, a);
    const alongA = vec3Dot(forward, a);
    if (second < 0) {
      return alongA <= Math.fround(-0.70710677) ? [first, -1, -1] : withSide(-1, first, sideA);
    }

    b = flattenBeltDelta(b, up);
    const sideB = vec3Dot(lateral, b);
    const alongB = vec3Dot(forward, b);
    if (third < 0) {
      // along > -0.5 excludes inputs angled >= 120° behind (cos 120° = -0.5), treating opposing sides as a Y-junction.
      if (Math.fround(sideA * sideB) <= Math.fround(-0.001) && Math.min(alongA, alongB) > -0.5) {
        return sideA > 0 ? [-1, second, first] : [-1, first, second];
      }
      return alongA < alongB ? withSide(first, second, sideB) : withSide(second, first, sideA);
    }

    c = flattenBeltDelta(c, up);
    const angleA = turnAngle(sideA, alongA);
    const angleB = turnAngle(sideB, alongB);
    const angleC = turnAngle(vec3Dot(lateral, c), vec3Dot(forward, c));
    if (angleA <= angleB && angleA <= angleC) {
      return angleB > angleC ? [third, second, first] : [second, third, first];
    }
    if (angleB <= angleA && angleB <= angleC) {
      return angleA > angleC ? [third, first, second] : [first, third, second];
    }
    return angleA > angleB ? [second, first, third] : [first, second, third];
  }

  if (second < 0) {
    return [first, -1, -1];
  }
  const angleAB = angleBetweenDegrees(a, b);
  if (third < 0) {
    if (angleAB >= 120) {
      return [-1, second, first];
    }
    const beltTilt = store.tilt[beltSlot] ?? 0;
    const firstIsBack =
      Math.abs((store.tilt[first] ?? 0) - beltTilt) <
      Math.abs((store.tilt[second] ?? 0) - beltTilt);
    return firstIsBack
      ? withSide(
          first,
          second,
          vec3Dot(vec3Cross(up, vec3Scale(vec3Normalize(a), -1)), vec3Normalize(b)),
        )
      : withSide(
          second,
          first,
          vec3Dot(vec3Cross(up, vec3Scale(vec3Normalize(b), -1)), vec3Normalize(a)),
        );
  }

  const angleAC = angleBetweenDegrees(a, c);
  const angleBC = angleBetweenDegrees(b, c);
  if (angleAB >= angleAC && angleAB >= angleBC) {
    return assignThreeSides(third, c, first, a, second, b, up);
  }
  if (angleBC >= angleAC && angleBC >= angleAB) {
    return assignThreeSides(first, a, second, b, third, c, up);
  }
  return assignThreeSides(second, b, first, a, third, c, up);
}

/**
 * Resolves the primary upstream belt slot using DSP routing heuristics.
 * Intentionally returns `-1` for symmetric Y-junctions (`back === -1` with both `left` and `right`
 * present), which `belt-path`, `belt-overlap`, and `reverseBeltChain` rely on to treat neither branch as primary.
 */
export function resolveMainInputSlot(
  store: FactoryStore,
  beltSlot: number,
  includesSlot?: (slot: number) => boolean,
): number {
  const [back, left, right] = classifyBeltInputs(store, beltSlot, includesSlot);
  return back >= 0 ? back : left < 0 ? right : right < 0 ? left : -1;
}
