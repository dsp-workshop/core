# 局部视图

[English](./views.md) | 简体中文

`filterFactory` 用于在现有 `Factory` 或 `FactoryView` 上构建可组合、零拷贝的局部视图（`FactoryView`）；`cloneFactory` 则以 `O(k)` 复杂度把任意视图克隆成独立的 `Factory`。

## 1. 零拷贝过滤（`filterFactory`）

`filterFactory(source, selector)` 支持传入建筑句柄/ID 数组、`ReadonlySet<number>` 或谓词 `(buildingId: number) => boolean`：

```ts
import { cloneFactory, filterFactory } from "@dspws/core";

const subset = filterFactory(factory, [1, 2, 3, 4, 5]);
console.log(subset.buildings.size); // 仅保留匹配建筑

// 视图支持继续组合过滤，不拷贝底层缓冲区
const beltSubset = filterFactory(subset, (id) => subset.buildings.get(id)?.kind === "ConveyorBelt");
```

- 传入数组或 `ReadonlySet<number>` 选择器时，会立即拍取 ID 快照，克隆复杂度为 `O(k log k)`；传入谓词 `(buildingId: number) => boolean` 时，扫描与克隆会实时求值，复杂度为 `O(N)`。
- `FactoryView.buildings` 仅暴露 `size`、`get`、`has` 与迭代接口，不包含 `.columns`（紧凑 SoA 列仅存在于 `Factory.buildings`）。
- 跨越视图边界的连线与堆叠会在句柄读取、懒解析器、规则诊断（`diagnoseFactory` / `diagnoseMerge`）、二进制快照（`encodeFactory`）、蓝图导出（`factoryToBlueprint`）、`cloneFactory` 与 `draft.merge` 中一致屏蔽为 `undefined` 或省略。
- 当 `Splitter` 的优先输入/输出口所连传送带落在 `FactoryView` 边界之外时，`cloneFactory`、`draft.merge`、`encodeFactory` 与 `factoryToBlueprint` 会把该优先口降级为内部优先/过滤预设，避免裁剪视图后丢失优先配置。
- 视图直接引用原工厂存储并实时感知已提交的变更，不复制底层 TypedArray 列。

## 2. 稀疏克隆（`cloneFactory`）

`cloneFactory(source)` 将完整 `Factory` 或局部 `FactoryView` 克隆为完全独立的 `Factory`：

```ts
// 稀疏克隆，完整保留原建筑 ID、ID 分配器高水位与视图内部连接
const independentCopy = cloneFactory(subset);
```

- 对数组或 `ReadonlySet` 选择器耗时为 `O(k log k)`（仅与视图内建筑数 `k` 相关）；对纯谓词选择器耗时为 `O(N)`（与原厂总规模 `N` 相关）。
- 完整保留原 `buildingId`、ID 分配器高水位（`nextId`）、配置、内部连线与内部堆叠，自动剔除跨边界链接。
- 常用于选区剪贴板、局部子蓝图导出，以及粘贴前先过滤掉复用接缝传送带再送入 `diagnoseMerge` / `draft.merge`（详见 [事务编辑](./editing.zh-CN.md)）。
- 在底层工厂存在活跃 `editFactory` 事务期间调用 `cloneFactory` 会抛出 `FactoryError("EDIT_ACTIVE")`。
