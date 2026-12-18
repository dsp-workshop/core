# Columns

English | [简体中文](./columns.zh-CN.md)

For 3D renderers, spatial indexers, and bulk analytics over 100k–500k buildings, scan dense Structure-of-Arrays (SoA) typed-array columns directly through `factory.buildings.columns` (`BuildingColumns`) without allocating per-building handle objects.

## 1. Zero-Copy Columnar Scan

```ts
const cols = factory.buildings.columns;
const { count, buildingId, itemId, posX, posY, posZ, yaw, recipeId } = cols;

for (let slot = 0; slot < count; slot += 1) {
  const id = buildingId[slot]!;
  const item = itemId[slot]!;
  const x = posX[slot]!;
  const y = posY[slot]!;
  const z = posZ[slot]!;
  void id, item, x, y, z, yaw[slot], recipeId[slot];
}

// O(1) stable building ID -> dense slot index (-1 if absent)
const slot = cols.slotOf(42);
```

- Every column getter returns a read-only `.subarray(0, count)` view with no holes.
- Building removals compact backing storage via swap-remove, keeping active slots contiguous in `[0, count - 1]`.

## 2. Three Monotonic Revision Counters

Use the three revision counters on `BuildingColumns` to skip redundant downstream rebuilds:

- `cols.revision`: Increments on **any** committed mutation (structure, geometry, or metadata/settings).
- `cols.geometryRevision`: Increments only when positions, yaws, tilts, splitter variants, or stacks change (recipe/filter edits leave `geometryRevision` unchanged so spatial grids, chunk meshes, and BVHs skip rebuilds).
- `cols.topologyRevision`: Increments only when buildings are added/removed or belt/port/slot connections change.
