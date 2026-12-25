import { describe, expect, it } from "vitest";
import {
  BuildingKind,
  cloneFactory,
  createFactory,
  DiagnosticCode,
  diagnoseFactory,
  diagnoseMerge,
  editFactory,
  filterFactory,
  ItemId,
  type Quaternion,
} from "../src/index.js";

function rollAroundXLocal(deg: number): Quaternion {
  const half = (deg * Math.PI) / 360;
  return { x: 0, y: -Math.sin(half), z: 0, w: Math.cos(half) };
}

function yaw180WithRoll(deg: number): Quaternion {
  const half = (deg * Math.PI) / 360;
  return { x: -Math.sin(half), y: 0, z: -Math.cos(half), w: 0 };
}

describe("SORTER_OVERLAP and SORTER_BURIED diagnostics", () => {
  it("reports SORTER_OVERLAP (not COLLIDE) across cold, incremental, and filtered views", () => {
    const f = createFactory();
    let s1Id = 0;
    let s2Id = 0;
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
      d.buildings.connect(b1, s1);
      d.buildings.connect(s1, b2);
      s1Id = s1.id;
    });

    // Seed incremental state cleanly.
    expect(diagnoseFactory(f)).toHaveLength(0);

    // Add second rolled same-tier sorter incrementally.
    editFactory(f, (d) => {
      const b1 = d.buildings.get(1);
      const b2 = d.buildings.get(2);
      const s2 = d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 0, y: 0, z: 1 }, rotation: rollAroundXLocal(180) },
        output: { position: { x: 0, y: 1, z: 1 }, rotation: rollAroundXLocal(180) },
      });
      if (
        b1 &&
        b2 &&
        b1.kind === BuildingKind.ConveyorBelt &&
        b2.kind === BuildingKind.ConveyorBelt
      ) {
        d.buildings.connect(b1, s2);
        d.buildings.connect(s2, b2);
      }
      s2Id = s2.id;
    });

    const incDiags = diagnoseFactory(f);
    expect(incDiags.filter((d) => d.code === DiagnosticCode.COLLIDE)).toHaveLength(0);
    expect(incDiags.filter((d) => d.code === DiagnosticCode.SORTER_OVERLAP)).toHaveLength(1);
    expect(diagnoseFactory(cloneFactory(f))).toEqual(incDiags);

    const view = filterFactory(f, new Set([s1Id, s2Id]));
    expect(
      diagnoseFactory(view).filter((d) => d.code === DiagnosticCode.SORTER_OVERLAP),
    ).toHaveLength(1);

    // Remove s2 -> incremental clears SORTER_OVERLAP cleanly.
    editFactory(f, (d) => {
      const b1 = d.buildings.get(1);
      const b2 = d.buildings.get(2);
      const s2 = d.buildings.get(s2Id);
      if (
        b1 &&
        b2 &&
        s2 &&
        b1.kind === BuildingKind.ConveyorBelt &&
        b2.kind === BuildingKind.ConveyorBelt &&
        s2.kind === BuildingKind.Sorter
      ) {
        d.buildings.disconnect(b1, s2);
        d.buildings.disconnect(s2, b2);
      }
      d.buildings.remove(s2Id);
    });
    expect(diagnoseFactory(f)).toHaveLength(0);
    expect(diagnoseFactory(cloneFactory(f))).toHaveLength(0);
  });

  it("reports SORTER_OVERLAP across diagnoseMerge for rigid shift and rotated merges", () => {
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

    // Source self-overlap under 180° rotated merge must also be reported once (not dropped or doubled).
    const selfSrc = createFactory();
    editFactory(selfSrc, (d) => {
      d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 0, y: 0, z: 1 }, rotation: rollAroundXLocal(0) },
        output: { position: { x: 0, y: 2, z: 1 }, rotation: rollAroundXLocal(0) },
      });
      d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 0, y: 0, z: 1 }, rotation: rollAroundXLocal(180) },
        output: { position: { x: 0, y: 2, z: 1 }, rotation: rollAroundXLocal(180) },
      });
    });
    const rotDiags = diagnoseMerge(createFactory(), selfSrc, { yaw: 180 });
    expect(rotDiags.filter((d) => d.code === DiagnosticCode.SORTER_OVERLAP)).toHaveLength(1);
  });

  it("allows different-tier, reversed-direction, and offset 8-sorter ring at z = 1", () => {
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
    expect(diagnoseFactory(f)).toHaveLength(0);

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
    const ring = createFactory();
    editFactory(ring, (d) => {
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
    expect(diagnoseFactory(ring)).toHaveLength(0);
  });

  it("emits SORTER_BURIED only when both ground-level endpoints dip below surface", () => {
    const buried = createFactory();
    editFactory(buried, (d) => {
      d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 0, y: 0, z: 0 }, rotation: rollAroundXLocal(180) },
        output: { position: { x: 0, y: 2, z: 0 }, rotation: rollAroundXLocal(180) },
      });
    });
    expect(diagnoseFactory(buried).map((d) => d.code)).toContain(DiagnosticCode.SORTER_BURIED);

    const sideOk = createFactory();
    editFactory(sideOk, (d) => {
      d.buildings.add({
        itemId: ItemId.SorterMkIII,
        input: { position: { x: 0, y: 0, z: 0 }, rotation: rollAroundXLocal(90) },
        output: { position: { x: 0, y: 2, z: 0 }, rotation: rollAroundXLocal(90) },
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
      const dy = 1.3333333;
      const dz = 1.2566371;
      const len = Math.hypot(dy, dz);
      const pitchHalf = Math.asin(dy / len) * 0.5;
      const u = { x: 0, y: Math.sin(pitchHalf), z: Math.cos(pitchHalf), w: 0 };
      const localRot: Quaternion = { x: -u.x, y: -u.z, z: -u.y, w: u.w };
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
