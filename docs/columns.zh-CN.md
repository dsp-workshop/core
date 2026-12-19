# 列式存储

[English](./columns.md) | 简体中文

面向 10 万–50 万规模的 3D 渲染器、空间索引或批量统计分析，可直接通过 `factory.buildings.columns`（`BuildingColumns`）线性扫描紧凑的 SoA（Structure-of-Arrays）TypedArray 列，全程零句柄对象分配。

## 1. 零拷贝列式扫描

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

// O(1) 稳定建筑 ID -> 紧凑槽位下标（不存在返回 -1）
const slot = cols.slotOf(42);
```

- 所有列访问器均返回精确长度 `[0..count - 1]` 的只读 `.subarray()` 视图，无空洞。
- 拆除建筑采用 swap-remove 紧缩，确保活跃槽位始终连续排列。
- **单次遍历生命周期**：列访问器返回的 `.subarray()` 视图以及 `cols.slotOf(id)` 返回的 `slot` 下标**仅在下一次 `editFactory`、`undo` 或 `redo` 调用前有效**。扩容会重新分配底层 `ArrayBuffer`，删除建筑时 swap-remove 也会把末尾建筑移入空槽位，切勿跨事务缓存列切片或槽位号。

## 2. 三层单调版本号

借助 `BuildingColumns` 上的三层单调版本号，下游可精确跳过不必要的缓存重建：

- `cols.revision`：任何已提交的变更（结构、几何、原地升降级 `itemId` 或配方/过滤等配置）均会递增。
- `cols.geometryRevision`：仅位置、朝向、倾角、四向布局（`variant`）、堆叠或建筑总数变化时递增。纯属性修改与**原地升降级 `itemId`**（锚点位姿未变）不会递增 `geometryRevision`；若下游渲染网格或材质依赖建筑等级 `itemId`，应同时检查 `cols.revision`（或比对 `cols.itemId[slot]`）。
- `cols.topologyRevision`：仅增删建筑或传送带/带口/槽位连线变化时递增。
