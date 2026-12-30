// Shared domain types and the messages between the page, the popup, the settings page, the background and the native app.
// Types only: importing this file runs nothing. Inbound messages arrive as `Untrusted` and only have these shapes once checked.
import type { PhoneData } from '../phone-data.js';
import type { MessageSenderLike, PortLike, StorageChangesLike, TabChangeLike, Untrusted } from './browser-types.ts';
import type { ScanResult, FillResult } from './analyzer-types.ts';

export type { PhoneData } from '../phone-data.js';

// Location

export type LocationProfile = Readonly<{ kind: 'debug-local' } | { kind: 'debug-lan'; origin: string } | { kind: 'permission-scoped-https' }>;
export type LocationLike = Pick<URL, 'href' | 'origin' | 'protocol' | 'hostname'>;

// Candidates

export type NameStyle = 'any' | 'male' | 'female' | 'neutral';
/** One name: its spelling, its reading in katakana, and its reading in lowercase romaji. */
export type NameTuple = [spelling: string, kana: string, romaji: string];
/** The content of data/names.json, which scripts/prepare-name-data.py writes. */
export type NameData = Record<'family' | 'male' | 'female' | 'neutral', NameTuple[]>;
export type NamePools = Readonly<Record<'family' | NameStyle, readonly (readonly [...NameTuple])[]>>;
/** The random numbers alone. The phone data also needs a digest, which the platform supplies when `subtle` is missing. */
export type RandomSource = Pick<Crypto, 'getRandomValues'>;
export type CryptoSource = RandomSource & Partial<Pick<Crypto, 'subtle'>>;

/** The name of a generated person, as the background draws it. */
export interface PersonProfile {
  family: string;
  given: string;
  familyKana: string;
  givenKana: string;
  romaji: string;
}

export interface AddressRecord {
  postalCode: string;
  prefecture: string;
  city: string;
  town: string;
}

export interface AddressFile {
  path: string;
  prefecture: string;
  count: number;
}

export interface AddressIndex {
  version: 1;
  files: AddressFile[];
  total: number;
}

export interface AddressShard {
  prefecture: string;
  rows: [postalCode: string, city: string, town: string][];
}

export interface CandidateName {
  family: string;
  given: string;
  familyKana: string;
  givenKana: string;
  fullName: string;
  fullKana: string;
  username: string;
}

/** The name is absent when the form needs none, and the password null when no password meets the rules of the form. */
export interface Candidate extends Partial<CandidateName>, Partial<AddressRecord> {
  password: string | null;
  birthday: string;
  tel?: string;
}

export interface CandidateOptions {
  crypto?: RandomSource;
  nameStyle?: NameStyle;
  usernameSeparator?: string;
  passwordPolicy?: PasswordPolicy;
  passwordConstraints?: PasswordConstraints;
}

export type NameLoader = (nameStyle: NameStyle) => Promise<PersonProfile>;
export type CandidateGenerator = (options?: CandidateOptions, loaders?: { loadName?: NameLoader }) => Promise<Candidate>;

// Phone numbers

/** The parsed payload of the phone data. */
export interface PhonePayload {
  version: 1;
  asOf: string;
  expiresAt: string;
  prefixes: string[];
  sources: { url: string; sha256: string }[];
}

/** The unassigned prefixes and the time in which they may be used. */
export type PhonePolicy = Readonly<{ start: number; deadline: number; prefixes: readonly string[] }>;
export type PhoneStatus = 'valid' | 'invalid' | 'not-yet-valid' | 'expired';

export interface PhoneInspection {
  status: PhoneStatus;
  asOf: string | null;
  expiresAt: string | null;
  daysRemaining: number | null;
  policy: PhonePolicy | null;
}

/** The data that the last number was generated from, as it was when it was verified. */
export interface PhoneSnapshot {
  data: PhoneData;
  payload: string;
  sha256: string;
  policy: PhonePolicy;
}

// Passwords

export type CharacterKind = 'digits' | 'lowercase' | 'uppercase' | 'symbols';
export type PasswordPolicy = { length: number } & Record<CharacterKind, boolean>;

/** What a form demands of a password. Null is no limit. */
export interface PasswordConstraints {
  minimum: number;
  maximum: number | null;
  allowed: string | null;
  /** Classes of characters, each of which needs one. */
  required: string[];
  maxConsecutive: number | null;
  unsupported: boolean;
}

export type PatternConstraints = Pick<PasswordConstraints, 'minimum' | 'maximum' | 'required'> & { allowed: string };

/** The characters that a part of a pattern stands for, and where it ends. */
export interface CharacterToken {
  text: string;
  end: number;
}

// Settings

export type Trigger = 'manual' | 'focus' | 'load';
export type FillMode = 'confirm' | 'auto';

export interface SiteBehavior {
  trigger: Trigger;
  mode: FillMode;
  autoApproved: boolean;
  fillPassword: boolean;
  fillTel: boolean;
  nameStyle: NameStyle;
  passwordPolicy?: PasswordPolicy;
}

export type DefaultBehavior = SiteBehavior & { trigger: Exclude<Trigger, 'manual'> };
export type SiteOverride = SiteBehavior & { origin: string };

export interface SiteSettings {
  version: 3;
  scopeConfirmed: boolean;
  excludedOrigins: string[];
  siteOverrides: SiteOverride[];
  defaultBehavior?: DefaultBehavior;
}

/** What the settings mean for one site. */
export interface Policy extends SiteBehavior {
  origin: string | null;
  enabled: boolean;
  excluded: boolean;
  passwordPolicy: PasswordPolicy;
}

export type SettingsCommandBody = { type: 'reset' } | { type: 'exclude-add'; origin: string } | { type: 'exclude-remove'; origin: string } |
  { type: 'override-set'; record: SiteOverride } | { type: 'override-remove'; origin: string };
export type SettingsCommandType = SettingsCommandBody['type'];
export type SettingsCommand = SettingsCommandBody & { expectedRevision: string };

// The settings of the native app

export type NativeError = 'native-settings-absent' | 'native-unavailable' | 'native-invalid-settings' | 'native-unsupported' |
  'native-invalid-request' | 'native-profile-unavailable' | 'native-already-active' | 'native-busy' | 'migration-pending' |
  'migration-missing' | 'migration-stale' | 'stale-settings';
export type NativeFailure = NativeError | 'native-timeout';

export type MigrationReceipt = { kind: 'fresh' } | { kind: 'imported'; candidateId: string; sourceProfile: string; hash: string };

export interface NativeSnapshot {
  schemaVersion: 1;
  revision: string;
  policy: SiteSettings;
  migrationReceipt?: MigrationReceipt;
}

export type NativeReadResult = { state: 'ok'; settings: SiteSettings; nativeRevision: string; canStageLegacy?: boolean } |
  { state: NativeFailure; settings: null; nativeRevision: null };
export type NativeStageResult = { state: 'ok'; candidateId: string; candidateHash: string } | { state: NativeFailure };

export interface NativeSettings {
  read(): Promise<NativeReadResult>;
  stageImport(policy: SiteSettings): Promise<NativeStageResult>;
}

/** The settings as they were last read, from the native app or from the storage of the extension. */
export type StoredSettings = Readonly<{ state: 'ok' | 'absent'; settings: SiteSettings; legacyPresent: boolean; nativeRevision?: string; canStageLegacy?: boolean } |
  { state: 'invalid' | 'unreadable' | NativeFailure; settings: null; legacyPresent: boolean; nativeRevision?: null }>;

// Messages of the page port

export type Protocol = 4;
export interface Denied {
  ok: false;
  reason: string;
}
export type PageOperation = 'scan' | 'generate' | 'fill';

export interface Authorization {
  ok: true;
  revision: string;
  origin: string;
  documentEpoch: string;
  /** Counts the addresses that the tab has shown for the document, also those that the page itself was not told of. */
  routeGeneration: number;
  /** Whether that count changed while the request was being answered. */
  routeMoved: boolean;
  policy: Policy;
}
export type AuthorizationResult = Authorization | Denied;

export type PageRequestBody = { type: 'authorize'; operation: PageOperation } | { type: 'address' } | { type: 'name'; nameStyle: NameStyle };
export type PageRequestType = PageRequestBody['type'];
export type PageRequest = PageRequestBody & { protocol: Protocol; requestId: number };
/** The response to each request of the page. */
export interface PageResponses {
  authorize: AuthorizationResult;
  address: { ok: true; address: AddressRecord } | Denied;
  name: { ok: true; name: PersonProfile } | Denied;
}
export type PageResponseBody = PageResponses[PageRequestType];
export type PageResponse = PageResponseBody & { protocol: Protocol; type: 'response'; requestId: number };

export interface StopMessage {
  protocol: Protocol;
  type: 'stop' | 'stop-ack';
  stopId: string;
}

// Messages of the popup and the settings page

/** How many documents confirmed that they stopped, and how many need a reload because they did not. */
export interface StopSummary {
  acknowledged: number;
  reloadNeeded: number;
}
export type StopOutcome = 'acknowledged' | 'reload-needed' | 'closed';

export type BackgroundMessageBody = { type: 'ui-state' } | { type: 'ui-change'; command: SettingsCommand } | { type: 'popup-target'; tabId: number };
export type BackgroundMessage = BackgroundMessageBody & { protocol: Protocol };

export interface SettingsState {
  revision: string;
  state: 'ok' | 'absent' | 'invalid' | 'unreadable';
  readOnly: boolean;
  source: 'native' | 'local';
  nativeError?: string;
  settings: SiteSettings | null;
  legacyPresent: boolean;
  stops: StopSummary;
}
export type SettingsStateResponse = ({ ok: true } & SettingsState) | Denied;

export interface SettingsChange {
  ok: true;
  revision: string;
  saved: true;
  stop: StopSummary;
}
export type SettingsChangeResponse = SettingsChange | Denied;
export type PopupTargetResponse = { ok: true; documentEpoch: string } | Denied;

export type PageActionName = PageOperation | 'state';
export interface PageActionArguments {
  nameStyle?: NameStyle;
  fillPassword?: boolean;
  fillTel?: boolean;
}

export interface PageActionMessage {
  protocol: Protocol;
  type: 'page-action';
  action: PageActionName;
  args: PageActionArguments;
  documentEpoch: string;
}

export type PageStateResponse = { ok: true; policy: Policy } | Denied;
export type GenerateResponse = { ok: true; candidate: Candidate; policy: Policy; addressWarning: boolean } | Denied;
/** The response to each action of the popup. */
export interface PageActionResponses {
  state: PageStateResponse;
  generate: GenerateResponse;
  scan: ScanResult | Denied;
  fill: FillResult | Denied;
}

// The background

/** A document that is bound to the background by its port. */
export interface DocumentContext {
  readonly port: PortLike;
  readonly tabId: number;
  readonly origin: string;
  /** The address that the tab showed last. */
  url: string;
  routeGeneration: number;
  readonly documentEpoch: string;
  readonly documentId: string | null;
  readonly stops: Map<string, { resolve: (outcome: StopOutcome) => void; timer: ReturnType<typeof setTimeout> }>;
  live: boolean;
  revoked: boolean;
}

export interface SiteAuthority {
  getState(): Promise<SettingsState>;
  changePolicy(command: Untrusted | SettingsCommand, sender: MessageSenderLike): Promise<SettingsChange>;
  bindDocument(port: PortLike): DocumentContext | null;
  authorize(context: DocumentContext, operation: unknown): Promise<AuthorizationResult>;
  getAddress(context: DocumentContext): Promise<AddressRecord>;
  getName(context: DocumentContext, nameStyle: NameStyle): Promise<PersonProfile>;
  targetFor(tabId: unknown, sender: MessageSenderLike): Promise<PopupTargetResponse>;
  stopOrigin(origin: string): Promise<StopSummary>;
  invalidateDocument(context: DocumentContext, options?: { disconnected?: boolean }): Promise<StopOutcome>;
  invalidateAll(): Promise<StopOutcome[]>;
  acknowledgeStop(context: DocumentContext, stopId: unknown): boolean;
  reconcile(): Promise<boolean>;
  isUiSender(sender: MessageSenderLike): boolean;
  storageChanged(changes: StorageChangesLike, area?: string): void;
  permissionsChanged(): void;
  tabChanged(tabId: number, change: TabChangeLike): void;
  tabRemoved(tabId: number): void;
}

// Translations

export interface CatalogEntry {
  message: string;
  placeholders?: Record<string, { content?: string }>;
}
export type Catalog = Record<string, CatalogEntry>;
export type Catalogs = Partial<Record<string, Catalog>>;
export type Translator = (key: string, substitutions?: readonly unknown[]) => string;
