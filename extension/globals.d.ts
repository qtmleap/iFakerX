// Globals that neither the DOM library nor @types/node declares. `Bun` is declared here because @types/bun would also
// retype fetch and the timers of the browser code.

// analyzer-split uses findLastIndex. Every supported Safari has it, but the ES2022 library does not.
/// <reference lib="es2023.array" />

import type { BrowserLike } from './src/browser-types.ts';
import type { IcloudJobState } from '../experimental/hme/types.ts';

declare global {
  /** The WebExtension API. Undefined outside an extension, such as in tests. */
  var browser: BrowserLike | undefined;

  /** Set by the page script, so that a second injection into the same document does nothing. */
  var __iFakerXInlineStarted: boolean | undefined;

  /** The jobs of the iCloud broker page, which survive repeated injections of icloudJob. */
  var __ifakerxHmeDebugJobsV1: Map<string, IcloudJobState> | undefined;

  interface Window {
    /** The Navigation API, which older Safari versions lack. Only its events are used. */
    readonly navigation?: EventTarget;
  }

  interface CSSStyleDeclaration {
    /** The name of clip-path in older Safari versions. */
    readonly webkitClipPath?: string;
  }

  type BunLoader = 'js' | 'jsx' | 'ts' | 'tsx' | 'json' | 'text' | 'file' | 'css' | 'html';

  interface BunLoadArgs {
    path: string;
    namespace: string;
    loader: BunLoader;
  }

  interface BunLoadResult {
    contents: string | Uint8Array;
    loader?: BunLoader;
  }

  interface BunResolveArgs {
    path: string;
    importer: string;
    namespace: string;
    resolveDir: string;
    kind: string;
  }

  interface BunResolveResult {
    path: string;
    namespace?: string;
    external?: boolean;
  }

  interface BunPluginFilter {
    filter: RegExp;
    namespace?: string;
  }

  interface BunPluginBuilder {
    onStart(callback: () => void | Promise<void>): this;
    onLoad(filter: BunPluginFilter, callback: (args: BunLoadArgs) => BunLoadResult | undefined | Promise<BunLoadResult | undefined>): this;
    onResolve(filter: BunPluginFilter, callback: (args: BunResolveArgs) => BunResolveResult | undefined | Promise<BunResolveResult | undefined>): this;
  }

  interface BunPlugin {
    name: string;
    setup(build: BunPluginBuilder): void | Promise<void>;
  }

  interface BunBuildConfig {
    entrypoints: string[];
    /** Sources by path that take the place of files on disk, or add to them. */
    files?: Record<string, string | Uint8Array | Blob>;
    /** Without it the outputs are only returned. */
    outdir?: string;
    root?: string;
    target?: 'browser' | 'bun' | 'node';
    format?: 'esm' | 'cjs' | 'iife';
    naming?: string | { entry?: string; chunk?: string; asset?: string };
    minify?: boolean | { whitespace?: boolean; syntax?: boolean; identifiers?: boolean; keepNames?: boolean };
    sourcemap?: boolean | 'none' | 'linked' | 'inline' | 'external';
    splitting?: boolean;
    define?: Record<string, string>;
    external?: string[];
    plugins?: BunPlugin[];
    banner?: string;
    footer?: string;
    drop?: string[];
    tsconfig?: string;
    /** Whether a failed build rejects, which it does by default, instead of resolving with `success: false`. */
    throw?: boolean;
  }

  interface BunBuildArtifact extends Blob {
    readonly path: string;
    readonly loader: string;
    readonly hash: string | null;
    readonly kind: 'entry-point' | 'chunk' | 'asset' | 'sourcemap' | 'bytecode';
  }

  interface BunBuildMessage {
    readonly level: 'error' | 'warning' | 'info' | 'debug' | 'verbose';
    readonly message: string;
  }

  interface BunBuildOutput {
    success: boolean;
    outputs: BunBuildArtifact[];
    logs: BunBuildMessage[];
  }

  /** Undefined when Node runs the script. */
  var Bun: {
    readonly version: string;
    readonly stdin: Blob;
    readonly stdout: Blob;
    build(config: BunBuildConfig): Promise<BunBuildOutput>;
    file(path: string | URL): Blob;
    write(target: string | URL | Blob, content: string | Uint8Array | Blob): Promise<number>;
  } | undefined;
}
