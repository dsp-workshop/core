import type { Factory } from "./factory.js";

/**
 * Encodes an entire {@link Factory} into an uncompressed v1 binary format (`"DSPW"` + CRC32).
 *
 * @param factory - Source factory to encode.
 * @returns Self-contained binary bytes.
 */
export declare function encodeFactory(factory: Factory): Uint8Array;

/**
 * Decodes an independent {@link Factory} from uncompressed v1 binary bytes produced by {@link encodeFactory}.
 *
 * @param bytes - Raw v1 binary bytes.
 * @returns Restored {@link Factory} instance.
 * @throws {@link FactoryError} (`INVALID_BYTES`) if header, version, counts, references, or CRC32 are invalid.
 */
export declare function decodeFactory(bytes: Uint8Array): Factory;
