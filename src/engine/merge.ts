/**
 * Planetary placement transform and transactional factory merge (`FactoryDraft.merge`).
 *
 * Design intent:
 * - Planetary placement: Computes `p' = anchor + R(yaw) * (p - origin)` with `x mod 1000`
 *   wraparound, cross-latitude `xScale` pitch rescaling for compatible latitude bands, and
 *   post-transform spherical slot re-snapping for sorters.
 * - Exact cardinal trigonometry: `computeTrigForClockwiseYaw` snaps multiples of 90 degrees
 *   to exact `{0, 1, -1}` sin/cos values to prevent float32 drift on orthogonal blueprint
 *   rotations, while matching DSP's clockwise yaw convention (`rx = dx*cos + dy*sin`,
 *   `ry = dy*cos - dx*sin`).
 * - Self-merge safety: `mergeIntoDraft` snapshots all selected source buildings, internal
 *   stack links, edges, splitter priorities, and station port bindings upfront before mutating
 *   the target store, so `draft.merge(factory)` never reads partially written rows.
 * - Full undoability: Every inserted building, stack link, edge, priority, and port binding
 *   records its symmetric inverse operation on `session.undoOps`, making merges atomic on
 *   throw and O(Δ) reversible via `FactoryHistory`.
 */
import { BUILDING_SPECS, type BuildingItemId } from "../catalog.js";
import type { FactoryMergeOptions } from "../contracts.js";
import {
  clampZoneIndexForY,
  DEGREES_PER_ROW,
  EQUATORIAL_GRIDS,
  EQUATORIAL_ZONE_INDEX,
  isPoleY,
  isTwoZoneTropicCompatible,
  localDirectionToWorld,
  PLANET_ZONES,
  shortestLongitudeDelta,
  sphericalBuildingQuat,
  sphericalLocalQuatToWorld,
  worldQuatToFactoryLocal,
  worldToPlanetGrid,
  wrapLongitude,
} from "../math/planet.js";
import {
  exchangeRotation,
  type Quaternion,
  quatMultiply,
  toWorld,
  transformVec3ByQuat,
  type Vector3,
  validateFiniteAngle,
  validateFiniteVec3,
  vec3Add,
  vec3Dot,
  vec3LengthSq,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
  yawQuaternion,
} from "../math/vec3.js";
import type { EditSession } from "./edit-patch.js";
import { FactoryError, FactoryErrorCode } from "./error.js";
import {
  allocateNextGen,
  type BuildingSnapshot,
  captureBuildingSnapshot,
  collectEdgeIdsForSlot,
  connectEdgeDirect,
  EDGE_KIND,
  type EdgeKind,
  KIND_CODE,
  PORT_DIR,
  restoreBuildingSnapshotAtSlot,
  STATION_PORT_STRIDE,
} from "./factory-store.js";
import type { FactoryViewBinding } from "./view.js";

/** Validated horizontal placement transform derived from {@link FactoryMergeOptions}. */
export interface ResolvedMergeTransform {
  readonly origin: Vector3;
  readonly anchor: Vector3;
  readonly yaw: number;
  readonly isIdentity: boolean;
  readonly hasTranslation: boolean;
  readonly hasRotation: boolean;
  readonly cosYaw: number;
  readonly sinYaw: number;
  readonly localYawQuat: Quaternion;
  /** Longitude scale multiplier for planetary cross-latitude pasting (`1` when unchanged). */
  readonly xScale: number;
  /** Whether source endpoints span a single planetary zone (`true`) or multiple zones (`false`). */
  readonly isSingleZone: boolean;
  /** Source latitude zone range (`0..22`). */
  readonly sourceMinZoneIdx: number;
  readonly sourceMaxZoneIdx: number;
  /** Source primary zone index (`0..22`, largest `areaSegments`, first south to north). */
  readonly sourcePrimaryZoneIdx: number;
  /**
   * `true` when both `origin` and `anchor` sit on the same exact pole (`±250`), so horizontal
   * `yaw` and `(anchor.x - origin.x)` act as a rigid 3D spin around the planet's polar axis.
   */
  readonly isSamePolePivot: boolean;
  /** Effective equatorial longitude shift (grid units) for a same-pole rigid spin (`0` otherwise). */
  readonly poleSpinDeltaX: number;
}

const IDENTITY_TRANSFORM: ResolvedMergeTransform = {
  origin: { x: 0, y: 0, z: 0 },
  anchor: { x: 0, y: 0, z: 0 },
  yaw: 0,
  isIdentity: true,
  hasTranslation: false,
  hasRotation: false,
  cosYaw: 1,
  sinYaw: 0,
  localYawQuat: { x: 0, y: 0, z: 0, w: 1 },
  xScale: 1,
  isSingleZone: true,
  sourceMinZoneIdx: EQUATORIAL_ZONE_INDEX,
  sourceMaxZoneIdx: EQUATORIAL_ZONE_INDEX,
  sourcePrimaryZoneIdx: EQUATORIAL_ZONE_INDEX,
  isSamePolePivot: false,
  poleSpinDeltaX: 0,
};

function computeTrigForClockwiseYaw(yaw: number): { readonly cos: number; readonly sin: number } {
  const norm = ((yaw % 360) + 360) % 360;
  if (norm === 0) return { cos: 1, sin: 0 };
  if (norm === 90) return { cos: 0, sin: 1 };
  if (norm === 180) return { cos: -1, sin: 0 };
  if (norm === 270) return { cos: 0, sin: -1 };
  const rad = (yaw * Math.PI) / 180;
  return { cos: Math.cos(rad), sin: Math.sin(rad) };
}

/** Validates and resolves {@link FactoryMergeOptions} into a reusable rigid transform. */
export function resolveMergeTransform(options?: FactoryMergeOptions): ResolvedMergeTransform {
  if (options === undefined) {
    return IDENTITY_TRANSFORM;
  }
  if (options === null || typeof options !== "object") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Merge options must be an object.");
  }
  const origin =
    options.origin !== undefined
      ? validateFiniteVec3(options.origin, "options.origin")
      : { x: 0, y: 0, z: 0 };
  const anchor =
    options.anchor !== undefined
      ? validateFiniteVec3(options.anchor, "options.anchor")
      : { x: 0, y: 0, z: 0 };
  const yaw = options.yaw !== undefined ? validateFiniteAngle(options.yaw, "options.yaw") : 0;

  const hasRotation = yaw !== 0;
  const hasTranslation = origin.x !== anchor.x || origin.y !== anchor.y || origin.z !== anchor.z;

  if (!hasRotation && !hasTranslation) {
    return IDENTITY_TRANSFORM;
  }

  const isSamePolePivot =
    isPoleY(origin.y) && isPoleY(anchor.y) && Math.sign(origin.y) === Math.sign(anchor.y);
  // Clockwise yaw around the North Pole decreases longitude (`-yaw / 0.36°`); around the South Pole it increases longitude.
  const poleSpinDeltaX = isSamePolePivot
    ? anchor.x - origin.x - Math.sign(anchor.y) * ((yaw * EQUATORIAL_GRIDS) / 360)
    : 0;

  const trig = hasRotation ? computeTrigForClockwiseYaw(yaw) : { cos: 1, sin: 0 };
  // Convert Unity Y-up yaw quaternion into the local factory `(east, north, up)` frame.
  const localYawQuat = hasRotation
    ? exchangeRotation(yawQuaternion(yaw))
    : { x: 0, y: 0, z: 0, w: 1 };

  return {
    origin,
    anchor,
    yaw,
    isIdentity: false,
    hasTranslation,
    hasRotation,
    cosYaw: trig.cos,
    sinYaw: trig.sin,
    localYawQuat,
    xScale: 1,
    isSingleZone: true,
    sourceMinZoneIdx: EQUATORIAL_ZONE_INDEX,
    sourceMaxZoneIdx: EQUATORIAL_ZONE_INDEX,
    sourcePrimaryZoneIdx: EQUATORIAL_ZONE_INDEX,
    isSamePolePivot,
    poleSpinDeltaX,
  };
}

/**
 * Resolves a planetary placement transform for `sourceBinding`, computing source latitude zones
 * and longitude pitch rescaling for single-band cross-latitude or multi-band same-ratio pasting.
 */
export function resolvePlanetMergeTransform(
  sourceBinding: FactoryViewBinding,
  options?: FactoryMergeOptions,
  selectedSlots?: readonly number[],
): ResolvedMergeTransform {
  const base = resolveMergeTransform(options);
  const slots = selectedSlots ?? sourceBinding.collectSlots();
  if (slots.length === 0) {
    return base;
  }
  const source = sourceBinding.store;
  let minZone = PLANET_ZONES.length - 1;
  let maxZone = 0;
  for (let i = 0; i < slots.length; i += 1) {
    const slot = slots[i]!;
    const z1 = clampZoneIndexForY(source.posY[slot] ?? 0);
    if (z1 < minZone) minZone = z1;
    if (z1 > maxZone) maxZone = z1;
    if ((source.kind[slot] ?? 0) === KIND_CODE.Sorter) {
      const z2 = clampZoneIndexForY(source.endPosY[slot] ?? source.posY[slot] ?? 0);
      if (z2 < minZone) minZone = z2;
      if (z2 > maxZone) maxZone = z2;
    }
  }

  let primaryZone = minZone;
  let maxSeg = -1;
  for (let z = minZone; z <= maxZone; z += 1) {
    const seg = PLANET_ZONES[z]!.areaSegments;
    if (seg > maxSeg) {
      maxSeg = seg;
      primaryZone = z;
    }
  }

  const isSingleZone = minZone === maxZone;
  const sourceStepX = PLANET_ZONES[primaryZone]!.stepX;
  const destZoneIdx =
    base.isIdentity || base.isSamePolePivot ? primaryZone : clampZoneIndexForY(base.anchor.y);
  let xScale = 1;
  if (base.isSamePolePivot) {
    // A same-pole pivot spin preserves every building's latitude row, so band pitch never changes.
    xScale = 1;
  } else if (isSingleZone) {
    const destStepX = PLANET_ZONES[destZoneIdx]!.stepX;
    xScale = destStepX / sourceStepX;
  } else if (maxZone - minZone === 1 && !base.isIdentity) {
    // Allow cross-latitude rescaling only for 2-zone pairs with matching tropic ratios at 0°/180°;
    // 3+ zones require exact segment sequences, and 90°/270° would rotate the horizontal tropic seam vertically.
    const normYaw = ((Math.round(base.yaw) % 360) + 360) % 360;
    const yawDiff = Math.abs(base.yaw - Math.round(base.yaw));
    if (yawDiff <= 1e-3 && (normYaw === 0 || normYaw === 180)) {
      const flipped = normYaw === 180;
      let destMinZone = PLANET_ZONES.length - 1;
      let destMaxZone = 0;
      for (let i = 0; i < slots.length; i += 1) {
        const slot = slots[i]!;
        const y1 = Math.fround(
          base.anchor.y + ((source.posY[slot] ?? 0) - base.origin.y) * base.cosYaw,
        );
        const dz1 = clampZoneIndexForY(y1);
        if (dz1 < destMinZone) destMinZone = dz1;
        if (dz1 > destMaxZone) destMaxZone = dz1;
        if ((source.kind[slot] ?? 0) === KIND_CODE.Sorter) {
          const y2 = Math.fround(
            base.anchor.y +
              ((source.endPosY[slot] ?? source.posY[slot] ?? 0) - base.origin.y) * base.cosYaw,
          );
          const dz2 = clampZoneIndexForY(y2);
          if (dz2 < destMinZone) destMinZone = dz2;
          if (dz2 > destMaxZone) destMaxZone = dz2;
        }
      }
      if (destMaxZone - destMinZone === 1) {
        const srcZ0 = PLANET_ZONES[flipped ? maxZone : minZone]!;
        const srcZ1 = PLANET_ZONES[flipped ? minZone : maxZone]!;
        const dstZ0 = PLANET_ZONES[destMinZone]!;
        const dstZ1 = PLANET_ZONES[destMaxZone]!;
        if (isTwoZoneTropicCompatible(srcZ0, srcZ1, dstZ0, dstZ1)) {
          const destPrimaryZone =
            destMinZone + (flipped ? maxZone - primaryZone : primaryZone - minZone);
          xScale = PLANET_ZONES[destPrimaryZone]!.stepX / sourceStepX;
        }
      }
    }
  }

  if (base.isIdentity && isSingleZone && Math.abs(xScale - 1) <= 1e-6) {
    return {
      ...base,
      xScale: 1,
      isSingleZone: true,
      sourceMinZoneIdx: minZone,
      sourceMaxZoneIdx: maxZone,
      sourcePrimaryZoneIdx: primaryZone,
    };
  }

  return {
    ...base,
    isIdentity: base.isIdentity && Math.abs(xScale - 1) <= 1e-6,
    xScale,
    isSingleZone,
    sourceMinZoneIdx: minZone,
    sourceMaxZoneIdx: maxZone,
    sourcePrimaryZoneIdx: primaryZone,
  };
}

/** Transforms a planetary grid point using `transform` in `float32`. */
export function transformGridPoint(
  x: number,
  y: number,
  z: number,
  t: ResolvedMergeTransform,
): Vector3 {
  if (t.isIdentity) {
    return { x, y, z };
  }
  if (t.isSamePolePivot) {
    // Rotating around an exact pole is a rigid 3D spin around the planet's polar axis: preserve
    // every building's latitude row (and thus radius from the pole) while shifting longitude.
    const outXRaw = Math.fround(x + t.poleSpinDeltaX);
    const outX = Number.isFinite(outXRaw) ? wrapLongitude(outXRaw) : outXRaw;
    const dz = Math.fround(t.anchor.z - t.origin.z);
    return {
      x: outX,
      y: Math.fround(y),
      z: Math.fround(z + dz),
    };
  }
  // Check raw float32 overflow before wrapping longitude; deltas beyond half the equator wrap across the 0/1000 seam.
  const rawDx = Math.fround(x - t.origin.x);
  if (!Number.isFinite(rawDx)) {
    return { x: rawDx, y: Math.fround(y - t.origin.y), z: Math.fround(z - t.origin.z) };
  }
  const dx =
    Math.abs(rawDx) > 500 && Number.isFinite(x) && Number.isFinite(t.origin.x)
      ? shortestLongitudeDelta(t.origin.x, x)
      : rawDx;
  const dy = Math.fround(y - t.origin.y);
  const dz = Math.fround(z - t.origin.z);
  let outXRaw: number;
  let outY: number;
  if (t.isSingleZone) {
    // Follow native DSP `BlueprintUtils.RefreshBuildPreview` lat/lon grid placement (dividing by
    // `srcStepX` before rotating and multiplying by `dstStepX` after so 1 local cell rotates 1:1
    // onto 1 lat row). Only `isSamePolePivot` above is a polar-axis rigid spin; placing an
    // off-pole horizontal span onto the degenerate `y = ±250` parallel intentionally collapses
    // onto the pole (and is flagged by `diagnoseMerge` as `BELT_OVERLAP`/`COLLIDE`) just like in-game.
    const srcStepX = PLANET_ZONES[t.sourcePrimaryZoneIdx]!.stepX;
    const dstStepX = srcStepX * t.xScale;
    const localDx = dx / srcStepX;
    const rx = t.hasRotation ? Math.fround(localDx * t.cosYaw + dy * t.sinYaw) : localDx;
    const ry = t.hasRotation ? Math.fround(dy * t.cosYaw - localDx * t.sinYaw) : dy;
    outXRaw = Math.fround(t.anchor.x + rx * dstStepX);
    outY = Math.fround(t.anchor.y + ry);
  } else {
    // Multi-zone layouts stay in equatorial units so tropic boundary alignments remain rigid.
    const rx = t.hasRotation ? Math.fround(dx * t.cosYaw + dy * t.sinYaw) : dx;
    const ry = t.hasRotation ? Math.fround(dy * t.cosYaw - dx * t.sinYaw) : dy;
    outXRaw = Math.fround(t.anchor.x + rx * t.xScale);
    outY = Math.fround(t.anchor.y + ry);
  }
  const outX = Number.isFinite(outXRaw) ? wrapLongitude(outXRaw) : outXRaw;
  return {
    x: outX,
    y: outY,
    z: Math.fround(t.anchor.z + dz),
  };
}

/**
 * Computes the total clockwise yaw increment (degrees) for an entity transformed from `srcY` to
 * `dstPos`.
 *
 * Why this is non-trivial at the poles:
 * - Non-pole buildings live in a meridian-aligned tangent frame that co-rotates with longitude,
 *   whereas exact-pole entities (`isPoleY(y)`) live in DSP's fixed polar basis (`Maths.SphericalRotation`),
 *   which stays anchored to world `±Z` regardless of longitude.
 * - Under a same-pole pivot (`isSamePolePivot`), every non-pole building already revolves around
 *   the spin axis by `poleSpinDeltaX` so its meridian-local yaw stays unchanged (`0`), while
 *   exact-pole buildings must explicitly rotate by `-sign(dstY) * poleSpinDeltaX * 0.36°`.
 * - Under a non-pole pivot, an entity landing on an exact pole requires basis compensation:
 *   pole→same-pole compensates `anchor.x - origin.x`, pole→opposite-pole (180° flip) compensates
 *   `anchor.x + origin.x`, and non-pole→pole compensates the destination meridian `dstPos.x`.
 */
function computeEffectiveYawDelta(
  t: ResolvedMergeTransform,
  srcY: number,
  dstPos: Vector3,
): number {
  if (t.isIdentity) {
    return 0;
  }
  if (t.isSamePolePivot) {
    if (!isPoleY(dstPos.y) || Math.abs(t.poleSpinDeltaX) <= 1e-6) {
      return 0;
    }
    return -Math.sign(dstPos.y) * t.poleSpinDeltaX * DEGREES_PER_ROW;
  }
  const baseYaw = t.hasRotation ? t.yaw : 0;
  if (!isPoleY(dstPos.y)) {
    return baseYaw;
  }
  if (isPoleY(srcY)) {
    const sameHemisphere = Math.sign(srcY) === Math.sign(dstPos.y);
    const shiftEq = sameHemisphere ? t.anchor.x - t.origin.x : t.anchor.x + t.origin.x;
    if (Math.abs(shiftEq) <= 1e-6) {
      return baseYaw;
    }
    return baseYaw - Math.sign(dstPos.y) * shiftEq * DEGREES_PER_ROW;
  }
  if (Math.abs(dstPos.x) <= 1e-6) {
    return baseYaw;
  }
  return baseYaw - Math.sign(dstPos.y) * dstPos.x * DEGREES_PER_ROW;
}

/** Transforms a building scalar yaw (degrees) under `t`, accounting for polar basis transitions. */
export function transformScalarYaw(
  srcYaw: number,
  t: ResolvedMergeTransform,
  srcY: number,
  dstPos: Vector3,
): number {
  const totalYaw = computeEffectiveYawDelta(t, srcY, dstPos);
  if (totalYaw === 0) {
    return srcYaw;
  }
  return Math.fround(srcYaw + totalYaw);
}

/** Transforms a factory-local quaternion under `t`, accounting for polar basis transitions. */
export function transformLocalQuat(
  srcQ: Quaternion,
  t: ResolvedMergeTransform,
  srcY: number,
  dstPos: Vector3,
): Quaternion {
  const totalYaw = computeEffectiveYawDelta(t, srcY, dstPos);
  if (totalYaw === 0) {
    return srcQ;
  }
  if (!t.isSamePolePivot && t.hasRotation && totalYaw === t.yaw) {
    return quatMultiply(t.localYawQuat, srcQ);
  }
  return quatMultiply(exchangeRotation(yawQuaternion(Math.fround(totalYaw))), srcQ);
}

const UNIT_Z: Vector3 = { x: 0, y: 0, z: 1 };

/** Host facility pose and slot index for a slot-attached sorter endpoint in transformed space. */
export interface TransformedSorterSlotHost {
  readonly pos: Vector3;
  readonly yaw: number;
  readonly itemId: number;
  readonly slotIndex: number;
}

/** Host conveyor belt pose for a belt-attached sorter endpoint in transformed space. */
export interface TransformedSorterBeltHost {
  readonly pos: Vector3;
  readonly yaw: number;
}

/**
 * Re-snaps transformed slot-attached sorter endpoints onto their host facility's exact 3D
 * spherical slot poses and slides any opposite perpendicular belt-attached endpoint laterally
 * along the belt, matching DSP `BlueprintUtils.RefreshBuildPreview`.
 *
 * Why this is needed: when pasting a blueprint across latitude bands, longitudinal grid spacing in
 * metres changes relative to fixed-metre facility slot offsets. Snapping only the slot endpoint
 * pulls the sorter sideways relative to a perpendicular belt (`|dot(span, beltFwd)| < 0.5`),
 * causing false `SORTER_TOO_SKEW` diagnostics past DSP's 24-degree limit. Existing endpoint
 * world orientations (including deliberate roll or reversed-sign headings) are preserved verbatim.
 */
export function snapTransformedSorterPose(
  inPos: Vector3,
  inRot: Quaternion,
  outPos: Vector3,
  outRot: Quaternion,
  inSlotHost?: TransformedSorterSlotHost,
  outSlotHost?: TransformedSorterSlotHost,
  inBeltHost?: TransformedSorterBeltHost,
  outBeltHost?: TransformedSorterBeltHost,
): {
  readonly inPos: Vector3;
  readonly inRot: Quaternion;
  readonly outPos: Vector3;
  readonly outRot: Quaternion;
} {
  let nextInPos = inPos;
  let nextInRot = inRot;
  let nextOutPos = outPos;
  let nextOutRot = outRot;

  if (inSlotHost !== undefined) {
    const inSlotPose =
      BUILDING_SPECS[inSlotHost.itemId as BuildingItemId]?.slotPoses[inSlotHost.slotIndex];
    if (inSlotPose !== undefined) {
      const facWorld = toWorld(inSlotHost.pos);
      const facQuat = sphericalBuildingQuat(inSlotHost.pos, inSlotHost.yaw);
      const slotWorld = vec3Add(facWorld, transformVec3ByQuat(inSlotPose.position, facQuat));
      const oldInWorld = toWorld(nextInPos);
      const slotDeltaWorld = vec3Sub(slotWorld, oldInWorld);

      const rawSnappedIn = worldToPlanetGrid(slotWorld, inSlotHost.pos.x);
      nextInPos = {
        x: wrapLongitude(rawSnappedIn.x),
        y: rawSnappedIn.y,
        z: rawSnappedIn.z,
      };

      if (outBeltHost !== undefined && vec3LengthSq(slotDeltaWorld) > 1e-10) {
        const outWorld = toWorld(nextOutPos);
        const spanVec = vec3Sub(outWorld, slotWorld);
        const beltFwd = localDirectionToWorld(outBeltHost.pos, outBeltHost.yaw, UNIT_Z);
        if (
          vec3LengthSq(spanVec) > 1e-10 &&
          Math.abs(vec3Dot(vec3Normalize(spanVec), beltFwd)) < 0.5
        ) {
          const outRotWorld = sphericalLocalQuatToWorld(nextOutPos, nextOutRot);
          const outFwdWorld = vec3Normalize(transformVec3ByQuat(UNIT_Z, outRotWorld));
          const shift = vec3Sub(
            slotDeltaWorld,
            vec3Scale(outFwdWorld, vec3Dot(slotDeltaWorld, outFwdWorld)),
          );
          const newOutWorld = vec3Add(outWorld, shift);
          const rawNewOut = worldToPlanetGrid(newOutWorld, nextOutPos.x);
          nextOutPos = {
            x: wrapLongitude(rawNewOut.x),
            y: rawNewOut.y,
            z: rawNewOut.z,
          };
          nextOutRot = worldQuatToFactoryLocal(nextOutPos, outRotWorld);
        }
      }
    }
  }

  if (outSlotHost !== undefined) {
    const outSlotPose =
      BUILDING_SPECS[outSlotHost.itemId as BuildingItemId]?.slotPoses[outSlotHost.slotIndex];
    if (outSlotPose !== undefined) {
      const facWorld = toWorld(outSlotHost.pos);
      const facQuat = sphericalBuildingQuat(outSlotHost.pos, outSlotHost.yaw);
      const slotWorld = vec3Add(facWorld, transformVec3ByQuat(outSlotPose.position, facQuat));
      const oldOutWorld = toWorld(nextOutPos);
      const slotDeltaWorld = vec3Sub(slotWorld, oldOutWorld);

      const rawSnappedOut = worldToPlanetGrid(slotWorld, outSlotHost.pos.x);
      nextOutPos = {
        x: wrapLongitude(rawSnappedOut.x),
        y: rawSnappedOut.y,
        z: rawSnappedOut.z,
      };

      if (inBeltHost !== undefined && vec3LengthSq(slotDeltaWorld) > 1e-10) {
        const inWorld = toWorld(nextInPos);
        const spanVec = vec3Sub(slotWorld, inWorld);
        const beltFwd = localDirectionToWorld(inBeltHost.pos, inBeltHost.yaw, UNIT_Z);
        if (
          vec3LengthSq(spanVec) > 1e-10 &&
          Math.abs(vec3Dot(vec3Normalize(spanVec), beltFwd)) < 0.5
        ) {
          const inRotWorld = sphericalLocalQuatToWorld(nextInPos, nextInRot);
          const inFwdWorld = vec3Normalize(transformVec3ByQuat(UNIT_Z, inRotWorld));
          const shift = vec3Sub(
            slotDeltaWorld,
            vec3Scale(inFwdWorld, vec3Dot(slotDeltaWorld, inFwdWorld)),
          );
          const newInWorld = vec3Add(inWorld, shift);
          const rawNewIn = worldToPlanetGrid(newInWorld, nextInPos.x);
          nextInPos = {
            x: wrapLongitude(rawNewIn.x),
            y: rawNewIn.y,
            z: rawNewIn.z,
          };
          nextInRot = worldQuatToFactoryLocal(nextInPos, inRotWorld);
        }
      }
    }
  }

  return {
    inPos: nextInPos,
    inRot: nextInRot,
    outPos: nextOutPos,
    outRot: nextOutRot,
  };
}

function transformSnapshot(
  snap: BuildingSnapshot,
  newId: number,
  nextGen: number,
  t: ResolvedMergeTransform,
): BuildingSnapshot {
  if (t.isIdentity) {
    return {
      ...snap,
      buildingId: newId,
      gen: nextGen,
    };
  }
  const pos = validateFiniteVec3(
    transformGridPoint(snap.posX, snap.posY, snap.posZ, t),
    "position",
  );
  const isSorter = snap.kindCode === KIND_CODE.Sorter;
  const endPos = isSorter
    ? validateFiniteVec3(
        transformGridPoint(snap.endPosX, snap.endPosY, snap.endPosZ, t),
        "output.position",
      )
    : pos;
  const yaw = isSorter
    ? snap.yaw
    : validateFiniteAngle(transformScalarYaw(snap.yaw, t, snap.posY, pos), "yaw");
  const sorterInRot =
    isSorter && snap.sorterInRot !== undefined
      ? transformLocalQuat(snap.sorterInRot, t, snap.posY, pos)
      : snap.sorterInRot;
  const sorterOutRot =
    isSorter && snap.sorterOutRot !== undefined
      ? transformLocalQuat(snap.sorterOutRot, t, snap.endPosY, endPos)
      : snap.sorterOutRot;

  return {
    ...snap,
    buildingId: newId,
    gen: nextGen,
    posX: pos.x,
    posY: pos.y,
    posZ: pos.z,
    endPosX: endPos.x,
    endPosY: endPos.y,
    endPosZ: endPos.z,
    yaw,
    sorterInRot,
    sorterOutRot,
  };
}

interface CapturedSplitterPriority {
  readonly dstIdx: number;
  readonly priorityInputPort: number;
  readonly priorityOutputPort: number;
  readonly priorityFilterId: number;
  readonly priorityPresets: number;
  readonly priorityFilterPresetId: number;
}

interface CapturedEdge {
  readonly kind: EdgeKind;
  readonly fromIdx: number;
  readonly toIdx: number;
  readonly fromIndex: number;
  readonly toIndex: number;
  readonly offset: number;
  readonly preferredBeltEndpoint: number | undefined;
}

/** Result entry for each merged building mapping `sourceId` to created `targetId`. */
export interface MergedBuildingEntry {
  readonly sourceId: number;
  readonly targetId: number;
}

/**
 * Merges all visible buildings, settings, internal connections, and internal stacks from
 * `sourceBinding` into `session`'s factory store, recording full undo operations and delta updates.
 */
export function mergeIntoDraft(
  session: EditSession,
  sourceBinding: FactoryViewBinding,
  options?: FactoryMergeOptions,
): readonly MergedBuildingEntry[] {
  session.assertOpen();
  const source = sourceBinding.store;

  const selectedSlots = sourceBinding.collectSlots();
  if (selectedSlots.length === 0) {
    return [];
  }
  const transform = resolvePlanetMergeTransform(sourceBinding, options, selectedSlots);

  // Snapshot source data upfront so officially supported self-merges (e.g. in-canvas copy/paste
  // via `draft.merge(factory)` or a filtered view of self) never observe half-written rows.
  const useSparsePath = selectedSlots.length * 8 < source.count;
  const srcToIdxArr = useSparsePath ? null : new Int32Array(source.count).fill(-1);
  const srcToIdxMap = useSparsePath ? new Map<number, number>() : null;
  const getMappedIdx = (srcSlot: number): number =>
    srcToIdxArr !== null ? (srcToIdxArr[srcSlot] ?? -1) : (srcToIdxMap!.get(srcSlot) ?? -1);

  const snapshots: BuildingSnapshot[] = new Array(selectedSlots.length);
  for (let i = 0; i < selectedSlots.length; i += 1) {
    const srcSlot = selectedSlots[i]!;
    if (srcToIdxArr !== null) {
      srcToIdxArr[srcSlot] = i;
    } else {
      srcToIdxMap!.set(srcSlot, i);
    }
    snapshots[i] = captureBuildingSnapshot(source, srcSlot);
  }

  const stackLinks: { readonly topIdx: number; readonly bottomIdx: number }[] = [];
  const splitterPriorities: CapturedSplitterPriority[] = [];
  const stationPortBindings: {
    readonly dstIdx: number;
    readonly portIndex: number;
    readonly binding: number;
  }[] = [];

  for (let i = 0; i < selectedSlots.length; i += 1) {
    const srcSlot = selectedSlots[i]!;
    const srcBottom = source.stackBottomSlot[srcSlot] ?? -1;
    if (srcBottom >= 0) {
      const bottomIdx = getMappedIdx(srcBottom);
      if (bottomIdx >= 0) {
        stackLinks.push({ topIdx: i, bottomIdx });
      }
    }

    const srcKind = source.kind[srcSlot] ?? 0;
    if (
      srcKind === KIND_CODE.PlanetaryLogisticsStation ||
      srcKind === KIND_CODE.InterstellarLogisticsStation
    ) {
      const srcStIdx = source.sparseIndex[srcSlot] ?? -1;
      if (srcStIdx >= 0) {
        const sstp = source.stationPool;
        const base12 = srcStIdx * STATION_PORT_STRIDE;
        for (let p = 0; p < STATION_PORT_STRIDE; p += 1) {
          const binding = sstp.portBindings[base12 + p] ?? -1;
          if (binding < 0) continue;
          if ((sstp.portDirs[base12 + p] ?? PORT_DIR.None) === PORT_DIR.Input) continue;
          stationPortBindings.push({ dstIdx: i, portIndex: p, binding });
        }
      }
    }

    if (srcKind === KIND_CODE.Splitter) {
      const srcSIdx = source.sparseIndex[srcSlot] ?? -1;
      if (srcSIdx >= 0) {
        const ssp = source.splitterPool;
        let priorityIn = ssp.priorityInputPort[srcSIdx] ?? -1;
        let priorityOut = ssp.priorityOutputPort[srcSIdx] ?? -1;
        let priorityFilter = source.filterId[srcSlot] ?? 0;
        let presets = ssp.priorityPresets[srcSIdx] ?? 0;
        let presetFilter = ssp.priorityFilterPresetId[srcSIdx] ?? 0;

        if (priorityIn >= 0) {
          const beltSlot = ssp.portBeltSlots[srcSIdx * 4 + priorityIn] ?? -1;
          if (beltSlot < 0 || getMappedIdx(beltSlot) < 0) {
            presets |= 1 << priorityIn;
            priorityIn = -1;
          }
        }
        if (priorityOut >= 0) {
          const beltSlot = ssp.portBeltSlots[srcSIdx * 4 + priorityOut] ?? -1;
          if (beltSlot < 0 || getMappedIdx(beltSlot) < 0) {
            presets |= 1 << priorityOut;
            if (presetFilter === 0 && priorityFilter !== 0) {
              presetFilter = priorityFilter;
            }
            priorityOut = -1;
            priorityFilter = 0;
          }
        }

        splitterPriorities.push({
          dstIdx: i,
          priorityInputPort: priorityIn,
          priorityOutputPort: priorityOut,
          priorityFilterId: priorityFilter,
          priorityPresets: presets,
          priorityFilterPresetId: presetFilter,
        });
      }
    }
  }

  const capturedEdges: CapturedEdge[] = [];
  const captureEdgeAt = (e: number): void => {
    const srcFrom = source.edgeFromSlot[e] ?? -1;
    const srcTo = source.edgeToSlot[e] ?? -1;
    const fromIdx = srcFrom >= 0 ? getMappedIdx(srcFrom) : -1;
    const toIdx = srcTo >= 0 ? getMappedIdx(srcTo) : -1;
    if (fromIdx < 0 || toIdx < 0) return;

    const kind = (source.edgeKind[e] ?? 0) as EdgeKind;
    const fromIndex = source.edgeFromIndex[e] ?? 0;
    const toIndex = source.edgeToIndex[e] ?? 0;
    const offset = source.edgeOffset[e] ?? 0;
    let preferredBeltEndpoint: number | undefined;
    if (kind === EDGE_KIND.BeltToBelt || kind === EDGE_KIND.SorterToBelt) {
      preferredBeltEndpoint = toIndex;
    } else if (kind === EDGE_KIND.BeltToSorter) {
      preferredBeltEndpoint = fromIndex;
    }
    capturedEdges.push({
      kind,
      fromIdx,
      toIdx,
      fromIndex,
      toIndex,
      offset,
      preferredBeltEndpoint,
    });
  };
  if (useSparsePath) {
    const seenEdges = new Set<number>();
    const candidateEdges: number[] = [];
    for (let i = 0; i < selectedSlots.length; i += 1) {
      const incident = collectEdgeIdsForSlot(source, selectedSlots[i]!);
      for (let k = 0; k < incident.length; k += 1) {
        const eid = incident[k]!;
        if (!seenEdges.has(eid)) {
          seenEdges.add(eid);
          candidateEdges.push(eid);
        }
      }
    }
    candidateEdges.sort((a, b) => a - b);
    for (let i = 0; i < candidateEdges.length; i += 1) {
      captureEdgeAt(candidateEdges[i]!);
    }
  } else {
    for (let e = 0; e < source.edgeCount; e += 1) {
      captureEdgeAt(e);
    }
  }

  // Commit additions to target store with full LIFO rollback/undo logs
  const target = session.store;
  if (
    !Number.isInteger(target.nextId) ||
    target.nextId < 1 ||
    target.nextId + snapshots.length - 1 >= 0x7fffffff
  ) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      `Building ID limit exceeded while merging ${snapshots.length} building(s) from nextId ${target.nextId}.`,
    );
  }

  // Validate all transformed coordinates/angles up front before mutating `target`.
  const preparedSnapshots = new Array<BuildingSnapshot>(snapshots.length);
  for (let i = 0; i < snapshots.length; i += 1) {
    const gen = allocateNextGen(target);
    preparedSnapshots[i] = transformSnapshot(snapshots[i]!, target.nextId + i, gen, transform);
  }

  // Re-snap slot-attached sorter endpoints onto the exact spherical slot pose of their host
  // facility and slide opposite perpendicular belt endpoints laterally along the belt (matching
  // DSP `BlueprintUtils.RefreshBuildPreview`).
  if (!transform.isIdentity) {
    const sorterInEdges = new Map<number, CapturedEdge>();
    const sorterOutEdges = new Map<number, CapturedEdge>();
    for (let i = 0; i < capturedEdges.length; i += 1) {
      const edge = capturedEdges[i]!;
      if (edge.kind === EDGE_KIND.SlotToSorter || edge.kind === EDGE_KIND.BeltToSorter) {
        sorterInEdges.set(edge.toIdx, edge);
      } else if (edge.kind === EDGE_KIND.SorterToSlot || edge.kind === EDGE_KIND.SorterToBelt) {
        sorterOutEdges.set(edge.fromIdx, edge);
      }
    }

    for (let i = 0; i < preparedSnapshots.length; i += 1) {
      const sorterSnap = preparedSnapshots[i]!;
      if (sorterSnap.kindCode !== KIND_CODE.Sorter) continue;
      const inEdge = sorterInEdges.get(i);
      const outEdge = sorterOutEdges.get(i);

      let inSlotHost: TransformedSorterSlotHost | undefined;
      let inBeltHost: TransformedSorterBeltHost | undefined;
      if (inEdge !== undefined) {
        const hostSnap = preparedSnapshots[inEdge.fromIdx]!;
        if (inEdge.kind === EDGE_KIND.SlotToSorter) {
          inSlotHost = {
            pos: { x: hostSnap.posX, y: hostSnap.posY, z: hostSnap.posZ },
            yaw: hostSnap.yaw,
            itemId: hostSnap.itemId,
            slotIndex: inEdge.fromIndex,
          };
        } else {
          inBeltHost = {
            pos: { x: hostSnap.posX, y: hostSnap.posY, z: hostSnap.posZ },
            yaw: hostSnap.yaw,
          };
        }
      }

      let outSlotHost: TransformedSorterSlotHost | undefined;
      let outBeltHost: TransformedSorterBeltHost | undefined;
      if (outEdge !== undefined) {
        const hostSnap = preparedSnapshots[outEdge.toIdx]!;
        if (outEdge.kind === EDGE_KIND.SorterToSlot) {
          outSlotHost = {
            pos: { x: hostSnap.posX, y: hostSnap.posY, z: hostSnap.posZ },
            yaw: hostSnap.yaw,
            itemId: hostSnap.itemId,
            slotIndex: outEdge.toIndex,
          };
        } else {
          outBeltHost = {
            pos: { x: hostSnap.posX, y: hostSnap.posY, z: hostSnap.posZ },
            yaw: hostSnap.yaw,
          };
        }
      }

      if (inSlotHost === undefined && outSlotHost === undefined) continue;
      const snapped = snapTransformedSorterPose(
        { x: sorterSnap.posX, y: sorterSnap.posY, z: sorterSnap.posZ },
        sorterSnap.sorterInRot ?? { x: 0, y: 0, z: 0, w: 1 },
        { x: sorterSnap.endPosX, y: sorterSnap.endPosY, z: sorterSnap.endPosZ },
        sorterSnap.sorterOutRot ?? { x: 0, y: 0, z: 0, w: 1 },
        inSlotHost,
        outSlotHost,
        inBeltHost,
        outBeltHost,
      );
      preparedSnapshots[i] = {
        ...sorterSnap,
        posX: snapped.inPos.x,
        posY: snapped.inPos.y,
        posZ: snapped.inPos.z,
        endPosX: snapped.outPos.x,
        endPosY: snapped.outPos.y,
        endPosZ: snapped.outPos.z,
        sorterInRot: snapped.inRot,
        sorterOutRot: snapped.outRot,
      };
    }
  }

  const createdSlots = new Int32Array(snapshots.length);
  const createdIds = new Int32Array(snapshots.length);
  const entries: MergedBuildingEntry[] = [];

  for (let i = 0; i < preparedSnapshots.length; i += 1) {
    const snap = snapshots[i]!;
    const prepared = preparedSnapshots[i]!;
    const prevNextId = target.nextId;
    const newId = prepared.buildingId;
    target.nextId = newId + 1;

    const dstSlot = restoreBuildingSnapshotAtSlot(target, prepared, target.count);
    createdSlots[i] = dstSlot;
    createdIds[i] = newId;
    entries.push({ sourceId: snap.buildingId, targetId: newId });

    session.undoOps.push({
      op: "removeBuilding",
      buildingId: newId,
      prevNextId,
    });
    session.delta.onAdd(newId);
  }

  for (let i = 0; i < stackLinks.length; i += 1) {
    const link = stackLinks[i]!;
    const topSlot = createdSlots[link.topIdx]!;
    const bottomSlot = createdSlots[link.bottomIdx]!;
    const topId = createdIds[link.topIdx]!;
    const bottomId = createdIds[link.bottomIdx]!;
    target.stackBottomSlot[topSlot] = bottomSlot;
    target.stackTopSlot[bottomSlot] = topSlot;
    session.undoOps.push({
      op: "unstackLink",
      topId,
      bottomId,
    });
  }

  for (let i = 0; i < capturedEdges.length; i += 1) {
    const edge = capturedEdges[i]!;
    const fromSlot = createdSlots[edge.fromIdx]!;
    const toSlot = createdSlots[edge.toIdx]!;
    const fromId = createdIds[edge.fromIdx]!;
    const toId = createdIds[edge.toIdx]!;
    const res = connectEdgeDirect(
      target,
      edge.kind,
      fromSlot,
      edge.fromIndex,
      toSlot,
      edge.toIndex,
      edge.offset,
      edge.preferredBeltEndpoint,
      true,
    );
    let preferred: number | undefined;
    if (edge.kind === EDGE_KIND.BeltToBelt || edge.kind === EDGE_KIND.SorterToBelt) {
      preferred = res.toIndex;
    } else if (edge.kind === EDGE_KIND.BeltToSorter) {
      preferred = res.fromIndex;
    }
    session.undoOps.push({
      op: "disconnectEdge",
      edgeKind: edge.kind,
      fromId,
      fromIndex: res.fromIndex,
      toId,
      toIndex: res.toIndex,
      offset: edge.offset,
      preferredBeltEndpoint: preferred,
    });
  }

  // Restore saved Splitter priorities and Station port bindings after connecting edges with
  // `skipSideEffects = true` so attach side effects do not overwrite source state.
  for (let i = 0; i < splitterPriorities.length; i += 1) {
    const s = splitterPriorities[i]!;
    const targetId = createdIds[s.dstIdx]!;
    session.setSplitterPriority(targetId, {
      priorityInputPort: s.priorityInputPort,
      priorityOutputPort: s.priorityOutputPort,
      priorityFilterId: s.priorityFilterId,
      priorityPresets: s.priorityPresets,
      priorityFilterPresetId: s.priorityFilterPresetId,
    });
  }

  for (let i = 0; i < stationPortBindings.length; i += 1) {
    const sb = stationPortBindings[i]!;
    const targetId = createdIds[sb.dstIdx]!;
    session.setStationPortBinding(targetId, sb.portIndex, sb.binding);
  }

  session.dirtyGeometry = true;
  session.dirtyTopology = true;
  return entries;
}
