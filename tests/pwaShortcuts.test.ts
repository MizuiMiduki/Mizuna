import { describe, it, expect, vi, beforeEach } from 'vitest';
import manifestJson from '../public/manifest.json';
import manifestCanaryJson from '../public/manifest-canary.json';
import { clearAppCacheAndReload, parsePwaShortcutParam } from '../src/utils/cacheClear';

describe('PWA App Shortcuts & Cache Clear', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('parses valid shortcut query parameters', () => {
    expect(parsePwaShortcutParam('?shortcut=clear_cache')).toBe('clear_cache');
    expect(parsePwaShortcutParam('?shortcut=drafts')).toBe('drafts');
    expect(parsePwaShortcutParam('?shortcut=history')).toBe('history');
    expect(parsePwaShortcutParam('?shortcut=accounts')).toBe('accounts');
    expect(parsePwaShortcutParam('?shortcut=unknown')).toBeNull();
    expect(parsePwaShortcutParam('')).toBeNull();
  });

  it('defines clear_cache first in both manifest.json and manifest-canary.json', () => {
    for (const json of [manifestJson, manifestCanaryJson]) {
      expect(Array.isArray(json.shortcuts)).toBe(true);
      expect(json.shortcuts).toHaveLength(4);
      expect(json.shortcuts[0].url).toBe('/?shortcut=clear_cache');
      expect(json.shortcuts.map((s) => s.url)).toEqual([
        '/?shortcut=clear_cache',
        '/?shortcut=drafts',
        '/?shortcut=history',
        '/?shortcut=accounts',
      ]);
      for (const s of json.shortcuts) {
        expect(s.icons[0].sizes).toBe('192x192');
        expect(s.icons[0].type).toBe('image/png');
        expect(s.icons[0].src).toMatch(/^\/shortcut-icons\/shortcut-.*\.png$/);
      }
    }
  });

  it('clearAppCacheAndReload clears caches and strips shortcut query param before reload', async () => {
    const unregister = vi.fn().mockResolvedValue(true);
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistrations: vi.fn().mockResolvedValue([{ unregister }]),
      },
    });

    const deleteCache = vi.fn().mockResolvedValue(true);
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: {
        keys: vi.fn().mockResolvedValue(['mizuna-cache-v6.0.0']),
        delete: deleteCache,
      },
    });

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('', { status: 200 }));

    window.localStorage.setItem('mizuna_avatar_palette_cache_v1', '{}');
    window.localStorage.setItem('mizuna_dm_convos_v1_1', '[]');
    window.localStorage.setItem('mizuna_recent_emojis_example', '["a"]');

    const replaceSpy = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        href: 'https://mizuna.example/?shortcut=clear_cache',
        replace: replaceSpy,
        reload: vi.fn(),
      },
    });

    await clearAppCacheAndReload();

    expect(unregister).toHaveBeenCalledTimes(1);
    expect(deleteCache).toHaveBeenCalledWith('mizuna-cache-v6.0.0');
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://mizuna.example/',
      expect.objectContaining({ cache: 'reload' })
    );
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://mizuna.example/version.json',
      expect.objectContaining({ cache: 'reload' })
    );
    expect(window.localStorage.getItem('mizuna_avatar_palette_cache_v1')).toBeNull();
    expect(window.localStorage.getItem('mizuna_dm_convos_v1_1')).toBeNull();
    expect(window.localStorage.getItem('mizuna_recent_emojis_example')).toBe('["a"]');
    expect(replaceSpy).toHaveBeenCalledTimes(1);
    const reloadedUrl = String(replaceSpy.mock.calls[0][0]);
    expect(reloadedUrl).not.toContain('shortcut=clear_cache');
    expect(reloadedUrl).toContain('reload=');
  });
});
