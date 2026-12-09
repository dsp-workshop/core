import type { Blueprint } from "@dspws/blueprint";
import type { BlueprintExportOptions } from "./blueprint/projection.js";
import type { Factory } from "./contracts.js";
import {
  createFactory as createFactoryImpl,
  decodeFactorySnapshot,
  encodeFactorySnapshot,
  projectBlueprintToFactory,
  projectFactoryToBlueprint,
} from "./facade.js";

export type { BlueprintExportOptions } from "./blueprint/projection.js";
export type { ConveyorBeltPath } from "./buildings/belt-path.js";
export {
  type AnyBuilding,
  type AnyBuildingDraft,
  type AssemblingMachine,
  type AssemblingMachineDraft,
  type AssemblingMachineInitOptions,
  type Building,
  type BuildingInitOptions,
  type CanPower,
  type CanProduce,
  type CanProduceDraft,
  type CanStack,
  type CanStore,
  type CanStoreDraft,
  type ChemicalPlant,
  type ChemicalPlantDraft,
  type ChemicalPlantInitOptions,
  type ConveyorBelt,
  type ConveyorBeltDraft,
  type ConveyorBeltInitOptions,
  type ConveyorBeltSignal,
  type DepotMkI,
  type DepotMkIDraft,
  type DepotMkII,
  type DepotMkIIDraft,
  type DepotMkIIInitOptions,
  type DepotMkIInitOptions,
  type Factory,
  type FactoryDraft,
  type Fractionator,
  type FractionatorInitOptions,
  type HasPorts,
  type HasSlots,
  type Lab,
  type LabDraft,
  type LabInitOptions,
  type MiniatureParticleCollider,
  type MiniatureParticleColliderDraft,
  type MiniatureParticleColliderInitOptions,
  type OilRefinery,
  type OilRefineryDraft,
  type OilRefineryInitOptions,
  type Port,
  type SatelliteSubstation,
  type SatelliteSubstationInitOptions,
  type Slot,
  type Smelter,
  type SmelterDraft,
  type SmelterInitOptions,
  type Sorter,
  type SorterDraft,
  type SorterEndpoint,
  type SorterInitOptions,
  type Splitter,
  type SplitterDraft,
  type SplitterInitOptions,
  SplitterLayout,
  type SprayCoater,
  type SprayCoaterInitOptions,
  type StorageTank,
  type StorageTankDraft,
  type StorageTankInitOptions,
  type TeslaTower,
  type TeslaTowerInitOptions,
  type TrafficMonitor,
  TrafficMonitorComparison,
  type TrafficMonitorDraft,
  type TrafficMonitorInitOptions,
  TrafficMonitorSandboxMode,
  type TrafficMonitorSoundFalloff,
  TrafficMonitorTrigger,
  type UprightBuilding,
  type UprightBuildingInitOptions,
  type WirelessPowerTower,
  type WirelessPowerTowerInitOptions,
} from "./contracts.js";
export type {
  FactoryColumns,
  FactoryFloat32Column,
  FactoryInt32Column,
  FactoryUint8Column,
  FactoryUint16Column,
} from "./engine/columns-view.js";
export type { FactoryPatch } from "./engine/edit-patch.js";
export { FactoryError, FactoryErrorCode } from "./engine/error.js";
export { BuildingKind } from "./engine/factory-store.js";
export {
  type AssemblingMachineItemId,
  type AssemblingMachineRecipeId,
  type BuildingItemId,
  type ChemicalPlantItemId,
  type ChemicalPlantRecipeId,
  type ConveyorBeltItemId,
  ItemId,
  type LabItemId,
  type LabRecipeId,
  type MiniatureParticleColliderRecipeId,
  type OilRefineryRecipeId,
  RecipeId,
  SignalIconId,
  type SmelterItemId,
  type SmelterRecipeId,
  type SorterItemId,
  ToneId,
} from "./generated/catalog.js";
export type { Box3, CubicBezier3, Pose, Quaternion, Vector3 } from "./math/vec3.js";

/** Creates a new empty {@link Factory}. */
export function createFactory(): Factory {
  return createFactoryImpl();
}

/**
 * Encodes an entire {@link Factory} into an uncompressed v1 binary format (`"DSPW"` + CRC32).
 *
 * @param factory - Source factory to encode.
 * @returns Self-contained binary bytes.
 */
export function encodeFactory(factory: Factory): Uint8Array {
  return encodeFactorySnapshot(factory);
}

/**
 * Decodes an independent {@link Factory} from uncompressed v1 binary bytes produced by {@link encodeFactory}.
 *
 * @param bytes - Raw v1 binary bytes.
 * @returns Restored {@link Factory} instance.
 * @throws {@link FactoryError} (`INVALID_BYTES`) if header, version, counts, references, or CRC32 are invalid.
 */
export function decodeFactory(bytes: Uint8Array): Factory {
  return decodeFactorySnapshot(bytes);
}

/**
 * Projects a {@link Factory} into a native DSP {@link Blueprint} structure.
 *
 * @param factory - Source factory to project.
 * @param options - Optional blueprint header metadata overrides.
 * @returns Validated {@link Blueprint} object.
 */
export function factoryToBlueprint(factory: Factory, options?: BlueprintExportOptions): Blueprint {
  return projectFactoryToBlueprint(factory, options);
}

/**
 * Projects a decoded native DSP {@link Blueprint} into a new {@link Factory}.
 *
 * @param blueprint - Decoded native blueprint structure.
 * @returns New {@link Factory} populated with all projected buildings, connections, stacks, and settings.
 */
export function blueprintToFactory(blueprint: Blueprint): Factory {
  return projectBlueprintToFactory(blueprint);
}
