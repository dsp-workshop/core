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

- **Supported scope**: Single-area planar blueprints covering all 48 `BuildingKind` types / 60 buildable planetary items. Multi-area blueprints throw `FactoryError("INVALID_BLUEPRINT")`, and unknown or non-planetary items throw `FactoryError("UNSUPPORTED_BUILDING")`.
- **Foundations (`reformData`)**: Terrain/foundation reform rectangles (`BPReformData`) are not modeled by `@dspws/core`; `blueprintToFactory` ignores `blueprint.reformData` and `factoryToBlueprint` does not emit foundation data (use `@dspws/blueprint` directly when you need to inspect or preserve `reformData`).
- **Native DSP fidelity details**:
  - Automatic negative-coordinate area rebasing on export + post-shift `float32` precision validation.
  - Vertical belt micro-slope taper normalization on import and restoration on export.
  - Dual-endpoint sorter Euler pitch/yaw/tilt round-tripping and automatic slot snapping.
  - Two-phase post-connection restoration for Splitter priorities/filters and Logistics Station output port bindings.
  - Full preservation of 128-int Traffic Monitor parameters, Depot/BattleBase cell filters & partitions, Turret priorities/groups, and HoloBeacon UTF-8 `content`.
