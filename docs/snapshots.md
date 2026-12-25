# Snapshots

English | [简体中文](./snapshots.zh-CN.md)

`encodeFactory` and `decodeFactory` serialize any `Factory` or filtered `FactoryView` into a compact, uncompressed `"DSPW"` v1 little-endian binary snapshot protected by IEEE CRC-32.

## Usage

```ts
import { decodeFactory, encodeFactory } from "@dspws/core";

const bytes = encodeFactory(factory);     // bulk TypedArray copy
const restored = decodeFactory(bytes);    // validates magic, version, bounds, and CRC-32
```

## Properties & Guarantees

- Pass `bytes` across Web Workers via `postMessage(bytes, [bytes.buffer])` without JSON parsing overhead, or store it directly for local caching and persistence.
- Encoding a `FactoryView` from `filterFactory` serializes only matched buildings and their internal connections and stacks.
- Snapshots preserve stable building IDs, the ID allocator high-water mark (`nextId`, bounded by `int32`), positions, yaws, tilts, connections, stacks, station storage and port bindings (including unconnected output bindings), depot/battle-base slot filters, traffic monitor parameters, turret settings, and HoloBeacon UTF-8 content.
- Non-`Uint8Array` input, corrupted magic headers, unsupported versions, truncated buffers, trailing bytes after the payload, out-of-bounds pool indices, invalid IDs exceeding `int32`, or CRC-32 mismatches throw `FactoryError("INVALID_BYTES")`. Calling `encodeFactory` while an `editFactory` session is open throws `FactoryError("EDIT_ACTIVE")`.
