import { BlueprintLayout } from "@dspws/blueprint";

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

export const PACKAGE_NAME = "@dspws/core" as const;
export const PACKAGE_VERSION = "0.1.0" as const;

const DEFAULT_ICON_LAYOUT: BlueprintLayout = BlueprintLayout.OneIcon;

/** Returns core package metadata linked to its upstream @dspws/blueprint contract. */
export function getCoreMetadata(): CoreMetadata {
  if (DEFAULT_ICON_LAYOUT < 0) {
    throw new RangeError("Invalid default blueprint layout preset.");
  }
  return {
    name: PACKAGE_NAME,
    version: PACKAGE_VERSION,
    blueprint: {
      name: "@dspws/blueprint",
      version: "0.1.0",
    },
  };
}
