# 蓝图投影

[English](./blueprint.md) | 简体中文

`blueprintToFactory` 和 `factoryToBlueprint` 用于在 `@dspws/core` 工厂与 `@dspws/blueprint` 原生 `Blueprint` 对象之间无损互转。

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

## 支持范围与保真细节

支持单区域平面蓝图，覆盖全部 48 类 / 60 种行星可建造建筑。遇到跨区域/多区域蓝图，或工厂 X/Y 跨度超过 `32767`（`INT16_MAX`）时，会抛出 `FactoryError("INVALID_BLUEPRINT")`；未知或非行星建筑抛出 `FactoryError("UNSUPPORTED_BUILDING")`；在 `editFactory` 事务未提交时调用 `factoryToBlueprint` 抛出 `FactoryError("EDIT_ACTIVE")`。

`@dspws/core` 暂不建模地基与地形改造矩形（`BlueprintReform` / 原版 `BPReformData`）。`blueprintToFactory` 导入时会忽略 `blueprint.reformData`，`factoryToBlueprint` 导出也不包含地基数据；如需读取或保留地基数据，请直接使用 `@dspws/blueprint`。

往返转换会保留以下原版细节：

- 导出时自动按整数格重定位坐标（对所有工厂，包括全正坐标工厂，统一减去 `floor(minX)` / `floor(minY)`，使最小坐标落入 `[0, 1)`），并复检平移后的 `float32` 精度。
- 垂直传送带的微坡度偏移会在 `blueprintToFactory` 导入时规整为干净的 `(x, y)` 坐标，并在 `factoryToBlueprint` 导出时自动补回。
- 分拣器双端欧拉角（俯仰、偏航、滚转）无损往返，并自动吸附到对应槽位。
- 四向分流器优先口/过滤与物流塔输出端口绑定会在连线完成后分两阶段恢复。
- 完整保留流速监测器 128-int 参数、储物仓/战场分析基站格位过滤与分区、炮塔目标优先级/分组以及全息信标 UTF-8 文本。
