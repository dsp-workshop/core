/**
 * Power-grid connectivity, supply coverage, terminal, and plug-point analysis on the DSP sphere.
 *
 * Game-rule & caching design:
 * - Spherical surface distance checks (ignoring Z elevation to match native DSP power-grid rules)
 *   using 3D `toWorld({ x, y, z: 0 })` Euclidean chord distance, which natively handles longitude
 *   wraparound across the `0 / 1000` seam and cross-pole coverage near `±88.2°`.
 * - Multi-level Lab power inheritance: stacked `Lab` layers draw power through the lowest
 *   visible layer in their stack (`stackBottomSlot` chain), matching DSP's stack-base plug rule.
 * - Lazy 3D spatial-hash cache (`POWER_CACHE_MAP` WeakMap) keyed by 3D world-metre cells so
 *   all neighborhood queries probe only 3×3×3 cells and invalidate automatically on
 *   `geometryRevision` or mid-edit op-count changes.
 */
import { BUILDING_SPECS, type BuildingItemId } from "../catalog.js";
import type { PowerConsumer, PowerNode, PowerSupplier } from "../contracts.js";
import type { EditSession } from "../engine/edit-patch.js";
import { FactoryError, FactoryErrorCode } from "../engine/error.js";
import { type FactoryStore, KIND_CODE, slotOf } from "../engine/factory-store.js";
import { getBuildingHandleBySlot, requireLiveHandleInfo } from "../facade/read.js";
import {
  localOffsetToWorld,
  sphericalLocalQuatToWorld,
  worldToPlanetGrid,
} from "../math/planet.js";
import {
  toWorld,
  transformVec3ByQuat,
  type Vector3,
  vec3Add,
  vec3DistanceSq,
} from "../math/vec3.js";

// Why: 3x3x3 cell probes require cell size >= maximum query radius so no valid link/coverage
// edge can span past immediate neighbor cells. Derive cell sizes directly from `BUILDING_SPECS`
// so future catalog radius increases cannot silently drop power connections.
const [NODE_CELL_METRES, CONSUMER_CELL_METRES] = (() => {
  let maxConnect = 61;
  let maxCover = 27;
  for (const spec of Object.values(BUILDING_SPECS)) {
    if (spec.powerConnectDistance > maxConnect) maxConnect = spec.powerConnectDistance;
    if (spec.powerCoverRadius > maxCover) maxCover = spec.powerCoverRadius;
  }
  return [Math.ceil(maxConnect + 1), Math.ceil(maxCover + 1)] as const;
})();
// Guard against malformed or cyclic stackBottomSlot links when walking Lab stacks.
const MAX_STACK_WALK = 128;

const POWER_AXIS_MIN = -0x10000;
const POWER_AXIS_MAX = 0xffff;
const POWER_AXIS_BIAS = 0x10000;
const POWER_AXIS_STRIDE = 0x20000;

type BucketKey = number | string;

interface NodeEntry {
  readonly id: number;
  readonly surfaceWorld: Vector3;
  readonly coverRadius: number;
  readonly connectDistance: number;
}

interface ConsumerEntry {
  readonly id: number;
  readonly point: Vector3;
  readonly surfaceWorld: Vector3;
}

interface PowerSpatialCache {
  readonly geometryRevision: number;
  readonly editRef: unknown;
  readonly editOpCount: number;
  nodeGrid: Map<BucketKey, NodeEntry[]> | null;
  consumerGrid: Map<BucketKey, ConsumerEntry[]> | null;
}

const POWER_CACHE_MAP = new WeakMap<FactoryStore, PowerSpatialCache>();
const EMPTY_NODES: readonly PowerNode[] = Object.freeze([]);
const EMPTY_SUPPLIERS: readonly PowerSupplier[] = Object.freeze([]);
const EMPTY_CONSUMERS: readonly PowerConsumer[] = Object.freeze([]);

function surfaceWorldOf(pos: Vector3): Vector3 {
  return toWorld({ x: pos.x, y: pos.y, z: 0 });
}

function packPowerCoords3D(cx: number, cy: number, cz: number): BucketKey {
  if (
    cx >= POWER_AXIS_MIN &&
    cx <= POWER_AXIS_MAX &&
    cy >= POWER_AXIS_MIN &&
    cy <= POWER_AXIS_MAX &&
    cz >= POWER_AXIS_MIN &&
    cz <= POWER_AXIS_MAX
  ) {
    return (
      ((cx + POWER_AXIS_BIAS) * POWER_AXIS_STRIDE + (cy + POWER_AXIS_BIAS)) * POWER_AXIS_STRIDE +
      (cz + POWER_AXIS_BIAS)
    );
  }
  return `${cx},${cy},${cz}`;
}

function powerBucketKey(worldPos: Vector3, cellMetres: number): BucketKey {
  return packPowerCoords3D(
    Math.floor(worldPos.x / cellMetres),
    Math.floor(worldPos.y / cellMetres),
    Math.floor(worldPos.z / cellMetres),
  );
}

function getConsumerPowerPoint(
  store: FactoryStore,
  slot: number,
  includesSlot?: (slot: number) => boolean,
): Vector3 | null {
  const itemId = (store.itemId[slot] ?? 0) as BuildingItemId;
  const spec = BUILDING_SPECS[itemId];
  if (spec === undefined || !spec.isPowerConsumer) {
    return null;
  }

  let targetSlot = slot;
  let localPoint = spec.powerPoint;
  if ((store.kind[slot] ?? 0) === KIND_CODE.Lab) {
    for (let steps = 0; steps < MAX_STACK_WALK; steps += 1) {
      const nextBottom = store.stackBottomSlot[targetSlot] ?? -1;
      if (nextBottom < 0 || (includesSlot !== undefined && !includesSlot(nextBottom))) {
        break;
      }
      targetSlot = nextBottom;
    }
    const bottomItemId = (store.itemId[targetSlot] ?? 0) as BuildingItemId;
    localPoint = BUILDING_SPECS[bottomItemId].powerPoint;
  }

  const pos: Vector3 = {
    x: store.posX[targetSlot] ?? 0,
    y: store.posY[targetSlot] ?? 0,
    z: store.posZ[targetSlot] ?? 0,
  };

  if (localPoint.x === 0 && localPoint.y === 0 && localPoint.z === 0) {
    return pos;
  }
  if ((store.kind[targetSlot] ?? 0) === KIND_CODE.Sorter) {
    // Sorter power points orient with sorterPool.inRot rather than the unused scalar yaw field.
    const sIdx = store.sparseIndex[targetSlot] ?? -1;
    const sp = store.sorterPool;
    const inRot = {
      x: sp.inRotX[sIdx] ?? 0,
      y: sp.inRotY[sIdx] ?? 0,
      z: sp.inRotZ[sIdx] ?? 0,
      w: sp.inRotW[sIdx] ?? 1,
    };
    const worldRot = sphericalLocalQuatToWorld(pos, inRot);
    const worldPoint = vec3Add(toWorld(pos), transformVec3ByQuat(localPoint, worldRot));
    return worldToPlanetGrid(worldPoint, pos.x);
  }

  const worldPoint = localOffsetToWorld(pos, store.yaw[targetSlot] ?? 0, localPoint);
  return worldToPlanetGrid(worldPoint, pos.x);
}

function getOrCreatePowerCache(store: FactoryStore): PowerSpatialCache {
  const activeEdit = store.activeEdit as EditSession | null;
  const editOpCount = activeEdit !== null ? activeEdit.undoOps.length : -1;
  const existing = POWER_CACHE_MAP.get(store);

  if (existing !== undefined) {
    if (activeEdit === null) {
      if (existing.editRef === null && existing.geometryRevision === store.geometryRevision) {
        return existing;
      }
    } else if (existing.editRef === activeEdit && existing.editOpCount === editOpCount) {
      return existing;
    }
  }

  const fresh: PowerSpatialCache = {
    geometryRevision: store.geometryRevision,
    editRef: activeEdit,
    editOpCount,
    nodeGrid: null,
    consumerGrid: null,
  };
  POWER_CACHE_MAP.set(store, fresh);
  return fresh;
}

function ensureNodeGrid(
  store: FactoryStore,
  cache: PowerSpatialCache,
): Map<BucketKey, NodeEntry[]> {
  if (cache.nodeGrid !== null) {
    return cache.nodeGrid;
  }
  const grid = new Map<BucketKey, NodeEntry[]>();
  for (let slot = 0; slot < store.count; slot += 1) {
    const itemId = (store.itemId[slot] ?? 0) as BuildingItemId;
    const spec = BUILDING_SPECS[itemId];
    if (spec === undefined || !spec.isPowerNode) {
      continue;
    }
    const surfaceWorld = surfaceWorldOf({
      x: store.posX[slot] ?? 0,
      y: store.posY[slot] ?? 0,
      z: 0,
    });
    const key = powerBucketKey(surfaceWorld, NODE_CELL_METRES);
    let bucket = grid.get(key);
    if (bucket === undefined) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push({
      id: store.buildingId[slot] ?? 0,
      surfaceWorld,
      coverRadius: spec.powerCoverRadius,
      connectDistance: spec.powerConnectDistance,
    });
  }
  cache.nodeGrid = grid;
  return grid;
}

// View-invariant cache: stacked Labs share the base layer's (x, y) and are projected onto z = 0,
// so consumer buckets do not change with view filtering.
function ensureConsumerGrid(
  store: FactoryStore,
  cache: PowerSpatialCache,
): Map<BucketKey, ConsumerEntry[]> {
  if (cache.consumerGrid !== null) {
    return cache.consumerGrid;
  }
  const grid = new Map<BucketKey, ConsumerEntry[]>();
  for (let slot = 0; slot < store.count; slot += 1) {
    const point = getConsumerPowerPoint(store, slot);
    if (point === null) {
      continue;
    }
    const surfaceWorld = surfaceWorldOf(point);
    const key = powerBucketKey(surfaceWorld, CONSUMER_CELL_METRES);
    let bucket = grid.get(key);
    if (bucket === undefined) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push({
      id: store.buildingId[slot] ?? 0,
      point,
      surfaceWorld,
    });
  }
  cache.consumerGrid = grid;
  return grid;
}

/**
 * Resolves all power nodes directly linked to `node` within its owning factory or {@link FactoryView}.
 */
export function resolveConnectedPowerNodes(node: PowerNode): readonly PowerNode[] {
  const { viewBinding, store, slot, id } = requireLiveHandleInfo(node, undefined, "power node");
  const spec = BUILDING_SPECS[(store.itemId[slot] ?? 0) as BuildingItemId];
  if (spec === undefined || !spec.isPowerNode) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Building is not a power node.");
  }
  const cache = getOrCreatePowerCache(store);
  const grid = ensureNodeGrid(store, cache);
  const surfaceWorld = surfaceWorldOf({
    x: store.posX[slot] ?? 0,
    y: store.posY[slot] ?? 0,
    z: 0,
  });
  const nodeConnectDistance = spec.powerConnectDistance;
  const cx = Math.floor(surfaceWorld.x / NODE_CELL_METRES);
  const cy = Math.floor(surfaceWorld.y / NODE_CELL_METRES);
  const cz = Math.floor(surfaceWorld.z / NODE_CELL_METRES);

  const matchedSlots: number[] = [];
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const bucket = grid.get(packPowerCoords3D(cx + dx, cy + dy, cz + dz));
        if (bucket === undefined) continue;
        for (let i = 0; i < bucket.length; i += 1) {
          const candidate = bucket[i];
          if (candidate === undefined || candidate.id === id) continue;
          // DSP allows two power nodes to link when either node's connectDistance reaches the other.
          const limit = Math.max(nodeConnectDistance, candidate.connectDistance);
          if (vec3DistanceSq(surfaceWorld, candidate.surfaceWorld) <= limit * limit) {
            const cSlot = slotOf(store, candidate.id);
            if (cSlot >= 0 && viewBinding.includesSlot(cSlot)) {
              matchedSlots.push(cSlot);
            }
          }
        }
      }
    }
  }

  if (matchedSlots.length === 0) return EMPTY_NODES;
  if (matchedSlots.length > 1) matchedSlots.sort((a, b) => a - b);
  const out = new Array<PowerNode>(matchedSlots.length);
  for (let i = 0; i < matchedSlots.length; i += 1) {
    const mSlot = matchedSlots[i];
    if (mSlot !== undefined) {
      out[i] = getBuildingHandleBySlot(viewBinding, mSlot) as PowerNode;
    }
  }
  return Object.freeze(out);
}

/**
 * Resolves `node`'s 3D transmission-line terminal point in unified planetary grid coordinates.
 */
export function resolvePowerTerminal(node: PowerNode): Vector3 {
  const { store, slot } = requireLiveHandleInfo(node, undefined, "power node");
  const spec = BUILDING_SPECS[(store.itemId[slot] ?? 0) as BuildingItemId];
  if (spec === undefined || !spec.isPowerNode) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Building is not a power node.");
  }
  const pos: Vector3 = {
    x: store.posX[slot] ?? 0,
    y: store.posY[slot] ?? 0,
    z: store.posZ[slot] ?? 0,
  };
  if (spec.powerPoint.x === 0 && spec.powerPoint.y === 0 && spec.powerPoint.z === 0) {
    return Object.freeze(pos);
  }
  const worldPoint = localOffsetToWorld(pos, store.yaw[slot] ?? 0, spec.powerPoint);
  return Object.freeze(worldToPlanetGrid(worldPoint, pos.x));
}

/**
 * Resolves all power-consuming buildings covered by `node`'s supply radius within its owning factory or {@link FactoryView}.
 */
export function resolvePoweredBuildings(node: PowerSupplier): readonly PowerConsumer[] {
  const { viewBinding, store, slot } = requireLiveHandleInfo(node, undefined, "power supplier");
  const spec = BUILDING_SPECS[(store.itemId[slot] ?? 0) as BuildingItemId];
  if (spec === undefined || !spec.isPowerNode) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Building is not a power supplier.");
  }
  const coverMetres = spec.powerCoverRadius;
  if (coverMetres <= 0) {
    return EMPTY_CONSUMERS;
  }
  const coverSq = coverMetres * coverMetres;
  const cache = getOrCreatePowerCache(store);
  const surfaceWorld = surfaceWorldOf({
    x: store.posX[slot] ?? 0,
    y: store.posY[slot] ?? 0,
    z: 0,
  });

  const matchedSlots: number[] = [];
  const grid = ensureConsumerGrid(store, cache);
  const minX = Math.floor((surfaceWorld.x - coverMetres) / CONSUMER_CELL_METRES);
  const maxX = Math.floor((surfaceWorld.x + coverMetres) / CONSUMER_CELL_METRES);
  const minY = Math.floor((surfaceWorld.y - coverMetres) / CONSUMER_CELL_METRES);
  const maxY = Math.floor((surfaceWorld.y + coverMetres) / CONSUMER_CELL_METRES);
  const minZ = Math.floor((surfaceWorld.z - coverMetres) / CONSUMER_CELL_METRES);
  const maxZ = Math.floor((surfaceWorld.z + coverMetres) / CONSUMER_CELL_METRES);
  const filtered = viewBinding.isFiltered;
  for (let gx = minX; gx <= maxX; gx += 1) {
    for (let gy = minY; gy <= maxY; gy += 1) {
      for (let gz = minZ; gz <= maxZ; gz += 1) {
        const bucket = grid.get(packPowerCoords3D(gx, gy, gz));
        if (bucket === undefined) continue;
        for (let i = 0; i < bucket.length; i += 1) {
          const entry = bucket[i];
          if (entry !== undefined && vec3DistanceSq(surfaceWorld, entry.surfaceWorld) <= coverSq) {
            const cSlot = slotOf(store, entry.id);
            if (cSlot >= 0 && (!filtered || viewBinding.includesSlot(cSlot))) {
              matchedSlots.push(cSlot);
            }
          }
        }
      }
    }
  }

  if (matchedSlots.length === 0) return EMPTY_CONSUMERS;
  if (matchedSlots.length > 1) matchedSlots.sort((a, b) => a - b);
  const out = new Array<PowerConsumer>(matchedSlots.length);
  for (let i = 0; i < matchedSlots.length; i += 1) {
    const mSlot = matchedSlots[i];
    if (mSlot !== undefined) {
      out[i] = getBuildingHandleBySlot(viewBinding, mSlot) as PowerConsumer;
    }
  }
  return Object.freeze(out);
}

/**
 * Resolves all power-supplying nodes whose local supply coverage area includes `building` within its owning factory or {@link FactoryView}.
 */
export function resolvePowerSuppliers(building: PowerConsumer): readonly PowerSupplier[] {
  const { viewBinding, store, slot } = requireLiveHandleInfo(building, undefined, "power consumer");
  const includesFn = viewBinding.isFiltered
    ? (s: number) => viewBinding.includesSlot(s)
    : undefined;
  const point = getConsumerPowerPoint(store, slot, includesFn);
  if (point === null) {
    return EMPTY_SUPPLIERS;
  }
  const pointSurface = surfaceWorldOf(point);

  const cache = getOrCreatePowerCache(store);
  const grid = ensureNodeGrid(store, cache);
  const cx = Math.floor(pointSurface.x / NODE_CELL_METRES);
  const cy = Math.floor(pointSurface.y / NODE_CELL_METRES);
  const cz = Math.floor(pointSurface.z / NODE_CELL_METRES);

  const matchedSlots: number[] = [];
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const bucket = grid.get(packPowerCoords3D(cx + dx, cy + dy, cz + dz));
        if (bucket === undefined) continue;
        for (let i = 0; i < bucket.length; i += 1) {
          const candidate = bucket[i];
          if (
            candidate !== undefined &&
            candidate.coverRadius > 0 &&
            vec3DistanceSq(candidate.surfaceWorld, pointSurface) <=
              candidate.coverRadius * candidate.coverRadius
          ) {
            const nSlot = slotOf(store, candidate.id);
            if (nSlot >= 0 && viewBinding.includesSlot(nSlot)) {
              matchedSlots.push(nSlot);
            }
          }
        }
      }
    }
  }

  if (matchedSlots.length === 0) return EMPTY_SUPPLIERS;
  if (matchedSlots.length > 1) matchedSlots.sort((a, b) => a - b);
  const out = new Array<PowerSupplier>(matchedSlots.length);
  for (let i = 0; i < matchedSlots.length; i += 1) {
    const mSlot = matchedSlots[i];
    if (mSlot !== undefined) {
      out[i] = getBuildingHandleBySlot(viewBinding, mSlot) as PowerSupplier;
    }
  }
  return Object.freeze(out);
}

/**
 * Resolves `building`'s effective power reception plug point in unified planetary grid coordinates.
 */
export function resolvePowerPlug(building: PowerConsumer): Vector3 {
  const { viewBinding, store, slot } = requireLiveHandleInfo(building, undefined, "power consumer");
  const includesFn = viewBinding.isFiltered
    ? (s: number) => viewBinding.includesSlot(s)
    : undefined;
  const point = getConsumerPowerPoint(store, slot, includesFn);
  if (point === null) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Building is not a power consumer.");
  }
  return Object.freeze(point);
}
