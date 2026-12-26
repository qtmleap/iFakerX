import type { LocationLike, LocationProfile } from './types.ts';

// The build replaces this line with the profile that it was given, so the statement stays on one line and ends with `);`.
export const PROFILE = Object.freeze({ kind: 'debug-local' } as LocationProfile);

export function normalizeSiteOrigin(input: unknown, profile: LocationProfile | null = PROFILE): string {
  if (typeof input !== 'string') throw new Error('HTTPS の URL を入力してください。');
  const value = input.trim();
  const authority = /^https?:\/\/([^/?#]+)/i.exec(value)?.[1];
  if (!authority || /[\s\\*]/.test(value) || authority.includes('@')) throw new Error('ユーザー情報やワイルドカードのない URL を入力してください。');
  const location = new URL(value);
  if (location.username || location.password || location.hostname.endsWith('.')) throw new Error('末尾ドットやユーザー情報は使用できません。');
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  if (profile?.kind === 'debug-local' && location.protocol === 'http:' && loopback) return location.origin;
  if (profile?.kind === 'debug-lan' && location.protocol === 'http:' && (loopback || location.origin === profile.origin)) return location.origin;
  if (!['debug-local', 'debug-lan', 'permission-scoped-https'].includes(profile?.kind!) || location.protocol !== 'https:' ||
      !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(location.hostname) ||
      /^[\d.]+$/.test(location.hostname) || /(?:^|\.)(?:localhost|local|internal|home|lan)$/.test(location.hostname)) {
    throw new Error('公開HTTPSサイトの URL を入力してください。');
  }
  return location.origin;
}

export function isProfileLocation(location: LocationLike | null | undefined, profile: LocationProfile | null = PROFILE): boolean {
  try {
    normalizeSiteOrigin(location?.href, profile);
    if (profile!.kind === 'permission-scoped-https') return location!.protocol === 'https:';
    return location!.protocol === 'http:' && (['localhost', '127.0.0.1'].includes(location!.hostname) ||
      (profile!.kind === 'debug-lan' && location!.origin === profile!.origin));
  } catch {
    return false;
  }
}
