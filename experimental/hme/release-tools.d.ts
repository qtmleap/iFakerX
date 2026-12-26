// Types of the plain JavaScript release tooling, as far as build.ts uses it.

declare module '*/scripts/release/release.mjs' {
  export interface ReleaseConfig {
    appName: string;
    displayName: string;
    bundleId: string;
    teamId: string;
    version: string;
    build: string;
    minimumOS: string;
    scope: string;
    usesNonExemptEncryption: boolean | null;
  }

  export interface ValidatedExtension {
    addressRows: number;
    /** The hash of every file, by its path. */
    resources: Record<string, string>;
  }

  export interface ReleaseReport {
    phase: string;
    artifactFlavor: string;
    config: ReleaseConfig;
    projectRelativeDir: string;
    resources: Record<string, string>;
    hostLocalizations: Record<string, Record<string, string>>;
    projectFingerprint: Record<string, string>;
    hmeSourceFingerprint?: Record<string, string>;
  }

  export function prepareRelease(options: { repositoryRoot: string; outputDir: string; configPath?: string }): Promise<ReleaseReport>;
  export function assembleHostSource(options: { repositoryRoot: string; config: ReleaseConfig; target: 'app' | 'extension' }): Promise<string>;
  export function parseStrings(source: string): Record<string, string>;
}

declare module '*/scripts/release/preflight.mjs' {
  import type { ReleaseConfig, ValidatedExtension } from '*/scripts/release/release.mjs';

  type ScriptBuilder = (options: { profile: import('../../extension/src/types.ts').LocationProfile }) => string;

  export function fingerprint(directory: string): Promise<Record<string, string>>;
  export function validateExtensionWithBuilder(options: { extensionDir: string; sourceDir?: string; config: ReleaseConfig;
    buildInlineScript: ScriptBuilder; buildBackgroundScript: ScriptBuilder }): Promise<ValidatedExtension>;
}

declare module '*/scripts/release/artifact-flavor.mjs' {
  export const REPORT_SCHEMA_VERSION: number;
  export const HME_LOCALE_FILES: readonly string[];
}

declare module '*/project.mjs' {
  export function patchHmeProject(projectText: string): string;
}
