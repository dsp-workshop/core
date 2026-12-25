# Columns

English | [简体中文](./columns.zh-CN.md)

For 3D renderers, spatial indexers, and bulk analytics over 100k–500k buildings, scan dense Structure-of-Arrays (SoA) typed-array columns directly through `factory.buildings.columns` (`BuildingColumns`) without allocating per-building handle objects.

## 1. Zero-Copy Columnar Scan

```ts
const cols = factory.buildings.columns;
const { count, buildingId, itemId, posX, posY, posZ, yaw, recipeId } = cols;

for (let slot = 0; slot < count; slot += 1) {
  const id = buildingId[slot];
  const item = itemId[slot];
  const x = posX[slot];
  const y = posY[slot];
  const z = posZ[slot];
  void id, item, x, y, z, yaw[slot], recipeId[slot];
}

// O(1) stable building ID -> dense slot index (-1 if absent)
const slot = cols.slotOf(42);
```

- Every column getter returns a read-only `.subarray(0, count)` view with no holes.
- Building removals compact backing storage via swap-remove, keeping active slots contiguous in `[0, count - 1]`.
- Single-pass lifetime: `.subarray(0, count)` slices and `slot` indices returned by `cols.slotOf(id)` are valid only until the next `editFactory`, `undo`, or `redo` call. Capacity growth reallocates backing buffers, and swap-remove compacts trailing buildings into vacated slots.
- Backing-buffer warning: column views share larger internal buffers with slack capacity. Do not transfer `column.buffer` directly or assume `column.byteOffset === 0`. Pass `(column.buffer, column.byteOffset, column.byteLength)` when reading raw bytes, or call `column.slice()` when you need an owned transferable buffer.

## 2. All 16 Columns

| Column | Type | Meaning & Sentinel |
| --- | --- | --- |
| `buildingId` | `Int32Array` | Stable building ID (`>= 1`). |
| `itemId` | `Uint16Array` | Active building item ID. |
| `variant` | `Uint8Array` | `SplitterLayout` (`0`, `1`, `2`) for splitters; `0` otherwise. |
| `posX` | `Float32Array` | East–west equatorial angle coordinate (`mod 1000`; sorter input X for sorters). |
| `posY` | `Float32Array` | North–south latitude row (`[-245, +245]`; sorter input Y for sorters). |
| `posZ` | `Float32Array` | Elevation in height layers (sorter input Z for sorters). |
| `endPosX` | `Float32Array` | Sorter output X (equals `posX` for single-pose buildings). |
| `endPosY` | `Float32Array` | Sorter output Y (equals `posY` for single-pose buildings). |
| `endPosZ` | `Float32Array` | Sorter output Z (equals `posZ` for single-pose buildings). |
| `yaw` | `Float32Array` | Horizontal yaw in degrees clockwise from `+Y` North. |
| `tilt` | `Float32Array` | Conveyor belt bank tilt in degrees (`0` otherwise). |
| `recipeId` | `Uint16Array` | Assigned recipe ID (`0` when unset). |
| `filterId` | `Uint16Array` | Assigned filter ID (`0` when unset). |
| `beltOutSlot` | `Int32Array` | Downstream belt dense slot index (`-1` when none or non-belt). |
| `stackBottomSlot` | `Int32Array` | Underlying stacked building dense slot index (`-1` when unstacked). |
| `stackTopSlot` | `Int32Array` | Overlying stacked building dense slot index (`-1` when none). |

## 3. Three Monotonic Revision Counters

Use the three revision counters on `BuildingColumns` to skip redundant downstream rebuilds:

- `cols.revision`: Increments on any committed mutation, including structure, geometry, in-place building tier upgrades/downgrades (`itemId`), and metadata/settings.
- `cols.geometryRevision`: Increments only when positions, yaws, tilts, splitter layouts (`variant`), stacks, or building counts change. Pure setting edits (recipes, filters) and in-place tier changes (`itemId`, where anchor poses stay unchanged) leave `geometryRevision` unchanged—renderers whose mesh or material depends on `itemId` should also check `cols.revision` (or compare `cols.itemId[slot]`).
- `cols.topologyRevision`: Increments only when buildings are added/removed or belt/port/slot connections change.
