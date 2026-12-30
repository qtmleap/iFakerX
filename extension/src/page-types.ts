// What the page scripts hand to each other: the session with the background, the gestures, and the inline and page controllers.
// Types only: importing this file runs nothing.
import type { Analyzer, AnalyzedField, FormControl, GenerationOptions, ScannedField, SkippedField } from './analyzer-types.ts';
import type { PageBrowserLike } from './browser-types.ts';
import type { AddressRecord, AuthorizationResult, CandidateGenerator, LocationLike, NameStyle, PageOperation, PersonProfile, Policy } from './types.ts';

export interface RequestOptions {
  signal?: AbortSignal;
}

// The session

export interface PageSession {
  authorize(operation: PageOperation, options?: RequestOptions): Promise<AuthorizationResult>;
  /** Rejects when the background has none for this page. */
  requestAddress(options?: RequestOptions): Promise<AddressRecord>;
  requestName(nameStyle: NameStyle, options?: RequestOptions): Promise<PersonProfile>;
  close(): void;
}

export interface PageSessionOptions {
  browserApi: PageBrowserLike;
  location: LocationLike;
  onInvalidate?: () => void;
}

// Gestures

export type GestureCancelReason = 'dialog' | 'key' | 'focusout' | 'blur' | 'visibility' | 'pagehide' | 'hashchange' | 'popstate' | 'navigation';

export interface GestureIntent {
  kind: 'pointer' | 'tab';
  target: EventTarget | null;
  focusTarget: EventTarget | null;
  time: number;
  serial: number;
  href: string;
  navigationGeneration: number;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}

export interface GestureHandlers {
  acceptsIntent?: () => boolean;
  onIntent?: () => void;
  onCancel?: (reason: GestureCancelReason) => void;
}

export interface GestureRecorder {
  setHandlers(handlers: GestureHandlers): void;
  /** The last intent while it is recent and of this page, or null. */
  peek(): GestureIntent | null;
  clear(): void;
  destroy(): void;
}

export type TrustCheck = (event: Event) => boolean;

// The inline controller

/** The policy of a page while it is shown. The revision, the address and the route of the page only tell whether it is still the same. */
export type InlinePolicy = Omit<Policy, 'excluded' | 'passwordPolicy' | 'nameStyle'> & Partial<Pick<Policy, 'excluded' | 'passwordPolicy' | 'nameStyle'>> &
  { authorityRevision?: string; pageHref?: string; routeGeneration?: number; routeMoved?: boolean };

/** What an add-on fills by itself in a form where the analyzer has nothing to write. */
export interface ExtraFill {
  form: HTMLFormElement;
  controls: FormControl[];
  isCurrent(): boolean;
  fill(): void;
}

export interface InlineSnapshot {
  form: HTMLFormElement;
  /** The controls that the form had when the attempt began. The page may replace them and keep the form. */
  controls: Element[];
  entries: AnalyzedField[];
  /** Set instead of everything below. */
  extra?: ExtraFill;
  fields?: ScannedField[];
  skipped?: SkippedField[];
  formEvidenceKey?: string;
  generationOptions?: Readonly<GenerationOptions>;
}

export type InlinePhase = 'idle' | 'policy' | 'authorizing' | 'pending' | 'suspended' | 'done';

/** The wait for a form that a page adds after it has loaded. The timers are those of the window. */
export interface LoadWait {
  observer: MutationObserver;
  deadline: number;
  retries: number;
  dirty: boolean;
  pageStateSeen: boolean;
  retryTimer: number | null;
  timer: number;
}

export interface ConfirmDetails extends RequestOptions {
  language?: string;
  defaultMessage: string;
}

export interface InlineControllerOptions {
  document: Document;
  analyzer: Analyzer;
  generateCandidate: CandidateGenerator;
  loadAddressCandidate(options: RequestOptions): Promise<AddressRecord>;
  loadNameCandidate(nameStyle: NameStyle, options: RequestOptions): Promise<PersonProfile>;
  readPolicy(options: RequestOptions): Promise<InlinePolicy | null>;
  /** Returns what ends the subscription. */
  subscribeSettings?(listener: () => void): () => void;
  language?: string;
  gestureRecorder?: GestureRecorder;
  resolveConfirmMessage?(details: ConfirmDetails): string | Promise<string>;
  prepareExtraFill?(options: RequestOptions): Promise<ExtraFill | null>;
  confirmFill?(message: string): boolean;
  isTrusted?: TrustCheck;
}

export interface InlineController {
  start(): Promise<void>;
  destroy(): void;
}

// The page controller

/** What the page script only builds once the background has allowed the page. */
export interface PageFeatures {
  analyzer: Analyzer;
  generateCandidate: CandidateGenerator;
  generatePhoneCandidate(): Promise<string | null>;
  NAME_STYLES: readonly NameStyle[];
  createController(options: InlineControllerOptions): InlineController;
}

export interface InstallPageOptions {
  document: Document;
  browserApi: PageBrowserLike;
  isAllowedLocation(location: LocationLike | null): boolean;
  createSession?(options: PageSessionOptions): PageSession;
  loadFeatures(): PageFeatures;
  isTrusted?: TrustCheck;
}

/** Undefined when the page is not allowed or stopped before it was ready. */
export type InstalledPage = { destroy(): void } | undefined;
