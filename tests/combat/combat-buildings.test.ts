import { decodeBlueprint, encodeBlueprint } from "@dspws/blueprint";
import {
  BuildingKind,
  blueprintToFactory,
  ConstructionDronePriority,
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
  ItemId,
  TurretTargetPriority,
} from "@dspws/core";
import { describe, expect, it } from "vitest";

describe("Combat and defense buildings", () => {
  it("initializes all 7 turrets with native DSP target priority defaults and validates mutations", () => {
    const factory = createFactory();
    const ids = editFactory(factory, (d) => {
      const gauss = d.buildings.add({ itemId: ItemId.GaussTurret, position: { x: 0, y: 0, z: 0 } });
      const laser = d.buildings.add({
        itemId: ItemId.LaserTurret,
        position: { x: 10, y: 0, z: 0 },
      });
      const cannon = d.buildings.add({
        itemId: ItemId.ImplosionCannon,
        position: { x: 20, y: 0, z: 0 },
      });
      const plasma = d.buildings.add({
        itemId: ItemId.PlasmaTurret,
        position: { x: 30, y: 0, z: 0 },
      });
      const missile = d.buildings.add({
        itemId: ItemId.MissileTurret,
        position: { x: 40, y: 0, z: 0 },
      });
      const jammer = d.buildings.add({
        itemId: ItemId.JammerTower,
        position: { x: 50, y: 0, z: 0 },
      });
      const srPlasma = d.buildings.add({
        itemId: ItemId.SRPlasmaTurret,
        position: { x: 60, y: 0, z: 0 },
      });

      expect(gauss.group).toBeUndefined();
      expect(gauss.groundPriority).toBe(TurretTargetPriority.High);
      expect(gauss.lowAirPriority).toBe(TurretTargetPriority.High);
      expect("highAirPriority" in gauss).toBe(false);
      expect("resolveAmmoBelt" in gauss).toBe(true);

      expect(laser.groundPriority).toBe(TurretTargetPriority.High);
      expect(laser.lowAirPriority).toBe(TurretTargetPriority.High);
      expect("resolveAmmoBelt" in laser).toBe(false);

      expect(cannon.groundPriority).toBe(TurretTargetPriority.High);
      expect(cannon.lowAirPriority).toBe(TurretTargetPriority.Normal);

      expect(plasma.highAirPriority).toBe(TurretTargetPriority.Disabled);
      expect(plasma.spacePriority).toBe(TurretTargetPriority.High);
      expect("groundPriority" in plasma).toBe(false);

      expect(missile.groundPriority).toBe(TurretTargetPriority.High);
      expect(missile.lowAirPriority).toBe(TurretTargetPriority.High);
      expect(missile.highAirPriority).toBe(TurretTargetPriority.Disabled);
      expect(missile.spacePriority).toBe(TurretTargetPriority.High);

      expect(jammer.groundPriority).toBe(TurretTargetPriority.High);
      expect(jammer.lowAirPriority).toBe(TurretTargetPriority.High);
      expect(jammer.phaseShift).toBe(0);

      expect(srPlasma.groundPriority).toBe(TurretTargetPriority.High);
      expect(srPlasma.lowAirPriority).toBe(TurretTargetPriority.Normal);

      gauss.group = 3;
      gauss.groundPriority = TurretTargetPriority.Low;
      gauss.lowAirPriority = TurretTargetPriority.Disabled;
      plasma.group = 5;
      plasma.highAirPriority = TurretTargetPriority.Normal;
      missile.group = 1;
      missile.highAirPriority = TurretTargetPriority.High;
      missile.spacePriority = TurretTargetPriority.Low;
      jammer.group = 2;
      jammer.phaseShift = 2.54; // Quantizes to 2.5s (150 ticks)

      expect(() => {
        gauss.group = 0;
      }).toThrowError(FactoryError);
      expect(() => {
        gauss.group = 6;
      }).toThrowError(FactoryError);
      expect(() => {
        jammer.phaseShift = 5.1;
      }).toThrowError(FactoryError);
      expect(() => {
        jammer.phaseShift = -0.1;
      }).toThrowError(FactoryError);

      return {
        gaussId: gauss.id,
        laserId: laser.id,
        cannonId: cannon.id,
        plasmaId: plasma.id,
        missileId: missile.id,
        jammerId: jammer.id,
        srPlasmaId: srPlasma.id,
      };
    });

    const roundTripped = blueprintToFactory(
      decodeBlueprint(encodeBlueprint(factoryToBlueprint(factory))),
    );
    const decodedSnap = decodeFactory(encodeFactory(factory));
    const cloned = cloneFactory(factory);

    for (const candidate of [factory, roundTripped, decodedSnap, cloned]) {
      const buildings = [...candidate.buildings];
      const gauss = buildings.find((b) => b.kind === BuildingKind.GaussTurret);
      const plasma = buildings.find((b) => b.kind === BuildingKind.PlasmaTurret);
      const missile = buildings.find((b) => b.kind === BuildingKind.MissileTurret);
      const jammer = buildings.find((b) => b.kind === BuildingKind.JammerTower);

      expect(gauss?.kind).toBe(BuildingKind.GaussTurret);
      if (gauss?.kind === BuildingKind.GaussTurret) {
        expect(gauss.group).toBe(3);
        expect(gauss.groundPriority).toBe(TurretTargetPriority.Low);
        expect(gauss.lowAirPriority).toBe(TurretTargetPriority.Disabled);
      }
      if (plasma?.kind === BuildingKind.PlasmaTurret) {
        expect(plasma.group).toBe(5);
        expect(plasma.highAirPriority).toBe(TurretTargetPriority.Normal);
        expect(plasma.spacePriority).toBe(TurretTargetPriority.High);
      }
      if (missile?.kind === BuildingKind.MissileTurret) {
        expect(missile.group).toBe(1);
        expect(missile.highAirPriority).toBe(TurretTargetPriority.High);
        expect(missile.spacePriority).toBe(TurretTargetPriority.Low);
      }
      if (jammer?.kind === BuildingKind.JammerTower) {
        expect(jammer.group).toBe(2);
        expect(jammer.phaseShift).toBe(2.5);
      }
    }

    // Undo / redo on JammerTower phaseShift and group
    const history = createHistory(factory);
    editFactory(factory, (d) => {
      const j = d.buildings.get(ids.jammerId);
      if (j?.kind === BuildingKind.JammerTower) {
        j.phaseShift = 4.2;
        j.group = undefined;
      }
    });
    const jAfter = factory.buildings.get(ids.jammerId);
    expect(jAfter?.kind === BuildingKind.JammerTower && jAfter.phaseShift).toBe(4.2);
    expect(jAfter?.kind === BuildingKind.JammerTower && jAfter.group).toBeUndefined();
    expect(history.undo()).toBe(true);
    const jUndo = factory.buildings.get(ids.jammerId);
    expect(jUndo?.kind === BuildingKind.JammerTower && jUndo.phaseShift).toBe(2.5);
    expect(jUndo?.kind === BuildingKind.JammerTower && jUndo.group).toBe(2);
    expect(history.redo()).toBe(true);
    const jRedo = factory.buildings.get(ids.jammerId);
    expect(jRedo?.kind === BuildingKind.JammerTower && jRedo.phaseShift).toBe(4.2);
    history.dispose();
  });

  it("resolves belt-fed ammo turrets and exempts aligned passing belts from COLLIDE", () => {
    const factory = createFactory();
    const { beltId, gaussId, srPlasmaId } = editFactory(factory, (d) => {
      // Turret local ammo channel axis is +X at yaw = 0, so a belt running along X passes cleanly
      const b0 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: -2, y: 0, z: 0 },
      });
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: -1, y: 0, z: 0 },
      });
      const b2 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 0, y: 0, z: 0 },
      });
      const b3 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 1, y: 0, z: 0 },
      });
      const b4 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 2, y: 0, z: 0 },
      });
      d.buildings.connect(b0, b1);
      d.buildings.connect(b1, b2);
      d.buildings.connect(b2, b3);
      d.buildings.connect(b3, b4);

      const gauss = d.buildings.add({
        itemId: ItemId.GaussTurret,
        position: { x: 0, y: 0, z: 0 },
        yaw: 0,
      });

      const b10 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 20, y: -1, z: 0 },
      });
      const b11 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 20, y: 0, z: 0 },
      });
      const b12 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkI,
        position: { x: 20, y: 1, z: 0 },
      });
      d.buildings.connect(b10, b11);
      d.buildings.connect(b11, b12);

      // Yaw = 90 rotates +X channel onto -Y/Y axis, matching belt along Y
      const srPlasma = d.buildings.add({
        itemId: ItemId.SRPlasmaTurret,
        position: { x: 20, y: 0, z: 0 },
        yaw: 90,
      });

      return { beltId: b2.id, gaussId: gauss.id, srPlasmaId: srPlasma.id };
    });

    const belt = factory.buildings.get(beltId);
    const gauss = factory.buildings.get(gaussId);
    const srPlasma = factory.buildings.get(srPlasmaId);
    expect(belt?.kind).toBe(BuildingKind.ConveyorBelt);
    expect(gauss?.kind).toBe(BuildingKind.GaussTurret);
    expect(srPlasma?.kind).toBe(BuildingKind.SRPlasmaTurret);

    if (gauss?.kind === BuildingKind.GaussTurret) {
      expect(gauss.resolveAmmoBelt()?.id).toBe(beltId);
    }
    if (belt?.kind === BuildingKind.ConveyorBelt) {
      expect(belt.resolveAttachedTurrets().map((t) => t.id)).toEqual([gaussId]);
    }
    if (srPlasma?.kind === BuildingKind.SRPlasmaTurret) {
      expect(srPlasma.resolveAmmoBelt()).toBeDefined();
    }

    // Passing belts should not emit COLLIDE against ammo-loading turrets
    expect(diagnoseFactory(factory)).toEqual([]);

    // Elevated turret still requires ground support (native DSP rule)
    const elevated = createFactory();
    editFactory(elevated, (d) => {
      d.buildings.add({ itemId: ItemId.GaussTurret, position: { x: 0, y: 0, z: 2 } });
    });
    expect(diagnoseFactory(elevated).map((x) => x.code)).toContain(DiagnosticCode.NEED_GROUND);
  });

  it("supports SignalTower power supply and PlanetaryShieldGenerator spacing and 80-per-planet cap", () => {
    const factory = createFactory();
    const { sigId, shieldId } = editFactory(factory, (d) => {
      const sig = d.buildings.add({ itemId: ItemId.SignalTower, position: { x: 0, y: 0, z: 0 } });
      const tesla = d.buildings.add({
        itemId: ItemId.TeslaTower,
        position: { x: 20, y: 0, z: 0 },
      });
      const shield = d.buildings.add({
        itemId: ItemId.PlanetaryShieldGenerator,
        position: { x: 8, y: 0, z: 0 },
      });
      expect(sig.resolveConnectedPowerNodes().map((n) => n.id)).toContain(tesla.id);
      expect(sig.resolvePoweredBuildings().map((c) => c.id)).toContain(shield.id);
      expect(shield.resolvePowerSuppliers().map((n) => n.id)).toContain(sig.id);
      expect(sig.resolvePowerTerminal().z).toBeGreaterThan(0);
      return { sigId: sig.id, shieldId: shield.id };
    });
    expect(sigId).toBeGreaterThan(0);
    expect(shieldId).toBeGreaterThan(0);

    // SignalTower participates in POWER_TOO_CLOSE (< 3.5 m)
    const tooClosePower = createFactory();
    editFactory(tooClosePower, (d) => {
      d.buildings.add({ itemId: ItemId.SignalTower, position: { x: 0, y: 0, z: 0 } });
      d.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 2, y: 0, z: 0 } });
    });
    expect(diagnoseFactory(tooClosePower).map((x) => x.code)).toContain(
      DiagnosticCode.POWER_TOO_CLOSE,
    );

    // PlanetaryShieldGenerator spacing (< 36 m -> SHIELD_TOO_CLOSE; >= 36 m -> clean)
    const shieldTooClose = createFactory();
    editFactory(shieldTooClose, (d) => {
      d.buildings.add({ itemId: ItemId.PlanetaryShieldGenerator, position: { x: 0, y: 0, z: 0 } });
      d.buildings.add({ itemId: ItemId.PlanetaryShieldGenerator, position: { x: 25, y: 0, z: 0 } }); // ~31.4 m
    });
    expect(diagnoseFactory(shieldTooClose).map((x) => x.code)).toContain(
      DiagnosticCode.SHIELD_TOO_CLOSE,
    );

    const shieldClean = createFactory();
    editFactory(shieldClean, (d) => {
      d.buildings.add({ itemId: ItemId.PlanetaryShieldGenerator, position: { x: 0, y: 0, z: 0 } });
      d.buildings.add({ itemId: ItemId.PlanetaryShieldGenerator, position: { x: 30, y: 0, z: 0 } }); // ~37.7 m
    });
    expect(diagnoseFactory(shieldClean)).toEqual([]);

    // 80 shields clean, 81st triggers EXCEEDED_MAXIMUM (both diagnoseFactory and diagnoseMerge)
    const capTarget = createFactory();
    editFactory(capTarget, (d) => {
      for (let i = 0; i < 80; i += 1) {
        d.buildings.add({
          itemId: ItemId.PlanetaryShieldGenerator,
          position: { x: (i % 20) * 50, y: -60 + Math.floor(i / 20) * 40, z: 0 },
        });
      }
    });
    expect(diagnoseFactory(capTarget)).toEqual([]);

    const capIncoming = createFactory();
    editFactory(capIncoming, (d) => {
      d.buildings.add({
        itemId: ItemId.PlanetaryShieldGenerator,
        position: { x: 0, y: 100, z: 0 },
      });
    });
    const mergeCapDiags = diagnoseMerge(capTarget, capIncoming);
    expect(mergeCapDiags.map((x) => x.code)).toEqual([DiagnosticCode.EXCEEDED_MAXIMUM]);

    editFactory(capTarget, (d) => {
      d.buildings.add({
        itemId: ItemId.PlanetaryShieldGenerator,
        position: { x: 0, y: 100, z: 0 },
      });
    });
    expect(diagnoseFactory(capTarget).map((x) => x.code)).toEqual([
      DiagnosticCode.EXCEEDED_MAXIMUM,
    ]);
  });

  it("enforces PLASMA_TOO_CLOSE for SRPlasma-SRPlasma and Plasma-SRPlasma, but not Plasma-Plasma", () => {
    // SRPlasma <-> SRPlasma < 10.5 m (~6.3 m)
    const srPair = createFactory();
    editFactory(srPair, (d) => {
      d.buildings.add({ itemId: ItemId.SRPlasmaTurret, position: { x: 0, y: 0, z: 0 } });
      d.buildings.add({ itemId: ItemId.SRPlasmaTurret, position: { x: 6, y: 0, z: 0 } });
    });
    expect(diagnoseFactory(srPair).map((x) => x.code)).toContain(DiagnosticCode.PLASMA_TOO_CLOSE);

    // Plasma <-> SRPlasma < 10.5 m (~8.8 m)
    const mixedPair = createFactory();
    editFactory(mixedPair, (d) => {
      d.buildings.add({ itemId: ItemId.PlasmaTurret, position: { x: 0, y: 0, z: 0 } });
      d.buildings.add({ itemId: ItemId.SRPlasmaTurret, position: { x: 7, y: 0, z: 0 } });
    });
    expect(diagnoseFactory(mixedPair).map((x) => x.code)).toContain(
      DiagnosticCode.PLASMA_TOO_CLOSE,
    );

    // Plasma <-> Plasma at ~8.8 m does NOT emit PLASMA_TOO_CLOSE (native DSP rule)
    const plasmaPair = createFactory();
    editFactory(plasmaPair, (d) => {
      d.buildings.add({ itemId: ItemId.PlasmaTurret, position: { x: 0, y: 0, z: 0 } });
      d.buildings.add({ itemId: ItemId.PlasmaTurret, position: { x: 7, y: 0, z: 0 } });
    });
    expect(diagnoseFactory(plasmaPair).map((x) => x.code)).not.toContain(
      DiagnosticCode.PLASMA_TOO_CLOSE,
    );

    // Cross-factory merge check
    const target = createFactory();
    editFactory(target, (d) => {
      d.buildings.add({ itemId: ItemId.PlasmaTurret, position: { x: 0, y: 0, z: 0 } });
    });
    const source = createFactory();
    editFactory(source, (d) => {
      d.buildings.add({ itemId: ItemId.SRPlasmaTurret, position: { x: 7, y: 0, z: 0 } });
    });
    expect(diagnoseMerge(target, source).map((x) => x.code)).toContain(
      DiagnosticCode.PLASMA_TOO_CLOSE,
    );
  });

  it("supports BattlefieldAnalysisBase settings, DepotMkII stacking, spacing, codec, and blueprint round-trips", () => {
    const factory = createFactory();
    const { baseId, depotId } = editFactory(factory, (d) => {
      const base = d.buildings.add({
        itemId: ItemId.BattlefieldAnalysisBase,
        position: { x: 0, y: 0, z: 0 },
        yaw: 0,
      });

      // Verify native DSP defaults
      expect(base.slots).toHaveLength(9);
      expect(base.bannedCount).toBe(10);
      expect(base.filterIds).toHaveLength(60);
      expect(base.filterIds[0]).toBeUndefined();
      expect(base.maxChargePower).toBeCloseTo(2.4, 5);
      expect(base.autoPick).toBe(true);
      expect(base.autoReconstruct).toBe(true);
      expect(base.constructionDroneEnabled).toBe(true);
      expect(base.constructionDronePriority).toBe(ConstructionDronePriority.Balanced);
      expect(base.combatDroneEnabled).toBe(true);
      expect(base.combatDroneAutoReplenish).toBe(true);
      expect(base.combatDroneIds).toHaveLength(12);
      expect(base.combatDroneIds.every((id) => id === ItemId.Prototype)).toBe(true);

      // Mutate all fields
      base.bannedCount = 15;
      base.filterIds[0] = ItemId.IronIngot;
      base.filterIds[59] = ItemId.MagnumAmmoBox;
      base.maxChargePower = 7.5;
      base.autoPick = false;
      base.autoReconstruct = false;
      base.constructionDroneEnabled = false;
      base.constructionDronePriority = ConstructionDronePriority.Repair;
      base.combatDroneEnabled = false;
      base.combatDroneAutoReplenish = false;
      base.combatDroneIds[0] = ItemId.PrecisionDrone;
      base.combatDroneIds[1] = ItemId.AttackDrone;
      base.combatDroneIds[11] = undefined;

      // Reject invalid drone IDs, invalid priority, out-of-range charge power
      expect(() => {
        base.combatDroneIds[0] = ItemId.IronIngot as unknown as typeof ItemId.Prototype;
      }).toThrowError(FactoryError);
      expect(() => {
        base.maxChargePower = 0.5;
      }).toThrowError(FactoryError);
      expect(() => {
        base.maxChargePower = 15;
      }).toThrowError(FactoryError);

      // Stack DepotMkII on top at z = 6 (8 m): arbitrary upper-layer yaw is permitted
      const unrotatedDepot = d.buildings.add({
        itemId: ItemId.DepotMkII,
        position: { x: 0, y: 0, z: 6 },
        yaw: 0,
      });
      d.buildings.stack(unrotatedDepot, base);
      expect(unrotatedDepot.stackBottom?.id).toBe(base.id);
      d.buildings.unstack(unrotatedDepot);
      d.buildings.remove(unrotatedDepot);

      const depot = d.buildings.add({
        itemId: ItemId.DepotMkII,
        position: { x: 0, y: 0, z: 6 },
        yaw: 90,
      });
      d.buildings.stack(depot, base);
      expect(base.stackBottom).toBeUndefined();
      expect(base.stackTop?.id).toBe(depot.id);
      expect(depot.stackBottom?.id).toBe(base.id);

      // LogisticsDistributor cannot mount directly on BattlefieldAnalysisBase
      const dist = d.buildings.add({
        itemId: ItemId.LogisticsDistributor,
        position: { x: 0, y: 0, z: 6 },
        yaw: 0,
      });
      expect(() =>
        d.buildings.stack(dist, base as unknown as Parameters<typeof d.buildings.stack>[1]),
      ).toThrowError(FactoryError);
      d.buildings.remove(dist);

      return { baseId: base.id, depotId: depot.id };
    });

    expect(diagnoseFactory(factory)).toEqual([]);

    const snapCopy = decodeFactory(encodeFactory(factory));
    const bpCopy = blueprintToFactory(
      decodeBlueprint(encodeBlueprint(factoryToBlueprint(factory))),
    );
    const cloned = cloneFactory(factory);

    for (const candidate of [factory, snapCopy, bpCopy, cloned]) {
      const b = [...candidate.buildings].find(
        (x) => x.kind === BuildingKind.BattlefieldAnalysisBase,
      );
      expect(b?.kind).toBe(BuildingKind.BattlefieldAnalysisBase);
      if (b?.kind === BuildingKind.BattlefieldAnalysisBase) {
        expect(b.bannedCount).toBe(15);
        expect(b.filterIds[0]).toBe(ItemId.IronIngot);
        expect(b.filterIds[59]).toBe(ItemId.MagnumAmmoBox);
        expect(b.maxChargePower).toBeCloseTo(7.5, 4);
        expect(b.autoPick).toBe(false);
        expect(b.autoReconstruct).toBe(false);
        expect(b.constructionDroneEnabled).toBe(false);
        expect(b.constructionDronePriority).toBe(ConstructionDronePriority.Repair);
        expect(b.combatDroneEnabled).toBe(false);
        expect(b.combatDroneAutoReplenish).toBe(false);
        expect(b.combatDroneIds[0]).toBe(ItemId.PrecisionDrone);
        expect(b.combatDroneIds[1]).toBe(ItemId.AttackDrone);
        expect(b.combatDroneIds[2]).toBe(ItemId.Prototype);
        expect(b.combatDroneIds[11]).toBeUndefined();
        expect(b.stackTop?.kind).toBe(BuildingKind.DepotMkII);
      }
    }

    // Undo / redo on combatDroneIds
    const history = createHistory(factory);
    editFactory(factory, (d) => {
      const b = d.buildings.get(baseId);
      if (b?.kind === BuildingKind.BattlefieldAnalysisBase) {
        b.combatDroneIds[0] = ItemId.AttackDrone;
      }
    });
    const after = factory.buildings.get(baseId);
    expect(after?.kind === BuildingKind.BattlefieldAnalysisBase && after.combatDroneIds[0]).toBe(
      ItemId.AttackDrone,
    );
    expect(history.undo()).toBe(true);
    const undone = factory.buildings.get(baseId);
    expect(undone?.kind === BuildingKind.BattlefieldAnalysisBase && undone.combatDroneIds[0]).toBe(
      ItemId.PrecisionDrone,
    );
    history.dispose();
    expect(depotId).toBeGreaterThan(0);

    // BATTLE_BASE_TOO_CLOSE (< 10 m)
    const tooCloseBase = createFactory();
    editFactory(tooCloseBase, (d) => {
      d.buildings.add({ itemId: ItemId.BattlefieldAnalysisBase, position: { x: 0, y: 0, z: 0 } });
      d.buildings.add({ itemId: ItemId.BattlefieldAnalysisBase, position: { x: 7, y: 0, z: 0 } }); // ~8.8 m
    });
    expect(diagnoseFactory(tooCloseBase).map((x) => x.code)).toContain(
      DiagnosticCode.BATTLE_BASE_TOO_CLOSE,
    );

    const cleanBase = createFactory();
    editFactory(cleanBase, (d) => {
      d.buildings.add({ itemId: ItemId.BattlefieldAnalysisBase, position: { x: 0, y: 0, z: 0 } });
      d.buildings.add({ itemId: ItemId.BattlefieldAnalysisBase, position: { x: 9, y: 0, z: 0 } }); // ~11.3 m
    });
    expect(diagnoseFactory(cleanBase)).toEqual([]);

    // Unfiltered BattleBase blueprint round-trip (p[1] === 0, cfgBase === 10)
    const unfiltered = createFactory();
    editFactory(unfiltered, (d) => {
      const b = d.buildings.add({
        itemId: ItemId.BattlefieldAnalysisBase,
        position: { x: 0, y: 0, z: 0 },
      });
      b.constructionDronePriority = ConstructionDronePriority.Construct;
      b.combatDroneIds[5] = ItemId.AttackDrone;
    });
    const unfilteredBp = factoryToBlueprint(unfiltered);
    expect(unfilteredBp.buildings[0]?.parameters[1]).toBe(0);
    const unfilteredRt = blueprintToFactory(unfilteredBp);
    const rtBase = [...unfilteredRt.buildings][0];
    expect(rtBase?.kind).toBe(BuildingKind.BattlefieldAnalysisBase);
    if (rtBase?.kind === BuildingKind.BattlefieldAnalysisBase) {
      expect(rtBase.constructionDronePriority).toBe(ConstructionDronePriority.Construct);
      expect(rtBase.combatDroneIds[5]).toBe(ItemId.AttackDrone);
      expect(rtBase.bannedCount).toBe(10);
    }

    // Verify invalid snapshot drone mask is rejected
    try {
      editFactory(unfiltered, (d) => {
        const b = d.buildings.get([...unfiltered.buildings][0]?.id ?? 0);
        if (b?.kind === BuildingKind.BattlefieldAnalysisBase) {
          (b.combatDroneIds as unknown as number[]).push(5101);
        }
      });
      expect.unreachable("Expected FixedArrayDraft mutator to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(FactoryError);
      expect((err as FactoryError).code).toBe(FactoryErrorCode.INVALID_STATE);
    }
  });
});
