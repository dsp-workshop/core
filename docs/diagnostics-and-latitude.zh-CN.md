# 碰撞诊断与行星纬度校验

[English](./diagnostics-and-latitude.md) | 简体中文

`@dspws/core` 提供两个纯 TypeScript、无副作用的诊断入口，完整对齐《戴森球计划》原版蓝图粘贴校验规则：

- `diagnoseFactory(factory: FactoryView, options?: DiagnoseOptions): readonly Diagnostic[]`
- `diagnoseMerge(target: FactoryView, source: FactoryView, options?: DiagnoseMergeOptions): readonly MergeDiagnostic[]`

## 基本用法

```ts
import {
  DiagnosticLatitudeMode,
  diagnoseFactory,
  diagnoseMerge,
  filterFactory,
} from "@dspws/core";

// 1. 校验整张工厂在目标最高纬度 45° 下的全部规则（以 y = 0 为中心、随纬度动态压缩）
const issues = diagnoseFactory(factory, {
  maxLatitude: 45,
  latitudeMode: DiagnosticLatitudeMode.Dynamic,
  latitudeCenterY: 0,
});

// 2. 粘贴预览：先排除复用的接缝传送带，再以最窄基准执行刚体合入诊断
const incomingView = filterFactory(moduleFactory, (id) => !reusedSeamIds.has(id));
const mergeIssues = diagnoseMerge(targetFactory, incomingView, {
  origin: { x: 0, y: 0, z: 0 },
  anchor: { x: 24, y: 0, z: 0 },
  yaw: 90,
  maxLatitude: 46.8,
  latitudeMode: DiagnosticLatitudeMode.Narrowest,
  latitudeCenterY: 0,
});
```

`diagnoseMerge` 同时检查 `source` 对 `target` 的冲突以及 `source` 内部自冲突，返回双侧 `MergeDiagnostic`（`{ code, source: DiagnosticRef[], target: DiagnosticRef[] }`）。目标辅助索引（`StoreMergeAuxIndex`）与源侧自检结果按版本号缓存，保证大图拖动粘贴虚影时流畅无卡顿。

## 全部 `25` 项诊断码（`DiagnosticCode`）

| 分类 | 诊断码 | 原版校验规则 |
| --- | --- | --- |
| **碰撞与重叠** | `COLLIDE` | 基于动态 BVH 的 3D SAT OBB–OBB / 球–OBB 建造碰撞体检测（含纬度经向压缩）。 |
| | `BELT_OVERLAP` | 同级传送带节点落入同一 `0.2 m` 球面蓝图去重桶。 |
| **支撑与边界** | `NEED_GROUND` | 悬空建筑缺少地面或有效下层堆叠支撑。 |
| | `NEED_DEPOT` | 物流配送器正下方缺少同朝向顶层大小储物仓。 |
| | `STACK_LIMIT` | 垂直堆叠超出上限（常规 `8` 层，研究站 `15` 层）。 |
| | `OUT_OF_HEIGHT` | 建筑高度超出允许范围。 |
| | `OUT_OF_LATITUDE_BOUNDS` | 建筑南北位置落在目标纬度安全带 `[latitudeCenterY - cap/2, latitudeCenterY + cap/2]` 之外。 |
| **带口、槽位与分拣器** | `PORT_OCCUPIED` | 传送带接入的建筑带口已被占用。 |
| | `PORT_CONFLICT` | 传送带端点侵入相邻建筑带口或拐角走廊且方向冲突。 |
| | `SLOT_OCCUPIED` | 分拣器接入的建筑槽位已被占用。 |
| | `SORTER_TOO_CLOSE` | 分拣器跨度小于最小允许距离。 |
| | `SORTER_TOO_FAR` | 分拣器跨度大于最大允许距离。 |
| | `SORTER_TOO_SKEW` | 分拣器端点偏角超出允许范围。 |
| | `SORTER_BELT_TOO_FAR` | 分拣器端点距所连传送带中心线过远。 |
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

## 行星纬度诊断选项（`DiagnoseOptions`）

- **`maxLatitude`**（`0` 至 `90` 度，内部钳制到星球最高可建造行 `88.2°`）：
  - `0` 或省略：纯 `0°` 赤道基准——不限南北容量、全局 `scaleX = 1`、诊断结果不随纬度变化。
  - `> 0`：按原版 11 个星球经度分区带（`0.36°/行`）连续计算，并校验 `[latitudeCenterY - cap/2, latitudeCenterY + cap/2]` 安全带容量。
- **`latitudeMode`**（`DiagnosticLatitudeMode`）：
  - `DiagnosticLatitudeMode.Dynamic`（默认，随纬度动态基准）：按每个建筑相对 `latitudeCenterY` 的真实行号计算东西向压缩比（上限锁在 `<= 1`，避免非赤道带南缘变宽掩盖赤道碰撞）；越界建筑报 `OUT_OF_LATITUDE_BOUNDS` 并回退为 `[0°, maxLatitude]` 累计最窄压缩比。
  - `DiagnosticLatitudeMode.Narrowest`（最窄为基准）：所有建筑统一按 `[0°, maxLatitude]` 累计最窄压缩比校验，同时检查南北容量安全带，适合通用蓝图设计。
- **`latitudeCenterY`**：安全带的固定南北中心坐标 `y`；省略时自动取当前工厂包围盒中点 `(minY + maxY) / 2`（空工厂为 `0`）。
