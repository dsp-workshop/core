import fs from "node:fs";
import path from "node:path";

interface RawVec3 {
  x: number;
  y: number;
  z: number;
}

interface RawQuat {
  x: number;
  y: number;
  z: number;
  w: number;
}

interface RawPose {
  position: RawVec3;
  rotation: RawQuat;
}

interface RawCollider {
  idType: number;
  pos: RawVec3;
  ext: RawVec3;
  radius: number;
  q: RawQuat;
  link: number;
}

interface RawAlternateModel {
  modelIndex: number;
  portPoses: RawPose[];
  lapJoint: RawVec3;
  cullingHeight: number;
  colliders: RawCollider[];
  buildColliders: RawCollider[];
  landPoints: RawVec3[];
}

interface RawPrefab {
  modelIndex: number;
  beltSpeed: number;
  inserterStackSize: number;
  assemblerRecipeType: number;
  assemblerSpeed: number;
  fracFluidInputMax: number;
  fracProductOutputMax: number;
  fracFluidOutputMax: number;
  labAssembleSpeed: number;
  labResearchSpeed: number;
  addonType: number;
  storageCol: number;
  storageRow: number;
  fluidStorageCount: number;
  stationMaxItemCount: number;
  stationMaxItemKinds: number;
  stationMaxDroneCount: number;
  stationMaxShipCount: number;
  stationMaxEnergyAcc: number;
  stationDronePos: RawVec3;
  stationShipPos: RawVec3;
  isPowerNode: boolean;
  isPowerConsumer: boolean;
  isPowerCharger: boolean;
  powerCoverRadius: number;
  powerConnectDistance: number;
  powerPoint: RawVec3;
  workEnergyPerTick: number;
  idleEnergyPerTick: number;
  turretVSCaps: number;
  cullingHeight: number;
  multiLevel: boolean;
  multiLevelAllowPortsOrSlots: boolean;
  multiLevelAllowRotate: boolean;
  lapJoint: RawVec3;
  multiLevelAlternativeIds: number[];
  multiLevelAlternativeYawTransposes: boolean[];
  portPoses: RawPose[];
  slotPoses: RawPose[];
  addonAreaPoses: RawPose[];
  addonAreaColPoses: RawPose[];
  addonAreaSize: RawVec3[];
  colliders: RawCollider[];
  buildCollider: RawCollider;
  buildColliders: RawCollider[];
  landPoints: RawVec3[];
  waterPoints: RawVec3[];
  alternateModels?: RawAlternateModel[];
}

interface RawItem {
  id: number;
  symbol: string;
  stackSize: number;
  canBuild: boolean;
  modelIndex?: number;
  modelCount?: number;
  prefab?: RawPrefab;
}

interface RawRecipe {
  id: number;
  symbol: string;
  type: number;
  items: number[];
  itemCounts: number[];
  results: number[];
  resultCounts: number[];
  timeSpend: number;
  productive: boolean;
}

interface RawSignalIcon {
  id: number;
  symbol: string;
  category: string;
  protoId: number;
}

interface RawTone {
  id: number;
  symbol: string;
  instrument: boolean;
  pitchRange: [number, number];
}

interface RawCatalog {
  schema: string;
  meta: {
    gameVersion: string;
    assemblyMvid: string;
  };
  items: RawItem[];
  recipes: RawRecipe[];
  recipeTypes: Record<string, number>;
  signalIcons: RawSignalIcon[];
  monitorOptions: {
    comparison: Record<string, number>;
    trigger: Record<string, number>;
    sandboxMode: Record<string, number>;
  };
  monitorAppearance: {
    colors: string[];
    standardIndices: number[];
    tones: RawTone[];
  };
  techCaps: {
    terminalCaps: {
      storageLevel: number;
      labLevel: number;
      stationPilerLevel: number;
      localStationExtraStorage: number;
      remoteStationExtraStorage: number;
      logisticShipWarpDrive: boolean;
      warperMaxCount: number;
    };
  };
  cargoTables: {
    incTable: number[];
    accTable: number[];
    powerTable: number[];
  };
}

const BUILDING_KINDS = [
  "ConveyorBelt",
  "Sorter",
  "Splitter",
  "TrafficMonitor",
  "SprayCoater",
  "Fractionator",
  "AssemblingMachine",
  "Smelter",
  "ChemicalPlant",
  "OilRefinery",
  "MiniatureParticleCollider",
  "Lab",
  "TeslaTower",
  "WirelessPowerTower",
  "SatelliteSubstation",
  "WindTurbine",
  "ThermalPowerPlant",
  "SolarPanel",
  "Accumulator",
  "RayReceiver",
  "EnergyExchanger",
  "ArtificialStar",
  "MiniFusionPowerPlant",
  "GeothermalPowerStation",
  "DepotMkI",
  "DepotMkII",
  "StorageTank",
  "PlanetaryLogisticsStation",
  "InterstellarLogisticsStation",
  "MiningMachine",
  "WaterPump",
  "OilExtractor",
  "AdvancedMiningMachine",
  "EMRailEjector",
  "VerticalLaunchingSilo",
  "AutomaticPiler",
  "LogisticsDistributor",
  "GaussTurret",
  "LaserTurret",
  "ImplosionCannon",
  "PlasmaTurret",
  "MissileTurret",
  "JammerTower",
  "SignalTower",
  "PlanetaryShieldGenerator",
  "BattlefieldAnalysisBase",
  "SRPlasmaTurret",
  "HoloBeacon",
] as const;

type BuildingKindName = (typeof BUILDING_KINDS)[number];

const ALLOWED_BUILDING_KIND_BY_ITEM_ID = new Map<number, BuildingKindName>([
  [2001, "ConveyorBelt"],
  [2002, "ConveyorBelt"],
  [2003, "ConveyorBelt"],
  [2011, "Sorter"],
  [2012, "Sorter"],
  [2013, "Sorter"],
  [2014, "Sorter"],
  [2020, "Splitter"],
  [2030, "TrafficMonitor"],
  [2313, "SprayCoater"],
  [2314, "Fractionator"],
  [2303, "AssemblingMachine"],
  [2304, "AssemblingMachine"],
  [2305, "AssemblingMachine"],
  [2318, "AssemblingMachine"],
  [2302, "Smelter"],
  [2315, "Smelter"],
  [2319, "Smelter"],
  [2309, "ChemicalPlant"],
  [2317, "ChemicalPlant"],
  [2308, "OilRefinery"],
  [2310, "MiniatureParticleCollider"],
  [2901, "Lab"],
  [2902, "Lab"],
  [2201, "TeslaTower"],
  [2202, "WirelessPowerTower"],
  [2203, "WindTurbine"],
  [2204, "ThermalPowerPlant"],
  [2205, "SolarPanel"],
  [2206, "Accumulator"],
  [2208, "RayReceiver"],
  [2209, "EnergyExchanger"],
  [2210, "ArtificialStar"],
  [2211, "MiniFusionPowerPlant"],
  [2212, "SatelliteSubstation"],
  [2213, "GeothermalPowerStation"],
  [2101, "DepotMkI"],
  [2102, "DepotMkII"],
  [2103, "PlanetaryLogisticsStation"],
  [2104, "InterstellarLogisticsStation"],
  [2106, "StorageTank"],
  [2301, "MiningMachine"],
  [2306, "WaterPump"],
  [2307, "OilExtractor"],
  [2311, "EMRailEjector"],
  [2312, "VerticalLaunchingSilo"],
  [2316, "AdvancedMiningMachine"],
  [2040, "AutomaticPiler"],
  [2107, "LogisticsDistributor"],
  [3001, "GaussTurret"],
  [3002, "LaserTurret"],
  [3003, "ImplosionCannon"],
  [3004, "PlasmaTurret"],
  [3005, "MissileTurret"],
  [3006, "JammerTower"],
  [3007, "SignalTower"],
  [3008, "PlanetaryShieldGenerator"],
  [3009, "BattlefieldAnalysisBase"],
  [3010, "SRPlasmaTurret"],
  [2401, "HoloBeacon"],
]);

const EXCLUDED_PREFAB_IDS = new Set<number>([2207]);

const STANDARD_PALETTE_ENTRIES: readonly (readonly [string, number])[] = [
  ["White", 2],
  ["Red", 13],
  ["RedOrange", 23],
  ["Orange", 33],
  ["Amber", 43],
  ["Gold", 52],
  ["Yellow", 63],
  ["YellowGreen", 73],
  ["Lime", 82],
  ["Chartreuse", 91],
  ["Green", 103],
  ["SpringGreen", 113],
  ["Mint", 123],
  ["Cyan", 135],
  ["CyanBlue", 145],
  ["SkyBlue", 154],
  ["Azure", 164],
  ["RoyalBlue", 174],
  ["Blue", 186],
  ["Indigo", 196],
  ["Violet", 206],
  ["Purple", 216],
  ["Magenta", 227],
  ["HotPink", 237],
  ["Rose", 247],
];

const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const HEX_RGBA_RE = /^[0-9A-Fa-f]{8}$/;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function f32(value: number): number {
  assert(Number.isFinite(value), `Non-finite numeric value: ${String(value)}`);
  const rounded = Math.fround(value);
  return rounded === 0 ? 0 : rounded;
}

function f32Vec(v: RawVec3): RawVec3 {
  return { x: f32(v.x), y: f32(v.y), z: f32(v.z) };
}

function f32Quat(q: RawQuat): RawQuat {
  return { x: f32(q.x), y: f32(q.y), z: f32(q.z), w: f32(q.w) };
}

function quatForward(q: RawQuat): RawVec3 {
  const nq = f32Quat(q);
  return {
    x: f32(2 * (nq.x * nq.z + nq.w * nq.y)),
    y: f32(2 * (nq.y * nq.z - nq.w * nq.x)),
    z: f32(1 - 2 * (nq.x * nq.x + nq.y * nq.y)),
  };
}

function assertUniqueSymbols<T extends { id: number; symbol: string }>(
  entries: readonly T[],
  label: string,
): void {
  const seenIds = new Set<number>();
  const seenSymbols = new Set<string>();
  for (const entry of entries) {
    assert(Number.isInteger(entry.id), `Invalid ${label} id: ${String(entry.id)}`);
    assert(!seenIds.has(entry.id), `Duplicate ${label} id: ${entry.id}`);
    seenIds.add(entry.id);
    assert(IDENTIFIER_RE.test(entry.symbol), `Invalid ${label} symbol: ${entry.symbol}`);
    assert(!seenSymbols.has(entry.symbol), `Duplicate ${label} symbol: ${entry.symbol}`);
    seenSymbols.add(entry.symbol);
  }
}

function validateCatalog(catalog: RawCatalog): void {
  assert(
    catalog.schema === "dspws.catalog/1",
    `Unsupported catalog schema: ${String(catalog.schema)}`,
  );
  assert(catalog.meta?.gameVersion, "Missing catalog meta.gameVersion");
  assert(catalog.meta?.assemblyMvid, "Missing catalog meta.assemblyMvid");
  assertUniqueSymbols(catalog.items, "item");
  assertUniqueSymbols(catalog.recipes, "recipe");
  assertUniqueSymbols(catalog.signalIcons, "signalIcon");
  assertUniqueSymbols(catalog.monitorAppearance.tones, "tone");

  for (const item of catalog.items) {
    assert(item.stackSize > 0, `Item ${item.id} (${item.symbol}) must have stackSize > 0`);
    if (!item.prefab) continue;
    const isAllowed = ALLOWED_BUILDING_KIND_BY_ITEM_ID.has(item.id);
    const isExcluded = EXCLUDED_PREFAB_IDS.has(item.id);
    assert(
      isAllowed || isExcluded,
      `Unclassified prefab item ${item.id} (${item.symbol}) in catalog; add to allowlist or exclusion list.`,
    );
    assert(!(isAllowed && isExcluded), `Item ${item.id} cannot be both allowed and excluded.`);
  }

  for (const allowedId of ALLOWED_BUILDING_KIND_BY_ITEM_ID.keys()) {
    const item = catalog.items.find((entry) => entry.id === allowedId);
    assert(item?.prefab, `Allowlisted building item ${allowedId} is missing prefab data.`);
  }

  assert(
    catalog.monitorAppearance.colors.length === 256,
    `Expected 256 palette colors, got ${catalog.monitorAppearance.colors.length}`,
  );
  for (let i = 0; i < catalog.monitorAppearance.colors.length; i += 1) {
    const color = catalog.monitorAppearance.colors[i];
    assert(
      color && HEX_RGBA_RE.test(color),
      `Invalid palette color at index ${i}: ${String(color)}`,
    );
  }

  assert(
    catalog.monitorAppearance.standardIndices.length === STANDARD_PALETTE_ENTRIES.length,
    "Unexpected standard palette index count.",
  );
  for (let i = 0; i < STANDARD_PALETTE_ENTRIES.length; i += 1) {
    const expected = STANDARD_PALETTE_ENTRIES[i];
    const actual = catalog.monitorAppearance.standardIndices[i];
    assert(
      expected && actual === expected[1],
      `Standard palette mismatch at ${i}: expected ${expected?.[1]}, got ${String(actual)}`,
    );
  }
}

function fmtNum(n: number): string {
  return n === 0 ? "0" : String(n);
}

function fmtVec3(v: RawVec3): string {
  const fv = f32Vec(v);
  return `{ x: ${fmtNum(fv.x)}, y: ${fmtNum(fv.y)}, z: ${fmtNum(fv.z)} }`;
}

function fmtQuat(q: RawQuat): string {
  const fq = f32Quat(q);
  return `{ x: ${fmtNum(fq.x)}, y: ${fmtNum(fq.y)}, z: ${fmtNum(fq.z)}, w: ${fmtNum(fq.w)} }`;
}

function fmtInlineOrWrapped(
  prefix: string,
  items: readonly string[],
  indent: string,
  suffix = ",",
): string[] {
  if (items.length === 0) {
    return [`${prefix}[]${suffix}`];
  }
  const singleLine = `${prefix}[${items.join(", ")}]${suffix}`;
  if (singleLine.length <= 100) {
    return [singleLine];
  }
  const lines: string[] = [`${prefix}[`];
  const innerIndent = `${indent}  `;
  let current = innerIndent;
  for (let i = 0; i < items.length; i += 1) {
    const token = `${items[i]},`;
    if (current === innerIndent) {
      current += token;
    } else if (current.length + 1 + token.length <= 100) {
      current += ` ${token}`;
    } else {
      lines.push(current);
      current = `${innerIndent}${token}`;
    }
  }
  if (current !== innerIndent) {
    lines.push(current);
  }
  lines.push(`${indent}]${suffix}`);
  return lines;
}

function fmtConstObject(name: string, entries: readonly (readonly [string, number])[]): string[] {
  const lines: string[] = [`export const ${name} = freezeDeep({`];
  for (const [key, value] of entries) {
    lines.push(`  ${key}: ${value},`);
  }
  lines.push("} as const);");
  const typeLine = `export type ${name} = (typeof ${name})[keyof typeof ${name}];`;
  if (typeLine.length <= 100) {
    lines.push(typeLine);
  } else {
    lines.push(`export type ${name} =`);
    lines.push(`  (typeof ${name})[keyof typeof ${name}];`);
  }
  return lines;
}

function fmtStringUnionType(name: string, members: readonly string[]): string[] {
  return [
    `export type ${name} =`,
    ...members.map(
      (member, index) => `  | ${JSON.stringify(member)}${index === members.length - 1 ? ";" : ""}`,
    ),
  ];
}

function fmtDerivedUnionType(
  name: string,
  sourceConst: string,
  entries: readonly (readonly [string, number])[],
): string[] {
  const members = entries.map(([symbol]) => `typeof ${sourceConst}.${symbol}`);
  const singleLine = `export type ${name} = ${members.join(" | ")};`;
  if (singleLine.length <= 100) {
    return [singleLine];
  }
  return [
    `export type ${name} =`,
    ...members.map((member, index) => `  | ${member}${index === members.length - 1 ? ";" : ""}`),
  ];
}

function fmtKeyQuat(indent: string, key: string, q: RawQuat): string[] {
  const fq = f32Quat(q);
  const inline = `${indent}${key}: { x: ${fmtNum(fq.x)}, y: ${fmtNum(fq.y)}, z: ${fmtNum(fq.z)}, w: ${fmtNum(fq.w)} },`;
  if (inline.length <= 100) {
    return [inline];
  }
  return [
    `${indent}${key}: {`,
    `${indent}  x: ${fmtNum(fq.x)},`,
    `${indent}  y: ${fmtNum(fq.y)},`,
    `${indent}  z: ${fmtNum(fq.z)},`,
    `${indent}  w: ${fmtNum(fq.w)},`,
    `${indent}},`,
  ];
}

function fmtKeyVec3(indent: string, key: string, v: RawVec3): string[] {
  const fv = f32Vec(v);
  const inline = `${indent}${key}: { x: ${fmtNum(fv.x)}, y: ${fmtNum(fv.y)}, z: ${fmtNum(fv.z)} },`;
  if (inline.length <= 100) {
    return [inline];
  }
  return [
    `${indent}${key}: {`,
    `${indent}  x: ${fmtNum(fv.x)},`,
    `${indent}  y: ${fmtNum(fv.y)},`,
    `${indent}  z: ${fmtNum(fv.z)},`,
    `${indent}},`,
  ];
}

function fmtPoseArray(
  propName: string,
  poses: readonly RawPose[],
  includeForward: boolean,
  indent: string,
): string[] {
  if (poses.length === 0) {
    return [`${indent}${propName}: [],`];
  }
  if (poses.length === 1 && poses[0]) {
    const pose = poses[0];
    const posStr = fmtVec3(pose.position);
    const rotStr = fmtQuat(pose.rotation);
    const single = includeForward
      ? `${indent}${propName}: [{ position: ${posStr}, rotation: ${rotStr}, forward: ${fmtVec3(quatForward(pose.rotation))} }],`
      : `${indent}${propName}: [{ position: ${posStr}, rotation: ${rotStr} }],`;
    if (single.length <= 100) {
      return [single];
    }
  }
  const lines: string[] = [`${indent}${propName}: [`];
  const itemIndent = `${indent}  `;
  for (const pose of poses) {
    const posStr = fmtVec3(pose.position);
    const rotStr = fmtQuat(pose.rotation);
    if (includeForward) {
      const fwdStr = fmtVec3(quatForward(pose.rotation));
      const oneLine = `${itemIndent}{ position: ${posStr}, rotation: ${rotStr}, forward: ${fwdStr} },`;
      if (oneLine.length <= 100) {
        lines.push(oneLine);
      } else {
        lines.push(`${itemIndent}{`);
        lines.push(...fmtKeyVec3(`${itemIndent}  `, "position", pose.position));
        lines.push(...fmtKeyQuat(`${itemIndent}  `, "rotation", pose.rotation));
        lines.push(...fmtKeyVec3(`${itemIndent}  `, "forward", quatForward(pose.rotation)));
        lines.push(`${itemIndent}},`);
      }
    } else {
      const oneLine = `${itemIndent}{ position: ${posStr}, rotation: ${rotStr} },`;
      if (oneLine.length <= 100) {
        lines.push(oneLine);
      } else {
        lines.push(`${itemIndent}{`);
        lines.push(...fmtKeyVec3(`${itemIndent}  `, "position", pose.position));
        lines.push(...fmtKeyQuat(`${itemIndent}  `, "rotation", pose.rotation));
        lines.push(`${itemIndent}},`);
      }
    }
  }
  lines.push(`${indent}],`);
  return lines;
}

function fmtColliderArray(
  propName: string,
  colliders: readonly RawCollider[],
  indent: string,
): string[] {
  if (colliders.length === 0) {
    return [`${indent}${propName}: [],`];
  }
  const lines: string[] = [`${indent}${propName}: [`];
  const itemIndent = `${indent}  `;
  for (const col of colliders) {
    lines.push(`${itemIndent}{`);
    lines.push(`${itemIndent}  idType: ${col.idType},`);
    lines.push(...fmtKeyVec3(`${itemIndent}  `, "pos", col.pos));
    lines.push(...fmtKeyVec3(`${itemIndent}  `, "ext", col.ext));
    lines.push(`${itemIndent}  radius: ${fmtNum(f32(col.radius))},`);
    lines.push(...fmtKeyQuat(`${itemIndent}  `, "q", col.q));
    lines.push(`${itemIndent}  link: ${col.link},`);
    lines.push(`${itemIndent}},`);
  }
  lines.push(`${indent}],`);
  return lines;
}

function fmtVec3Array(propName: string, vectors: readonly RawVec3[], indent: string): string[] {
  if (vectors.length === 0) {
    return [`${indent}${propName}: [],`];
  }
  if (vectors.length === 1 && vectors[0]) {
    const single = `${indent}${propName}: [${fmtVec3(vectors[0])}],`;
    if (single.length <= 100) {
      return [single];
    }
  }
  const lines: string[] = [`${indent}${propName}: [`];
  const itemIndent = `${indent}  `;
  for (const v of vectors) {
    lines.push(`${itemIndent}${fmtVec3(v)},`);
  }
  lines.push(`${indent}],`);
  return lines;
}

function generateCatalogSource(catalog: RawCatalog): string {
  validateCatalog(catalog);

  const items = [...catalog.items].sort((a, b) => a.id - b.id);
  const recipes = [...catalog.recipes].sort((a, b) => a.id - b.id);
  const signalIcons = [...catalog.signalIcons].sort((a, b) => a.id - b.id);
  const tones = [...catalog.monitorAppearance.tones].sort((a, b) => a.id - b.id);
  const buildingItems = items.filter(
    (item): item is RawItem & { prefab: RawPrefab } =>
      Boolean(item.prefab) && ALLOWED_BUILDING_KIND_BY_ITEM_ID.has(item.id),
  );

  const recipeTypeEntries = Object.entries(catalog.recipeTypes).sort((a, b) => a[1] - b[1]);

  const subsetItemsByKind = (targetKind: BuildingKindName): (readonly [string, number])[] =>
    buildingItems
      .filter((item) => ALLOWED_BUILDING_KIND_BY_ITEM_ID.get(item.id) === targetKind)
      .map((item) => [item.symbol, item.id] as const);

  const subsetRecipesByType = (recipeType: number): (readonly [string, number])[] =>
    recipes
      .filter((recipe) => recipe.type === recipeType)
      .map((recipe) => [recipe.symbol, recipe.id] as const);

  const extraProductRecipeIds = recipes.filter((r) => r.productive).map((r) => String(r.id));

  const out: string[] = [
    "// Auto-generated by tools/codegen/generate.ts from research/catalog/core-catalog.json.",
    "// Do not edit manually.",
    "",
    "function freezeDeep<T>(value: T): T {",
    '  if (value === null || typeof value !== "object") {',
    "    return value;",
    "  }",
    "  if (Array.isArray(value)) {",
    "    for (let i = 0; i < value.length; i += 1) {",
    "      freezeDeep(value[i]);",
    "    }",
    "    return Object.freeze(value);",
    "  }",
    "  for (const prop of Object.values(value as Record<string, unknown>)) {",
    "    freezeDeep(prop);",
    "  }",
    "  return Object.freeze(value);",
    "}",
    "",
    "export interface Vec3 {",
    "  readonly x: number;",
    "  readonly y: number;",
    "  readonly z: number;",
    "}",
    "",
    "export interface Quat {",
    "  readonly x: number;",
    "  readonly y: number;",
    "  readonly z: number;",
    "  readonly w: number;",
    "}",
    "",
    'export type SignalIconCategory = "Signal" | "Item" | "Vein" | "Recipe" | "Tech";',
    "",
    "export interface ItemSpec {",
    "  readonly id: ItemId;",
    "  readonly symbol: string;",
    "  readonly stackSize: number;",
    "  readonly canBuild: boolean;",
    "}",
    "",
    "export interface RecipeSpec {",
    "  readonly id: RecipeId;",
    "  readonly symbol: string;",
    "  readonly type: RecipeType;",
    "  readonly items: readonly ItemId[];",
    "  readonly itemCounts: readonly number[];",
    "  readonly results: readonly ItemId[];",
    "  readonly resultCounts: readonly number[];",
    "  readonly timeSpend: number;",
    "  readonly productive: boolean;",
    "}",
    "",
    "export interface SignalIconSpec {",
    "  readonly id: SignalIconId;",
    "  readonly symbol: string;",
    "  readonly category: SignalIconCategory;",
    "  readonly protoId: number;",
    "}",
    "",
    "export interface ToneSpec {",
    "  readonly id: ToneId;",
    "  readonly symbol: string;",
    "  readonly instrument: boolean;",
    "  readonly pitchRange: readonly [number, number];",
    "}",
    "",
    "export interface ColliderSpec {",
    "  readonly idType: number;",
    "  readonly pos: Vec3;",
    "  readonly ext: Vec3;",
    "  readonly radius: number;",
    "  readonly q: Quat;",
    "  readonly link: number;",
    "}",
    "",
    "export interface PortPoseSpec {",
    "  readonly position: Vec3;",
    "  readonly rotation: Quat;",
    "  readonly forward: Vec3;",
    "}",
    "",
    "export interface SlotPoseSpec {",
    "  readonly position: Vec3;",
    "  readonly rotation: Quat;",
    "}",
    "",
    "export interface BuildingSpec {",
    "  readonly itemId: BuildingItemId;",
    "  readonly kind: BuildingKind;",
    "  readonly modelIndex: number;",
    "  readonly modelCount: number;",
    "  readonly slotPoses: readonly SlotPoseSpec[];",
    "  readonly portPoses: readonly PortPoseSpec[];",
    "  readonly lapJoint: Vec3;",
    "  readonly multiLevel: boolean;",
    "  readonly multiLevelAllowPortsOrSlots: boolean;",
    "  readonly multiLevelAllowRotate: boolean;",
    "  readonly multiLevelAlternativeIds: readonly BuildingItemId[];",
    "  readonly multiLevelAlternativeYawTransposes: readonly boolean[];",
    "  readonly powerCoverRadius: number;",
    "  readonly powerConnectDistance: number;",
    "  readonly powerPoint: Vec3;",
    "  readonly isPowerNode: boolean;",
    "  readonly isPowerConsumer: boolean;",
    "  readonly isPowerCharger: boolean;",
    "  readonly workEnergyPerTick: number;",
    "  readonly idleEnergyPerTick: number;",
    "  readonly turretVSCaps: number;",
    "  readonly storageCol: number;",
    "  readonly storageRow: number;",
    "  readonly fluidStorageCount: number;",
    "  readonly stationMaxItemCount: number;",
    "  readonly stationMaxItemKinds: number;",
    "  readonly stationMaxDroneCount: number;",
    "  readonly stationMaxShipCount: number;",
    "  readonly stationMaxEnergyAcc: number;",
    "  readonly stationDronePos: Vec3;",
    "  readonly stationShipPos: Vec3;",
    "  readonly colliders: readonly ColliderSpec[];",
    "  readonly buildColliderExt: Vec3;",
    "  readonly buildColliders: readonly ColliderSpec[];",
    "  readonly landPoints: readonly Vec3[];",
    "  readonly waterPoints: readonly Vec3[];",
    "  readonly cullingHeight: number;",
    "  readonly inserterStackSize: number;",
    "  readonly beltSpeed: number;",
    "  readonly assemblerRecipeType: RecipeType;",
    "  readonly assemblerSpeed: number;",
    "  readonly labAssembleSpeed: number;",
    "  readonly labResearchSpeed: number;",
    "  readonly addonType: number;",
    "  readonly addonAreaPoses: readonly SlotPoseSpec[];",
    "  readonly addonAreaColPoses: readonly SlotPoseSpec[];",
    "  readonly addonAreaSize: readonly Vec3[];",
    "  readonly fracFluidInputMax: number;",
    "  readonly fracProductOutputMax: number;",
    "  readonly fracFluidOutputMax: number;",
    "}",
    "",
    "export type SplitterModelIndex = 38 | 39 | 40;",
    "",
    "export interface SplitterModelSpec {",
    "  readonly modelIndex: SplitterModelIndex;",
    "  readonly layout: 0 | 1 | 2;",
    "  readonly lapJoint: Vec3;",
    "  readonly cullingHeight: number;",
    "  readonly portPoses: readonly PortPoseSpec[];",
    "  readonly colliders: readonly ColliderSpec[];",
    "  readonly buildColliders: readonly ColliderSpec[];",
    "  readonly landPoints: readonly Vec3[];",
    "}",
    "",
    `export const GAME_VERSION = ${JSON.stringify(catalog.meta.gameVersion)} as const;`,
    "",
    "export const CATALOG_META = freezeDeep({",
    `  schema: ${JSON.stringify(catalog.schema)},`,
    `  gameVersion: ${JSON.stringify(catalog.meta.gameVersion)},`,
    `  assemblyMvid: ${JSON.stringify(catalog.meta.assemblyMvid)},`,
    "} as const);",
    "",
    "export const TECH_CAPS = freezeDeep({",
    `  storageLevel: ${catalog.techCaps.terminalCaps.storageLevel},`,
    `  labLevel: ${catalog.techCaps.terminalCaps.labLevel},`,
    `  stationPilerLevel: ${catalog.techCaps.terminalCaps.stationPilerLevel},`,
    `  localStationExtraStorage: ${catalog.techCaps.terminalCaps.localStationExtraStorage},`,
    `  remoteStationExtraStorage: ${catalog.techCaps.terminalCaps.remoteStationExtraStorage},`,
    `  logisticShipWarpDrive: ${catalog.techCaps.terminalCaps.logisticShipWarpDrive},`,
    `  warperMaxCount: ${catalog.techCaps.terminalCaps.warperMaxCount},`,
    "} as const);",
    "",
    "export const GRID_METRES: number = Math.fround(200.2 * ((2 * Math.PI) / 1000));",
    "export const LAYER_METRES: number = Math.fround(1.3333333);",
    "export const SURFACE_RADIUS: number = Math.fround(200.2);",
    "",
    "export const CARGO_TABLES = freezeDeep({",
    ...fmtInlineOrWrapped("  incTable: ", catalog.cargoTables.incTable.map(String), "  ", ","),
    ...fmtInlineOrWrapped("  accTable: ", catalog.cargoTables.accTable.map(String), "  ", ","),
    ...fmtInlineOrWrapped("  powerTable: ", catalog.cargoTables.powerTable.map(String), "  ", ","),
    "} as const);",
    "",
    ...fmtStringUnionType("BuildingKind", BUILDING_KINDS),
    "",
    ...fmtConstObject(
      "ItemId",
      items.map((item) => [item.symbol, item.id] as const),
    ),
    "",
    ...fmtDerivedUnionType("ConveyorBeltItemId", "ItemId", subsetItemsByKind("ConveyorBelt")),
    "",
    ...fmtDerivedUnionType("SorterItemId", "ItemId", subsetItemsByKind("Sorter")),
    "",
    ...fmtDerivedUnionType(
      "AssemblingMachineItemId",
      "ItemId",
      subsetItemsByKind("AssemblingMachine"),
    ),
    "",
    ...fmtDerivedUnionType("SmelterItemId", "ItemId", subsetItemsByKind("Smelter")),
    "",
    ...fmtDerivedUnionType("ChemicalPlantItemId", "ItemId", subsetItemsByKind("ChemicalPlant")),
    "",
    ...fmtDerivedUnionType("LabItemId", "ItemId", subsetItemsByKind("Lab")),
    "",
    ...fmtDerivedUnionType(
      "GroundCombatDroneItemId",
      "ItemId",
      items
        .filter((item) => item.id === 5101 || item.id === 5102 || item.id === 5103)
        .map((item) => [item.symbol, item.id] as const),
    ),
    "",
    ...fmtDerivedUnionType(
      "BuildingItemId",
      "ItemId",
      buildingItems.map((item) => [item.symbol, item.id] as const),
    ),
    "",
    ...fmtConstObject("RecipeType", recipeTypeEntries),
    "",
    ...fmtConstObject(
      "RecipeId",
      recipes.map((recipe) => [recipe.symbol, recipe.id] as const),
    ),
    "",
    ...fmtDerivedUnionType("AssemblingMachineRecipeId", "RecipeId", subsetRecipesByType(4)),
    "",
    ...fmtDerivedUnionType("SmelterRecipeId", "RecipeId", subsetRecipesByType(1)),
    "",
    ...fmtDerivedUnionType("ChemicalPlantRecipeId", "RecipeId", subsetRecipesByType(2)),
    "",
    ...fmtDerivedUnionType("OilRefineryRecipeId", "RecipeId", subsetRecipesByType(3)),
    "",
    ...fmtDerivedUnionType("MiniatureParticleColliderRecipeId", "RecipeId", subsetRecipesByType(5)),
    "",
    ...fmtDerivedUnionType("LabRecipeId", "RecipeId", subsetRecipesByType(15)),
    "",
    ...fmtInlineOrWrapped(
      "export const EXTRA_PRODUCT_RECIPE_IDS: readonly RecipeId[] = freezeDeep(",
      extraProductRecipeIds,
      "",
      ");",
    ),
    "",
    ...fmtConstObject(
      "SignalIconId",
      signalIcons.map((icon) => [icon.symbol, icon.id] as const),
    ),
    "",
    ...fmtConstObject(
      "ToneId",
      tones.map((tone) => [tone.symbol, tone.id] as const),
    ),
    "",
    ...fmtConstObject("StandardPaletteColor", STANDARD_PALETTE_ENTRIES),
    "",
    ...fmtConstObject(
      "MONITOR_COMPARISON",
      Object.entries(catalog.monitorOptions.comparison).sort((a, b) => a[1] - b[1]),
    ),
    "",
    ...fmtConstObject(
      "MONITOR_TRIGGER",
      Object.entries(catalog.monitorOptions.trigger).sort((a, b) => a[1] - b[1]),
    ),
    "",
    ...fmtConstObject(
      "MONITOR_SANDBOX_MODE",
      Object.entries(catalog.monitorOptions.sandboxMode).sort((a, b) => a[1] - b[1]),
    ),
    "",
  ];

  // ITEMS
  out.push("export const ITEMS: Readonly<Record<ItemId, ItemSpec>> = freezeDeep({");
  for (const item of items) {
    const line = `  ${item.id}: { id: ${item.id}, symbol: ${JSON.stringify(item.symbol)}, stackSize: ${item.stackSize}, canBuild: ${item.canBuild} },`;
    if (line.length <= 100) {
      out.push(line);
    } else {
      out.push(`  ${item.id}: {`);
      out.push(`    id: ${item.id},`);
      out.push(`    symbol: ${JSON.stringify(item.symbol)},`);
      out.push(`    stackSize: ${item.stackSize},`);
      out.push(`    canBuild: ${item.canBuild},`);
      out.push("  },");
    }
  }
  out.push("});");
  out.push("");

  // RECIPES
  out.push("export const RECIPES: Readonly<Record<RecipeId, RecipeSpec>> = freezeDeep({");
  for (const recipe of recipes) {
    out.push(`  ${recipe.id}: {`);
    out.push(`    id: ${recipe.id},`);
    out.push(`    symbol: ${JSON.stringify(recipe.symbol)},`);
    out.push(`    type: ${recipe.type},`);
    out.push(...fmtInlineOrWrapped("    items: ", recipe.items.map(String), "    "));
    out.push(...fmtInlineOrWrapped("    itemCounts: ", recipe.itemCounts.map(String), "    "));
    out.push(...fmtInlineOrWrapped("    results: ", recipe.results.map(String), "    "));
    out.push(...fmtInlineOrWrapped("    resultCounts: ", recipe.resultCounts.map(String), "    "));
    out.push(`    timeSpend: ${recipe.timeSpend},`);
    out.push(`    productive: ${recipe.productive},`);
    out.push("  },");
  }
  out.push("});");
  out.push("");

  // SIGNAL_ICONS
  out.push(
    "export const SIGNAL_ICONS: Readonly<Record<SignalIconId, SignalIconSpec>> = freezeDeep({",
  );
  for (const icon of signalIcons) {
    const line = `  ${icon.id}: { id: ${icon.id}, symbol: ${JSON.stringify(icon.symbol)}, category: ${JSON.stringify(icon.category)}, protoId: ${icon.protoId} },`;
    if (line.length <= 100) {
      out.push(line);
    } else {
      out.push(`  ${icon.id}: {`);
      out.push(`    id: ${icon.id},`);
      out.push(`    symbol: ${JSON.stringify(icon.symbol)},`);
      out.push(`    category: ${JSON.stringify(icon.category)},`);
      out.push(`    protoId: ${icon.protoId},`);
      out.push("  },");
    }
  }
  out.push("});");
  out.push("");

  // MONITOR_PALETTE_COLORS (packed 0xRRGGBBAA uint32)
  const paletteTokens = catalog.monitorAppearance.colors.map((hex) => `0x${hex.toLowerCase()}`);
  out.push(
    ...fmtInlineOrWrapped(
      "export const MONITOR_PALETTE_COLORS: readonly number[] = freezeDeep(",
      paletteTokens,
      "",
      ");",
    ),
  );
  out.push("");

  // MONITOR_TONES
  out.push("export const MONITOR_TONES: Readonly<Record<ToneId, ToneSpec>> = freezeDeep({");
  for (const tone of tones) {
    const line = `  ${tone.id}: { id: ${tone.id}, symbol: ${JSON.stringify(tone.symbol)}, instrument: ${tone.instrument}, pitchRange: [${tone.pitchRange[0]}, ${tone.pitchRange[1]}] },`;
    if (line.length <= 100) {
      out.push(line);
    } else {
      out.push(`  ${tone.id}: {`);
      out.push(`    id: ${tone.id},`);
      out.push(`    symbol: ${JSON.stringify(tone.symbol)},`);
      out.push(`    instrument: ${tone.instrument},`);
      out.push(`    pitchRange: [${tone.pitchRange[0]}, ${tone.pitchRange[1]}],`);
      out.push("  },");
    }
  }
  out.push("});");
  out.push("");

  // SPLITTER_MODEL_PORTS (38/39/40)
  const splitterItem = buildingItems.find((item) => item.id === 2020);
  assert(
    splitterItem?.prefab &&
      splitterItem.modelIndex === 38 &&
      splitterItem.modelCount === 3 &&
      splitterItem.prefab.portPoses.length === 4,
    "Splitter (2020) must have modelIndex=38, modelCount=3, and 4 portPoses.",
  );
  const splitterAlternates = splitterItem.prefab.alternateModels ?? [];
  const splitterByModelIndex = new Map<number, RawAlternateModel>();
  for (const alt of splitterAlternates) {
    splitterByModelIndex.set(alt.modelIndex, alt);
  }
  const splitterSpecs: readonly (readonly [38 | 39 | 40, 0 | 1 | 2])[] = [
    [38, 0],
    [39, 1],
    [40, 2],
  ];
  const splitterModels = splitterSpecs.map(([modelIndex, layout]) => {
    const model = splitterByModelIndex.get(modelIndex);
    assert(
      model && model.portPoses.length === 4,
      `Splitter (2020) alternateModels must include modelIndex=${modelIndex} with 4 portPoses.`,
    );
    return { modelIndex, layout, model };
  });

  out.push(
    "export const SPLITTER_MODEL_PORTS: Readonly<Record<SplitterModelIndex, SplitterModelSpec>> =",
  );
  out.push("  freezeDeep({");
  for (const { modelIndex, layout, model } of splitterModels) {
    out.push(`    ${modelIndex}: {`);
    out.push(`      modelIndex: ${modelIndex},`);
    out.push(`      layout: ${layout},`);
    out.push(`      lapJoint: ${fmtVec3(model.lapJoint)},`);
    out.push(`      cullingHeight: ${fmtNum(f32(model.cullingHeight))},`);
    out.push(...fmtPoseArray("portPoses", model.portPoses, true, "      "));
    out.push(...fmtColliderArray("colliders", model.colliders, "      "));
    out.push(...fmtColliderArray("buildColliders", model.buildColliders, "      "));
    out.push(...fmtVec3Array("landPoints", model.landPoints, "      "));
    out.push("    },");
  }
  out.push("  });");
  out.push("");

  // BUILDING_SPECS (32 supported buildings, excluding 3007/3009)
  out.push(
    "export const BUILDING_SPECS: Readonly<Record<BuildingItemId, BuildingSpec>> = freezeDeep({",
  );
  for (const item of buildingItems) {
    const p = item.prefab;
    const kind = ALLOWED_BUILDING_KIND_BY_ITEM_ID.get(item.id);
    assert(kind !== undefined, `Missing BuildingKind for ${item.id}`);

    const filteredAltIds: number[] = [];
    const filteredAltYaws: boolean[] = [];
    for (let i = 0; i < p.multiLevelAlternativeIds.length; i += 1) {
      const altId = p.multiLevelAlternativeIds[i];
      if (altId !== undefined && ALLOWED_BUILDING_KIND_BY_ITEM_ID.has(altId)) {
        filteredAltIds.push(altId);
        filteredAltYaws.push(Boolean(p.multiLevelAlternativeYawTransposes[i]));
      }
    }

    out.push(`  ${item.id}: {`);
    out.push(`    itemId: ${item.id},`);
    out.push(`    kind: ${JSON.stringify(kind)},`);
    out.push(`    modelIndex: ${p.modelIndex},`);
    out.push(`    modelCount: ${item.modelCount ?? 1},`);
    out.push(...fmtPoseArray("slotPoses", p.slotPoses, false, "    "));
    out.push(...fmtPoseArray("portPoses", p.portPoses, true, "    "));
    out.push(`    lapJoint: ${fmtVec3(p.lapJoint)},`);
    out.push(`    multiLevel: ${p.multiLevel},`);
    out.push(`    multiLevelAllowPortsOrSlots: ${p.multiLevelAllowPortsOrSlots},`);
    out.push(`    multiLevelAllowRotate: ${p.multiLevelAllowRotate},`);
    out.push(
      ...fmtInlineOrWrapped("    multiLevelAlternativeIds: ", filteredAltIds.map(String), "    "),
    );
    out.push(
      ...fmtInlineOrWrapped(
        "    multiLevelAlternativeYawTransposes: ",
        filteredAltYaws.map(String),
        "    ",
      ),
    );
    out.push(`    powerCoverRadius: ${fmtNum(f32(p.powerCoverRadius))},`);
    out.push(`    powerConnectDistance: ${fmtNum(f32(p.powerConnectDistance))},`);
    out.push(`    powerPoint: ${fmtVec3(p.powerPoint)},`);
    out.push(`    isPowerNode: ${p.isPowerNode},`);
    out.push(`    isPowerConsumer: ${p.isPowerConsumer},`);
    out.push(`    isPowerCharger: ${p.isPowerCharger},`);
    out.push(`    workEnergyPerTick: ${p.workEnergyPerTick},`);
    out.push(`    idleEnergyPerTick: ${p.idleEnergyPerTick},`);
    out.push(`    turretVSCaps: ${p.turretVSCaps},`);
    out.push(`    storageCol: ${p.storageCol},`);
    out.push(`    storageRow: ${p.storageRow},`);
    out.push(`    fluidStorageCount: ${p.fluidStorageCount},`);
    out.push(`    stationMaxItemCount: ${p.stationMaxItemCount},`);
    out.push(`    stationMaxItemKinds: ${p.stationMaxItemKinds},`);
    out.push(`    stationMaxDroneCount: ${p.stationMaxDroneCount},`);
    out.push(`    stationMaxShipCount: ${p.stationMaxShipCount},`);
    out.push(`    stationMaxEnergyAcc: ${p.stationMaxEnergyAcc},`);
    out.push(`    stationDronePos: ${fmtVec3(p.stationDronePos)},`);
    out.push(`    stationShipPos: ${fmtVec3(p.stationShipPos)},`);
    out.push(...fmtColliderArray("colliders", p.colliders, "    "));
    out.push(`    buildColliderExt: ${fmtVec3(p.buildCollider.ext)},`);
    out.push(...fmtColliderArray("buildColliders", p.buildColliders, "    "));
    out.push(...fmtVec3Array("landPoints", p.landPoints, "    "));
    out.push(...fmtVec3Array("waterPoints", p.waterPoints, "    "));
    out.push(`    cullingHeight: ${fmtNum(f32(p.cullingHeight))},`);
    out.push(`    inserterStackSize: ${p.inserterStackSize},`);
    out.push(`    beltSpeed: ${p.beltSpeed},`);
    out.push(`    assemblerRecipeType: ${p.assemblerRecipeType},`);
    out.push(`    assemblerSpeed: ${p.assemblerSpeed},`);
    out.push(`    labAssembleSpeed: ${p.labAssembleSpeed},`);
    out.push(`    labResearchSpeed: ${p.labResearchSpeed},`);
    out.push(`    addonType: ${p.addonType},`);
    out.push(...fmtPoseArray("addonAreaPoses", p.addonAreaPoses, false, "    "));
    out.push(...fmtPoseArray("addonAreaColPoses", p.addonAreaColPoses, false, "    "));
    out.push(...fmtVec3Array("addonAreaSize", p.addonAreaSize, "    "));
    out.push(`    fracFluidInputMax: ${p.fracFluidInputMax},`);
    out.push(`    fracProductOutputMax: ${p.fracProductOutputMax},`);
    out.push(`    fracFluidOutputMax: ${p.fracFluidOutputMax},`);
    out.push("  },");
  }
  out.push("});");
  out.push("");

  return `${out.join("\n")}`;
}

function parseCliArgs(argv: readonly string[]): {
  inputPath: string;
  outPath: string;
  check: boolean;
} {
  let inputPath = path.resolve(import.meta.dirname, "../../../research/catalog/core-catalog.json");
  let outPath = path.resolve(import.meta.dirname, "../../src/generated/catalog.ts");
  let check = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--input") {
      const value = argv[i + 1];
      assert(value, "Missing path argument for --input");
      inputPath = path.resolve(value);
      i += 1;
    } else if (arg === "--out") {
      const value = argv[i + 1];
      assert(value, "Missing path argument for --out");
      outPath = path.resolve(value);
      i += 1;
    } else if (arg === "--check") {
      check = true;
    } else if (arg !== "--") {
      throw new Error(`Unknown argument: ${String(arg)}`);
    }
  }

  return { inputPath, outPath, check };
}

function main(): void {
  const { inputPath, outPath, check } = parseCliArgs(process.argv.slice(2));
  const raw = fs.readFileSync(inputPath, "utf8");
  const catalog = JSON.parse(raw) as RawCatalog;
  const generated = generateCatalogSource(catalog);

  if (check) {
    if (!fs.existsSync(outPath)) {
      console.error(`Generated catalog file missing: ${outPath}`);
      process.exit(1);
    }
    const existing = fs.readFileSync(outPath, "utf8").replace(/\r\n/g, "\n");
    if (existing !== generated) {
      console.error(`Generated catalog is out of sync with ${inputPath}. Run pnpm run codegen.`);
      process.exit(1);
    }
    console.log(`Catalog check passed: ${outPath}`);
    return;
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, generated, "utf8");
  console.log(`Generated ${outPath}`);
}

main();
