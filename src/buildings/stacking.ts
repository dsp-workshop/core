/**
 * Vertical building stacking geometry and pairing rules (`FactoryDraft.stack` / `unstack`).
 *
 * Game-rule fidelity:
 * - Supported stacking pairs mirror DSP's `multiLevel` / `multiLevelAlternativeIds` matrix:
 *   same-kind stacking for `Splitter`, `Lab`, `DepotMkI`, `DepotMkII`, `StorageTank`, and
 *   `AutomaticPiler`; cross-kind mounting for `DepotMkI` onto `Splitter`, `DepotMkII` onto
 *   `BattlefieldAnalysisBase`, and `LogisticsDistributor` onto `DepotMkI`/`DepotMkII`.
 * - Yaw alignment: `Splitter` stacks may rotate freely, `DepotMkII` on `BattlefieldAnalysisBase`
 *   must be transposed by exactly 90 degrees (`multiLevelAlternativeYawTransposes`), and all
 *   other pairs must match the underlying building's yaw within `STACK_YAW_TOLERANCE_DEG`.
 * - Joint offset: upper building world position must match `localOffsetToWorld(bottom.pos, bottom.yaw, joint)`
 *   within `STACK_POS_TOLERANCE_WORLD_SQ` (`1e-4 m²`, i.e. `0.01 m` radius), where
 *   `LogisticsDistributor` mounts on the depot's top collider face while all other pairs use
 *   `bottomSpec.lapJoint`.
 * - Edit-time vs diagnostics boundary: this module checks pairwise kind, yaw, and joint geometry;
 *   whole-chain rules (`STACK_LIMIT`, `NEED_GROUND`) are deferred to `diagnostics/index.ts`.
 *   Pairing rules are mirrored by `canStackKinds` / `findMergeStackSupport` in diagnostics.
 */
import { BUILDING_SPECS, type BuildingItemId } from "../catalog.js";
import type { EditSession } from "../engine/edit-patch.js";
import { FactoryError, FactoryErrorCode } from "../engine/error.js";
import { type FactoryStore, KIND_CODE, requireSlot } from "../engine/factory-store.js";
import { localOffsetToWorld } from "../math/planet.js";
import { toWorld, type Vector3, vec3DistanceSq } from "../math/vec3.js";

const STACK_POS_TOLERANCE_WORLD_SQ = Math.fround(1e-4);
const STACK_YAW_TOLERANCE_DEG = Math.fround(1e-4);

/**
 * Computes the native local-space metre offset from `bottom` to `top` for a stacking pair.
 * Logistics distributors mount onto a depot's top collider face (`colliders[0].pos.y + ext.y`),
 * whereas multi-level buildings stack via `bottomSpec.lapJoint`.
 */
export function getStackJointLocal(topKind: number, bottomItemId: number): Vector3 {
  const bottomSpec = BUILDING_SPECS[bottomItemId as BuildingItemId];
  if (topKind === KIND_CODE.LogisticsDistributor) {
    const c0 = bottomSpec.colliders[0];
    if (c0 !== undefined) {
      return { x: 0, y: Math.fround(c0.pos.y + c0.ext.y), z: 0 };
    }
  }
  return bottomSpec.lapJoint;
}

function readSlotPos(store: FactoryStore, slot: number): Vector3 {
  return {
    x: store.posX[slot] ?? 0,
    y: store.posY[slot] ?? 0,
    z: store.posZ[slot] ?? 0,
  };
}

function yawDeltaDegrees(upperYaw: number, lowerYaw: number): number {
  let delta = Math.fround((upperYaw - lowerYaw) % 360);
  if (delta > 180) {
    delta -= 360;
  } else if (delta < -180) {
    delta += 360;
  }
  return Math.abs(delta);
}

/** Validates stacking pair geometry, yaw alignment, and delegates structural stacking to `session`. */
export function stackBuildings(session: EditSession, topId: number, bottomId: number): void {
  session.assertOpen();
  const store = session.store;
  const topSlot = requireSlot(store, topId);
  const bottomSlot = requireSlot(store, bottomId);

  if (topSlot === bottomSlot) {
    throw new FactoryError(FactoryErrorCode.INVALID_STATE, "A building cannot stack onto itself.");
  }
  if (store.stackBottomSlot[topSlot] === bottomSlot) {
    return;
  }

  const topKind = store.kind[topSlot] ?? 0;
  const bottomKind = store.kind[bottomSlot] ?? 0;
  const bottomItemId = store.itemId[bottomSlot] ?? 0;
  const isSplitterPair = topKind === KIND_CODE.Splitter && bottomKind === KIND_CODE.Splitter;
  const isBattleBaseDepotPair =
    topKind === KIND_CODE.DepotMkII && bottomKind === KIND_CODE.BattlefieldAnalysisBase;
  const isSupportedPair =
    isSplitterPair ||
    isBattleBaseDepotPair ||
    (topKind === KIND_CODE.Lab && bottomKind === KIND_CODE.Lab) ||
    (topKind === KIND_CODE.DepotMkI &&
      (bottomKind === KIND_CODE.DepotMkI || bottomKind === KIND_CODE.Splitter)) ||
    (topKind === KIND_CODE.DepotMkII && bottomKind === KIND_CODE.DepotMkII) ||
    (topKind === KIND_CODE.StorageTank && bottomKind === KIND_CODE.StorageTank) ||
    (topKind === KIND_CODE.AutomaticPiler && bottomKind === KIND_CODE.AutomaticPiler) ||
    (topKind === KIND_CODE.LogisticsDistributor &&
      (bottomKind === KIND_CODE.DepotMkI || bottomKind === KIND_CODE.DepotMkII));

  if (!isSupportedPair) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Incompatible building kinds for vertical stacking.",
    );
  }

  const bottomYaw = store.yaw[bottomSlot] ?? 0;
  const topYaw = store.yaw[topSlot] ?? 0;
  if (isBattleBaseDepotPair) {
    if (Math.abs(yawDeltaDegrees(topYaw, bottomYaw) - 90) > STACK_YAW_TOLERANCE_DEG) {
      throw new FactoryError(
        FactoryErrorCode.OUT_OF_RANGE,
        "Depot Mk.II stacked on a Battlefield Analysis Base must have yaw transposed by 90 degrees.",
      );
    }
  } else if (!isSplitterPair && yawDeltaDegrees(topYaw, bottomYaw) > STACK_YAW_TOLERANCE_DEG) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      "Stacked building yaw must match the underlying building.",
    );
  }

  const expectedWorld = localOffsetToWorld(
    readSlotPos(store, bottomSlot),
    bottomYaw,
    getStackJointLocal(topKind, bottomItemId),
  );
  if (
    vec3DistanceSq(toWorld(readSlotPos(store, topSlot)), expectedWorld) >
    STACK_POS_TOLERANCE_WORLD_SQ
  ) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      "Upper building is outside the native stacking joint position tolerance.",
    );
  }

  session.stack(topId, bottomId);
}

/** Detaches `topId` from its underlying stacked building (no-op if unstacked). */
export function unstackBuilding(session: EditSession, topId: number): void {
  session.assertOpen();
  requireSlot(session.store, topId);
  session.unstack(topId);
}
