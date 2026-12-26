import type { LocationLike, LocationProfile } from '../extension/src/types.ts';

export const PROFILE: LocationProfile = Object.freeze({ kind: 'permission-scoped-https' });

export function normalizeSiteOrigin(input: unknown, profile: LocationProfile | null = PROFILE): string {
  if (profile?.kind !== 'permission-scoped-https' || typeof input !== 'string') throw new Error('公開HTTPSサイトの URL を入力してください。');
  const value = input.trim();
  const authority = /^https:\/\/([^/?#]+)/i.exec(value)?.[1];
  // ICU versions disagree on doubled joiners; refuse them (raw or percent-encoded) before parsing, as NativeOrigin.swift does.
  const doubledJoiner = /(?:[\u200c\u200d]|%e2%80%8[cd]){2}/i;
  if (!authority || /[\s\\*]/.test(value) || authority.includes('@') || doubledJoiner.test(authority)) throw new Error('ユーザー情報やワイルドカードのないHTTPS URLを入力してください。');
  const location = new URL(value);
  if (location.protocol !== 'https:' || location.username || location.password || location.hostname.endsWith('.') ||
      !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(location.hostname) ||
      /^[\d.]+$/.test(location.hostname) || /(?:^|\.)(?:localhost|local|internal|home|lan)$/.test(location.hostname)) {
    throw new Error('公開HTTPSサイトの URL を入力してください。');
  }
  return location.origin;
}

export function isProfileLocation(location: LocationLike | null | undefined, profile: LocationProfile | null = PROFILE): boolean {
  try { return normalizeSiteOrigin(location?.href, profile) === location!.origin; }
  catch { return false; }
}
