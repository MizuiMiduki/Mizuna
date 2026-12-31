import { safeLocalStorage, safeSessionStorage } from './storage';

const LOCAL_CACHE_EXACT_KEYS = new Set(['mizuna_avatar_palette_cache_v1']);
const LOCAL_CACHE_PREFIXES = ['mizuna_dm_convos_v1_', 'misskey_user_id_'];

function clearLocalPageCaches(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key) continue;
      if (
        LOCAL_CACHE_EXACT_KEYS.has(key) ||
        LOCAL_CACHE_PREFIXES.some((prefix) => key.startsWith(prefix))
      ) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      safeLocalStorage.removeItem(key);
    }
  } catch {
    // ignore localStorage access errors
  }
}

async function revalidateHttpPageCache(pageUrl: URL): Promise<void> {
  if (typeof fetch !== 'function') return;
  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? window.setTimeout(() => controller.abort(), 1500) : undefined;
    try {
      const cleanPageUrl = new URL(pageUrl.pathname || '/', pageUrl.origin).toString();
      const versionUrl = new URL('/version.json', pageUrl.origin).toString();
      await Promise.allSettled([
        fetch(cleanPageUrl, {
          cache: 'reload',
          credentials: 'same-origin',
          signal: controller?.signal,
        }),
        fetch(versionUrl, {
          cache: 'reload',
          credentials: 'same-origin',
          signal: controller?.signal,
        }),
      ]);
    } finally {
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
    }
  } catch {
    // ignore network errors during cache revalidation
  }
}

/**
 * Service Worker 登録解除・CacheStorage 消去・ページ/セッションキャッシュクリア・HTTP キャッシュ再検証を行い、最新状態でリロードする
 * （アカウント情報・下書き・設定を保存している IndexedDB は保持する）
 */
export async function clearAppCacheAndReload(): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker) {
      try {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map((reg) => reg.unregister()));
      } catch (swErr) {
        console.warn('Service Worker unregister failed:', swErr);
      }
    }

    if (typeof caches !== 'undefined') {
      try {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      } catch (cacheErr) {
        console.warn('CacheStorage delete failed:', cacheErr);
      }
    }

    safeSessionStorage.clear();
    clearLocalPageCaches();

    const url = new URL(window.location.href);
    url.searchParams.delete('shortcut');
    await revalidateHttpPageCache(url);

    url.searchParams.set('reload', Date.now().toString());
    window.location.replace(url.toString());
  } catch (e) {
    console.error('Clear cache failed:', e);
    window.location.reload();
  }
}

export type PwaShortcutAction = 'drafts' | 'history' | 'accounts' | 'clear_cache';

const VALID_SHORTCUTS = new Set<string>(['drafts', 'history', 'accounts', 'clear_cache']);

/**
 * URL クエリパラメータから PWA ショートカットアクションを解析する
 */
export function parsePwaShortcutParam(search: string): PwaShortcutAction | null {
  try {
    const params = new URLSearchParams(search);
    const val = params.get('shortcut');
    if (val && VALID_SHORTCUTS.has(val)) {
      return val as PwaShortcutAction;
    }
  } catch {
    // ignore
  }
  return null;
}
