import type { ItemId } from "../../catalog/items.js";
import type { FactoryError } from "../../error.js";
import type { FactoryView } from "../../factory.js";
import type {
  BuildingKind,
  CanStack,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanConsumePower } from "../power/capabilities.js";
import type { ConveyorBelt } from "./conveyor-belt.js";

/** Belt attachment layer on a {@link SprayCoater}: lower `"cargo"` belt or upper `"proliferator"` supply belt. */
export type SprayCoaterBeltRole = "cargo" | "proliferator";

/** Creation options for adding a {@link SprayCoater} via {@link BuildingDraftCollection.add}. */
export interface SprayCoaterInitOptions extends UprightBuildingInitOptions {
  /** Fixed spray coater item identifier. */
  readonly itemId: typeof ItemId.SprayCoater;
}

/** Read-only spray coater building. */
export interface SprayCoater extends UprightBuilding, CanStack, CanConsumePower {
  /** Fixed building kind tag (`"SprayCoater"`). */
  readonly kind: typeof BuildingKind.SprayCoater;
  /** Fixed spray coater item identifier. */
  readonly itemId: typeof ItemId.SprayCoater;
  /** Immediately underlying spray coater layer, or `undefined` if this layer is the base. */
  readonly stackBottom: SprayCoater | undefined;
  /** Immediately overlying spray coater layer, or `undefined` if none. */
  readonly stackTop: SprayCoater | undefined;
  /**
   * Resolves the lower cargo belt sprayed by this spray coater using native DSP
   * coordinate-matching rules within its owning factory or {@link FactoryView}.
   *
   * @returns Matched cargo {@link ConveyorBelt}, or `undefined` if unmatched.
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this spray coater has been removed.
   */
  resolveCargoBelt(): ConveyorBelt | undefined;
  /**
   * Resolves the upper proliferator supply belt feeding this spray coater using native DSP
   * coordinate-matching rules within its owning factory or {@link FactoryView}.
   *
   * @returns Matched proliferator {@link ConveyorBelt}, or `undefined` if unmatched.
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this spray coater has been removed.
   */
  resolveProliferatorBelt(): ConveyorBelt | undefined;
}
