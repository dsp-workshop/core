import { describe, expect, it } from "vitest";
import {
  createFactory,
  DiagnosticCode,
  diagnoseFactory,
  diagnoseMerge,
  editFactory,
  ItemId,
  type Quaternion,
} from "../src/index.js";

function rollAroundXLocal(deg: number): Quaternion {
  // For a sorter pointing along Unity +Z (core +Y), local X-roll tilts its up vector around the shaft.
  // Core stores exchangeRotation(u) where u = (0, 0, sin(h), cos(h)) -> local (0, -sin(h), 0, cos(h)).
  const half = (deg * Math.PI) / 360;
  return { x: 0, y: -Math.sin(half), z: 0, w: Math.cos(half) };
}

function yaw180WithRoll(deg: number): Quaternion {
  // Unity yaw 180° around Y followed by Z roll deg: u = (0, cos(h), 0, -sin(h))?
  // Exact multiply: qY(180) * qZ(deg) = (0, 1, 0, 0) * (0, 0, sz, cz) = (sz, cz, 0, 0).
  // exchangeRotation(ux, uy, uz, uw) = (-ux, -uz, -uy, uw) = (-sz, 0, -cz, 0).
  const half = (deg * Math.PI) / 360;
  return { x: -Math.sin(half), y: 0, z: -Math.cos(half), w: 0 };
}

describe("SORTER_OVERLAP and SORTER_BURIED diagnostics", () => {
  it("reports SORTER_OVERLAP (not COLLIDE) for same-tier same-direction rolled sorters", () => {
    const f = createFactory();
    editFactory(f, (d) => {
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 0, z: 1 },
      });
      const b2 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 1, z: 1 },
      });
      const s1 = d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 0, y: 0, z: 1 }, rotation: rollAroundXLocal(0) },
        output: { position: { x: 0, y: 1, z: 1 }, rotation: rollAroundXLocal(0) },
      });
      const s2 = d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 0, y: 0, z: 1 }, rotation: rollAroundXLocal(180) },
        output: { position: { x: 0, y: 1, z: 1 }, rotation: rollAroundXLocal(180) },
      });
      d.buildings.connect(b1, s1);
      d.buildings.connect(s1, b2);
      d.buildings.connect(b1, s2);
      d.buildings.connect(s2, b2);
    });

    const diags = diagnoseFactory(f);
    expect(diags.filter((d) => d.code === DiagnosticCode.COLLIDE)).toHaveLength(0);
    expect(diags.filter((d) => d.code === DiagnosticCode.SORTER_BURIED)).toHaveLength(0);
    expect(diags.filter((d) => d.code === DiagnosticCode.SORTER_OVERLAP)).toHaveLength(1);
  });

  it("reports SORTER_OVERLAP across diagnoseMerge for rolled same-tier sorters", () => {
    const target = createFactory();
    const source = createFactory();
    editFactory(target, (d) => {
      d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 0, y: 0, z: 1 }, rotation: rollAroundXLocal(0) },
        output: { position: { x: 0, y: 2, z: 1 }, rotation: rollAroundXLocal(0) },
      });
    });
    editFactory(source, (d) => {
      d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 0, y: 0, z: 1 }, rotation: rollAroundXLocal(90) },
        output: { position: { x: 0, y: 2, z: 1 }, rotation: rollAroundXLocal(90) },
      });
    });

    const diags = diagnoseMerge(target, source);
    expect(diags.filter((d) => d.code === DiagnosticCode.COLLIDE)).toHaveLength(0);
    expect(diags.filter((d) => d.code === DiagnosticCode.SORTER_OVERLAP)).toHaveLength(1);
  });

  it("allows different-tier or reversed-direction rolled sorters at identical endpoints", () => {
    const f = createFactory();
    editFactory(f, (d) => {
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 0, z: 1 },
      });
      const b2 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 1, z: 1 },
      });

      const s1 = d.buildings.add({
        itemId: ItemId.SorterMkI,
        input: { position: { x: 0, y: 0, z: 1 }, rotation: rollAroundXLocal(0) },
        output: { position: { x: 0, y: 1, z: 1 }, rotation: rollAroundXLocal(0) },
      });
      const s2 = d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 0, y: 0, z: 1 }, rotation: rollAroundXLocal(90) },
        output: { position: { x: 0, y: 1, z: 1 }, rotation: rollAroundXLocal(90) },
      });
      const s3 = d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 0, y: 1, z: 1 }, rotation: yaw180WithRoll(90) },
        output: { position: { x: 0, y: 0, z: 1 }, rotation: yaw180WithRoll(90) },
      });

      d.buildings.connect(b1, s1);
      d.buildings.connect(s1, b2);
      d.buildings.connect(b1, s2);
      d.buildings.connect(s2, b2);
      d.buildings.connect(b2, s3);
      d.buildings.connect(s3, b1);
    });

    const diags = diagnoseFactory(f);
    expect(diags).toHaveLength(0);
  });

  it("allows an 8-sorter same-tier ring at z = 1 with 45° roll steps and ±0.14 grid offset", () => {
    const offsets: readonly (readonly [number, number])[] = [
      [-0.14, 0],
      [-0.14, 0.14],
      [0, 0.14],
      [0.14, 0.14],
      [0.14, 0],
      [0.14, -0.14],
      [0, -0.14],
      [-0.14, -0.14],
    ];
    const f = createFactory();
    editFactory(f, (d) => {
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 0, z: 1 },
      });
      const b2 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 1, z: 1 },
      });
      for (let i = 0; i < 8; i += 1) {
        const [ox, oz] = offsets[i]!;
        const q = rollAroundXLocal(i * 45);
        const s = d.buildings.add({
          itemId: ItemId.SorterMkIII,
          input: { position: { x: ox, y: 0, z: 1 + oz }, rotation: q },
          output: { position: { x: ox, y: 1, z: 1 + oz }, rotation: q },
        });
        d.buildings.connect(b1, s);
        d.buildings.connect(s, b2);
      }
    });

    expect(diagnoseFactory(f)).toHaveLength(0);
  });

  it("emits SORTER_BURIED for ground-level inverted sorters only when both ends dip below surface", () => {
    const buried = createFactory();
    editFactory(buried, (d) => {
      d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 0, y: 0, z: 0 }, rotation: rollAroundXLocal(180) },
        output: { position: { x: 0, y: 2, z: 0 }, rotation: rollAroundXLocal(180) },
      });
    });
    expect(diagnoseFactory(buried).map((d) => d.code)).toContain(DiagnosticCode.SORTER_BURIED);

    const buried135 = createFactory();
    editFactory(buried135, (d) => {
      d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 0, y: 0, z: 0 }, rotation: rollAroundXLocal(135) },
        output: { position: { x: 0, y: 2, z: 0 }, rotation: rollAroundXLocal(135) },
      });
    });
    expect(diagnoseFactory(buried135).map((d) => d.code)).toContain(DiagnosticCode.SORTER_BURIED);

    const sideOk = createFactory();
    editFactory(sideOk, (d) => {
      d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 0, y: 0, z: 0 }, rotation: rollAroundXLocal(90) },
        output: { position: { x: 0, y: 2, z: 0 }, rotation: rollAroundXLocal(90) },
      });
      d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 4, y: 0, z: 0 }, rotation: rollAroundXLocal(45) },
        output: { position: { x: 4, y: 2, z: 0 }, rotation: rollAroundXLocal(45) },
      });
    });
    expect(diagnoseFactory(sideOk)).toHaveLength(0);

    const slopedOk = createFactory();
    editFactory(slopedOk, (d) => {
      const b1 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 0, z: 0 },
      });
      const b2 = d.buildings.add({
        itemId: ItemId.ConveyorBeltMkIII,
        position: { x: 0, y: 1, z: 1 },
      });
      const dx = 0;
      const dy = 1.3333333;
      const dz = 1.2566371;
      const len = Math.hypot(dx, dy, dz);
      const pitchHalf = Math.asin(dy / len) * 0.5;
      // Tilted upward along +Z, rolled 180° around its own forward axis:
      // q = qX(-pitch) * qZ(180)
      const q = {
        x: Math.sin(pitchHalf),
        y: 0,
        z: 0,
        w: Math.cos(pitchHalf),
      };
      // Multiply in Unity: qX(-pitch) * qZ(180) = (0, sx, cx, 0)
      const u = { x: 0, y: Math.sin(pitchHalf), z: Math.cos(pitchHalf), w: 0 };
      const localRot: Quaternion = { x: -u.x, y: -u.z, z: -u.y, w: u.w };
      void q;
      const s = d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 0, y: 0, z: 0 }, rotation: localRot },
        output: { position: { x: 0, y: 1, z: 1 }, rotation: localRot },
      });
      d.buildings.connect(b1, s);
      d.buildings.connect(s, b2);
    });
    expect(
      diagnoseFactory(slopedOk).filter((d) => d.code === DiagnosticCode.SORTER_BURIED),
    ).toHaveLength(0);
  });
});
