import type { ItemId } from "../../catalog/items.js";
import type { BuildingKind, UprightBuilding, UprightBuildingInitOptions } from "../building.js";
import type { CanConsumePower } from "../power/capabilities.js";

/** Creation options for adding a {@link PlanetaryShieldGenerator} via {@link BuildingDraftCollection.add}. */
export interface PlanetaryShieldGeneratorInitOptions extends UprightBuildingInitOptions {
  /** Fixed Planetary Shield Generator item identifier. */
  readonly itemId: typeof ItemId.PlanetaryShieldGenerator;
}

/** Read-only Planetary Shield Generator projecting a planetary energy shield while consuming grid power. */
export interface PlanetaryShieldGenerator extends UprightBuilding, CanConsumePower {
  /** Fixed building kind tag (`"PlanetaryShieldGenerator"`). */
  readonly kind: typeof BuildingKind.PlanetaryShieldGenerator;
  /** Fixed Planetary Shield Generator item identifier. */
  readonly itemId: typeof ItemId.PlanetaryShieldGenerator;
}
