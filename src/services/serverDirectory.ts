import { safeSessionStorage } from '../utils/storage';

export interface DirectoryServerItem {
  host: string;
  name?: string;
}

const MISSKEY_DIRECTORY_CACHE_KEY = 'mizuna_misskey_dir_v1';
const MASTODON_DIRECTORY_CACHE_KEY = 'mizuna_mastodon_dir_v1';

let misskeyMemoryCache: DirectoryServerItem[] | null = null;
let mastodonMemoryCache: DirectoryServerItem[] | null = null;

function readSessionCache(key: string): DirectoryServerItem[] | null {
  try {
    const raw = safeSessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed;
    }
  } catch {
    // ignore
  }
  return null;
}

function writeSessionCache(key: string, items: DirectoryServerItem[]): void {
  try {
    safeSessionStorage.setItem(key, JSON.stringify(items));
  } catch {
    // ignore
  }
}

/**
 * JoinMisskey 公式インスタンス一覧からアクティブな Misskey サーバー候補を取得する（セッションキャッシュ付き）
 */
export async function fetchMisskeyServerDirectory(): Promise<DirectoryServerItem[]> {
  if (misskeyMemoryCache) return misskeyMemoryCache;
  const cached = readSessionCache(MISSKEY_DIRECTORY_CACHE_KEY);
  if (cached) {
    misskeyMemoryCache = cached;
    return cached;
  }

  const res = await fetch('https://instanceapp.misskey.page/instances.json');
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const data = await res.json();
  const list = Array.isArray(data?.instancesInfos) ? data.instancesInfos : [];

  const seen = new Set<string>();
  const items: DirectoryServerItem[] = [];
  const sorted = [...list]
    .filter((item: any) => item && typeof item.url === 'string' && item.isAlive !== false)
    .sort((a: any, b: any) => {
      const aJa = Array.isArray(a.langs) && a.langs.includes('ja') ? 1 : 0;
      const bJa = Array.isArray(b.langs) && b.langs.includes('ja') ? 1 : 0;
      if (aJa !== bJa) return bJa - aJa;
      return Number(b.dru15 ?? b.value ?? 0) - Number(a.dru15 ?? a.value ?? 0);
    });

  for (const entry of sorted) {
    const host = String(entry.url).trim().toLowerCase();
    if (!host || seen.has(host)) continue;
    seen.add(host);
    items.push({
      host,
      name: typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : undefined,
    });
    if (items.length >= 100) break;
  }

  misskeyMemoryCache = items;
  writeSessionCache(MISSKEY_DIRECTORY_CACHE_KEY, items);
  return items;
}

/**
 * Mastodon 公式サーバーディレクトリ API からサーバー候補を取得する（セッションキャッシュ付き）
 */
export async function fetchMastodonServerDirectory(): Promise<DirectoryServerItem[]> {
  if (mastodonMemoryCache) return mastodonMemoryCache;
  const cached = readSessionCache(MASTODON_DIRECTORY_CACHE_KEY);
  if (cached) {
    mastodonMemoryCache = cached;
    return cached;
  }

  const res = await fetch('https://api.joinmastodon.org/servers');
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const data = await res.json();
  const list = Array.isArray(data) ? data : [];

  const seen = new Set<string>();
  const items: DirectoryServerItem[] = [];
  const sorted = [...list]
    .filter((item: any) => item && typeof item.domain === 'string')
    .sort((a: any, b: any) => Number(b.last_week_users ?? 0) - Number(a.last_week_users ?? 0));

  for (const entry of sorted) {
    const host = String(entry.domain).trim().toLowerCase();
    if (!host || seen.has(host)) continue;
    seen.add(host);
    items.push({
      host,
      name: typeof entry.description === 'string' ? undefined : undefined,
    });
    if (items.length >= 100) break;
  }

  mastodonMemoryCache = items;
  writeSessionCache(MASTODON_DIRECTORY_CACHE_KEY, items);
  return items;
}

export function resetServerDirectoryCacheForTest(): void {
  misskeyMemoryCache = null;
  mastodonMemoryCache = null;
  safeSessionStorage.removeItem(MISSKEY_DIRECTORY_CACHE_KEY);
  safeSessionStorage.removeItem(MASTODON_DIRECTORY_CACHE_KEY);
}
