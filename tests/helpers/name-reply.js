import { pickName } from '../../extension/src/name-candidate.ts';

// What the real background answers to a page's `name` request.
export const nameReply = message => ({ ok: true, name: pickName({ nameStyle: message.nameStyle }) });
