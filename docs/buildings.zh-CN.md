# 建筑模型

[English](./buildings.md) | 简体中文

`@dspws/core` 通过正交能力接口与句柄绑定懒解析器，统一建模全部 **48 种 `BuildingKind` / 60 种行星可建造设施**。

- **建筑分类规则**：当且仅当两种可建造物品在游戏内可以原地升级或降级时，才归属同一个 `BuildingKind`（例如传送带 Mk.I–III、制造台 Mk.I–III 与重组式制造台）。
- **满科技默认上限**：所有堆叠、仓储与物流容量均按原版满科技上限建模，不模拟存档科研进度。

## 1. 正交能力混入（Capabilities）

建筑句柄不采用深继承树，而是按能力正交组合：

- **`UprightBuilding`**：单点网格坐标 + 水平 `yaw`（除双端点的 `Sorter` 外所有建筑均实现）。
- **`HasPorts`（`ports: readonly Port[]`）**：固定物理传送带端口（四向分流器、分馏塔、储液罐、行星/星际物流站、大/小矿机、抽油/抽水机、能量枢纽、射线接收站等）。与原版玩法一致，所有端口均支持**双向连接**（既可接输入带也可接输出带）；调用 `draft.buildings.reverse(belt)` 时，除非遇到汇流冲突，两端所连建筑端口会随之自动翻转方向。
- **`HasSlots`（`slots: readonly Slot[]`）**：固定物理分拣器槽位（制造台、熔炉、化工厂、精炼厂、粒子对撞机、研究站、储物仓、火力/聚变/人造恒星、电磁轨道弹射器、垂直发射井、战场分析基站等）。注意：堆叠研究站仅底层（`stackBottom === undefined`）允许挂接分拣器。
- **`CanStack`（`stackBottom`、`stackTop`）**：由 `draft.buildings.stack(top, bottom)` 按满科技上限严格校验的原版堆叠规则：
  - 四向叠四向（最多 `8` 层，允许任意朝向）、小箱叠小箱/四向（最多 `8` 层）、大箱叠大箱/战场分析基站（最多 `8` 层；叠在战场分析基站上需保持 `±90°` 朝向差）、储液罐叠储液罐（最多 `8` 层）、研究站叠研究站（最多 `15` 层且整叠同步配方/模式）、自动集装机叠集装机（同朝向，仅受星球建造高度限制）、物流配送器叠顶层大小储物仓（同朝向，不计入 8 层储物仓堆叠上限）。
- **`CanProduce` / `CanProduceDraft`**：限定设施配方类型的 `recipeId` 与 `forceAcceleration`。
- **`CanGridStore` / `CanStationStore` / `CanPlanetaryTransport` / `CanInterstellarTransport`**：储物仓/基站格位过滤与自动化输入限制、物流塔槽位与无人机/运输船参数（物流塔输出端口绑定在断带后保留，续接时自动沿用）。
- **`CanConnectPower` / `CanSupplyPower` / `CanConsumePower` / `CanCharge`**：电网互联、区域供电覆盖、用电接收与充能上限。
- **`Turret` / `AmmoTurret` / `CanJoinTurretGroup` / `CanTarget*`**：地面/低空/高空/太空目标优先级与炮塔分组。
- **`TrafficMonitor` 静默钳制**：为贴合原版 UI 滑块/输入语义，`TrafficMonitor` 的草稿写入器会静默钳制越界数值：`offset` 钳制至 `[-5, 5]`，`targetRate` 钳制至上限 `7200` 个/分（`120` 个/秒），量化后 `<= 0.0001 s` 的极小正数 `soundLength` 归零为 `0`（负数、非有限值或 `> INT32_MAX` 仍抛出 `OUT_OF_RANGE`）。

## 2. 句柄绑定的懒解析器

空间与拓扑派生关系全部按需计算并按工厂版本号缓存（自动遵守 `FactoryView` 视图边界）：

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

- **传送带贝塞尔路径**：读取 `path.curves`、`path.pivotIndex`、`path.stepCount` 不会物化离散货物步进位姿，仅访问 `path.steps` 时按需展开。
- **带挂附属建筑**：`TrafficMonitor.resolveMonitoredBelt()`、`SprayCoater.resolveCargoBelt()` / `resolveProliferatorBelt()`、`AmmoTurret.resolveAmmoBelt()` 精确还原原版 `AddonPass` 激光探针匹配，底层基于版本号缓存的 3D 空间哈希。
- **电网拓扑**：`resolveConnectedPowerNodes()`、`resolvePoweredBuildings()`、`resolvePowerSuppliers()` 按原版电网规则仅计算 **网格 XY 平面二维水平距离（忽略 Z 高度差）** 并由版本号缓存的 2D 空间哈希加速；堆叠研究站自动通过最底层可见节点共享供电接入点（`resolvePowerPlug()`）。
