import {
  type AutomaticPiler,
  BuildingKind,
  blueprintToFactory,
  cloneFactory,
  createFactory,
  createHistory,
  type DepotMkI,
  type DepotMkII,
  DiagnosticCode,
  DistributorDeliveryMode,
  decodeFactory,
  diagnoseFactory,
  diagnoseMerge,
  editFactory,
  encodeFactory,
  FactoryError,
  FactoryErrorCode,
  factoryToBlueprint,
  filterFactory,
  ItemId,
  type LogisticsDistributor,
  PlayerDeliveryMode,
} from "@dspws/core";
import { describe, expect, it } from "vitest";
import { BUILDING_SPECS } from "../../src/catalog.js";
import { crc32 } from "../../src/math/crc32.js";
import {
  LAYER_METRES,
  toGrid,
  transformVec3ByQuat,
  vec3Add,
  yawQuaternion,
} from "../../src/math/vec3.js";

function mustDefined<T>(value: T | undefined, label = "value"): T {
  if (value === undefined) {
    throw new Error(`Expected defined ${label}`);
  }
  return value;
}

function mustAt<T>(items: readonly T[], index: number): T {
  return mustDefined(items[index], `element at index ${index}`);
}

function portWorldPos(
  itemId: keyof typeof BUILDING_SPECS,
  pos: { x: number; y: number; z: number },
  yaw: number,
  index: number,
) {
  const local = mustDefined(
    BUILDING_SPECS[itemId].portPoses[index],
    `port ${index} on item ${itemId}`,
  );
  return vec3Add(pos, toGrid(transformVec3ByQuat(local.position, yawQuaternion(yaw))));
}

function expectFactoryError(fn: () => void, code: FactoryErrorCode): void {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(FactoryError);
    expect((err as FactoryError).code).toBe(code);
    return;
  }
  expect.unreachable(`Expected FactoryError(${code})`);
}

const PILER_LAYER_STEP = Math.fround(
  BUILDING_SPECS[ItemId.AutomaticPiler].lapJoint.y / LAYER_METRES,
);
const DEPOT1_LAYER_STEP = Math.fround(BUILDING_SPECS[ItemId.DepotMkI].lapJoint.y / LAYER_METRES);
const DEPOT1_DIST_OFFSET = Math.fround(
  ((BUILDING_SPECS[ItemId.DepotMkI].colliders[0]?.pos.y ?? 0) +
    (BUILDING_SPECS[ItemId.DepotMkI].colliders[0]?.ext.y ?? 0)) /
    LAYER_METRES,
);
const DEPOT2_DIST_OFFSET = Math.fround(
  ((BUILDING_SPECS[ItemId.DepotMkII].colliders[0]?.pos.y ?? 0) +
    (BUILDING_SPECS[ItemId.DepotMkII].colliders[0]?.ext.y ?? 0)) /
    LAYER_METRES,
);

describe("AutomaticPiler and LogisticsDistributor", () => {
  it("supports AutomaticPiler belt ports, power consumption, and >8-layer stacking without STACK_LIMIT", () => {
    const factory = createFactory();
    const pilerIds: number[] = [];
    let towerId = 0;

    editFactory(factory, (draft) => {
      towerId = draft.buildings.add({
        itemId: ItemId.TeslaTower,
        position: { x: 6, y: 0, z: 0 },
      }).id;

      // Stack 10 AutomaticPilers vertically (exceeds 8-layer storage limit, allowed by native DSP)
      let prev: AutomaticPiler | undefined;
      for (let layer = 0; layer < 10; layer += 1) {
        const pos = { x: 0, y: 0, z: Math.fround(layer * PILER_LAYER_STEP) };
        const piler = draft.buildings.add({ itemId: ItemId.AutomaticPiler, position: pos, yaw: 0 });
        if (prev !== undefined) {
          draft.buildings.stack(piler, prev);
        }
        pilerIds.push(piler.id);
        prev = piler;
      }

      // Connect ports on layer 0: port 1 (input) -> port 0 (output) = forward piling
      const p0 = mustDefined(draft.buildings.get(mustAt(pilerIds, 0)), "piler 0") as AutomaticPiler;
      const inBelt = draft.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: portWorldPos(ItemId.AutomaticPiler, { x: 0, y: 0, z: 0 }, 0, 1),
      });
      const outBelt = draft.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: portWorldPos(ItemId.AutomaticPiler, { x: 0, y: 0, z: 0 }, 0, 0),
      });
      draft.buildings.connect(inBelt, mustAt(p0.ports, 1));
      draft.buildings.connect(mustAt(p0.ports, 0), outBelt);
    });

    const bottomPiler = factory.buildings.get(mustAt(pilerIds, 0)) as AutomaticPiler;
    const topPiler = factory.buildings.get(mustAt(pilerIds, 9)) as AutomaticPiler;
    expect(bottomPiler.kind).toBe(BuildingKind.AutomaticPiler);
    expect(bottomPiler.ports).toHaveLength(2);
    expect(bottomPiler.ports[1]?.inputBelt).toBeDefined();
    expect(bottomPiler.ports[0]?.outputBelt).toBeDefined();
    expect(bottomPiler.stackBottom).toBeUndefined();
    expect(bottomPiler.stackTop?.id).toBe(pilerIds[1]);
    expect(topPiler.stackBottom?.id).toBe(pilerIds[8]);
    expect(topPiler.stackTop).toBeUndefined();
    expect(bottomPiler.resolvePowerSuppliers().map((s) => s.id)).toEqual([towerId]);

    // 10 stacked pilers produce zero STACK_LIMIT / NEED_GROUND diagnostics
    const diags = diagnoseFactory(factory);
    expect(diags.filter((d) => d.code === DiagnosticCode.STACK_LIMIT)).toHaveLength(0);
    expect(diags.filter((d) => d.code === DiagnosticCode.NEED_GROUND)).toHaveLength(0);

    // Floating unstacked AutomaticPiler reports NEED_GROUND
    const floating = createFactory();
    editFactory(floating, (draft) => {
      draft.buildings.add({ itemId: ItemId.AutomaticPiler, position: { x: 0, y: 0, z: 2 } });
    });
    expect(diagnoseFactory(floating).map((d) => d.code)).toContain(DiagnosticCode.NEED_GROUND);

    // Round-trip through snapshot codec and blueprint projection
    const decoded = decodeFactory(encodeFactory(factory));
    expect(decoded.buildings.size).toBe(factory.buildings.size);
    expect((decoded.buildings.get(mustAt(pilerIds, 9)) as AutomaticPiler).stackBottom?.id).toBe(
      pilerIds[8],
    );

    const bp = factoryToBlueprint(factory);
    const reimported = blueprintToFactory(bp);
    expect(reimported.buildings.size).toBe(factory.buildings.size);
    const rePilers = [...reimported.buildings].filter(
      (b): b is AutomaticPiler => b.kind === BuildingKind.AutomaticPiler,
    );
    expect(rePilers).toHaveLength(10);
    expect(rePilers.filter((p) => p.stackBottom !== undefined)).toHaveLength(9);
  });

  it("supports LogisticsDistributor settings, validation, stacking on 8-layer depots, undo/redo, clone, and merge", () => {
    const factory = createFactory();
    const history = createHistory(factory);
    let depot1TopId = 0;
    let dist1Id = 0;
    let depot2Id = 0;
    let dist2Id = 0;
    let towerId = 0;

    editFactory(factory, (draft) => {
      towerId = draft.buildings.add({
        itemId: ItemId.TeslaTower,
        position: { x: 6, y: 0, z: 0 },
      }).id;

      // Stack 8 DepotMkI layers + 1 LogisticsDistributor cap on top (valid 8-depot stack + cap)
      let prevDepot: DepotMkI | undefined;
      for (let i = 0; i < 8; i += 1) {
        const d = draft.buildings.add({
          itemId: ItemId.DepotMkI,
          position: { x: 0, y: 0, z: Math.fround(i * DEPOT1_LAYER_STEP) },
          yaw: 90,
        });
        if (prevDepot !== undefined) {
          draft.buildings.stack(d, prevDepot);
        }
        prevDepot = d;
      }
      depot1TopId = mustDefined(prevDepot, "top depot1").id;
      const dist1 = draft.buildings.add({
        itemId: ItemId.LogisticsDistributor,
        position: {
          x: 0,
          y: 0,
          z: Math.fround(7 * DEPOT1_LAYER_STEP + DEPOT1_DIST_OFFSET),
        },
        yaw: 90,
      });
      draft.buildings.stack(dist1, mustDefined(prevDepot, "top depot1"));
      dist1Id = dist1.id;

      // Single DepotMkII + LogisticsDistributor cap
      const depot2 = draft.buildings.add({
        itemId: ItemId.DepotMkII,
        position: { x: 10, y: 0, z: 0 },
        yaw: 0,
      });
      depot2Id = depot2.id;
      const dist2 = draft.buildings.add({
        itemId: ItemId.LogisticsDistributor,
        position: { x: 10, y: 0, z: DEPOT2_DIST_OFFSET },
        yaw: 0,
      });
      draft.buildings.stack(dist2, depot2);
      dist2Id = dist2.id;
    });

    // Defaults & stacking topology
    const readDist1 = () => factory.buildings.get(dist1Id) as LogisticsDistributor;
    const readDist2 = () => factory.buildings.get(dist2Id) as LogisticsDistributor;
    expect(readDist1().kind).toBe(BuildingKind.LogisticsDistributor);
    expect(readDist1().stackBottom?.id).toBe(depot1TopId);
    expect(readDist1().stackTop).toBeUndefined();
    expect((factory.buildings.get(depot1TopId) as DepotMkI).stackTop?.id).toBe(dist1Id);
    expect((factory.buildings.get(depot2Id) as DepotMkII).stackTop?.id).toBe(dist2Id);
    expect(readDist1().filterId).toBeUndefined();
    expect(readDist1().playerMode).toBe(PlayerDeliveryMode.Both);
    expect(readDist1().distributorMode).toBe(DistributorDeliveryMode.Disabled);
    expect(readDist1().recycleAll).toBe(false);
    expect(readDist1().botAutoReplenish).toBe(false);
    expect(readDist1().maxChargePower).toBe(Math.fround(1.8));
    expect(
      readDist1()
        .resolvePowerSuppliers()
        .map((s) => s.id),
    ).toEqual([towerId]);
    expect(diagnoseFactory(factory)).toHaveLength(0);

    // Mutate settings and verify interaction rules
    editFactory(factory, (draft) => {
      const d1 = mustDefined(draft.buildings.get(dist1Id), "dist1");
      if (d1.kind !== BuildingKind.LogisticsDistributor) expect.unreachable();
      d1.filterId = ItemId.IronIngot;
      d1.playerMode = PlayerDeliveryMode.Recycle;
      d1.distributorMode = DistributorDeliveryMode.Supply;
      d1.recycleAll = true; // resets distributorMode -> Disabled
      expect(d1.distributorMode).toBe(DistributorDeliveryMode.Disabled);
      d1.botAutoReplenish = true;
      d1.maxChargePower = 6.3;

      const d2 = mustDefined(draft.buildings.get(dist2Id), "dist2");
      if (d2.kind !== BuildingKind.LogisticsDistributor) expect.unreachable();
      d2.playerMode = PlayerDeliveryMode.Recycle;
      d2.recycleAll = true; // filterId stays undefined (exports as -1)
      d2.maxChargePower = 0.9;
    });

    expect(readDist1().filterId).toBe(ItemId.IronIngot);
    expect(readDist1().playerMode).toBe(PlayerDeliveryMode.Recycle);
    expect(readDist1().distributorMode).toBe(DistributorDeliveryMode.Disabled);
    expect(readDist1().recycleAll).toBe(true);
    expect(readDist1().botAutoReplenish).toBe(true);
    expect(readDist1().maxChargePower).toBe(Math.fround(6.3));
    expect(readDist2().filterId).toBeUndefined();
    expect(readDist2().recycleAll).toBe(true);
    expect(readDist2().maxChargePower).toBe(Math.fround(0.9));

    // Changing distributorMode or playerMode clears recycleAll
    editFactory(factory, (draft) => {
      const d1 = mustDefined(draft.buildings.get(dist1Id), "dist1");
      if (d1.kind !== BuildingKind.LogisticsDistributor) expect.unreachable();
      d1.distributorMode = DistributorDeliveryMode.Demand;
      expect(d1.recycleAll).toBe(false);
      d1.recycleAll = true;
      d1.playerMode = PlayerDeliveryMode.Supply;
      expect(d1.recycleAll).toBe(false);
    });

    // Validation & atomic rollback
    expectFactoryError(() => {
      editFactory(factory, (draft) => {
        const d1 = mustDefined(draft.buildings.get(dist1Id), "dist1");
        if (d1.kind !== BuildingKind.LogisticsDistributor) expect.unreachable();
        d1.maxChargePower = 3.0;
        d1.recycleAll = true; // playerMode is Supply, not Recycle
      });
    }, FactoryErrorCode.INVALID_STATE);
    expect(readDist1().maxChargePower).toBe(Math.fround(6.3));

    expectFactoryError(() => {
      editFactory(factory, (draft) => {
        const d1 = mustDefined(draft.buildings.get(dist1Id), "dist1");
        if (d1.kind !== BuildingKind.LogisticsDistributor) expect.unreachable();
        d1.maxChargePower = 9.1;
      });
    }, FactoryErrorCode.OUT_OF_RANGE);

    expectFactoryError(() => {
      editFactory(factory, (draft) => {
        const d1 = mustDefined(draft.buildings.get(dist1Id), "dist1");
        if (d1.kind !== BuildingKind.LogisticsDistributor) expect.unreachable();
        d1.maxChargePower = 0.89;
      });
    }, FactoryErrorCode.OUT_OF_RANGE);

    // Reject stacking onto incompatible building (e.g. StorageTank) or stacking onto a distributor
    expectFactoryError(() => {
      editFactory(factory, (draft) => {
        const tank = draft.buildings.add({
          itemId: ItemId.StorageTank,
          position: { x: 30, y: 0, z: 0 },
        });
        const badDist = draft.buildings.add({
          itemId: ItemId.LogisticsDistributor,
          position: { x: 30, y: 0, z: 3 },
        });
        draft.buildings.stack(badDist, tank as unknown as DepotMkI);
      });
    }, FactoryErrorCode.INVALID_ARGUMENT);

    // Undo / Redo
    expect(history.undo()).toBe(true);
    expect(readDist1().playerMode).toBe(PlayerDeliveryMode.Recycle);
    expect(readDist1().recycleAll).toBe(true);
    expect(history.redo()).toBe(true);
    expect(readDist1().playerMode).toBe(PlayerDeliveryMode.Supply);
    expect(readDist1().recycleAll).toBe(false);

    // Clone & merge preserve distributor settings and stack links
    const cloned = cloneFactory(factory);
    expect((cloned.buildings.get(dist1Id) as LogisticsDistributor).maxChargePower).toBe(
      Math.fround(6.3),
    );
    expect((cloned.buildings.get(dist2Id) as LogisticsDistributor).stackBottom?.id).toBe(depot2Id);

    const merged = createFactory();
    const { buildings: idMap } = editFactory(merged, (draft) =>
      draft.merge(factory, { anchor: { x: 100, y: 0, z: 0 } }),
    );
    const mergedDist2 = merged.buildings.get(
      mustDefined(idMap.get(dist2Id), "merged dist2").id,
    ) as LogisticsDistributor;
    expect(mergedDist2.recycleAll).toBe(true);
    expect(mergedDist2.stackBottom?.id).toBe(mustDefined(idMap.get(depot2Id), "merged depot2").id);
  });

  it("round-trips LogisticsDistributor through snapshot codec and native blueprint projection", () => {
    const factory = createFactory();
    let distWithFilterId = 0;
    let distRecycleAllNoFilterId = 0;

    editFactory(factory, (draft) => {
      const depotA = draft.buildings.add({
        itemId: ItemId.DepotMkI,
        position: { x: 0, y: 0, z: 0 },
        yaw: 0,
      });
      const distA = draft.buildings.add({
        itemId: ItemId.LogisticsDistributor,
        position: { x: 0, y: 0, z: DEPOT1_DIST_OFFSET },
        yaw: 0,
      });
      draft.buildings.stack(distA, depotA);
      distA.filterId = ItemId.CopperOre;
      distA.playerMode = PlayerDeliveryMode.Recycle;
      distA.recycleAll = true;
      distA.botAutoReplenish = true;
      distA.maxChargePower = 4.5;
      distWithFilterId = distA.id;

      const depotB = draft.buildings.add({
        itemId: ItemId.DepotMkII,
        position: { x: 10, y: 0, z: 0 },
        yaw: 180,
      });
      const distB = draft.buildings.add({
        itemId: ItemId.LogisticsDistributor,
        position: { x: 10, y: 0, z: DEPOT2_DIST_OFFSET },
        yaw: 180,
      });
      draft.buildings.stack(distB, depotB);
      distB.playerMode = PlayerDeliveryMode.Recycle;
      distB.recycleAll = true;
      distB.maxChargePower = 9;
      distRecycleAllNoFilterId = distB.id;
    });

    // 1. Binary snapshot round-trip
    const decoded = decodeFactory(encodeFactory(factory));
    const decA = decoded.buildings.get(distWithFilterId) as LogisticsDistributor;
    const decB = decoded.buildings.get(distRecycleAllNoFilterId) as LogisticsDistributor;
    expect(decA.filterId).toBe(ItemId.CopperOre);
    expect(decA.playerMode).toBe(PlayerDeliveryMode.Recycle);
    expect(decA.distributorMode).toBe(DistributorDeliveryMode.Disabled);
    expect(decA.recycleAll).toBe(true);
    expect(decA.botAutoReplenish).toBe(true);
    expect(decA.maxChargePower).toBe(Math.fround(4.5));
    expect(decA.stackBottom).toBeDefined();
    expect(decB.filterId).toBeUndefined();
    expect(decB.recycleAll).toBe(true);
    expect(decB.maxChargePower).toBe(9);

    // Reject corrupted distributor flags in snapshot (watts below 900_000)
    const distOnly = createFactory();
    editFactory(distOnly, (draft) => {
      draft.buildings.add({ itemId: ItemId.LogisticsDistributor, position: { x: 0, y: 0, z: 0 } });
    });
    const corrupt = encodeFactory(distOnly).slice();
    const view = new DataView(corrupt.buffer, corrupt.byteOffset, corrupt.byteLength);
    view.setUint32(103, 2 | (100_000 << 6), true);
    view.setUint32(corrupt.byteLength - 4, crc32(corrupt, 0, corrupt.byteLength - 4), true);
    expectFactoryError(() => decodeFactory(corrupt), FactoryErrorCode.INVALID_BYTES);

    // 2. Native blueprint projection round-trip (13 -> 0 mount link, 128-int params, negative filterId for recycleAll)
    const bp = factoryToBlueprint(factory);
    const distRecs = bp.buildings.filter((b) => b.itemId === ItemId.LogisticsDistributor);
    expect(distRecs).toHaveLength(2);

    const recA = mustDefined(
      distRecs.find((r) => r.filterId === -ItemId.CopperOre),
      "recA",
    );
    expect(recA.inputObjIndex).toBeGreaterThanOrEqual(0);
    expect(recA.inputFromSlot).toBe(13);
    expect(recA.inputToSlot).toBe(0);
    expect(recA.parameters.length).toBe(128);
    expect(recA.parameters[0]).toBe(PlayerDeliveryMode.Recycle);
    expect(recA.parameters[1]).toBe(DistributorDeliveryMode.Disabled);
    expect(recA.parameters[2]).toBe(75000); // 4.5 MW = 4_500_000 / 60
    expect(recA.parameters[3]).toBe(1);

    const recB = mustDefined(
      distRecs.find((r) => r.filterId === -1),
      "recB",
    );
    expect(recB.inputFromSlot).toBe(13);
    expect(recB.inputToSlot).toBe(0);
    expect(recB.parameters[2]).toBe(150000); // 9 MW = 9_000_000 / 60
    expect(recB.parameters[3]).toBe(0);

    const reimported = blueprintToFactory(bp);
    expect(reimported.buildings.size).toBe(4);
    const reDists = [...reimported.buildings].filter(
      (b): b is LogisticsDistributor => b.kind === BuildingKind.LogisticsDistributor,
    );
    expect(reDists).toHaveLength(2);
    const reA = mustDefined(
      reDists.find((d) => d.filterId === ItemId.CopperOre),
      "reA",
    );
    expect(reA.recycleAll).toBe(true);
    expect(reA.botAutoReplenish).toBe(true);
    expect(reA.maxChargePower).toBe(Math.fround(4.5));
    expect(reA.stackBottom?.kind).toBe(BuildingKind.DepotMkI);

    const reB = mustDefined(
      reDists.find((d) => d.filterId === undefined),
      "reB",
    );
    expect(reB.recycleAll).toBe(true);
    expect(reB.maxChargePower).toBe(9);
    expect(reB.stackBottom?.kind).toBe(BuildingKind.DepotMkII);
    expect(diagnoseFactory(reimported)).toHaveLength(0);
  });

  it("reports NEED_DEPOT in diagnoseFactory, filtered views, and diagnoseMerge", () => {
    // 1. Unmounted LogisticsDistributor reports NEED_DEPOT (and NOT NEED_GROUND)
    const unmounted = createFactory();
    editFactory(unmounted, (draft) => {
      draft.buildings.add({ itemId: ItemId.LogisticsDistributor, position: { x: 0, y: 0, z: 2 } });
    });
    expect(diagnoseFactory(unmounted).map((d) => d.code)).toEqual([DiagnosticCode.NEED_DEPOT]);

    // 2. Filtered view excluding the host depot reports NEED_DEPOT
    const mounted = createFactory();
    let distId = 0;
    editFactory(mounted, (draft) => {
      const depot = draft.buildings.add({
        itemId: ItemId.DepotMkI,
        position: { x: 0, y: 0, z: 0 },
      });
      const dist = draft.buildings.add({
        itemId: ItemId.LogisticsDistributor,
        position: { x: 0, y: 0, z: DEPOT1_DIST_OFFSET },
      });
      draft.buildings.stack(dist, depot);
      distId = dist.id;
    });
    expect(diagnoseFactory(mounted)).toHaveLength(0);
    expect(diagnoseFactory(filterFactory(mounted, [distId])).map((d) => d.code)).toEqual([
      DiagnosticCode.NEED_DEPOT,
    ]);

    // 3. diagnoseMerge: pasting an unmounted distributor onto an existing top-layer depot succeeds
    const target = createFactory();
    editFactory(target, (draft) => {
      draft.buildings.add({ itemId: ItemId.DepotMkI, position: { x: 0, y: 0, z: 0 }, yaw: 90 });
    });
    const distSource = createFactory();
    editFactory(distSource, (draft) => {
      draft.buildings.add({
        itemId: ItemId.LogisticsDistributor,
        position: { x: 0, y: 0, z: DEPOT1_DIST_OFFSET },
        yaw: 90,
      });
    });
    expect(diagnoseMerge(target, distSource)).toHaveLength(0);

    // Mismatched yaw fails with NEED_DEPOT
    expect(diagnoseMerge(target, distSource, { yaw: 90 }).map((d) => d.code)).toContain(
      DiagnosticCode.NEED_DEPOT,
    );

    // Pasting into empty space fails with NEED_DEPOT
    expect(
      diagnoseMerge(target, distSource, { anchor: { x: 20, y: 0, z: 0 } }).map((d) => d.code),
    ).toEqual([DiagnosticCode.NEED_DEPOT]);
  });
});
