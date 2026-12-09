import type { Blueprint, BlueprintLayout } from "@dspws/blueprint";
import { FactoryError, FactoryErrorCode } from "../engine/error.js";
import type { FactoryStore } from "../engine/factory-store.js";
import type { SignalIconId } from "../generated/catalog.js";

/** Optional metadata overrides when projecting a {@link Factory} via {@link factoryToBlueprint}. */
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
 * Projects a {@link FactoryStore} into a native DSP {@link Blueprint} structure.
 */
export function factoryStoreToBlueprint(
  store: FactoryStore,
  options?: BlueprintExportOptions,
): Blueprint {
  void store;
  void options;
  throw new FactoryError(
    FactoryErrorCode.UNSUPPORTED_BUILDING,
    "Blueprint projection is not yet initialized.",
  );
}

/**
 * Projects a decoded native DSP {@link Blueprint} into a new {@link FactoryStore}.
 */
export function blueprintToFactoryStore(blueprint: Blueprint): FactoryStore {
  void blueprint;
  throw new FactoryError(
    FactoryErrorCode.UNSUPPORTED_BUILDING,
    "Blueprint projection is not yet initialized.",
  );
}
