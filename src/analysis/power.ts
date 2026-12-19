/**
 * Power-grid connectivity, supply coverage, terminal, and plug-point analysis.
 *
 * Game-rule & caching design:
 * - Planar Euclidean distance checks in factory grid XY (`withinPlanarDistance`):
 *   - Two power nodes link when their horizontal distance is within `max(nodeA.connectDistance,
 *     nodeB.connectDistance)`.
 *   - A power supplier covers a consumer when its `powerCoverRadius > 0` covers the consumer's
 *     effective plug point (`getConsumerPowerPoint`).
 * - Multi-level Lab power inheritance: stacked `Lab` layers draw power through the lowest
 *   visible layer in their stack (`stackBottomSlot` chain), matching DSP's stack-base plug rule.
 * - Integer-packed 2D spatial hash (`POWER_CACHE_MAP` WeakMap, `packPowerCoords`): Buckets
 *   nodes at `49`-grid cells (`NODE_CELL_GRIDS`, exceeding max substation link distance) and
 *   consumers at `22`-grid cells (`CONSUMER_CELL_GRIDS`) so all neighborhood queries probe only
 *   3x3 cells and invalidate automatically on `geometryRevision` or mid-edit op-count changes.
 */
import { BUILDING_SPECS, type BuildingItemId } from "../catalog.js";
import type { PowerConsumer, PowerNode, PowerSupplier } from "../contracts.js";
import type { EditSession } from "../engine/edit-patch.js";
import { FactoryError, FactoryErrorCode } from "../engine/error.js";
import { type FactoryStore, KIND_CODE, slotOf } from "../engine/factory-store.js";
import { getBuildingHandleBySlot, requireLiveHandleInfo } from "../facade/read.js";
import {
  exchangeRotation,
  GRID_METRES,
  toGrid,
  transformVec3ByQuat,
  type Vector3,
  vec3Add,
  yawQuaternion,
} from "../math/vec3.js";

const NODE_CELL_GRIDS = 49.0;
const CONSUMER_CELL_GRIDS = 22.0;

const POWER_AXIS_MIN = -0x800000;
const POWER_AXIS_MAX = 0x7fffff;
const POWER_AXIS_BIAS = 0x800000;
const POWER_AXIS_STRIDE = 0x1000000;

type BucketKey = number | string;

interface NodeEntry {
  readonly id: number;
  readonly pos: Vector3;
  readonly coverRadius: number;
  readonly connectDistance: number;
}

interface ConsumerEntry {
  readonly id: number;
  readonly point: Vector3;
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

// Intentionally checks 2D horizontal distance (ignoring Z elevation) to match native DSP power-grid rules.
function withinPlanarDistance(first: Vector3, second: Vector3, metres: number): boolean {
  const dx = first.x - second.x;
  const dy = first.y - second.y;
  const radius = metres / GRID_METRES;
  return dx * dx + dy * dy <= radius * radius;
}

function packPowerCoords(gx: number, gy: number): BucketKey {
  if (
    gx >= POWER_AXIS_MIN &&
    gx <= POWER_AXIS_MAX &&
    gy >= POWER_AXIS_MIN &&
    gy <= POWER_AXIS_MAX
  ) {
    return (gx + POWER_AXIS_BIAS) * POWER_AXIS_STRIDE + (gy + POWER_AXIS_BIAS);
  }
  return `${gx},${gy}`;
}

function powerBucketKey(x: number, y: number, cellSize: number): BucketKey {
  return packPowerCoords(Math.floor(x / cellSize), Math.floor(y / cellSize));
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
    while (true) {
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

  if ((store.kind[targetSlot] ?? 0) === KIND_CODE.Sorter) {
    const sIdx = store.sparseIndex[targetSlot] ?? -1;
    const sp = store.sorterPool;
    const inRot = {
      x: sp.inRotX[sIdx] ?? 0,
      y: sp.inRotY[sIdx] ?? 0,
      z: sp.inRotZ[sIdx] ?? 0,
      w: sp.inRotW[sIdx] ?? 1,
    };
    return vec3Add(pos, toGrid(transformVec3ByQuat(localPoint, exchangeRotation(inRot))));
  }

  return vec3Add(
    pos,
    toGrid(transformVec3ByQuat(localPoint, yawQuaternion(store.yaw[targetSlot] ?? 0))),
  );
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
    const pos: Vector3 = {
      x: store.posX[slot] ?? 0,
      y: store.posY[slot] ?? 0,
      z: store.posZ[slot] ?? 0,
    };
    const key = powerBucketKey(pos.x, pos.y, NODE_CELL_GRIDS);
    let bucket = grid.get(key);
    if (bucket === undefined) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push({
      id: store.buildingId[slot] ?? 0,
      pos,
      coverRadius: spec.powerCoverRadius,
      connectDistance: spec.powerConnectDistance,
    });
  }
  cache.nodeGrid = grid;
  return grid;
}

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
    const key = powerBucketKey(point.x, point.y, CONSUMER_CELL_GRIDS);
    let bucket = grid.get(key);
    if (bucket === undefined) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push({
      id: store.buildingId[slot] ?? 0,
      point,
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
  const pos: Vector3 = {
    x: store.posX[slot] ?? 0,
    y: store.posY[slot] ?? 0,
    z: store.posZ[slot] ?? 0,
  };
  const nodeConnectDistance = spec.powerConnectDistance;
  const cx = Math.floor(pos.x / NODE_CELL_GRIDS);
  const cy = Math.floor(pos.y / NODE_CELL_GRIDS);

  const matchedSlots: number[] = [];
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      const bucket = grid.get(packPowerCoords(cx + dx, cy + dy));
      if (bucket === undefined) continue;
      for (let i = 0; i < bucket.length; i += 1) {
        const candidate = bucket[i];
        if (candidate === undefined || candidate.id === id) continue;
        const limit = Math.max(nodeConnectDistance, candidate.connectDistance);
        if (withinPlanarDistance(pos, candidate.pos, limit)) {
          const cSlot = slotOf(store, candidate.id);
          if (cSlot >= 0 && viewBinding.includesSlot(cSlot)) {
            matchedSlots.push(cSlot);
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
 * Resolves `node`'s 3D transmission-line terminal point in factory grid coordinates.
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
  const worldOffset = toGrid(
    transformVec3ByQuat(spec.powerPoint, yawQuaternion(store.yaw[slot] ?? 0)),
  );
  return Object.freeze(vec3Add(pos, worldOffset));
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
  const cache = getOrCreatePowerCache(store);
  const pos: Vector3 = {
    x: store.posX[slot] ?? 0,
    y: store.posY[slot] ?? 0,
    z: store.posZ[slot] ?? 0,
  };
  const radiusGrids = coverMetres / GRID_METRES;

  const matchedSlots: number[] = [];
  if (!viewBinding.isFiltered) {
    const grid = ensureConsumerGrid(store, cache);
    const minX = Math.floor((pos.x - radiusGrids) / CONSUMER_CELL_GRIDS);
    const maxX = Math.floor((pos.x + radiusGrids) / CONSUMER_CELL_GRIDS);
    const minY = Math.floor((pos.y - radiusGrids) / CONSUMER_CELL_GRIDS);
    const maxY = Math.floor((pos.y + radiusGrids) / CONSUMER_CELL_GRIDS);
    for (let gx = minX; gx <= maxX; gx += 1) {
      for (let gy = minY; gy <= maxY; gy += 1) {
        const bucket = grid.get(packPowerCoords(gx, gy));
        if (bucket === undefined) continue;
        for (let i = 0; i < bucket.length; i += 1) {
          const entry = bucket[i];
          if (entry !== undefined && withinPlanarDistance(pos, entry.point, coverMetres)) {
            const cSlot = slotOf(store, entry.id);
            if (cSlot >= 0) matchedSlots.push(cSlot);
          }
        }
      }
    }
  } else {
    const includesFn = (s: number) => viewBinding.includesSlot(s);
    for (const cSlot of viewBinding.collectSlots()) {
      const point = getConsumerPowerPoint(store, cSlot, includesFn);
      if (point !== null && withinPlanarDistance(pos, point, coverMetres)) {
        matchedSlots.push(cSlot);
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

  const cache = getOrCreatePowerCache(store);
  const grid = ensureNodeGrid(store, cache);
  const cx = Math.floor(point.x / NODE_CELL_GRIDS);
  const cy = Math.floor(point.y / NODE_CELL_GRIDS);

  const matchedSlots: number[] = [];
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      const bucket = grid.get(packPowerCoords(cx + dx, cy + dy));
      if (bucket === undefined) continue;
      for (let i = 0; i < bucket.length; i += 1) {
        const candidate = bucket[i];
        if (
          candidate !== undefined &&
          candidate.coverRadius > 0 &&
          withinPlanarDistance(candidate.pos, point, candidate.coverRadius)
        ) {
          const nSlot = slotOf(store, candidate.id);
          if (nSlot >= 0 && viewBinding.includesSlot(nSlot)) {
            matchedSlots.push(nSlot);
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
 * Resolves `building`'s effective power reception plug point in factory grid coordinates.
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
