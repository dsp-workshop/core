import type { BlueprintLayout } from "@dspws/blueprint";

export interface BlueprintPackageInfo {
  readonly name: string;
  readonly version: string;
}

export interface CoreMetadata {
  readonly name: string;
  readonly version: string;
  readonly blueprint: BlueprintPackageInfo;
  readonly defaultLayout?: BlueprintLayout;
}

export declare const PACKAGE_NAME: "@dspws/core";
export declare const PACKAGE_VERSION: "0.1.0";

export declare function getCoreMetadata(): CoreMetadata;
