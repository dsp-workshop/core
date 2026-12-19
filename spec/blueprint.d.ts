import type { Blueprint, BlueprintLayout } from "@dspws/blueprint";
import type { SignalIconId } from "./catalog/signal-icons.js";
import type { Factory, FactoryView } from "./factory.js";

/** Optional metadata overrides when converting a {@link Factory} via {@link factoryToBlueprint}. */
export interface BlueprintExportOptions {
  /** Short blueprint title. */
  readonly shortDesc?: string;
  /** Multi-line blueprint description. */
  readonly desc?: string;
  /** Blueprint author name. */
  readonly author?: string;
  /** Custom version tag. */
  readonly customVersion?: string;
  /** Serialized external metadata fields. */
  readonly externalFields?: string;
  /** Icon layout preset. */
  readonly layout?: BlueprintLayout;
  /** Primary blueprint icon identifier. */
  readonly icon0?: SignalIconId;
  /** Secondary blueprint icon identifier. */
  readonly icon1?: SignalIconId;
  /** Tertiary blueprint icon identifier. */
  readonly icon2?: SignalIconId;
  /** Fourth blueprint icon identifier. */
  readonly icon3?: SignalIconId;
  /** Fifth blueprint icon identifier. */
  readonly icon4?: SignalIconId;
  /** Creation timestamp in .NET `DateTime.Ticks`. */
  readonly timeTicks?: bigint;
}

/**
 * Projects a {@link Factory} or filtered {@link FactoryView} into a native DSP {@link Blueprint} structure.
 *
 * Always rebases non-empty layouts by `floor(minX)` / `floor(minY)` so minimum coordinates land in `[0, 1)` (including all-positive layouts), and validates shifted connection and stack geometry.
 * Connections or stacks pointing outside a filtered {@link FactoryView} are omitted cleanly.
 *
 * @param factory - Source factory or filtered ROI view to project.
 * @param options - Optional blueprint header metadata overrides.
 * @returns Validated {@link Blueprint} object.
 * @throws {@link FactoryError} (`EDIT_ACTIVE` | `INVALID_ARGUMENT` | `INVALID_BLUEPRINT`) if an edit is active, `options` are invalid, X/Y span exceeds `32767` (`INT16_MAX`), or visible state cannot be represented cleanly in a blueprint.
 */
export declare function factoryToBlueprint(
  factory: FactoryView,
  options?: BlueprintExportOptions,
): Blueprint;

/**
 * Projects a decoded native DSP {@link Blueprint} into a new {@link Factory}.
 *
 * Strictly rejects any unsupported or unknown building item ID (such as non-ground items or
 * modded/future buildings outside the 48 supported ground kinds) with {@link FactoryError}.
 *
 * @param blueprint - Decoded native blueprint structure.
 * @returns New {@link Factory} populated with all projected buildings, connections, stacks, and settings.
 * @throws {@link FactoryError} (`UNSUPPORTED_BUILDING` | `INVALID_BLUEPRINT`) on unsupported buildings or invalid blueprint geometry/settings.
 */
export declare function blueprintToFactory(blueprint: Blueprint): Factory;
