import type { ItemId } from "../../catalog/items.js";
import type {
  BuildingKind,
  CanStack,
  HasPorts,
  Port,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { DepotMkI } from "./depot-mk-i.js";

/** Physical port arrangement variant of a splitter. */
export declare const SplitterLayout: {
  /** Single-level four-way cross layout (`variant = 0`). */
  readonly A: 0;
  /** Two-level parallel layout (`variant = 1`). */
  readonly B: 1;
  /** Two-level crossing layout (`variant = 2`). */
  readonly C: 2;
};

/** Union of valid {@link SplitterLayout} values. */
export type SplitterLayout = (typeof SplitterLayout)[keyof typeof SplitterLayout];

/** Creation options for adding a {@link Splitter} via {@link BuildingDraftCollection.add}. */
export interface SplitterInitOptions extends UprightBuildingInitOptions {
  /** Fixed splitter item identifier. */
  readonly itemId: typeof ItemId.Splitter;
  /** Port arrangement variant (`A = 0`, `B = 1`, `C = 2`). */
  readonly layout: SplitterLayout;
}

/** Read-only four-way conveyor belt splitter supporting priority routing, filtering, and vertical stacking up to 8 layers. */
export interface Splitter extends UprightBuilding, HasPorts, CanStack {
  /** Fixed building kind tag (`"Splitter"`). */
  readonly kind: typeof BuildingKind.Splitter;
  /** Fixed splitter item identifier. */
  readonly itemId: typeof ItemId.Splitter;
  /** Four physical conveyor belt ports ordered by native port index (`0..3`). */
  readonly ports: readonly [Port, Port, Port, Port];
  /** Physical port arrangement variant (`A = 0`, `B = 1`, `C = 2`). */
  readonly layout: SplitterLayout;
  /** Active priority input port, or `undefined` if none. */
  readonly priorityInput: Port | undefined;
  /** Active priority output port, or `undefined` if none. */
  readonly priorityOutput: Port | undefined;
  /** Item filter applied to `priorityOutput`, or `undefined` if none. */
  readonly priorityFilterId: ItemId | undefined;
  /** Immediately underlying stacked splitter, or `undefined` if unstacked. */
  readonly stackBottom: Splitter | undefined;
  /** Immediately overlying stacked splitter or Mk.I storage depot, or `undefined` if none. */
  readonly stackTop: Splitter | DepotMkI | undefined;
}

/** Mutable {@link Splitter} handle valid only inside an active `editFactory` session. */
export interface SplitterDraft extends Splitter {
  /** Active priority input port (must be a connected input port of this splitter), or `undefined` if none. */
  priorityInput: Port | undefined;
  /** Active priority output port (clearing or disconnecting also clears `priorityFilterId`), or `undefined` if none. */
  priorityOutput: Port | undefined;
  /** Item filter applied to `priorityOutput` (requires non-undefined `priorityOutput`), or `undefined` if none. */
  priorityFilterId: ItemId | undefined;
}
