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

const IS_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([0x01020304]).buffer)[0] === 0x04;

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

  if (IS_LITTLE_ENDIAN) {
    // Advance byte-by-byte until 4-byte aligned for Uint32Array Slice-by-8 reads.
    while (i < end && ((bytes.byteOffset + i) & 3) !== 0) {
      crc = (crc >>> 8) ^ T0[(crc ^ bytes[i]!) & 0xff]!;
      i += 1;
    }
    const wordPairs = (end - i) >>> 3;
    if (wordPairs > 0) {
      const wordCount = wordPairs * 2;
      const u32 = new Uint32Array(bytes.buffer, bytes.byteOffset + i, wordCount);
      for (let j = 0; j < wordCount; j += 2) {
        const w0 = u32[j]!;
        const w1 = u32[j + 1]!;
        crc ^= w0;
        crc =
          T7[crc & 0xff]! ^
          T6[(crc >>> 8) & 0xff]! ^
          T5[(crc >>> 16) & 0xff]! ^
          T4[crc >>> 24]! ^
          T3[w1 & 0xff]! ^
          T2[(w1 >>> 8) & 0xff]! ^
          T1[(w1 >>> 16) & 0xff]! ^
          T0[w1 >>> 24]!;
      }
      i += wordPairs * 8;
    }
  } else {
    const limit = end - 7;
    while (i < limit) {
      crc ^= bytes[i]! | (bytes[i + 1]! << 8) | (bytes[i + 2]! << 16) | (bytes[i + 3]! << 24);
      crc =
        T7[crc & 0xff]! ^
        T6[(crc >>> 8) & 0xff]! ^
        T5[(crc >>> 16) & 0xff]! ^
        T4[crc >>> 24]! ^
        T3[bytes[i + 4]!]! ^
        T2[bytes[i + 5]!]! ^
        T1[bytes[i + 6]!]! ^
        T0[bytes[i + 7]!]!;
      i += 8;
    }
  }

  while (i < end) {
    crc = (crc >>> 8) ^ T0[(crc ^ bytes[i]!) & 0xff]!;
    i += 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
