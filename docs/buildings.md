# Buildings

English | [简体中文](./buildings.zh-CN.md)

`@dspws/core` models all 48 concrete `BuildingKind` types across 60 buildable planetary DSP items using orthogonal capability interfaces and handle-bound lazy resolvers.

Two buildable items share a `BuildingKind` if and only if they can be upgraded or downgraded in place in-game (for example, `ConveyorBelt` Mk.I–III or `AssemblingMachine` Mk.I–III and Re-composing). All stack, storage, and transport limits use max-tech caps without modeling save-game research progression.

## 1. Capability Mixins

Building handles compose orthogonal capabilities:

- `UprightBuilding`: single-pose grid position and horizontal `yaw` (every building except dual-endpoint `Sorter`).
- `HasPorts` (`ports: readonly Port[]`): fixed physical conveyor ports (`Splitter`, `Fractionator`, `StorageTank`, `PlanetaryLogisticsStation`, `InterstellarLogisticsStation`, `AdvancedMiningMachine`, `MiningMachine`, `OilExtractor`, `WaterPump`, `EnergyExchanger`, `RayReceiver`, etc.). Matching native DSP gameplay, ports are bidirectional—any port can connect as either an input or an output belt, and `draft.buildings.reverse(belt)` flips connected endpoint ports unless blocked by a junction conflict.
- `HasSlots` (`slots: readonly Slot[]`): fixed physical sorter slots (`AssemblingMachine`, `Smelter`, `ChemicalPlant`, `OilRefinery`, `MiniatureParticleCollider`, `Lab`, `DepotMkI`, `DepotMkII`, `ThermalPowerPlant`, `MiniFusionPowerPlant`, `ArtificialStar`, `EMRailEjector`, `VerticalLaunchingSilo`, `BattlefieldAnalysisBase`, etc.). Stacked `Lab` layers only expose sorter slots on the bottom layer (`stackBottom === undefined`).
- `CanStack` (`stackBottom`, `stackTop`): valid native stacking pairs enforced by `draft.buildings.stack(top, bottom)` at max-tech caps:
  - `Splitter` on `Splitter` (max `8`, arbitrary yaw)
  - `DepotMkI` on `DepotMkI | Splitter` (max `8`)
  - `DepotMkII` on `DepotMkII | BattlefieldAnalysisBase` (max `8`; requires `±90°` yaw offset on `BattlefieldAnalysisBase`)
  - `StorageTank` on `StorageTank` (max `8`)
  - `Lab` on `Lab` (max `15`, recipe/mode synchronized stack-wide)
  - `AutomaticPiler` on `AutomaticPiler` (matching yaw, uncapped except by planetary build height)
  - `LogisticsDistributor` on top-layer `DepotMkI | DepotMkII` (matching yaw, excluded from the 8-layer depot stack cap)
- `CanProduce` / `CanProduceDraft`: facility-scoped `recipeId` and `forceAcceleration`.
- `CanGridStore` / `CanStationStore` / `CanPlanetaryTransport` / `CanInterstellarTransport`: depot/battle-base cell filters and automation limits, plus PLS/ILS storage slots and drone/vessel parameters (output port bindings survive belt disconnect and reconnect automatically).
- `CanConnectPower` / `CanSupplyPower` / `CanConsumePower` / `CanCharge`: power network participation and charging limits.
- `Turret` / `AmmoTurret` / `CanJoinTurretGroup` / `CanTarget*`: per-altitude target priorities (`groundPriority`, `lowAirPriority`, `highAirPriority`, `spacePriority` using `TurretTargetPriority`) and turret groups.

To mirror native DSP UI slider/input semantics, `TrafficMonitor` draft setters silently clamp out-of-range numeric values: `offset` to `[-5, 5]`, `targetRate` to `7200` items/min (`120` items/s), and tiny positive `soundLength` values quantizing to `<= 0.0001 s` to `0`. Negative, non-finite, or `> INT32_MAX` values still throw `OUT_OF_RANGE`.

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

- Reading `path.curves`, `path.pivotIndex`, or `path.stepCount` does not allocate discrete `path.steps` poses until `path.steps` is accessed.
- `TrafficMonitor.resolveMonitoredBelt()`, `SprayCoater.resolveCargoBelt()` / `resolveProliferatorBelt()`, and `AmmoTurret.resolveAmmoBelt()` mirror DSP's exact `AddonPass` laser-probe geometry using a revision-cached 3D spatial hash.
- `resolveConnectedPowerNodes()`, `resolvePoweredBuildings()`, and `resolvePowerSuppliers()` evaluate 2D horizontal planar distance in grid XY (ignoring Z elevation) via a revision-cached 2D spatial hash, matching native DSP power-grid rules. Stacked Labs inherit power coverage through their lowest visible base layer (`resolvePowerPlug()`).
