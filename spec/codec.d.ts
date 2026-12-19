import type { Factory, FactoryView } from "./factory.js";

/**
 * Encodes a {@link Factory} or filtered {@link FactoryView} into an uncompressed v1 binary format (`"DSPW"` + CRC32).
 *
 * @param factory - Source factory or filtered ROI view to encode.
 * @returns Self-contained binary bytes.
 * @throws {@link FactoryError} (`EDIT_ACTIVE` | `INVALID_ARGUMENT`) if an edit is active or `factory` is invalid.
 */
export declare function encodeFactory(factory: FactoryView): Uint8Array;

/**
 * Decodes an independent {@link Factory} from uncompressed v1 binary bytes produced by {@link encodeFactory}.
 *
 * @param bytes - Raw v1 binary bytes.
 * @returns Restored {@link Factory} instance.
 * @throws {@link FactoryError} (`INVALID_BYTES`) if header, version, counts, references, or CRC32 are invalid.
 */
export declare function decodeFactory(bytes: Uint8Array): Factory;
