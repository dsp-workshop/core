# Snapshots

English | [简体中文](./snapshots.zh-CN.md)

`encodeFactory` and `decodeFactory` serialize any `Factory` or filtered `FactoryView` into a compact, uncompressed `"DSPW"` v1 little-endian binary snapshot protected by IEEE CRC-32.

## Usage

```ts
import { decodeFactory, encodeFactory } from "@dspws/core";

const bytes = encodeFactory(factory);     // fast bulk TypedArray copy (~30 ms for 100k buildings)
const restored = decodeFactory(bytes);    // validates magic, version, bounds, and CRC-32
```

## Properties & Guarantees

- **Zero-copy Worker transfer & persistence**: Pass `bytes` across Web Workers via `postMessage(bytes, [bytes.buffer])` without JSON parsing overhead, or store it directly for local caching and persistence.
- **View-aware serialization**: Encoding a `FactoryView` from `filterFactory` serializes only matched buildings and internal connections/stacks.
- **Full state fidelity**: Preserves stable building IDs, positions, yaws, tilts, connections, stacks, station storage/port bindings (including unconnected output bindings), depot/battle-base slot filters, traffic monitor parameters, turret settings, and HoloBeacon UTF-8 content.
- **Strict validation**: Corrupted magic headers, unsupported versions, truncated buffers, out-of-bounds pool indices, or CRC-32 mismatches throw `FactoryError("INVALID_BYTES")`. Calling `encodeFactory` while an `editFactory` session is open throws `FactoryError("EDIT_ACTIVE")`.
