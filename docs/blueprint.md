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

Single-area planar blueprints covering all 48 `BuildingKind` types / 60 buildable planetary items are supported. Multi-area blueprints or factories whose X or Y span exceeds `32767` (`INT16_MAX`) throw `FactoryError("INVALID_BLUEPRINT")`. Unknown or non-planetary items throw `FactoryError("UNSUPPORTED_BUILDING")`, and calling `factoryToBlueprint` while an `editFactory` transaction is active throws `FactoryError("EDIT_ACTIVE")`.

Terrain and foundation reform rectangles (`BlueprintReform`, native `BPReformData`) are not modeled by `@dspws/core`. `blueprintToFactory` ignores `blueprint.reformData`, and `factoryToBlueprint` does not emit foundation data; use `@dspws/blueprint` directly if you need to inspect or preserve `reformData`.

Native DSP details preserved on round-trips:

- Export automatically rebases coordinates on integer grid steps (shifting factories, including all-positive layouts, by `floor(minX)` / `floor(minY)` so the minimum coordinate lands in `[0, 1)`) and validates post-shift `float32` precision.
- Vertical conveyor belt micro-slope tapers are normalized to crisp `(x, y)` coordinates on `blueprintToFactory` import and re-applied on `factoryToBlueprint` export.
- Dual-endpoint sorter Euler pitch, yaw, and tilt round-trip cleanly with automatic slot snapping.
- Splitter priorities/filters and Logistics Station output port bindings are restored in a second pass after connections are wired.
- 128-int Traffic Monitor parameters, Depot/BattleBase cell filters and partitions, Turret priorities/groups, and HoloBeacon UTF-8 text (`word`, `tags`, `name`, `comment`, `commentColors`) are preserved verbatim.
