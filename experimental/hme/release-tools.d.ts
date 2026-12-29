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
    resources: Record<string, string>;
    hostLocalizations: Record<string, Record<string, string>>;
    projectFingerprint: Record<string, string>;
    hmeSourceFingerprint?: Record<string, string>;
  }

  export function prepareRelease(options: { repositoryRoot: string; outputDir: string; configPath?: string;
    artifactFlavor?: 'standard' | 'debug-hme' | 'public-hme' }): Promise<ReleaseReport>;
}

declare module '*/scripts/release/preflight.mjs' {
  import type { ReleaseConfig, ValidatedExtension } from '*/scripts/release/release.mjs';

  type ScriptBuilder = (options: { profile: import('../../extension/src/types.ts').LocationProfile }) => string;

  export function validateExtensionWithBuilder(options: { extensionDir: string; sourceDir?: string; config: ReleaseConfig;
    buildInlineScript: ScriptBuilder; buildBackgroundScript: ScriptBuilder }): Promise<ValidatedExtension>;
}
