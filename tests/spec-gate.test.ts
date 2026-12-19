import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BlueprintLayout } from "@dspws/blueprint";
import {
  BuildingKind,
  blueprintToFactory,
  createFactory,
  decodeFactory,
  encodeFactory,
  FactoryError,
  FactoryErrorCode,
  factoryToBlueprint,
  ItemId,
  RecipeId,
  SignalIconId,
  SplitterLayout,
  ToneId,
  TrafficMonitorComparison,
} from "@dspws/core";
import { afterEach, describe, expect, it } from "vitest";

const packageRoot = path.resolve(import.meta.dirname, "..");
const checkSpecScript = path.join(packageRoot, "scripts", "check-spec.mjs");
const tempDirs: string[] = [];

function createTempPackageCopy(): string {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dspws-core-spec-"));
  tempDirs.push(tmpDir);

  for (const file of ["package.json", "tsconfig.json", "tsconfig.build.json"]) {
    fs.copyFileSync(path.join(packageRoot, file), path.join(tmpDir, file));
  }
  fs.cpSync(path.join(packageRoot, "spec"), path.join(tmpDir, "spec"), { recursive: true });
  fs.cpSync(path.join(packageRoot, "src"), path.join(tmpDir, "src"), { recursive: true });

  // Stage @dspws/* contracts in isolated temp node_modules for tsc declaration checks
  for (const depName of ["blueprint", "catalog"]) {
    const depSource = path.join(packageRoot, "node_modules", "@dspws", depName);
    const tmpDepDir = path.join(tmpDir, "node_modules", "@dspws", depName);
    fs.mkdirSync(path.join(tmpDepDir, "dist"), { recursive: true });

    if (fs.existsSync(path.join(depSource, "dist", "index.d.ts"))) {
      fs.copyFileSync(path.join(depSource, "package.json"), path.join(tmpDepDir, "package.json"));
      fs.cpSync(path.join(depSource, "dist"), path.join(tmpDepDir, "dist"), { recursive: true });
    } else {
      const workspaceDep = path.resolve(packageRoot, "..", depName);
      fs.copyFileSync(
        path.join(workspaceDep, "package.json"),
        path.join(tmpDepDir, "package.json"),
      );
      fs.cpSync(path.join(workspaceDep, "spec"), path.join(tmpDepDir, "dist"), {
        recursive: true,
      });
    }
  }

  return tmpDir;
}

function runCheckSpec(rootDir: string) {
  return spawnSync(process.execPath, [checkSpecScript, "--root", rootDir], {
    cwd: packageRoot,
    encoding: "utf8",
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("@dspws/core public contract", () => {
  it("exposes factory runtime primitives, enums, catalogs, and binary codec", () => {
    const factory = createFactory();
    expect(factory.buildings.size).toBe(0);
    expect([...factory.buildings]).toEqual([]);
    expect(factory.buildings.columns.count).toBe(0);
    expect(BuildingKind.ConveyorBelt).toBe("ConveyorBelt");
    expect(FactoryErrorCode.DRAFT_CLOSED).toBe("DRAFT_CLOSED");
    expect(ItemId.ConveyorBeltMkI).toBe(2001);
    expect(RecipeId.Gear).toBe(5);
    expect(SignalIconId.Signal402).toBe(402);
    expect(ToneId.Alarm1).toBe(20);
    expect(SplitterLayout.A).toBe(0);
    expect(TrafficMonitorComparison.LessThan).toBe(5);

    const bytes = encodeFactory(factory);
    const decoded = decodeFactory(bytes);
    expect(decoded.buildings.size).toBe(0);
    expect([...decoded.buildings]).toEqual([]);
  });

  it("projects empty factories to and from native blueprints cleanly", () => {
    const factory = createFactory();
    const bp = factoryToBlueprint(factory, { shortDesc: "Empty Spec Gate" });
    expect(bp.areas).toHaveLength(1);
    expect(bp.buildings).toEqual([]);
    expect(bp.shortDesc).toBe("Empty Spec Gate");
    expect(bp.layout).toBe(BlueprintLayout.OneIcon);

    const reimported = blueprintToFactory(bp);
    expect(reimported.buildings.size).toBe(0);
    expect([...reimported.buildings]).toEqual([]);
    expect(reimported.buildings.columns.count).toBe(0);

    const multiArea = {
      ...bp,
      areas: [
        {
          index: 0,
          parentIndex: -1,
          tropicAnchor: 0,
          areaSegments: 200,
          anchorLocalOffsetX: 0,
          anchorLocalOffsetY: 0,
          width: 1,
          height: 1,
        },
        {
          index: 1,
          parentIndex: 0,
          tropicAnchor: 0,
          areaSegments: 200,
          anchorLocalOffsetX: 0,
          anchorLocalOffsetY: 0,
          width: 1,
          height: 1,
        },
      ],
    };
    expect(() => blueprintToFactory(multiArea)).toThrowError(FactoryError);
  });

  it("declares @dspws/blueprint and @dspws/catalog as its sole workspace dependencies", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
    };
    expect(pkg.dependencies).toEqual({
      "@dspws/blueprint": "workspace:*",
      "@dspws/catalog": "workspace:*",
    });
  });
});

describe("core spec gate", () => {
  it("passes when implementation matches spec/index.d.ts across workspace boundary", () => {
    const tmpDir = createTempPackageCopy();
    const result = runCheckSpec(tmpDir);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("Spec gate passed");
  });

  it("rejects missing type exports in implementation", () => {
    const tmpDir = createTempPackageCopy();
    const srcPath = path.join(tmpDir, "src", "index.ts");
    const updated = fs.readFileSync(srcPath, "utf8").replace("  type Factory,\n", "");
    fs.writeFileSync(srcPath, updated, "utf8");

    const result = runCheckSpec(tmpDir);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Missing in implementation");
    expect(result.stderr).toContain("Factory");
  });

  it("rejects extra exports in implementation", () => {
    const tmpDir = createTempPackageCopy();
    const srcPath = path.join(tmpDir, "src", "index.ts");
    fs.appendFileSync(srcPath, "\nexport const EXTRA_FLAG = true;\n", "utf8");

    const result = runCheckSpec(tmpDir);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Extra in implementation");
    expect(result.stderr).toContain("EXTRA_FLAG");
  });

  it("rejects signature drift on createFactory", () => {
    const tmpDir = createTempPackageCopy();
    const srcPath = path.join(tmpDir, "src", "index.ts");
    const updated = `${fs
      .readFileSync(srcPath, "utf8")
      .replace(
        "  createFactory,\n",
        "",
      )}\nimport { createFactory as _origCreateFactory } from "./facade/read.js";\nexport function createFactory(extra: number): ReturnType<typeof _origCreateFactory> {\n  void extra;\n  return _origCreateFactory();\n}\n`;
    fs.writeFileSync(srcPath, updated, "utf8");

    const result = runCheckSpec(tmpDir);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Bidirectional spec type-equivalence check failed");
  });

  it("rejects wildcard re-exports", () => {
    const tmpDir = createTempPackageCopy();
    const extraPath = path.join(tmpDir, "src", "extra.ts");
    const srcPath = path.join(tmpDir, "src", "index.ts");
    fs.writeFileSync(extraPath, "export const EXTRA = 1;\n", "utf8");
    fs.appendFileSync(srcPath, '\nexport * from "./extra.js";\n', "utf8");

    const result = runCheckSpec(tmpDir);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Wildcard exports");
  });
});
