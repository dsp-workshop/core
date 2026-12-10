import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Strips single-line and multi-line comments while preserving string and template literals.
 * @param {string} source
 * @returns {string}
 */
function stripComments(source) {
  let out = "";
  let i = 0;
  let state = "code"; // code | line | block | single | double | template

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (state === "line") {
      if (ch === "\n") {
        out += "\n";
        state = "code";
      }
      i += 1;
      continue;
    }

    if (state === "block") {
      if (ch === "*" && next === "/") {
        out += " ";
        i += 2;
        state = "code";
      } else {
        if (ch === "\n") {
          out += "\n";
        }
        i += 1;
      }
      continue;
    }

    if (state === "single" || state === "double" || state === "template") {
      out += ch;
      if (ch === "\\" && i + 1 < source.length) {
        out += source[i + 1];
        i += 2;
        continue;
      }
      if (
        (state === "single" && ch === "'") ||
        (state === "double" && ch === '"') ||
        (state === "template" && ch === "`")
      ) {
        state = "code";
      }
      i += 1;
      continue;
    }

    if (ch === "/" && next === "/") {
      state = "line";
      i += 2;
      continue;
    }
    if (ch === "/" && next === "*") {
      state = "block";
      i += 2;
      continue;
    }
    if (ch === "'") {
      state = "single";
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      state = "double";
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "`") {
      state = "template";
      out += ch;
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Splits a comma-separated list at depth 0 across brackets.
 * @param {string} text
 * @returns {string[]}
 */
function splitTopLevelCommas(text) {
  const parts = [];
  let current = "";
  let angle = 0;
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  let quote = "";

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      current += ch;
      if (ch === "\\" && i + 1 < text.length) {
        current += text[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = "";
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "<") angle += 1;
    else if (ch === ">") {
      if (text[i - 1] !== "=") angle = Math.max(0, angle - 1);
    } else if (ch === "(") paren += 1;
    else if (ch === ")") paren = Math.max(0, paren - 1);
    else if (ch === "{") brace += 1;
    else if (ch === "}") brace = Math.max(0, brace - 1);
    else if (ch === "[") bracket += 1;
    else if (ch === "]") bracket = Math.max(0, bracket - 1);

    if (ch === "," && angle === 0 && paren === 0 && brace === 0 && bracket === 0) {
      if (current.trim()) parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

/**
 * Extracts a balanced `<...>` generic parameter block starting at index `start`.
 * @param {string} text
 * @param {number} start
 * @returns {{ content: string, end: number } | null}
 */
function extractAngleBlock(text, start) {
  if (text[start] !== "<") return null;
  let depth = 0;
  let quote = "";
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && i + 1 < text.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "<") {
      depth += 1;
    } else if (ch === ">") {
      if (text[i - 1] === "=") continue;
      depth -= 1;
      if (depth === 0) {
        return { content: text.slice(start + 1, i), end: i + 1 };
      }
    }
  }
  return null;
}

/**
 * Parses a type parameter declaration string like `T extends Foo = Foo`.
 * @param {string} rawParam
 */
function parseTypeParam(rawParam) {
  const nameMatch = /^([A-Za-z_$][A-Za-z0-9_$]*)/.exec(rawParam.trim());
  const name = nameMatch ? nameMatch[1] : "T";
  const rest = rawParam.trim().slice(name.length).trim();

  let angle = 0;
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  let quote = "";
  let defaultIdx = -1;

  for (let i = 0; i < rest.length; i += 1) {
    const ch = rest[i];
    if (quote) {
      if (ch === "\\" && i + 1 < rest.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "<") angle += 1;
    else if (ch === ">") {
      if (rest[i - 1] !== "=") angle = Math.max(0, angle - 1);
    } else if (ch === "(") paren += 1;
    else if (ch === ")") paren = Math.max(0, paren - 1);
    else if (ch === "{") brace += 1;
    else if (ch === "}") brace = Math.max(0, brace - 1);
    else if (ch === "[") bracket += 1;
    else if (ch === "]") bracket = Math.max(0, bracket - 1);
    else if (
      ch === "=" &&
      rest[i + 1] !== ">" &&
      angle === 0 &&
      paren === 0 &&
      brace === 0 &&
      bracket === 0
    ) {
      defaultIdx = i;
      break;
    }
  }

  const beforeDefault = (defaultIdx >= 0 ? rest.slice(0, defaultIdx) : rest).trim();
  const hasDefault = defaultIdx >= 0;
  const defaultValue = hasDefault ? rest.slice(defaultIdx + 1).trim() : null;

  let constraint = null;
  if (beforeDefault.startsWith("extends")) {
    constraint = beforeDefault.slice("extends".length).trim();
  }

  return { name, constraint, hasDefault, defaultValue };
}

/**
 * Splits a declaration file into top-level statements at brace depth 0.
 * @param {string} cleanCode
 * @returns {string[]}
 */
function splitTopLevelStatements(cleanCode) {
  const statements = [];
  let start = 0;
  let brace = 0;
  let paren = 0;
  let bracket = 0;
  let quote = "";

  for (let i = 0; i < cleanCode.length; i += 1) {
    const ch = cleanCode[i];
    if (quote) {
      if (ch === "\\" && i + 1 < cleanCode.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "{") brace += 1;
    else if (ch === "}") {
      brace = Math.max(0, brace - 1);
      if (brace === 0 && paren === 0 && bracket === 0) {
        const tail = cleanCode.slice(start, i + 1).trim();
        if (tail && !/^export\s*(?:type\s*)?\{[^}]*$/.test(tail)) {
          // Wait for `;` on `export { ... } from "...";` if `from` follows, otherwise push if block declaration.
          const after = cleanCode.slice(i + 1).trimStart();
          if (
            !/^(?:from\b|;|\s*=|\s*\| |\s*&|\s*extends\b|\s*implements\b)/.test(after) &&
            /^(?:export\s+)?(?:declare\s+)?(?:abstract\s+)?(?:interface|class|enum|namespace|const\s+enum)\b/.test(
              tail,
            )
          ) {
            statements.push(tail);
            start = i + 1;
          }
        }
      }
    } else if (ch === "(") paren += 1;
    else if (ch === ")") paren = Math.max(0, paren - 1);
    else if (ch === "[") bracket += 1;
    else if (ch === "]") bracket = Math.max(0, bracket - 1);
    else if (ch === ";" && brace === 0 && paren === 0 && bracket === 0) {
      const stmt = cleanCode.slice(start, i + 1).trim();
      if (stmt) statements.push(stmt);
      start = i + 1;
    }
  }

  const remaining = cleanCode.slice(start).trim();
  if (remaining) statements.push(remaining);
  return statements;
}

/**
 * Checks whether a module specifier is a relative path (`./` or `../`).
 * @param {string} specifier
 * @returns {boolean}
 */
function isRelativeSpecifier(specifier) {
  return (
    specifier.startsWith("./") ||
    specifier.startsWith("../") ||
    specifier === "." ||
    specifier === ".."
  );
}

/**
 * Resolves a relative import/re-export specifier (e.g. `./foo.js` or `./foo.d.ts`) to an existing `.d.ts` file.
 * @param {string} fromFilePath
 * @param {string} specifier
 * @returns {string | null}
 */
function resolveRelativeDtsPath(fromFilePath, specifier) {
  if (!isRelativeSpecifier(specifier)) {
    return null;
  }

  const baseDir = path.dirname(fromFilePath);
  /** @type {string[]} */
  const candidates = [];

  if (/\.d\.[cm]?ts$/.test(specifier)) {
    candidates.push(path.resolve(baseDir, specifier));
  } else if (specifier.endsWith(".js")) {
    const stem = specifier.slice(0, -3);
    candidates.push(path.resolve(baseDir, `${stem}.d.ts`));
    candidates.push(path.resolve(baseDir, `${stem}.d.mts`));
  } else if (specifier.endsWith(".mjs")) {
    const stem = specifier.slice(0, -4);
    candidates.push(path.resolve(baseDir, `${stem}.d.mts`));
    candidates.push(path.resolve(baseDir, `${stem}.d.ts`));
  } else if (specifier.endsWith(".cjs")) {
    const stem = specifier.slice(0, -4);
    candidates.push(path.resolve(baseDir, `${stem}.d.cts`));
    candidates.push(path.resolve(baseDir, `${stem}.d.ts`));
  } else {
    candidates.push(path.resolve(baseDir, `${specifier}.d.ts`));
    candidates.push(path.resolve(baseDir, specifier, "index.d.ts"));
  }

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }

  return null;
}

/**
 * Merges export metadata for the same symbol across value/type declarations and re-exports.
 * @param {Map<string, { isValue: boolean, isType: boolean, typeParams: ReturnType<typeof parseTypeParam>[] }>} targetMap
 * @param {string} name
 * @param {{ isValue: boolean, isType: boolean, typeParams: ReturnType<typeof parseTypeParam>[] }} info
 */
function mergeExportInfo(targetMap, name, info) {
  const prev = targetMap.get(name);
  targetMap.set(name, {
    isValue: Boolean(prev?.isValue || info.isValue),
    isType: Boolean(prev?.isType || info.isType),
    typeParams: info.typeParams.length > 0 ? info.typeParams : (prev?.typeParams ?? []),
  });
}

/**
 * Parses items inside a `{ ... }` import or export specifier list.
 * @param {string} listBody
 * @returns {{ innerTypeOnly: boolean, localName: string, exportedName: string }[]}
 */
function parseNamedSpecifiers(listBody) {
  const result = [];
  for (const rawItem of splitTopLevelCommas(listBody)) {
    const itemMatch =
      /^(?:(type)\s+)?([A-Za-z_$][A-Za-z0-9_$]*)(?:\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*))?$/.exec(
        rawItem.trim(),
      );
    if (!itemMatch) continue;
    const innerTypeOnly = itemMatch[1] === "type";
    const localName = itemMatch[2];
    const exportedName = itemMatch[3] ?? localName;
    if (!localName || !exportedName) continue;
    result.push({ innerTypeOnly, localName, exportedName });
  }
  return result;
}

/**
 * Extracts explicit exports from a `.d.ts` file, recursively resolving relative re-exports.
 * @param {string} filePath
 * @param {Set<string>} [visited]
 * @param {Map<string, Map<string, { isValue: boolean, isType: boolean, typeParams: ReturnType<typeof parseTypeParam>[] }>>} [memo]
 * @returns {Map<string, { isValue: boolean, isType: boolean, typeParams: ReturnType<typeof parseTypeParam>[] }>}
 */
export function parseDtsExports(filePath, visited = new Set(), memo = new Map()) {
  const absPath = path.resolve(filePath);
  const memoized = memo.get(absPath);
  if (memoized) {
    return memoized;
  }
  if (visited.has(absPath)) {
    return new Map();
  }

  visited.add(absPath);
  let encounteredCycle = false;
  try {
    const dtsSource = fs.readFileSync(absPath, "utf8");
    const clean = stripComments(dtsSource);
    if (/\bexport\s*\*/.test(clean)) {
      throw new Error(`Wildcard exports (export *) are forbidden in ${absPath}.`);
    }

    const statements = splitTopLevelStatements(clean);

    /** @type {Map<string, { isValue: boolean, isType: boolean, typeParams: ReturnType<typeof parseTypeParam>[] }>} */
    const localDecls = new Map();
    /** @type {Map<string, { fromSpecifier: string, localName: string, typeOnly: boolean }>} */
    const localImports = new Map();
    /** @type {Map<string, { isValue: boolean, isType: boolean, typeParams: ReturnType<typeof parseTypeParam>[] }>} */
    const exportsMap = new Map();
    /** @type {{ outerTypeOnly: boolean, listText: string, fromSpecifier: string | null }[]} */
    const deferredExports = [];
    /** @type {Map<string, Map<string, { isValue: boolean, isType: boolean, typeParams: ReturnType<typeof parseTypeParam>[] }>>} */
    const resolvedTargetCache = new Map();

    const getTargetExports = (targetPath) => {
      const resolvedTarget = path.resolve(targetPath);
      if (visited.has(resolvedTarget)) {
        encounteredCycle = true;
        return new Map();
      }
      const cached = memo.get(resolvedTarget) ?? resolvedTargetCache.get(resolvedTarget);
      if (cached) return cached;
      const parsed = parseDtsExports(resolvedTarget, visited, memo);
      if (!memo.has(resolvedTarget)) {
        encounteredCycle = true;
      }
      resolvedTargetCache.set(resolvedTarget, parsed);
      return parsed;
    };

    for (const stmt of statements) {
      // 1. Named import statements (record lazily; resolve target only if re-exported)
      const importMatch =
        /^import\s+(?:(type)\s+)?\{([\s\S]*?)\}\s*from\s*["']([^"']+)["']\s*;?$/.exec(stmt);
      if (importMatch) {
        const outerTypeOnly = importMatch[1] === "type";
        const fromSpecifier = importMatch[3];
        if (!fromSpecifier) continue;

        for (const { innerTypeOnly, localName, exportedName: boundName } of parseNamedSpecifiers(
          importMatch[2] ?? "",
        )) {
          const typeOnly = outerTypeOnly || innerTypeOnly;
          localImports.set(boundName, { fromSpecifier, localName, typeOnly });
        }
        continue;
      }

      const isExported = /^export\b/.test(stmt);
      const body = isExported ? stmt.replace(/^export\s+/, "") : stmt;

      // 2. Named export list: export [type] { A, B as C } [from "..."]
      const listMatch = /^(?:(type)\s+)?\{([\s\S]*?)\}(?:\s*from\s*["']([^"']+)["'])?\s*;?$/.exec(
        body,
      );
      if (isExported && listMatch) {
        deferredExports.push({
          outerTypeOnly: listMatch[1] === "type",
          listText: listMatch[2] ?? "",
          fromSpecifier: listMatch[3] ?? null,
        });
        continue;
      }

      // 3. Declaration statements (exported or local)
      const declMatch =
        /^(?:declare\s+)?(?:(abstract)\s+)?(interface|type|class|const\s+enum|enum|function|const|let|var|namespace)\s+([A-Za-z_$][A-Za-z0-9_$]*)/.exec(
          body,
        );
      if (!declMatch) {
        if (isExported && /^default\b/.test(body)) {
          mergeExportInfo(exportsMap, "default", {
            isValue: true,
            isType: false,
            typeParams: [],
          });
        }
        continue;
      }

      const rawKind = declMatch[2] ?? "";
      const kind = rawKind.includes("enum") ? "enum" : rawKind;
      const name = declMatch[3];
      if (!name) continue;

      let typeParams = [];
      if (kind === "interface" || kind === "type" || kind === "class") {
        const afterName = body.slice(declMatch[0].length).trimStart();
        if (afterName.startsWith("<")) {
          const block = extractAngleBlock(afterName, 0);
          if (block) {
            typeParams = splitTopLevelCommas(block.content).map(parseTypeParam);
          }
        }
      }

      const isType = kind === "interface" || kind === "type" || kind === "class" || kind === "enum";
      const isValue = kind !== "interface" && kind !== "type";
      const info = { isValue, isType, typeParams };

      mergeExportInfo(localDecls, name, info);
      if (isExported) {
        mergeExportInfo(exportsMap, name, info);
      }
    }

    for (const { outerTypeOnly, listText, fromSpecifier } of deferredExports) {
      const items = parseNamedSpecifiers(listText);
      if (fromSpecifier !== null) {
        if (!isRelativeSpecifier(fromSpecifier)) {
          throw new Error(
            `Non-relative re-exports are forbidden in ${absPath}: "${fromSpecifier}".`,
          );
        }
        const targetPath = resolveRelativeDtsPath(absPath, fromSpecifier);
        if (!targetPath) {
          throw new Error(`Cannot resolve relative re-export "${fromSpecifier}" from ${absPath}.`);
        }
        const targetExports = getTargetExports(targetPath);

        for (const { innerTypeOnly, localName, exportedName } of items) {
          const typeOnly = outerTypeOnly || innerTypeOnly;
          const sourceInfo = targetExports.get(localName);
          if (!sourceInfo) {
            throw new Error(
              `Re-exported symbol "${localName}" not found in ${targetPath} (referenced from ${absPath}).`,
            );
          }
          mergeExportInfo(
            exportsMap,
            exportedName,
            typeOnly
              ? { isValue: false, isType: true, typeParams: sourceInfo.typeParams }
              : sourceInfo,
          );
        }
        continue;
      }

      for (const { innerTypeOnly, localName, exportedName } of items) {
        const typeOnly = outerTypeOnly || innerTypeOnly;
        let decl = localDecls.get(localName);
        if (!decl) {
          const imported = localImports.get(localName);
          if (imported) {
            const targetPath = isRelativeSpecifier(imported.fromSpecifier)
              ? resolveRelativeDtsPath(absPath, imported.fromSpecifier)
              : null;
            const sourceInfo = targetPath
              ? getTargetExports(targetPath).get(imported.localName)
              : undefined;
            if (sourceInfo) {
              decl = imported.typeOnly
                ? { isValue: false, isType: true, typeParams: sourceInfo.typeParams }
                : sourceInfo;
            } else {
              decl = {
                isValue: !imported.typeOnly,
                isType: imported.typeOnly,
                typeParams: [],
              };
            }
          }
        }
        const isType = typeOnly || Boolean(decl?.isType);
        const isValue = !typeOnly && (decl ? decl.isValue : true);
        mergeExportInfo(exportsMap, exportedName, {
          isValue,
          isType,
          typeParams: decl?.typeParams ?? [],
        });
      }
    }

    if (!encounteredCycle) {
      memo.set(absPath, exportsMap);
    }
    return exportsMap;
  } finally {
    visited.delete(absPath);
  }
}

/**
 * Walks a directory recursively and returns relative file paths.
 * @param {string} dir
 * @param {string} base
 * @returns {string[]}
 */
function listFilesRecursive(dir, base = dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFilesRecursive(fullPath, base));
    } else if (entry.isFile()) {
      files.push(path.relative(base, fullPath));
    }
  }
  return files;
}

/**
 * Resolves the TypeScript compiler executable.
 * @param {string} rootDir
 * @param {string} scriptPkgRoot
 * @returns {string}
 */
function resolveTscCommand(rootDir, scriptPkgRoot) {
  const candidates = [
    path.join(rootDir, "node_modules", ".bin", process.platform === "win32" ? "tsc.cmd" : "tsc"),
    path.join(rootDir, "node_modules", ".bin", process.platform === "win32" ? "tsc.exe" : "tsc"),
    path.join(
      scriptPkgRoot,
      "node_modules",
      ".bin",
      process.platform === "win32" ? "tsc.cmd" : "tsc",
    ),
    path.join(
      scriptPkgRoot,
      "node_modules",
      ".bin",
      process.platform === "win32" ? "tsc.exe" : "tsc",
    ),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return "tsc";
}

/**
 * Executes tsc with the given arguments and returns status and combined output.
 * @param {string} tscBin
 * @param {string[]} args
 * @param {string} cwd
 */
function runTsc(tscBin, args, cwd) {
  if (process.platform === "win32" && tscBin.toLowerCase().endsWith(".cmd")) {
    const comspec = process.env.ComSpec ?? "cmd.exe";
    const result = spawnSync(comspec, ["/d", "/s", "/c", tscBin, ...args], {
      cwd,
      encoding: "utf8",
    });
    return {
      status: result.status ?? 1,
      output: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim(),
    };
  }

  const result = spawnSync(tscBin, args, {
    cwd,
    encoding: "utf8",
    shell: process.platform === "win32" && tscBin === "tsc",
  });
  return {
    status: result.status ?? 1,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim(),
  };
}

/**
 * Qualifies references to module-exported types within a constraint expression.
 * @param {string} expr
 * @param {string} moduleAlias
 * @param {Set<string>} exportedTypeNames
 * @param {Set<string>} paramNames
 * @returns {string}
 */
function qualifyConstraintExpr(expr, moduleAlias, exportedTypeNames, paramNames) {
  return expr.replace(/\b([A-Za-z_$][A-Za-z0-9_$]*)\b/g, (word, ident, offset, whole) => {
    const prev = offset > 0 ? whole[offset - 1] : "";
    if (prev === ".") return word;
    if (paramNames.has(ident)) return word;
    if (exportedTypeNames.has(ident)) return `${moduleAlias}.${ident}`;
    return word;
  });
}

/**
 * Parses CLI options supporting `--root <dir>`.
 * @param {string[]} argv
 */
function parseArgs(argv) {
  let rootDir = path.resolve(import.meta.dirname, "..");
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--root" && argv[i + 1]) {
      rootDir = path.resolve(argv[i + 1]);
      i += 1;
    }
  }
  return { rootDir };
}

function main() {
  const { rootDir } = parseArgs(process.argv.slice(2));
  const scriptPkgRoot = path.resolve(import.meta.dirname, "..");

  const specDir = path.join(rootDir, "spec");
  const specEntry = path.join(specDir, "index.d.ts");
  const srcEntry = path.join(rootDir, "src", "index.ts");
  const buildTsconfig = path.join(rootDir, "tsconfig.build.json");
  const distEntry = path.join(rootDir, "dist", "index.d.ts");

  // Step A: Pure-type spec check & wildcard export ban
  if (!fs.existsSync(specDir)) {
    console.error(`Spec directory not found: ${specDir}`);
    process.exit(1);
  }
  const specFiles = listFilesRecursive(specDir);
  if (specFiles.length === 0) {
    console.error("Spec directory must contain at least spec/index.d.ts.");
    process.exit(1);
  }
  for (const relFile of specFiles) {
    if (!relFile.endsWith(".d.ts")) {
      console.error(`Spec directory must contain only .d.ts files, found: spec/${relFile}`);
      process.exit(1);
    }
    const specFilePath = path.join(specDir, relFile);
    const specFileSource = fs.readFileSync(specFilePath, "utf8");
    if (/\bexport\s*\*/.test(stripComments(specFileSource))) {
      console.error(
        `Wildcard exports (export *) are forbidden in spec/${relFile.replace(/\\/g, "/")}.`,
      );
      process.exit(1);
    }
  }
  if (!fs.existsSync(specEntry)) {
    console.error(`Missing spec entry file: ${specEntry}`);
    process.exit(1);
  }
  if (!fs.existsSync(srcEntry)) {
    console.error(`Missing source entry file: ${srcEntry}`);
    process.exit(1);
  }
  if (!fs.existsSync(buildTsconfig)) {
    console.error(`Missing build tsconfig: ${buildTsconfig}`);
    process.exit(1);
  }

  const srcSource = fs.readFileSync(srcEntry, "utf8");

  if (/\bexport\s*\*/.test(stripComments(srcSource))) {
    console.error("Wildcard exports (export *) are forbidden in src/index.ts.");
    process.exit(1);
  }

  // Step B: Emit declarations from tsconfig.build.json
  const tscBin = resolveTscCommand(rootDir, scriptPkgRoot);
  const emitResult = runTsc(
    tscBin,
    ["-p", "tsconfig.build.json", "--declaration", "--emitDeclarationOnly"],
    rootDir,
  );
  if (emitResult.status !== 0) {
    console.error("Failed to emit declarations from tsconfig.build.json:");
    console.error(emitResult.output);
    process.exit(emitResult.status);
  }
  if (!fs.existsSync(distEntry)) {
    console.error(`Expected emitted declaration file missing: ${distEntry}`);
    process.exit(1);
  }

  const distSource = fs.readFileSync(distEntry, "utf8");
  if (/\bexport\s*\*/.test(stripComments(distSource))) {
    console.error("Wildcard exports (export *) are forbidden in dist/index.d.ts.");
    process.exit(1);
  }

  // Step C: Compare exported symbol sets (both value and type spaces)
  /** @type {Map<string, { isValue: boolean, isType: boolean, typeParams: ReturnType<typeof parseTypeParam>[] }>} */
  let specExports;
  /** @type {Map<string, { isValue: boolean, isType: boolean, typeParams: ReturnType<typeof parseTypeParam>[] }>} */
  let distExports;
  try {
    specExports = parseDtsExports(specEntry);
    distExports = parseDtsExports(distEntry);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  const missingInImpl = [];
  const extraInImpl = [];
  const kindMismatches = [];

  for (const [name, specInfo] of specExports.entries()) {
    const distInfo = distExports.get(name);
    if (!distInfo) {
      missingInImpl.push(name);
      continue;
    }
    if (specInfo.isValue !== distInfo.isValue || specInfo.isType !== distInfo.isType) {
      kindMismatches.push(
        `${name} (spec: value=${specInfo.isValue},type=${specInfo.isType}; impl: value=${distInfo.isValue},type=${distInfo.isType})`,
      );
    }
  }
  for (const name of distExports.keys()) {
    if (!specExports.has(name)) {
      extraInImpl.push(name);
    }
  }

  if (missingInImpl.length > 0 || extraInImpl.length > 0 || kindMismatches.length > 0) {
    console.error("Spec export surface mismatch detected:");
    if (missingInImpl.length > 0) {
      console.error(`  Missing in implementation: ${missingInImpl.join(", ")}`);
    }
    if (extraInImpl.length > 0) {
      console.error(`  Extra in implementation: ${extraInImpl.join(", ")}`);
    }
    if (kindMismatches.length > 0) {
      console.error(`  Kind mismatches: ${kindMismatches.join("; ")}`);
    }
    process.exit(1);
  }

  // Step D: Generate bidirectional Equals<Spec, Impl> verification file and run tsc --noEmit
  const specTypeNames = new Set(
    [...specExports.entries()].filter(([, info]) => info.isType).map(([name]) => name),
  );
  const distTypeNames = new Set(
    [...distExports.entries()].filter(([, info]) => info.isType).map(([name]) => name),
  );

  const lines = [
    'import type * as ImplMod from "./dist/index.js";',
    'import type * as SpecMod from "./spec/index.js";',
    "",
    "type Equals<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2)",
    "  ? true",
    "  : false;",
    "type Assert<T extends true> = T;",
    "",
    "type SpecValues = typeof SpecMod;",
    "type ImplValues = typeof ImplMod;",
    "",
    "type _ValueKeysExact = Assert<Equals<keyof SpecValues, keyof ImplValues>>;",
    "",
  ];

  // Concrete per-value equality assertions (avoid generic deferral on mapped types)
  for (const [name, info] of specExports.entries()) {
    if (!info.isValue) continue;
    lines.push(
      `type _Value_${name} = Assert<Equals<SpecValues[${JSON.stringify(name)}], ImplValues[${JSON.stringify(name)}]>>;`,
    );
  }
  lines.push("");

  let probeCounter = 0;
  for (const [name, specInfo] of specExports.entries()) {
    if (!specInfo.isType) continue;
    const distInfo = distExports.get(name);
    const specParams = specInfo.typeParams;
    const distParams = distInfo?.typeParams ?? [];

    if (specParams.length !== distParams.length) {
      console.error(
        `Generic arity mismatch for ${name}: spec expects ${specParams.length} type parameter(s), impl has ${distParams.length}.`,
      );
      process.exit(1);
    }

    if (specParams.length === 0) {
      lines.push(`type _Type_${name} = Assert<Equals<SpecMod.${name}, ImplMod.${name}>>;`);
      continue;
    }

    const paramNameSet = new Set(specParams.map((p) => p.name));
    const distParamNameSet = new Set(distParams.map((p) => p.name));

    // Bidirectional constraint verification when constraints exist
    const specParamList = specParams
      .map((p) => {
        if (!p.constraint) return p.name;
        const qualified = qualifyConstraintExpr(
          p.constraint,
          "SpecMod",
          specTypeNames,
          paramNameSet,
        );
        return `${p.name} extends ${qualified}`;
      })
      .join(", ");
    const distParamList = distParams
      .map((p) => {
        if (!p.constraint) return p.name;
        const qualified = qualifyConstraintExpr(
          p.constraint,
          "ImplMod",
          distTypeNames,
          distParamNameSet,
        );
        return `${p.name} extends ${qualified}`;
      })
      .join(", ");

    const specArgNames = specParams.map((p) => p.name).join(", ");
    const distArgNames = distParams.map((p) => p.name).join(", ");

    lines.push(`type _ConstraintFwd_${name}<${specParamList}> = ImplMod.${name}<${specArgNames}>;`);
    lines.push(`type _ConstraintBwd_${name}<${distParamList}> = SpecMod.${name}<${distArgNames}>;`);

    const probeNames = [];
    for (const p of specParams) {
      const idx = probeCounter;
      probeCounter += 1;
      const symName = `__specProbeSym${idx}`;
      const typeName = `__SpecProbe${idx}`;
      lines.push(`declare const ${symName}: unique symbol;`);
      if (p.constraint && !paramNameSet.has(p.constraint)) {
        const qualified = qualifyConstraintExpr(
          p.constraint,
          "SpecMod",
          specTypeNames,
          paramNameSet,
        );
        lines.push(`type ${typeName} = (${qualified}) & { readonly [${symName}]: ${idx} };`);
      } else {
        lines.push(`type ${typeName} = { readonly [${symName}]: ${idx} };`);
      }
      probeNames.push(typeName);
    }

    lines.push(
      `type _Type_${name} = Assert<Equals<SpecMod.${name}<${probeNames.join(", ")}>, ImplMod.${name}<${probeNames.join(", ")}>>>;`,
    );

    // Check every valid default-omitted prefix arity
    for (let i = 0; i < specParams.length; i += 1) {
      if (Boolean(specParams[i]?.hasDefault) !== Boolean(distParams[i]?.hasDefault)) {
        console.error(
          `Default type parameter mismatch for ${name} at parameter ${i}: spec hasDefault=${Boolean(specParams[i]?.hasDefault)}, impl hasDefault=${Boolean(distParams[i]?.hasDefault)}.`,
        );
        process.exit(1);
      }
    }
    let firstRequiredFromEnd = specParams.length;
    for (let i = specParams.length - 1; i >= 0; i -= 1) {
      if (specParams[i]?.hasDefault && distParams[i]?.hasDefault) {
        firstRequiredFromEnd = i;
      } else {
        break;
      }
    }
    for (let arity = firstRequiredFromEnd; arity < specParams.length; arity += 1) {
      const prefixArgs = probeNames.slice(0, arity).join(", ");
      const specRef = prefixArgs ? `SpecMod.${name}<${prefixArgs}>` : `SpecMod.${name}`;
      const implRef = prefixArgs ? `ImplMod.${name}<${prefixArgs}>` : `ImplMod.${name}`;
      lines.push(`type _Type_${name}_Default${arity} = Assert<Equals<${specRef}, ${implRef}>>;`);
    }
  }

  const verifyFile = path.join(rootDir, `.spec-verify-${process.pid}-${Date.now()}.ts`);
  fs.writeFileSync(verifyFile, `${lines.join("\n")}\n`, "utf8");

  let verifyResult;
  try {
    verifyResult = runTsc(
      tscBin,
      [
        "--ignoreConfig",
        "--noEmit",
        "--target",
        "ES2024",
        "--module",
        "NodeNext",
        "--moduleResolution",
        "NodeNext",
        "--strict",
        "--noUncheckedIndexedAccess",
        "--verbatimModuleSyntax",
        "--skipLibCheck",
        verifyFile,
      ],
      rootDir,
    );
  } finally {
    fs.rmSync(verifyFile, { force: true });
  }

  if (verifyResult.status !== 0) {
    console.error("Bidirectional spec type-equivalence check failed:");
    console.error(verifyResult.output);
    process.exit(verifyResult.status);
  }

  console.log(
    `Spec gate passed (${specExports.size} export(s) verified: ${[...specExports.keys()].join(", ")}).`,
  );
}

const isMainEntry =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainEntry) {
  main();
}
