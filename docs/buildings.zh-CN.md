# 建筑模型

[English](./buildings.md) | 简体中文

`@dspws/core` 通过正交能力接口与句柄绑定懒解析器，统一建模全部 **48 种 `BuildingKind` / 60 种行星可建造设施**。

## 1. 正交能力混入（Capabilities）

建筑句柄不采用深继承树，而是按能力正交组合：

- **`UprightBuilding`**：单点网格坐标 + 水平 `yaw`（除双端点的 `Sorter` 外所有建筑均实现）。
- **`HasPorts`（`ports: readonly Port[]`）**：固定物理传送带端口（四向分流器、分馏塔、储液罐、行星/星际物流站、大/小矿机、抽油/抽水机、能量枢纽、射线接收站、弹射器、垂直发射井等）。
- **`HasSlots`（`slots: readonly Slot[]`）**：固定物理分拣器槽位（制造台、熔炉、化工厂、精炼厂、粒子对撞机、研究站、储物仓、火力/聚变/人造恒星、战场分析基站等）。注意：堆叠研究站仅底层（`stackBottom === undefined`）允许挂接分拣器。
- **`CanStack`（`stackBottom`、`stackTop`）**：由 `draft.buildings.stack(top, bottom)` 严格校验的原版堆叠规则：
  - 四向叠四向（最多 `8` 层）、小箱叠小箱/四向（最多 `8` 层）、大箱叠大箱/战场分析基站（最多 `8` 层）、储液罐叠储液罐（最多 `8` 层）、研究站叠研究站（最多 `15` 层且整叠同步配方/模式）、自动集装机叠集装机（同朝向）、物流配送器叠大小储物仓（同朝向）。
- **`CanProduce` / `CanProduceDraft`**：限定设施配方类型的 `recipeId` 与 `forceAcceleration`。
- **`CanGridStore` / `CanStationStore` / `CanPlanetaryTransport` / `CanInterstellarTransport`**：储物仓/基站格位过滤与自动化输入限制、物流塔槽位与无人机/运输船参数（物流塔输出端口绑定在断带后保留，续接时自动沿用）。
- **`CanConnectPower` / `CanSupplyPower` / `CanConsumePower` / `CanCharge`**：电网互联、区域供电覆盖、用电接收与充能上限。
- **`Turret` / `AmmoTurret` / `CanJoinTurretGroup` / `CanTarget*`**：地面/低空/高空/太空目标优先级与炮塔分组。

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
- **带挂附属建筑**：`TrafficMonitor.resolveMonitoredBelt()`、`SprayCoater.resolveCargoBelt()` / `resolveProliferatorBelt()`、`AmmoTurret.resolveAmmoBelts()` 精确还原原版 `AddonPass` 激光探针匹配，底层基于版本号缓存的 3D 空间哈希。
- **电网拓扑**：`resolveConnectedPowerNodes()`、`resolvePoweredBuildings()`、`resolvePowerSuppliers()` 基于版本号缓存的 2D 空间哈希；堆叠研究站自动通过底层共享供电接入点（`resolvePowerPlug()`）。
