# Blueprint Projection

English | [简体中文](./blueprint.zh-CN.md)

`blueprintToFactory` and `factoryToBlueprint` convert losslessly between `@dspws/core` factories and `@dspws/blueprint` `Blueprint` objects.

## Usage

```ts
import { BlueprintLayout, decodeBlueprint, encodeBlueprint } from "@dspws/blueprint";
import { blueprintToFactory, factoryToBlueprint, SignalIconId } from "@dspws/core";

const bp = factoryToBlueprint(factory, {
  layout: BlueprintLayout.OneIcon,
  icon0: SignalIconId.Gear,
  shortDesc: "Smelting Array",
});
const text = encodeBlueprint(bp);

const imported = blueprintToFactory(decodeBlueprint(text));
```

## Supported Scope & Fidelity

- **Supported scope**: Single-area planar blueprints covering all 48 `BuildingKind` types / 60 buildable planetary items. Multi-area blueprints or factories whose X or Y span exceeds `32767` (`INT16_MAX`) throw `FactoryError("INVALID_BLUEPRINT")`, unknown or non-planetary items throw `FactoryError("UNSUPPORTED_BUILDING")`, and calling `factoryToBlueprint` while an `editFactory` transaction is active throws `FactoryError("EDIT_ACTIVE")`.
- **Foundations (`reformData`)**: Terrain/foundation reform rectangles (`BlueprintReform`, native `BPReformData`) are not modeled by `@dspws/core`; `blueprintToFactory` ignores `blueprint.reformData` and `factoryToBlueprint` does not emit foundation data (use `@dspws/blueprint` directly when you need to inspect or preserve `reformData`).
- **Native DSP fidelity details**:
  - Automatic integer coordinate rebasing on export (shifts all factories by `floor(minX)` / `floor(minY)` so the minimum coordinate lands in `[0, 1)`, including all-positive layouts) + post-shift `float32` precision validation.
  - Vertical conveyor belt micro-slope tapers are normalized to crisp `(x, y)` coordinates on `blueprintToFactory` import and re-applied on `factoryToBlueprint` export.
  - Dual-endpoint sorter Euler pitch/yaw/tilt round-tripping and automatic slot snapping.
  - Two-phase post-connection restoration for Splitter priorities/filters and Logistics Station output port bindings.
  - Full preservation of 128-int Traffic Monitor parameters, Depot/BattleBase cell filters & partitions, Turret priorities/groups, and HoloBeacon UTF-8 text (`word`, `tags`, `name`, `comment`, `commentColors`).
