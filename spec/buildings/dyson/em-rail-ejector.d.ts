import type { ItemId } from "../../catalog/items.js";
import type {
  BuildingKind,
  HasSlots,
  Slot,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanConsumePower } from "../power/capabilities.js";

/** Creation options for adding an {@link EMRailEjector} via {@link BuildingDraftCollection.add}. */
export interface EMRailEjectorInitOptions extends UprightBuildingInitOptions {
  /** Fixed EM-Rail Ejector item identifier. */
  readonly itemId: typeof ItemId.EMRailEjector;
}

/** Read-only EM-Rail Ejector with four sorter slots and Dyson swarm orbit targeting configuration. */
export interface EMRailEjector extends UprightBuilding, HasSlots, CanConsumePower {
  /** Fixed building kind tag (`"EMRailEjector"`). */
  readonly kind: typeof BuildingKind.EMRailEjector;
  /** Fixed EM-Rail Ejector item identifier. */
  readonly itemId: typeof ItemId.EMRailEjector;
  /** Four physical sorter slots ordered by native slot index (`0..3`). */
  readonly slots: readonly [Slot, Slot, Slot, Slot];
  /** Target Dyson swarm orbit index (`1..20`), or `undefined` if unassigned (defaults to `undefined`). */
  readonly orbitId: number | undefined;
  /** Whether to automatically switch to another valid Dyson swarm orbit when the target orbit is out of pitch range (defaults to `false`). */
  readonly autoOrbit: boolean;
  /** Whether sandbox boost mode (rapid firing) is enabled (defaults to `false`). */
  readonly sandboxBoost: boolean;
}

/** Mutable {@link EMRailEjector} handle valid only inside an active `editFactory` session. */
export interface EMRailEjectorDraft extends EMRailEjector {
  /** Target Dyson swarm orbit index (`1..20`), or `undefined` to clear (defaults to `undefined`). */
  orbitId: number | undefined;
  /** Whether to automatically switch to another valid Dyson swarm orbit when the target orbit is out of pitch range (defaults to `false`). */
  autoOrbit: boolean;
  /** Whether sandbox boost mode (rapid firing) is enabled (defaults to `false`). */
  sandboxBoost: boolean;
}
