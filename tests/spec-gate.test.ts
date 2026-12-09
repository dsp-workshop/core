import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getCoreMetadata, PACKAGE_NAME, PACKAGE_VERSION } from "@dspws/core";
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

  // Stage @dspws/blueprint contract in isolated temp node_modules for tsc declaration checks
  const depSource = path.join(packageRoot, "node_modules", "@dspws", "blueprint");
  const tmpDepDir = path.join(tmpDir, "node_modules", "@dspws", "blueprint");
  fs.mkdirSync(path.join(tmpDepDir, "dist"), { recursive: true });

  if (fs.existsSync(path.join(depSource, "dist", "index.d.ts"))) {
    fs.copyFileSync(path.join(depSource, "package.json"), path.join(tmpDepDir, "package.json"));
    fs.cpSync(path.join(depSource, "dist"), path.join(tmpDepDir, "dist"), { recursive: true });
  } else {
    const workspaceBlueprint = path.resolve(packageRoot, "..", "blueprint");
    fs.copyFileSync(
      path.join(workspaceBlueprint, "package.json"),
      path.join(tmpDepDir, "package.json"),
    );
    fs.copyFileSync(
      path.join(workspaceBlueprint, "spec", "index.d.ts"),
      path.join(tmpDepDir, "dist", "index.d.ts"),
    );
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

describe("@dspws/core metadata", () => {
  it("resolves @dspws/blueprint public contract", () => {
    expect(PACKAGE_NAME).toBe("@dspws/core");
    expect(PACKAGE_VERSION).toBe("0.1.0");
    expect(getCoreMetadata()).toEqual({
      name: "@dspws/core",
      version: "0.1.0",
      blueprint: {
        name: "@dspws/blueprint",
        version: "0.1.0",
      },
    });
  });

  it("declares @dspws/blueprint as its sole workspace dependency", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
    };
    expect(pkg.dependencies).toEqual({
      "@dspws/blueprint": "workspace:*",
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
    const updated = fs
      .readFileSync(srcPath, "utf8")
      .replace("export interface CoreMetadata {", "interface CoreMetadata {");
    fs.writeFileSync(srcPath, updated, "utf8");

    const result = runCheckSpec(tmpDir);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Missing in implementation");
    expect(result.stderr).toContain("CoreMetadata");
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

  it("rejects signature drift on getCoreMetadata", () => {
    const tmpDir = createTempPackageCopy();
    const srcPath = path.join(tmpDir, "src", "index.ts");
    const updated = fs
      .readFileSync(srcPath, "utf8")
      .replace(
        "export function getCoreMetadata(): CoreMetadata {",
        'export function getCoreMetadata(): CoreMetadata & { readonly name: "@dspws/core" } {',
      );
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
