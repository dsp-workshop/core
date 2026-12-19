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

## 设计不变式

- **原地对称回放**：`undo()` 直接在原工厂上原地应用逆向补丁并将正/逆向补丁交换入重做栈，不重新分配工厂。
- **空事务不入栈**：未产生实际状态变化的 `editFactory` 提交不会记录多余步骤。
- **异常回滚不入栈**：抛出异常并回滚的事务不会被记录。
- **自动内存淘汰**：超过 `maxSteps` 或 `maxBytes` 软上限时，自动从撤销栈底部淘汰最旧记录。
- **失步与生命周期保护**：
  - `undo()` / `redo()` 会校验工厂当前状态版本与历史期望版本一致；遭遇未记录的外部变更或已 `dispose()` 时抛出 `FactoryError("INVALID_STATE")`。
  - 不支持在同一 `Factory` 上同时挂载多个 `FactoryHistory` 实例并交错调用 `undo()` / `redo()`。若发生带外回放，`canUndo` / `canRedo` 仍反映当前游标位置，从而确保后续 `undo()` / `redo()` 显式抛出 `FactoryError("INVALID_STATE")` 而非静默失效。
  - 在 `editFactory` 事务进行中调用 `undo()` / `redo()` 抛出 `FactoryError("EDIT_ACTIVE")`。
- **及时释放**：若将 `FactoryHistory` 从长生命周期 `Factory` 上移除，请务必调用 `dispose()` 以避免监听器引用泄漏。
