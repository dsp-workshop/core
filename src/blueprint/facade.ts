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

/** Projects a {@link Factory} or {@link FactoryView} into a native DSP blueprint. */
export function projectFactoryToBlueprint(factory: FactoryView, options?: BlueprintExportOptions) {
  const binding = requireFactoryViewBinding(factory, "factory");
  assertNotEditing(binding.store, "factoryToBlueprint");
  return factoryStoreToBlueprint(binding, options);
}

/** Projects a decoded native DSP blueprint into a new {@link Factory}. */
export function projectBlueprintToFactory(
  blueprint: Parameters<typeof blueprintToFactoryStore>[0],
): Factory {
  return wrapFactoryStore(blueprintToFactoryStore(blueprint));
}
