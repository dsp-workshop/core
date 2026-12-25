/**
 * Standalone entry points for lossless native DSP blueprint projection.
 *
 * Kept separate from the main handle facade and snapshot entry point so read-only diagnostics
 * workers can tree-shake blueprint projection and `@dspws/blueprint`.
 */
import type { Factory, FactoryView } from "../contracts.js";
import { requireFactoryViewBinding } from "../engine/view.js";
import { wrapFactoryStore } from "../facade/read.js";
import { assertNotEditing } from "../facade/registry.js";
import {
  type BlueprintExportOptions,
  blueprintToFactoryStore,
  factoryStoreToBlueprint,
} from "./projection.js";

/**
 * Projects a {@link Factory} or filtered {@link FactoryView} into a native DSP {@link Blueprint} structure.
 *
 * Validates that all visible building endpoints lie within buildable planetary latitude rows
 * (`[-250, +250]`). Factories confined to a single latitude band project to a single-area
 * blueprint (`areas.length === 1`) using that band's local longitude pitch; factories spanning
 * multiple bands split along native tropic boundaries (`areas.length >= 2`) using the minimum
 * circular longitude arc and native tropic anchor offsets. Connections or stacks pointing outside
 * a filtered {@link FactoryView} are omitted cleanly.
 *
 * @param factory - Source factory or filtered ROI view to project.
 * @param options - Optional blueprint header metadata overrides.
 * @returns Validated {@link Blueprint} object.
 * @throws {@link FactoryError} (`EDIT_ACTIVE` | `INVALID_ARGUMENT` | `INVALID_BLUEPRINT`) if an edit is active, `options` are invalid, visible coordinates lie outside buildable latitude bands, or visible state cannot be represented cleanly in a blueprint.
 */
export function projectFactoryToBlueprint(factory: FactoryView, options?: BlueprintExportOptions) {
  const binding = requireFactoryViewBinding(factory, "factory");
  assertNotEditing(binding.store, "factoryToBlueprint");
  return factoryStoreToBlueprint(binding, options);
}

/**
 * Projects a decoded native DSP {@link Blueprint} into a new {@link Factory} in unified planetary
 * coordinates `(x_eq, y_lat, z)`.
 *
 * Equatorial single-area blueprints (`areas.length === 1`, `areaSegments === 200`) preserve raw
 * `(localOffsetX, localOffsetY)` at `stepX = 1` when `localOffsetY` lies within `[-80, +80]`,
 * centering `y` onto `[-80, +80]` only on overflow. Non-equatorial single-area blueprints carry no
 * absolute row anchor in native DSP, so they project into their matching northern latitude band
 * using native `stepX` (starting at `band.firstRow`, shifting northward within the band only if
 * needed to keep explicit connections within native spherical distance limits) and wrap `x` modulo
 * `1000`; unknown `areaSegments` or heights exceeding that band's row capacity throw
 * `INVALID_BLUEPRINT`. Multi-area blueprints (`areas.length > 1`) reconstruct their exact absolute
 * planetary latitude rows from the unique adjacent `areaSegments` tropic sequence, preserve native
 * `areaIndex = 0` overflow offsets, and normalize `x` modulo `1000`. Strictly rejects any
 * unsupported or unknown building item ID (such as non-ground items or modded/future buildings
 * outside the 48 supported ground kinds) with {@link FactoryError}.
 *
 * @param blueprint - Decoded native blueprint structure.
 * @returns New {@link Factory} populated with all projected buildings, connections, stacks, and settings.
 * @throws {@link FactoryError} (`UNSUPPORTED_BUILDING` | `INVALID_BLUEPRINT`) on unsupported buildings or invalid blueprint geometry/settings.
 */
export function projectBlueprintToFactory(
  blueprint: Parameters<typeof blueprintToFactoryStore>[0],
): Factory {
  return wrapFactoryStore(blueprintToFactoryStore(blueprint));
}
