import type { ItemId } from "../../catalog/items.js";
import type { SignalIconId } from "../../catalog/signal-icons.js";
import type { BuildingKind, UprightBuilding, UprightBuildingInitOptions } from "../building.js";
import type { CanConsumePower } from "../power/capabilities.js";

/** Visibility scope of a {@link HoloBeacon} marker (setting `None` also puts the beacon offline). */
export declare const HoloBeaconVisibility: {
  readonly None: 0;
  readonly InSight: 1;
  readonly LocalPlanet: 2;
  readonly LocalStar: 3;
  readonly EntireCluster: 4;
};

/** Union of holo beacon visibility scopes. */
export type HoloBeaconVisibility = (typeof HoloBeaconVisibility)[keyof typeof HoloBeaconVisibility];

/** Detail level displayed by a {@link HoloBeacon} marker. */
export declare const HoloBeaconDetailLevel: {
  readonly None: 0;
  readonly BriefInfo: 1;
  readonly Header: 2;
  readonly DetailedInfo: 3;
};

/** Union of holo beacon detail levels. */
export type HoloBeaconDetailLevel =
  (typeof HoloBeaconDetailLevel)[keyof typeof HoloBeaconDetailLevel];

/** Creation options for adding a {@link HoloBeacon} via {@link BuildingDraftCollection.add}. */
export interface HoloBeaconInitOptions extends UprightBuildingInitOptions {
  /** Fixed holo beacon item identifier. */
  readonly itemId: typeof ItemId.HoloBeacon;
}

/** Read-only holo beacon that projects customizable signage, notes, and optional Dark Fog relay attraction. */
export interface HoloBeacon extends UprightBuilding, CanConsumePower {
  /** Fixed building kind tag (`"HoloBeacon"`). */
  readonly kind: typeof BuildingKind.HoloBeacon;
  /** Fixed holo beacon item identifier. */
  readonly itemId: typeof ItemId.HoloBeacon;
  /** Beacon palette color index in `0..255` (`0` = default color sprite, defaults to `83`). */
  readonly color: number;
  /** Beacon projection height in metres within `5..37.5` at `0.01` m precision (defaults to `12.5`). */
  readonly height: number;
  /** Beacon projection radius in metres within `0..5` at `0.01` m precision (defaults to `1.5`). */
  readonly radius: number;
  /** Visibility scope (`None` turns the beacon offline; defaults to {@link HoloBeaconVisibility.LocalPlanet}). */
  readonly visibility: HoloBeaconVisibility;
  /** Information detail level shown on the beacon (defaults to {@link HoloBeaconDetailLevel.Header}). */
  readonly detailLevel: HoloBeaconDetailLevel;
  /** Signal icon identifier displayed on the beacon, or `undefined` if cleared. */
  readonly iconId: SignalIconId | undefined;
  /** Digital signal channel in `0..999` controlling dynamic color override (defaults to `0`). */
  readonly digitalSignalChannel: number;
  /** Whether this beacon attracts Dark Fog relay stations when powered and visible to the local star (defaults to `false`). */
  readonly attractDarkFogRelay: boolean;
  /** Short floating label shown next to the beacon icon (defaults to `""`). */
  readonly word: string;
  /** Search tags attached to this beacon (serialized as `;`-delimited text in blueprints, defaults to `[]`). */
  readonly tags: readonly string[];
  /** Beacon display title (defaults to `""`). */
  readonly name: string;
  /** Multi-line note or checklist body, up to `2000` UTF-16 code units (defaults to `""`). */
  readonly comment: string;
  /**
   * Per-character text color palette indices (`0..167`, or `undefined` for default text color)
   * matching each UTF-16 code unit of {@link comment}.
   */
  readonly commentColors: readonly (number | undefined)[];
}

/** Mutable {@link HoloBeacon} handle valid only inside an active `editFactory` session. */
export interface HoloBeaconDraft extends HoloBeacon {
  /** Beacon palette color index in `0..255` (`0` = default color sprite, defaults to `83`). */
  color: number;
  /** Beacon projection height in metres within `5..37.5` at `0.01` m precision (defaults to `12.5`). */
  height: number;
  /** Beacon projection radius in metres within `0..5` at `0.01` m precision (defaults to `1.5`). */
  radius: number;
  /** Visibility scope (`None` turns the beacon offline; defaults to {@link HoloBeaconVisibility.LocalPlanet}). */
  visibility: HoloBeaconVisibility;
  /** Information detail level shown on the beacon (defaults to {@link HoloBeaconDetailLevel.Header}). */
  detailLevel: HoloBeaconDetailLevel;
  /** Signal icon identifier displayed on the beacon, or `undefined` if cleared. */
  iconId: SignalIconId | undefined;
  /** Digital signal channel in `0..999` controlling dynamic color override (defaults to `0`). */
  digitalSignalChannel: number;
  /** Whether this beacon attracts Dark Fog relay stations when powered and visible to the local star (defaults to `false`). */
  attractDarkFogRelay: boolean;
  /** Short floating label shown next to the beacon icon (defaults to `""`). */
  word: string;
  /** Search tags attached to this beacon (serialized as `;`-delimited text in blueprints, defaults to `[]`). */
  tags: readonly string[];
  /** Beacon display title (defaults to `""`). */
  name: string;
  /** Multi-line note or checklist body, up to `2000` UTF-16 code units (defaults to `""`). */
  comment: string;
  /**
   * Per-character text color palette indices (`0..167`, or `undefined` for default text color)
   * matching {@link comment}. Setting {@link comment} automatically truncates or pads this array
   * with `undefined`; assigning an array shorter than `comment.length` pads trailing entries with `undefined`.
   */
  commentColors: readonly (number | undefined)[];
}
