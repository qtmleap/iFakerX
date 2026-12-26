// The stateless constants and checks of the background that creates anonymous addresses.
import type { BrokerRequestType, IcloudStage } from './types.ts';

export const HME_PORT = 'ifakerx-hme-v1';
export const CORE_PORT = 'ifakerx-page-v4';
export const ICLOUD = 'https://www.icloud.com';
export const TTL_MS = 120000;
export const HOLD_MS = 2000;
export const HOLD_MAX = 16;
export const HOLD_QUEUE_MAX = 8;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const HASH = /^[0-9a-f]{64}$/;
export const TYPES: BrokerRequestType[] = ['eligibility', 'begin', 'approve-create', 'poll', 'fresh-fill', 'cancel'];
export const REASONS = ['invalid-document', 'hme-disabled', 'profile-mismatch', 'settings-unavailable', 'site-excluded', 'needs-permission', 'authorization-unavailable',
  'invalid-request', 'invalid-token', 'not-ready', 'unsupported-operation', 'broker-unavailable', 'expired', 'native-unavailable', 'native-timeout',
  'settings-changed', 'journal-unavailable', 'journal-full', 'invalid-transition', 'operation-not-found', 'invalid-reply', 'unsupported-profile'];
export const BEFORE_RESERVE: readonly IcloudStage[] = ['validate', 'list', 'generate', 'reserve', 'verify'];
export const exact = (value: unknown, keys: string[]) => !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
export const reasonOf = (error: unknown) => { const message = (error as Error | undefined)?.message; return REASONS.includes(message!) ? message! : 'request-failed'; };
export const close = (port: { disconnect(): void }) => { try { port.disconnect(); } catch {} };
export const originOf = (url: string | undefined) => { try { return new URL(url!).origin; } catch { return null; } };
