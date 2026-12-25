/**
 * Standalone entry points for `"DSPW"` v1 binary snapshot encoding and decoding.
 *
 * Kept separate from the main handle facade so consumers that never serialize snapshots can
 * tree-shake `codec-v1.ts` and `crc32.ts`, while snapshot workers avoid pulling in draft
 * validators or native blueprint projection.
 */
import type { Factory, FactoryView } from "../contracts.js";
import { cloneFactoryStoreView } from "../engine/clone.js";
import { requireFactoryViewBinding } from "../engine/view.js";
import { wrapFactoryStore } from "../facade/read.js";
import { assertNotEditing } from "../facade/registry.js";
import { decodeFactoryStoreV1, encodeFactoryStoreV1 } from "./codec-v1.js";

/**
 * Encodes a {@link Factory} or filtered {@link FactoryView} into an uncompressed v1 binary format (`"DSPW"` + CRC32).
 *
 * @param factory - Source factory or filtered ROI view to encode.
 * @returns Self-contained binary bytes.
 * @throws {@link FactoryError} (`EDIT_ACTIVE` | `INVALID_ARGUMENT`) if an edit is active or `factory` is invalid.
 */
export function encodeFactorySnapshot(factory: FactoryView): Uint8Array {
  const binding = requireFactoryViewBinding(factory, "factory");
  assertNotEditing(binding.store, "encodeFactory");
  return encodeFactoryStoreV1(binding.isFiltered ? cloneFactoryStoreView(binding) : binding.store);
}

/**
 * Decodes an independent {@link Factory} from uncompressed v1 binary bytes produced by {@link encodeFactory}.
 *
 * @param bytes - Raw v1 binary bytes.
 * @returns Restored {@link Factory} instance.
 * @throws {@link FactoryError} (`INVALID_BYTES`) if header, version, counts, references, or CRC32 are invalid.
 */
export function decodeFactorySnapshot(bytes: Uint8Array): Factory {
  return wrapFactoryStore(decodeFactoryStoreV1(bytes));
}
