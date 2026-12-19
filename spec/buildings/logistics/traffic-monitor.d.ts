import type { ItemId } from "../../catalog/items.js";
import type { SignalIconId } from "../../catalog/signal-icons.js";
import type { ToneId } from "../../catalog/tones.js";
import type { FactoryError } from "../../error.js";
import type { FactoryView } from "../../factory.js";
import type { BuildingKind, UprightBuilding, UprightBuildingInitOptions } from "../building.js";
import type { CanConsumePower } from "../power/capabilities.js";
import type { ConveyorBelt } from "./conveyor-belt.js";

/** Cargo flow comparison operators for traffic monitors. */
export declare const TrafficMonitorComparison: {
  readonly Equal: 0;
  readonly NotEqual: 1;
  readonly GreaterThanOrEqual: 2;
  readonly GreaterThan: 3;
  readonly LessThanOrEqual: 4;
  readonly LessThan: 5;
};

/** Union of traffic monitor comparison operators. */
export type TrafficMonitorComparison =
  (typeof TrafficMonitorComparison)[keyof typeof TrafficMonitorComparison];

/** Warning and speaker trigger conditions for traffic monitors. */
export declare const TrafficMonitorTrigger: {
  readonly Disabled: 0;
  readonly Fail: 1;
  readonly Pass: 2;
  readonly Occupied: 3;
  readonly NotOccupied: 4;
  readonly OccupiedAndFail: 5;
  readonly NearbyGapAndFail: 6;
};

/** Union of traffic monitor trigger conditions. */
export type TrafficMonitorTrigger =
  (typeof TrafficMonitorTrigger)[keyof typeof TrafficMonitorTrigger];

/** Sandbox item generation or consumption modes for traffic monitors. */
export declare const TrafficMonitorSandboxMode: {
  readonly Disabled: 0;
  readonly Supply: 1;
  readonly Recycle: 2;
};

/** Union of traffic monitor sandbox modes. */
export type TrafficMonitorSandboxMode =
  (typeof TrafficMonitorSandboxMode)[keyof typeof TrafficMonitorSandboxMode];

/** Inner and outer distances in metres over which {@link TrafficMonitor} speaker audio attenuates. */
export interface TrafficMonitorSoundFalloff {
  /** Inner full-volume distance in metres (`0 <= inner <= outer`). */
  readonly inner: number;
  /** Outer silence distance in metres (`inner <= outer <= 400`). */
  readonly outer: number;
}

/** Creation options for adding a {@link TrafficMonitor} via {@link BuildingDraftCollection.add}. */
export interface TrafficMonitorInitOptions extends UprightBuildingInitOptions {
  /** Fixed traffic monitor item identifier. */
  readonly itemId: typeof ItemId.TrafficMonitor;
}

/** Read-only traffic monitor that measures cargo flow on a nearby belt and triggers alarms or speaker output. */
export interface TrafficMonitor extends UprightBuilding, CanConsumePower {
  /** Fixed building kind tag (`"TrafficMonitor"`). */
  readonly kind: typeof BuildingKind.TrafficMonitor;
  /** Fixed traffic monitor item identifier. */
  readonly itemId: typeof ItemId.TrafficMonitor;
  /** Sampling tick offset clamped to `-5..5` (defaults to `0`). */
  readonly offset: number;
  /** Monitored item filter identifier, or `undefined` to monitor all items. */
  readonly filterId: ItemId | undefined;
  /** Target flow rate in items per minute (`>= 0`; clamped up to `7200` items/min). */
  readonly targetRate: number;
  /** Sampling period in seconds within `1..60` (defaults to `6`). */
  readonly period: number;
  /** Flow comparison operator (defaults to {@link TrafficMonitorComparison.LessThan}). */
  readonly comparison: TrafficMonitorComparison;
  /** Warning alarm trigger condition (defaults to {@link TrafficMonitorTrigger.Disabled}). */
  readonly warningTrigger: TrafficMonitorTrigger;
  /** Speaker playback trigger condition (defaults to {@link TrafficMonitorTrigger.Disabled}). */
  readonly speakerTrigger: TrafficMonitorTrigger;
  /** Indicator palette color index in `0..255` (defaults to `113`). */
  readonly passColor: number;
  /** Indicator palette color index in `0..255` (defaults to `13`). */
  readonly failColor: number;
  /** Speaker tone identifier (defaults to {@link ToneId.Alarm1}). */
  readonly toneId: ToneId;
  /** Speaker volume in `0..100` (defaults to `80`). */
  readonly volume: number;
  /** Speaker pitch in `1..109` (defaults to `35`). */
  readonly soundPitch: number;
  /** Whether speaker playback repeats while triggered (defaults to `true`). */
  readonly repeatSound: boolean;
  /** Duration of a single speaker playback in seconds (defaults to `4.0`; tiny positive values quantizing to `<= 0.0001 s` clamp to `0`). */
  readonly soundLength: number;
  /** Warning icon identifier, or `undefined` if cleared (defaults to `402`). */
  readonly warningIconId: SignalIconId | undefined;
  /** Speaker audio falloff distances in metres (defaults to `{ inner: 24, outer: 72 }`). */
  readonly soundFalloff: TrafficMonitorSoundFalloff;
  /** Sandbox item generation/consumption mode (defaults to {@link TrafficMonitorSandboxMode.Disabled}). */
  readonly sandboxMode: TrafficMonitorSandboxMode;
  /** Digital signal channel in `0..999` (defaults to `0`). */
  readonly digitalSignalChannel: number;
  /**
   * Resolves the conveyor belt monitored by this traffic monitor using native DSP
   * coordinate-matching rules within its owning factory or {@link FactoryView}.
   *
   * @returns Matched {@link ConveyorBelt}, or `undefined` if unmatched.
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this monitor has been removed.
   */
  resolveMonitoredBelt(): ConveyorBelt | undefined;
}

/** Mutable {@link TrafficMonitor} handle valid only inside an active `editFactory` session. */
export interface TrafficMonitorDraft extends TrafficMonitor {
  /** Sampling tick offset clamped to `-5..5` (defaults to `0`). */
  offset: number;
  /** Monitored item filter identifier, or `undefined` to monitor all items. */
  filterId: ItemId | undefined;
  /** Target flow rate in items per minute (`>= 0`; clamped up to `7200` items/min). */
  targetRate: number;
  /** Sampling period in seconds within `1..60` (defaults to `6`). */
  period: number;
  /** Flow comparison operator (defaults to {@link TrafficMonitorComparison.LessThan}). */
  comparison: TrafficMonitorComparison;
  /** Warning alarm trigger condition (defaults to {@link TrafficMonitorTrigger.Disabled}). */
  warningTrigger: TrafficMonitorTrigger;
  /** Speaker playback trigger condition (defaults to {@link TrafficMonitorTrigger.Disabled}). */
  speakerTrigger: TrafficMonitorTrigger;
  /** Indicator palette color index in `0..255` (defaults to `113`). */
  passColor: number;
  /** Indicator palette color index in `0..255` (defaults to `13`). */
  failColor: number;
  /** Speaker tone identifier (defaults to {@link ToneId.Alarm1}). */
  toneId: ToneId;
  /** Speaker volume in `0..100` (defaults to `80`). */
  volume: number;
  /** Speaker pitch in `1..109` (defaults to `35`). */
  soundPitch: number;
  /** Whether speaker playback repeats while triggered (defaults to `true`). */
  repeatSound: boolean;
  /** Duration of a single speaker playback in seconds (defaults to `4.0`; tiny positive values quantizing to `<= 0.0001 s` clamp to `0`). */
  soundLength: number;
  /** Warning icon identifier, or `undefined` if cleared (defaults to `402`). */
  warningIconId: SignalIconId | undefined;
  /** Speaker audio falloff distances in metres (defaults to `{ inner: 24, outer: 72 }`). */
  soundFalloff: TrafficMonitorSoundFalloff;
  /** Sandbox item generation/consumption mode (defaults to {@link TrafficMonitorSandboxMode.Disabled}). */
  sandboxMode: TrafficMonitorSandboxMode;
  /** Digital signal channel in `0..999` (defaults to `0`). */
  digitalSignalChannel: number;
}
