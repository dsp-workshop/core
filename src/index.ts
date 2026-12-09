import { getPackageMetadata, type PackageMetadata } from "@dspws/blueprint";

export interface CoreMetadata {
  readonly name: string;
  readonly version: string;
  readonly blueprint: PackageMetadata;
}

export const PACKAGE_NAME = "@dspws/core" as const;
export const PACKAGE_VERSION = "0.1.0" as const;

/** Returns core package metadata linked to its upstream @dspws/blueprint contract. */
export function getCoreMetadata(): CoreMetadata {
  return {
    name: PACKAGE_NAME,
    version: PACKAGE_VERSION,
    blueprint: getPackageMetadata(),
  };
}
