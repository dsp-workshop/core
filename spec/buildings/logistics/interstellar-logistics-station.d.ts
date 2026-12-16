import type { ItemId } from "../../catalog/items.js";
import type {
  BuildingKind,
  HasPorts,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanCharge, CanChargeDraft, CanConsumePower } from "../power/capabilities.js";
import type {
  CanInterstellarTransport,
  CanInterstellarTransportDraft,
  CanPlanetaryTransport,
  CanPlanetaryTransportDraft,
  CanStationStore,
  CanStationStoreDraft,
} from "./capabilities.js";

/** Creation options for adding an {@link InterstellarLogisticsStation} via {@link BuildingDraftCollection.add}. */
export interface InterstellarLogisticsStationInitOptions extends UprightBuildingInitOptions {
  /** Fixed interstellar logistics station item identifier. */
  readonly itemId: typeof ItemId.InterstellarLogisticsStation;
}

/**
 * Read-only interstellar logistics station (5 bulk storage entries, dedicated Space Warper buffer
 * at port binding index `5`, 12 ground conveyor belt ports, 30–300 MW max charging power,
 * non-stackable, minimum 29 m spacing to any other logistics station).
 */
export interface InterstellarLogisticsStation
  extends UprightBuilding,
    HasPorts,
    CanCharge,
    CanConsumePower,
    CanStationStore,
    CanPlanetaryTransport,
    CanInterstellarTransport {
  /** Fixed building kind tag (`"InterstellarLogisticsStation"`). */
  readonly kind: typeof BuildingKind.InterstellarLogisticsStation;
  /** Fixed interstellar logistics station item identifier. */
  readonly itemId: typeof ItemId.InterstellarLogisticsStation;
}

/** Mutable {@link InterstellarLogisticsStation} handle valid only inside an active `editFactory` session. */
export interface InterstellarLogisticsStationDraft
  extends Omit<
      InterstellarLogisticsStation,
      | keyof CanCharge
      | keyof CanStationStore
      | keyof CanPlanetaryTransport
      | keyof CanInterstellarTransport
    >,
    CanChargeDraft,
    CanStationStoreDraft,
    CanPlanetaryTransportDraft,
    CanInterstellarTransportDraft {}
