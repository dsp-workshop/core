# 增量撤销 / 重做历史（`createHistory`）

[English](./history.md) | 简体中文

`createHistory(factory, options?: HistoryOptions)` 为 `Factory` 挂载被动事务监听器，以 `O(Δ)` 增量补丁自动记录每次已提交的 `editFactory` 事务。

## 基本用法

```ts
import { createFactory, createHistory, editFactory, ItemId } from "@dspws/core";

const factory = createFactory();
const history = createHistory(factory, {
  maxSteps: 200,
  maxBytes: 64 * 1024 * 1024, // 64 MiB 软内存上限
});

editFactory(factory, (draft) => {
  draft.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 0, z: 0 } });
});

console.log(history.canUndo, history.cursor, history.steps.length); // true, 1, 1
history.undo(); // O(delta) 撤销
history.redo(); // O(delta) 重做

history.clear();   // 清空历史栈，保持监听
history.dispose(); // 永久解绑监听器
```

## 行为约束

- `undo()` 直接在原工厂上回退已记录的步骤，不重新分配工厂。
- 在 `undo()` 之后提交新的 `editFactory` 编辑，会截断 `history.cursor` 之后的重做记录。
- 没有产生实际状态变化的 `editFactory` 提交不会记录空步骤。
- 抛出异常并回滚的事务不会进入历史记录。
- `maxBytes` 是软预算：即使单步本身超出 `maxBytes`，历史栈也会至少保留 1 步。超出 `maxSteps` 或 `maxBytes` 时从撤销栈底部淘汰最旧记录，淘汰也可能在 `undo()` 或 `redo()` 期间触发。
- `history.clear()` 会清空全部撤销/重做记录并保持监听；若追踪器已与工厂失步，调用 `clear()` 也会将其重新同步到当前修订版。
- `undo()` 和 `redo()` 会校验工厂当前状态版本与期望版本一致；遭遇未记录的外部变更或已调用 `dispose()` 时，会抛出 `FactoryError("INVALID_STATE")`。
- 不支持在同一个 `Factory` 上同时挂载多个 `FactoryHistory` 实例并交错调用 `undo()` / `redo()`。如果其他地方直接回放了工厂状态，`canUndo` 和 `canRedo` 仍反映当前游标位置，后续 `undo()` / `redo()` 会显式抛出 `FactoryError("INVALID_STATE")`，而不是静默显示为不可用。
- 在 `editFactory` 事务进行中调用 `undo()` / `redo()` 会抛出 `FactoryError("EDIT_ACTIVE")`。

从长生命周期 `Factory` 上丢弃 `FactoryHistory` 实例时，记得调用 `dispose()` 释放监听引用。
