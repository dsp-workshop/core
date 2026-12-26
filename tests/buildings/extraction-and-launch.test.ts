import {
  type AdvancedMiningMachine,
  BuildingKind,
  blueprintToFactory,
  cloneFactory,
  createFactory,
  createHistory,
  DiagnosticCode,
  decodeFactory,
  diagnoseFactory,
  diagnoseMerge,
  type EMRailEjector,
  editFactory,
  encodeFactory,
  FactoryError,
  FactoryErrorCode,
  factoryToBlueprint,
  filterFactory,
  ItemId,
  type MiningMachine,
  type OilExtractor,
  StationStoreSandboxMode,
  TransportMode,
  type VerticalLaunchingSilo,
  type WaterPump,
} from "@dspws/core";
import { describe, expect, it } from "vitest";
import { BUILDING_SPECS } from "../../src/catalog.js";
import { crc32 } from "../../src/math/crc32.js";
import { computeSphericalSlotGrid } from "../../src/math/planet.js";
import {
  GRID_METRES,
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

function slotWorldPos(
  itemId: keyof typeof BUILDING_SPECS,
  pos: { x: number; y: number; z: number },
  yaw: number,
  index: number,
) {
  const local = mustDefined(
    BUILDING_SPECS[itemId].slotPoses[index],
    `slot ${index} on item ${itemId}`,
  );
  return computeSphericalSlotGrid(pos, yaw, local.position);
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

describe("Resource extraction and Dyson sphere launching buildings", () => {
  it("supports all 6 buildings with ports, slots, power consumption, and geometry resolvers", () => {
    const factory = createFactory();
    let towerId = 0;
    let minerId = 0;
    let pumpId = 0;
    let oilId = 0;
    let advMinerId = 0;
    let ejectorId = 0;
    let siloId = 0;

    editFactory(factory, (draft) => {
      const tower = draft.buildings.add({
        itemId: ItemId.TeslaTower,
        position: { x: 0, y: 0, z: 0 },
      });
      towerId = tower.id;

      const miner = draft.buildings.add({
        itemId: ItemId.MiningMachine,
        position: { x: 4, y: 0, z: 0 },
        yaw: 0,
      });
      minerId = miner.id;
      const minerBelt = draft.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: portWorldPos(ItemId.MiningMachine, { x: 4, y: 0, z: 0 }, 0, 0),
      });
      draft.buildings.connect(mustAt(miner.ports, 0), minerBelt);

      const pump = draft.buildings.add({
        itemId: ItemId.WaterPump,
        position: { x: 10, y: 0, z: 0 },
        yaw: 90,
      });
      pumpId = pump.id;
      const pumpBelt = draft.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: portWorldPos(ItemId.WaterPump, { x: 10, y: 0, z: 0 }, 90, 0),
      });
      draft.buildings.connect(mustAt(pump.ports, 0), pumpBelt);

      const oil = draft.buildings.add({
        itemId: ItemId.OilExtractor,
        position: { x: 20, y: 0, z: 0 },
        yaw: 0,
      });
      oilId = oil.id;
      // OilExtractor port is 5.2 m (~4.14 grids) from origin, testing the native 28 m^2 distance exception
      const oilBelt = draft.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: portWorldPos(ItemId.OilExtractor, { x: 20, y: 0, z: 0 }, 0, 0),
      });
      draft.buildings.connect(mustAt(oil.ports, 0), oilBelt);

      const advMiner = draft.buildings.add({
        itemId: ItemId.AdvancedMiningMachine,
        position: { x: 40, y: 0, z: 0 },
        yaw: 90,
      });
      advMinerId = advMiner.id;
      const advBelt = draft.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: portWorldPos(ItemId.AdvancedMiningMachine, { x: 40, y: 0, z: 0 }, 90, 1),
      });
      draft.buildings.connect(mustAt(advMiner.ports, 1), advBelt);

      const ejector = draft.buildings.add({
        itemId: ItemId.EMRailEjector,
        position: { x: 70, y: 0, z: 0 },
        yaw: 0,
      });
      ejectorId = ejector.id;
      const ejSlotPos = slotWorldPos(ItemId.EMRailEjector, { x: 70, y: 0, z: 0 }, 0, 0);
      const ejectorBelt = draft.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: ejSlotPos.x + 1, y: ejSlotPos.y, z: ejSlotPos.z },
      });
      const ejectorSorter = draft.buildings.add({
        itemId: ItemId.SorterMkI,
        input: {
          position: { x: ejSlotPos.x + 1, y: ejSlotPos.y, z: ejSlotPos.z },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
        },
        output: { position: ejSlotPos, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      });
      draft.buildings.connect(ejectorBelt, ejectorSorter);
      draft.buildings.connect(ejectorSorter, mustAt(ejector.slots, 0));

      const silo = draft.buildings.add({
        itemId: ItemId.VerticalLaunchingSilo,
        position: { x: 95, y: 0, z: 0 },
        yaw: 0,
      });
      siloId = silo.id;
      const siloSlotPos = slotWorldPos(ItemId.VerticalLaunchingSilo, { x: 95, y: 0, z: 0 }, 0, 0);
      const siloBelt = draft.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: siloSlotPos.x, y: siloSlotPos.y + 1, z: siloSlotPos.z },
      });
      const siloSorter = draft.buildings.add({
        itemId: ItemId.SorterMkI,
        input: {
          position: { x: siloSlotPos.x, y: siloSlotPos.y + 1, z: siloSlotPos.z },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
        },
        output: { position: siloSlotPos, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      });
      draft.buildings.connect(siloBelt, siloSorter);
      draft.buildings.connect(siloSorter, mustAt(silo.slots, 0));
    });

    const miner = factory.buildings.get(minerId) as MiningMachine;
    const pump = factory.buildings.get(pumpId) as WaterPump;
    const oil = factory.buildings.get(oilId) as OilExtractor;
    const advMiner = factory.buildings.get(advMinerId) as AdvancedMiningMachine;
    const ejector = factory.buildings.get(ejectorId) as EMRailEjector;
    const silo = factory.buildings.get(siloId) as VerticalLaunchingSilo;

    expect(miner.kind).toBe(BuildingKind.MiningMachine);
    expect(miner.ports).toHaveLength(1);
    expect(miner.ports[0]?.outputBelt).toBeDefined();
    expect(miner.resolvePowerSuppliers().map((s) => s.id)).toEqual([towerId]);
    expect(miner.resolvePowerPlug()).toEqual({ x: 4, y: 0, z: 0 });

    // MiningMachine sector at yaw = 0 faces -Y (yaw = 180) with apex 1.2 m behind origin
    const sector = miner.resolveMiningArea();
    expect(sector.center.x).toBeCloseTo(4, 4);
    expect(sector.center.y).toBeCloseTo(-1.2 / GRID_METRES, 4);
    expect(sector.center.z).toBe(0);
    expect(sector.yaw).toBe(180);
    expect(sector.radius).toBeCloseTo(7.75 / GRID_METRES, 4);
    expect(sector.halfAngle).toBeCloseTo((Math.acos(0.73) * 180) / Math.PI, 3);

    // WaterPump at (10, 0, 0) yaw = 90: local -Z becomes -X in grid space
    expect(pump.kind).toBe(BuildingKind.WaterPump);
    expect(pump.ports).toHaveLength(1);
    expect(pump.ports[0]?.outputBelt).toBeDefined();
    const intakes = pump.resolveWaterIntakes();
    expect(intakes).toHaveLength(4);
    for (const pt of intakes) {
      expect(pt.x).toBeLessThan(10);
      expect(pt.z).toBeCloseTo(0.03 / 1.3333334, 3);
    }

    // OilExtractor port output at 5.2 m
    expect(oil.kind).toBe(BuildingKind.OilExtractor);
    expect(oil.ports).toHaveLength(1);
    expect(oil.ports[0]?.outputBelt).toBeDefined();

    // AdvancedMiningMachine at (40, 0, 0) yaw = 90: local -Z (10 m) rotates to -X
    expect(advMiner.kind).toBe(BuildingKind.AdvancedMiningMachine);
    expect(advMiner.ports).toHaveLength(9);
    expect(advMiner.ports[1]?.outputBelt).toBeDefined();
    expect(advMiner.miningSpeed).toBe(100);
    expect(advMiner.outputStackSize).toBeUndefined();
    expect(advMiner.localMode).toBe(TransportMode.Supply);
    expect(advMiner.storage.maxCount).toBe(10000);
    expect(advMiner.storage.sandboxMode).toBe(StationStoreSandboxMode.Disabled);
    expect(advMiner.storage.sandboxProliferator).toBe(0);
    expect("itemId" in advMiner.storage).toBe(false);
    expect("portBindings" in advMiner).toBe(false);

    const rect = advMiner.resolveMiningArea();
    expect(rect.center.x).toBeCloseTo(40 - 10 / GRID_METRES, 1);
    expect(rect.center.y).toBeCloseTo(0, 4);
    expect(rect.center.z).toBe(0);
    expect(rect.yaw).toBe(270);
    expect(rect.halfLength).toBeCloseTo(7.75 / GRID_METRES, 4);
    expect(rect.halfWidth).toBeCloseTo(6.25 / GRID_METRES, 4);

    // EMRailEjector and VerticalLaunchingSilo defaults and slot connections
    expect(ejector.kind).toBe(BuildingKind.EMRailEjector);
    expect(ejector.slots).toHaveLength(4);
    expect(ejector.slots[0]?.inputSorter).toBeDefined();
    expect(ejector.orbitId).toBeUndefined();
    expect(ejector.autoOrbit).toBe(false);
    expect(ejector.sandboxBoost).toBe(false);

    expect(silo.kind).toBe(BuildingKind.VerticalLaunchingSilo);
    expect(silo.slots).toHaveLength(3);
    expect(silo.slots[0]?.inputSorter).toBeDefined();
    expect(silo.sandboxBoost).toBe(false);
  });

  it("mutates, validates, undoes/redoes, rolls back, clones, merges, and filters extraction and launch settings", () => {
    const factory = createFactory();
    const history = createHistory(factory);
    let advId = 0;
    let ejectorId = 0;
    let siloId = 0;

    editFactory(factory, (draft) => {
      advId = draft.buildings.add({
        itemId: ItemId.AdvancedMiningMachine,
        position: { x: 0, y: 0, z: 0 },
      }).id;
      ejectorId = draft.buildings.add({
        itemId: ItemId.EMRailEjector,
        position: { x: 30, y: 0, z: 0 },
      }).id;
      siloId = draft.buildings.add({
        itemId: ItemId.VerticalLaunchingSilo,
        position: { x: 60, y: 0, z: 0 },
      }).id;
    });

    editFactory(factory, (draft) => {
      const adv = mustDefined(draft.buildings.get(advId), "adv");
      if (adv.kind !== BuildingKind.AdvancedMiningMachine) expect.unreachable();
      adv.miningSpeed = 300;
      adv.outputStackSize = 4;
      adv.localMode = TransportMode.Storage;
      adv.storage.maxCount = 5000;
      adv.storage.sandboxMode = StationStoreSandboxMode.KeepFull;
      adv.storage.sandboxProliferator = 4;

      const ejector = mustDefined(draft.buildings.get(ejectorId), "ejector");
      if (ejector.kind !== BuildingKind.EMRailEjector) expect.unreachable();
      ejector.orbitId = 20;
      ejector.autoOrbit = true;
      ejector.sandboxBoost = true;

      const silo = mustDefined(draft.buildings.get(siloId), "silo");
      if (silo.kind !== BuildingKind.VerticalLaunchingSilo) expect.unreachable();
      silo.sandboxBoost = true;
    });

    const readAdv = () => factory.buildings.get(advId) as AdvancedMiningMachine;
    const readEjector = () => factory.buildings.get(ejectorId) as EMRailEjector;
    const readSilo = () => factory.buildings.get(siloId) as VerticalLaunchingSilo;

    expect(readAdv().miningSpeed).toBe(300);
    expect(readAdv().outputStackSize).toBe(4);
    expect(readAdv().localMode).toBe(TransportMode.Storage);
    expect(readAdv().storage.maxCount).toBe(5000);
    expect(readAdv().storage.sandboxMode).toBe(StationStoreSandboxMode.KeepFull);
    expect(readAdv().storage.sandboxProliferator).toBe(4);
    expect(readEjector().orbitId).toBe(20);
    expect(readEjector().autoOrbit).toBe(true);
    expect(readEjector().sandboxBoost).toBe(true);
    expect(readSilo().sandboxBoost).toBe(true);

    // Validation errors inside editFactory roll back atomically
    expectFactoryError(() => {
      editFactory(factory, (draft) => {
        const adv = mustDefined(draft.buildings.get(advId), "adv");
        if (adv.kind !== BuildingKind.AdvancedMiningMachine) expect.unreachable();
        adv.miningSpeed = 200;
        adv.miningSpeed = 301;
      });
    }, FactoryErrorCode.OUT_OF_RANGE);
    expect(readAdv().miningSpeed).toBe(300);

    expectFactoryError(() => {
      editFactory(factory, (draft) => {
        const adv = mustDefined(draft.buildings.get(advId), "adv");
        if (adv.kind !== BuildingKind.AdvancedMiningMachine) expect.unreachable();
        adv.localMode = TransportMode.Demand as unknown as typeof TransportMode.Supply;
      });
    }, FactoryErrorCode.INVALID_ARGUMENT);

    expectFactoryError(() => {
      editFactory(factory, (draft) => {
        const adv = mustDefined(draft.buildings.get(advId), "adv");
        if (adv.kind !== BuildingKind.AdvancedMiningMachine) expect.unreachable();
        adv.storage.maxCount = 10001;
      });
    }, FactoryErrorCode.OUT_OF_RANGE);

    expectFactoryError(() => {
      editFactory(factory, (draft) => {
        const adv = mustDefined(draft.buildings.get(advId), "adv");
        if (adv.kind !== BuildingKind.AdvancedMiningMachine) expect.unreachable();
        adv.storage.sandboxMode = StationStoreSandboxMode.Disabled;
        adv.storage.sandboxProliferator = 2;
      });
    }, FactoryErrorCode.INVALID_STATE);

    expectFactoryError(() => {
      editFactory(factory, (draft) => {
        const ejector = mustDefined(draft.buildings.get(ejectorId), "ejector");
        if (ejector.kind !== BuildingKind.EMRailEjector) expect.unreachable();
        ejector.orbitId = 21;
      });
    }, FactoryErrorCode.OUT_OF_RANGE);

    expectFactoryError(() => {
      editFactory(factory, (draft) => {
        const ejector = mustDefined(draft.buildings.get(ejectorId), "ejector");
        if (ejector.kind !== BuildingKind.EMRailEjector) expect.unreachable();
        ejector.orbitId = 0;
      });
    }, FactoryErrorCode.OUT_OF_RANGE);

    // Clearing sandboxMode resets sandboxProliferator to 0
    editFactory(factory, (draft) => {
      const adv = mustDefined(draft.buildings.get(advId), "adv");
      if (adv.kind !== BuildingKind.AdvancedMiningMachine) expect.unreachable();
      adv.storage.sandboxMode = StationStoreSandboxMode.KeepEmpty;
      expect(adv.storage.sandboxProliferator).toBe(0);
    });

    // Undo / Redo restores every field
    expect(history.undo()).toBe(true);
    expect(readAdv().storage.sandboxMode).toBe(StationStoreSandboxMode.KeepFull);
    expect(readAdv().storage.sandboxProliferator).toBe(4);
    expect(history.undo()).toBe(true);
    expect(readAdv().miningSpeed).toBe(100);
    expect(readAdv().outputStackSize).toBeUndefined();
    expect(readAdv().localMode).toBe(TransportMode.Supply);
    expect(readEjector().orbitId).toBeUndefined();
    expect(readEjector().autoOrbit).toBe(false);
    expect(readEjector().sandboxBoost).toBe(false);
    expect(readSilo().sandboxBoost).toBe(false);

    expect(history.redo()).toBe(true);
    expect(readAdv().miningSpeed).toBe(300);
    expect(readEjector().orbitId).toBe(20);
    expect(readSilo().sandboxBoost).toBe(true);

    // Clone, filter, and merge preserve all state
    const cloned = cloneFactory(factory);
    const clonedAdv = cloned.buildings.get(advId) as AdvancedMiningMachine;
    const clonedEjector = cloned.buildings.get(ejectorId) as EMRailEjector;
    const clonedSilo = cloned.buildings.get(siloId) as VerticalLaunchingSilo;
    expect(clonedAdv.miningSpeed).toBe(300);
    expect(clonedAdv.storage.maxCount).toBe(5000);
    expect(clonedEjector.orbitId).toBe(20);
    expect(clonedEjector.autoOrbit).toBe(true);
    expect(clonedSilo.sandboxBoost).toBe(true);

    const filtered = cloneFactory(filterFactory(factory, [advId]));
    expect(filtered.buildings.size).toBe(1);
    expect((filtered.buildings.get(advId) as AdvancedMiningMachine).miningSpeed).toBe(300);

    const merged = createFactory();
    const { buildings: idMap } = editFactory(merged, (d) =>
      d.merge(factory, { anchor: { x: 200, y: 0, z: 0 } }),
    );
    expect(idMap.size).toBe(3);
    const mergedAdv = merged.buildings.get(
      mustDefined(idMap.get(advId), "merged adv").id,
    ) as AdvancedMiningMachine;
    expect(mergedAdv.miningSpeed).toBe(300);
    expect(mergedAdv.storage.maxCount).toBe(5000);
    const mergedEj = merged.buildings.get(
      mustDefined(idMap.get(ejectorId), "merged ejector").id,
    ) as EMRailEjector;
    expect(mergedEj.orbitId).toBe(20);
    expect(mergedEj.autoOrbit).toBe(true);
    expect(mergedEj.sandboxBoost).toBe(true);
    expect(
      (
        merged.buildings.get(
          mustDefined(idMap.get(siloId), "merged silo").id,
        ) as VerticalLaunchingSilo
      ).sandboxBoost,
    ).toBe(true);
  });

  it("round-trips through binary snapshot codec and blueprint projection with strict validation", () => {
    const factory = createFactory();
    let ids = { miner: 0, pump: 0, oil: 0, adv: 0, ejector: 0, silo: 0 };

    editFactory(factory, (draft) => {
      const miner = draft.buildings.add({
        itemId: ItemId.MiningMachine,
        position: { x: 0, y: 0, z: 0 },
      });
      const pump = draft.buildings.add({
        itemId: ItemId.WaterPump,
        position: { x: 10, y: 0, z: 0 },
      });
      const oil = draft.buildings.add({
        itemId: ItemId.OilExtractor,
        position: { x: 20, y: 0, z: 0 },
      });
      const oilBelt = draft.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: portWorldPos(ItemId.OilExtractor, { x: 20, y: 0, z: 0 }, 0, 0),
      });
      draft.buildings.connect(mustAt(oil.ports, 0), oilBelt);

      const adv = draft.buildings.add({
        itemId: ItemId.AdvancedMiningMachine,
        position: { x: 40, y: 0, z: 0 },
        yaw: 180,
      });
      adv.miningSpeed = 250;
      adv.outputStackSize = 3;
      adv.localMode = TransportMode.Storage;
      adv.storage.maxCount = 7500;
      adv.storage.sandboxMode = StationStoreSandboxMode.KeepHalf;
      adv.storage.sandboxProliferator = 2;

      const ejector = draft.buildings.add({
        itemId: ItemId.EMRailEjector,
        position: { x: 70, y: 0, z: 0 },
      });
      ejector.orbitId = 14;
      ejector.autoOrbit = true;
      ejector.sandboxBoost = true;

      const silo = draft.buildings.add({
        itemId: ItemId.VerticalLaunchingSilo,
        position: { x: 95, y: 0, z: 0 },
      });
      silo.sandboxBoost = true;

      ids = {
        miner: miner.id,
        pump: pump.id,
        oil: oil.id,
        adv: adv.id,
        ejector: ejector.id,
        silo: silo.id,
      };
    });

    // 1. Binary snapshot round-trip
    const encoded = encodeFactory(factory);
    const decoded = decodeFactory(encoded);
    expect(decoded.buildings.size).toBe(factory.buildings.size);
    const decAdv = decoded.buildings.get(ids.adv) as AdvancedMiningMachine;
    expect(decAdv.miningSpeed).toBe(250);
    expect(decAdv.outputStackSize).toBe(3);
    expect(decAdv.localMode).toBe(TransportMode.Storage);
    expect(decAdv.storage.maxCount).toBe(7500);
    expect(decAdv.storage.sandboxMode).toBe(StationStoreSandboxMode.KeepHalf);
    expect(decAdv.storage.sandboxProliferator).toBe(2);
    const decEj = decoded.buildings.get(ids.ejector) as EMRailEjector;
    expect(decEj.orbitId).toBe(14);
    expect(decEj.autoOrbit).toBe(true);
    expect(decEj.sandboxBoost).toBe(true);
    expect((decoded.buildings.get(ids.silo) as VerticalLaunchingSilo).sandboxBoost).toBe(true);

    // Reject corrupted orbitId = 21 in binary snapshot flags
    const ejectorOnly = createFactory();
    editFactory(ejectorOnly, (draft) => {
      const e = draft.buildings.add({
        itemId: ItemId.EMRailEjector,
        position: { x: 0, y: 0, z: 0 },
      });
      e.orbitId = 5;
    });
    const corrupt = encodeFactory(ejectorOnly).slice();
    const view = new DataView(corrupt.buffer, corrupt.byteOffset, corrupt.byteLength);
    // flags column for count = 1 starts at header(60) + id(4)+item(2)+var(1)+pos(12)+endPos(12)+yaw(4)+tilt(4)+expYaw(4) = 103
    view.setUint32(103, 21 << 9, true);
    view.setUint32(corrupt.byteLength - 4, crc32(corrupt, 0, corrupt.byteLength - 4), true);
    expectFactoryError(() => decodeFactory(corrupt), FactoryErrorCode.INVALID_BYTES);

    // 2. Blueprint projection round-trip
    const bp = factoryToBlueprint(factory);
    const advRec = mustDefined(
      bp.buildings.find((b) => b.itemId === ItemId.AdvancedMiningMachine),
      "advRec",
    );
    expect(advRec.parameters.length).toBe(2048);
    expect(advRec.parameters[0]).toBe(ItemId.IronOre); // sentinel itemId
    expect(advRec.parameters[1]).toBe(TransportMode.Storage);
    expect(advRec.parameters[3]).toBe(7500);
    expect(advRec.parameters[4]).toBe(StationStoreSandboxMode.KeepHalf);
    expect(advRec.parameters[5]).toBe(200000);
    expect(advRec.parameters[320]).toBe(49000);
    expect(advRec.parameters[328]).toBe(3);
    expect(advRec.parameters[329]).toBe(25000);

    const ejRec = mustDefined(
      bp.buildings.find((b) => b.itemId === ItemId.EMRailEjector),
      "ejRec",
    );
    expect(Array.from(ejRec.parameters)).toEqual([14, 1, 1]);

    const siloRec = mustDefined(
      bp.buildings.find((b) => b.itemId === ItemId.VerticalLaunchingSilo),
      "siloRec",
    );
    expect(Array.from(siloRec.parameters)).toEqual([1]);

    // Native copied MiningMachine blueprints may carry runtime vein filterId; import normalizes it away
    const minerRec = mustDefined(
      bp.buildings.find((b) => b.itemId === ItemId.MiningMachine),
      "minerRec",
    );
    const bpWithRuntimeFilter = {
      ...bp,
      buildings: bp.buildings.map((b) =>
        b === minerRec ? { ...b, filterId: ItemId.CopperOre } : b,
      ),
    };
    const reimported = blueprintToFactory(bpWithRuntimeFilter);
    expect(reimported.buildings.size).toBe(factory.buildings.size);
    const reBuildings = [...reimported.buildings];
    const reAdv = mustDefined(
      reBuildings.find(
        (b): b is AdvancedMiningMachine => b.kind === BuildingKind.AdvancedMiningMachine,
      ),
      "reAdv",
    );
    expect(reAdv.miningSpeed).toBe(250);
    expect(reAdv.outputStackSize).toBe(3);
    expect(reAdv.localMode).toBe(TransportMode.Storage);
    expect(reAdv.storage.maxCount).toBe(7500);
    expect(reAdv.storage.sandboxMode).toBe(StationStoreSandboxMode.KeepHalf);
    expect(reAdv.storage.sandboxProliferator).toBe(2);

    const reEj = mustDefined(
      reBuildings.find((b): b is EMRailEjector => b.kind === BuildingKind.EMRailEjector),
      "reEj",
    );
    expect(reEj.orbitId).toBe(14);
    expect(reEj.autoOrbit).toBe(true);
    expect(reEj.sandboxBoost).toBe(true);

    const reSilo = mustDefined(
      reBuildings.find(
        (b): b is VerticalLaunchingSilo => b.kind === BuildingKind.VerticalLaunchingSilo,
      ),
      "reSilo",
    );
    expect(reSilo.sandboxBoost).toBe(true);
  });

  it("reports ADVANCED_MINER_TOO_CLOSE, EJECTOR_TOO_CLOSE, and EJECTOR_BLOCKED in diagnoseFactory and diagnoseMerge", () => {
    // 1. ADVANCED_MINER_TOO_CLOSE: PLS < 25m, ILS < 29m; AdvancedMiner-AdvancedMiner does NOT emit spacing diagnostic
    const minerSpacing = createFactory();
    editFactory(minerSpacing, (draft) => {
      draft.buildings.add({ itemId: ItemId.AdvancedMiningMachine, position: { x: 0, y: 0, z: 0 } });
      // 19 grids (~23.9 m < 25 m) from AdvancedMiner
      draft.buildings.add({
        itemId: ItemId.PlanetaryLogisticsStation,
        position: { x: 19, y: 0, z: 0 },
      });
      // 22 grids (~27.6 m < 29 m) from AdvancedMiner
      draft.buildings.add({
        itemId: ItemId.InterstellarLogisticsStation,
        position: { x: -22, y: 0, z: 0 },
      });
    });
    const minerDiags = diagnoseFactory(minerSpacing).filter(
      (d) => d.code === DiagnosticCode.ADVANCED_MINER_TOO_CLOSE,
    );
    expect(minerDiags).toHaveLength(2);

    // Two AdvancedMiningMachines side-by-side without overlapping canopies: clean
    const twoMiners = createFactory();
    editFactory(twoMiners, (draft) => {
      draft.buildings.add({
        itemId: ItemId.AdvancedMiningMachine,
        position: { x: 0, y: 0, z: 0 },
        yaw: 0,
      });
      draft.buildings.add({
        itemId: ItemId.AdvancedMiningMachine,
        position: { x: 12, y: 0, z: 0 },
        yaw: 0,
      });
    });
    expect(diagnoseFactory(twoMiners)).toHaveLength(0);

    // 2. EJECTOR_TOO_CLOSE: < 10.6 m vs >= 10.6 m
    const ejectorPair = createFactory();
    editFactory(ejectorPair, (draft) => {
      draft.buildings.add({ itemId: ItemId.EMRailEjector, position: { x: 0, y: 0, z: 0 } });
      // 8 grids (~10.05 m < 10.6 m)
      draft.buildings.add({ itemId: ItemId.EMRailEjector, position: { x: 8, y: 0, z: 0 } });
      // 9 grids (~11.31 m > 10.6 m) from the second ejector -> x = 17
      draft.buildings.add({ itemId: ItemId.EMRailEjector, position: { x: 17, y: 0, z: 0 } });
    });
    const ejTooClose = diagnoseFactory(ejectorPair).filter(
      (d) => d.code === DiagnosticCode.EJECTOR_TOO_CLOSE,
    );
    expect(ejTooClose).toHaveLength(1);

    // 3. EJECTOR_BLOCKED is NOT emitted intra-blueprint (matches DSP BuildTool_BlueprintPaste.CheckBuildConditions)
    const blocked = createFactory();
    let ejectorId = 0;
    let towerId = 0;
    let advId = 0;
    editFactory(blocked, (draft) => {
      ejectorId = draft.buildings.add({
        itemId: ItemId.EMRailEjector,
        position: { x: 0, y: 0, z: 0 },
      }).id;
      // SolarPanel has cullingHeight <= 4.9 m -> NOT a blocker
      draft.buildings.add({ itemId: ItemId.SolarPanel, position: { x: 5, y: 0, z: 0 } });
      // TeslaTower has cullingHeight = 9.7 m > 4.9 m, ext ~= (0.4, 0.4) -> threshold ~ 7.77 m (6.18 grids)
      towerId = draft.buildings.add({
        itemId: ItemId.TeslaTower,
        position: { x: 0, y: 6, z: 0 },
      }).id;
      // AdvancedMiningMachine at (0, 16, 0) yaw = 0 has offset center at (0, 16 - 10/1.257 = 8.04, 0) => ~10.1 m < 14.6 m
      advId = draft.buildings.add({
        itemId: ItemId.AdvancedMiningMachine,
        position: { x: 0, y: 16, z: 0 },
        yaw: 0,
      }).id;
    });
    expect(
      diagnoseFactory(blocked).filter((d) => d.code === DiagnosticCode.EJECTOR_BLOCKED),
    ).toHaveLength(0);
    // Placing the tall buildings onto an existing ejector via diagnoseMerge DOES report EJECTOR_BLOCKED
    const existingEj = filterFactory(blocked, [ejectorId]);
    const incomingBlockers = filterFactory(blocked, [towerId, advId]);
    const selfMergeBlocked = diagnoseMerge(existingEj, incomingBlockers).filter(
      (d) => d.code === DiagnosticCode.EJECTOR_BLOCKED,
    );
    expect(selfMergeBlocked).toHaveLength(2);

    // 4. Cross-factory diagnoseMerge checks both directions for EJECTOR_BLOCKED, EJECTOR_TOO_CLOSE, and ADVANCED_MINER_TOO_CLOSE
    const target = createFactory();
    editFactory(target, (draft) => {
      draft.buildings.add({ itemId: ItemId.EMRailEjector, position: { x: 0, y: 0, z: 0 } });
      draft.buildings.add({
        itemId: ItemId.PlanetaryLogisticsStation,
        position: { x: 50, y: 0, z: 0 },
      });
    });
    const source = createFactory();
    editFactory(source, (draft) => {
      // Blocks target ejector at (0,0,0)
      draft.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 5, z: 0 } });
      // Too close to target ejector
      draft.buildings.add({ itemId: ItemId.EMRailEjector, position: { x: 7, y: 0, z: 0 } });
      // Too close to target PLS at (50, 0, 0)
      draft.buildings.add({
        itemId: ItemId.AdvancedMiningMachine,
        position: { x: 68, y: 0, z: 0 },
      });
    });
    const mergeCodes = diagnoseMerge(target, source).map((d) => d.code);
    expect(mergeCodes).toContain(DiagnosticCode.EJECTOR_BLOCKED);
    expect(mergeCodes).toContain(DiagnosticCode.EJECTOR_TOO_CLOSE);
    expect(mergeCodes).toContain(DiagnosticCode.ADVANCED_MINER_TOO_CLOSE);

    // Reverse direction: source ejector blocked by target tall building
    const tallTarget = createFactory();
    editFactory(tallTarget, (draft) => {
      draft.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 5, z: 0 } });
    });
    const ejectorSource = createFactory();
    editFactory(ejectorSource, (draft) => {
      draft.buildings.add({ itemId: ItemId.EMRailEjector, position: { x: 0, y: 0, z: 0 } });
    });
    expect(diagnoseMerge(tallTarget, ejectorSource).map((d) => d.code)).toContain(
      DiagnosticCode.EJECTOR_BLOCKED,
    );
  });
});
