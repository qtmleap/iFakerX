// What the analyzer modules hand to each other and to the page scripts. Types only: importing this file runs nothing.
import type { LocationLike, PasswordConstraints } from './types.ts';

/**
 * A listed control of a form. It has the members of every kind of control, although an input has no options and a select no
 * maxLength, because the analyzer checks `localName` and `type` before it reads one, and compares what may be undefined.
 * Take controls from the page as `[...form.elements] as FormControl[]`.
 */
export interface FormControl extends HTMLInputElement {
  readonly options: HTMLOptionsCollection;
  selectedIndex: number;
}

/** What the page says somewhere, if it does. */
export type PageText = string | null | undefined;

// Roles

export type NameRole = 'family' | 'given' | 'fullName' | 'familyKana' | 'givenKana' | 'fullKana' | 'username';
export type KanaRole = 'familyKana' | 'givenKana' | 'fullKana';
export type AddressRole = 'postal' | 'prefecture' | 'city' | 'town';
export type PasswordRole = 'newPassword' | 'confirmPassword';
export type FieldRole = NameRole | AddressRole | PasswordRole | 'birthday' | 'tel';
/** What a control may be recognized as. Passwords are found by the form around them instead. */
export type StatedRoleName = Exclude<FieldRole, PasswordRole> | 'unsupported';

export type FieldSource = 'autocomplete' | 'label';
export type PasswordSource = 'autocomplete' | 'signup-context';
export type KanaScript = 'kata' | 'hira';

export interface StatedRole {
  role: StatedRoleName | null;
  source?: FieldSource;
  kana?: KanaScript;
  /** Stated by the token address-line1. */
  line1?: boolean;
  ambiguous?: true;
  /** Set together with `ambiguous`. */
  candidates?: StatedRoleName[];
}

export interface ResolvedRole extends StatedRole {
  emailLabel: boolean;
  /** A username control that wants an address. */
  email?: true;
}

/** `scoped` is stated by the tokens alone, `foreign` by the page around the control. */
export interface AutocompleteContext {
  sections: string;
  scoped: boolean;
  foreign: boolean;
}

export interface FieldDescription {
  target: string;
  label: string;
}

// Why a control is left alone

export type LockReason = 'disabled' | 'readonly' | 'inert';
export type IneligibleReason = 'hidden' | LockReason;
export type PlanFailure = 'no-value' | 'no-option' | 'incompatible' | 'phone-unavailable';
export type SkipReason = IneligibleReason | PlanFailure | 'unsupported' | 'incomplete' | 'ambiguous' | 'redundant' | 'duplicate' |
  'email' | 'nonempty' | 'rejected';

export interface SkippedField extends FieldDescription {
  reason: SkipReason;
  /** Only set for an email control. */
  role?: 'email';
}

// Values spread over several controls

export type DatePart = 'year' | 'month' | 'day';
export type PostalPart = 'head' | 'tail';
export type PhonePart = 'area' | 'exchange' | 'line';
export type SplitPart = DatePart | PostalPart | PhonePart;
export type SplitRole = 'birthday' | 'postal' | 'tel';

export interface SplitMember {
  el: FormControl;
  /** Absent for the first box of a split that was not understood, which is always foreign. */
  part?: SplitPart;
}

export interface SplitGroup {
  role: SplitRole;
  foreign: boolean;
  members: SplitMember[];
}

export interface SplitInspector {
  roleOf(el: FormControl): StatedRoleName | null;
  isVisible(el: FormControl): boolean;
}

export interface TextChunk {
  key: string;
  foreign: boolean;
  heading: Element | null;
  parent: HTMLElement;
}

export interface FieldWithText {
  el: FormControl;
  /** The text between this field and the previous one. */
  before: TextChunk[];
}

export interface FormText {
  fields: FieldWithText[];
  trailing: TextChunk[];
}

export interface DatePartGuess {
  part: DatePart;
  birthday?: boolean;
  explicit?: boolean;
  conflict?: boolean;
  named?: boolean;
}

// Headings and ownership

export type MemoKind = 'forms' | 'fields' | 'data' | 'first' | 'offers' | 'images' | 'grouped' | 'registration' | 'rank' | 'field' |
  'titled' | 'vetoApart' | 'apart' | 'outline' | 'own' | 'vetoTitle' | 'title' | 'before' | 'masthead' | 'opening' | 'texts' |
  'benefits' | 'tables' | 'captions';

/** Results of `memo`, by what they say about a node. `memo` knows the type of its own results, which this does not. */
export type MemoStore = { [Kind in MemoKind]?: Map<unknown, unknown> };

/** What holds for all forms during one look at the page. */
export interface PageRecord extends MemoStore {
  /** The place of each heading, form and control. Absent when the page has a single form. */
  order?: Map<Node, number>;
}

/** What holds for one form. Without `page` it also keeps what holds for all. */
export interface FormCache extends MemoStore {
  page?: PageRecord;
}

export interface HeadingOutline {
  headings: HTMLElement[];
  /** The forms next to each heading that lay claim to it: the one before it, if any, then those behind it. */
  claims: Map<Element, (HTMLFormElement | undefined)[]>;
  /** For each form the headings since the last one that lays claim to any, as start and end. */
  spans: Map<HTMLFormElement, [start: number, end: number]>;
}

/** A heading that may cover fields of the form. */
export interface HeadingRecord {
  heading: HTMLElement;
  /** The block that holds its fields. */
  block: HTMLElement;
  rank: number;
  foreign: boolean;
  /** Whether it ends what an earlier heading of its rank covers. */
  ends: boolean;
}

export interface OwnershipScope {
  cache: FormCache;
  /** Whether a group around the form is about someone else. */
  grouped?: boolean;
  /** Last first, and empty when no heading is about someone else. */
  parts: HeadingRecord[];
}

/** Kept while the page is read once, so it must not outlive a write. Start one with `new Map()`. */
export type OwnershipScan = Map<HTMLFormElement, OwnershipScope> & MemoStore;

export interface CellPlace {
  cell: HTMLTableCellElement;
  group: ParentNode | null;
  row: number;
  start: number;
  end: number;
  /** The row after its last one, or Infinity for one that reaches the end of its group. */
  last: number;
}

export interface TableRecord {
  places: Map<Element, CellPlace>;
  headers: HTMLTableCellElement[];
  spans: CellPlace[];
  columns: (CellPlace & { head: boolean })[];
}

// The form as a registration

export interface PasswordSignals {
  current: boolean;
  /** All new passwords of the form. */
  marked: FormControl[];
  /** Those of the registrant. */
  fresh: FormControl[];
}

export interface ScopedHeadings {
  headings: string[];
  outer: string[];
  positiveHeadings: string[];
  own: Set<string>;
}

export interface FormAction {
  control: FormControl;
  texts: string[];
  link: boolean;
  submits: boolean;
}

export interface UsernameHint {
  kind: 'username';
  plain?: true;
}

export interface PasswordHint {
  kind: 'password';
  minimum: number;
  maximum: number;
}

export type HintConstraint = UsernameHint | PasswordHint;

export interface ControlHint {
  control: FormControl;
  text: string;
  constraint: HintConstraint | null;
}

export interface GenerationOptions {
  usernameSeparator?: '_';
  passwordConstraints?: PasswordConstraints;
}

export interface FormContext {
  form: HTMLFormElement;
  negative: boolean;
  candidate: boolean;
  passwordControls: FormControl[];
  passwordSource: PasswordSource;
  hints: ControlHint[];
  /** Changes with anything that the analysis of the form depends on. */
  formEvidenceKey: string;
  generationOptions: Readonly<GenerationOptions>;
}

export type SignupFailure = 'ambiguous-forms' | 'login-form' | 'no-signup-form';
export type SignupContext = ({ ok: true } & FormContext) | { ok: false; reason: SignupFailure };

// Analysis, scan and fill

export interface AnalyzedField {
  el: FormControl;
  role: FieldRole;
  source: FieldSource | undefined;
  part?: SplitPart;
  kana?: KanaScript;
  line1?: boolean;
  passwordSource?: PasswordSource;
  hintConstraint?: HintConstraint | null;
  /** How the control was described in the scan that a fill has to match. */
  preview?: FieldDescription;
}

export type AnalysisFailure = SignupFailure | 'not-top-frame' | 'origin-not-allowed' | 'nothing-to-fill';

export interface FormAnalysisSuccess {
  ok: true;
  form: HTMLFormElement;
  entries: AnalyzedField[];
  skipped: SkippedField[];
  formEvidenceKey: string;
  generationOptions: Readonly<GenerationOptions>;
}

export type FormAnalysis = FormAnalysisSuccess | { ok: false; reason: AnalysisFailure; skipped?: SkippedField[] };

/** By the role of a field, or for an address by the name of its value. An unusable generated password is null. */
export type FillValues = { readonly [Key in NameRole | 'password' | 'birthday' | 'tel' | 'postalCode' | 'prefecture' | 'city' | 'town']?: string | null };

export interface FillOptions {
  fillPassword?: boolean;
  fillTel?: boolean;
  /** Whether a username may be respelled to fit the form. */
  generatedUsername?: boolean;
}

export interface FillPreview {
  values: FillValues;
  options: FillOptions;
}

/** What to write: an option, the number of a date option, or a value. `whole` is the number that a part of one belongs to. */
export interface PlanItem {
  option?: HTMLOptionElement;
  number?: number;
  value?: string;
  whole?: string;
}

export type FillPlan = Map<AnalyzedField, PlanItem>;
export type GroupPlan = { plan: FillPlan; reason?: undefined } | { plan?: undefined; reason: PlanFailure };

/** The text a fill would write to a field, or why it would skip it. Neither when the options leave it out. */
export interface PlanOutcome {
  value?: string;
  reason?: SkipReason;
}

export interface ScanState extends FormAnalysisSuccess {
  outcomes?: Map<AnalyzedField, PlanOutcome> | null;
}

export interface ScannedField extends FieldDescription, PlanOutcome {
  role: FieldRole;
  source: FieldSource | undefined;
}

export type ScanResult = { ok: true; form: string; fields: ScannedField[]; skipped: SkippedField[] } |
  { ok: false; reason: AnalysisFailure; fields: ScannedField[]; skipped: SkippedField[] };

export interface FilledField extends FieldDescription {
  role: FieldRole;
}

export type FillResult = { ok: true; filled: FilledField[]; skipped: SkippedField[] } |
  { ok: false; reason: 'no-scan' | 'stale'; filled?: FilledField[]; skipped?: SkippedField[] };

export interface AnalyzerSession {
  isAllowedLocation(location: LocationLike | null): boolean;
  inspectDocument(document: Document): FormAnalysis;
  scanDocument(document: Document, preview?: FillPreview | null): ScanResult;
  fillScanned(document: Document, values: FillValues, options?: FillOptions): FillResult;
}

/** The exports of analyzer.ts that the page scripts use. */
export interface Analyzer extends AnalyzerSession {
  countFillable(entries: AnalyzedField[], values: FillValues, options?: FillOptions): number;
  createAnalyzerSession?(): AnalyzerSession;
}

// The bounded reading of an untrusted `pattern` attribute in analyzer-values.ts

/** The ASCII characters of an atom as a bit mask. Null is unknown, which is disjoint from nothing. */
export type CharacterSet = bigint | null;

export interface PatternAtom {
  group: boolean;
  paths: number;
  work: number;
  repeats: boolean;
  alternation: boolean;
  delimited: boolean;
  set: CharacterSet;
}

export interface PatternSequence {
  paths: number;
  work: number;
  atom: PatternAtom | null;
  run: { set: CharacterSet; counts: number } | null;
  shape: { set: CharacterSet; bare: boolean }[];
}

export interface PatternGroup {
  lookahead: boolean;
  sequence: PatternSequence;
  paths: number;
  work: number;
  repeats: boolean;
  alternation: boolean;
}
