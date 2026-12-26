# Buildings

English | [简体中文](./buildings.zh-CN.md)

`@dspws/core` models all 48 concrete `BuildingKind` types across 60 buildable planetary DSP items using orthogonal capability interfaces and handle-bound lazy resolvers.

Two buildable items share a `BuildingKind` if and only if they can be upgraded or downgraded in place in-game (for example, `ConveyorBelt` Mk.I–III or `AssemblingMachine` Mk.I–III and Re-composing). All stack, storage, and transport limits use max-tech caps without modeling save-game research progression.

## 1. Coordinate & Angle Conventions

Unlike `@dspws/catalog` (which preserves raw Unity left-handed `Y-up` metres `(x = east m, y = height m, z = north m)`), all positions, curves, and sectors in `@dspws/core` use **unified planetary grid and height-layer units** (`float32`-aligned) on DSP's `segment = 200` sphere (`R = 200.2 m`, `0.36°/row`):

- `position.x` (`posX`): East–west equatorial angle coordinate in grid units, periodic modulo `1000` (`+X` = East; `1` equatorial cell = `GRID_METRES ≈ 1.2579 m` from `@dspws/catalog`).
- `position.y` (`posY`): North–south absolute latitude row coordinate (`+Y` = North; `y = 0` at the equator, buildable range `[-250, +250]`). As latitude moves toward the poles, the planet is divided into 23 native latitude zones with coarser longitude steps (`stepX` increases from `1` at the equator up to `50` in the polar caps, reducing circumference from `1000` down to `20` grids).
- `position.z` (`posZ`): Vertical elevation in height layers (`+Z` = Up; `1` layer = `LAYER_METRES = 4/3 m` from `@dspws/catalog`, `0` = ground level).
- `yaw`: Horizontal orientation in degrees, measured clockwise from `+Y` (North): `0°` = North (`+Y`), `90°` = East (`+X`), `180°` = South (`-Y`), `270°` (`-90°`) = West (`-X`).
- `tilt` (conveyor belts): Roll bank angle in degrees around the local forward direction.
- `Pose.rotation` (`Sorter` endpoints): Unit `Quaternion` in the local `(east, north, up)` factory frame (`{ x: 0, y: 0, z: 0, w: 1 }` faces `+Y` North).

## 2. Capability Mixins

Building handles compose orthogonal capabilities:

- `UprightBuilding`: single-pose planetary position and horizontal `yaw` (every building except dual-endpoint `Sorter`).
- `HasPorts` (`ports: readonly Port[]`): fixed physical conveyor ports (`Splitter`, `Fractionator`, `StorageTank`, `PlanetaryLogisticsStation`, `InterstellarLogisticsStation`, `AdvancedMiningMachine`, `MiningMachine`, `OilExtractor`, `WaterPump`, `EnergyExchanger`, `RayReceiver`, etc.). In `@dspws/core`, all ports (including extractor ports) are physically bidirectional—any port can connect as either an input or an output belt, and `draft.buildings.reverse(belt)` flips connected endpoint ports unless blocked by a junction conflict.
- `HasSlots` (`slots: readonly Slot[]`): fixed physical sorter slots (`AssemblingMachine`, `Smelter`, `ChemicalPlant`, `OilRefinery`, `MiniatureParticleCollider`, `Lab`, `DepotMkI`, `DepotMkII`, `ThermalPowerPlant`, `MiniFusionPowerPlant`, `ArtificialStar`, `EMRailEjector`, `VerticalLaunchingSilo`, `BattlefieldAnalysisBase`, etc.). Every `Lab` layer exposes all 12 sorter slots.
- `CanStack` (`stackBottom`, `stackTop`): valid native stacking pairs enforced by `draft.buildings.stack(top, bottom)` at max-tech caps (arbitrary upper-layer yaw is permitted on all `multiLevel` pairs, matching DSP blueprint paste):
  - `Splitter` on `Splitter` (max `8`)
  - `DepotMkI` on `DepotMkI | Splitter` (max `8`)
  - `DepotMkII` on `DepotMkII | BattlefieldAnalysisBase` (max `8`)
  - `StorageTank` on `StorageTank` (max `8`)
  - `Lab` on `Lab` (max `15`, recipe/mode synchronized stack-wide)
  - `AutomaticPiler` on `AutomaticPiler` (uncapped except by planetary build height)
  - `SprayCoater` on `SprayCoater` (`2.666667 m` step, uncapped except by planetary build height)
  - `LogisticsDistributor` on top-layer `DepotMkI | DepotMkII` (matching yaw within `0.01°`, excluded from the 8-layer depot stack cap)
- `CanProduce` / `CanProduceDraft`: facility-scoped `recipeId` and `forceAcceleration`.
- `CanGridStore` / `CanStationStore` / `CanPlanetaryTransport` / `CanInterstellarTransport`: depot/battle-base cell filters and automation limits, plus PLS/ILS storage slots and drone/vessel parameters (output port bindings survive belt disconnect and reconnect automatically).
- `CanConnectPower` / `CanSupplyPower` / `CanConsumePower` / `CanCharge`: power network participation and charging limits.
- `Turret` / `AmmoTurret` / `CanJoinTurretGroup` / `CanTarget*`: per-altitude target priorities (`groundPriority`, `lowAirPriority`, `highAirPriority`, `spacePriority` using `TurretTargetPriority`) and turret groups.

`TrafficMonitor` draft setters follow native DSP UI clamping rules per property: `offset` clamps to `[-5, 5]` (non-finite throws `INVALID_ARGUMENT`), `targetRate` clamps to `7200` items/min (`120` items/s; negative or non-finite throws `OUT_OF_RANGE` / `INVALID_ARGUMENT`), and tiny positive `soundLength` values that quantize to `<= 0.0001 s` clamp to `0` (negative, non-finite, or `> INT32_MAX` throw `OUT_OF_RANGE` / `INVALID_ARGUMENT`).

### Common Facility Configuration Examples

When connecting a `Sorter` to a facility `Slot`, the sorter's endpoint pose must lie within `0.01 m` in world space of that slot's physical pose (`getPrefab(itemId).slotPoses[slotIndex]`).

```ts
import { GRID_METRES, LAYER_METRES } from "@dspws/catalog";
import { editFactory, ItemId, SplitterLayout, TransportMode } from "@dspws/core";

editFactory(factory, (draft) => {
  // 1. Dual-endpoint Sorter connecting a belt to DepotMkI south-center slot 7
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

  // 2. Splitter layout variant + priority output filter (requires a connected output port)
  const splitter = draft.buildings.add({
    itemId: ItemId.Splitter,
    layout: SplitterLayout.B,
    position: { x: 6, y: 0, z: 0 },
  });
  const outBelt = draft.buildings.add({ itemId: ItemId.ConveyorBeltMkIII, position: { x: 6, y: 2, z: 0 } });
  draft.buildings.connect(splitter.ports[0], outBelt);
  splitter.priorityOutput = splitter.ports[0];
  splitter.priorityFilterId = ItemId.IronIngot;

  // 3. Logistics Station storage slot, transport mode, and output port binding
  const pls = draft.buildings.add({
    itemId: ItemId.PlanetaryLogisticsStation,
    position: { x: 20, y: 0, z: 0 },
  });
  pls.storage[0].itemId = ItemId.TitaniumIngot;
  pls.storage[0].maxCount = 10000;
  pls.localModes[0] = TransportMode.Demand;
  pls.portBindings[0] = 0; // Bind belt port 0 to output storage slot 0
});
```

## 3. Handle-Bound Lazy Resolvers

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
- `TrafficMonitor.resolveMonitoredBelt()`, `SprayCoater.resolveCargoBelt()` / `resolveProliferatorBelt()`, and `AmmoTurret.resolveAmmoBelt()` match DSP's `AddonPass` laser-probe geometry in 3D planetary metre space.
- `resolveConnectedPowerNodes()`, `resolvePoweredBuildings()`, and `resolvePowerSuppliers()` evaluate spherical `z = 0` surface chord distance (ignoring `z` elevation), matching native DSP power-grid rules. Stacked Labs inherit power coverage through their lowest visible base layer (`resolvePowerPlug()`).
