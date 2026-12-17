# 事务编辑、零拷贝视图、克隆与合并

[English](./editing-and-views.md) | 简体中文

本文介绍 `@dspws/core` 的读写分离微内核：`createFactory`、`editFactory`、`filterFactory`、`cloneFactory` 与 `draft.merge`。

## 1. 只读句柄与领域集合

`Factory` 仅暴露严格只读的领域集合：

- `factory.buildings`（`FactoryBuildingCollection`）：
  - `.size`：`O(1)` 获取活跃建筑数。
  - `.get(id)`：`O(1)` 按稳定建筑 ID 获取轻量只读句柄（不存在或被视图过滤则返回 `undefined`）。
  - `.has(id)`：`O(1)` 成员判断，不分配句柄对象。
  - `[Symbol.iterator]()`：按紧凑槽位顺序迭代活跃句柄（`for (const b of factory.buildings)`）。
  - `.columns`：零拷贝 `BuildingColumns` SoA 列存视图（详见 [SoA 列存、快照与蓝图投影](./soa-and-serialization.zh-CN.md)）。

句柄绑定稳定正整数 `id`。当建筑被拆除或事务回滚后，`handle.isRemoved` 变为 `true`，仅 `id` 与 `kind` 仍可安全读取，访问其他属性会抛出 `FactoryError("BUILDING_REMOVED")`。

## 2. 原子事务编辑（`editFactory`）

所有修改必须在 `editFactory(factory, draft => ...)` 回调内同步完成：

```ts
import { createFactory, editFactory, ItemId, RecipeId } from "@dspws/core";

const factory = createFactory();

const smelterId = editFactory(factory, (draft) => {
  const b0 = draft.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 0, z: 0 } });
  const b1 = draft.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 1, z: 0 } });
  draft.buildings.connect(b0, b1);

  const smelter = draft.buildings.add({ itemId: ItemId.ArcSmelter, position: { x: 3, y: 0, z: 0 } });
  smelter.recipeId = RecipeId.IronIngot;
  smelter.forceAcceleration = true;
  return smelter.id;
});
```

- **原地反转货物流向（`draft.buildings.reverse`）**：在不改变 `buildingId` 与世界坐标的前提下翻转流向：
  - `draft.buildings.reverse(belt)`：原地反转所属整条主带（保留标记、挂接分拣器与偏移、空间附属建筑、闭环及中段支路 T 型合流），重算水平 `yaw` 与取反倾角 `tilt`，按原版端口规则翻转两端设施接口，并在反转支路时自动断开外部合流。
  - `draft.buildings.reverse(sorter)`：原地对调分拣器 `input <-> output`（两端四元数绕局部 up 轴旋 `180°`，保持俯仰、`±90°` 滚转与偏斜不变量），同时保留等级、物品过滤与对调后的传送带/槽位连接及偏移。
- **LIFO 原子回滚**：回调内一旦抛出异常，之前的新增、拆除、连线、反转、堆叠、属性修改与 ID 分配器都会按逆序完整撤销，事务内产生的句柄也会标记为已回滚失效。
- **`BuildingDraftCollection extends BuildingCollection`**：任何接收只读 `BuildingCollection` 的辅助函数都可以直接接收 `factory.buildings`、`view.buildings` 和事务内的 `draft.buildings`。
- **生命周期守卫**：
  - 在 `editFactory` 打开期间对同一工厂重入调用 `editFactory`、`encodeFactory`、`diagnoseFactory` 或 `history.undo()`/`redo()` 会抛出 `FactoryError("EDIT_ACTIVE")`。
  - 事务结束或回滚后再操作 `FactoryDraft`、`BuildingDraftCollection` 或 `*Draft` 句柄会抛出 `FactoryError("DRAFT_CLOSED")`。

## 3. 零拷贝局部视图（`filterFactory`）与稀疏克隆（`cloneFactory`）

`filterFactory(source, selector)` 支持传入句柄/ID 数组、`ReadonlySet<number>` 或谓词 `(buildingId: number) => boolean`，创建可组合的零拷贝 `FactoryView`：

```ts
import { cloneFactory, filterFactory } from "@dspws/core";

const subset = filterFactory(factory, (id) => id <= 10);
console.log(subset.buildings.size); // 仅保留匹配建筑

// O(k) 稀疏克隆，完整保留原 ID 与视图内部连接
const independentCopy = cloneFactory(subset);
```

跨越视图边界的连接与堆叠会在读取、解析器、诊断、快照、蓝图导出、`cloneFactory` 与 `draft.merge` 中自动屏蔽。

## 4. 刚体模块合入（`draft.merge`）

`draft.merge(source, options?: FactoryMergeOptions)` 将独立的 `source`（`Factory` 或 `FactoryView`）中的所有建筑、配置、内部连接与堆叠按 `{ origin, anchor, yaw }` 刚体变换合入当前事务，返回 `FactoryMergeResult`（`{ buildings: ReadonlyMap<number, AnyBuildingDraft> }`）：

```ts
editFactory(target, (draft) => {
  const { buildings: idMap } = draft.merge(moduleView, {
    origin: { x: 0, y: 0, z: 0 },
    anchor: { x: 20, y: 0, z: 0 },
    yaw: 90,
  });

  // 在同一事务内直接把接缝传送带连到目标带
  const targetBelt = draft.buildings.get(existingBeltId);
  const incomingBelt = idMap.get(sourceEntryBeltId);
  if (targetBelt?.kind === "ConveyorBelt" && incomingBelt?.kind === "ConveyorBelt") {
    draft.buildings.connect(targetBelt, incomingBelt);
  }
});
```

粘贴时配合 `filterFactory` 先排除复用的接缝传送带，即可同时供 `diagnoseMerge` 与 `draft.merge` 无冲突复用。
