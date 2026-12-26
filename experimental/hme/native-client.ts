import type { BrowserLike } from '../../extension/src/browser-types.ts';
import type { ClaimStage, HmeNativeClient, HmePreferences, HmePreferencesReply, JournalOperation, JournalReply } from './types.ts';

/** A preferences or journal payload before it is checked. */
type Payload = Partial<HmePreferences> & Partial<JournalOperation>;
/** A native reply before it is checked. */
interface RawReply {
  ok?: unknown;
  protocol?: unknown;
  requestId?: unknown;
  reason?: string;
  context: { profileId: string };
  preferences: Payload;
  operation: Payload;
}
interface RequestFields {
  origin?: string;
  operationId?: string;
  stage?: ClaimStage;
  digest?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HASH = /^[0-9a-f]{64}$/;
const REASONS = ['invalid-request', 'unsupported-profile', 'settings-unavailable', 'settings-changed', 'hme-disabled', 'journal-unavailable', 'journal-full', 'invalid-transition', 'profile-mismatch', 'operation-not-found'];
const exact = (value: unknown, keys: string[]) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export function createHmeNativeClient({ browserApi, timeoutMs = 2000 }: { browserApi: BrowserLike; timeoutMs?: number }): HmeNativeClient {
  async function request<Reply>(operation: string, fields: RequestFields = {}): Promise<Reply> {
    const requestId = crypto.randomUUID();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const reply = await Promise.race([
        Promise.resolve().then(() => browserApi.runtime.sendNativeMessage('application.id', { channel: 'ifakerx-hme', protocol: 1, requestId, operation, ...fields })),
        new Promise<never>((resolve, reject) => { timer = setTimeout(() => reject(new Error('native-timeout')), timeoutMs); })
      ]) as unknown as RawReply | null | undefined;
      if (reply?.ok === false && exact(reply, ['ok', 'protocol', 'requestId', 'reason']) && reply.protocol === 1 && reply.requestId === requestId && REASONS.includes(reply.reason!)) throw new Error(reply.reason);
      const payload = operation === 'get-preferences' ? 'preferences' : 'operation';
      if (!exact(reply, ['ok', 'protocol', 'requestId', 'context', payload]) || reply!.ok !== true || reply!.protocol !== 1 || reply!.requestId !== requestId ||
          !exact(reply!.context, ['profileId']) || !(reply!.context.profileId === 'default' || UUID.test(reply!.context.profileId))) throw new Error('invalid-reply');
      const value = reply![payload];
      if (payload === 'preferences') {
        if (!exact(value, ['schemaVersion', 'revision', 'enabled']) || value.schemaVersion !== 1 || !UUID.test(value.revision!) || typeof value.enabled !== 'boolean') throw new Error('invalid-reply');
      } else {
        const keys = ['id', 'origin', 'label', 'salt', 'phase', ...(Object.hasOwn(value || {}, 'digest') ? ['digest'] : [])];
        if (!exact(value, keys) || !UUID.test(value.id!) || typeof value.origin !== 'string' || new URL(value.origin).origin !== value.origin || !value.origin.startsWith('https://') ||
            !HASH.test(value.salt!) || !new RegExp('^iFakerX-hme-v1-[0-9a-f]{64}-' + value.id + '$').test(value.label!) ||
            !['prepared', 'generate-dispatched', 'generated', 'reserve-dispatched', 'confirmed', 'needs-manual-review'].includes(value.phase!) ||
            (value.digest !== undefined && !HASH.test(value.digest)) || (fields.operationId && value.id !== fields.operationId) || (fields.origin && value.origin !== fields.origin)) throw new Error('invalid-reply');
      }
      return reply as unknown as Reply;
    } catch (error) {
      const message = (error as Error | undefined)?.message;
      throw new Error([...REASONS, 'native-timeout', 'invalid-reply'].includes(message!) ? message : 'native-unavailable');
    } finally { clearTimeout(timer); }
  }
  return Object.freeze({
    readPreferences: () => request<HmePreferencesReply>('get-preferences'), begin: (origin: string) => request<JournalReply>('begin', { origin }),
    claim: (operationId: string, stage: ClaimStage) => request<JournalReply>('claim', { operationId, stage }),
    recordCandidate: (operationId: string, digest: string) => request<JournalReply>('record-candidate', { operationId, digest }),
    markUncertain: (operationId: string, stage: ClaimStage) => request<JournalReply>('mark-uncertain', { operationId, stage }),
    markConfirmed: (operationId: string, digest: string) => request<JournalReply>('mark-confirmed', { operationId, digest }),
    readOperation: (operationId: string) => request<JournalReply>('read-operation', { operationId })
  });
}
