# 蓝图投影

[English](./blueprint.md) | 简体中文

`blueprintToFactory` 与 `factoryToBlueprint` 用于在 `@dspws/core` 工厂与 `@dspws/blueprint` 原生 `Blueprint` 对象之间执行无损双向投影。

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

- **支持范围**：单区域平面蓝图，覆盖全部 48 类 / 60 种行星可建造建筑。跨区域/多区域蓝图抛出 `FactoryError("INVALID_BLUEPRINT")`，未知或非行星建筑抛出 `FactoryError("UNSUPPORTED_BUILDING")`。
- **地基改造数据（`reformData`）**：`@dspws/core` 暂不建模地基与地形改造矩形（`BPReformData`）；`blueprintToFactory` 导入时会忽略 `blueprint.reformData`，`factoryToBlueprint` 导出也不包含地基数据（如需读取或无损保留地基数据，请直接使用 `@dspws/blueprint`）。
- **原版细节还原**：
  - 导出时自动负坐标重定位与平移后 `float32` 精度复检。
  - 垂直传送带微坡度规整与导出还原。
  - 分拣器双端欧拉角俯仰/偏航/滚转无损往返与槽位自动吸附。
  - 四向分流器优先口/过滤与物流塔输出端口绑定的两阶段连线后恢复。
  - 完整保留流速监测器 128-int 参数、储物仓/战场分析基站格位过滤与分区、炮塔目标优先级/分组以及全息信标 UTF-8 文本。
