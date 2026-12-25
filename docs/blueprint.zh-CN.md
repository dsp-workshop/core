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

- **可建造范围校验**：`factoryToBlueprint` 会校验所有可见建筑端点是否落在行星可建造纬度行（`[-250, +250]`）内。
- **最小圆弧与极点导出**：导出时按所有非极点可见建筑计算最小经度圆弧，布局环绕整颗星球时导出完整环形区域。精确极点端点（`|y| ≈ 250`）在球面上退化为单点，无论单区域还是多区域导出，都不参与圆弧宽度统计，且 `localOffsetX` 统一写为 `0`。
- **单区域蓝图（`areas.length === 1`）**：落在同一纬度带内的工厂导出为单区域，使用该带本地经度步距。原版单区域蓝图不记录带内绝对纬行：导入赤道蓝图（`areaSegments === 200`）时，只要 `localOffsetY` 位于 `[-80, +80]` 就按 `stepX = 1` 保留原始坐标，越界时才居中到 `[-80, +80]`；导入非赤道蓝图时，则按原生 `stepX` 投影到北半球对应纬度带并把 `x` 归一化到 `[0, 1000)`，默认落在 `band.firstRow`。因此高度小于带容量的布局导出再回导会停在 `band.firstRow`，同时保持相对几何不变。若在 `band.firstRow` 存在显式连线超出原版距离上限，导入器会在带内向极点方向移动起始行直到全部连线合法；若带内所有行都无法满足，则抛出 `INVALID_BLUEPRINT`。
- **多区域蓝图（`areas.length >= 2`）**：跨越多个纬度带的工厂沿原版回归线边界自动切分，并写入回归线锚点偏移。导入时，`blueprintToFactory` 根据相邻 `areaSegments` 组成的唯一回归线序列重建绝对行星纬度行，保留原版 `areaIndex = 0` 的溢出偏移，并将 `x` 归一化到 `[0, 1000)`。

### `INVALID_BLUEPRINT` 触发条件

`blueprintToFactory` 在以下情况抛出 `FactoryError("INVALID_BLUEPRINT")`：

- 区域或建筑索引重复、不连续、`parentIndex` 非法，或引用了缺失/非法的 `areaIndex`。
- 单区域蓝图的 `areaSegments` 未知，或高度超出对应纬度带的行容量。
- 多区域蓝图的 `areaSegments` 序列无法匹配到唯一的回归线分区序列。
- 建筑参数、配方、过滤或设施配置非法（如数值越界或带口/槽位绑定不合法）。

`factoryToBlueprint` 在以下情况抛出 `FactoryError("INVALID_BLUEPRINT")`：

- 可见建筑端点超出可建造纬度行（`[-250, +250]`）。
- 区域尺寸超出原版 `int16` 蓝图字段上限（`32767`）。
- 可见状态无法在蓝图中无歧义表达（例如重定位后的 `float32` 精度越界）。

## 往返转换保留的原版细节

- 垂直传送带的微坡度偏移会在导入时规整为干净的 `(x, y)` 坐标，并在导出时自动补回。
- 分拣器双端欧拉角（俯仰、偏航、滚转）无损往返，并自动吸附到对应槽位。
- 四向分流器优先口/过滤与物流塔输出端口绑定会在连线完成后分两阶段恢复。
- 完整保留流速监测器 128-int 参数、储物仓/战场分析基站格位过滤与分区、炮塔目标优先级/分组以及全息信标 UTF-8 文本（`word`、`tags`、`name`、`comment`、`commentColors`）。
