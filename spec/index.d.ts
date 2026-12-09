import type { PackageMetadata } from "@dspws/blueprint";

export interface CoreMetadata {
  readonly name: string;
  readonly version: string;
  readonly blueprint: PackageMetadata;
}

export declare const PACKAGE_NAME: "@dspws/core";
export declare const PACKAGE_VERSION: "0.1.0";

export declare function getCoreMetadata(): CoreMetadata;
