import {
  BuildingKind,
  blueprintToFactory,
  cloneFactory,
  createFactory,
  createHistory,
  DiagnosticCode,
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
  StationStoreSandboxMode,
  TransportMode,
} from "@dspws/core";
import { describe, expect, it } from "vitest";
import { BUILDING_SPECS } from "../../src/catalog.js";
import {
  GRID_METRES,
  toGrid,
  transformVec3ByQuat,
  vec3Add,
  yawQuaternion,
} from "../../src/math/vec3.js";

function mustAt<T>(items: readonly T[], index: number): T {
  const v = items[index];
  if (v === undefined) throw new Error(`Missing index ${index}`);
  return v;
}

function portWorldPos(
  itemId: typeof ItemId.PlanetaryLogisticsStation | typeof ItemId.InterstellarLogisticsStation,
  pos: { x: number; y: number; z: number },
  yaw: number,
  portIndex: number,
) {
  const p = BUILDING_SPECS[itemId].portPoses[portIndex];
  if (p === undefined) throw new Error(`Missing port ${portIndex}`);
  return vec3Add(pos, toGrid(transformVec3ByQuat(p.position, yawQuaternion(yaw))));
}

function expectFactoryError(fn: () => void, code: FactoryErrorCode): void {
  try {
    fn();
    expect.unreachable(`Expected FactoryError(${code})`);
  } catch (err) {
    expect(err).toBeInstanceOf(FactoryError);
    expect((err as FactoryError).code).toBe(code);
  }
}

describe("Logistics stations: PlanetaryLogisticsStation and InterstellarLogisticsStation", () => {
  it("initializes PLS and ILS defaults, validates storage/transport/charge invariants, and supports cascade clearing", () => {
    const factory = createFactory();
    let plsId = 0;
    let ilsId = 0;

    editFactory(factory, (d) => {
      const pls = d.buildings.add({
        itemId: ItemId.PlanetaryLogisticsStation,
        position: { x: 0, y: 0, z: 0 },
      });
      plsId = pls.id;

      // PLS defaults
      expect(pls.kind).toBe(BuildingKind.PlanetaryLogisticsStation);
      expect(pls.ports).toHaveLength(12);
      expect(pls.storage).toHaveLength(4);
      expect(pls.localModes).toHaveLength(4);
      expect([...pls.localModes]).toEqual([
        TransportMode.Storage,
        TransportMode.Storage,
        TransportMode.Storage,
        TransportMode.Storage,
      ]);
      expect(pls.portBindings).toHaveLength(12);
      expect(pls.portBindings.every((b) => b === undefined)).toBe(true);
      expect(pls.maxChargePower).toBe(12);
      expect(pls.outputStackSize).toBeUndefined();
      expect(pls.droneRange).toBe(180);
      expect(pls.minDroneLoad).toBe(10);
      expect(pls.droneAutoReplenish).toBe(false);

      // Mutating empty storage entry or localMode fails
      expectFactoryError(() => {
        mustAt(pls.storage, 0).maxCount = 500;
      }, FactoryErrorCode.INVALID_STATE);
      expectFactoryError(() => {
        pls.localModes[0] = TransportMode.Supply;
      }, FactoryErrorCode.INVALID_STATE);

      // Assigning itemId initializes maxCount = 5000 and localModes[0] = Supply
      mustAt(pls.storage, 0).itemId = ItemId.IronIngot;
      expect(mustAt(pls.storage, 0).itemId).toBe(ItemId.IronIngot);
      expect(mustAt(pls.storage, 0).maxCount).toBe(5000);
      expect(pls.localModes[0]).toBe(TransportMode.Supply);

      // Duplicate itemId rejected
      expectFactoryError(() => {
        mustAt(pls.storage, 1).itemId = ItemId.IronIngot;
      }, FactoryErrorCode.INVALID_STATE);

      // Sandbox proliferator requires KeepFull or KeepHalf, and resets on Disabled/KeepEmpty
      expectFactoryError(() => {
        mustAt(pls.storage, 0).sandboxProliferator = 2;
      }, FactoryErrorCode.INVALID_STATE);
      mustAt(pls.storage, 0).sandboxMode = StationStoreSandboxMode.KeepFull;
      mustAt(pls.storage, 0).sandboxProliferator = 3.5;
      expect(mustAt(pls.storage, 0).sandboxProliferator).toBe(3.5);
      mustAt(pls.storage, 0).sandboxMode = StationStoreSandboxMode.KeepEmpty;
      expect(mustAt(pls.storage, 0).sandboxProliferator).toBe(0);

      // Bounds validation
      expectFactoryError(() => {
        mustAt(pls.storage, 0).maxCount = 10001;
      }, FactoryErrorCode.OUT_OF_RANGE);
      expectFactoryError(() => {
        pls.maxChargePower = 5.9;
      }, FactoryErrorCode.OUT_OF_RANGE);
      expectFactoryError(() => {
        pls.maxChargePower = 61;
      }, FactoryErrorCode.OUT_OF_RANGE);
      pls.maxChargePower = 48;
      pls.outputStackSize = 3;
      pls.droneRange = 90;
      pls.minDroneLoad = 50;
      pls.droneAutoReplenish = true;

      // Port binding allowed on unconnected or output ports, forbidden on input ports; clearing itemId clears bindings
      const inBelt = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: portWorldPos(ItemId.PlanetaryLogisticsStation, { x: 0, y: 0, z: 0 }, 0, 0),
      });
      d.buildings.connect(inBelt, mustAt(pls.ports, 0));
      expectFactoryError(() => {
        pls.portBindings[0] = 0;
      }, FactoryErrorCode.INVALID_STATE);
      d.buildings.disconnect(mustAt(pls.ports, 0));
      d.buildings.remove(inBelt.id);

      const outBelt = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: portWorldPos(ItemId.PlanetaryLogisticsStation, { x: 0, y: 0, z: 0 }, 0, 1),
      });
      d.buildings.connect(mustAt(pls.ports, 1), outBelt);
      pls.portBindings[1] = 0;
      expect(pls.portBindings[1]).toBe(0);
      // PLS cannot bind index 4 or 5 (only 0..3)
      expectFactoryError(() => {
        pls.portBindings[1] = 4;
      }, FactoryErrorCode.OUT_OF_RANGE);

      // Clearing storage[0].itemId cascades to maxCount, sandbox, localModes, and portBindings
      mustAt(pls.storage, 0).itemId = undefined;
      expect(mustAt(pls.storage, 0).maxCount).toBe(0);
      expect(mustAt(pls.storage, 0).sandboxMode).toBe(StationStoreSandboxMode.Disabled);
      expect(pls.localModes[0]).toBe(TransportMode.Storage);
      expect(pls.portBindings[1]).toBeUndefined();

      // Re-bind to empty slot 2: disconnecting output belt preserves binding (native DSP behavior);
      // reconnecting an output belt keeps it; connecting an input belt clears it.
      pls.portBindings[1] = 2;
      expect(pls.portBindings[1]).toBe(2);
      d.buildings.disconnect(mustAt(pls.ports, 1));
      expect(pls.portBindings[1]).toBe(2);
      d.buildings.connect(mustAt(pls.ports, 1), outBelt);
      expect(pls.portBindings[1]).toBe(2);
      d.buildings.disconnect(mustAt(pls.ports, 1));
      d.buildings.connect(outBelt, mustAt(pls.ports, 1));
      expect(pls.portBindings[1]).toBeUndefined();
      d.buildings.disconnect(mustAt(pls.ports, 1));

      // ILS defaults and interstellar settings
      const ils = d.buildings.add({
        itemId: ItemId.InterstellarLogisticsStation,
        position: { x: 40, y: 0, z: 0 },
      });
      ilsId = ils.id;
      expect(ils.storage).toHaveLength(5);
      expect(ils.localModes).toHaveLength(5);
      expect(ils.remoteModes).toHaveLength(5);
      expect(ils.maxChargePower).toBe(60);
      expect(ils.vesselRange).toBeUndefined();
      expect(ils.includeOrbitalCollector).toBe(true);
      expect(ils.warpDistance).toBe(12);
      expect(ils.warperRequired).toBe(true);
      expect(ils.minVesselLoad).toBe(100);
      expect(ils.vesselAutoReplenish).toBe(false);

      mustAt(ils.storage, 0).itemId = ItemId.CopperIngot;
      expect(mustAt(ils.storage, 0).maxCount).toBe(10000);
      expect(ils.localModes[0]).toBe(TransportMode.Supply);
      expect(ils.remoteModes[0]).toBe(TransportMode.Supply);
      mustAt(ils.storage, 0).maxCount = 20000;
      ils.localModes[0] = TransportMode.Demand;
      ils.remoteModes[0] = TransportMode.Storage;

      ils.maxChargePower = 300;
      ils.vesselRange = 25;
      ils.includeOrbitalCollector = false;
      ils.warpDistance = 0.2;
      ils.warperRequired = false;
      ils.minVesselLoad = 40;
      ils.vesselAutoReplenish = true;

      // ILS port binding supports index 5 (dedicated Space Warper buffer)
      const warperBelt = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: portWorldPos(ItemId.InterstellarLogisticsStation, { x: 40, y: 0, z: 0 }, 0, 11),
      });
      d.buildings.connect(mustAt(ils.ports, 11), warperBelt);
      ils.portBindings[11] = 5;
      expect(ils.portBindings[11]).toBe(5);
      expectFactoryError(() => {
        ils.portBindings[11] = 6;
      }, FactoryErrorCode.OUT_OF_RANGE);
    });

    const pls = factory.buildings.get(plsId);
    const ils = factory.buildings.get(ilsId);
    if (pls?.kind !== BuildingKind.PlanetaryLogisticsStation) throw new Error("Expected PLS");
    if (ils?.kind !== BuildingKind.InterstellarLogisticsStation) throw new Error("Expected ILS");
    expect(pls.maxChargePower).toBe(48);
    expect(pls.outputStackSize).toBe(3);
    expect(pls.droneRange).toBe(90);
    expect(pls.minDroneLoad).toBe(50);
    expect(pls.droneAutoReplenish).toBe(true);

    expect(ils.maxChargePower).toBe(300);
    expect(ils.vesselRange).toBe(25);
    expect(ils.includeOrbitalCollector).toBe(false);
    expect(ils.warpDistance).toBe(Math.fround(0.2));
    expect(ils.warperRequired).toBe(false);
    expect(ils.minVesselLoad).toBe(40);
    expect(ils.vesselAutoReplenish).toBe(true);
    expect(ils.portBindings[11]).toBe(5);
    expect(mustAt(ils.storage, 0).maxCount).toBe(20000);
    expect(ils.localModes[0]).toBe(TransportMode.Demand);
    expect(ils.remoteModes[0]).toBe(TransportMode.Storage);
  });

  it("enforces FixedArrayDraft semantics: index validation, blocked resizing, DRAFT_CLOSED, and atomic rollback", () => {
    const factory = createFactory();
    let capturedFilterIds: unknown;
    let capturedLocalModes: unknown;
    let depotId = 0;
    let plsId = 0;

    editFactory(factory, (d) => {
      const depot = d.buildings.add({ itemId: ItemId.DepotMkI, position: { x: 0, y: 0, z: 0 } });
      depotId = depot.id;
      const pls = d.buildings.add({
        itemId: ItemId.PlanetaryLogisticsStation,
        position: { x: 20, y: 0, z: 0 },
      });
      plsId = pls.id;
      mustAt(pls.storage, 0).itemId = ItemId.Steel;

      expect(Array.isArray(depot.filterIds)).toBe(true);
      const firstFilterIds = depot.filterIds;
      const firstLocalModes = pls.localModes;
      expect(depot.filterIds).toBe(firstFilterIds);
      expect(pls.localModes).toBe(firstLocalModes);

      // Blocked structural mutators & length resize
      expectFactoryError(() => {
        (depot.filterIds as unknown as { push: (v: unknown) => void }).push(ItemId.IronIngot);
      }, FactoryErrorCode.INVALID_STATE);
      expectFactoryError(() => {
        (depot.filterIds as unknown as { length: number }).length = 10;
      }, FactoryErrorCode.INVALID_STATE);
      expectFactoryError(() => {
        pls.localModes[-1] = TransportMode.Demand;
      }, FactoryErrorCode.OUT_OF_RANGE);
      expectFactoryError(() => {
        pls.localModes[4] = TransportMode.Demand;
      }, FactoryErrorCode.OUT_OF_RANGE);

      capturedFilterIds = depot.filterIds;
      capturedLocalModes = pls.localModes;
    });

    // Mutating captured FixedArrayDraft after editFactory closes throws DRAFT_CLOSED
    expectFactoryError(() => {
      (capturedFilterIds as (ItemId | undefined)[])[0] = ItemId.Coal;
    }, FactoryErrorCode.DRAFT_CLOSED);
    expectFactoryError(() => {
      (capturedLocalModes as TransportMode[])[0] = TransportMode.Demand;
    }, FactoryErrorCode.DRAFT_CLOSED);

    // Atomic rollback restores both FixedArrayDraft & StationStoreDraft mutations
    expect(() => {
      editFactory(factory, (d) => {
        const depot = d.buildings.get(depotId);
        const pls = d.buildings.get(plsId);
        if (depot?.kind !== BuildingKind.DepotMkI) throw new Error("Expected depot");
        if (pls?.kind !== BuildingKind.PlanetaryLogisticsStation) throw new Error("Expected PLS");
        depot.filterIds[0] = ItemId.Coal;
        pls.localModes[0] = TransportMode.Demand;
        mustAt(pls.storage, 0).maxCount = 8000;
        throw new Error("abort");
      });
    }).toThrow("abort");

    const depotAfter = factory.buildings.get(depotId);
    const plsAfter = factory.buildings.get(plsId);
    if (depotAfter?.kind !== BuildingKind.DepotMkI) throw new Error("Expected depot");
    if (plsAfter?.kind !== BuildingKind.PlanetaryLogisticsStation) throw new Error("Expected PLS");
    expect(depotAfter.filterIds[0]).toBeUndefined();
    expect(plsAfter.localModes[0]).toBe(TransportMode.Supply);
    expect(mustAt(plsAfter.storage, 0).maxCount).toBe(5000);
  });

  it("supports history undo/redo (including port disconnect binding restore), clone/filter/merge, snapshot codec, and blueprint projection", () => {
    const factory = createFactory();
    const history = createHistory(factory);
    let ilsId = 0;
    let beltId = 0;

    editFactory(factory, (d) => {
      const ils = d.buildings.add({
        itemId: ItemId.InterstellarLogisticsStation,
        position: { x: 10, y: 10, z: 0 },
      });
      ilsId = ils.id;
      const belt = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: portWorldPos(ItemId.InterstellarLogisticsStation, { x: 10, y: 10, z: 0 }, 0, 2),
      });
      beltId = belt.id;
      d.buildings.connect(mustAt(ils.ports, 2), belt);
      mustAt(ils.storage, 0).itemId = ItemId.Graphene;
      mustAt(ils.storage, 0).maxCount = 15000;
      mustAt(ils.storage, 0).sandboxMode = StationStoreSandboxMode.KeepHalf;
      mustAt(ils.storage, 0).sandboxProliferator = 2.5;
      ils.localModes[0] = TransportMode.Demand;
      ils.remoteModes[0] = TransportMode.Supply;
      ils.portBindings[2] = 0;
      ils.maxChargePower = 180;
      ils.outputStackSize = 4;
      ils.vesselRange = 15;
    });

    // Disconnect output belt -> preserves portBindings[2]; connecting as input clears it, and undo restores both!
    editFactory(factory, (d) => {
      const ils = d.buildings.get(ilsId);
      if (ils?.kind !== BuildingKind.InterstellarLogisticsStation) throw new Error("Expected ILS");
      d.buildings.disconnect(mustAt(ils.ports, 2));
      expect(ils.portBindings[2]).toBe(0);
    });
    editFactory(factory, (d) => {
      const ils = d.buildings.get(ilsId);
      const belt = d.buildings.get(beltId);
      if (
        ils?.kind !== BuildingKind.InterstellarLogisticsStation ||
        belt?.kind !== BuildingKind.ConveyorBelt
      ) {
        throw new Error("Expected ILS and belt");
      }
      d.buildings.connect(belt, mustAt(ils.ports, 2));
      expect(ils.portBindings[2]).toBeUndefined();
    });
    expect(history.undo()).toBe(true);
    {
      const ils = factory.buildings.get(ilsId);
      if (ils?.kind !== BuildingKind.InterstellarLogisticsStation) throw new Error("Expected ILS");
      expect(ils.ports[2]?.inputBelt).toBeUndefined();
      expect(ils.portBindings[2]).toBe(0);
    }
    expect(history.undo()).toBe(true);
    {
      const ils = factory.buildings.get(ilsId);
      if (ils?.kind !== BuildingKind.InterstellarLogisticsStation) throw new Error("Expected ILS");
      expect(ils.ports[2]?.outputBelt?.id).toBe(beltId);
      expect(ils.portBindings[2]).toBe(0);
    }

    // Both full clone and filtered station-only clone preserve the station's port binding (native DSP behavior)
    const fullClone = cloneFactory(factory);
    const fullIls = fullClone.buildings.get(ilsId);
    if (fullIls?.kind !== BuildingKind.InterstellarLogisticsStation)
      throw new Error("Expected ILS");
    expect(fullIls.portBindings[2]).toBe(0);

    const stationOnly = cloneFactory(filterFactory(factory, [ilsId]));
    const filteredIls = stationOnly.buildings.get(ilsId);
    if (filteredIls?.kind !== BuildingKind.InterstellarLogisticsStation)
      throw new Error("Expected ILS");
    expect(filteredIls.ports[2]?.outputBelt).toBeUndefined();
    expect(filteredIls.portBindings[2]).toBe(0);

    // Merge preserves full settings and internal port bindings
    const mergedTarget = createFactory();
    let mergedIlsId = 0;
    editFactory(mergedTarget, (d) => {
      const { buildings: idMap } = d.merge(factory, { anchor: { x: 50, y: 0, z: 0 } });
      mergedIlsId = idMap.get(ilsId)?.id ?? 0;
    });
    const mergedIls = mergedTarget.buildings.get(mergedIlsId);
    if (mergedIls?.kind !== BuildingKind.InterstellarLogisticsStation)
      throw new Error("Expected ILS");
    expect(mergedIls.portBindings[2]).toBe(0);
    expect(mustAt(mergedIls.storage, 0).itemId).toBe(ItemId.Graphene);
    expect(mergedIls.maxChargePower).toBe(180);

    // Binary snapshot round-trip
    const snapshotRt = decodeFactory(encodeFactory(factory));
    const snapIls = snapshotRt.buildings.get(ilsId);
    if (snapIls?.kind !== BuildingKind.InterstellarLogisticsStation)
      throw new Error("Expected ILS");
    expect(snapIls.portBindings[2]).toBe(0);
    expect(mustAt(snapIls.storage, 0).sandboxProliferator).toBe(2.5);
    expect(snapIls.vesselRange).toBe(15);

    // Blueprint projection exports [332..334] = 0 and ignores non-zero [332..334] on import
    const bp = factoryToBlueprint(factory);
    const stationRec = mustAt(bp.buildings, 0);
    expect(stationRec.parameters).toHaveLength(2048);
    expect(stationRec.parameters[332]).toBe(0);
    expect(stationRec.parameters[333]).toBe(0);
    expect(stationRec.parameters[334]).toBe(0);

    stationRec.parameters[332] = 5;
    stationRec.parameters[333] = 2;
    stationRec.parameters[334] = 3;
    const bpRt = blueprintToFactory(bp);
    const reExported = factoryToBlueprint(bpRt);
    expect(mustAt(reExported.buildings, 0).parameters[332]).toBe(0);
    expect(mustAt(reExported.buildings, 0).parameters[333]).toBe(0);
    expect(mustAt(reExported.buildings, 0).parameters[334]).toBe(0);

    history.dispose();
  });

  it("diagnoses STATION_TOO_CLOSE at 15m (PLS-PLS) and 29m (involving ILS), NEED_GROUND, and power coverage", () => {
    const f1 = createFactory();
    const grid149 = 14.9 / GRID_METRES;
    const grid151 = 15.1 / GRID_METRES;
    const grid289 = 28.9 / GRID_METRES;
    const grid291 = 29.1 / GRID_METRES;

    // PLS-PLS < 15.0m -> STATION_TOO_CLOSE
    editFactory(f1, (d) => {
      d.buildings.add({
        itemId: ItemId.PlanetaryLogisticsStation,
        position: { x: 0, y: 0, z: 0 },
      });
      d.buildings.add({
        itemId: ItemId.PlanetaryLogisticsStation,
        position: { x: grid149, y: 0, z: 0 },
      });
    });
    expect(diagnoseFactory(f1).some((d) => d.code === DiagnosticCode.STATION_TOO_CLOSE)).toBe(true);

    // PLS-PLS > 15.0m -> OK
    const f2 = createFactory();
    editFactory(f2, (d) => {
      d.buildings.add({
        itemId: ItemId.PlanetaryLogisticsStation,
        position: { x: 0, y: 0, z: 0 },
      });
      d.buildings.add({
        itemId: ItemId.PlanetaryLogisticsStation,
        position: { x: grid151, y: 0, z: 0 },
      });
    });
    expect(diagnoseFactory(f2)).toEqual([]);

    // ILS-PLS < 29.0m -> STATION_TOO_CLOSE; > 29.0m -> OK
    const f3 = createFactory();
    editFactory(f3, (d) => {
      d.buildings.add({
        itemId: ItemId.InterstellarLogisticsStation,
        position: { x: 0, y: 0, z: 0 },
      });
      d.buildings.add({
        itemId: ItemId.PlanetaryLogisticsStation,
        position: { x: grid289, y: 0, z: 0 },
      });
    });
    expect(diagnoseFactory(f3).some((d) => d.code === DiagnosticCode.STATION_TOO_CLOSE)).toBe(true);

    const f4 = createFactory();
    editFactory(f4, (d) => {
      d.buildings.add({
        itemId: ItemId.InterstellarLogisticsStation,
        position: { x: 0, y: 0, z: 0 },
      });
      d.buildings.add({
        itemId: ItemId.InterstellarLogisticsStation,
        position: { x: grid291, y: 0, z: 0 },
      });
    });
    expect(diagnoseFactory(f4)).toEqual([]);

    // diagnoseMerge cross-factory STATION_TOO_CLOSE
    const target = createFactory();
    const source = createFactory();
    editFactory(target, (d) => {
      d.buildings.add({
        itemId: ItemId.InterstellarLogisticsStation,
        position: { x: 0, y: 0, z: 0 },
      });
    });
    editFactory(source, (d) => {
      d.buildings.add({
        itemId: ItemId.PlanetaryLogisticsStation,
        position: { x: 0, y: 0, z: 0 },
      });
    });
    const mergeTooClose = diagnoseMerge(target, source, { anchor: { x: grid289, y: 0, z: 0 } });
    expect(mergeTooClose.some((d) => d.code === DiagnosticCode.STATION_TOO_CLOSE)).toBe(true);
    const mergeOk = diagnoseMerge(target, source, { anchor: { x: grid291, y: 0, z: 0 } });
    expect(mergeOk).toEqual([]);

    // Elevated station reports NEED_GROUND; power coverage resolves TeslaTower -> PLS
    const fGround = createFactory();
    let plsId = 0;
    let teslaId = 0;
    editFactory(fGround, (d) => {
      plsId = d.buildings.add({
        itemId: ItemId.PlanetaryLogisticsStation,
        position: { x: 0, y: 0, z: 1 },
      }).id;
      teslaId = d.buildings.add({
        itemId: ItemId.TeslaTower,
        position: { x: 5, y: 0, z: 0 },
      }).id;
    });
    expect(diagnoseFactory(fGround).some((d) => d.code === DiagnosticCode.NEED_GROUND)).toBe(true);
    const pls = fGround.buildings.get(plsId);
    if (pls?.kind !== BuildingKind.PlanetaryLogisticsStation) throw new Error("Expected PLS");
    expect(pls.resolvePowerSuppliers().map((n) => n.id)).toEqual([teslaId]);
  });
});
