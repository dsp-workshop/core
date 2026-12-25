/**
 * Native DSP conveyor belt centerline Bezier solver and discrete cargo-step sampler.
 *
 * Design intent:
 * - Matches DSP's `CargoPath` geometry in `float32`: builds a primary cubic Bezier arc
 *   (`createBaseArc`) spanning midpoints to the main input and output belts, plus a secondary
 *   T-junction extension arc (`createExtensionArc`) whenever a belt merges into the side of a
 *   downstream belt whose own main input is a different belt (`hasExtension`).
 * - Lazy step materialization: `ConveyorBeltPath.steps` computes per-tick `Pose` frames
 *   (tangent frame + interpolated roll around `+Z`) on first access and caches the frozen array,
 *   so callers inspecting only `curves` or `stepCount` pay zero per-step quaternion cost.
 * - Dual-layer caching (`VIEW_BELT_PATH_CACHE` WeakMap): Fast-hits on `store.stateVersion`
 *   when idle, and falls back to exact structural `BeltShape` comparison (`shapesEqual`) after
 *   unrelated edits elsewhere in the factory so unchanged belt segments keep their cached path.
 */
import type { ConveyorBelt, ConveyorBeltPath } from "../contracts.js";
import {
  BuildingKind,
  type FactoryStore,
  KIND_CODE,
  slotOf,
  subscribeCommit,
} from "../engine/factory-store.js";
import type { FactoryViewBinding } from "../engine/view.js";
import { getBuildingHandleBySlot, requireLiveHandleInfo } from "../facade/read.js";
import { computePlanetaryBearingYaw } from "../math/planet.js";
import {
  type CubicBezier3,
  DEGREES_PER_RADIAN_F32,
  GRID_ANGLE,
  LAYER_METRES,
  type Pose,
  type Quaternion,
  quatFromAxisAngle,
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
  vec3Scale,
  vec3Sub,
} from "../math/vec3.js";
import { resolveMainInputSlot } from "./belt-inputs.js";

const TICK_STEP_F32 = Math.fround(0.06);
const TICK_BIAS_F32 = Math.fround(0.3);
const FACTOR_BASE_F32 = Math.fround(0.55192);
const FACTOR_MAX_F32 = Math.fround(0.66667);
const FACTOR_SPAN_F32 = Math.fround(FACTOR_MAX_F32 - FACTOR_BASE_F32);

interface ArcData {
  readonly center: Vector3;
  readonly start: Vector3;
  readonly controlA: Vector3;
  readonly controlB: Vector3;
  readonly end: Vector3;
  readonly midpoint: Vector3;
  readonly tangentTarget: Vector3;
  readonly before: number;
  readonly after: number;
  readonly moving: number;
  readonly length: number;
  readonly centerTilt: number;
  readonly startTilt: number;
  readonly endTilt: number;
}

interface BeltShape {
  readonly posX: number;
  readonly posY: number;
  readonly posZ: number;
  readonly tilt: number;
  readonly yaw: number;
  readonly inSlot: number;
  readonly inX: number;
  readonly inY: number;
  readonly inZ: number;
  readonly inTilt: number;
  readonly outSlot: number;
  readonly outX: number;
  readonly outY: number;
  readonly outZ: number;
  readonly outTilt: number;
  readonly hasExtension: boolean;
  readonly targetInSlot: number;
  readonly targetInX: number;
  readonly targetInY: number;
  readonly targetInZ: number;
  readonly targetInTilt: number;
  readonly targetOutSlot: number;
  readonly targetOutX: number;
  readonly targetOutY: number;
  readonly targetOutZ: number;
  readonly targetOutTilt: number;
}

interface CachedBeltPath {
  readonly shape: BeltShape;
  readonly path: ConveyorBeltPath;
  stateVersion: number;
}

// Per-view cache held via WeakRef + FinalizationRegistry so closed FactoryViews release their maps
// without leaking memory while the underlying FactoryStore stays alive.
const VIEW_BELT_PATH_CACHE = new WeakMap<FactoryViewBinding, Map<number, CachedBeltPath>>();
const STORE_BELT_PATH_CACHES = new WeakMap<
  FactoryStore,
  Set<WeakRef<Map<number, CachedBeltPath>>>
>();
const BELT_PATH_CACHE_CLEANUP_REGISTRY = new FinalizationRegistry<{
  readonly set: Set<WeakRef<Map<number, CachedBeltPath>>>;
  readonly ref: WeakRef<Map<number, CachedBeltPath>>;
}>((token) => {
  token.set.delete(token.ref);
});

function registerBeltPathCache(store: FactoryStore, cache: Map<number, CachedBeltPath>): void {
  let set = STORE_BELT_PATH_CACHES.get(store);
  if (set === undefined) {
    set = new Set();
    STORE_BELT_PATH_CACHES.set(store, set);
    subscribeCommit(store, (_patch, _origin, delta) => {
      const removed = delta.removedIds;
      if (removed.length === 0) return;
      const liveSet = STORE_BELT_PATH_CACHES.get(store);
      if (liveSet === undefined) return;
      for (const ref of liveSet) {
        const map = ref.deref();
        if (map === undefined) {
          liveSet.delete(ref);
          continue;
        }
        for (let i = 0; i < removed.length; i += 1) {
          const id = removed[i]!;
          // Guard with slotOf < 0 so an ID removed and re-added within the same commit stays cached.
          if (slotOf(store, id) < 0) {
            map.delete(id);
          }
        }
      }
    });
  }
  const ref = new WeakRef(cache);
  set.add(ref);
  BELT_PATH_CACHE_CLEANUP_REGISTRY.register(cache, { set, ref });
}

function roundToEven(value: number): number {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (diff < 0.5) return floor === 0 ? 0 : floor;
  if (diff > 0.5) return floor + 1 === 0 ? 0 : floor + 1;
  const even = floor % 2 === 0 ? floor : floor + 1;
  return even === 0 ? 0 : even;
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function toLocal(world: Vector3, referenceLongitude: number): Vector3 {
  const gridWidth = 1000;
  const radius = vec3Length(world);
  if (radius === 0) {
    return {
      x: Math.fround(referenceLongitude),
      y: 0,
      z: Math.fround(-SURFACE_RADIUS / LAYER_METRES),
    };
  }
  let longitude = Math.fround(Math.fround(Math.atan2(world.x, -world.z)) / GRID_ANGLE);
  // Unwrap longitude relative to referenceLongitude to preserve seam continuity across 0 / 1000.
  longitude = Math.fround(
    longitude +
      Math.fround(
        Math.round(Math.fround((referenceLongitude - longitude) / gridWidth)) * gridWidth,
      ),
  );
  const ratio = clamp(Math.fround(world.y / radius), -1, 1);
  return {
    x: longitude,
    y: Math.fround(Math.fround(Math.asin(ratio)) / GRID_ANGLE),
    z: Math.fround(Math.fround(radius - SURFACE_RADIUS) / LAYER_METRES),
  };
}

function toLocalDirection(direction: Vector3, up: Vector3): Vector3 {
  let east = vec3Normalize({ x: Math.fround(-up.z), y: 0, z: up.x });
  if (east.x === 0 && east.y === 0 && east.z === 0) {
    east = { x: 1, y: 0, z: 0 };
  }
  const north = vec3Cross(east, up);
  return vec3Normalize({
    x: vec3Dot(direction, east),
    y: vec3Dot(direction, north),
    z: vec3Dot(direction, up),
  });
}

function angleBetweenDegrees(first: Vector3, second: Vector3): number {
  const denom = Math.fround(Math.sqrt(vec3LengthSq(first) * vec3LengthSq(second)));
  if (denom < 1e-15) {
    return 0;
  }
  const ratio = clamp(Math.fround(vec3Dot(first, second) / denom), -1, 1);
  return Math.fround(Math.fround(Math.acos(ratio)) * DEGREES_PER_RADIAN_F32);
}

function countTicks(delta: Vector3): number {
  return Math.min(170, roundToEven(Math.fround(vec3Length(delta) / TICK_STEP_F32) - TICK_BIAS_F32));
}

function meanTilt(center: number, neighbor: number): number {
  let delta = (neighbor - center) % 360;
  if (delta > 180) {
    delta -= 360;
  } else if (delta < -180) {
    delta += 360;
  }
  return Math.fround(center + Math.fround(delta * 0.5));
}

function evalBezier(
  start: Vector3,
  controlA: Vector3,
  controlB: Vector3,
  end: Vector3,
  t: number,
): Vector3 {
  const ft = Math.fround(t);
  const s = Math.fround(1 - ft);
  const s2 = Math.fround(s * s);
  const t2 = Math.fround(ft * ft);
  const w0 = Math.fround(s2 * s);
  const w1 = Math.fround(Math.fround(3 * s2) * ft);
  const w2 = Math.fround(Math.fround(3 * s) * t2);
  const w3 = Math.fround(t2 * ft);
  return vec3Add(
    vec3Add(vec3Scale(start, w0), vec3Scale(controlA, w1)),
    vec3Add(vec3Scale(controlB, w2), vec3Scale(end, w3)),
  );
}

function arcPoint(arc: ArcData, offset: number): Vector3 {
  if (arc.moving > 0) {
    return offset >= arc.moving
      ? arc.end
      : evalBezier(
          arc.start,
          arc.controlA,
          arc.controlB,
          arc.end,
          Math.fround((offset + 1) / arc.moving),
        );
  }
  const distance = offset - arc.before;
  if (distance === 0) {
    return arc.midpoint;
  }
  const denom = Math.fround((distance < 0 ? arc.before : arc.after) + 0.5);
  const t = Math.fround(0.5 + Math.fround(Math.fround(distance * 0.5) / denom));
  return evalBezier(arc.start, arc.controlA, arc.controlB, arc.end, t);
}

function arcRoll(arc: ArcData, offset: number): number {
  const distance = offset - arc.before;
  if (distance === 0) {
    return arc.centerTilt;
  }
  const denom = Math.fround((distance < 0 ? arc.before : arc.after) + 0.5);
  const amount = Math.fround(Math.abs(distance) / denom);
  const targetTilt = distance < 0 ? arc.startTilt : arc.endTilt;
  return Math.fround(
    Math.fround(arc.centerTilt * Math.fround(1 - amount)) + Math.fround(targetTilt * amount),
  );
}

function createBaseArc(
  beltPos: Vector3,
  beltTilt: number,
  inputPos: Vector3 | null,
  inputTilt: number | null,
  outputPos: Vector3 | null,
  outputTilt: number | null,
  hasExtension: boolean,
): ArcData {
  const center = toWorld(beltPos);
  const up = vec3Normalize(center);
  let previous = inputPos !== null ? toWorld(inputPos) : center;
  let next = outputPos !== null ? toWorld(outputPos) : center;

  if (inputPos === null) {
    const delta = vec3Sub(center, next);
    previous = vec3Add(center, vec3Sub(delta, vec3Scale(up, vec3Dot(up, delta))));
  }
  if (outputPos === null) {
    const delta = vec3Sub(center, previous);
    next = vec3Add(center, vec3Sub(delta, vec3Scale(up, vec3Dot(up, delta))));
  }

  const angle = angleBetweenDegrees(vec3Sub(previous, center), vec3Sub(next, center));
  const tAngle = clamp(Math.fround(Math.fround(angle - 90) / 90), 0, 1);
  const factor = Math.fround(FACTOR_BASE_F32 + Math.fround(FACTOR_SPAN_F32 * tAngle));
  const start = vec3Scale(vec3Add(previous, center), 0.5);
  const end = vec3Scale(vec3Add(next, center), 0.5);
  const invFactor = Math.fround(1 - factor);
  const controlA = vec3Add(vec3Scale(start, invFactor), vec3Scale(center, factor));
  const controlB = vec3Add(vec3Scale(end, invFactor), vec3Scale(center, factor));
  const midpoint = vec3Add(
    vec3Add(vec3Scale(start, 0.125), vec3Scale(controlA, 0.375)),
    vec3Add(vec3Scale(controlB, 0.375), vec3Scale(end, 0.125)),
  );
  const before = inputPos === null ? 4 : countTicks(vec3Sub(start, midpoint));
  const after = outputPos === null ? 5 : countTicks(vec3Sub(end, midpoint));
  const length = before + 1 + after;
  const startTilt = meanTilt(beltTilt, inputTilt ?? beltTilt);
  const endTilt = meanTilt(beltTilt, hasExtension ? beltTilt : (outputTilt ?? beltTilt));

  return {
    center,
    start,
    controlA,
    controlB,
    end,
    midpoint,
    tangentTarget: end,
    before,
    after,
    moving: 0,
    length,
    centerTilt: beltTilt,
    startTilt,
    endTilt,
  };
}

function createExtensionArc(
  arc: ArcData,
  outputPos: Vector3,
  outputTilt: number,
  targetInputPos: Vector3 | null,
  targetInputTilt: number | null,
  targetOutputPos: Vector3 | null,
  targetOutputTilt: number | null,
): ArcData | null {
  const downstream = createBaseArc(
    outputPos,
    outputTilt,
    targetInputPos,
    targetInputTilt,
    targetOutputPos,
    targetOutputTilt,
    false,
  );
  const start = arc.end;
  const target = arcPoint(downstream, downstream.before);
  const delta = vec3Sub(target, start);
  const direction = vec3Normalize(delta);
  const magnitude = vec3Length(delta);
  const count = Math.min(170, roundToEven(magnitude / TICK_STEP_F32));
  if (count === 0) {
    return null;
  }

  const moving = Math.max(1, count - 5);
  const stepLen = Math.fround(moving * Math.fround(magnitude / count));
  const end = vec3Add(start, vec3Scale(direction, stepLen));
  const handleLength = Math.fround(vec3Length(vec3Sub(end, start)) / 3);
  const incoming = vec3Normalize(vec3Sub(start, arc.center));
  const controlA = vec3Add(start, vec3Scale(incoming, handleLength));

  const tAfter = arcPoint(downstream, Math.min(downstream.length - 1, downstream.before + 1));
  const tBefore = arcPoint(downstream, Math.max(0, downstream.before - 1));
  const tangent = vec3Normalize(vec3Sub(tAfter, tBefore));
  let lateral = vec3Normalize(vec3Cross(vec3Normalize(target), tangent));
  const downstreamRoll = quatFromAxisAngle(
    tangent.x,
    tangent.y,
    tangent.z,
    Math.fround(outputTilt / DEGREES_PER_RADIAN_F32),
  );
  lateral = transformVec3ByQuat(lateral, downstreamRoll);

  const controlBRaw =
    targetInputPos === null && targetOutputPos === null
      ? vec3Add(controlA, vec3Scale(incoming, handleLength))
      : vec3Add(
          end,
          vec3Scale(
            lateral,
            vec3Dot(vec3Sub(start, end), lateral) < 0 ? -handleLength : handleLength,
          ),
        );

  let normal = vec3Normalize(vec3Cross(vec3Cross(direction, start), direction));
  normal = transformVec3ByQuat(
    normal,
    quatFromAxisAngle(
      direction.x,
      direction.y,
      direction.z,
      Math.fround(arc.endTilt / DEGREES_PER_RADIAN_F32),
    ),
  );
  const weight = Math.fround(1 - Math.abs(vec3Dot(normal, vec3Normalize(start))));
  const projected = vec3Add(
    start,
    vec3Scale(direction, vec3Dot(direction, vec3Sub(controlBRaw, start))),
  );
  const controlB = vec3Add(
    vec3Scale(controlBRaw, Math.fround(1 - weight)),
    vec3Scale(projected, weight),
  );

  return {
    center: { x: 0, y: 0, z: 0 },
    start,
    controlA,
    controlB,
    end,
    midpoint: { x: 0, y: 0, z: 0 },
    tangentTarget: target,
    before: 0,
    after: 0,
    moving,
    length: moving + 5,
    centerTilt: 0,
    startTilt: 0,
    endTilt: 0,
  };
}

function rotationMatrixToQuat(right: Vector3, localUp: Vector3, forward: Vector3): Quaternion {
  const m11 = right.x;
  const m12 = right.y;
  const m13 = right.z;
  const m21 = localUp.x;
  const m22 = localUp.y;
  const m23 = localUp.z;
  const m31 = forward.x;
  const m32 = forward.y;
  const m33 = forward.z;
  const trace = Math.fround(Math.fround(m11 + m22) + m33);
  if (trace > 0) {
    const s = Math.fround(Math.sqrt(Math.fround(trace + 1)));
    const inv = Math.fround(0.5 / s);
    return {
      x: Math.fround(Math.fround(m23 - m32) * inv),
      y: Math.fround(Math.fround(m31 - m13) * inv),
      z: Math.fround(Math.fround(m12 - m21) * inv),
      w: Math.fround(s * 0.5),
    };
  }
  if (m11 >= m22 && m11 >= m33) {
    const s = Math.fround(Math.sqrt(Math.fround(Math.fround(1 + m11) - m22) - m33));
    const inv = Math.fround(0.5 / s);
    return {
      x: Math.fround(0.5 * s),
      y: Math.fround(Math.fround(m12 + m21) * inv),
      z: Math.fround(Math.fround(m13 + m31) * inv),
      w: Math.fround(Math.fround(m23 - m32) * inv),
    };
  }
  if (m22 > m33) {
    const s = Math.fround(Math.sqrt(Math.fround(Math.fround(1 + m22) - m11) - m33));
    const inv = Math.fround(0.5 / s);
    return {
      x: Math.fround(Math.fround(m21 + m12) * inv),
      y: Math.fround(0.5 * s),
      z: Math.fround(Math.fround(m32 + m23) * inv),
      w: Math.fround(Math.fround(m31 - m13) * inv),
    };
  }
  const s = Math.fround(Math.sqrt(Math.fround(Math.fround(1 + m33) - m11) - m22));
  const inv = Math.fround(0.5 / s);
  return {
    x: Math.fround(Math.fround(m31 + m13) * inv),
    y: Math.fround(Math.fround(m32 + m23) * inv),
    z: Math.fround(0.5 * s),
    w: Math.fround(Math.fround(m12 - m21) * inv),
  };
}

function projectSample(
  arc: ArcData,
  referenceLongitude: number,
  yaw: number,
  offset: number,
  earlier: Vector3,
  point: Vector3,
  later: Vector3,
): Pose {
  const up = vec3Normalize(point);
  const local = toLocal(point, referenceLongitude);
  let forward = toLocalDirection(vec3Sub(later, earlier), up);
  let localUp: Vector3 = { x: 0, y: 0, z: 1 };
  if (vec3LengthSq(forward) < 0.5) {
    const angle = Math.fround(yaw / DEGREES_PER_RADIAN_F32);
    forward = { x: Math.fround(Math.sin(angle)), y: Math.fround(Math.cos(angle)), z: 0 };
  }
  let right = vec3Normalize(vec3Cross(localUp, forward));
  if (right.x === 0 && right.y === 0 && right.z === 0) {
    right = { x: 1, y: 0, z: 0 };
  }
  localUp = vec3Cross(forward, right);
  const rotation = rotationMatrixToQuat(right, localUp, forward);
  const roll = offset < arc.length ? arcRoll(arc, offset) : arc.endTilt;
  // In local right-handed (East, North, Up), col0 (`right`) points left of forward; negating roll
  // rotates localUp (+Y) toward left (+col0) for positive tilt, matching DSP BuildTool_Path._tiltBeltsLeft.
  const rollQuat = quatFromAxisAngle(0, 0, 1, Math.fround(-roll / DEGREES_PER_RADIAN_F32));
  return Object.freeze({
    position: Object.freeze(local),
    rotation: Object.freeze(quatNormalize(quatMultiply(rotation, rollQuat))),
  });
}

function toCurve(arc: ArcData, referenceLongitude: number): CubicBezier3 {
  return Object.freeze({
    p0: Object.freeze(toLocal(arc.start, referenceLongitude)),
    p1: Object.freeze(toLocal(arc.controlA, referenceLongitude)),
    p2: Object.freeze(toLocal(arc.controlB, referenceLongitude)),
    p3: Object.freeze(toLocal(arc.end, referenceLongitude)),
  });
}

function readSlotPos(store: FactoryStore, slot: number): Vector3 {
  return {
    x: store.posX[slot] ?? 0,
    y: store.posY[slot] ?? 0,
    z: store.posZ[slot] ?? 0,
  };
}

function deriveBeltYawIfMissing(
  store: FactoryStore,
  beltSlot: number,
  inSlot: number,
  outSlot: number,
): number {
  const bx = store.posX[beltSlot] ?? 0;
  const by = store.posY[beltSlot] ?? 0;
  let bearing: number | null = null;
  if (outSlot >= 0) {
    bearing = computePlanetaryBearingYaw(
      bx,
      by,
      store.posX[outSlot] ?? 0,
      store.posY[outSlot] ?? 0,
    );
  } else if (inSlot >= 0) {
    bearing = computePlanetaryBearingYaw(store.posX[inSlot] ?? 0, store.posY[inSlot] ?? 0, bx, by);
  }
  return bearing !== null ? Math.fround(bearing) : (store.yaw[beltSlot] ?? 0);
}

function readBeltShape(viewBinding: FactoryViewBinding, beltSlot: number): BeltShape {
  const store = viewBinding.store;
  const includesFn = viewBinding.isFiltered
    ? (s: number) => viewBinding.includesSlot(s)
    : undefined;

  const inSlot = resolveMainInputSlot(store, beltSlot, includesFn);
  const rawOutSlot = store.beltOutSlot[beltSlot] ?? -1;
  const outSlot =
    rawOutSlot >= 0 && (includesFn === undefined || includesFn(rawOutSlot)) ? rawOutSlot : -1;
  const targetInSlot = outSlot >= 0 ? resolveMainInputSlot(store, outSlot, includesFn) : -1;
  const hasExtension = outSlot >= 0 && targetInSlot !== beltSlot;
  const rawTargetOut = hasExtension && outSlot >= 0 ? (store.beltOutSlot[outSlot] ?? -1) : -1;
  const targetOutSlot =
    rawTargetOut >= 0 && (includesFn === undefined || includesFn(rawTargetOut)) ? rawTargetOut : -1;

  const storedYaw = store.yaw[beltSlot] ?? 0;
  const yaw =
    outSlot >= 0 || inSlot >= 0
      ? deriveBeltYawIfMissing(store, beltSlot, inSlot, outSlot)
      : storedYaw;

  return {
    posX: store.posX[beltSlot] ?? 0,
    posY: store.posY[beltSlot] ?? 0,
    posZ: store.posZ[beltSlot] ?? 0,
    tilt: store.tilt[beltSlot] ?? 0,
    yaw,
    inSlot,
    inX: inSlot >= 0 ? (store.posX[inSlot] ?? 0) : 0,
    inY: inSlot >= 0 ? (store.posY[inSlot] ?? 0) : 0,
    inZ: inSlot >= 0 ? (store.posZ[inSlot] ?? 0) : 0,
    inTilt: inSlot >= 0 ? (store.tilt[inSlot] ?? 0) : 0,
    outSlot,
    outX: outSlot >= 0 ? (store.posX[outSlot] ?? 0) : 0,
    outY: outSlot >= 0 ? (store.posY[outSlot] ?? 0) : 0,
    outZ: outSlot >= 0 ? (store.posZ[outSlot] ?? 0) : 0,
    outTilt: outSlot >= 0 ? (store.tilt[outSlot] ?? 0) : 0,
    hasExtension,
    targetInSlot: hasExtension ? targetInSlot : -1,
    targetInX: hasExtension && targetInSlot >= 0 ? (store.posX[targetInSlot] ?? 0) : 0,
    targetInY: hasExtension && targetInSlot >= 0 ? (store.posY[targetInSlot] ?? 0) : 0,
    targetInZ: hasExtension && targetInSlot >= 0 ? (store.posZ[targetInSlot] ?? 0) : 0,
    targetInTilt: hasExtension && targetInSlot >= 0 ? (store.tilt[targetInSlot] ?? 0) : 0,
    targetOutSlot: hasExtension ? targetOutSlot : -1,
    targetOutX: hasExtension && targetOutSlot >= 0 ? (store.posX[targetOutSlot] ?? 0) : 0,
    targetOutY: hasExtension && targetOutSlot >= 0 ? (store.posY[targetOutSlot] ?? 0) : 0,
    targetOutZ: hasExtension && targetOutSlot >= 0 ? (store.posZ[targetOutSlot] ?? 0) : 0,
    targetOutTilt: hasExtension && targetOutSlot >= 0 ? (store.tilt[targetOutSlot] ?? 0) : 0,
  };
}

function shapesEqual(a: BeltShape, b: BeltShape): boolean {
  return (
    Object.is(a.posX, b.posX) &&
    Object.is(a.posY, b.posY) &&
    Object.is(a.posZ, b.posZ) &&
    Object.is(a.tilt, b.tilt) &&
    Object.is(a.yaw, b.yaw) &&
    a.inSlot === b.inSlot &&
    Object.is(a.inX, b.inX) &&
    Object.is(a.inY, b.inY) &&
    Object.is(a.inZ, b.inZ) &&
    Object.is(a.inTilt, b.inTilt) &&
    a.outSlot === b.outSlot &&
    Object.is(a.outX, b.outX) &&
    Object.is(a.outY, b.outY) &&
    Object.is(a.outZ, b.outZ) &&
    Object.is(a.outTilt, b.outTilt) &&
    a.hasExtension === b.hasExtension &&
    a.targetInSlot === b.targetInSlot &&
    Object.is(a.targetInX, b.targetInX) &&
    Object.is(a.targetInY, b.targetInY) &&
    Object.is(a.targetInZ, b.targetInZ) &&
    Object.is(a.targetInTilt, b.targetInTilt) &&
    a.targetOutSlot === b.targetOutSlot &&
    Object.is(a.targetOutX, b.targetOutX) &&
    Object.is(a.targetOutY, b.targetOutY) &&
    Object.is(a.targetOutZ, b.targetOutZ) &&
    Object.is(a.targetOutTilt, b.targetOutTilt)
  );
}

function buildBeltPath(
  viewBinding: FactoryViewBinding,
  beltSlot: number,
  shape: BeltShape,
): ConveyorBeltPath {
  const store = viewBinding.store;
  const beltPos = readSlotPos(store, beltSlot);
  const inputPos = shape.inSlot >= 0 ? readSlotPos(store, shape.inSlot) : null;
  const outputPos = shape.outSlot >= 0 ? readSlotPos(store, shape.outSlot) : null;
  const arc = createBaseArc(
    beltPos,
    shape.tilt,
    inputPos,
    inputPos !== null ? shape.inTilt : null,
    outputPos,
    outputPos !== null ? shape.outTilt : null,
    shape.hasExtension,
  );
  const extension =
    shape.hasExtension && outputPos !== null
      ? createExtensionArc(
          arc,
          outputPos,
          shape.outTilt,
          shape.targetInSlot >= 0 ? readSlotPos(store, shape.targetInSlot) : null,
          shape.targetInSlot >= 0 ? shape.targetInTilt : null,
          shape.targetOutSlot >= 0 ? readSlotPos(store, shape.targetOutSlot) : null,
          shape.targetOutSlot >= 0 ? shape.targetOutTilt : null,
        )
      : null;

  const refLon = shape.posX;
  const yaw = shape.yaw;
  const totalSteps = arc.length + (extension !== null ? extension.length : 0);
  const endTangent = extension !== null ? extension.tangentTarget : arc.end;
  const curves =
    extension === null
      ? Object.freeze([toCurve(arc, refLon)])
      : Object.freeze([toCurve(arc, refLon), toCurve(extension, refLon)]);

  const sampleWorldPoint = (index: number): Vector3 =>
    index < arc.length ? arcPoint(arc, index) : arcPoint(extension as ArcData, index - arc.length);

  let stepsCache: readonly Pose[] | undefined;

  return Object.freeze({
    curves,
    pivotIndex: arc.before,
    stepCount: totalSteps,
    get steps(): readonly Pose[] {
      if (stepsCache === undefined) {
        const list: Pose[] = new Array(totalSteps);
        if (totalSteps > 0) {
          let previous = arc.start;
          let current = sampleWorldPoint(0);
          for (let i = 0; i < totalSteps; i += 1) {
            const next = i + 1 < totalSteps ? sampleWorldPoint(i + 1) : endTangent;
            list[i] = projectSample(arc, refLon, yaw, i, previous, current, next);
            previous = current;
            current = next;
          }
        }
        stepsCache = Object.freeze(list);
      }
      return stepsCache;
    },
  });
}

/**
 * Resolves the primary upstream input belt selected by DSP routing rules for `belt` within its
 * owning factory or {@link FactoryView}.
 */
export function resolveMainInputBelt(belt: ConveyorBelt): ConveyorBelt | undefined {
  const { viewBinding, store, slot } = requireLiveHandleInfo(
    belt,
    [BuildingKind.ConveyorBelt],
    "conveyor belt",
  );
  if ((store.kind[slot] ?? 0) !== KIND_CODE.ConveyorBelt) {
    throw new Error("Unexpected kind mismatch for conveyor belt.");
  }
  const inSlot = resolveMainInputSlot(
    store,
    slot,
    viewBinding.isFiltered ? (s) => viewBinding.includesSlot(s) : undefined,
  );
  if (inSlot < 0) {
    return undefined;
  }
  return getBuildingHandleBySlot(viewBinding, inSlot) as ConveyorBelt;
}

/**
 * Resolves and caches the derived DSP centerline curves and cargo steps for `belt` within its
 * owning factory or {@link FactoryView}.
 */
export function resolveBeltPath(belt: ConveyorBelt): ConveyorBeltPath {
  const { viewBinding, store, slot, id } = requireLiveHandleInfo(
    belt,
    [BuildingKind.ConveyorBelt],
    "conveyor belt",
  );
  if ((store.kind[slot] ?? 0) !== KIND_CODE.ConveyorBelt) {
    throw new Error("Unexpected kind mismatch for conveyor belt.");
  }

  let cacheMap = VIEW_BELT_PATH_CACHE.get(viewBinding);
  if (cacheMap === undefined) {
    cacheMap = new Map();
    VIEW_BELT_PATH_CACHE.set(viewBinding, cacheMap);
    registerBeltPathCache(store, cacheMap);
  }

  const existing = cacheMap.get(id);
  if (
    existing !== undefined &&
    store.activeEdit === null &&
    existing.stateVersion === store.stateVersion
  ) {
    return existing.path;
  }

  const shape = readBeltShape(viewBinding, slot);
  if (existing !== undefined && shapesEqual(existing.shape, shape)) {
    if (store.activeEdit === null) {
      existing.stateVersion = store.stateVersion;
    }
    return existing.path;
  }

  const path = buildBeltPath(viewBinding, slot, shape);
  // Store stateVersion: -1 while activeEdit is open so mid-edit results are never served as
  // committed fast-hits after the edit commits or rolls back.
  cacheMap.set(id, {
    shape,
    path,
    stateVersion: store.activeEdit === null ? store.stateVersion : -1,
  });
  return path;
}
