// What the anonymous email modules hand to each other, and their messages. Types only: importing this file runs nothing.
// `selected-*` fills an address that was chosen in the app.
import type { FormControl, FillResult, ScanResult } from '../../extension/src/analyzer-types.ts';
import type { BrowserLike, PageBrowserLike, PortLike, TabChangeLike, TabLike } from '../../extension/src/browser-types.ts';
import type { ConfirmDetails, RequestOptions } from '../../extension/src/page-types.ts';
import type { LocationProfile, NativeSettings, Policy, StoredSettings } from '../../extension/src/types.ts';

// Native replies

export interface HmePreferences {
  schemaVersion: 1;
  revision: string;
  enabled: boolean;
}

export interface SiteRules {
  schemaVersion: 1;
  revision: string;
  excludedOrigins: string[];
}

export interface HmeReply {
  ok: true;
  protocol: 1;
  requestId: string;
  context: { profileId: string };
}

/** Without site rules no page is authorized. */
export type HmePreferencesReply = HmeReply & { preferences: HmePreferences; siteRules?: SiteRules };
export type HmeReading = Pick<HmePreferencesReply, 'context' | 'preferences' | 'siteRules'>;

export interface HmeSelection {
  revision: string;
  preferences: HmePreferences;
  siteRules: SiteRules;
  /** Null when no address is selected or the feature is off. */
  alias: string | null;
}

export type HmeSelectionReply = HmeReply & { selection: HmeSelection };

/** The revisions that a selection must still have to be disclosed. */
export interface SelectionExpectation {
  catalogRevision?: string;
  preferencesRevision?: string;
  siteRulesRevision?: string;
}

export interface HmeSelectedClient {
  readPreferences(): Promise<HmePreferencesReply & { siteRules: SiteRules }>;
  readSelected(expected?: SelectionExpectation): Promise<HmeSelectionReply>;
}

// The authority

export interface HmeDocumentContext {
  readonly port: PortLike;
  readonly tabId: number;
  readonly origin: string;
  /** Without its fragment. */
  readonly url: string;
  readonly documentId: string | null;
  readonly documentEpoch: string;
  href: string;
  live: boolean;
  /** Set by the first authorization. */
  profileId: string | null;
}

export interface HmeAuthorizeOptions {
  active?: boolean;
  revision?: string;
  profileId?: string;
  /** What a selection has just read in one native transaction. It is judged like a fresh reading, which it replaces. */
  reading?: HmeReading;
}

export interface HmeAuthorization {
  ok: true;
  profileId: string;
  preferences: HmePreferences;
  siteRules: SiteRules;
  policy: Policy;
  /** Absent when the settings are those of the extension. */
  nativeRevision: string | null | undefined;
  documentEpoch: string;
  tab: TabLike;
}

export interface HmeFailure {
  ok: false;
  reason: string;
}

export interface HmeAuthorityOptions {
  browserApi: BrowserLike;
  readPreferences(): Promise<HmeReading>;
  readPolicy(): Promise<Pick<StoredSettings, 'state' | 'settings' | 'nativeRevision'>>;
  profile?: LocationProfile;
}

export interface HmeAuthority {
  bindDocument(port: PortLike): HmeDocumentContext | null;
  authorize(context: HmeDocumentContext, options?: HmeAuthorizeOptions): Promise<HmeAuthorization | HmeFailure>;
  invalidateDocument(context: HmeDocumentContext | null | undefined): void;
  tabChanged(tabId: number, change: TabChangeLike): void;
  tabRemoved(tabId: number): void;
}

export interface HmeBackgroundOptions<Client> {
  browserApi?: BrowserLike;
  /** Installs the standard background on an API that only passes it its own ports. */
  installStandard?(browserApi: BrowserLike): unknown;
  profile?: LocationProfile;
  nativeClient?: Client;
  nativeSettings?: Pick<NativeSettings, 'read'>;
}

// Messages of a page with a selected address

/** What an answer to the page is bound to. */
export interface PageBinding {
  documentEpoch: string;
  revision: string;
  policyRevision: string;
  catalogRevision: string;
}

export type SelectedRequestType = 'eligibility' | 'selected-fill';

export type HmeResponse<Body> = { protocol: 1; type: 'response'; requestId: number } & (({ ok: true } & Body) | HmeFailure);
export type SelectedEligibility = HmeResponse<PageBinding>;
export type SelectedFill = HmeResponse<PageBinding & { alias: string }>;

/** A request of the page that waits for its answer. One that got none ends with `{ ok: false }`. */
export interface PendingRequest<Type extends string, Reply> {
  requestId: number;
  type: Type;
  finish(reply: Reply | { ok: false }): void;
}

// The form

/** Enough of a `SignupContext` to find the form again. */
export type RegistrationInspection = { ok: true; form: HTMLFormElement; formEvidenceKey: string } | { ok: false; reason?: string };
export type RegistrationInspector = (document: Document) => RegistrationInspection;

export interface EmailForm {
  ok: true;
  form: HTMLFormElement;
  primary: FormControl;
  confirmation?: FormControl;
  href: string;
  formEvidenceKey: string;
  formControls: FormControl[];
  emailSignature: string;
}

export type EmailInspection = EmailForm | HmeFailure;
/** Dispatches an event of our own, which the watch over the form must not take for one of the user. */
export type OwnEventDispatcher = <Result>(event: Event, dispatch: () => Result) => Result;

export type EmailScan = Readonly<{ ok: true } | HmeFailure>;
export type EmailFillResult = { ok: true } | (HmeFailure & { rollback?: 'compensated' | 'partial' });

export interface EmailSession {
  scan(): EmailScan;
  /** `scan` is the very object that the last scan returned. */
  fill(alias: string, scan: EmailScan): EmailFillResult;
  destroy(): void;
}

export interface RegistrationCapture {
  form: HTMLFormElement;
  formEvidenceKey: string;
  emails: FormControl[];
  controls: FormControl[];
  href: string;
}

export interface RegistrationAdapter {
  capture(): RegistrationCapture | null;
  unchanged(captured: RegistrationCapture): boolean;
  arm(captured: RegistrationCapture): boolean;
  commit(captured: RegistrationCapture | null, result: FillResult): boolean;
  inspect: RegistrationInspector;
  clear(): void;
  withOwnEvent: OwnEventDispatcher;
}

// The pages

export interface HmePageOptions {
  document: Document;
  browserApi: PageBrowserLike;
  inspectRegistration: RegistrationInspector;
}

/** Only an automatic fill and a confirmation that named the address may add it. */
export type FillSource = 'automatic' | 'confirmed' | 'manual';

export interface EmailFill {
  form: HTMLFormElement;
  controls: FormControl[];
  isCurrent(): boolean;
  fill(source: FillSource): void;
}

export interface HmePage {
  captureRegistration(): RegistrationCapture | null;
  notifyStandardFill(captured: RegistrationCapture | null, result: FillResult, options?: { source?: FillSource }): void;
  destroy(): void;
  readonly fillResult: EmailFillResult | undefined;
}

export interface SelectedPage extends HmePage {
  prepareConfirm(details: ConfirmDetails): Promise<string>;
  prepareEmailFill(options?: RequestOptions): Promise<Readonly<EmailFill> | null>;
  reportEmails(scan: ScanResult): ScanResult;
}
