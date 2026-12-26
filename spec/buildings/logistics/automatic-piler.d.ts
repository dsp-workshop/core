import type { ItemId } from "../../catalog/items.js";
import type {
  BuildingKind,
  CanStack,
  HasPorts,
  Port,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanConsumePower } from "../power/capabilities.js";

/** Creation options for adding an {@link AutomaticPiler} via {@link BuildingDraftCollection.add}. */
export interface AutomaticPilerInitOptions extends UprightBuildingInitOptions {
  /** Fixed automatic piler item identifier. */
  readonly itemId: typeof ItemId.AutomaticPiler;
}

/**
 * Read-only automatic piler (2 belt ports, vertically stackable with arbitrary yaw, consumes power).
 *
 * Port `0` lies on the front (prefab local `+Z`, facing `+Y` North at `yaw = 0°`) end and port `1`
 * on the rear (prefab local `-Z`, facing `-Y` South at `yaw = 0°`) end. Cargo flowing forward
 * from `ports[1]` (input) to `ports[0]` (output) is piled into higher stacks; cargo flowing in
 * reverse from `ports[0]` (input) to `ports[1]` (output) is split. Unlike depots and splitters,
 * stacked pilers are bounded only by planetary build height (`OUT_OF_HEIGHT`) rather than an
 * 8-layer stack limit.
 */
export interface AutomaticPiler extends UprightBuilding, HasPorts, CanStack, CanConsumePower {
  /** Fixed building kind tag (`"AutomaticPiler"`). */
  readonly kind: typeof BuildingKind.AutomaticPiler;
  /** Fixed automatic piler item identifier. */
  readonly itemId: typeof ItemId.AutomaticPiler;
  /** Two physical conveyor belt ports ordered by native port index (`0..1`). */
  readonly ports: readonly [Port, Port];
  /** Immediately underlying automatic piler, or `undefined` if unstacked. */
  readonly stackBottom: AutomaticPiler | undefined;
  /** Immediately overlying automatic piler, or `undefined` if none. */
  readonly stackTop: AutomaticPiler | undefined;
}
