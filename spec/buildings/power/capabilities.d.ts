import type { FactoryError } from "../../error.js";
import type { FactoryView } from "../../factory.js";
import type { Vector3 } from "../../geometry.js";
import type { AnyBuilding } from "../building.js";

/** Read-only capability for buildings with configurable maximum charging power. */
export interface CanCharge {
  /** Maximum charging power in MW (`0.9..9` default `1.8` for logistics distributors; `1.2..12` default `2.4` for battlefield analysis bases; `6..60` default `12` for planetary stations; `30..300` default `60` for interstellar stations). */
  readonly maxChargePower: number;
}

/** Mutable capability for buildings with configurable maximum charging power inside an active `editFactory` session. */
export interface CanChargeDraft extends CanCharge {
  /** Maximum charging power in MW (`0.9..9` default `1.8` for logistics distributors; `1.2..12` default `2.4` for battlefield analysis bases; `6..60` default `12` for planetary stations; `30..300` default `60` for interstellar stations). */
  maxChargePower: number;
}

/** Capability for power-grid node buildings participating in automatic transmission links. */
export interface CanConnectPower {
  /**
   * Resolves all power nodes directly linked to this node by transmission lines using native DSP
   * planetary surface power connection radii within its owning factory or {@link FactoryView}.
   *
   * @returns Directly connected {@link PowerNode} handles in dense slot order.
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this building has been removed.
   */
  resolveConnectedPowerNodes(): readonly PowerNode[];
  /**
   * Resolves this node's 3D transmission-line terminal point in unified planetary grid coordinates
   * (native `powerPoint` transformed by spherical building pose).
   *
   * @returns Transmission-line terminal coordinate in planetary grid units.
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this building has been removed.
   */
  resolvePowerTerminal(): Vector3;
}

/**
 * Capability for power-grid nodes with a non-zero power supply coverage area
 * (local area supply to nearby consumers, independent of whether the building generates power).
 */
export interface CanSupplyPower extends CanConnectPower {
  /**
   * Resolves all power-consuming buildings covered by this node's planetary surface supply radius
   * within its owning factory or {@link FactoryView}.
   *
   * @returns Covered {@link PowerConsumer} handles in dense slot order.
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this building has been removed.
   */
  resolvePoweredBuildings(): readonly PowerConsumer[];
}

/** Capability for power-consuming buildings receiving automatic supply from covering power nodes. */
export interface CanConsumePower {
  /**
   * Resolves all power-supplying nodes whose local planetary surface supply coverage area includes
   * this building within its owning factory or {@link FactoryView} (not upstream grid-wide generators).
   *
   * @returns Covering {@link PowerSupplier} handles in dense slot order (empty when unpowered).
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this building has been removed.
   */
  resolvePowerSuppliers(): readonly PowerSupplier[];
  /**
   * Resolves this consumer's effective power reception plug point in unified planetary grid coordinates
   * (base layer position for stacked labs, input endpoint for sorters, or building placement).
   *
   * @returns Power plug coordinate in planetary grid units.
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this building has been removed.
   */
  resolvePowerPlug(): Vector3;
}

/** Discriminated union of all power-grid node buildings participating in transmission links. */
export type PowerNode = Extract<AnyBuilding, CanConnectPower>;

/** Discriminated union of all power-grid nodes with a non-zero power supply coverage radius. */
export type PowerSupplier = Extract<AnyBuilding, CanSupplyPower>;

/** Discriminated union of all power-consuming buildings covered by power supply radii. */
export type PowerConsumer = Extract<AnyBuilding, CanConsumePower>;
