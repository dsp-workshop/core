# 建筑模型

[English](./buildings.md) | 简体中文

`@dspws/core` 通过正交能力接口与句柄绑定懒解析器，统一建模全部 48 种 `BuildingKind`、60 种行星可建造设施。

当且仅当两种可建造物品在游戏内可以原地升级或降级时，才归属同一个 `BuildingKind`（例如传送带 Mk.I–III、制造台 Mk.I–III 与重组式制造台）。所有堆叠、仓储与物流容量均按原版满科技上限计算，不模拟存档科研进度。

## 1. 坐标系与角度约定

不同于 `@dspws/catalog` 保留的 Unity 左手 `Y-up` 米制坐标（`x` 东西米、`y` 高度米、`z` 南北米），`@dspws/core` 中所有坐标、贝塞尔曲线与扇区统一采用标准 `segment = 200` 球面（`R = 200.2 m`、`0.36°/行`）上的**统一行星网格与层高单位**（对齐 `float32`）：

- `position.x`（`posX`）：东西向赤道角度网格数，按 `1000` 周期环绕（`+X` 朝东；赤道 `1` 格 = `GRID_METRES ≈ 1.2579 m`，常量由 `@dspws/catalog` 导出）。
- `position.y`（`posY`）：南北向绝对纬度行号（`+Y` 朝北；`y = 0` 为赤道，可建造范围 `[-250, +250]`）。整颗行星按纬度分为 23 个原生纬度区，越靠近两极经度步距越粗（`stepX` 从赤道的 `1` 递增至极冠区的 `50`，纬度带周长从 `1000` 格递减至 `20` 格）。
- `position.z`（`posZ`）：垂直层高（`+Z` 朝上；`1` 层 = `LAYER_METRES = 4/3 m`，常量由 `@dspws/catalog` 导出，`0` 为地面层）。
- `yaw`：水平偏航角（单位：度），以 `+Y`（正北）为 `0°` 顺时针计量：`0°` 朝北（`+Y`）、`90°` 朝东（`+X`）、`180°` 朝南（`-Y`）、`270°`（`-90°`）朝西（`-X`）。
- `tilt`（传送带）：绕局部前进方向的滚转倾角（单位：度）。
- `Pose.rotation`（分拣器双端点）：局部 `(东, 北, 上)` 工厂坐标系下的单位四元数（`{ x: 0, y: 0, z: 0, w: 1 }` 朝正北 `+Y`）。

## 2. 正交能力混入（Capabilities）

建筑句柄按能力正交组合：

- `UprightBuilding`：单点行星网格坐标与水平 `yaw`（除双端点的 `Sorter` 外所有建筑均实现）。
- `HasPorts`（`ports: readonly Port[]`）：固定物理传送带端口（四向分流器、分馏塔、储液罐、行星/星际物流站、大/小矿机、抽油/抽水机、能量枢纽、射线接收站等）。在 `@dspws/core` 中，所有端口（包括采集建筑端口）在物理上均为双向——既可接输入带也可接输出带；调用 `draft.buildings.reverse(belt)` 时，除非遇到汇流冲突，两端所连建筑端口会随之自动翻转方向。
- `HasSlots`（`slots: readonly Slot[]`）：固定物理分拣器槽位（制造台、熔炉、化工厂、精炼厂、粒子对撞机、研究站、储物仓、火力/聚变/人造恒星、电磁轨道弹射器、垂直发射井、战场分析基站等）。堆叠研究站的每一层都暴露全部 12 个分拣器槽位。
- `CanStack`（`stackBottom`、`stackTop`）：`draft.buildings.stack(top, bottom)` 按满科技上限校验以下原版堆叠规则（对齐原版蓝图粘贴，`multiLevel` 堆叠上层允许任意朝向）：
  - 四向分流器叠四向分流器（最多 `8` 层）
  - 小储物仓叠小储物仓或四向分流器（最多 `8` 层）
  - 大储物仓叠大储物仓或战场分析基站（最多 `8` 层）
  - 储液罐叠储液罐（最多 `8` 层）
  - 研究站叠研究站（最多 `15` 层，整叠同步配方与模式）
  - 自动集装机叠自动集装机（仅受星球建造高度限制）
  - 喷涂机叠喷涂机（`2.666667 m` 步高，仅受星球建造高度限制）
  - 物流配送器叠顶层大小储物仓（朝向角差 `<= 0.01°`，不计入 8 层储物仓堆叠上限）
- `CanProduce` / `CanProduceDraft`：限定设施配方类型的 `recipeId` 与 `forceAcceleration`。
- `CanGridStore` / `CanStationStore` / `CanPlanetaryTransport` / `CanInterstellarTransport`：储物仓/基站格位过滤与自动化输入限制、物流塔槽位与无人机/运输船参数（物流塔输出端口绑定在断带后保留，续接时自动沿用）。
- `CanConnectPower` / `CanSupplyPower` / `CanConsumePower` / `CanCharge`：电网互联、区域供电覆盖、用电接收与充能上限。
- `Turret` / `AmmoTurret` / `CanJoinTurretGroup` / `CanTarget*`：地面/低空/高空/太空目标优先级与炮塔分组。

`TrafficMonitor` 草稿写入器按原版 UI 滑块规则逐项处理越界数值：`offset` 钳制至 `[-5, 5]`（非有限值抛 `INVALID_ARGUMENT`）；`targetRate` 钳制至上限 `7200` 个/分（`120` 个/秒；负数或非有限值抛 `OUT_OF_RANGE` / `INVALID_ARGUMENT`）；量化后 `<= 0.0001 s` 的极小正数 `soundLength` 归零为 `0`（负数、非有限值或 `> INT32_MAX` 抛 `OUT_OF_RANGE` / `INVALID_ARGUMENT`）。

### 常见复杂设施配置示例

将 `Sorter` 连接到设施 `Slot` 时，分拣器对应端点的世界坐标必须与槽位物理位置（`getPrefab(itemId).slotPoses[slotIndex]`）重合在 `0.01 m` 以内。

```ts
import { GRID_METRES, LAYER_METRES } from "@dspws/catalog";
import { editFactory, ItemId, SplitterLayout, TransportMode } from "@dspws/core";

editFactory(factory, (draft) => {
  // 1. 双端点分拣器连接传送带与小储物仓南侧中央槽位（slot 7）
  const belt = draft.buildings.add({ itemId: ItemId.ConveyorBeltMkIII, position: { x: 0, y: 0, z: 0 } });
  const depot = draft.buildings.add({ itemId: ItemId.DepotMkI, position: { x: 0, y: 2, z: 0 } });
  const sorter = draft.buildings.add({
    itemId: ItemId.SorterMkIII,
    input: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
    output: {
      position: {
        x: 0,
        y: Math.fround(2 - 1 / GRID_METRES),
        z: Math.fround(-0.006 / LAYER_METRES),
      },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
    },
  });
  draft.buildings.connect(belt, sorter);
  draft.buildings.connect(sorter, depot.slots[7]);

  // 2. 四向分流器形态（layout）与优先输出过滤（需先连接对应输出口）
  const splitter = draft.buildings.add({
    itemId: ItemId.Splitter,
    layout: SplitterLayout.B,
    position: { x: 6, y: 0, z: 0 },
  });
  const outBelt = draft.buildings.add({ itemId: ItemId.ConveyorBeltMkIII, position: { x: 6, y: 2, z: 0 } });
  draft.buildings.connect(splitter.ports[0], outBelt);
  splitter.priorityOutput = splitter.ports[0];
  splitter.priorityFilterId = ItemId.IronIngot;

  // 3. 物流运输站槽位配置、供需模式与输出端口物料绑定
  const pls = draft.buildings.add({
    itemId: ItemId.PlanetaryLogisticsStation,
    position: { x: 20, y: 0, z: 0 },
  });
  pls.storage[0].itemId = ItemId.TitaniumIngot;
  pls.storage[0].maxCount = 10000;
  pls.localModes[0] = TransportMode.Demand;
  pls.portBindings[0] = 0; // 将 0 号带口绑定输出 0 号仓储槽物料
});
```

## 3. 句柄绑定的懒解析器

空间与拓扑派生关系按需计算并按工厂版本号缓存（自动遵守 `FactoryView` 视图边界）：

```ts
import { BuildingKind } from "@dspws/core";

for (const b of factory.buildings) {
  switch (b.kind) {
    case BuildingKind.ConveyorBelt: {
      const path = b.resolvePath(); // { curves, pivotIndex, stepCount, steps（惰性物化） }
      const mainIn = b.resolveMainInputBelt();
      const monitors = b.resolveAttachedTrafficMonitors();
      const coaters = b.resolveAttachedSprayCoaters("cargo"); // "cargo" | "proliferator" | 省略
      const turrets = b.resolveAttachedTurrets();
      void path, mainIn, monitors, coaters, turrets;
      break;
    }
    case BuildingKind.TeslaTower: {
      const links = b.resolveConnectedPowerNodes();
      const covered = b.resolvePoweredBuildings();
      const terminal = b.resolvePowerTerminal();
      void links, covered, terminal;
      break;
    }
    case BuildingKind.MiningMachine: {
      const sector = b.resolveMiningArea();
      void sector;
      break;
    }
  }
}
```

- 读取 `path.curves`、`path.pivotIndex`、`path.stepCount` 不会展开离散货物步进位姿，只有访问 `path.steps` 时才会按需计算。
- `TrafficMonitor.resolveMonitoredBelt()`、`SprayCoater.resolveCargoBelt()` / `resolveProliferatorBelt()` 与 `AmmoTurret.resolveAmmoBelt()` 在球面三维米制空间下匹配原版 `AddonPass` 激光探针几何。
- `resolveConnectedPowerNodes()`、`resolvePoweredBuildings()` 与 `resolvePowerSuppliers()` 按原版电网规则计算球面 `z = 0` 地表弦长距离（忽略 `z` 高度差）；堆叠研究站通过最底层可见节点共享供电接入点（`resolvePowerPlug()`）。
