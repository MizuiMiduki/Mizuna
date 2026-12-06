import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  fetchMastodonServerDirectory,
  fetchMisskeyServerDirectory,
  resetServerDirectoryCacheForTest,
} from '../src/services/serverDirectory';

describe('serverDirectory', () => {
  beforeEach(() => {
    resetServerDirectoryCacheForTest();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fetches and caches Misskey servers from JoinMisskey instances.json', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        instancesInfos: [
          { url: 'dead.misskey.example', name: 'Dead', isAlive: false, langs: ['ja'], dru15: 9999 },
          { url: 'misskey.io', name: 'Misskey.io', isAlive: true, langs: ['ja'], dru15: 50000 },
          { url: 'en.misskey.example', name: 'EN', isAlive: true, langs: ['en'], dru15: 10000 },
        ],
      }),
    } as any);

    const first = await fetchMisskeyServerDirectory();
    expect(first).toEqual([
      { host: 'misskey.io', name: 'Misskey.io' },
      { host: 'en.misskey.example', name: 'EN' },
    ]);

    const second = await fetchMisskeyServerDirectory();
    expect(second).toEqual(first);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('fetches and caches Mastodon servers from api.joinmastodon.org/servers', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => [
        { domain: 'small.example', last_week_users: 100 },
        { domain: 'mastodon.social', last_week_users: 200000 },
      ],
    } as any);

    const first = await fetchMastodonServerDirectory();
    expect(first.map((i) => i.host)).toEqual(['mastodon.social', 'small.example']);

    const second = await fetchMastodonServerDirectory();
    expect(second).toEqual(first);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
