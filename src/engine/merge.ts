/**
 * Rigid-body placement transform and transactional factory merge (`FactoryDraft.merge`).
 *
 * Design intent:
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
import type { FactoryMergeOptions } from "../contracts.js";
import {
  exchangeRotation,
  type Quaternion,
  quatMultiply,
  type Vector3,
  validateFiniteAngle,
  validateFiniteVec3,
  yawQuaternion,
} from "../math/vec3.js";
import type { EditSession } from "./edit-patch.js";
import { FactoryError, FactoryErrorCode } from "./error.js";
import {
  type BuildingSnapshot,
  captureBuildingSnapshot,
  connectEdgeDirect,
  EDGE_KIND,
  type EdgeKind,
  KIND_CODE,
  PORT_DIR,
  restoreBuildingSnapshotAtSlot,
  STATION_PORT_STRIDE,
} from "./factory-store.js";
import type { FactoryViewBinding } from "./view.js";

/** Validated rigid horizontal placement transform derived from {@link FactoryMergeOptions}. */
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
  const hasTranslation =
    origin.x !== 0 ||
    origin.y !== 0 ||
    origin.z !== 0 ||
    anchor.x !== 0 ||
    anchor.y !== 0 ||
    anchor.z !== 0;

  if (!hasRotation && !hasTranslation) {
    return IDENTITY_TRANSFORM;
  }

  const trig = hasRotation ? computeTrigForClockwiseYaw(yaw) : { cos: 1, sin: 0 };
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
  };
}

/** Transforms a factory-grid point using `transform` in `float32`. */
export function transformGridPoint(
  x: number,
  y: number,
  z: number,
  t: ResolvedMergeTransform,
): Vector3 {
  if (t.isIdentity) {
    return { x, y, z };
  }
  const dx = Math.fround(x - t.origin.x);
  const dy = Math.fround(y - t.origin.y);
  const dz = Math.fround(z - t.origin.z);
  const rx = t.hasRotation ? Math.fround(dx * t.cosYaw + dy * t.sinYaw) : dx;
  const ry = t.hasRotation ? Math.fround(dy * t.cosYaw - dx * t.sinYaw) : dy;
  return {
    x: Math.fround(t.anchor.x + rx),
    y: Math.fround(t.anchor.y + ry),
    z: Math.fround(t.anchor.z + dz),
  };
}

/** Transforms a building scalar yaw (degrees) by clockwise `transform.yaw`. */
export function transformScalarYaw(srcYaw: number, t: ResolvedMergeTransform): number {
  if (!t.hasRotation) {
    return srcYaw;
  }
  return Math.fround(srcYaw + t.yaw);
}

/** Transforms a factory-local quaternion by clockwise `transform.yaw`. */
export function transformLocalQuat(srcQ: Quaternion, t: ResolvedMergeTransform): Quaternion {
  if (!t.hasRotation) {
    return srcQ;
  }
  return quatMultiply(t.localYawQuat, srcQ);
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
  const yaw = isSorter ? snap.yaw : validateFiniteAngle(transformScalarYaw(snap.yaw, t), "yaw");
  const sorterInRot =
    isSorter && snap.sorterInRot !== undefined
      ? transformLocalQuat(snap.sorterInRot, t)
      : snap.sorterInRot;
  const sorterOutRot =
    isSorter && snap.sorterOutRot !== undefined
      ? transformLocalQuat(snap.sorterOutRot, t)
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
  const transform = resolveMergeTransform(options);
  const source = sourceBinding.store;

  const selectedSlots = sourceBinding.collectSlots();
  if (selectedSlots.length === 0) {
    return [];
  }

  // Snapshot source data upfront so officially supported self-merges (e.g. in-canvas copy/paste
  // via `draft.merge(factory)` or a filtered view of self) never observe half-written rows.
  const srcToIdx = new Int32Array(source.count).fill(-1);
  const snapshots: BuildingSnapshot[] = [];
  for (let i = 0; i < selectedSlots.length; i += 1) {
    const srcSlot = selectedSlots[i]!;
    srcToIdx[srcSlot] = i;
    snapshots.push(captureBuildingSnapshot(source, srcSlot));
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
      const bottomIdx = srcToIdx[srcBottom] ?? -1;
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
          if (beltSlot < 0 || (srcToIdx[beltSlot] ?? -1) < 0) {
            presets |= 1 << priorityIn;
            priorityIn = -1;
          }
        }
        if (priorityOut >= 0) {
          const beltSlot = ssp.portBeltSlots[srcSIdx * 4 + priorityOut] ?? -1;
          if (beltSlot < 0 || (srcToIdx[beltSlot] ?? -1) < 0) {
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
  for (let e = 0; e < source.edgeCount; e += 1) {
    const srcFrom = source.edgeFromSlot[e] ?? -1;
    const srcTo = source.edgeToSlot[e] ?? -1;
    const fromIdx = srcFrom >= 0 ? (srcToIdx[srcFrom] ?? -1) : -1;
    const toIdx = srcTo >= 0 ? (srcToIdx[srcTo] ?? -1) : -1;
    if (fromIdx < 0 || toIdx < 0) continue;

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
    preparedSnapshots[i] = transformSnapshot(
      snapshots[i]!,
      target.nextId + i,
      target.nextGen + i,
      transform,
    );
  }

  const createdSlots = new Int32Array(snapshots.length);
  const createdIds = new Int32Array(snapshots.length);
  const entries: MergedBuildingEntry[] = [];

  for (let i = 0; i < preparedSnapshots.length; i += 1) {
    const snap = snapshots[i]!;
    const prepared = preparedSnapshots[i]!;
    const prevNextId = target.nextId;
    const newId = prepared.buildingId;
    const nextGen = prepared.gen;
    target.nextId = newId + 1;
    target.nextGen = nextGen + 1;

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
