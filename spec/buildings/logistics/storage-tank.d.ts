import type { ItemId } from "../../catalog/items.js";
import type {
  BuildingKind,
  CanStack,
  HasPorts,
  Port,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";

/** Creation options for adding a {@link StorageTank} via {@link BuildingDraftCollection.add}. */
export interface StorageTankInitOptions extends UprightBuildingInitOptions {
  /** Fixed fluid storage tank item identifier. */
  readonly itemId: typeof ItemId.StorageTank;
}

/**
 * Read-only fluid storage tank (10,000 fluid capacity, stackable up to 8 layers).
 *
 * Every layer exposes 4 independent physical conveyor belt ports matching native entity slots.
 */
export interface StorageTank extends UprightBuilding, HasPorts, CanStack {
  /** Fixed building kind tag (`"StorageTank"`). */
  readonly kind: typeof BuildingKind.StorageTank;
  /** Fixed fluid storage tank item identifier. */
  readonly itemId: typeof ItemId.StorageTank;
  /** Four physical conveyor belt ports ordered by native port index (`0..3`). */
  readonly ports: readonly [Port, Port, Port, Port];
  /** Whether fluid input is enabled (defaults to `true`). */
  readonly inputEnabled: boolean;
  /** Whether fluid output is enabled (defaults to `true`). */
  readonly outputEnabled: boolean;
  /** Immediately underlying storage tank, or `undefined` if unstacked. */
  readonly stackBottom: StorageTank | undefined;
  /** Immediately overlying storage tank, or `undefined` if none. */
  readonly stackTop: StorageTank | undefined;
}

/** Mutable {@link StorageTank} handle valid only inside an active `editFactory` session. */
export interface StorageTankDraft extends StorageTank {
  /** Whether fluid input is enabled (defaults to `true`). */
  inputEnabled: boolean;
  /** Whether fluid output is enabled (defaults to `true`). */
  outputEnabled: boolean;
}
