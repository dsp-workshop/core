# 列式存储

[English](./columns.md) | 简体中文

面向 10 万–50 万规模的 3D 渲染器、空间索引或批量统计分析，可直接通过 `factory.buildings.columns`（`BuildingColumns`）线性扫描紧凑的 SoA（Structure-of-Arrays）TypedArray 列，全程零句柄对象分配。

## 1. 零拷贝列式扫描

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

// O(1) 稳定建筑 ID -> 紧凑槽位下标（不存在返回 -1）
const slot = cols.slotOf(42);
```

- 所有列访问器均返回精确长度 `[0..count - 1]` 的只读 `.subarray()` 视图，无空洞。
- 拆除建筑采用 swap-remove 紧缩，确保活跃槽位始终连续排列。
- 单次遍历生命周期：列访问器返回的 `.subarray()` 视图以及 `cols.slotOf(id)` 返回的 `slot` 下标仅在下一次 `editFactory`、`undo` 或 `redo` 调用前有效。扩容会重新分配底层缓冲区，删除建筑时 swap-remove 也会把末尾建筑移入空槽位，切勿跨事务缓存列切片或槽位号。
- 底层缓冲区提醒：列视图只是内部带预留容量的大缓冲区上的子视图，切勿直接 transfer `column.buffer`，也不要假设 `column.byteOffset === 0`。读取原始字节时请使用 `(column.buffer, column.byteOffset, column.byteLength)`，需要独立可转移缓冲区时请先调用 `column.slice()`。

## 2. 全部 16 列说明

| 列名 | 类型 | 含义与哨兵值 |
| --- | --- | --- |
| `buildingId` | `Int32Array` | 稳定建筑 ID（`>= 1`）。 |
| `itemId` | `Uint16Array` | 当前建筑物品 ID。 |
| `variant` | `Uint8Array` | 四向分流器形态 `SplitterLayout`（`0`、`1`、`2`）；其余建筑为 `0`。 |
| `posX` | `Float32Array` | 东西向赤道角度坐标（`mod 1000`；分拣器为输入端 X）。 |
| `posY` | `Float32Array` | 南北向绝对纬度行（`[-250, +250]`；分拣器为输入端 Y）。 |
| `posZ` | `Float32Array` | 垂直层高（分拣器为输入端 Z）。 |
| `endPosX` | `Float32Array` | 分拣器输出端 X（单点建筑等于 `posX`）。 |
| `endPosY` | `Float32Array` | 分拣器输出端 Y（单点建筑等于 `posY`）。 |
| `endPosZ` | `Float32Array` | 分拣器输出端 Z（单点建筑等于 `posZ`）。 |
| `yaw` | `Float32Array` | 水平偏航角（以 `+Y` 正北为 `0°` 顺时针）。 |
| `tilt` | `Float32Array` | 传送带滚转倾角（其余建筑为 `0`）。 |
| `recipeId` | `Uint16Array` | 配方 ID（未设置时为 `0`）。 |
| `filterId` | `Uint16Array` | 过滤物品 ID（未设置时为 `0`）。 |
| `beltOutSlot` | `Int32Array` | 下游传送带紧凑槽位索引（无下游或非传送带为 `-1`）。 |
| `stackBottomSlot` | `Int32Array` | 下层堆叠建筑紧凑槽位索引（未堆叠为 `-1`）。 |
| `stackTopSlot` | `Int32Array` | 上层堆叠建筑紧凑槽位索引（无上层为 `-1`）。 |

## 3. 三层单调版本号

借助 `BuildingColumns` 上的三层单调版本号，下游可精确跳过不必要的缓存重建：

- `cols.revision`：任何已提交的变更（结构、几何、原地升降级 `itemId` 或配方/过滤等配置）均会递增。
- `cols.geometryRevision`：仅位置、朝向、倾角、四向布局（`variant`）、堆叠或建筑总数变化时递增。纯属性修改与原地升降级 `itemId`（锚点位姿未变）不会递增 `geometryRevision`；若下游渲染网格或材质依赖建筑等级 `itemId`，应同时检查 `cols.revision`（或比对 `cols.itemId[slot]`）。
- `cols.topologyRevision`：仅增删建筑或传送带/带口/槽位连线变化时递增。
