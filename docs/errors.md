# Error Handling (`FactoryError`)

English | [简体中文](./errors.zh-CN.md)

All validation, domain constraint, transaction lifecycle, history, snapshot codec, and blueprint projection failures in `@dspws/core` throw `FactoryError` with a machine-readable `code: FactoryErrorCode`.

## Catching & Inspecting Errors

```ts
import { editFactory, FactoryError, FactoryErrorCode } from "@dspws/core";

try {
  editFactory(factory, (draft) => {
    // ...
  });
} catch (err) {
  if (err instanceof FactoryError) {
    if (err.code === FactoryErrorCode.OUT_OF_RANGE) {
      // Handle geometric / capacity bound error
    }
    console.error(`[${err.code}]`, err.message);
  } else {
    throw err;
  }
}
```

## Error Code Reference (`9` Codes)

| Code | Typical Causes |
| --- | --- |
| `BUILDING_REMOVED` | Accessed a property/resolver on a removed or rolled-back building handle, or passed a removed handle to `draft.buildings.{connect,disconnect,reverse,stack,unstack}` (`handle.isRemoved`, `handle.id`, and `handle.kind` remain safe to read). |
| `INVALID_ARGUMENT` | Invalid value type, non-finite `Vector3`/`Quaternion`, wrong upgrade-tier item family, unknown item/recipe/tone/icon ID, invalid `HistoryOptions`, `BlueprintExportOptions`, `FactoryMergeOptions`, or `filterFactory` selector, passing a `FactoryView` to `editFactory`/`createHistory`, passing a copied/wrapped handle or factory, cross-factory handle passed to `draft.buildings.*`, or incompatible building kind pair. |
| `INVALID_STATE` | Self-connection, connecting both ends of a sorter to the same building, connecting into an already-occupied port/slot/sorter end, removing a building that still has explicit connections or stack links (call `disconnectAll` / `unstack` first), structural mutation on `FixedArrayDraft` (`push`/`pop`/`splice`/`length = ...`/`delete`), stacking cycles/self-stacking, setting Splitter filter without an output priority port, attaching a sorter to an upper `Lab` layer, station storage/port invariant violations (duplicate item across slots, configuring an empty slot, `sandboxProliferator` without `KeepFull`/`KeepHalf`, output port binding on an input-connected port), setting `LogisticsDistributor.recycleAll = true` when `playerMode !== Recycle`, or calling `undo()`/`redo()`/`clear()` on a disposed or out-of-sync `FactoryHistory`. |
| `OUT_OF_RANGE` | Exceeded native connection distance caps (belt, port, sorter), vertical stack height limits (`8` layers, `15` for `Lab`), stacking joint tolerance or yaw mismatch (`AutomaticPiler`, `LogisticsDistributor`, `DepotMkII` on `BattlefieldAnalysisBase`), `int32` building ID allocator ceiling, signed `int8` belt offset (`-128..127`), cell/slot/port/turret-group/drone-slot index bounds, `HoloBeacon` `comment`/`commentColors` bounds, or monitor/station numeric ranges. |
| `UNSUPPORTED_BUILDING` | Passed an `itemId` outside the 60 supported buildable planetary items or an unexpected `modelIndex` during `draft.buildings.add()` or `blueprintToFactory()`. |
| `INVALID_BLUEPRINT` | Duplicate/non-contiguous area or building indices, invalid `parentIndex` or `areaIndex` references, unknown single-area `areaSegments` or single-area heights exceeding band capacity, ambiguous or invalid multi-area `areaSegments` tropic sequences, invalid parameters/recipes/filters/building settings in `blueprintToFactory()`, or endpoints outside buildable latitude rows (`[-250, +250]`), area dimensions exceeding `32767` (`int16`), or invalid post-rebase `float32` geometry in `factoryToBlueprint()`. |
| `INVALID_BYTES` | Non-`Uint8Array` input, malformed `"DSPW"` snapshot magic, unsupported snapshot version, truncated buffer, trailing bytes after the payload, corrupted pool indices, invalid `nextId`/`int32` ID bounds, or CRC-32 mismatch in `decodeFactory()`. |
| `EDIT_ACTIVE` | Attempted a re-entrant `editFactory()`, `history.undo()`/`redo()`, `diagnoseFactory()`, `diagnoseMerge()`, `encodeFactory()`, `cloneFactory()`, or `factoryToBlueprint()` while an `editFactory` session is still open on the same `Factory`. |
| `DRAFT_CLOSED` | Mutated a `FactoryDraft`, `BuildingDraftCollection`, `*Draft` building handle, or `FixedArrayDraft` after its `editFactory()` callback returned or threw. |

## Transaction Safety Note

If a `FactoryError` (or any other exception) is thrown inside `editFactory(factory, draft => ...)`, all prior edits in that callback are rolled back before the error propagates out, so the `Factory` is never left half-mutated.
