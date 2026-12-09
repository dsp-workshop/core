# @dspws/core

Pure ESM TypeScript library providing the DSP Workshop core factory model, static game catalog data, and blueprint projection.

## Dependencies

Depends unidirectionally on `@dspws/blueprint` through its public package export (`"."`).

## Development

```bash
pnpm install
pnpm build
pnpm check
```

`pnpm check` runs TypeScript type checking, Biome lint and formatting checks, the bidirectional API specification gate (`check:spec`), and Vitest tests.
