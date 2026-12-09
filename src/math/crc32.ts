const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let crc = i;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
    table[i] = crc >>> 0;
  }
  return table;
})();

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
  for (let i = start; i < end; i += 1) {
    const byte = bytes[i] ?? 0;
    const lookup = CRC32_TABLE[(crc ^ byte) & 0xff] ?? 0;
    crc = (crc >>> 8) ^ lookup;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
