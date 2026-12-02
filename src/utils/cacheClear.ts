import { safeSessionStorage } from './storage';

/**
 * Service Worker 登録解除・CacheStorage 消去・セッションクリアを行い、最新状態でリロードする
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

    const url = new URL(window.location.href);
    url.searchParams.delete('shortcut');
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
