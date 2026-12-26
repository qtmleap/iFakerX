// The part of the WebExtension API that this extension uses. Tests pass doubles of it, so nothing here names a global.
// Namespaces and events are declared as present. Code that guards them with `?.` for older hosts or doubles may keep doing so.

/**
 * A value from outside this script: a port or runtime message, or a native reply. Nothing is known of it until it is checked.
 * Reading a property of a primitive gives undefined, so `value?.key` is safe for whatever really arrives.
 */
export type Untrusted = Readonly<Record<string, unknown>> | null | undefined;

export interface EventLike<Listener extends (...args: never[]) => unknown> {
  addListener(listener: Listener): void;
  removeListener(listener: Listener): void;
  hasListener(listener: Listener): boolean;
}

export interface TabLike {
  id?: number;
  /** Absent on pages without host permission. */
  url?: string;
  pendingUrl?: string;
  active: boolean;
  incognito: boolean;
  status?: string;
}

export interface TabChangeLike {
  url?: string;
  status?: string;
}

export interface MessageSenderLike {
  id?: string;
  url?: string;
  frameId?: number;
  documentId?: string;
  tab?: TabLike;
}

export type PortMessageListener = (message: Untrusted, port: PortLike) => unknown;

export interface PortLike {
  readonly name: string;
  /** Only set on the side that receives the connection. */
  readonly sender?: MessageSenderLike;
  readonly onMessage: EventLike<PortMessageListener>;
  readonly onDisconnect: EventLike<(port: PortLike) => unknown>;
  postMessage(message: object): void;
  disconnect(): void;
}

/** What the listener returns, or its promise resolves to, answers the message. */
export type RuntimeMessageListener = (message: Untrusted, sender: MessageSenderLike) => unknown;
export type ConnectListener = (port: PortLike) => unknown;

export interface RuntimeLike {
  readonly id: string;
  readonly onMessage: EventLike<RuntimeMessageListener>;
  readonly onConnect: EventLike<ConnectListener>;
  readonly onInstalled: EventLike<() => unknown>;
  readonly onStartup: EventLike<() => unknown>;
  getURL(path: string): string;
  getManifest(): { version: string };
  connect(info: { name: string }): PortLike;
  sendMessage(message: object): Promise<Untrusted>;
  sendNativeMessage(application: string, message: object): Promise<Untrusted>;
  openOptionsPage(): Promise<void>;
}

export interface StorageAreaLike {
  get(keys: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export type StorageChangesLike = Record<string, { oldValue?: unknown; newValue?: unknown }>;

export interface StorageLike {
  readonly local: StorageAreaLike;
  readonly onChanged: EventLike<(changes: StorageChangesLike, area: string) => unknown>;
}

export type TabUpdatedListener = (tabId: number, change: TabChangeLike, tab: TabLike) => unknown;
export type TabRemovedListener = (tabId: number) => unknown;

export interface TabsLike {
  readonly onUpdated: EventLike<TabUpdatedListener>;
  readonly onRemoved: EventLike<TabRemovedListener>;
  get(tabId: number): Promise<TabLike>;
  query(filter: { active?: boolean; currentWindow?: boolean }): Promise<TabLike[]>;
  create(properties: { url: string; active?: boolean }): Promise<TabLike>;
  update(tabId: number, properties: { active?: boolean; url?: string }): Promise<TabLike>;
  remove(tabId: number): Promise<void>;
  sendMessage(tabId: number, message: object): Promise<Untrusted>;
}

export interface OriginPermissions {
  origins?: string[];
}

export interface PermissionsLike {
  readonly onAdded: EventLike<(permissions: OriginPermissions) => unknown>;
  readonly onRemoved: EventLike<(permissions: OriginPermissions) => unknown>;
  contains(permissions: OriginPermissions): Promise<boolean>;
}

export interface InjectionResultLike<Result> {
  frameId?: number;
  documentId?: string;
  result?: Result;
}

export interface ScriptInjection<Args extends unknown[], Result> {
  target: { tabId: number; frameIds?: number[] };
  world?: 'MAIN' | 'ISOLATED';
  func: (...args: Args) => Result;
  args: Args;
}

export interface ScriptingLike {
  getRegisteredContentScripts(): Promise<{ id: string }[]>;
  unregisterContentScripts(filter: { ids: string[] }): Promise<void>;
  executeScript<Args extends unknown[], Result>(injection: ScriptInjection<Args, Result>): Promise<InjectionResultLike<Awaited<Result>>[]>;
}

export interface I18nLike {
  getUILanguage(): string;
  /** An empty string for an unknown key. */
  getMessage(key: string, substitutions?: string | string[]): string;
}

/** The API as the background and the extension's own pages see it. */
export interface BrowserLike {
  readonly runtime: RuntimeLike;
  readonly storage: StorageLike;
  readonly tabs: TabsLike;
  readonly permissions: PermissionsLike;
  readonly scripting: ScriptingLike;
  readonly i18n: I18nLike;
}

/** The API as a content script sees it. */
export type PageBrowserLike = Pick<BrowserLike, 'runtime' | 'i18n'>;
