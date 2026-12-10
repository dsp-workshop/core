import type { EditSession } from "../engine/edit-patch.js";
import {
  type FactoryStore,
  KIND_CODE,
  setDerivedAddonBeltLink,
  slotOf,
} from "../engine/factory-store.js";
import { BUILDING_SPECS, type BuildingItemId } from "../generated/catalog.js";
import {
  exchangeRotation,
  GRID_METRES,
  toGrid,
  toWorld,
  transformVec3ByQuat,
  type Vector3,
  vec3Add,
  vec3Cross,
  vec3DistanceSq,
  vec3Dot,
  vec3LengthSq,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
  yawQuaternion,
} from "../math/vec3.js";

const ADDON_CELL_METRES = 4;
const MAX_ADDON_LATERAL_SQ = Math.fround(Math.fround(0.3) * Math.fround(0.3));
const SPRAY_CARGO_HALF_LEN = Math.fround(Math.fround(2.4) * Math.fround(1.5));
const DEFAULT_ADDON_HALF_LEN = Math.fround(Math.fround(0.7) * Math.fround(1.5));
const SPRAY_PROLIF_POS: Vector3 = { x: 0, y: Math.fround(1.3333), z: Math.fround(-1.25) };
const SPRAY_CARGO_COL: Vector3 = { x: 0, y: 0, z: Math.fround(-0.25) };
const UNIT_X: Vector3 = { x: 1, y: 0, z: 0 };
const UNIT_Y: Vector3 = { x: 0, y: 1, z: 0 };
const UNIT_Z: Vector3 = { x: 0, y: 0, z: 1 };
const ZERO_VEC: Vector3 = { x: 0, y: 0, z: 0 };

const NODE_CELL_GRIDS = 43.0;
const CONSUMER_CELL_GRIDS = 22.0;

const ADDON_AXIS_MIN = -0x10000;
const ADDON_AXIS_MAX = 0xffff;
const ADDON_AXIS_BIAS = 0x10000;
const ADDON_AXIS_STRIDE = 0x20000;

const POWER_AXIS_MIN = -0x800000;
const POWER_AXIS_MAX = 0x7fffff;
const POWER_AXIS_BIAS = 0x800000;
const POWER_AXIS_STRIDE = 0x1000000;

type BucketKey = number | string;
type AddonCellSpan = BucketKey | readonly [BucketKey, BucketKey];

interface AddonProbe {
  readonly position: Vector3;
  readonly collisionCenter: Vector3;
  readonly axis: Vector3;
  readonly halfLength: number;
}

export interface RemovedAddonTrackInfo {
  readonly buildingId: number;
  readonly kindCode: number;
  readonly cells: AddonCellSpan | null;
}

interface AddonSpatialState {
  tracksBelts: boolean;
  syncedStateVersion: number;
  syncedEdit: unknown;
  cells: Map<BucketKey, Set<number>>;
  locations: Map<number, AddonCellSpan>;
  addonCells: Map<BucketKey, number>;
  coveredCells: Map<BucketKey, number>;
}

const ADDON_INDEX_MAP = new WeakMap<FactoryStore, AddonSpatialState>();

function createEmptyAddonState(): AddonSpatialState {
  return {
    tracksBelts: false,
    syncedStateVersion: -1,
    syncedEdit: null,
    cells: new Map(),
    locations: new Map(),
    addonCells: new Map(),
    coveredCells: new Map(),
  };
}

function packAddonCoords(cx: number, cy: number, cz: number): BucketKey {
  if (
    cx >= ADDON_AXIS_MIN &&
    cx <= ADDON_AXIS_MAX &&
    cy >= ADDON_AXIS_MIN &&
    cy <= ADDON_AXIS_MAX &&
    cz >= ADDON_AXIS_MIN &&
    cz <= ADDON_AXIS_MAX
  ) {
    return (
      ((cx + ADDON_AXIS_BIAS) * ADDON_AXIS_STRIDE + (cy + ADDON_AXIS_BIAS)) * ADDON_AXIS_STRIDE +
      (cz + ADDON_AXIS_BIAS)
    );
  }
  return `${cx},${cy},${cz}`;
}

function addonBucketKey(worldPos: Vector3): BucketKey {
  return packAddonCoords(
    Math.floor(worldPos.x / ADDON_CELL_METRES),
    Math.floor(worldPos.y / ADDON_CELL_METRES),
    Math.floor(worldPos.z / ADDON_CELL_METRES),
  );
}

function parseFallbackBucketKey(key: string): readonly [number, number, number] {
  const firstComma = key.indexOf(",");
  const secondComma = key.indexOf(",", firstComma + 1);
  return [
    Number(key.slice(0, firstComma)),
    Number(key.slice(firstComma + 1, secondComma)),
    Number(key.slice(secondComma + 1)),
  ];
}

function probeAddon(store: FactoryStore, slot: number, role: 0 | 1): AddonProbe {
  const kindCode = store.kind[slot] ?? 0;
  const isAgent = kindCode === KIND_CODE.SprayCoater && role === 1;
  const localPos = isAgent ? SPRAY_PROLIF_POS : ZERO_VEC;
  const localCollision = isAgent
    ? SPRAY_PROLIF_POS
    : kindCode === KIND_CODE.SprayCoater
      ? SPRAY_CARGO_COL
      : ZERO_VEC;
  const localAxis = isAgent ? UNIT_X : UNIT_Z;

  const pos: Vector3 = {
    x: store.posX[slot] ?? 0,
    y: store.posY[slot] ?? 0,
    z: store.posZ[slot] ?? 0,
  };
  const center = toWorld(pos);
  const up = vec3Normalize(center);
  const eastRaw = vec3Cross(up, UNIT_Y);
  const east = vec3LengthSq(eastRaw) > 1e-10 ? vec3Normalize(eastRaw) : UNIT_X;
  const north = vec3Cross(east, up);
  const yawQuat = yawQuaternion(store.yaw[slot] ?? 0);

  const transformLocal = (v: Vector3): Vector3 => {
    const r = transformVec3ByQuat(v, yawQuat);
    return vec3Add(vec3Add(vec3Scale(east, r.x), vec3Scale(up, r.y)), vec3Scale(north, r.z));
  };

  return {
    position: vec3Add(center, transformLocal(localPos)),
    collisionCenter: vec3Add(center, transformLocal(localCollision)),
    axis: transformLocal(localAxis),
    halfLength:
      kindCode === KIND_CODE.SprayCoater && !isAgent
        ? SPRAY_CARGO_HALF_LEN
        : DEFAULT_ADDON_HALF_LEN,
  };
}

function canAttachProbe(beltWorldPos: Vector3, probe: AddonProbe): boolean {
  if (vec3DistanceSq(beltWorldPos, probe.position) >= 1.0) {
    return false;
  }
  const delta = vec3Sub(beltWorldPos, probe.collisionCenter);
  const along = Math.max(-probe.halfLength, Math.min(probe.halfLength, vec3Dot(delta, probe.axis)));
  const lateral = vec3Sub(delta, vec3Scale(probe.axis, along));
  return vec3LengthSq(lateral) < MAX_ADDON_LATERAL_SQ;
}

function computeCellSpanForSlot(store: FactoryStore, slot: number): AddonCellSpan | null {
  const kindCode = store.kind[slot] ?? 0;
  if (kindCode === KIND_CODE.ConveyorBelt) {
    const worldPos = toWorld({
      x: store.posX[slot] ?? 0,
      y: store.posY[slot] ?? 0,
      z: store.posZ[slot] ?? 0,
    });
    return addonBucketKey(worldPos);
  }
  if (kindCode === KIND_CODE.TrafficMonitor) {
    return addonBucketKey(probeAddon(store, slot, 0).position);
  }
  if (kindCode === KIND_CODE.SprayCoater) {
    const k0 = addonBucketKey(probeAddon(store, slot, 0).position);
    const k1 = addonBucketKey(probeAddon(store, slot, 1).position);
    return k0 === k1 ? k0 : [k0, k1];
  }
  return null;
}

function changeAddonCoverage(state: AddonSpatialState, cellKey: BucketKey, delta: number): void {
  let cx: number;
  let cy: number;
  let cz: number;
  if (typeof cellKey === "number") {
    const zBiased = cellKey % ADDON_AXIS_STRIDE;
    const rem = (cellKey - zBiased) / ADDON_AXIS_STRIDE;
    const yBiased = rem % ADDON_AXIS_STRIDE;
    cx = (rem - yBiased) / ADDON_AXIS_STRIDE - ADDON_AXIS_BIAS;
    cy = yBiased - ADDON_AXIS_BIAS;
    cz = zBiased - ADDON_AXIS_BIAS;
  } else {
    [cx, cy, cz] = parseFallbackBucketKey(cellKey);
  }
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const neighbor = packAddonCoords(cx + dx, cy + dy, cz + dz);
        const nextCount = (state.coveredCells.get(neighbor) ?? 0) + delta;
        if (nextCount <= 0) {
          state.coveredCells.delete(neighbor);
        } else {
          state.coveredCells.set(neighbor, nextCount);
        }
      }
    }
  }
}

function collectAffectedAddons(
  store: FactoryStore,
  state: AddonSpatialState,
  cellKey: BucketKey,
  affectedOut: Set<number>,
): void {
  if (!state.coveredCells.has(cellKey)) {
    return;
  }
  let cx: number;
  let cy: number;
  let cz: number;
  if (typeof cellKey === "number") {
    const zBiased = cellKey % ADDON_AXIS_STRIDE;
    const rem = (cellKey - zBiased) / ADDON_AXIS_STRIDE;
    const yBiased = rem % ADDON_AXIS_STRIDE;
    cx = (rem - yBiased) / ADDON_AXIS_STRIDE - ADDON_AXIS_BIAS;
    cy = yBiased - ADDON_AXIS_BIAS;
    cz = zBiased - ADDON_AXIS_BIAS;
  } else {
    [cx, cy, cz] = parseFallbackBucketKey(cellKey);
  }
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const neighbor = packAddonCoords(cx + dx, cy + dy, cz + dz);
        if (!state.addonCells.has(neighbor)) {
          continue;
        }
        const entries = state.cells.get(neighbor);
        if (entries === undefined) continue;
        for (const id of entries) {
          const slot = slotOf(store, id);
          if (slot < 0) continue;
          const kindCode = store.kind[slot] ?? 0;
          if (kindCode === KIND_CODE.TrafficMonitor || kindCode === KIND_CODE.SprayCoater) {
            affectedOut.add(id);
          }
        }
      }
    }
  }
}

function insertCellIntoAddonState(
  store: FactoryStore,
  state: AddonSpatialState,
  buildingId: number,
  cellKey: BucketKey,
  isAddon: boolean,
  queryNeighbors: boolean,
  affectedOut: Set<number>,
): void {
  let entries = state.cells.get(cellKey);
  if (entries === undefined) {
    entries = new Set();
    state.cells.set(cellKey, entries);
  }
  entries.add(buildingId);
  if (isAddon) {
    const prevCount = state.addonCells.get(cellKey) ?? 0;
    state.addonCells.set(cellKey, prevCount + 1);
    if (prevCount === 0) {
      changeAddonCoverage(state, cellKey, 1);
    }
  }
  if (queryNeighbors) {
    collectAffectedAddons(store, state, cellKey, affectedOut);
  }
}

function insertIntoAddonState(
  store: FactoryStore,
  state: AddonSpatialState,
  buildingId: number,
  span: AddonCellSpan,
  isAddon: boolean,
  queryNeighbors: boolean,
  affectedOut: Set<number>,
): void {
  if (typeof span === "number" || typeof span === "string") {
    insertCellIntoAddonState(store, state, buildingId, span, isAddon, queryNeighbors, affectedOut);
  } else {
    insertCellIntoAddonState(
      store,
      state,
      buildingId,
      span[0],
      isAddon,
      queryNeighbors,
      affectedOut,
    );
    insertCellIntoAddonState(
      store,
      state,
      buildingId,
      span[1],
      isAddon,
      queryNeighbors,
      affectedOut,
    );
  }
  state.locations.set(buildingId, span);
}

function removeCellFromAddonState(
  store: FactoryStore,
  state: AddonSpatialState,
  buildingId: number,
  cellKey: BucketKey,
  isAddon: boolean,
  queryNeighbors: boolean,
  affectedOut: Set<number>,
): void {
  if (queryNeighbors) {
    collectAffectedAddons(store, state, cellKey, affectedOut);
  }
  const entries = state.cells.get(cellKey);
  if (entries !== undefined) {
    entries.delete(buildingId);
    if (entries.size === 0) {
      state.cells.delete(cellKey);
    }
  }
  if (isAddon) {
    const nextCount = (state.addonCells.get(cellKey) ?? 0) - 1;
    if (nextCount <= 0) {
      state.addonCells.delete(cellKey);
      changeAddonCoverage(state, cellKey, -1);
    } else {
      state.addonCells.set(cellKey, nextCount);
    }
  }
}

function removeFromAddonState(
  store: FactoryStore,
  state: AddonSpatialState,
  buildingId: number,
  isAddon: boolean,
  queryNeighbors: boolean,
  affectedOut: Set<number>,
): void {
  const prevSpan = state.locations.get(buildingId);
  if (prevSpan === undefined) {
    return;
  }
  if (typeof prevSpan === "number" || typeof prevSpan === "string") {
    removeCellFromAddonState(
      store,
      state,
      buildingId,
      prevSpan,
      isAddon,
      queryNeighbors,
      affectedOut,
    );
  } else {
    removeCellFromAddonState(
      store,
      state,
      buildingId,
      prevSpan[0],
      isAddon,
      queryNeighbors,
      affectedOut,
    );
    removeCellFromAddonState(
      store,
      state,
      buildingId,
      prevSpan[1],
      isAddon,
      queryNeighbors,
      affectedOut,
    );
  }
  state.locations.delete(buildingId);
}

function findNearestBeltIdForAddon(
  store: FactoryStore,
  state: AddonSpatialState,
  addonSlot: number,
  role: 0 | 1,
): number {
  const probe = probeAddon(store, addonSlot, role);
  const cx = Math.floor(probe.position.x / ADDON_CELL_METRES);
  const cy = Math.floor(probe.position.y / ADDON_CELL_METRES);
  const cz = Math.floor(probe.position.z / ADDON_CELL_METRES);
  let nearestId = 0;
  let bestDistSq = 1.0;

  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const entries = state.cells.get(packAddonCoords(cx + dx, cy + dy, cz + dz));
        if (entries === undefined) continue;
        for (const candidateId of entries) {
          const beltSlot = slotOf(store, candidateId);
          if (beltSlot < 0 || (store.kind[beltSlot] ?? 0) !== KIND_CODE.ConveyorBelt) {
            continue;
          }
          const beltWorld = toWorld({
            x: store.posX[beltSlot] ?? 0,
            y: store.posY[beltSlot] ?? 0,
            z: store.posZ[beltSlot] ?? 0,
          });
          const distSq = vec3DistanceSq(beltWorld, probe.position);
          if (
            distSq >= 1.0 ||
            distSq > bestDistSq ||
            (distSq === bestDistSq && nearestId > 0 && candidateId >= nearestId) ||
            !canAttachProbe(beltWorld, probe)
          ) {
            continue;
          }
          nearestId = candidateId;
          bestDistSq = distSq;
        }
      }
    }
  }

  return nearestId;
}

function rebuildSpatialBucketsOnly(store: FactoryStore, state: AddonSpatialState): void {
  state.cells.clear();
  state.locations.clear();
  state.addonCells.clear();
  state.coveredCells.clear();

  const hasAddons = store.monitorPool.count > 0 || store.sprayCoaterPool.count > 0;
  state.tracksBelts = hasAddons;
  state.syncedStateVersion = store.stateVersion;
  state.syncedEdit = store.activeEdit;

  if (!hasAddons) {
    return;
  }

  const unusedAffected = new Set<number>();
  for (let slot = 0; slot < store.count; slot += 1) {
    const kindCode = store.kind[slot] ?? 0;
    const isAddon = kindCode === KIND_CODE.TrafficMonitor || kindCode === KIND_CODE.SprayCoater;
    if (!isAddon && kindCode !== KIND_CODE.ConveyorBelt) {
      continue;
    }
    const id = store.buildingId[slot] ?? 0;
    const span = computeCellSpanForSlot(store, slot);
    if (span !== null) {
      insertIntoAddonState(store, state, id, span, isAddon, false, unusedAffected);
    }
  }
}

function getOrSyncAddonState(store: FactoryStore): AddonSpatialState {
  let state = ADDON_INDEX_MAP.get(store);
  if (state === undefined) {
    state = createEmptyAddonState();
    ADDON_INDEX_MAP.set(store, state);
  }
  if (
    state.syncedStateVersion !== store.stateVersion ||
    (state.syncedEdit !== null && state.syncedEdit !== store.activeEdit)
  ) {
    rebuildSpatialBucketsOnly(store, state);
  }
  state.syncedEdit = store.activeEdit;
  return state;
}

function ensureTracksBelts(store: FactoryStore, state: AddonSpatialState): void {
  if (state.tracksBelts) {
    return;
  }
  state.tracksBelts = true;
  const unusedAffected = new Set<number>();
  for (let slot = 0; slot < store.count; slot += 1) {
    if ((store.kind[slot] ?? 0) === KIND_CODE.ConveyorBelt) {
      const id = store.buildingId[slot] ?? 0;
      const span = computeCellSpanForSlot(store, slot);
      if (span !== null) {
        insertIntoAddonState(store, state, id, span, false, false, unusedAffected);
      }
    }
  }
}

function applyAffectedAddonUpdates(
  session: EditSession,
  state: AddonSpatialState,
  affectedIds: Set<number>,
): void {
  for (const id of affectedIds) {
    const slot = slotOf(session.store, id);
    if (slot < 0) continue;
    const kindCode = session.store.kind[slot] ?? 0;
    if (kindCode === KIND_CODE.TrafficMonitor) {
      const beltId = findNearestBeltIdForAddon(session.store, state, slot, 0);
      session.setAddonBeltLink(id, "monitor", beltId);
    } else if (kindCode === KIND_CODE.SprayCoater) {
      const cargoId = findNearestBeltIdForAddon(session.store, state, slot, 0);
      const prolifId = findNearestBeltIdForAddon(session.store, state, slot, 1);
      session.setAddonBeltLink(id, "cargo", cargoId);
      session.setAddonBeltLink(id, "proliferator", prolifId);
    }
  }
}

/** Incrementally updates the 4m 3D addon spatial hash after adding `slot` inside an edit session. */
export function syncAddonIndexAfterAdd(session: EditSession, slot: number): void {
  const store = session.store;
  const kindCode = store.kind[slot] ?? 0;
  const isAddon = kindCode === KIND_CODE.TrafficMonitor || kindCode === KIND_CODE.SprayCoater;
  if (!isAddon && kindCode !== KIND_CODE.ConveyorBelt) {
    return;
  }

  const state = getOrSyncAddonState(store);
  if (!state.tracksBelts) {
    if (!isAddon) {
      return;
    }
    ensureTracksBelts(store, state);
  }

  const id = store.buildingId[slot] ?? 0;
  const span = computeCellSpanForSlot(store, slot);
  if (span === null) {
    return;
  }

  const affected = new Set<number>();
  const queryNeighbors = isAddon || state.addonCells.size > 0;
  insertIntoAddonState(store, state, id, span, isAddon, queryNeighbors, affected);
  if (isAddon) {
    affected.add(id);
  }
  applyAffectedAddonUpdates(session, state, affected);
}

/** Captures addon spatial hash metadata for `slot` before it is swap-removed. */
export function captureAddonRemovalInfo(
  store: FactoryStore,
  slot: number,
): RemovedAddonTrackInfo | null {
  const kindCode = store.kind[slot] ?? 0;
  if (
    kindCode !== KIND_CODE.ConveyorBelt &&
    kindCode !== KIND_CODE.TrafficMonitor &&
    kindCode !== KIND_CODE.SprayCoater
  ) {
    return null;
  }
  return {
    buildingId: store.buildingId[slot] ?? 0,
    kindCode,
    cells: computeCellSpanForSlot(store, slot),
  };
}

/** Updates the 4m 3D addon spatial hash and affected addon links after removing a building. */
export function syncAddonIndexAfterRemove(
  session: EditSession,
  info: RemovedAddonTrackInfo | null,
): void {
  if (info === null) {
    return;
  }
  const store = session.store;
  const isAddon =
    info.kindCode === KIND_CODE.TrafficMonitor || info.kindCode === KIND_CODE.SprayCoater;
  const state = getOrSyncAddonState(store);
  if (!state.tracksBelts) {
    return;
  }

  const affected = new Set<number>();
  const queryNeighbors = isAddon || state.addonCells.size > 0;
  removeFromAddonState(store, state, info.buildingId, isAddon, queryNeighbors, affected);
  applyAffectedAddonUpdates(session, state, affected);
}

/** Marks the cached addon spatial index synced with `store.stateVersion` after commit. */
export function commitAddonIndex(store: FactoryStore): void {
  const state = ADDON_INDEX_MAP.get(store);
  if (state !== undefined) {
    state.syncedStateVersion = store.stateVersion;
    state.syncedEdit = null;
  }
}

/** Invalidates the cached addon spatial index so a rolled-back session rebuilds cleanly. */
export function invalidateAddonIndex(store: FactoryStore): void {
  const state = ADDON_INDEX_MAP.get(store);
  if (state !== undefined) {
    state.syncedStateVersion = -1;
    state.syncedEdit = null;
  }
}

/**
 * Rebuilds all derived `TrafficMonitor` and `SprayCoater` belt links in a single O(N) pass.
 * Intended for bulk imports such as blueprint projection.
 */
export function rebuildAddonLinks(store: FactoryStore): void {
  let state = ADDON_INDEX_MAP.get(store);
  if (state === undefined) {
    state = createEmptyAddonState();
    ADDON_INDEX_MAP.set(store, state);
  }
  rebuildSpatialBucketsOnly(store, state);
  if (!state.tracksBelts) {
    return;
  }

  for (let slot = 0; slot < store.count; slot += 1) {
    const kindCode = store.kind[slot] ?? 0;
    if (kindCode === KIND_CODE.TrafficMonitor) {
      const beltId = findNearestBeltIdForAddon(store, state, slot, 0);
      const beltSlot = beltId > 0 ? slotOf(store, beltId) : -1;
      setDerivedAddonBeltLink(store, slot, "monitor", beltSlot);
    } else if (kindCode === KIND_CODE.SprayCoater) {
      const cargoId = findNearestBeltIdForAddon(store, state, slot, 0);
      const prolifId = findNearestBeltIdForAddon(store, state, slot, 1);
      setDerivedAddonBeltLink(store, slot, "cargo", cargoId > 0 ? slotOf(store, cargoId) : -1);
      setDerivedAddonBeltLink(
        store,
        slot,
        "proliferator",
        prolifId > 0 ? slotOf(store, prolifId) : -1,
      );
    }
  }
}

// ============================================================================
// PowerSpatialIndex (lazy 2D spatial grid keyed to geometryRevision)
// ============================================================================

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
  readonly connectedCache: Map<number, readonly number[]>;
  readonly coveredCache: Map<number, readonly number[]>;
}

const POWER_INDEX_MAP = new WeakMap<FactoryStore, PowerSpatialCache>();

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

/**
 * Computes the power reception point in grid coordinates for a consumer building at `slot`,
 * or `null` if the building is not a power consumer.
 */
export function getConsumerPowerPoint(store: FactoryStore, slot: number): Vector3 | null {
  const itemId = (store.itemId[slot] ?? 0) as BuildingItemId;
  const spec = BUILDING_SPECS[itemId];
  if (spec === undefined || !spec.isPowerConsumer) {
    return null;
  }

  let targetSlot = slot;
  let localPoint = spec.powerPoint;
  if ((store.kind[slot] ?? 0) === KIND_CODE.Lab) {
    while ((store.stackBottomSlot[targetSlot] ?? -1) >= 0) {
      targetSlot = store.stackBottomSlot[targetSlot] ?? -1;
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
  const existing = POWER_INDEX_MAP.get(store);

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
    connectedCache: new Map(),
    coveredCache: new Map(),
  };
  POWER_INDEX_MAP.set(store, fresh);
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
 * Returns the dense-ordered list of power node building IDs directly linked to the power node at `nodeSlot`.
 */
export function getConnectedPowerNodeIds(store: FactoryStore, nodeSlot: number): readonly number[] {
  const nodeId = store.buildingId[nodeSlot] ?? 0;
  const cache = getOrCreatePowerCache(store);
  const cached = cache.connectedCache.get(nodeId);
  if (cached !== undefined) {
    return cached;
  }

  const grid = ensureNodeGrid(store, cache);
  const pos: Vector3 = {
    x: store.posX[nodeSlot] ?? 0,
    y: store.posY[nodeSlot] ?? 0,
    z: store.posZ[nodeSlot] ?? 0,
  };
  const nodeConnectDistance =
    BUILDING_SPECS[(store.itemId[nodeSlot] ?? 0) as BuildingItemId].powerConnectDistance;
  const cx = Math.floor(pos.x / NODE_CELL_GRIDS);
  const cy = Math.floor(pos.y / NODE_CELL_GRIDS);

  const matches: { id: number; slot: number }[] = [];
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      const bucket = grid.get(packPowerCoords(cx + dx, cy + dy));
      if (bucket === undefined) continue;
      for (let i = 0; i < bucket.length; i += 1) {
        const candidate = bucket[i];
        if (candidate === undefined || candidate.id === nodeId) continue;
        const limit = Math.max(nodeConnectDistance, candidate.connectDistance);
        if (withinPlanarDistance(pos, candidate.pos, limit)) {
          const cSlot = slotOf(store, candidate.id);
          if (cSlot >= 0) {
            matches.push({ id: candidate.id, slot: cSlot });
          }
        }
      }
    }
  }

  let result: readonly number[];
  if (matches.length === 0) {
    result = Object.freeze([]);
  } else {
    if (matches.length > 1) {
      matches.sort((a, b) => a.slot - b.slot);
    }
    result = Object.freeze(matches.map((m) => m.id));
  }
  cache.connectedCache.set(nodeId, result);
  return result;
}

/**
 * Returns the dense-ordered list of power-consuming building IDs covered by the power node at `nodeSlot`.
 */
export function getCoveredBuildingIds(store: FactoryStore, nodeSlot: number): readonly number[] {
  const nodeId = store.buildingId[nodeSlot] ?? 0;
  const cache = getOrCreatePowerCache(store);
  const cached = cache.coveredCache.get(nodeId);
  if (cached !== undefined) {
    return cached;
  }

  const grid = ensureConsumerGrid(store, cache);
  const pos: Vector3 = {
    x: store.posX[nodeSlot] ?? 0,
    y: store.posY[nodeSlot] ?? 0,
    z: store.posZ[nodeSlot] ?? 0,
  };
  const coverMetres =
    BUILDING_SPECS[(store.itemId[nodeSlot] ?? 0) as BuildingItemId].powerCoverRadius;
  const radiusGrids = coverMetres / GRID_METRES;

  const minX = Math.floor((pos.x - radiusGrids) / CONSUMER_CELL_GRIDS);
  const maxX = Math.floor((pos.x + radiusGrids) / CONSUMER_CELL_GRIDS);
  const minY = Math.floor((pos.y - radiusGrids) / CONSUMER_CELL_GRIDS);
  const maxY = Math.floor((pos.y + radiusGrids) / CONSUMER_CELL_GRIDS);

  const matches: { id: number; slot: number }[] = [];
  for (let gx = minX; gx <= maxX; gx += 1) {
    for (let gy = minY; gy <= maxY; gy += 1) {
      const bucket = grid.get(packPowerCoords(gx, gy));
      if (bucket === undefined) continue;
      for (let i = 0; i < bucket.length; i += 1) {
        const entry = bucket[i];
        if (entry === undefined) continue;
        if (withinPlanarDistance(pos, entry.point, coverMetres)) {
          const cSlot = slotOf(store, entry.id);
          if (cSlot >= 0) {
            matches.push({ id: entry.id, slot: cSlot });
          }
        }
      }
    }
  }

  let result: readonly number[];
  if (matches.length === 0) {
    result = Object.freeze([]);
  } else {
    if (matches.length > 1) {
      matches.sort((a, b) => a.slot - b.slot);
    }
    result = Object.freeze(matches.map((m) => m.id));
  }
  cache.coveredCache.set(nodeId, result);
  return result;
}
