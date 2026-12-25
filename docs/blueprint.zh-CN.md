# 蓝图投影

[English](./blueprint.md) | 简体中文

`blueprintToFactory` 和 `factoryToBlueprint` 用于在 `@dspws/core` 工厂与 `@dspws/blueprint` 原生 `Blueprint` 对象之间互转，支持单区域与多区域两种蓝图布局。

## 用法

```ts
import { BlueprintLayout, decodeBlueprint, encodeBlueprint } from "@dspws/blueprint";
import { blueprintToFactory, factoryToBlueprint, SignalIconId } from "@dspws/core";

const bp = factoryToBlueprint(factory, {
  layout: BlueprintLayout.OneIcon,
  icon0: SignalIconId.Gear,
  shortDesc: "熔炉阵列",
});
const text = encodeBlueprint(bp);

const imported = blueprintToFactory(decodeBlueprint(text));
```

## 支持范围与投影规则

支持覆盖全部 48 类 / 60 种行星可建造建筑的单区域与多区域蓝图。遇到未知或非行星物品 ID 时抛出 `FactoryError("UNSUPPORTED_BUILDING")`；在 `editFactory` 事务未提交时调用 `factoryToBlueprint` 会抛出 `FactoryError("EDIT_ACTIVE")`。

`@dspws/core` 暂不建模地基与地形改造矩形（`BlueprintReform` / 原版 `BPReformData`）。`blueprintToFactory` 导入时会忽略 `blueprint.reformData`，`factoryToBlueprint` 导出也不包含地基数据；如需读取或保留地基数据，请直接使用 `@dspws/blueprint`。

### 坐标映射与回归线分区

- **可建造范围校验**：`factoryToBlueprint` 会校验所有可见建筑端点是否落在行星可建造纬度行（`[-245, +245]`）内。
- **最小圆弧导出**：导出时自动计算覆盖所有可见建筑的最小圆弧经度跨度；若建筑环绕整颗星球，则导出完整环形区域。
- **单区域蓝图（`areas.length === 1`）**：仅位于单个纬度带内的工厂导出为单区域，使用该纬度带的本地经度步距。导入时，若 `localOffsetY` 位于 `[-80, +80]` 内，`blueprintToFactory` 直接保留原始 `(localOffsetX, localOffsetY)`（按 `stepX = 1`）；仅在超出 `[-80, +80]` 时才将 `y` 居中到该范围内。
- **多区域蓝图（`areas.length >= 2`）**：跨越多个纬度带的工厂沿原版回归线边界自动切分，并写入回归线锚点偏移。导入时，`blueprintToFactory` 根据相邻 `areaSegments` 组成的唯一回归线序列重建绝对行星纬度行，保留原版 `areaIndex = 0` 的溢出偏移，并将 `x` 归一化到 `[0, 1000)`。

### `INVALID_BLUEPRINT` 触发条件

`blueprintToFactory` 在以下情况抛出 `FactoryError("INVALID_BLUEPRINT")`：

- 区域或建筑索引重复、不连续，或引用了缺失/非法的 `areaIndex`。
- 多区域蓝图的 `areaSegments` 序列无法匹配到唯一的回归线分区序列。
- 建筑参数、配方、过滤或设施配置非法（如数值越界或带口/槽位绑定不合法）。

`factoryToBlueprint` 在以下情况抛出 `FactoryError("INVALID_BLUEPRINT")`：

- 可见建筑端点超出可建造纬度行（`[-245, +245]`）。
- 区域尺寸超出原版 `int16` 蓝图字段上限（`32767`）。
- 可见状态无法在蓝图中无歧义表达（例如重定位后的 `float32` 精度越界）。

## 往返转换保留的原版细节

- 垂直传送带的微坡度偏移会在导入时规整为干净的 `(x, y)` 坐标，并在导出时自动补回。
- 分拣器双端欧拉角（俯仰、偏航、滚转）无损往返，并自动吸附到对应槽位。
- 四向分流器优先口/过滤与物流塔输出端口绑定会在连线完成后分两阶段恢复。
- 完整保留流速监测器 128-int 参数、储物仓/战场分析基站格位过滤与分区、炮塔目标优先级/分组以及全息信标 UTF-8 文本（`word`、`tags`、`name`、`comment`、`commentColors`）。
