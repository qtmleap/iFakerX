import { pickName } from '../../extension/name-candidate.js';

// What the real background answers to a page's `name` request.
export const nameReply = message => ({ ok: true, name: pickName({ nameStyle: message.nameStyle }) });
