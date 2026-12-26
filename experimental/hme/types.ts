// What the anonymous email modules hand to each other, and their messages. Types only: importing this file runs nothing.
// `selected-*` fills an address that was chosen in the app. `background`, `page-controller` and `icloud-job` create one.
import type { FormControl, FillResult, ScanResult } from '../../extension/src/analyzer-types.ts';
import type { BrowserLike, PageBrowserLike, PortLike, TabChangeLike, TabLike, Untrusted } from '../../extension/src/browser-types.ts';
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

/** The journal of created addresses has no site rules, and without them no page is authorized. */
export type HmePreferencesReply = HmeReply & { preferences: HmePreferences; siteRules?: SiteRules };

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

// The journal of created addresses

export type JournalPhase = 'prepared' | 'generate-dispatched' | 'generated' | 'reserve-dispatched' | 'confirmed' | 'needs-manual-review';
export type ClaimStage = 'generate' | 'reserve';

export interface JournalOperation {
  id: string;
  origin: string;
  label: string;
  salt: string;
  phase: JournalPhase;
  digest?: string;
}

export type JournalReply = HmeReply & { operation: JournalOperation };

export interface HmeNativeClient {
  readPreferences(): Promise<HmePreferencesReply>;
  begin(origin: string): Promise<JournalReply>;
  claim(operationId: string, stage: ClaimStage): Promise<JournalReply>;
  recordCandidate(operationId: string, digest: string): Promise<JournalReply>;
  markUncertain(operationId: string, stage: ClaimStage): Promise<JournalReply>;
  markConfirmed(operationId: string, digest: string): Promise<JournalReply>;
  readOperation(operationId: string): Promise<JournalReply>;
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
  readPreferences(): Promise<HmePreferencesReply>;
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

/** `Client` is that of the selected or of the created addresses. */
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

/** The revision of the site rules never leaves the background. */
export interface SelectedBinding extends PageBinding {
  siteRulesRevision: string;
}

export type SelectedRequestType = 'eligibility' | 'selected-fill';

export interface HmeRequest<Type extends string = string> {
  protocol: 1;
  type: Type;
  requestId: number;
}

export type HmeResponse<Body> = { protocol: 1; type: 'response'; requestId: number } & (({ ok: true } & Body) | HmeFailure);
export type SelectedEligibility = HmeResponse<PageBinding>;
export type SelectedFill = HmeResponse<PageBinding & { alias: string }>;

/** A request of the page that waits for its answer. One that got none ends with `{ ok: false }`. */
export interface PendingRequest<Type extends string, Reply> {
  requestId: number;
  type: Type;
  finish(reply: Reply | { ok: false }): void;
}

// Messages of a page that creates an address

export type BrokerRequestType = 'eligibility' | 'begin' | 'approve-create' | 'poll' | 'fresh-fill' | 'cancel';
export type BrokerPhase = 'pending' | 'needs-creation' | 'ready' | 'failed';
/** The page with the form, or the iCloud page that creates the address for it. */
export type BrokerBinding = { role: 'source'; documentEpoch: string; revision: string } |
  { role: 'broker'; documentEpoch: string; revision: string; origin: string; expiresAt: number };

export interface BrokerReplies {
  eligibility: BrokerBinding;
  /** The broker gets neither token nor deadline. */
  begin: { phase: BrokerPhase; token?: string; expiresAt?: number };
  'approve-create': { phase: 'pending' };
  poll: { phase: BrokerPhase };
  cancel: { phase: BrokerPhase };
  'fresh-fill': { alias: string; documentEpoch: string; revision: string };
}

// The broker

export type IcloudStage = 'validate' | 'list' | 'generate' | 'reserve' | 'verify';
export type IcloudPhase = 'new' | 'validated' | 'ready' | 'generated' | 'reserved' | 'verified' | 'failed';

export interface IcloudPermit {
  id: string;
  stage: IcloudStage;
  operationId: string;
  documentEpoch: string;
}

export type IcloudOperation = Omit<JournalOperation, 'origin'>;
export type IcloudCommand = { type: 'start'; operation: IcloudOperation; documentEpoch: string; expiresAt: number } |
  { type: 'read' | 'dispose'; operationId: string; documentEpoch: string } |
  { type: 'advance'; operationId: string; documentEpoch: string; stage: IcloudStage; permit?: IcloudPermit };

export interface IcloudSnapshot {
  ok: boolean;
  phase: IcloudPhase;
  busy: boolean;
  digest?: string;
  /** Only once it is verified. */
  alias?: string;
}

/** A job as the iCloud page keeps it. */
export interface IcloudJobState {
  operation: IcloudOperation;
  documentEpoch: string;
  expiresAt: number;
  phase: IcloudPhase;
  busy: boolean;
  attempts: Set<IcloudStage>;
  permits: Set<string>;
  disposed: boolean;
  timer?: ReturnType<typeof setTimeout>;
  base?: string;
  candidate?: string;
  digest?: string;
}

/** A job as the background keeps it. */
export interface BrokerJob {
  readonly lockKey: string;
  readonly sourceTabId: number;
  readonly sourceUrl: string;
  readonly sourceDocumentId: string | null;
  readonly origin: string;
  readonly profileId: string;
  readonly revision: string;
  readonly token: string;
  readonly expires: number;
  sourceCtx: HmeDocumentContext;
  phase: 'pending' | 'ready' | 'failed';
  confirmed: boolean;
  started: boolean;
  sent: boolean;
  working: boolean;
  timer?: ReturnType<typeof setTimeout>;
  // Set once the journal has an operation for the job.
  operation?: JournalOperation;
  plan?: readonly IcloudStage[];
  index?: number;
  awaiting?: boolean;
  approved?: boolean;
  // Set once the iCloud page is open.
  brokerTabId?: number;
  brokerCtx?: HmeDocumentContext;
  brokerClosing?: boolean;
  brokerClosed?: boolean;
  cleanupTimer?: ReturnType<typeof setTimeout>;
  /** The stages that may have reached Apple without an answer. */
  uncertain?: ClaimStage[] | null;
  alias?: string;
  digest?: string;
}

/** A port of the iCloud page that waits until it is known whether its tab is that of a broker. */
export interface HeldPort {
  port: PortLike;
  go(port: PortLike): unknown;
  queue: Untrusted[];
  done: boolean;
  dead: boolean;
  timer: ReturnType<typeof setTimeout>;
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

/** The page that creates an address also takes these, which tests replace. */
export interface CreationPageOptions extends HmePageOptions {
  confirmUse?(message: string): boolean;
  pollIntervalMs?: number;
  now?(): number;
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
