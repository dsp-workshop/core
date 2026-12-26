# `@dspws/core`

[English](./README.md) | 简体中文

`@dspws/core` 是纯 ES2024 TypeScript 编写的《戴森球计划》工厂微内核，底层采用紧凑的 Structure-of-Arrays（SoA）内存布局。它提供事务编辑、零拷贝视图、增量撤销/重做、原版规则碰撞与间距诊断、二进制快照编解码以及无损蓝图投影。

属于 [戴森工坊（DSP Workshop）](https://dspws.net) 开源生态（[`@dspws/blueprint`](https://github.com/dsp-workshop/blueprint) · [`@dspws/catalog`](https://github.com/dsp-workshop/catalog) · [`@dspws/core`](https://github.com/dsp-workshop/core)）。

## 核心特性

- 纯 ES2024 实现，零 Node 与 DOM 依赖，在浏览器、Web Worker 和 Node.js（`>=22`）中行为一致。
- 仅通过公开包契约依赖 [`@dspws/blueprint`](https://github.com/dsp-workshop/blueprint) 与 [`@dspws/catalog`](https://github.com/dsp-workshop/catalog)。
- 覆盖全部 48 种 `BuildingKind`、60 种行星可建造物品，涵盖物流、生产、电力、采集、戴森球发射、防御作战和全息信标。
- 使用紧凑的 TypedArray 列式存储（`Float32Array`、`Int32Array`、`Uint16Array`、`Uint8Array`）和 swap-remove 紧缩布局。`factory.buildings.columns` 与 `slotOf(id)` 支持零分配线性扫描与 `O(1)` 索引，`factory.buildings` 也提供 `O(1)` 的 `.get(id)`、`.has(id)` 和 `.size`。
- 读写严格分离：`Factory` 和 `FactoryView` 只暴露只读句柄；增删、连线、原地反转传送带链与分拣器方向（`reverse`）、堆叠等修改只能在 `editFactory(factory, draft => ...)` 内的 `draft.buildings` 上进行。异常时按 LIFO 完整回滚，也支持用 `draft.merge(source, options)`（返回 `{ buildings }`）按行星放置规则（跨纬度步距重缩放、`[0, 1000)` 经度环绕和槽位分拣器重吸附）合入蓝图模块。
- `filterFactory(source, selector)` 零拷贝构造局部视图（`FactoryView`），自动屏蔽视口外的连接与堆叠关系，可直接用于分析解析、规则诊断、快照序列化、蓝图导出、`O(k)` 稀疏克隆与合并。
- `createHistory(factory, options)` 自动以 `O(Δ)` 增量补丁记录每次已提交的 `editFactory` 事务，支持 `undo()`、`redo()`、`clear()`、`dispose()` 以及 `maxSteps`、`maxBytes` 上限。
- 建筑句柄自带按版本号缓存的懒解析方法，包括传送带贝塞尔中心线（`resolvePath()`）、主输入带（`resolveMainInputBelt()`）、带挂附属建筑（`resolveAttachedTrafficMonitors()` / `resolveAttachedSprayCoaters()` / `resolveAttachedTurrets()`）、电网互联与供电覆盖（`resolveConnectedPowerNodes()` / `resolvePoweredBuildings()` / `resolvePowerSuppliers()`）以及采矿、抽水作业范围等。
- `diagnoseFactory(view)` 和 `diagnoseMerge(target, source, options)` 在统一球面行星模型下实现 30 项原版蓝图粘贴规则，涵盖三维建造碰撞、原版 `BELT_OVERLAP` 去重桶、地面/堆叠/储物仓支撑、高度与经纬度边界、多分区回归线对齐/比例/空间规则、带口/槽位冲突、分拣器跨度与偏角、各类设施最小间距、弹射器弹道净空以及单星数量上限。
- `encodeFactory` / `decodeFactory` 可将完整工厂或过滤视图序列化为带 CRC-32 校验的未压缩 `"DSPW"` v1 二进制快照。
- `blueprintToFactory` 与 `factoryToBlueprint` 支持全部 23 个行星纬度分区（含南北极冠）的单区域与多区域原生蓝图互转，保留全部 48 类建筑、导入原样保留垂直传送带坐标（导出时补回微坡度偏移）、分拣器双端欧拉角姿态、物流塔/配送器/炮塔/基站/信标/监测器参数、堆叠关系以及原生回归线分区切分与重构。

## 安装

```bash
pnpm add @dspws/core @dspws/blueprint @dspws/catalog
```

## 支持的建筑类型（`48` 类 / `60` 种物品）

| 分类 | `BuildingKind` |
| --- | --- |
| **物流与仓储** | `ConveyorBelt`（Mk.I–III）、`Sorter`（Mk.I–III / 集装）、`Splitter`（A/B/C 三形态）、`AutomaticPiler`、`TrafficMonitor`、`SprayCoater`、`DepotMkI`、`DepotMkII`、`StorageTank`、`LogisticsDistributor`、`PlanetaryLogisticsStation`、`InterstellarLogisticsStation` |
| **制造与科研** | `AssemblingMachine`（Mk.I–III / 重组式）、`Smelter`（电弧 / 位面 / 负熵）、`ChemicalPlant`（普通 / 量子）、`OilRefinery`、`MiniatureParticleCollider`、`Fractionator`、`Lab`（矩阵 / 自演化） |
| **电力与能源** | `TeslaTower`、`WirelessPowerTower`、`SatelliteSubstation`、`WindTurbine`、`ThermalPowerPlant`、`SolarPanel`、`Accumulator`、`RayReceiver`、`EnergyExchanger`、`MiniFusionPowerPlant`、`GeothermalPowerStation`、`ArtificialStar` |
| **资源采集** | `MiningMachine`、`AdvancedMiningMachine`、`WaterPump`、`OilExtractor` |
| **戴森球发射** | `EMRailEjector`、`VerticalLaunchingSilo` |
| **防御与作战** | `GaussTurret`、`LaserTurret`、`ImplosionCannon`、`PlasmaTurret`、`SRPlasmaTurret`、`MissileTurret`、`JammerTower`、`SignalTower`、`PlanetaryShieldGenerator`、`BattlefieldAnalysisBase` |
| **辅助设施** | `HoloBeacon` |

## 快速开始

### 建造、编辑、合并与撤销/重做历史

```ts
import {
  createFactory,
  createHistory,
  editFactory,
  ItemId,
  RecipeId,
  SignalIconId,
} from "@dspws/core";

const factory = createFactory();
const history = createHistory(factory, { maxSteps: 200, maxBytes: 64 * 1024 * 1024 });

editFactory(factory, (draft) => {
  const b0 = draft.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 0, z: 0 } });
  const b1 = draft.buildings.add({ itemId: ItemId.ConveyorBeltMkII, position: { x: 0, y: 1, z: 0 } });
  b0.signal = { iconId: SignalIconId.IronIngot, number: 60 };
  draft.buildings.connect(b0, b1);

  const smelter = draft.buildings.add({ itemId: ItemId.ArcSmelter, position: { x: 4, y: 0, z: 0 } });
  smelter.recipeId = RecipeId.IronIngot;
  smelter.forceAcceleration = true;
});

console.log(factory.buildings.size); // 3
history.undo(); // O(delta) 撤销
history.redo(); // 重做
```

### 零拷贝 ROI 视图（`filterFactory`）、克隆与合入

```ts
import { cloneFactory, editFactory, filterFactory } from "@dspws/core";

const fullCopy = cloneFactory(factory);
const roiView = filterFactory(factory, [...factory.buildings].slice(0, 2));
const partialCopy = cloneFactory(roiView);

editFactory(fullCopy, (draft) => {
  const { buildings: merged } = draft.merge(partialCopy, {
    anchor: { x: 20, y: 0, z: 0 },
    yaw: 90,
  });
  void merged.size;
});
```

### 懒解析器与摆放诊断

```ts
import {
  BuildingKind,
  diagnoseFactory,
  diagnoseMerge,
} from "@dspws/core";

const issues = diagnoseFactory(factory);
const mergeIssues = diagnoseMerge(factory, fullCopy, {
  anchor: { x: 20, y: 0, z: 0 },
  yaw: 90,
});

for (const b of factory.buildings) {
  if (b.kind === BuildingKind.ConveyorBelt) {
    const path = b.resolvePath();
    void path.curves;
  } else if (b.kind === BuildingKind.TeslaTower) {
    const neighbors = b.resolveConnectedPowerNodes();
    const covered = b.resolvePoweredBuildings();
    void neighbors, covered;
  }
}
void issues, mergeIssues;
```

### 通过 `factory.buildings.columns` 零拷贝线性扫描

```ts
const cols = factory.buildings.columns;
for (let slot = 0; slot < cols.count; slot += 1) {
  const id = cols.buildingId[slot];
  const item = cols.itemId[slot];
  const x = cols.posX[slot];
  const y = cols.posY[slot];
  const z = cols.posZ[slot];
  // 直接遍历紧凑 TypedArray 列，零只读句柄分配
  void id, item, x, y, z;
}

const slotIndex = cols.slotOf(1);
```

### 二进制快照编解码与原生蓝图投影

```ts
import { BlueprintLayout, decodeBlueprint, encodeBlueprint } from "@dspws/blueprint";
import {
  blueprintToFactory,
  decodeFactory,
  encodeFactory,
  factoryToBlueprint,
  SignalIconId,
} from "@dspws/core";

const bytes = encodeFactory(factory);
const restoredFromBytes = decodeFactory(bytes);

const decodedBp = decodeBlueprint(
  encodeBlueprint(
    factoryToBlueprint(restoredFromBytes, {
      layout: BlueprintLayout.OneIcon,
      icon0: SignalIconId.Gear,
      shortDesc: "熔炉阵列",
    }),
  ),
);
const restoredFromBlueprint = blueprintToFactory(decodedBp);
void restoredFromBlueprint;
```

## 诊断码（`DiagnosticCode`）

`diagnoseFactory` 与 `diagnoseMerge` 覆盖 `30` 项原生 DSP 规则，输出结构化 `Diagnostic` / `MergeDiagnostic` 条目：

| 分类 | 诊断码 |
| --- | --- |
| **碰撞与重叠** | `COLLIDE`、`BELT_OVERLAP` |
| **支撑与边界** | `NEED_GROUND`、`NEED_DEPOT`、`STACK_LIMIT`、`OUT_OF_HEIGHT`、`OUT_OF_LATITUDE_BOUNDS`、`OUT_OF_LONGITUDE_BOUNDS` |
| **多分区回归线** | `BLUEPRINT_AREA_CROSS_TROPIC`、`BLUEPRINT_AREA_NOT_ENOUGH_SPACE`、`BLUEPRINT_NOT_ALIGN_TROPIC_ANCHOR`、`BLUEPRINT_WRONG_TROPIC_RATIO` |
| **带口、槽位与分拣器** | `PORT_OCCUPIED`、`PORT_CONFLICT`、`SLOT_OCCUPIED`、`SORTER_TOO_CLOSE`、`SORTER_TOO_FAR`、`SORTER_TOO_SKEW`、`SORTER_BELT_TOO_FAR` |
| **设施间距与星球上限** | `STATION_TOO_CLOSE`、`ADVANCED_MINER_TOO_CLOSE`、`EJECTOR_TOO_CLOSE`、`EJECTOR_BLOCKED`、`POWER_TOO_CLOSE`、`WIND_TOO_CLOSE`、`GEOTHERMAL_TOO_CLOSE`、`PLASMA_TOO_CLOSE`、`SHIELD_TOO_CLOSE`、`BATTLE_BASE_TOO_CLOSE`、`EXCEEDED_MAXIMUM` |

## 错误处理（`FactoryErrorCode`）

所有参数校验、领域约束、历史追踪、快照编解码与蓝图投影失败均抛出携带 `code: FactoryErrorCode` 的 `FactoryError`：

`BUILDING_REMOVED` · `INVALID_ARGUMENT` · `INVALID_STATE` · `OUT_OF_RANGE` · `UNSUPPORTED_BUILDING` · `INVALID_BLUEPRINT` · `INVALID_BYTES` · `EDIT_ACTIVE` · `DRAFT_CLOSED`

## 性能基线

以下表格结构对应 [tests/bench/benchmark.test.ts](./tests/bench/benchmark.test.ts) 中的 48 类建筑、23 分区全星球基准测试，在单线程 Node.js v22+ 上运行（覆盖列式线性扫描、二进制快照、150 座建筑增量编辑、全量/千座克隆、50 座稀疏合入、冷启动与增量 `diagnoseFactory`、200/2,000 座跨区 `diagnoseMerge` 及 23 分区蓝图往返）：

| 规模 | SoA 列存储 | 列式线性扫描 | 编辑 / 撤销 / 重做 | 快照编码 / 解码 | 全量 / 千座克隆 / 50 座合入 | 冷启动 / 增量诊断 | 合入诊断 200b / 2k | 23 分区蓝图导出 / 导入 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `10,000` | `55 B`/座 | ~`0.4 ms` | ~`0.6 / 0.8 / 0.2 ms`（补丁 `3.7 KB`） | ~`2.4 / 8.3 ms`（`0.71 MB`） | ~`2.0 / 3.8 / 2.2 ms` | ~`69.9 / 0.50 ms` | ~`10.7 / 56.7 ms` | ~`20.6 / 23.3 ms` |
| `50,000` | `55 B`/座 | ~`2.3 ms` | ~`0.2 / 0.04 / 0.03 ms`（补丁 `3.7 KB`） | ~`8.1 / 16.0 ms`（`3.50 MB`） | ~`2.5 / 0.9 / 0.2 ms` | ~`188.6 / 0.74 ms` | ~`21.7 / 51.7 ms` | — |
| `100,000` | `55 B`/座 | ~`4.0 ms` | ~`0.3 / 0.04 / 0.03 ms`（补丁 `3.7 KB`） | ~`9.3 / 30.2 ms`（`6.98 MB`） | ~`6.5 / 1.0 / 0.1 ms` | ~`369.1 / 1.09 ms` | ~`34.4 / 37.5 ms` | ~`129.3 / 156.2 ms` |
| `500,000` | `55 B`/座 | ~`1.8 ms` | ~`0.4 / 0.12 / 0.08 ms`（补丁 `3.7 KB`） | ~`46.6 / 126.6 ms`（`34.87 MB`） | ~`21.5 / 1.0 / 0.2 ms` | — | — | — |

处理大规模工厂时的几点实用建议：

- 把同一批相关改动合并进一次 `editFactory` 事务，既减少历史补丁体积，也避免缓存反复失效。
- 渲染同步或全厂扫描直接遍历 `factory.buildings.columns`，避免在热循环里为每座建筑分配读取句柄。
- 交互式放置或粘贴预览优先调用 `diagnoseMerge`（或先用 `filterFactory` 截取邻域视图），不要每帧对整厂跑全量 `diagnoseFactory`。
- 工厂超过数万座建筑后，建议把全量 `diagnoseFactory`、`factoryToBlueprint` 和 `blueprintToFactory` 放进 Web Worker 执行。

## 详细文档与 Agent Skill

- [事务编辑](./docs/editing.zh-CN.md)：`editFactory`、`draft.buildings.*`（增删、连线、反转、堆叠）、`draft.merge` 与 LIFO 原子回滚。
- [局部视图](./docs/views.zh-CN.md)：`filterFactory` 零拷贝 `FactoryView` 边界屏蔽与 `O(k)` 稀疏 `cloneFactory`。
- [列式存储](./docs/columns.zh-CN.md)：`factory.buildings.columns` SoA TypedArray 扫描、`slotOf` 与三层单调版本号。
- [建筑模型](./docs/buildings.zh-CN.md)：48 类 `BuildingKind` 能力接口、堆叠/带口/槽位规则与句柄懒解析器。
- [规则诊断](./docs/diagnostics.zh-CN.md)：`diagnoseFactory`、`diagnoseMerge`、全部 30 项 `DiagnosticCode` 与行星回归线校验。
- [操作历史](./docs/history.zh-CN.md)：`createHistory` 的 `O(Δ)` 增量补丁、`maxSteps`/`maxBytes` 淘汰与失步保护。
- [二进制快照](./docs/snapshots.zh-CN.md)：`encodeFactory` / `decodeFactory`（带 CRC-32 的 `"DSPW"` v1 格式）。
- [蓝图投影](./docs/blueprint.zh-CN.md)：`blueprintToFactory` / `factoryToBlueprint` 单区域与多区域原生蓝图互转。
- [错误码参考](./docs/errors.zh-CN.md)：全部 9 项 `FactoryErrorCode` 触发场景与事务回滚保证。
- [AI Agent Skill（`SKILL.md`）](./skills/dspws-core/SKILL.md)：供 AI 编程助手快速正确调用 `@dspws/core` 的参考指南（可通过 `npx skills add dsp-workshop/core` 安装）。

## 开发与校验

```bash
pnpm install
pnpm build
pnpm check
```

`pnpm check` 依次执行 TypeScript 类型检查、Biome 检查、双向 API 契约门禁（`pnpm check:spec`，对照 [spec/index.d.ts](./spec/index.d.ts)）与 Vitest 单元测试。

## 开源协议与免责声明

本项目基于 [MIT License](./LICENSE) 开源（`Copyright (c) 2026 dsp-workshop`）。

本项目为独立第三方工具库，《戴森球计划》名称及相关游戏玩法规则与建筑参数归柚子猫工作室（Youthcat Studio）所有。
