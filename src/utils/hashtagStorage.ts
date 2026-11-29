import { safeLocalStorage } from './storage';

const RECENT_HASHTAGS_KEY_PREFIX = 'mizuna_recent_hashtags:';
const MAX_RECENT_HASHTAGS = 24;

/**
 * 指定インスタンスの最近使ったハッシュタグ一覧を取得
 */
export function getRecentHashtags(address: string): string[] {
  if (!address) return [];
  const raw = safeLocalStorage.getItem(`${RECENT_HASHTAGS_KEY_PREFIX}${address}`);
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * 最近使ったハッシュタグを追加（先頭に追加し重複排除、最大24件）
 */
export function addRecentHashtag(address: string, tag: string): string[] {
  const normalized = tag.replace(/^#+/, '').trim();
  if (!address || !normalized) return [];
  const current = getRecentHashtags(address);
  const next = [normalized, ...current.filter((t) => t.toLowerCase() !== normalized.toLowerCase())].slice(
    0,
    MAX_RECENT_HASHTAGS
  );
  try {
    safeLocalStorage.setItem(`${RECENT_HASHTAGS_KEY_PREFIX}${address}`, JSON.stringify(next));
  } catch {
    // storage error ignored
  }
  return next;
}

/**
 * 最近使ったハッシュタグをクリア
 */
export function clearRecentHashtags(address: string): void {
  if (!address) return;
  try {
    safeLocalStorage.removeItem(`${RECENT_HASHTAGS_KEY_PREFIX}${address}`);
  } catch {
    // storage error ignored
  }
}
