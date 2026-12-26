# Blueprint Projection

English | [简体中文](./blueprint.zh-CN.md)

`blueprintToFactory` and `factoryToBlueprint` convert between `@dspws/core` factories and `@dspws/blueprint` `Blueprint` objects across both single-area and multi-area layouts.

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

## Supported Scope & Projection Rules

Both single-area and multi-area planetary blueprints covering all 48 `BuildingKind` types / 60 buildable planetary items are supported. Unknown or non-planetary item IDs throw `FactoryError("UNSUPPORTED_BUILDING")`, and calling `factoryToBlueprint` while an `editFactory` transaction is active throws `FactoryError("EDIT_ACTIVE")`.

Terrain and foundation reform rectangles (`BlueprintReform`, native `BPReformData`) are not modeled by `@dspws/core`. `blueprintToFactory` ignores `blueprint.reformData`, and `factoryToBlueprint` does not emit foundation data; use `@dspws/blueprint` directly if you need to inspect or preserve `reformData`.

### Coordinate Mapping & Tropics

- **Buildable validation**: `factoryToBlueprint` checks that all visible building endpoints lie within buildable planetary latitude rows (`[-250, +250]`).
- **Longitude arc & polar export**: Factories compute the minimum circular longitude arc covering all non-pole visible buildings, emitting a full-ring area when the layout wraps around the planet. Exact-pole endpoints (`|y| ≈ 250`) collapse to a single point `(0, ±R, 0)`, so both single-area and multi-area exports exclude them from arc scanning and serialize their `localOffsetX` as `0`.
- **Single-area blueprints (`areas.length === 1`)**: Factories confined to a single latitude band export as one area using that band's local longitude pitch. Bounds use primary `localOffsetY` with `0.2`-row boundary contraction. Equatorial imports (`areaSegments === 200`) keep `stepX = 1` and prefer `shiftY = 0` inside `[-80, +80]`, shifting or centering when needed to preserve valid links or reduce facility overlap. Non-equatorial imports evaluate both northern and southern latitude bands (native `stepX`, `x mod 1000`) to avoid pole collapse, stretched links, or hemisphere-flipped collisions.
- **Multi-area blueprints (`areas.length >= 2`)**: Factories spanning multiple latitude bands split along native tropic boundaries with native tropic anchor offsets. On import, `blueprintToFactory` reconstructs absolute planetary latitude rows from the unique adjacent `areaSegments` tropic sequence, preserves native `areaIndex = 0` overflow offsets, and normalizes `x` modulo `1000`.

### `INVALID_BLUEPRINT` Triggers

`blueprintToFactory` throws `FactoryError("INVALID_BLUEPRINT")` when encountering:

- Duplicate or non-contiguous area or building indices, invalid `parentIndex`, or missing/invalid `areaIndex` references.
- Unknown single-area `areaSegments` values or single-area heights exceeding the matching band's row capacity.
- Ambiguous, unknown, or non-contiguous multi-area `areaSegments` tropic sequences.
- Duplicate station storage items, invalid `AdvancedMiningMachine` speed parameters, or invalid connection slots/distances. (Other out-of-range vanilla-like parameters, stale recipes, and inert out-of-range non-station port bindings are clamped or ignored to match DSP blueprint paste.)

`factoryToBlueprint` throws `FactoryError("INVALID_BLUEPRINT")` when encountering:

- Visible building endpoints outside buildable latitude rows (`[-250, +250]`).
- Area dimensions exceeding native `int16` blueprint limits (`32767`).
- Visible state that cannot be represented cleanly in a blueprint (such as invalid post-rebase `float32` precision).

## Native Details Preserved on Round-Trips

- Raw vertical conveyor belt coordinates are preserved verbatim on import; native micro-slope offsets are applied on export with `1 / cos(lat)` east–west scaling.
- Dual-endpoint sorter Euler pitch, yaw, and tilt round-trip cleanly with automatic slot snapping, opposite belt-end lateral slide, and polar `18°` realignment.
- Cover-paste duplicate out-of-range non-station port belt stubs are merged onto valid sibling stubs on the same building.
- Splitter priorities/filters and Logistics Station output port bindings are restored in a second pass after connections are wired.
- 128-int Traffic Monitor parameters, Depot/BattleBase cell filters and partitions, Turret priorities/groups, and HoloBeacon UTF-8 text (`word`, `tags`, `name`, `comment`, `commentColors`) are preserved verbatim.
