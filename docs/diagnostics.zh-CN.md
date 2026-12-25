# 规则诊断

[English](./diagnostics.md) | 简体中文

`@dspws/core` 提供两个纯 TypeScript、无副作用的诊断入口，完整对齐《戴森球计划》原版蓝图粘贴校验规则：

- `diagnoseFactory(factory: FactoryView, options?: DiagnoseOptions): readonly Diagnostic[]`
- `diagnoseMerge(target: FactoryView, source: FactoryView, options?: DiagnoseMergeOptions): readonly MergeDiagnostic[]`

## 1. 基本用法

```ts
import {
  DiagnosticLatitudeMode,
  diagnoseFactory,
  diagnoseMerge,
  filterFactory,
} from "@dspws/core";

// 1. 校验整张工厂在目标最高纬度 45° 下的全部规则（以 y = 0 为分区中轴、随纬度动态压缩）
const issues = diagnoseFactory(factory, {
  maxLatitude: 45,
  latitudeMode: DiagnosticLatitudeMode.Dynamic,
});

// 2. 粘贴预览：先排除复用的接缝传送带，再以最窄基准执行刚体合入诊断
const incomingView = filterFactory(moduleFactory, (id) => !reusedSeamIds.has(id));
const mergeIssues = diagnoseMerge(targetFactory, incomingView, {
  origin: { x: 0, y: 0, z: 0 },
  anchor: { x: 24, y: 0, z: 0 },
  yaw: 90,
  maxLatitude: 46.8,
  latitudeMode: DiagnosticLatitudeMode.Narrowest,
});
```

`diagnoseMerge` 同时检查 `source` 对 `target` 的冲突以及 `source` 内部自冲突，返回双侧 `MergeDiagnostic`（`{ code, source: DiagnosticRef[], target: DiagnosticRef[] }`）。其诊断结论与实际合并后再调用 `diagnoseFactory` 完全一致（并按 `source` / `target` 归属拆分引用），同时按版本号缓存目标辅助索引与源侧自检结果，避免拖动粘贴虚影时每帧全量扫描大图。

若参与诊断的任一工厂正处于未提交的 `editFactory` 事务中，`diagnoseFactory` 与 `diagnoseMerge` 会抛出 `FactoryError("EDIT_ACTIVE")`。

## 2. 全部 `28` 项诊断码（`DiagnosticCode`）

| 分类 | 诊断码 | 原版校验规则 |
| --- | --- | --- |
| **碰撞与重叠** | `COLLIDE` | 基于动态 BVH 的 3D SAT OBB–OBB / 球–OBB 建造碰撞体检测（含纬度经向压缩）。 |
| | `BELT_OVERLAP` | 同级传送带节点落入同一 `0.2 m` 球面蓝图去重桶。 |
| | `SORTER_OVERLAP` | 同级分拣器的加权端点向量 `(71/81)·p1 + 1.4234567·p2` 落入同一 `0.2 m` 蓝图去重桶（与滚转角无关）。 |
| **支撑与边界** | `NEED_GROUND` | 悬空建筑缺少地面或有效下层堆叠支撑。 |
| | `NEED_DEPOT` | 物流配送器正下方缺少同朝向顶层大小储物仓。 |
| | `STACK_LIMIT` | 垂直堆叠超出上限（常规 `8` 层，研究站 `15` 层）。 |
| | `OUT_OF_HEIGHT` | 建筑高度超出允许范围。 |
| | `OUT_OF_LATITUDE_BOUNDS` | 建筑南北位置落在以 `y = 0` 为中轴的目标纬度安全带 `[-cap/2, +cap/2]` 之外（所有越界建筑聚合在单条诊断的 `refs` 中）。 |
| | `OUT_OF_LONGITUDE_BOUNDS` | 工厂东西总跨度超出目标纬度带的星球经度周长（赤道 `1000` 格至极地 `40` 格，经度平移不变；所有越界建筑聚合在单条诊断的 `refs` 中）。 |
| **带口、槽位与分拣器** | `PORT_OCCUPIED` | 传送带接入的建筑带口已被占用。 |
| | `PORT_CONFLICT` | 传送带端点侵入相邻建筑带口或拐角走廊且方向冲突。 |
| | `SLOT_OCCUPIED` | 分拣器接入的建筑槽位已被占用。 |
| | `SORTER_TOO_CLOSE` | 分拣器跨度小于最小允许距离。 |
| | `SORTER_TOO_FAR` | 分拣器跨度大于最大允许距离。 |
| | `SORTER_TOO_SKEW` | 分拣器端点偏角超出允许范围。 |
| | `SORTER_BELT_TOO_FAR` | 分拣器端点距所连传送带中心线过远。 |
| | `SORTER_BURIED` | 倾角过大的分拣器两端顶点法向同时低于行星地表（`MayBeBuried`）。 |
| **设施间距与上限** | `STATION_TOO_CLOSE` | 行星站间距 `< 15 m`，涉及星际站 `< 29 m`。 |
| | `ADVANCED_MINER_TOO_CLOSE` | 大型采矿机距行星站 `< 25 m` 或距星际站 `< 29 m`。 |
| | `EJECTOR_TOO_CLOSE` | 电磁轨道弹射器间距 `< 10.6 m`。 |
| | `EJECTOR_BLOCKED` | 顶高 `> 4.9 m` 的建筑侵入弹射器炮口净空区（`7.2 m + 半径`，大矿机 `14.6 m`）。 |
| | `POWER_TOO_CLOSE` | 非蓄电池电力节点间距 `< 3.5 m`。 |
| | `WIND_TOO_CLOSE` | 风力涡轮机间距 `< 10.5 m`。 |
| | `GEOTHERMAL_TOO_CLOSE` | 地热发电站间距 `< 12 m`。 |
| | `PLASMA_TOO_CLOSE` | 近程等离子炮塔距其他等离子炮塔 `< 10.5 m`。 |
| | `SHIELD_TOO_CLOSE` | 行星护盾发生器间距 `< 36 m`。 |
| | `BATTLE_BASE_TOO_CLOSE` | 战场分析基站间距 `< 10 m`。 |
| | `EXCEEDED_MAXIMUM` | 超出单星数量上限（行星护盾 `80` 座、全息信标 `256` 座）。 |

## 3. 行星纬度诊断选项（`DiagnoseOptions`）

`DiagnoseOptions` 会严格校验参数：`maxLatitude` 必须为 `[0, 90]` 内的有限数字，`latitudeMode` 必须为 `DiagnosticLatitudeMode.Dynamic` 或 `DiagnosticLatitudeMode.Narrowest`，非法参数直接抛出 `FactoryError`。

- **`maxLatitude`**（`0` 至 `90` 度，内部钳制到星球最高可建造行 `88.2°`）：
  - `0` 或省略：纯 `0°` 赤道基准，不限南北与东西容量、全局 `scaleX = 1`，诊断结果不随纬度变化。
  - `> 0`：按原版 11 个星球经度分区带（`0.36°/行`）连续计算，校验以 `y = 0` 为中轴的南北安全带 `[-cap/2, +cap/2]`（`OUT_OF_LATITUDE_BOUNDS`）以及东西经度总跨度（`OUT_OF_LONGITUDE_BOUNDS`）。这两项边界诊断会将全部越界建筑聚合进单条 `Diagnostic.refs`，避免高纬度大厂产生数千条重复诊断。
- **`latitudeMode`**（`DiagnosticLatitudeMode`）：
  - `DiagnosticLatitudeMode.Dynamic`（默认，随纬度动态基准）：按每个建筑在 `y = 0` 中轴坐标系下的真实行号计算东西向压缩比（上限锁在 `<= 1`，避免非赤道带南缘变宽掩盖赤道碰撞）；越界建筑报 `OUT_OF_LATITUDE_BOUNDS` 并回退为 `[0°, maxLatitude]` 累计最窄压缩比。
  - `DiagnosticLatitudeMode.Narrowest`（最窄为基准）：所有建筑统一按 `[0°, maxLatitude]` 累计最窄压缩比校验，同时检查南北与东西分区容量，适合通用蓝图设计。
