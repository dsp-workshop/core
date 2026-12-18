# Buildings

English | [简体中文](./buildings.zh-CN.md)

`@dspws/core` models all **48 concrete `BuildingKind` types** across **60 buildable planetary DSP items** using orthogonal capability interfaces and handle-bound lazy resolvers.

## 1. Capability Mixins

Instead of deep inheritance hierarchies, building handles compose orthogonal capabilities:

- **`UprightBuilding`**: Single-pose grid position + horizontal `yaw` (every building except dual-endpoint `Sorter`).
- **`HasPorts` (`ports: readonly Port[]`)**: Fixed physical conveyor ports (`Splitter`, `Fractionator`, `StorageTank`, `PlanetaryLogisticsStation`, `InterstellarLogisticsStation`, `AdvancedMiningMachine`, `MiningMachine`, `OilExtractor`, `WaterPump`, `EnergyExchanger`, `RayReceiver`, `EMRailEjector`, `VerticalLaunchingSilo`, etc.).
- **`HasSlots` (`slots: readonly Slot[]`)**: Fixed physical sorter slots (`AssemblingMachine`, `Smelter`, `ChemicalPlant`, `OilRefinery`, `MiniatureParticleCollider`, `Lab`, `DepotMkI`, `DepotMkII`, `ThermalPowerPlant`, `MiniFusionPowerPlant`, `ArtificialStar`, `BattlefieldAnalysisBase`, etc.). Note: stacked `Lab` layers only expose sorter slots on the bottom layer (`stackBottom === undefined`).
- **`CanStack` (`stackBottom`, `stackTop`)**: Valid native stacking pairs enforced by `draft.buildings.stack(top, bottom)`:
  - `Splitter` on `Splitter` (max `8`), `DepotMkI` on `DepotMkI | Splitter` (max `8`), `DepotMkII` on `DepotMkII | BattlefieldAnalysisBase` (max `8`), `StorageTank` on `StorageTank` (max `8`), `Lab` on `Lab` (max `15`, recipe/mode synchronized stack-wide), `AutomaticPiler` on `AutomaticPiler` (matching yaw), `LogisticsDistributor` on `DepotMkI | DepotMkII` (matching yaw).
- **`CanProduce` / `CanProduceDraft`**: Facility-scoped `recipeId` and `forceAcceleration`.
- **`CanGridStore` / `CanStationStore` / `CanPlanetaryTransport` / `CanInterstellarTransport`**: Depot/BattleBase cell filters & automation limits, PLS/ILS storage slots & drone/vessel parameters (output port bindings survive belt disconnect and reconnect automatically).
- **`CanConnectPower` / `CanSupplyPower` / `CanConsumePower` / `CanCharge`**: Power network participation and charging limits.
- **`Turret` / `AmmoTurret` / `CanJoinTurretGroup` / `CanTarget*`**: Target priority levels (`Ground`, `LowAir`, `HighAir`, `Space`) and turret groups.

## 2. Handle-Bound Lazy Resolvers

Derived spatial and topological relationships are computed lazily on demand and cached per `Factory` revision (respecting `FactoryView` boundaries):

```ts
import { BuildingKind } from "@dspws/core";

for (const b of factory.buildings) {
  switch (b.kind) {
    case BuildingKind.ConveyorBelt: {
      const path = b.resolvePath(); // { curves, pivotIndex, stepCount, steps (lazy) }
      const mainIn = b.resolveMainInputBelt();
      const monitors = b.resolveAttachedTrafficMonitors();
      const coaters = b.resolveAttachedSprayCoaters("cargo"); // or "proliferator" / omitted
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

- **Conveyor belt paths**: Reading `path.curves`, `path.pivotIndex`, or `path.stepCount` does not materialize discrete `path.steps` poses until `path.steps` is accessed.
- **Belt-mounted addons**: `TrafficMonitor.resolveMonitoredBelt()`, `SprayCoater.resolveCargoBelt()` / `resolveProliferatorBelt()`, and `AmmoTurret.resolveAmmoBelts()` mirror DSP's exact `AddonPass` laser-probe geometry using a revision-cached 3D spatial hash.
- **Power grid**: `resolveConnectedPowerNodes()`, `resolvePoweredBuildings()`, and `resolvePowerSuppliers()` use a revision-cached 2D spatial hash; stacked Labs inherit power coverage through their base layer (`resolvePowerPlug()`).
