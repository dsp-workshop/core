/**
 * Uncompressed v1 binary snapshot codec (`"DSPW"` wire format) for `FactoryStore`.
 *
 * Wire framing (all multi-byte fields little-endian):
 * 1. Fixed 60-byte header: magic `"DSPW"`, format version (`1`), header flags (`FLAG_HAS_HOLO_BEACONS`),
 *    dense building `count`, `nextId`, and exact entry counts for edges and each sparse pool.
 * 2. Dense SoA columns block (`59 bytes * count`, 17 columns):
 *    `buildingId` (i32, 4), `itemId` (u16, 2), `variant` (u8, 1), `posX/Y/Z` (f32, 12),
 *    `endPosX/Y/Z` (f32, 12), `yaw` (f32, 4), `tilt` (f32, 4), `expYaw` (f32, 4 — v1 wire-compat,
 *    equals `yaw` for belts and `NaN` otherwise), `flags` (u32, 4), `recipeId` (u16, 2),
 *    `filterId` (u16, 2), `stackBottomSlot` (i32, 4), `stackTopSlot` (i32, 4).
 *    Written/read as raw contiguous typed-array slices on little-endian hosts (`writeTypedColumn` /
 *    `readTypedColumn`, falling back to per-element `DataView` loops on big-endian hosts).
 * 3. Fixed- and variable-length sparse blocks in canonical order: explicit edges, belt signals,
 *    sorters, splitters, labs, traffic monitors (carrying v1 wire-compat `targetBeltSlot = -1`),
 *    spray coaters (carrying v1 wire-compat cargo/proliferator belt slots `= -1`), depots (with
 *    optional 4-byte `combatDroneMask` for `BattlefieldAnalysisBase`), storage tanks, logistics
 *    stations, and the optional UTF-8 `HoloBeacon` block gated by `FLAG_HAS_HOLO_BEACONS`.
 * 4. Trailing 4-byte IEEE 802.3 CRC32 checksum over bytes `[0 .. length - 4)`.
 *
 * Security & strict validation on decode:
 * - Verifies magic, version, flags, CRC32, minimum header-implied byte length, finite `float32`
 *   positions/quaternions, unique in-range `buildingId`s, valid item/recipe/filter/icon/tone
 *   catalog IDs, stack pair compatibility, and zero trailing garbage, throwing `INVALID_BYTES`
 *   on any malformed input.
 */
import { RECIPES, type RecipeId } from "../catalog.js";
import { FactoryError, FactoryErrorCode } from "../engine/error.js";
import {
  allocDecodedSparseEntry,
  BUILDING_FLAGS,
  connectDecodedEdge,
  createFactoryStoreForDecode,
  type EdgeKind,
  ensureBeltPoolEntry,
  type FactoryStore,
  HOLO_BEACON_MAX_COMMENT_COLOR,
  HOLO_BEACON_MAX_COMMENT_LENGTH,
  indexBuildingId,
  isTurretKindCode,
  isValidItemId,
  isValidRecipeForKind,
  isValidSignalIconId,
  isValidToneId,
  KIND_CODE,
  KIND_CODE_BY_ITEM_ID,
  type KindCode,
  PORT_DIR,
  reserveBeltPoolCapacity,
  reserveRemainingDecodedPools,
  SPEC_BY_ITEM_ID,
  STATION_PORT_STRIDE,
  STATION_STORAGE_STRIDE,
  slotOf,
} from "../engine/factory-store.js";
import { crc32 } from "../math/crc32.js";
import { GRID_METRES, LAYER_METRES } from "../math/vec3.js";

const MAGIC_0 = 0x44; // 'D'
const MAGIC_1 = 0x53; // 'S'
const MAGIC_2 = 0x50; // 'P'
const MAGIC_3 = 0x57; // 'W'
const FORMAT_VERSION = 1;
const FORMAT_FLAGS = 0;
const FLAG_HAS_HOLO_BEACONS = 1 << 0;
const HOLO_BEACON_FIXED_BYTES = 16;
const UTF8_ENCODER = new TextEncoder();
const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });

const HEADER_BYTES = 60;
const DENSE_BYTES_PER_BUILDING = 59;
const EDGE_BYTES = 12;
const BELT_SIGNAL_BYTES = 10;
const SORTER_BYTES = 37;
const SPLITTER_BYTES = 10;
const LAB_BYTES = 4;
const MONITOR_BYTES = 38;
const SPRAY_COATER_BYTES = 12;
const DEPOT_MIN_BYTES = 6 + 30 * 2;
const TANK_BYTES = 4;
const STATION_HEADER_BYTES = 40;
const STATION_STORE_ENTRY_BYTES = 16;
const STATION_MIN_BYTES = STATION_HEADER_BYTES + 1 * STATION_STORE_ENTRY_BYTES;
const CRC_BYTES = 4;

const MAX_MONITOR_CARGO_BYTES = 120 * 60 * 10;
const MIN_PERIOD_TICKS = 60;
const MAX_PERIOD_TICKS = 3600;
const MAX_FALLOFF_TENTHS = 4000;

const IS_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([0x01020304]).buffer)[0] === 0x04;
// Why: values inside these bounds are guaranteed finite after float32 scaling by GRID_METRES
// (~1.26) and LAYER_METRES (~1.3333), skipping `isFinitePosition` on the common path. Values
// outside fall back to the exact `isFinitePosition` / `isFiniteF32` checks matching `toMetres`.
const FAST_FINITE_POS_F32 = 2.5e38;
const FAST_FINITE_ANGLE_F32 = 1e38;

type DenseTypedArray = Int32Array | Uint32Array | Uint16Array | Uint8Array | Float32Array;

function writeTypedColumn(
  out: Uint8Array,
  pos: number,
  col: DenseTypedArray,
  count: number,
): number {
  const byteLen = count * col.BYTES_PER_ELEMENT;
  out.set(new Uint8Array(col.buffer, col.byteOffset, byteLen), pos);
  return pos + byteLen;
}

function readTypedColumn(
  src: Uint8Array,
  pos: number,
  col: DenseTypedArray,
  count: number,
): number {
  const byteLen = count * col.BYTES_PER_ELEMENT;
  new Uint8Array(col.buffer, col.byteOffset, byteLen).set(src.subarray(pos, pos + byteLen));
  return pos + byteLen;
}

function validateQuatToPool(
  x: number,
  y: number,
  z: number,
  w: number,
  outX: Float32Array,
  outY: Float32Array,
  outZ: Float32Array,
  outW: Float32Array,
  idx: number,
): boolean {
  const fastLenSq = x * x + y * y + z * z + w * w;
  if (fastLenSq === 1) {
    outX[idx] = x;
    outY[idx] = y;
    outZ[idx] = z;
    outW[idx] = w;
    return true;
  }
  const fx = Math.fround(x);
  const fy = Math.fround(y);
  const fz = Math.fround(z);
  const fw = Math.fround(w);
  const lenSq = Math.fround(
    Math.fround(fx * fx) + Math.fround(fy * fy) + Math.fround(fz * fz) + Math.fround(fw * fw),
  );
  if (!Number.isFinite(lenSq) || lenSq <= 1e-12) {
    return false;
  }
  if (Math.abs(lenSq - 1) <= 1e-6) {
    outX[idx] = fx;
    outY[idx] = fy;
    outZ[idx] = fz;
    outW[idx] = fw;
    return true;
  }
  const invLen = Math.fround(1 / Math.fround(Math.sqrt(lenSq)));
  outX[idx] = Math.fround(fx * invLen);
  outY[idx] = Math.fround(fy * invLen);
  outZ[idx] = Math.fround(fz * invLen);
  outW[idx] = Math.fround(fw * invLen);
  return true;
}

function invalidBytes(message: string): FactoryError {
  return new FactoryError(FactoryErrorCode.INVALID_BYTES, message);
}

function isFiniteF32(v: number): boolean {
  return Number.isFinite(v) && Number.isFinite(Math.fround(v));
}

function isFinitePosition(x: number, y: number, z: number): boolean {
  if (!isFiniteF32(x) || !isFiniteF32(y) || !isFiniteF32(z)) {
    return false;
  }
  return (
    Number.isFinite(Math.fround(x * GRID_METRES)) &&
    Number.isFinite(Math.fround(z * LAYER_METRES)) &&
    Number.isFinite(Math.fround(y * GRID_METRES))
  );
}

/**
 * Encodes a {@link FactoryStore} into a self-contained uncompressed v1 binary snapshot (`"DSPW"` + CRC32).
 */
export function encodeFactoryStoreV1(store: FactoryStore): Uint8Array {
  const count = store.count;
  const edgeCount = store.edgeCount;

  // Count belts with an active signal
  let beltSignalCount = 0;
  for (let i = 0; i < store.beltPool.count; i += 1) {
    if ((store.beltPool.signalIconId[i] ?? 0) > 0) {
      beltSignalCount += 1;
    }
  }

  const sorterCount = store.sorterPool.count;
  const splitterCount = store.splitterPool.count;
  const labCount = store.labPool.count;
  const monitorCount = store.monitorPool.count;
  const sprayCoaterCount = store.sprayCoaterPool.count;
  const depotCount = store.depotPool.count;
  const tankCount = store.tankPool.count;
  const stationCount = store.stationPool.count;

  let depotBytes = 0;
  for (let i = 0; i < depotCount; i += 1) {
    const owner = store.depotPool.ownerSlot[i] ?? -1;
    const cells = store.depotPool.cellCount[i] ?? 30;
    const extra =
      owner >= 0 && (store.kind[owner] ?? 0) === KIND_CODE.BattlefieldAnalysisBase ? 4 : 0;
    depotBytes += 6 + cells * 2 + extra;
  }

  let stationBytes = 0;
  for (let i = 0; i < stationCount; i += 1) {
    const storageCount = store.stationPool.storageCount[i] ?? 4;
    stationBytes += STATION_HEADER_BYTES + storageCount * STATION_STORE_ENTRY_BYTES;
  }

  const holoBeaconCount = store.holoBeaconPool.count;
  const headerFlags = holoBeaconCount > 0 ? FLAG_HAS_HOLO_BEACONS : FORMAT_FLAGS;
  interface EncodedHoloBeaconEntry {
    readonly idx: number;
    readonly wordBytes: Uint8Array;
    readonly tagBytes: readonly Uint8Array[];
    readonly nameBytes: Uint8Array;
    readonly commentBytes: Uint8Array;
    readonly commentColors: Int16Array | undefined;
  }
  const encodedHoloBeacons: EncodedHoloBeaconEntry[] = [];
  let holoBeaconBytes = 0;
  if (holoBeaconCount > 0) {
    holoBeaconBytes = 4;
    const hp = store.holoBeaconPool;
    for (let i = 0; i < holoBeaconCount; i += 1) {
      const wordBytes = UTF8_ENCODER.encode(hp.word[i] ?? "");
      const tags = hp.tags[i] ?? [];
      const tagBytes = tags.map((t) => UTF8_ENCODER.encode(t));
      const nameBytes = UTF8_ENCODER.encode(hp.name[i] ?? "");
      const commentBytes = UTF8_ENCODER.encode(hp.comment[i] ?? "");
      const commentColors = hp.commentColors[i];
      let tagsByteLen = 4;
      for (let t = 0; t < tagBytes.length; t += 1) {
        tagsByteLen += 4 + tagBytes[t]!.byteLength;
      }
      holoBeaconBytes +=
        HOLO_BEACON_FIXED_BYTES +
        4 +
        wordBytes.byteLength +
        tagsByteLen +
        4 +
        nameBytes.byteLength +
        4 +
        commentBytes.byteLength +
        2 +
        (commentColors !== undefined ? commentColors.length * 2 : 0);
      encodedHoloBeacons.push({
        idx: i,
        wordBytes,
        tagBytes,
        nameBytes,
        commentBytes,
        commentColors,
      });
    }
  }

  const totalBytes =
    HEADER_BYTES +
    count * DENSE_BYTES_PER_BUILDING +
    edgeCount * EDGE_BYTES +
    beltSignalCount * BELT_SIGNAL_BYTES +
    sorterCount * SORTER_BYTES +
    splitterCount * SPLITTER_BYTES +
    labCount * LAB_BYTES +
    monitorCount * MONITOR_BYTES +
    sprayCoaterCount * SPRAY_COATER_BYTES +
    depotBytes +
    tankCount * TANK_BYTES +
    stationBytes +
    holoBeaconBytes +
    CRC_BYTES;

  const out = new Uint8Array(totalBytes);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  // Header
  out[0] = MAGIC_0;
  out[1] = MAGIC_1;
  out[2] = MAGIC_2;
  out[3] = MAGIC_3;
  view.setUint32(4, FORMAT_VERSION, true);
  view.setUint32(8, headerFlags, true);
  view.setUint32(12, count >>> 0, true);
  view.setUint32(16, store.nextId >>> 0, true);
  view.setUint32(20, edgeCount >>> 0, true);
  view.setUint32(24, beltSignalCount >>> 0, true);
  view.setUint32(28, sorterCount >>> 0, true);
  view.setUint32(32, splitterCount >>> 0, true);
  view.setUint32(36, labCount >>> 0, true);
  view.setUint32(40, monitorCount >>> 0, true);
  view.setUint32(44, sprayCoaterCount >>> 0, true);
  view.setUint32(48, depotCount >>> 0, true);
  view.setUint32(52, tankCount >>> 0, true);
  view.setUint32(56, stationCount >>> 0, true);

  let pos = HEADER_BYTES;

  // Dense SoA columns block
  if (count > 0) {
    if (IS_LITTLE_ENDIAN) {
      pos = writeTypedColumn(out, pos, store.buildingId, count);
      pos = writeTypedColumn(out, pos, store.itemId, count);
      pos = writeTypedColumn(out, pos, store.variant, count);
      pos = writeTypedColumn(out, pos, store.posX, count);
      pos = writeTypedColumn(out, pos, store.posY, count);
      pos = writeTypedColumn(out, pos, store.posZ, count);
      pos = writeTypedColumn(out, pos, store.endPosX, count);
      pos = writeTypedColumn(out, pos, store.endPosY, count);
      pos = writeTypedColumn(out, pos, store.endPosZ, count);
      pos = writeTypedColumn(out, pos, store.yaw, count);
      pos = writeTypedColumn(out, pos, store.tilt, count);
      // Stream expYaw directly into `out` without allocating a 2 MB temporary Float32Array(count).
      const kindCol = store.kind;
      const yawCol = store.yaw;
      if ((out.byteOffset + pos) % 4 === 0) {
        const dst = new Float32Array(out.buffer, out.byteOffset + pos, count);
        for (let i = 0; i < count; i += 1) {
          dst[i] = kindCol[i] === KIND_CODE.ConveyorBelt ? yawCol[i]! : Number.NaN;
        }
        pos += count * 4;
      } else {
        for (let i = 0; i < count; i += 1) {
          view.setFloat32(
            pos,
            kindCol[i] === KIND_CODE.ConveyorBelt ? yawCol[i]! : Number.NaN,
            true,
          );
          pos += 4;
        }
      }
      pos = writeTypedColumn(out, pos, store.flags, count);
      pos = writeTypedColumn(out, pos, store.recipeId, count);
      pos = writeTypedColumn(out, pos, store.filterId, count);
      pos = writeTypedColumn(out, pos, store.stackBottomSlot, count);
      pos = writeTypedColumn(out, pos, store.stackTopSlot, count);
    } else {
      for (let i = 0; i < count; i += 1) {
        view.setInt32(pos, store.buildingId[i] ?? 0, true);
        pos += 4;
      }
      for (let i = 0; i < count; i += 1) {
        view.setUint16(pos, store.itemId[i] ?? 0, true);
        pos += 2;
      }
      for (let i = 0; i < count; i += 1) {
        out[pos] = store.variant[i] ?? 0;
        pos += 1;
      }
      for (let i = 0; i < count; i += 1) {
        view.setFloat32(pos, store.posX[i] ?? 0, true);
        pos += 4;
      }
      for (let i = 0; i < count; i += 1) {
        view.setFloat32(pos, store.posY[i] ?? 0, true);
        pos += 4;
      }
      for (let i = 0; i < count; i += 1) {
        view.setFloat32(pos, store.posZ[i] ?? 0, true);
        pos += 4;
      }
      for (let i = 0; i < count; i += 1) {
        view.setFloat32(pos, store.endPosX[i] ?? 0, true);
        pos += 4;
      }
      for (let i = 0; i < count; i += 1) {
        view.setFloat32(pos, store.endPosY[i] ?? 0, true);
        pos += 4;
      }
      for (let i = 0; i < count; i += 1) {
        view.setFloat32(pos, store.endPosZ[i] ?? 0, true);
        pos += 4;
      }
      for (let i = 0; i < count; i += 1) {
        view.setFloat32(pos, store.yaw[i] ?? 0, true);
        pos += 4;
      }
      for (let i = 0; i < count; i += 1) {
        view.setFloat32(pos, store.tilt[i] ?? 0, true);
        pos += 4;
      }
      for (let i = 0; i < count; i += 1) {
        view.setFloat32(
          pos,
          (store.kind[i] ?? 0) === KIND_CODE.ConveyorBelt ? (store.yaw[i] ?? 0) : Number.NaN,
          true,
        );
        pos += 4;
      }
      for (let i = 0; i < count; i += 1) {
        view.setUint32(pos, store.flags[i] ?? 0, true);
        pos += 4;
      }
      for (let i = 0; i < count; i += 1) {
        view.setUint16(pos, store.recipeId[i] ?? 0, true);
        pos += 2;
      }
      for (let i = 0; i < count; i += 1) {
        view.setUint16(pos, store.filterId[i] ?? 0, true);
        pos += 2;
      }
      for (let i = 0; i < count; i += 1) {
        view.setInt32(pos, store.stackBottomSlot[i] ?? -1, true);
        pos += 4;
      }
      for (let i = 0; i < count; i += 1) {
        view.setInt32(pos, store.stackTopSlot[i] ?? -1, true);
        pos += 4;
      }
    }
  }

  // Explicit connections block
  for (let e = 0; e < edgeCount; e += 1) {
    out[pos] = store.edgeKind[e] ?? 0;
    out[pos + 1] = store.edgeFromIndex[e] ?? 0;
    out[pos + 2] = store.edgeToIndex[e] ?? 0;
    view.setInt8(pos + 3, store.edgeOffset[e] ?? 0);
    view.setUint32(pos + 4, (store.edgeFromSlot[e] ?? 0) >>> 0, true);
    view.setUint32(pos + 8, (store.edgeToSlot[e] ?? 0) >>> 0, true);
    pos += EDGE_BYTES;
  }

  // Belt signals block
  for (let i = 0; i < store.beltPool.count; i += 1) {
    const iconId = store.beltPool.signalIconId[i] ?? 0;
    if (iconId === 0) continue;
    view.setUint32(pos, (store.beltPool.ownerSlot[i] ?? 0) >>> 0, true);
    view.setUint16(pos + 4, iconId, true);
    view.setFloat32(pos + 6, store.beltPool.signalNumber[i] ?? 0, true);
    pos += BELT_SIGNAL_BYTES;
  }

  // Sorters block
  const sp = store.sorterPool;
  for (let i = 0; i < sorterCount; i += 1) {
    view.setUint32(pos, (sp.ownerSlot[i] ?? 0) >>> 0, true);
    view.setFloat32(pos + 4, sp.inRotX[i] ?? 0, true);
    view.setFloat32(pos + 8, sp.inRotY[i] ?? 0, true);
    view.setFloat32(pos + 12, sp.inRotZ[i] ?? 0, true);
    view.setFloat32(pos + 16, sp.inRotW[i] ?? 1, true);
    view.setFloat32(pos + 20, sp.outRotX[i] ?? 0, true);
    view.setFloat32(pos + 24, sp.outRotY[i] ?? 0, true);
    view.setFloat32(pos + 28, sp.outRotZ[i] ?? 0, true);
    view.setFloat32(pos + 32, sp.outRotW[i] ?? 1, true);
    out[pos + 36] = sp.nativeSpan[i] ?? 0;
    pos += SORTER_BYTES;
  }

  // Splitters block
  const spp = store.splitterPool;
  for (let i = 0; i < splitterCount; i += 1) {
    view.setUint32(pos, (spp.ownerSlot[i] ?? 0) >>> 0, true);
    view.setInt8(pos + 4, spp.priorityInputPort[i] ?? -1);
    view.setInt8(pos + 5, spp.priorityOutputPort[i] ?? -1);
    out[pos + 6] = spp.priorityPresets[i] ?? 0;
    out[pos + 7] = 0;
    view.setUint16(pos + 8, spp.priorityFilterPresetId[i] ?? 0, true);
    pos += SPLITTER_BYTES;
  }

  // Labs block
  for (let i = 0; i < labCount; i += 1) {
    view.setUint32(pos, (store.labPool.ownerSlot[i] ?? 0) >>> 0, true);
    pos += LAB_BYTES;
  }

  // TrafficMonitors block (`targetBeltSlot` at offset +4 stays `-1` for v1 wire compatibility).
  const mp = store.monitorPool;
  for (let i = 0; i < monitorCount; i += 1) {
    view.setUint32(pos, (mp.ownerSlot[i] ?? 0) >>> 0, true);
    view.setInt32(pos + 4, -1, true);
    view.setInt8(pos + 8, mp.offset[i] ?? 0);
    out[pos + 9] = mp.comparison[i] ?? 5;
    out[pos + 10] = mp.warningTrigger[i] ?? 0;
    out[pos + 11] = mp.speakerTrigger[i] ?? 0;
    out[pos + 12] = mp.passColor[i] ?? 113;
    out[pos + 13] = mp.failColor[i] ?? 13;
    out[pos + 14] = mp.toneId[i] ?? 20;
    out[pos + 15] = mp.volume[i] ?? 80;
    out[pos + 16] = mp.soundPitch[i] ?? 35;
    out[pos + 17] = mp.repeatSound[i] ?? 1;
    out[pos + 18] = mp.sandboxMode[i] ?? 0;
    out[pos + 19] = 0;
    view.setUint16(pos + 20, mp.periodTicks[i] ?? 360, true);
    view.setUint16(pos + 22, mp.warningIconId[i] ?? 402, true);
    view.setUint16(pos + 24, mp.innerFalloff[i] ?? 240, true);
    view.setUint16(pos + 26, mp.outerFalloff[i] ?? 720, true);
    view.setUint16(pos + 28, mp.digitalSignalChannel[i] ?? 0, true);
    view.setInt32(pos + 30, mp.targetCargoBytes[i] ?? 0, true);
    view.setInt32(pos + 34, mp.soundLength[i] ?? 40000, true);
    pos += MONITOR_BYTES;
  }

  // SprayCoaters block (cargo/proliferator belt slots at offsets +4/+8 stay `-1` for v1 wire compatibility).
  const scp = store.sprayCoaterPool;
  for (let i = 0; i < sprayCoaterCount; i += 1) {
    view.setUint32(pos, (scp.ownerSlot[i] ?? 0) >>> 0, true);
    view.setInt32(pos + 4, -1, true);
    view.setInt32(pos + 8, -1, true);
    pos += SPRAY_COATER_BYTES;
  }

  // Depots block (DepotMkI, DepotMkII, BattlefieldAnalysisBase)
  const dp = store.depotPool;
  for (let i = 0; i < depotCount; i += 1) {
    const owner = dp.ownerSlot[i] ?? 0;
    const cells = dp.cellCount[i] ?? 30;
    view.setUint32(pos, owner >>> 0, true);
    out[pos + 4] = dp.bannedCount[i] ?? 0;
    out[pos + 5] = cells;
    pos += 6;
    const base60 = i * 60;
    for (let c = 0; c < cells; c += 1) {
      view.setUint16(pos, dp.cellFilters[base60 + c] ?? 0, true);
      pos += 2;
    }
    if ((store.kind[owner] ?? 0) === KIND_CODE.BattlefieldAnalysisBase) {
      view.setUint32(pos, (dp.combatDroneMask[i] ?? 0) >>> 0, true);
      pos += 4;
    }
  }

  // StorageTanks block
  for (let i = 0; i < tankCount; i += 1) {
    view.setUint32(pos, (store.tankPool.ownerSlot[i] ?? 0) >>> 0, true);
    pos += TANK_BYTES;
  }

  // LogisticsStations block
  const stp = store.stationPool;
  for (let i = 0; i < stationCount; i += 1) {
    const storageCount = stp.storageCount[i] ?? 4;
    view.setUint32(pos, (stp.ownerSlot[i] ?? 0) >>> 0, true);
    out[pos + 4] = storageCount;
    out[pos + 5] = stp.outputStackSize[i] ?? 0;
    out[pos + 6] = stp.minDroneLoad[i] ?? 10;
    out[pos + 7] = stp.minVesselLoad[i] ?? 100;
    let boolFlags = 0;
    if ((stp.droneAutoReplenish[i] ?? 0) !== 0) boolFlags |= 1 << 0;
    if ((stp.includeOrbitalCollector[i] ?? 0) !== 0) boolFlags |= 1 << 1;
    if ((stp.warperRequired[i] ?? 0) !== 0) boolFlags |= 1 << 2;
    if ((stp.vesselAutoReplenish[i] ?? 0) !== 0) boolFlags |= 1 << 3;
    out[pos + 8] = boolFlags;
    out[pos + 9] = 0;
    view.setUint16(pos + 10, stp.miningSpeed[i] ?? 0, true);
    view.setFloat32(pos + 12, stp.maxChargePower[i] ?? 12, true);
    view.setFloat32(pos + 16, stp.droneRange[i] ?? 180, true);
    view.setFloat32(pos + 20, stp.vesselRange[i] ?? 0, true);
    view.setFloat32(pos + 24, stp.warpDistance[i] ?? 12, true);
    const base12 = i * STATION_PORT_STRIDE;
    for (let p = 0; p < STATION_PORT_STRIDE; p += 1) {
      view.setInt8(pos + 28 + p, stp.portBindings[base12 + p] ?? -1);
    }
    pos += STATION_HEADER_BYTES;
    const base5 = i * STATION_STORAGE_STRIDE;
    for (let s = 0; s < storageCount; s += 1) {
      view.setUint16(pos, stp.storeItemId[base5 + s] ?? 0, true);
      out[pos + 2] = stp.localModes[base5 + s] ?? 0;
      out[pos + 3] = stp.remoteModes[base5 + s] ?? 0;
      out[pos + 4] = stp.storeSandboxMode[base5 + s] ?? 0;
      out[pos + 5] = 0;
      out[pos + 6] = 0;
      out[pos + 7] = 0;
      view.setInt32(pos + 8, stp.storeMaxCount[base5 + s] ?? 0, true);
      view.setFloat32(pos + 12, stp.storeSandboxProliferator[base5 + s] ?? 0, true);
      pos += STATION_STORE_ENTRY_BYTES;
    }
  }

  // Optional HoloBeacons block (when FLAG_HAS_HOLO_BEACONS is set)
  if (holoBeaconCount > 0) {
    const hp = store.holoBeaconPool;
    view.setUint32(pos, holoBeaconCount >>> 0, true);
    pos += 4;
    for (let i = 0; i < encodedHoloBeacons.length; i += 1) {
      const e = encodedHoloBeacons[i]!;
      const idx = e.idx;
      view.setUint32(pos, (hp.ownerSlot[idx] ?? 0) >>> 0, true);
      out[pos + 4] = hp.color[idx] ?? 83;
      out[pos + 5] = hp.visibility[idx] ?? 2;
      out[pos + 6] = hp.detailLevel[idx] ?? 2;
      out[pos + 7] = hp.attractDarkFogRelay[idx] ?? 0;
      view.setUint16(pos + 8, hp.heightCm[idx] ?? 1250, true);
      view.setUint16(pos + 10, hp.radiusCm[idx] ?? 150, true);
      view.setUint16(pos + 12, hp.iconId[idx] ?? 0, true);
      view.setUint16(pos + 14, hp.digitalSignalChannel[idx] ?? 0, true);
      pos += HOLO_BEACON_FIXED_BYTES;

      view.setUint32(pos, e.wordBytes.byteLength >>> 0, true);
      pos += 4;
      out.set(e.wordBytes, pos);
      pos += e.wordBytes.byteLength;

      view.setUint32(pos, e.tagBytes.length >>> 0, true);
      pos += 4;
      for (let t = 0; t < e.tagBytes.length; t += 1) {
        const tb = e.tagBytes[t]!;
        view.setUint32(pos, tb.byteLength >>> 0, true);
        pos += 4;
        out.set(tb, pos);
        pos += tb.byteLength;
      }

      view.setUint32(pos, e.nameBytes.byteLength >>> 0, true);
      pos += 4;
      out.set(e.nameBytes, pos);
      pos += e.nameBytes.byteLength;

      view.setUint32(pos, e.commentBytes.byteLength >>> 0, true);
      pos += 4;
      out.set(e.commentBytes, pos);
      pos += e.commentBytes.byteLength;

      const colorCount = e.commentColors !== undefined ? e.commentColors.length : 0;
      view.setUint16(pos, colorCount, true);
      pos += 2;
      if (e.commentColors !== undefined) {
        for (let c = 0; c < colorCount; c += 1) {
          view.setInt16(pos, e.commentColors[c] ?? -1, true);
          pos += 2;
        }
      }
    }
  }

  // Trailing IEEE 802.3 CRC32
  const checksum = crc32(out, 0, totalBytes - CRC_BYTES);
  view.setUint32(totalBytes - CRC_BYTES, checksum, true);

  return out;
}

function validateStackPairKind(bottomKind: number, topKind: number): number {
  if (topKind === KIND_CODE.Lab && bottomKind === KIND_CODE.Lab) return 15;
  if (topKind === KIND_CODE.Splitter && bottomKind === KIND_CODE.Splitter) return 8;
  if (
    topKind === KIND_CODE.DepotMkI &&
    (bottomKind === KIND_CODE.DepotMkI || bottomKind === KIND_CODE.Splitter)
  ) {
    return 8;
  }
  if (
    topKind === KIND_CODE.DepotMkII &&
    (bottomKind === KIND_CODE.DepotMkII || bottomKind === KIND_CODE.BattlefieldAnalysisBase)
  ) {
    return 8;
  }
  if (topKind === KIND_CODE.StorageTank && bottomKind === KIND_CODE.StorageTank) return 8;
  if (topKind === KIND_CODE.AutomaticPiler && bottomKind === KIND_CODE.AutomaticPiler) return 64;
  if (topKind === KIND_CODE.SprayCoater && bottomKind === KIND_CODE.SprayCoater) return 64;
  // LogisticsDistributor mounts on top of an 8-layer depot stack as a 9th physical entity.
  if (
    topKind === KIND_CODE.LogisticsDistributor &&
    (bottomKind === KIND_CODE.DepotMkI || bottomKind === KIND_CODE.DepotMkII)
  ) {
    return 9;
  }
  return 0;
}

/**
 * Decodes and strictly validates an uncompressed v1 `"DSPW"` binary snapshot into an independent {@link FactoryStore}.
 * Throws `FactoryError("INVALID_BYTES")` on any corruption, truncation, trailing data, or invalid reference.
 */
export function decodeFactoryStoreV1(bytes: Uint8Array): FactoryStore {
  if (!(bytes instanceof Uint8Array)) {
    throw invalidBytes("Input must be a Uint8Array.");
  }
  if (bytes.byteLength < HEADER_BYTES + CRC_BYTES) {
    throw invalidBytes("Snapshot is truncated before header and checksum.");
  }
  if (
    bytes[0] !== MAGIC_0 ||
    bytes[1] !== MAGIC_1 ||
    bytes[2] !== MAGIC_2 ||
    bytes[3] !== MAGIC_3
  ) {
    throw invalidBytes("Invalid DSPW magic header.");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint32(4, true);
  if (version !== FORMAT_VERSION) {
    throw invalidBytes(`Unsupported snapshot version: ${version}.`);
  }
  const flags = view.getUint32(8, true);
  if ((flags & ~FLAG_HAS_HOLO_BEACONS) !== 0) {
    throw invalidBytes(`Unsupported snapshot header flags: ${flags}.`);
  }
  const hasHoloBeaconsFlag = (flags & FLAG_HAS_HOLO_BEACONS) !== 0;

  const payloadEnd = bytes.byteLength - CRC_BYTES;
  const expectedCrc = view.getUint32(payloadEnd, true);
  const actualCrc = crc32(bytes, 0, payloadEnd);
  if (expectedCrc !== actualCrc) {
    throw invalidBytes("Snapshot CRC32 checksum mismatch.");
  }

  const count = view.getUint32(12, true);
  const nextId = view.getUint32(16, true);
  const connectionCount = view.getUint32(20, true);
  const beltSignalCount = view.getUint32(24, true);
  const sorterCount = view.getUint32(28, true);
  const splitterCount = view.getUint32(32, true);
  const labCount = view.getUint32(36, true);
  const monitorCount = view.getUint32(40, true);
  const sprayCoaterCount = view.getUint32(44, true);
  const depotCount = view.getUint32(48, true);
  const tankCount = view.getUint32(52, true);
  const stationCount = view.getUint32(56, true);

  if (nextId < 1 || nextId > 0x7fffffff) {
    throw invalidBytes(`Invalid nextId in snapshot header: ${nextId}.`);
  }

  const minPayloadBytes =
    HEADER_BYTES +
    count * DENSE_BYTES_PER_BUILDING +
    connectionCount * EDGE_BYTES +
    beltSignalCount * BELT_SIGNAL_BYTES +
    sorterCount * SORTER_BYTES +
    splitterCount * SPLITTER_BYTES +
    labCount * LAB_BYTES +
    monitorCount * MONITOR_BYTES +
    sprayCoaterCount * SPRAY_COATER_BYTES +
    depotCount * DEPOT_MIN_BYTES +
    tankCount * TANK_BYTES +
    stationCount * STATION_MIN_BYTES;

  if (!Number.isSafeInteger(minPayloadBytes) || minPayloadBytes > payloadEnd) {
    throw invalidBytes("Snapshot header counts exceed available payload length.");
  }

  const denseEnd = HEADER_BYTES + count * DENSE_BYTES_PER_BUILDING;

  const store = createFactoryStoreForDecode(count, nextId, {
    edges: connectionCount,
    sorters: sorterCount,
    splitters: splitterCount,
    labs: labCount,
    monitors: monitorCount,
    sprayCoaters: sprayCoaterCount,
    depots: depotCount,
    tanks: tankCount,
    stations: stationCount,
  });

  const expYawColumnOffset = HEADER_BYTES + count * 39;
  if (count > 0) {
    if (IS_LITTLE_ENDIAN) {
      let rPos = HEADER_BYTES;
      rPos = readTypedColumn(bytes, rPos, store.buildingId, count);
      rPos = readTypedColumn(bytes, rPos, store.itemId, count);
      rPos = readTypedColumn(bytes, rPos, store.variant, count);
      rPos = readTypedColumn(bytes, rPos, store.posX, count);
      rPos = readTypedColumn(bytes, rPos, store.posY, count);
      rPos = readTypedColumn(bytes, rPos, store.posZ, count);
      rPos = readTypedColumn(bytes, rPos, store.endPosX, count);
      rPos = readTypedColumn(bytes, rPos, store.endPosY, count);
      rPos = readTypedColumn(bytes, rPos, store.endPosZ, count);
      rPos = readTypedColumn(bytes, rPos, store.yaw, count);
      rPos = readTypedColumn(bytes, rPos, store.tilt, count);
      rPos += count * 4; // expYawWire validated inline without allocating a full column buffer
      rPos = readTypedColumn(bytes, rPos, store.flags, count);
      rPos = readTypedColumn(bytes, rPos, store.recipeId, count);
      rPos = readTypedColumn(bytes, rPos, store.filterId, count);
      rPos = readTypedColumn(bytes, rPos, store.stackBottomSlot, count);
      rPos = readTypedColumn(bytes, rPos, store.stackTopSlot, count);
    } else {
      const offId = HEADER_BYTES;
      const offItem = offId + count * 4;
      const offVar = offItem + count * 2;
      const offPosX = offVar + count;
      const offPosY = offPosX + count * 4;
      const offPosZ = offPosY + count * 4;
      const offEndX = offPosZ + count * 4;
      const offEndY = offEndX + count * 4;
      const offEndZ = offEndY + count * 4;
      const offYaw = offEndZ + count * 4;
      const offTilt = offYaw + count * 4;
      const offFlags = offTilt + count * 8;
      const offRecipe = offFlags + count * 4;
      const offFilter = offRecipe + count * 2;
      const offStackBottom = offFilter + count * 2;
      const offStackTop = offStackBottom + count * 4;
      for (let slot = 0; slot < count; slot += 1) {
        store.buildingId[slot] = view.getInt32(offId + slot * 4, true);
        store.itemId[slot] = view.getUint16(offItem + slot * 2, true);
        store.variant[slot] = bytes[offVar + slot] ?? 0;
        store.posX[slot] = view.getFloat32(offPosX + slot * 4, true);
        store.posY[slot] = view.getFloat32(offPosY + slot * 4, true);
        store.posZ[slot] = view.getFloat32(offPosZ + slot * 4, true);
        store.endPosX[slot] = view.getFloat32(offEndX + slot * 4, true);
        store.endPosY[slot] = view.getFloat32(offEndY + slot * 4, true);
        store.endPosZ[slot] = view.getFloat32(offEndZ + slot * 4, true);
        store.yaw[slot] = view.getFloat32(offYaw + slot * 4, true);
        store.tilt[slot] = view.getFloat32(offTilt + slot * 4, true);
        store.flags[slot] = view.getUint32(offFlags + slot * 4, true);
        store.recipeId[slot] = view.getUint16(offRecipe + slot * 2, true);
        store.filterId[slot] = view.getUint16(offFilter + slot * 2, true);
        store.stackBottomSlot[slot] = view.getInt32(offStackBottom + slot * 4, true);
        store.stackTopSlot[slot] = view.getInt32(offStackTop + slot * 4, true);
      }
    }
  }

  let actualSorters = 0;
  let actualSplitters = 0;
  let actualLabs = 0;
  let actualMonitors = 0;
  let actualSprayCoaters = 0;
  let actualDepots = 0;
  let actualTanks = 0;
  let actualStations = 0;
  let actualHoloBeacons = 0;
  let actualProduction = 0;
  let actualPort4 = 0;
  let actualFractionators = 0;
  let actualBelts = 0;

  const expYawView =
    IS_LITTLE_ENDIAN && (bytes.byteOffset + expYawColumnOffset) % 4 === 0
      ? new Float32Array(bytes.buffer, bytes.byteOffset + expYawColumnOffset, count)
      : null;
  let hasStacks = false;

  const buildingIdCol = store.buildingId;
  const itemIdCol = store.itemId;
  const variantCol = store.variant;
  const posXCol = store.posX;
  const posYCol = store.posY;
  const posZCol = store.posZ;
  const endPosXCol = store.endPosX;
  const endPosYCol = store.endPosY;
  const endPosZCol = store.endPosZ;
  const yawCol = store.yaw;
  const tiltCol = store.tilt;
  const flagsCol = store.flags;
  const recipeIdCol = store.recipeId;
  const filterIdCol = store.filterId;
  const stackBottomCol = store.stackBottomSlot;
  const stackTopCol = store.stackTopSlot;
  const kindCol = store.kind;
  const slotGenCol = store.slotGen;
  const idToSlot = store.idToSlot;
  const denseIdLen = idToSlot.length;

  for (let slot = 0; slot < count; slot += 1) {
    const id = buildingIdCol[slot]!;
    if (id < 1 || id >= nextId) {
      throw invalidBytes(`Invalid or duplicate buildingId ${id} at slot ${slot}.`);
    }
    if (id < denseIdLen) {
      if (idToSlot[id] !== -1) {
        throw invalidBytes(`Invalid or duplicate buildingId ${id} at slot ${slot}.`);
      }
      idToSlot[id] = slot;
    } else {
      if (slotOf(store, id) >= 0) {
        throw invalidBytes(`Invalid or duplicate buildingId ${id} at slot ${slot}.`);
      }
      indexBuildingId(store, id, slot);
    }

    const itemId = itemIdCol[slot]!;
    const kindCodeVal = itemId < 4096 ? KIND_CODE_BY_ITEM_ID[itemId]! : 255;
    if (kindCodeVal === 255) {
      throw invalidBytes(`Unsupported building itemId ${itemId} at slot ${slot}.`);
    }
    const kindCode = kindCodeVal as KindCode;
    const variant = variantCol[slot]!;
    const posX = posXCol[slot]!;
    const posY = posYCol[slot]!;
    const posZ = posZCol[slot]!;
    const endPosX = endPosXCol[slot]!;
    const endPosY = endPosYCol[slot]!;
    const endPosZ = endPosZCol[slot]!;
    const yaw = yawCol[slot]!;
    const tilt = tiltCol[slot]!;
    const bFlags = flagsCol[slot]!;
    const recipeId = recipeIdCol[slot]!;
    const filterId = filterIdCol[slot]!;

    // Fast paths for the two dominant kinds (~76% of typical DSP factories: belts + sorters).
    if (kindCode === KIND_CODE.ConveyorBelt) {
      if (variant !== 0) {
        throw invalidBytes(`Non-zero variant ${variant} for non-splitter at slot ${slot}.`);
      }
      if (
        !(
          posX >= -FAST_FINITE_POS_F32 &&
          posX <= FAST_FINITE_POS_F32 &&
          posY >= -FAST_FINITE_POS_F32 &&
          posY <= FAST_FINITE_POS_F32 &&
          posZ >= -FAST_FINITE_POS_F32 &&
          posZ <= FAST_FINITE_POS_F32
        ) &&
        !isFinitePosition(posX, posY, posZ)
      ) {
        throw invalidBytes(`Non-finite building position at slot ${slot}.`);
      }
      if (endPosX !== posX || endPosY !== posY || endPosZ !== posZ) {
        throw invalidBytes(`Non-sorter endPos mismatch at slot ${slot}.`);
      }
      if (
        !(
          yaw >= -FAST_FINITE_ANGLE_F32 &&
          yaw <= FAST_FINITE_ANGLE_F32 &&
          tilt >= -FAST_FINITE_ANGLE_F32 &&
          tilt <= FAST_FINITE_ANGLE_F32
        ) &&
        (!isFiniteF32(yaw) || !isFiniteF32(tilt))
      ) {
        throw invalidBytes(`Non-finite orientation angle at slot ${slot}.`);
      }
      // v1 wire compatibility: `expYaw` equals `yaw` for ConveyorBelts and `NaN` for all other kinds.
      const beltExplicitYaw =
        expYawView !== null
          ? expYawView[slot]!
          : view.getFloat32(expYawColumnOffset + slot * 4, true);
      if (
        !Number.isNaN(beltExplicitYaw) &&
        (!isFiniteF32(beltExplicitYaw) || beltExplicitYaw !== yaw)
      ) {
        throw invalidBytes(`Invalid explicit belt yaw at slot ${slot}.`);
      }
      if (bFlags !== 0) {
        throw invalidBytes(`Unexpected flags ${bFlags} at slot ${slot}.`);
      }
      if (recipeId !== 0) {
        throw invalidBytes(`Invalid recipeId ${recipeId} for kind ConveyorBelt at slot ${slot}.`);
      }
      if (filterId !== 0) {
        throw invalidBytes(`Unexpected filterId ${filterId} on kind ConveyorBelt at slot ${slot}.`);
      }
      if (stackBottomCol[slot] !== -1 || stackTopCol[slot] !== -1) {
        hasStacks = true;
      }
      actualBelts += 1;
      kindCol[slot] = kindCode;
      slotGenCol[slot] = slot + 1;
      continue;
    }

    if (kindCode === KIND_CODE.Sorter) {
      if (variant !== 0) {
        throw invalidBytes(`Non-zero variant ${variant} for non-splitter at slot ${slot}.`);
      }
      if (
        !(
          posX >= -FAST_FINITE_POS_F32 &&
          posX <= FAST_FINITE_POS_F32 &&
          posY >= -FAST_FINITE_POS_F32 &&
          posY <= FAST_FINITE_POS_F32 &&
          posZ >= -FAST_FINITE_POS_F32 &&
          posZ <= FAST_FINITE_POS_F32
        ) &&
        !isFinitePosition(posX, posY, posZ)
      ) {
        throw invalidBytes(`Non-finite building position at slot ${slot}.`);
      }
      if (
        !(
          endPosX >= -FAST_FINITE_POS_F32 &&
          endPosX <= FAST_FINITE_POS_F32 &&
          endPosY >= -FAST_FINITE_POS_F32 &&
          endPosY <= FAST_FINITE_POS_F32 &&
          endPosZ >= -FAST_FINITE_POS_F32 &&
          endPosZ <= FAST_FINITE_POS_F32
        ) &&
        !isFinitePosition(endPosX, endPosY, endPosZ)
      ) {
        throw invalidBytes(`Non-finite building position at slot ${slot}.`);
      }
      if (yaw !== 0 || tilt !== 0) {
        throw invalidBytes(
          yaw !== 0
            ? `Sorter must have yaw 0 at slot ${slot}.`
            : `Non-belt has belt-only orientation fields at slot ${slot}.`,
        );
      }
      // v1 wire compatibility: `expYaw` equals `yaw` for ConveyorBelts and `NaN` for all other kinds.
      const beltExplicitYaw =
        expYawView !== null
          ? expYawView[slot]!
          : view.getFloat32(expYawColumnOffset + slot * 4, true);
      if (!Number.isNaN(beltExplicitYaw)) {
        throw invalidBytes(`Non-belt has belt-only orientation fields at slot ${slot}.`);
      }
      if (bFlags !== 0) {
        throw invalidBytes(`Unexpected flags ${bFlags} at slot ${slot}.`);
      }
      if (recipeId !== 0) {
        throw invalidBytes(`Invalid recipeId ${recipeId} for kind Sorter at slot ${slot}.`);
      }
      if (filterId !== 0 && !isValidItemId(filterId)) {
        throw invalidBytes(`Unknown filterId ${filterId} at slot ${slot}.`);
      }
      if (actualSorters >= sorterCount) {
        throw invalidBytes("Header sparse pool counts do not match dense building kinds.");
      }
      if (stackBottomCol[slot] !== -1 || stackTopCol[slot] !== -1) {
        hasStacks = true;
      }
      actualSorters += 1;
      kindCol[slot] = kindCode;
      slotGenCol[slot] = slot + 1;
      continue;
    }

    const spec = SPEC_BY_ITEM_ID[itemId]!;
    if (kindCode === KIND_CODE.Splitter) {
      if (variant !== 0 && variant !== 1 && variant !== 2) {
        throw invalidBytes(`Invalid splitter variant ${variant} at slot ${slot}.`);
      }
    } else if (variant !== 0) {
      throw invalidBytes(`Non-zero variant ${variant} for non-splitter at slot ${slot}.`);
    }

    if (
      !(
        posX >= -FAST_FINITE_POS_F32 &&
        posX <= FAST_FINITE_POS_F32 &&
        posY >= -FAST_FINITE_POS_F32 &&
        posY <= FAST_FINITE_POS_F32 &&
        posZ >= -FAST_FINITE_POS_F32 &&
        posZ <= FAST_FINITE_POS_F32
      ) &&
      !isFinitePosition(posX, posY, posZ)
    ) {
      throw invalidBytes(`Non-finite building position at slot ${slot}.`);
    }
    if (endPosX !== posX || endPosY !== posY || endPosZ !== posZ) {
      throw invalidBytes(`Non-sorter endPos mismatch at slot ${slot}.`);
    }

    const beltExplicitYaw =
      expYawView !== null
        ? expYawView[slot]!
        : view.getFloat32(expYawColumnOffset + slot * 4, true);
    if (
      !(
        yaw >= -FAST_FINITE_ANGLE_F32 &&
        yaw <= FAST_FINITE_ANGLE_F32 &&
        tilt >= -FAST_FINITE_ANGLE_F32 &&
        tilt <= FAST_FINITE_ANGLE_F32
      ) &&
      (!isFiniteF32(yaw) || !isFiniteF32(tilt))
    ) {
      throw invalidBytes(`Non-finite orientation angle at slot ${slot}.`);
    }
    if (tilt !== 0 || !Number.isNaN(beltExplicitYaw)) {
      throw invalidBytes(`Non-belt has belt-only orientation fields at slot ${slot}.`);
    }

    if (recipeId !== 0 && !isValidRecipeForKind(kindCode, recipeId)) {
      throw invalidBytes(`Invalid recipeId ${recipeId} for kind ${spec.kind} at slot ${slot}.`);
    }
    if (filterId !== 0) {
      if (
        kindCode !== KIND_CODE.Splitter &&
        kindCode !== KIND_CODE.TrafficMonitor &&
        kindCode !== KIND_CODE.LogisticsDistributor
      ) {
        throw invalidBytes(`Unexpected filterId ${filterId} on kind ${spec.kind} at slot ${slot}.`);
      }
      if (!isValidItemId(filterId)) {
        throw invalidBytes(`Unknown filterId ${filterId} at slot ${slot}.`);
      }
    }

    // Validate per-kind flags
    if (
      kindCode === KIND_CODE.AssemblingMachine ||
      kindCode === KIND_CODE.Smelter ||
      kindCode === KIND_CODE.ChemicalPlant ||
      kindCode === KIND_CODE.OilRefinery ||
      kindCode === KIND_CODE.MiniatureParticleCollider
    ) {
      if ((bFlags & ~BUILDING_FLAGS.FORCE_ACCELERATION) !== 0) {
        throw invalidBytes(`Invalid production flags at slot ${slot}.`);
      }
      const forceAcc = (bFlags & BUILDING_FLAGS.FORCE_ACCELERATION) !== 0;
      if (forceAcc && (recipeId === 0 || !RECIPES[recipeId as RecipeId]?.productive)) {
        throw invalidBytes(`forceAcceleration requires a productive recipe at slot ${slot}.`);
      }
    } else if (kindCode === KIND_CODE.Lab) {
      if ((bFlags & ~(BUILDING_FLAGS.FORCE_ACCELERATION | BUILDING_FLAGS.RESEARCH_MODE)) !== 0) {
        throw invalidBytes(`Invalid lab flags at slot ${slot}.`);
      }
      const researchMode = (bFlags & BUILDING_FLAGS.RESEARCH_MODE) !== 0;
      const forceAcc = (bFlags & BUILDING_FLAGS.FORCE_ACCELERATION) !== 0;
      if (researchMode && (recipeId !== 0 || forceAcc)) {
        throw invalidBytes(
          `Research-mode lab cannot have recipe or forceAcceleration at slot ${slot}.`,
        );
      }
      if (forceAcc && (recipeId === 0 || !RECIPES[recipeId as RecipeId]?.productive)) {
        throw invalidBytes(`Lab forceAcceleration requires a productive recipe at slot ${slot}.`);
      }
    } else if (kindCode === KIND_CODE.StorageTank) {
      if (
        (bFlags & ~(BUILDING_FLAGS.TANK_INPUT_ENABLED | BUILDING_FLAGS.TANK_OUTPUT_ENABLED)) !==
        0
      ) {
        throw invalidBytes(`Invalid tank flags at slot ${slot}.`);
      }
    } else if (kindCode === KIND_CODE.RayReceiver) {
      if ((bFlags & ~BUILDING_FLAGS.RAY_RECEIVER_PHOTON) !== 0) {
        throw invalidBytes(`Invalid ray receiver flags at slot ${slot}.`);
      }
    } else if (kindCode === KIND_CODE.EnergyExchanger) {
      const validMask = BUILDING_FLAGS.EXCHANGER_CHARGE | BUILDING_FLAGS.EXCHANGER_DISCHARGE;
      if ((bFlags & ~validMask) !== 0 || (bFlags & validMask) === validMask) {
        throw invalidBytes(`Invalid energy exchanger flags at slot ${slot}.`);
      }
    } else if (
      kindCode === KIND_CODE.ArtificialStar ||
      kindCode === KIND_CODE.VerticalLaunchingSilo
    ) {
      if ((bFlags & ~BUILDING_FLAGS.SANDBOX_BOOST) !== 0) {
        throw invalidBytes(`Invalid sandbox boost flags at slot ${slot}.`);
      }
    } else if (kindCode === KIND_CODE.EMRailEjector) {
      const validMask =
        BUILDING_FLAGS.SANDBOX_BOOST |
        BUILDING_FLAGS.AUTO_ORBIT |
        BUILDING_FLAGS.EJECTOR_ORBIT_MASK;
      const orbitId =
        (bFlags & BUILDING_FLAGS.EJECTOR_ORBIT_MASK) >>> BUILDING_FLAGS.EJECTOR_ORBIT_SHIFT;
      if ((bFlags & ~validMask) !== 0 || orbitId > 20) {
        throw invalidBytes(`Invalid EM-Rail Ejector flags at slot ${slot}.`);
      }
    } else if (kindCode === KIND_CODE.LogisticsDistributor) {
      const playerMode = bFlags & BUILDING_FLAGS.DIST_PLAYER_MODE_MASK;
      const distMode = (bFlags & BUILDING_FLAGS.DIST_MODE_MASK) >>> BUILDING_FLAGS.DIST_MODE_SHIFT;
      const recycleAll = (bFlags & BUILDING_FLAGS.DIST_RECYCLE_ALL) !== 0;
      const watts = bFlags >>> BUILDING_FLAGS.DIST_POWER_WATTS_SHIFT;
      if (
        distMode > 2 ||
        watts < 900_000 ||
        watts > 9_000_000 ||
        (recycleAll && (playerMode !== 1 || distMode !== 0))
      ) {
        throw invalidBytes(`Invalid logistics distributor flags at slot ${slot}.`);
      }
    } else if (isTurretKindCode(kindCode)) {
      const validMask =
        BUILDING_FLAGS.TURRET_VS_MASK |
        BUILDING_FLAGS.TURRET_GROUP_MASK |
        BUILDING_FLAGS.TURRET_PHASE_MASK;
      const vs = bFlags & BUILDING_FLAGS.TURRET_VS_MASK;
      const group =
        (bFlags & BUILDING_FLAGS.TURRET_GROUP_MASK) >>> BUILDING_FLAGS.TURRET_GROUP_SHIFT;
      const phase =
        (bFlags & BUILDING_FLAGS.TURRET_PHASE_MASK) >>> BUILDING_FLAGS.TURRET_PHASE_SHIFT;
      const maxPhase = kindCode === KIND_CODE.JammerTower ? 300 : 0;
      if (
        (bFlags & ~validMask) !== 0 ||
        group > 5 ||
        (vs & ~spec.turretVSCaps) !== 0 ||
        phase > maxPhase
      ) {
        throw invalidBytes(`Invalid turret flags at slot ${slot}.`);
      }
    } else if (kindCode === KIND_CODE.BattlefieldAnalysisBase) {
      const priority =
        (bFlags & BUILDING_FLAGS.BB_DRONE_PRIORITY_MASK) >>> BUILDING_FLAGS.BB_DRONE_PRIORITY_SHIFT;
      const watts = bFlags >>> BUILDING_FLAGS.BB_POWER_WATTS_SHIFT;
      if (priority > 2 || watts < 1_200_000 || watts > 12_000_000) {
        throw invalidBytes(`Invalid battlefield analysis base flags at slot ${slot}.`);
      }
    } else if (bFlags !== 0) {
      throw invalidBytes(`Unexpected flags ${bFlags} at slot ${slot}.`);
    }

    switch (kindCode) {
      case KIND_CODE.Splitter:
        if (actualSplitters >= splitterCount) {
          throw invalidBytes("Header sparse pool counts do not match dense building kinds.");
        }
        actualSplitters += 1;
        break;
      case KIND_CODE.Lab:
        if (actualLabs >= labCount) {
          throw invalidBytes("Header sparse pool counts do not match dense building kinds.");
        }
        actualLabs += 1;
        break;
      case KIND_CODE.TrafficMonitor:
        if (actualMonitors >= monitorCount) {
          throw invalidBytes("Header sparse pool counts do not match dense building kinds.");
        }
        actualMonitors += 1;
        break;
      case KIND_CODE.SprayCoater:
        if (actualSprayCoaters >= sprayCoaterCount) {
          throw invalidBytes("Header sparse pool counts do not match dense building kinds.");
        }
        actualSprayCoaters += 1;
        break;
      case KIND_CODE.DepotMkI:
      case KIND_CODE.DepotMkII:
      case KIND_CODE.BattlefieldAnalysisBase:
        if (actualDepots >= depotCount) {
          throw invalidBytes("Header sparse pool counts do not match dense building kinds.");
        }
        actualDepots += 1;
        break;
      case KIND_CODE.StorageTank:
        if (actualTanks >= tankCount) {
          throw invalidBytes("Header sparse pool counts do not match dense building kinds.");
        }
        actualTanks += 1;
        break;
      case KIND_CODE.PlanetaryLogisticsStation:
      case KIND_CODE.InterstellarLogisticsStation:
      case KIND_CODE.AdvancedMiningMachine:
        if (actualStations >= stationCount) {
          throw invalidBytes("Header sparse pool counts do not match dense building kinds.");
        }
        actualStations += 1;
        break;
      case KIND_CODE.HoloBeacon:
        actualHoloBeacons += 1;
        break;
      case KIND_CODE.RayReceiver:
      case KIND_CODE.EnergyExchanger:
      case KIND_CODE.MiningMachine:
      case KIND_CODE.WaterPump:
      case KIND_CODE.OilExtractor:
      case KIND_CODE.AutomaticPiler:
        actualPort4 += 1;
        break;
      case KIND_CODE.Fractionator:
        actualFractionators += 1;
        break;
      case KIND_CODE.AssemblingMachine:
      case KIND_CODE.Smelter:
      case KIND_CODE.ChemicalPlant:
      case KIND_CODE.OilRefinery:
      case KIND_CODE.MiniatureParticleCollider:
      case KIND_CODE.ThermalPowerPlant:
      case KIND_CODE.ArtificialStar:
      case KIND_CODE.MiniFusionPowerPlant:
      case KIND_CODE.EMRailEjector:
      case KIND_CODE.VerticalLaunchingSilo:
        actualProduction += 1;
        break;
    }

    if (stackBottomCol[slot] !== -1 || stackTopCol[slot] !== -1) {
      hasStacks = true;
    }
    kindCol[slot] = kindCode;
    slotGenCol[slot] = slot + 1;
  }
  store.nextGen = (count + 1) >>> 0 || 1;

  if (
    actualSorters !== sorterCount ||
    actualSplitters !== splitterCount ||
    actualLabs !== labCount ||
    actualMonitors !== monitorCount ||
    actualSprayCoaters !== sprayCoaterCount ||
    actualDepots !== depotCount ||
    actualTanks !== tankCount ||
    actualStations !== stationCount ||
    beltSignalCount > actualBelts ||
    actualHoloBeacons > 0 !== hasHoloBeaconsFlag
  ) {
    throw invalidBytes("Header sparse pool counts do not match dense building kinds.");
  }

  reserveRemainingDecodedPools(store, {
    production: actualProduction,
    port4: actualPort4,
    fractionators: actualFractionators,
    holoBeacons: actualHoloBeacons,
  });
  for (let slot = 0; slot < count; slot += 1) {
    const k = store.kind[slot] as KindCode;
    if (k !== KIND_CODE.ConveyorBelt) {
      allocDecodedSparseEntry(store, slot, k);
    }
  }

  // Each edge touches at most 2 belts plus up to 1 belt per signal record, bounding initial `beltPool` capacity.
  if (connectionCount > 0 || beltSignalCount > 0) {
    reserveBeltPoolCapacity(store, Math.min(actualBelts, connectionCount * 2 + beltSignalCount));
  }

  // Validate stack links (skip allocations & 3 passes when no slot participates in a stack)
  if (hasStacks) {
    for (let slot = 0; slot < count; slot += 1) {
      const bottom = store.stackBottomSlot[slot] ?? -1;
      const top = store.stackTopSlot[slot] ?? -1;
      if (bottom < -1 || bottom >= count || bottom === slot) {
        throw invalidBytes(`Invalid stackBottomSlot ${bottom} at slot ${slot}.`);
      }
      if (top < -1 || top >= count || top === slot) {
        throw invalidBytes(`Invalid stackTopSlot ${top} at slot ${slot}.`);
      }
    }

    const stackVisited = new Uint8Array(count);
    for (let slot = 0; slot < count; slot += 1) {
      const bottom = store.stackBottomSlot[slot] ?? -1;
      const top = store.stackTopSlot[slot] ?? -1;
      if (bottom >= 0 && store.stackTopSlot[bottom] !== slot) {
        throw invalidBytes(`Asymmetric stackBottomSlot link at slot ${slot}.`);
      }
      if (top >= 0 && store.stackBottomSlot[top] !== slot) {
        throw invalidBytes(`Asymmetric stackTopSlot link at slot ${slot}.`);
      }
      if (bottom < 0) {
        let cur = slot;
        let height = 0;
        const rootRecipe = store.recipeId[slot] ?? 0;
        const rootFlags = store.flags[slot] ?? 0;
        while (cur >= 0) {
          if (stackVisited[cur] !== 0) {
            throw invalidBytes("Cycle detected in building stack.");
          }
          stackVisited[cur] = 1;
          height += 1;
          const nextTop = store.stackTopSlot[cur] ?? -1;
          if (nextTop >= 0) {
            const maxH = validateStackPairKind(store.kind[cur] ?? 0, store.kind[nextTop] ?? 0);
            if (maxH === 0) {
              throw invalidBytes("Incompatible stacked building kinds.");
            }
            if (height >= maxH) {
              throw invalidBytes(`Stack height exceeds maximum of ${maxH} layers.`);
            }
            if ((store.kind[cur] ?? 0) === KIND_CODE.Lab) {
              if (store.recipeId[nextTop] !== rootRecipe || store.flags[nextTop] !== rootFlags) {
                throw invalidBytes("Conflicting settings across stacked lab layers.");
              }
            }
          }
          cur = nextTop;
        }
      }
    }
    // Second pass catches isolated stack cycles with no root (`bottom < 0`).
    for (let slot = 0; slot < count; slot += 1) {
      if (stackVisited[slot] === 0) {
        throw invalidBytes("Detached cycle detected in building stack.");
      }
    }
  }

  let pos = denseEnd;

  // Read and attach explicit connections
  if (pos + connectionCount * EDGE_BYTES > payloadEnd) {
    throw invalidBytes("Snapshot truncated in connections section.");
  }
  try {
    for (let e = 0; e < connectionCount; e += 1) {
      const edgeKind = bytes[pos]!;
      const fromIndex = bytes[pos + 1]!;
      const toIndex = bytes[pos + 2]!;
      const offset = view.getInt8(pos + 3);
      const fromSlot = view.getUint32(pos + 4, true);
      const toSlot = view.getUint32(pos + 8, true);
      pos += EDGE_BYTES;

      if (edgeKind > 6 || fromSlot >= count || toSlot >= count) {
        throw invalidBytes("Invalid connection edge record.");
      }
      if (edgeKind === 0) {
        if (fromIndex !== 0 || toIndex < 1 || toIndex > 3 || offset !== 0) {
          throw invalidBytes("Invalid connection edge endpoint index or offset.");
        }
        connectDecodedEdge(store, 0, fromSlot, fromIndex, toSlot, toIndex, 0, toIndex);
        continue;
      }
      if (
        (edgeKind === 1 && (fromIndex < 4 || fromIndex > 11 || toIndex !== 1)) ||
        (edgeKind === 2 && (fromIndex !== 0 || toIndex < 4 || toIndex > 11)) ||
        (edgeKind === 3 && (toIndex !== 1 || offset !== 0)) ||
        (edgeKind === 4 && (fromIndex !== 0 || offset !== 0)) ||
        (edgeKind === 5 && (fromIndex !== 0 || offset !== 0)) ||
        (edgeKind === 6 && (toIndex !== 1 || offset !== 0))
      ) {
        throw invalidBytes("Invalid connection edge endpoint index or offset.");
      }
      const preferred = edgeKind === 2 ? toIndex : edgeKind === 1 ? fromIndex : undefined;
      connectDecodedEdge(
        store,
        edgeKind as EdgeKind,
        fromSlot,
        fromIndex,
        toSlot,
        toIndex,
        offset,
        preferred,
      );
    }
  } catch (err) {
    if (err instanceof FactoryError) {
      throw invalidBytes(err.message);
    }
    throw err;
  }

  const seenSlots = new Uint8Array(count);

  // Read belt signals
  if (pos + beltSignalCount * BELT_SIGNAL_BYTES > payloadEnd) {
    throw invalidBytes("Snapshot truncated in belt signals section.");
  }
  const beltPool = store.beltPool;
  for (let i = 0; i < beltSignalCount; i += 1) {
    const slot = view.getUint32(pos, true);
    const iconId = view.getUint16(pos + 4, true);
    const num = view.getFloat32(pos + 6, true);
    pos += BELT_SIGNAL_BYTES;

    if (
      slot >= count ||
      (store.kind[slot] ?? 0) !== KIND_CODE.ConveyorBelt ||
      seenSlots[slot] !== 0 ||
      iconId === 0 ||
      !isValidSignalIconId(iconId) ||
      !isFiniteF32(num)
    ) {
      throw invalidBytes("Invalid belt signal record.");
    }
    seenSlots[slot] = 1;
    let bIdx = store.sparseIndex[slot] ?? -1;
    if (bIdx < 0) {
      if (beltPool.count < beltPool.capacity) {
        bIdx = beltPool.count++;
        beltPool.ownerSlot[bIdx] = slot;
        store.sparseIndex[slot] = bIdx;
      } else {
        bIdx = ensureBeltPoolEntry(store, slot);
      }
    }
    beltPool.signalIconId[bIdx] = iconId;
    beltPool.signalNumber[bIdx] = num;
  }

  // Read sorters
  if (pos + sorterCount * SORTER_BYTES > payloadEnd) {
    throw invalidBytes("Snapshot truncated in sorters section.");
  }
  for (let i = 0; i < sorterCount; i += 1) {
    const slot = view.getUint32(pos, true);
    const inX = view.getFloat32(pos + 4, true);
    const inY = view.getFloat32(pos + 8, true);
    const inZ = view.getFloat32(pos + 12, true);
    const inW = view.getFloat32(pos + 16, true);
    const outX = view.getFloat32(pos + 20, true);
    const outY = view.getFloat32(pos + 24, true);
    const outZ = view.getFloat32(pos + 28, true);
    const outW = view.getFloat32(pos + 32, true);
    const span = bytes[pos + 36] ?? 0;
    pos += SORTER_BYTES;

    if (
      slot >= count ||
      (store.kind[slot] ?? 0) !== KIND_CODE.Sorter ||
      seenSlots[slot] !== 0 ||
      span > 4
    ) {
      throw invalidBytes("Invalid sorter record.");
    }
    seenSlots[slot] = 1;
    const sIdx = store.sparseIndex[slot] ?? -1;
    const sp = store.sorterPool;
    if (
      !validateQuatToPool(inX, inY, inZ, inW, sp.inRotX, sp.inRotY, sp.inRotZ, sp.inRotW, sIdx) ||
      !validateQuatToPool(
        outX,
        outY,
        outZ,
        outW,
        sp.outRotX,
        sp.outRotY,
        sp.outRotZ,
        sp.outRotW,
        sIdx,
      )
    ) {
      throw invalidBytes("Invalid sorter rotation quaternion.");
    }
    sp.nativeSpan[sIdx] = span;
  }

  // Read splitters
  if (pos + splitterCount * SPLITTER_BYTES > payloadEnd) {
    throw invalidBytes("Snapshot truncated in splitters section.");
  }
  for (let i = 0; i < splitterCount; i += 1) {
    const slot = view.getUint32(pos, true);
    const pIn = view.getInt8(pos + 4);
    const pOut = view.getInt8(pos + 5);
    const presets = bytes[pos + 6] ?? 0;
    const reserved = bytes[pos + 7] ?? 0;
    const presetFilter = view.getUint16(pos + 8, true);
    pos += SPLITTER_BYTES;

    if (
      slot >= count ||
      (store.kind[slot] ?? 0) !== KIND_CODE.Splitter ||
      seenSlots[slot] !== 0 ||
      reserved !== 0 ||
      presets >= 16 ||
      pIn < -1 ||
      pIn > 3 ||
      pOut < -1 ||
      pOut > 3
    ) {
      throw invalidBytes("Invalid splitter record.");
    }
    seenSlots[slot] = 1;
    if (presetFilter !== 0 && !isValidItemId(presetFilter)) {
      throw invalidBytes("Invalid splitter preset filter itemId.");
    }
    const sIdx = store.sparseIndex[slot] ?? -1;
    const spp = store.splitterPool;
    if (pIn >= 0 && spp.portDirs[sIdx * 4 + pIn] !== PORT_DIR.Input) {
      throw invalidBytes("Splitter priorityInput refers to a port without an input connection.");
    }
    if (pOut >= 0 && spp.portDirs[sIdx * 4 + pOut] !== PORT_DIR.Output) {
      throw invalidBytes("Splitter priorityOutput refers to a port without an output connection.");
    }
    if (pOut < 0 && (store.filterId[slot] ?? 0) !== 0) {
      throw invalidBytes("Splitter priorityFilterId set without a priorityOutput.");
    }
    spp.priorityInputPort[sIdx] = pIn;
    spp.priorityOutputPort[sIdx] = pOut;
    spp.priorityPresets[sIdx] = presets;
    spp.priorityFilterPresetId[sIdx] = presetFilter;
  }

  // Read labs
  if (pos + labCount * LAB_BYTES > payloadEnd) {
    throw invalidBytes("Snapshot truncated in labs section.");
  }
  for (let i = 0; i < labCount; i += 1) {
    const slot = view.getUint32(pos, true);
    pos += LAB_BYTES;
    if (slot >= count || (store.kind[slot] ?? 0) !== KIND_CODE.Lab || seenSlots[slot] !== 0) {
      throw invalidBytes("Invalid lab record.");
    }
    seenSlots[slot] = 1;
  }

  // Read traffic monitors
  if (pos + monitorCount * MONITOR_BYTES > payloadEnd) {
    throw invalidBytes("Snapshot truncated in traffic monitors section.");
  }
  for (let i = 0; i < monitorCount; i += 1) {
    const slot = view.getUint32(pos, true);
    const targetBeltSlot = view.getInt32(pos + 4, true);
    const offset = view.getInt8(pos + 8);
    const comparison = bytes[pos + 9] ?? 0;
    const warningTrigger = bytes[pos + 10] ?? 0;
    const speakerTrigger = bytes[pos + 11] ?? 0;
    const passColor = bytes[pos + 12] ?? 0;
    const failColor = bytes[pos + 13] ?? 0;
    const toneId = bytes[pos + 14] ?? 0;
    const volume = bytes[pos + 15] ?? 0;
    const soundPitch = bytes[pos + 16] ?? 0;
    const repeatSound = bytes[pos + 17] ?? 0;
    const sandboxMode = bytes[pos + 18] ?? 0;
    const reserved = bytes[pos + 19] ?? 0;
    const periodTicks = view.getUint16(pos + 20, true);
    const warningIconId = view.getUint16(pos + 22, true);
    const innerFalloff = view.getUint16(pos + 24, true);
    const outerFalloff = view.getUint16(pos + 26, true);
    const digitalSignalChannel = view.getUint16(pos + 28, true);
    const targetCargoBytes = view.getInt32(pos + 30, true);
    const soundLength = view.getInt32(pos + 34, true);
    pos += MONITOR_BYTES;

    if (
      slot >= count ||
      (store.kind[slot] ?? 0) !== KIND_CODE.TrafficMonitor ||
      seenSlots[slot] !== 0 ||
      reserved !== 0 ||
      targetBeltSlot < -1 ||
      targetBeltSlot >= count ||
      (targetBeltSlot >= 0 && (store.kind[targetBeltSlot] ?? 0) !== KIND_CODE.ConveyorBelt) ||
      offset < -5 ||
      offset > 5 ||
      comparison > 5 ||
      warningTrigger > 6 ||
      speakerTrigger > 6 ||
      !isValidToneId(toneId) ||
      volume > 100 ||
      soundPitch < 1 ||
      soundPitch > 109 ||
      repeatSound > 1 ||
      sandboxMode > 2 ||
      periodTicks < MIN_PERIOD_TICKS ||
      periodTicks > MAX_PERIOD_TICKS ||
      (warningIconId !== 0 && !isValidSignalIconId(warningIconId)) ||
      outerFalloff > MAX_FALLOFF_TENTHS ||
      innerFalloff > outerFalloff ||
      digitalSignalChannel > 999 ||
      targetCargoBytes < 0 ||
      targetCargoBytes > MAX_MONITOR_CARGO_BYTES ||
      soundLength < 0
    ) {
      throw invalidBytes("Invalid traffic monitor record.");
    }
    seenSlots[slot] = 1;
    const mIdx = store.sparseIndex[slot] ?? -1;
    const mp = store.monitorPool;
    mp.offset[mIdx] = offset;
    mp.comparison[mIdx] = comparison;
    mp.warningTrigger[mIdx] = warningTrigger;
    mp.speakerTrigger[mIdx] = speakerTrigger;
    mp.passColor[mIdx] = passColor;
    mp.failColor[mIdx] = failColor;
    mp.toneId[mIdx] = toneId;
    mp.volume[mIdx] = volume;
    mp.soundPitch[mIdx] = soundPitch;
    mp.repeatSound[mIdx] = repeatSound;
    mp.sandboxMode[mIdx] = sandboxMode;
    mp.periodTicks[mIdx] = periodTicks;
    mp.warningIconId[mIdx] = warningIconId;
    mp.innerFalloff[mIdx] = innerFalloff;
    mp.outerFalloff[mIdx] = outerFalloff;
    mp.digitalSignalChannel[mIdx] = digitalSignalChannel;
    mp.targetCargoBytes[mIdx] = targetCargoBytes;
    mp.soundLength[mIdx] = soundLength;
  }

  // Read spray coaters
  if (pos + sprayCoaterCount * SPRAY_COATER_BYTES > payloadEnd) {
    throw invalidBytes("Snapshot truncated in spray coaters section.");
  }
  for (let i = 0; i < sprayCoaterCount; i += 1) {
    const slot = view.getUint32(pos, true);
    const cargoBeltSlot = view.getInt32(pos + 4, true);
    const proliferatorBeltSlot = view.getInt32(pos + 8, true);
    pos += SPRAY_COATER_BYTES;

    if (
      slot >= count ||
      (store.kind[slot] ?? 0) !== KIND_CODE.SprayCoater ||
      seenSlots[slot] !== 0 ||
      cargoBeltSlot < -1 ||
      cargoBeltSlot >= count ||
      (cargoBeltSlot >= 0 && (store.kind[cargoBeltSlot] ?? 0) !== KIND_CODE.ConveyorBelt) ||
      proliferatorBeltSlot < -1 ||
      proliferatorBeltSlot >= count ||
      (proliferatorBeltSlot >= 0 &&
        (store.kind[proliferatorBeltSlot] ?? 0) !== KIND_CODE.ConveyorBelt)
    ) {
      throw invalidBytes("Invalid spray coater record.");
    }
    seenSlots[slot] = 1;
  }

  // Read depots
  for (let i = 0; i < depotCount; i += 1) {
    if (pos + 6 > payloadEnd) {
      throw invalidBytes("Snapshot truncated in depots section.");
    }
    const slot = view.getUint32(pos, true);
    const bannedCount = bytes[pos + 4] ?? 0;
    const cellCount = bytes[pos + 5] ?? 0;
    pos += 6;

    if (slot >= count || seenSlots[slot] !== 0) {
      throw invalidBytes("Invalid depot slot in snapshot.");
    }
    const kindCode = store.kind[slot] ?? 0;
    const isBattleBase = kindCode === KIND_CODE.BattlefieldAnalysisBase;
    const expectedCells =
      kindCode === KIND_CODE.DepotMkI
        ? 30
        : kindCode === KIND_CODE.DepotMkII || isBattleBase
          ? 60
          : 0;
    if (expectedCells === 0 || cellCount !== expectedCells || bannedCount > cellCount) {
      throw invalidBytes("Invalid depot capacity or bannedCount in snapshot.");
    }
    if (pos + cellCount * 2 + (isBattleBase ? 4 : 0) > payloadEnd) {
      throw invalidBytes("Snapshot truncated in depot cell filters.");
    }
    seenSlots[slot] = 1;
    const dIdx = store.sparseIndex[slot] ?? -1;
    store.depotPool.bannedCount[dIdx] = bannedCount;
    const base60 = dIdx * 60;
    for (let c = 0; c < cellCount; c += 1) {
      const fId = view.getUint16(pos, true);
      pos += 2;
      if (fId !== 0 && !isValidItemId(fId)) {
        throw invalidBytes(`Invalid depot cell filter itemId ${fId}.`);
      }
      store.depotPool.cellFilters[base60 + c] = fId;
    }
    if (isBattleBase) {
      const mask = view.getUint32(pos, true);
      pos += 4;
      if ((mask & ~0xffffff) !== 0) {
        throw invalidBytes("Invalid battlefield analysis base combat drone mask in snapshot.");
      }
      store.depotPool.combatDroneMask[dIdx] = mask;
    }
  }

  // Read storage tanks
  if (pos + tankCount * TANK_BYTES > payloadEnd) {
    throw invalidBytes("Snapshot truncated in storage tanks section.");
  }
  for (let i = 0; i < tankCount; i += 1) {
    const slot = view.getUint32(pos, true);
    pos += TANK_BYTES;
    if (
      slot >= count ||
      (store.kind[slot] ?? 0) !== KIND_CODE.StorageTank ||
      seenSlots[slot] !== 0
    ) {
      throw invalidBytes("Invalid storage tank record.");
    }
    seenSlots[slot] = 1;
  }

  // Read logistics stations
  for (let i = 0; i < stationCount; i += 1) {
    if (pos + STATION_HEADER_BYTES > payloadEnd) {
      throw invalidBytes("Snapshot truncated in logistics stations section.");
    }
    const slot = view.getUint32(pos, true);
    const storageCount = bytes[pos + 4] ?? 0;
    const outputStackSize = bytes[pos + 5] ?? 0;
    const minDroneLoad = bytes[pos + 6] ?? 0;
    const minVesselLoad = bytes[pos + 7] ?? 0;
    const boolFlags = bytes[pos + 8] ?? 0;
    const res0 = bytes[pos + 9] ?? 0;
    const miningSpeed = view.getUint16(pos + 10, true);
    const maxChargePower = view.getFloat32(pos + 12, true);
    const droneRange = view.getFloat32(pos + 16, true);
    const vesselRange = view.getFloat32(pos + 20, true);
    const warpDistance = view.getFloat32(pos + 24, true);

    if (slot >= count || seenSlots[slot] !== 0 || res0 !== 0) {
      throw invalidBytes("Invalid logistics station header in snapshot.");
    }
    const kindCode = store.kind[slot] ?? 0;
    const isInterstellar = kindCode === KIND_CODE.InterstellarLogisticsStation;
    const isPlanetary = kindCode === KIND_CODE.PlanetaryLogisticsStation;
    const isAdvancedMiner = kindCode === KIND_CODE.AdvancedMiningMachine;
    if (!isInterstellar && !isPlanetary && !isAdvancedMiner) {
      throw invalidBytes("Logistics station record refers to a non-station slot.");
    }
    const expectedStorageCount = isAdvancedMiner ? 1 : isInterstellar ? 5 : 4;
    if (isAdvancedMiner) {
      if (
        storageCount !== expectedStorageCount ||
        outputStackSize > 4 ||
        miningSpeed < 100 ||
        miningSpeed > 300 ||
        minDroneLoad !== 0 ||
        minVesselLoad !== 0 ||
        boolFlags !== 0 ||
        maxChargePower !== 0 ||
        droneRange !== 0 ||
        vesselRange !== 0 ||
        warpDistance !== 0
      ) {
        throw invalidBytes("Invalid advanced mining machine settings in snapshot.");
      }
    } else if (
      storageCount !== expectedStorageCount ||
      outputStackSize > 4 ||
      miningSpeed !== 0 ||
      minDroneLoad < 1 ||
      minDroneLoad > 100 ||
      minVesselLoad < 1 ||
      minVesselLoad > 100 ||
      (boolFlags & ~0b1111) !== 0 ||
      !isFiniteF32(maxChargePower) ||
      maxChargePower < (isInterstellar ? 30 : 6) ||
      maxChargePower > (isInterstellar ? 300 : 60) ||
      !isFiniteF32(droneRange) ||
      droneRange < 1 ||
      droneRange > 180 ||
      !isFiniteF32(vesselRange) ||
      (vesselRange !== 0 && (vesselRange < 1 || vesselRange > 60)) ||
      !isFiniteF32(warpDistance) ||
      warpDistance < Math.fround(0.2) ||
      warpDistance > 60
    ) {
      throw invalidBytes("Invalid logistics station settings in snapshot.");
    }
    if (pos + STATION_HEADER_BYTES + storageCount * STATION_STORE_ENTRY_BYTES > payloadEnd) {
      throw invalidBytes("Snapshot truncated in logistics station storage entries.");
    }

    seenSlots[slot] = 1;
    const stIdx = store.sparseIndex[slot] ?? -1;
    const stp = store.stationPool;
    stp.outputStackSize[stIdx] = outputStackSize;
    stp.miningSpeed[stIdx] = miningSpeed;
    stp.minDroneLoad[stIdx] = minDroneLoad;
    stp.minVesselLoad[stIdx] = minVesselLoad;
    stp.droneAutoReplenish[stIdx] = (boolFlags & (1 << 0)) !== 0 ? 1 : 0;
    stp.includeOrbitalCollector[stIdx] = (boolFlags & (1 << 1)) !== 0 ? 1 : 0;
    stp.warperRequired[stIdx] = (boolFlags & (1 << 2)) !== 0 ? 1 : 0;
    stp.vesselAutoReplenish[stIdx] = (boolFlags & (1 << 3)) !== 0 ? 1 : 0;
    stp.maxChargePower[stIdx] = maxChargePower;
    stp.droneRange[stIdx] = droneRange;
    stp.vesselRange[stIdx] = vesselRange;
    stp.warpDistance[stIdx] = warpDistance;

    // ILS `maxBinding = 5` includes the dedicated Space Warper slot (`0..4` normal, `5` warper).
    const maxBinding = isAdvancedMiner ? -1 : isInterstellar ? 5 : 3;
    const base12 = stIdx * STATION_PORT_STRIDE;
    for (let p = 0; p < STATION_PORT_STRIDE; p += 1) {
      const binding = view.getInt8(pos + 28 + p);
      if (binding < -1 || binding > maxBinding) {
        throw invalidBytes(`Invalid station port binding ${binding} at port ${p}.`);
      }
      if (binding >= 0 && (stp.portDirs[base12 + p] ?? PORT_DIR.None) === PORT_DIR.Input) {
        throw invalidBytes(`Station port binding at port ${p} cannot be set on an input port.`);
      }
      stp.portBindings[base12 + p] = binding;
    }
    pos += STATION_HEADER_BYTES;

    const base5 = stIdx * STATION_STORAGE_STRIDE;
    const maxCap = isInterstellar ? 20000 : 10000;
    const seenItems = new Set<number>();
    for (let s = 0; s < storageCount; s += 1) {
      const itemId = view.getUint16(pos, true);
      const localMode = bytes[pos + 2] ?? 0;
      const remoteMode = bytes[pos + 3] ?? 0;
      const sandboxMode = bytes[pos + 4] ?? 0;
      const sr0 = bytes[pos + 5] ?? 0;
      const sr1 = bytes[pos + 6] ?? 0;
      const sr2 = bytes[pos + 7] ?? 0;
      const maxCount = view.getInt32(pos + 8, true);
      const sandboxProlif = view.getFloat32(pos + 12, true);
      pos += STATION_STORE_ENTRY_BYTES;

      if (
        sr0 !== 0 ||
        sr1 !== 0 ||
        sr2 !== 0 ||
        localMode > 2 ||
        remoteMode > 2 ||
        sandboxMode > 3 ||
        !isFiniteF32(sandboxProlif) ||
        sandboxProlif < 0 ||
        sandboxProlif > 4
      ) {
        throw invalidBytes(`Invalid station storage entry ${s}.`);
      }
      if (isAdvancedMiner) {
        if (
          itemId !== 0 ||
          localMode > 1 ||
          remoteMode !== 0 ||
          maxCount < 0 ||
          maxCount > 10000 ||
          (sandboxMode !== 1 && sandboxMode !== 2 && sandboxProlif !== 0)
        ) {
          throw invalidBytes(`Invalid advanced mining machine storage entry ${s}.`);
        }
      } else if (itemId === 0) {
        if (
          maxCount !== 0 ||
          localMode !== 0 ||
          remoteMode !== 0 ||
          sandboxMode !== 0 ||
          sandboxProlif !== 0
        ) {
          throw invalidBytes(`Empty station storage entry ${s} has non-zero configuration.`);
        }
      } else {
        if (!isValidItemId(itemId) || seenItems.has(itemId)) {
          throw invalidBytes(`Invalid or duplicate station storage itemId ${itemId}.`);
        }
        seenItems.add(itemId);
        if (maxCount < 0 || maxCount > maxCap) {
          throw invalidBytes(`Station storage maxCount ${maxCount} out of range.`);
        }
        if (!isInterstellar && remoteMode !== 0) {
          throw invalidBytes("Planetary logistics station cannot have non-zero remoteMode.");
        }
        if (sandboxMode !== 1 && sandboxMode !== 2 && sandboxProlif !== 0) {
          throw invalidBytes(
            `Station storage entry ${s} has sandboxProliferator without KeepFull/KeepHalf.`,
          );
        }
      }
      stp.storeItemId[base5 + s] = itemId;
      stp.storeMaxCount[base5 + s] = maxCount;
      stp.storeSandboxMode[base5 + s] = sandboxMode;
      stp.storeSandboxProliferator[base5 + s] = sandboxProlif;
      stp.localModes[base5 + s] = localMode;
      stp.remoteModes[base5 + s] = remoteMode;
    }
  }

  // Optional HoloBeacons block
  if (hasHoloBeaconsFlag) {
    if (pos + 4 > payloadEnd) {
      throw invalidBytes("Snapshot truncated before holo beacon block header.");
    }
    const holoBeaconCount = view.getUint32(pos, true);
    pos += 4;
    if (holoBeaconCount !== actualHoloBeacons) {
      throw invalidBytes(
        `Holo beacon block count (${holoBeaconCount}) does not match dense count (${actualHoloBeacons}).`,
      );
    }
    const decodeUtf8 = (label: string): string => {
      if (pos + 4 > payloadEnd) {
        throw invalidBytes(`Snapshot truncated reading holo beacon ${label} length.`);
      }
      const len = view.getUint32(pos, true);
      pos += 4;
      if (pos + len > payloadEnd) {
        throw invalidBytes(`Snapshot truncated reading holo beacon ${label} bytes.`);
      }
      try {
        const str = UTF8_DECODER.decode(bytes.subarray(pos, pos + len));
        pos += len;
        return str;
      } catch {
        throw invalidBytes(`Invalid UTF-8 in holo beacon ${label}.`);
      }
    };
    const seenBeacons = new Uint8Array(count);
    const hp = store.holoBeaconPool;
    for (let i = 0; i < holoBeaconCount; i += 1) {
      if (pos + HOLO_BEACON_FIXED_BYTES > payloadEnd) {
        throw invalidBytes("Snapshot truncated in holo beacon entry.");
      }
      const slot = view.getUint32(pos, true);
      if (slot >= count || (store.kind[slot] ?? 0) !== KIND_CODE.HoloBeacon) {
        throw invalidBytes(`Holo beacon entry references non-beacon slot ${slot}.`);
      }
      if (seenBeacons[slot] !== 0) {
        throw invalidBytes(`Duplicate holo beacon entry for slot ${slot}.`);
      }
      seenBeacons[slot] = 1;
      const color = bytes[pos + 4] ?? 0;
      const visibility = bytes[pos + 5] ?? 0;
      const detailLevel = bytes[pos + 6] ?? 0;
      const attract = bytes[pos + 7] ?? 0;
      const heightCm = view.getUint16(pos + 8, true);
      const radiusCm = view.getUint16(pos + 10, true);
      const iconId = view.getUint16(pos + 12, true);
      const channel = view.getUint16(pos + 14, true);
      pos += HOLO_BEACON_FIXED_BYTES;

      if (
        visibility > 4 ||
        detailLevel > 3 ||
        attract > 1 ||
        heightCm < 500 ||
        heightCm > 3750 ||
        radiusCm > 500 ||
        (iconId !== 0 && !isValidSignalIconId(iconId)) ||
        channel > 999
      ) {
        throw invalidBytes(`Invalid holo beacon settings at slot ${slot}.`);
      }

      const word = decodeUtf8("word");
      if (pos + 4 > payloadEnd) {
        throw invalidBytes("Snapshot truncated reading holo beacon tag count.");
      }
      const tagCount = view.getUint32(pos, true);
      pos += 4;
      // Guard against OOM allocation when a corrupt header advertises more tags than remaining bytes.
      if (tagCount > payloadEnd - pos) {
        throw invalidBytes("Holo beacon tag count exceeds remaining payload bytes.");
      }
      const tags: string[] = new Array(tagCount);
      for (let t = 0; t < tagCount; t += 1) {
        const tag = decodeUtf8("tag");
        if (
          tag.length === 0 ||
          tag.includes(";") ||
          tag.includes("；") ||
          tag.includes("\n") ||
          tag.includes("\r")
        ) {
          throw invalidBytes(`Invalid holo beacon tag at slot ${slot}.`);
        }
        tags[t] = tag;
      }
      const name = decodeUtf8("name");
      const comment = decodeUtf8("comment");
      if (comment.length > HOLO_BEACON_MAX_COMMENT_LENGTH) {
        throw invalidBytes(`Holo beacon comment exceeds maximum length at slot ${slot}.`);
      }
      if (pos + 2 > payloadEnd) {
        throw invalidBytes("Snapshot truncated reading holo beacon comment color count.");
      }
      const colorCount = view.getUint16(pos, true);
      pos += 2;
      if (colorCount !== 0 && colorCount !== comment.length) {
        throw invalidBytes(
          `Holo beacon comment color count (${colorCount}) does not match comment length (${comment.length}).`,
        );
      }
      if (pos + colorCount * 2 > payloadEnd) {
        throw invalidBytes("Snapshot truncated reading holo beacon comment colors.");
      }
      let commentColors: Int16Array | undefined;
      if (colorCount > 0) {
        const buf = new Int16Array(colorCount);
        let hasColor = false;
        for (let c = 0; c < colorCount; c += 1) {
          const val = view.getInt16(pos, true);
          pos += 2;
          if (val < -1 || val > HOLO_BEACON_MAX_COMMENT_COLOR) {
            throw invalidBytes(`Invalid holo beacon comment color ${val} at slot ${slot}.`);
          }
          buf[c] = val;
          if (val >= 0) {
            hasColor = true;
          }
        }
        commentColors = hasColor ? buf : undefined;
      }

      const hIdx = store.sparseIndex[slot] ?? -1;
      hp.color[hIdx] = color;
      hp.heightCm[hIdx] = heightCm;
      hp.radiusCm[hIdx] = radiusCm;
      hp.visibility[hIdx] = visibility;
      hp.detailLevel[hIdx] = detailLevel;
      hp.iconId[hIdx] = iconId;
      hp.digitalSignalChannel[hIdx] = channel;
      hp.attractDarkFogRelay[hIdx] = attract;
      hp.word[hIdx] = word;
      hp.tags[hIdx] = Object.freeze(tags);
      hp.name[hIdx] = name;
      hp.comment[hIdx] = comment;
      hp.commentColors[hIdx] = commentColors;
    }
  }

  if (pos !== payloadEnd) {
    throw invalidBytes(`Unexpected trailing bytes (${payloadEnd - pos}) in snapshot.`);
  }

  return store;
}
