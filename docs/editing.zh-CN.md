# 事务编辑

[English](./editing.md) | 简体中文

本文介绍 `@dspws/core` 的读写分离编辑内核：`createFactory`、`editFactory`、`draft.buildings.*`、`draft.merge`、LIFO 原子回滚与生命周期守卫。

## 1. 只读句柄与领域集合

`Factory` 仅暴露严格只读的领域集合：

- `factory.buildings`（`FactoryBuildingCollection`）：
  - `.size`：`O(1)` 获取活跃建筑数。
  - `.get(id)`：`O(1)` 按稳定建筑 ID 获取轻量只读句柄（不存在或被视图过滤则返回 `undefined`）。
  - `.has(id)`：`O(1)` 成员判断，不分配句柄对象。
  - `[Symbol.iterator]()`：按紧凑槽位顺序迭代活跃句柄（`for (const b of factory.buildings)`）。
  - `.columns`：零拷贝 `BuildingColumns` SoA 列存视图（详见 [列式存储](./columns.zh-CN.md)）。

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

`draft.buildings.reverse` 可以在不改变 `buildingId` 和世界坐标的前提下原地反转货物流向：

- 传入传送带时，会原地反转它所属的整条主带，保留标记、挂接分拣器与偏移、空间附属建筑、闭环和中段支路 T 型合流。水平 `yaw` 会重新计算，倾角 `tilt` 取反。两端设施端口按原版双向端口规则翻转（仅在汇流冲突时断开），支路上原本的外部下游合流也会断开。
- 传入分拣器时，会原地对调 `input <-> output`，并将两端四元数绕局部 up 轴旋转 `180°`，保持俯仰、`±90°` 滚转和偏斜不变量。等级、物品过滤以及对调后的传送带/槽位连接与偏移保持不变。

回调内一旦抛出异常，之前的新增、拆除、连线、反转、堆叠、属性修改和 ID 分配器都会按 LIFO 逆序撤销，事务内创建的句柄也会随即失效。

`BuildingDraftCollection extends BuildingCollection`，因此接收只读 `BuildingCollection` 的辅助函数可以直接传入 `factory.buildings`、`view.buildings` 或事务内的 `draft.buildings`。

生命周期守卫负责拦截重入和过期调用：

- `editFactory` 仅支持同步回调，不支持异步返回后继续修改草稿。
- 调用 `draft.buildings.remove()` 删除建筑前，必须先断开所有连线（`draft.buildings.disconnectAll(b)`）并解除该建筑及其上方 `b.stackTop` 的堆叠，否则抛出 `FactoryError("INVALID_STATE")`。
- `editFactory` 打开期间，对同一工厂调用 `editFactory`、`diagnoseFactory`、`diagnoseMerge`、`encodeFactory`、`cloneFactory`、`factoryToBlueprint` 或 `history.undo()`/`redo()` 会抛出 `FactoryError("EDIT_ACTIVE")`。
- 事务结束或回滚后，`*Draft` 句柄不再允许写入；继续修改 `FactoryDraft`、`BuildingDraftCollection` 或 `*Draft` 句柄会抛出 `FactoryError("DRAFT_CLOSED")`。

## 3. 行星模块合入（`draft.merge`）

`draft.merge(source, options?: FactoryMergeOptions)` 按行星放置规则把 `source`（`Factory` 或 `FactoryView`）里的建筑、配置、内部连接与堆叠合入当前事务。`origin` 与 `anchor` 默认为 `{ x: 0, y: 0, z: 0 }`，`yaw` 默认为 `0`；当 `origin` 等于 `anchor` 且 `yaw` 为 `0` 时，视为恒等放置。合入过程会自动处理跨纬度经度步距重缩放、`[0, 1000)` 经度环绕以及槽位分拣器重吸附。

坐标映射分三种情况。当 `origin` 与 `anchor` 位于同一精确极点（`y = ±250`）时，`yaw` 与经度偏移会合成为绕行星自转轴的刚体旋转，保持各建筑的纬行和到极点的球面距离不变。其余摆放沿用原版经纬格映射：单区源按 `(anchor.x + rx * dstStepX, anchor.y + ry)` 缩放到目标带步距，多区源保持赤道单位按 `(anchor.x + rx * xScale, anchor.y + ry)` 映射以维持回归线刚性对齐；因此把非极点水平跨度直接贴到退化的 `y = ±250` 纬圈上会塌缩到极点，并由 `diagnoseMerge` 按原版行为报出 `BELT_OVERLAP` / `COLLIDE`。此外，精确极点（`|y| ≈ 250`）的原版切平面基不随经度旋转，任何落到极点的建筑与分拣器端都会在 `options.yaw` 之外额外补偿极点基转角，使世界朝向与周围经线保持一致。

该方法返回 `FactoryMergeResult`（`{ buildings: ReadonlyMap<number, AnyBuildingDraft> }`），并支持自合并（`draft.merge(factory)` 或同一工厂的 `filterFactory` 局部视图，方便画布内复制粘贴），写入目标存储前会先拍取源快照：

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

粘贴时可以先用 `filterFactory`（详见 [局部视图](./views.zh-CN.md)）排除复用的接缝传送带，再把得到的视图同时传给 `diagnoseMerge` 和 `draft.merge`。
