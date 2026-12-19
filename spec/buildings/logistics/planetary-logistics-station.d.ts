import type { ItemId } from "../../catalog/items.js";
import type {
  BuildingKind,
  HasPorts,
  Port,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanCharge, CanChargeDraft, CanConsumePower } from "../power/capabilities.js";
import type {
  CanPlanetaryTransport,
  CanPlanetaryTransportDraft,
  CanStationStore,
  CanStationStoreDraft,
  StationStore,
  StationStoreDraft,
} from "./capabilities.js";

/** Creation options for adding a {@link PlanetaryLogisticsStation} via {@link BuildingDraftCollection.add}. */
export interface PlanetaryLogisticsStationInitOptions extends UprightBuildingInitOptions {
  /** Fixed planetary logistics station item identifier. */
  readonly itemId: typeof ItemId.PlanetaryLogisticsStation;
}

/**
 * Read-only planetary logistics station (4 bulk storage entries, 12 ground conveyor belt ports,
 * 6–60 MW max charging power, non-stackable, minimum 15 m spacing to other planetary stations
 * and 29 m to interstellar stations).
 */
export interface PlanetaryLogisticsStation
  extends UprightBuilding,
    HasPorts,
    CanCharge,
    CanConsumePower,
    CanStationStore,
    CanPlanetaryTransport {
  /** Fixed building kind tag (`"PlanetaryLogisticsStation"`). */
  readonly kind: typeof BuildingKind.PlanetaryLogisticsStation;
  /** Fixed planetary logistics station item identifier. */
  readonly itemId: typeof ItemId.PlanetaryLogisticsStation;
  /** Twelve physical ground conveyor belt ports ordered by native port index (`0..11`). */
  readonly ports: readonly [Port, Port, Port, Port, Port, Port, Port, Port, Port, Port, Port, Port];
  /** Four bulk item storage entries (`0..3`). */
  readonly storage: readonly [StationStore, StationStore, StationStore, StationStore];
}

/** Mutable {@link PlanetaryLogisticsStation} handle valid only inside an active `editFactory` session. */
export interface PlanetaryLogisticsStationDraft
  extends Omit<
      PlanetaryLogisticsStation,
      keyof CanCharge | keyof CanStationStore | keyof CanPlanetaryTransport
    >,
    CanChargeDraft,
    CanStationStoreDraft,
    CanPlanetaryTransportDraft {
  /** Four mutable bulk item storage handles (`0..3`). */
  readonly storage: readonly [
    StationStoreDraft,
    StationStoreDraft,
    StationStoreDraft,
    StationStoreDraft,
  ];
}
