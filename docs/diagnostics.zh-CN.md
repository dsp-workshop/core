# 规则诊断

[English](./diagnostics.md) | 简体中文

`@dspws/core` 提供两个纯 TypeScript、无副作用的诊断入口，在统一球面行星坐标模型下对齐《戴森球计划》原版蓝图粘贴校验规则：

- `diagnoseFactory(factory: FactoryView): readonly Diagnostic[]`
- `diagnoseMerge(target: FactoryView, source: FactoryView, options?: FactoryMergeOptions): readonly MergeDiagnostic[]`

## 1. 基本用法

```ts
import {
  diagnoseFactory,
  diagnoseMerge,
  filterFactory,
} from "@dspws/core";

// 1. 按工厂在球面行星上的真实坐标 (x_eq, y_lat, z) 执行全规则诊断
const issues = diagnoseFactory(factory);

// 2. 粘贴预览：排除复用的接缝传送带，并检验跨纬度带或旋转摆放的兼容性
const incomingView = filterFactory(moduleFactory, (id) => !reusedSeamIds.has(id));
const mergeIssues = diagnoseMerge(targetFactory, incomingView, {
  origin: { x: 0, y: 0, z: 0 },
  anchor: { x: 24, y: 105, z: 0 },
  yaw: 90,
});
```

`diagnoseMerge` 同时评估 `source` 对 `target` 的冲突以及变换后的 `source` 内部自冲突，返回双侧 `MergeDiagnostic`（`{ code, source: DiagnosticRef[], target: DiagnosticRef[] }`）。传入空的 `target` 即可在不复制、不修改源工厂的情况下，验证源模块摆放在任意目标纬度带或朝向时的兼容性。

若参与诊断的任一工厂正处于未提交的 `editFactory` 事务中，`diagnoseFactory` 与 `diagnoseMerge` 会抛出 `FactoryError("EDIT_ACTIVE")`。

## 2. 全部 `30` 项诊断码（`DiagnosticCode`）

| 分类 | 诊断码 | 原版校验规则 |
| --- | --- | --- |
| **碰撞与重叠** | `COLLIDE` | 球面行星上的 3D 建造碰撞体检测（OBB–OBB 与球–OBB）。 |
| | `BELT_OVERLAP` | 同级传送带节点落入同一 `0.2 m` 球面蓝图去重桶。 |
| | `SORTER_OVERLAP` | 同级分拣器的加权端点向量 `(71/81)·p1 + 1.4234567·p2` 落入同一 `0.2 m` 蓝图去重桶（与滚转角无关）。 |
| **支撑与边界** | `NEED_GROUND` | 必须贴地建造的建筑偏离地表超过 `±0.5 m`（`±0.375` 层），或缺少有效下层堆叠支撑。 |
| | `NEED_DEPOT` | 物流配送器正下方缺少朝向角差 `<= 0.01°` 的顶层大小储物仓。 |
| | `STACK_LIMIT` | 垂直堆叠超出上限（常规 `8` 层，研究站 `15` 层），同时校验堆叠层数与高度索引。 |
| | `OUT_OF_HEIGHT` | 建筑主坐标距地表半径高度超出允许范围（`1.0 m` 至 `264.5 m`，对齐原版蓝图粘贴）。 |
| | `OUT_OF_LATITUDE_BOUNDS` | 建筑南北位置超出星球可建造行范围（`[-250, +250]`，即 `±90°`）。同一批越界建筑聚合为一条诊断输出。 |
| | `OUT_OF_LONGITUDE_BOUNDS` | *(仅 `diagnoseMerge`)* 工厂东西总跨度超出目标纬度带的经度周长（赤道 `1000` 格至极地 `20` 格）。纯几何越界时引用列表可能为空。 |
| **多分区回归线** | `BLUEPRINT_AREA_CROSS_TROPIC` | *(仅 `diagnoseMerge`)* 单分区粘贴跨越回归线进入不兼容的纬度带。 |
| | `BLUEPRINT_AREA_NOT_ENOUGH_SPACE` | *(仅 `diagnoseMerge`)* 多分区粘贴超出目标纬度带的南北高度、经度周长或极区边界。 |
| | `BLUEPRINT_NOT_ALIGN_TROPIC_ANCHOR` | *(仅 `diagnoseMerge`)* 多分区粘贴的经度未能对齐回归线两侧的共享子午线锚点。 |
| | `BLUEPRINT_WRONG_TROPIC_RATIO` | *(仅 `diagnoseMerge`)* 多分区粘贴的朝向或回归线分段比例与目标边界不兼容。 |
| **带口、槽位与分拣器** | `PORT_OCCUPIED` | 传送带接入的建筑带口已被占用。 |
| | `PORT_CONFLICT` | 传送带端点侵入相邻建筑带口或拐角走廊且方向冲突。 |
| | `SLOT_OCCUPIED` | *(仅 `diagnoseMerge`)* 分拣器接入的建筑槽位已被占用（双向检查 `inputSorter` 与 `outputSorter`）。 |
| | `SORTER_TOO_CLOSE` | 分拣器跨度小于最小允许距离。 |
| | `SORTER_TOO_FAR` | 分拣器跨度大于最大允许距离。 |
| | `SORTER_TOO_SKEW` | 分拣器端点偏角超出允许范围。 |
| | `SORTER_BELT_TOO_FAR` | 分拣器端点距所连传送带中心线过远。 |
| | `SORTER_BURIED` | 倾角过大的分拣器两端顶点法向同时低于行星地表（`MayBeBuried`）。 |
| **设施间距与上限** | `STATION_TOO_CLOSE` | 行星站间距 `< 15 m`，涉及星际站 `< 29 m`。 |
| | `ADVANCED_MINER_TOO_CLOSE` | 大型采矿机距行星站 `< 25 m` 或距星际站 `< 29 m`。 |
| | `EJECTOR_TOO_CLOSE` | 电磁轨道弹射器间距 `< 10.6 m`。 |
| | `EJECTOR_BLOCKED` | *(仅 `diagnoseMerge`)* 顶高 `> 4.9 m` 的建筑侵入另一方弹射器炮口净空区（`7.2 m + 半径`，大矿机 `14.6 m`）。 |
| | `POWER_TOO_CLOSE` | 电力节点间距 `< 3.5 m`（豁免蓄电池-蓄电池配对，以及合并时外来方为蓄电池的情况）。 |
| | `WIND_TOO_CLOSE` | 风力涡轮机间距 `< 10.5 m`。 |
| | `GEOTHERMAL_TOO_CLOSE` | 地热发电站间距 `< 12 m`。 |
| | `PLASMA_TOO_CLOSE` | 近程等离子炮塔距其他等离子炮塔 `< 10.5 m`。 |
| | `SHIELD_TOO_CLOSE` | 行星护盾发生器间距 `< 36 m`。 |
| | `BATTLE_BASE_TOO_CLOSE` | 战场分析基站间距 `< 10 m`。 |
| | `EXCEEDED_MAXIMUM` | 超出单星数量上限（行星护盾 `80` 座、全息信标 `256` 座，按建筑 ID 升序截取超限引用）。 |

## 3. 统一行星坐标与跨纬度检查

工厂内的所有建筑均直接保存在标准 `segment = 200` 球面（`R = 200.2 m`、`0.36°/行`、周期经度 `[0, 1000)`）的统一行星坐标 `(x_eq, y_lat, z)` 中：

- `diagnoseFactory(factory)` 直接在建筑实际所在球面位置运行校验，原生支持 `0 / 1000` 换日线环绕与跨极区 3D 距离检测。
- `diagnoseMerge(target, source, options)` 负责跨纬度摆放检测：单分区源会自动把本地经度步距重缩放到目标纬度带（支持 `0°/90°/180°/270°` 旋转及槽位分拣器重吸附）；多分区源仅支持 `0°` 或 `180°` 朝向，按原版 `SnapTropic` 规则校验（源极侧 `areaSegments > 4` 的双分区允许按比例复用，源包含极冠 `areaSegments === 4` 的双分区及三分区及以上要求精确匹配分段序列，并校验回归线共享子午线锚点对齐与 `180°` 跨半球翻转）。若 `origin` 与 `anchor` 同处精确极点（`±250`），则按绕行星自转轴的刚体旋转处理，所有建筑留在原纬度带并按等效经度位移校验共享子午线对齐。
- `OUT_OF_LONGITUDE_BOUNDS`、`SLOT_OCCUPIED`、`EJECTOR_BLOCKED` 以及全部 4 项 `BLUEPRINT_*` 诊断码仅由 `diagnoseMerge` 产生；纯几何越界或锚点不对齐的诊断条目的 `source`/`target` 引用列表可能为空。
