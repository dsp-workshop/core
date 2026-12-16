/**
 * Slice-by-8 IEEE 802.3 CRC32 (reflected polynomial `0xedb88320`) used to integrity-check
 * uncompressed v1 `"DSPW"` binary factory snapshots.
 *
 * Precomputes eight 256-entry `Uint32Array` lookup tables (`T0..T7`) at module initialization
 * so bulk snapshot hashing processes 8 bytes per loop iteration with zero allocations.
 */
const CRC32_TABLES: readonly Uint32Array[] = (() => {
  const tables: Uint32Array[] = [];
  for (let t = 0; t < 8; t += 1) {
    tables.push(new Uint32Array(256));
  }
  const t0 = tables[0] as Uint32Array;
  for (let i = 0; i < 256; i += 1) {
    let crc = i;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
    t0[i] = crc >>> 0;
  }
  for (let i = 0; i < 256; i += 1) {
    let crc = t0[i] ?? 0;
    for (let k = 1; k < 8; k += 1) {
      crc = (t0[crc & 0xff] ?? 0) ^ (crc >>> 8);
      (tables[k] as Uint32Array)[i] = crc >>> 0;
    }
  }
  return tables;
})();

const T0 = CRC32_TABLES[0] as Uint32Array;
const T1 = CRC32_TABLES[1] as Uint32Array;
const T2 = CRC32_TABLES[2] as Uint32Array;
const T3 = CRC32_TABLES[3] as Uint32Array;
const T4 = CRC32_TABLES[4] as Uint32Array;
const T5 = CRC32_TABLES[5] as Uint32Array;
const T6 = CRC32_TABLES[6] as Uint32Array;
const T7 = CRC32_TABLES[7] as Uint32Array;

/**
 * Computes the IEEE 802.3 CRC32 checksum over `bytes[start..end)`.
 *
 * @param bytes - Input byte buffer or subarray view.
 * @param start - Inclusive start offset within `bytes` (defaults to `0`).
 * @param end - Exclusive end offset within `bytes` (defaults to `bytes.length`).
 * @returns Unsigned 32-bit CRC32 checksum.
 */
export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let crc = 0xffffffff;
  let i = start;
  const limit = end - 7;
  while (i < limit) {
    crc ^=
      (bytes[i] ?? 0) |
      ((bytes[i + 1] ?? 0) << 8) |
      ((bytes[i + 2] ?? 0) << 16) |
      ((bytes[i + 3] ?? 0) << 24);
    crc =
      (T7[crc & 0xff] ?? 0) ^
      (T6[(crc >>> 8) & 0xff] ?? 0) ^
      (T5[(crc >>> 16) & 0xff] ?? 0) ^
      (T4[crc >>> 24] ?? 0) ^
      (T3[bytes[i + 4] ?? 0] ?? 0) ^
      (T2[bytes[i + 5] ?? 0] ?? 0) ^
      (T1[bytes[i + 6] ?? 0] ?? 0) ^
      (T0[bytes[i + 7] ?? 0] ?? 0);
    i += 8;
  }
  while (i < end) {
    crc = (crc >>> 8) ^ (T0[(crc ^ (bytes[i] ?? 0)) & 0xff] ?? 0);
    i += 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
