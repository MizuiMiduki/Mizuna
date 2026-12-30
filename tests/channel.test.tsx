import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent } from '@solidjs/testing-library';
import { flush } from 'solid-js';
import { AppProvider } from '../src/store/appStore';
import { NoteView } from '../src/components/NoteView';
import { db, DEFAULT_USER_SETTINGS } from '../src/db/database';
import { fetchMisskeyChannels } from '../src/services/misskeyApi';
import { clearHistoryCache } from '../src/store/historyStore';

describe('Misskey Channel Posting (v6.7.0)', () => {
  beforeEach(async () => {
    clearHistoryCache();
    await db.open();
    await db.account.clear();
    await db.setting.clear();
    await db.setting.put({
      ...DEFAULT_USER_SETTINGS,
      id: 1,
      language: 'ja_jp',
      is_check_releasenote: '6.7.0',
    });
  });

  it('loads channels on demand, selects a channel, and sends channelId in notes/create', async () => {
    const accId = Number(
      await db.account.add({
        platform: 'misskey',
        token: 'mk_chan_token',
        name: 'Channel User',
        username: 'chan_user',
        address: 'mk.channel.example',
        avatarurl: '',
        add_mizuna_versinon: '6.7.0',
      })
    );
    await db.setting.update(1, { select_user: accId });

    let createdPayload: any = null;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, init?: any) => {
      const urlStr = String(url);
      if (urlStr.endsWith('/api/channels/followed')) {
        return {
          ok: true,
          json: async () => [
            { id: 'ch_1', name: '開発チャンネル', description: '技術雑談' },
          ],
        } as any;
      }
      if (urlStr.endsWith('/api/channels/owned')) {
        return {
          ok: true,
          json: async () => [
            { id: 'ch_1', name: '開発チャンネル', description: '技術雑談' },
            { id: 'ch_2', name: '写真部', description: null },
          ],
        } as any;
      }
      if (urlStr.endsWith('/api/channels/my-favorites')) {
        return { ok: false, status: 404 } as any;
      }
      if (urlStr.endsWith('/api/notes/create')) {
        createdPayload = JSON.parse(String(init?.body || '{}'));
        return {
          ok: true,
          json: async () => ({
            createdNote: {
              id: 'note_ch_1',
              createdAt: new Date().toISOString(),
              text: createdPayload.text,
              visibility: 'public',
              channelId: createdPayload.channelId,
              channel: { id: 'ch_1', name: '開発チャンネル' },
              user: { id: 'u1', username: 'chan_user', name: 'Channel User', avatarUrl: '' },
              files: [],
            },
          }),
        } as any;
      }
      return { ok: true, json: async () => ({}) } as any;
    });

    const { container } = render(() => (
      <AppProvider>
        <NoteView />
      </AppProvider>
    ));

    await vi.waitFor(() => {
      expect(container.textContent).toContain('Channel User');
    });

    const channelBtn = container.querySelector('#channel_select_button') as HTMLButtonElement;
    expect(channelBtn).not.toBeNull();
    await fireEvent.click(channelBtn);
    flush();

    await vi.waitFor(() => {
      expect(document.body.textContent).toContain('開発チャンネル');
      expect(document.body.textContent).toContain('写真部');
    });

    // 重複排除されて2件だけ表示されていること
    const channelItems = document.querySelectorAll('.mizuna-channel-item-badge');
    expect(channelItems.length).toBe(2);

    // 「開発チャンネル」を選択
    const firstChannelBtn = channelItems[0].closest('button') as HTMLButtonElement;
    await fireEvent.click(firstChannelBtn);
    flush();

    await vi.waitFor(() => {
      expect(container.querySelector('.mizuna-channel-banner')).not.toBeNull();
      expect(container.textContent).toContain('開発チャンネル');
    });

    // ノートを送信
    const textarea = container.querySelector('.note_content') as HTMLTextAreaElement;
    await fireEvent.input(textarea, { target: { value: 'チャンネルへテスト投稿' } });
    const submitBtn = container.querySelector('.note_submit') as HTMLButtonElement;
    await fireEvent.click(submitBtn);

    await vi.waitFor(() => {
      expect(createdPayload).not.toBeNull();
    });

    expect(createdPayload.channelId).toBe('ch_1');
    expect(createdPayload.text).toBe('チャンネルへテスト投稿');

    // 送信後はチャンネル選択もクリアされる
    await vi.waitFor(() => {
      expect(container.querySelector('.mizuna-channel-banner')).toBeNull();
    });

    fetchSpy.mockRestore();
  });

  it('hides channel selector button for Bluesky accounts', async () => {
    const accId = Number(
      await db.account.add({
        platform: 'bluesky',
        token: 'bsky_tok',
        name: 'Bluesky User',
        username: 'bsky.test',
        address: 'bsky.social',
        avatarurl: '',
        add_mizuna_versinon: '6.7.0',
      })
    );
    await db.setting.update(1, { select_user: accId });

    const { container } = render(() => (
      <AppProvider>
        <NoteView />
      </AppProvider>
    ));

    await vi.waitFor(() => {
      expect(container.textContent).toContain('Bluesky User');
    });

    expect(container.querySelector('#channel_select_button')).toBeNull();
  });

  it('shows guidance immediately without API call for accounts added in v6.6.0 or earlier', async () => {
    const accId = Number(
      await db.account.add({
        platform: 'misskey',
        token: 'legacy_tok',
        name: 'Legacy User',
        username: 'legacyuser',
        address: 'misskey.legacy.test',
        avatarurl: '',
        add_mizuna_versinon: '6.6.0',
      })
    );
    await db.setting.update(1, { select_user: accId });

    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const { container } = render(() => (
      <AppProvider>
        <NoteView />
      </AppProvider>
    ));

    await vi.waitFor(() => {
      expect(container.querySelector('#channel_select_button')).not.toBeNull();
    });

    fireEvent.click(container.querySelector('#channel_select_button')!);

    await vi.waitFor(() => {
      const errEl = document.body.querySelector('.mizuna-channel-empty.is-error');
      expect(errEl?.textContent).toContain('v6.6.0 以前（v6.6.0）');
      expect(errEl?.textContent).toContain('read:channels');
      expect(errEl?.textContent).toContain('アカウントを再認証');
    });

    const channelCalls = fetchSpy.mock.calls.filter(([url]) =>
      String(url).includes('/api/channels/')
    );
    expect(channelCalls).toHaveLength(0);
    fetchSpy.mockRestore();
  });

  it('shows permission guidance and re-auth button when channel endpoints return 403', async () => {
    const accId = Number(
      await db.account.add({
        platform: 'misskey',
        token: 'old_tok_without_channels',
        name: 'Old Token User',
        username: 'olduser',
        address: 'misskey.perm.test',
        avatarurl: '',
        add_mizuna_versinon: '6.7.0',
      })
    );
    await db.setting.update(1, { select_user: accId });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(
        JSON.stringify({ error: { code: 'PERMISSION_DENIED' } }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const { container } = render(() => (
      <AppProvider>
        <NoteView />
      </AppProvider>
    ));

    await vi.waitFor(() => {
      expect(container.querySelector('#channel_select_button')).not.toBeNull();
    });

    fireEvent.click(container.querySelector('#channel_select_button')!);

    await vi.waitFor(() => {
      const errEl = document.body.querySelector('.mizuna-channel-empty.is-error');
      expect(errEl?.textContent).toContain('read:channels');
      expect(errEl?.textContent).toContain('アカウントを再認証');
    });

    fetchSpy.mockRestore();
  });

  it('throws permission error when one endpoint returns empty array and others return 403', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/channels/followed')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: { code: 'PERMISSION_DENIED' } }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    await expect(
      fetchMisskeyChannels({
        platform: 'misskey',
        token: 'partial_403_tok',
        name: 'Partial User',
        username: 'partial',
        address: 'misskey.partial.test',
        avatarurl: '',
        add_mizuna_versinon: '6.7.0',
      })
    ).rejects.toThrow('read:channels');

    fetchSpy.mockRestore();
  });

  it('uses separate channel cache entries when account token changes after re-authentication', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (body.i === 'tok_v1') {
        return new Response(JSON.stringify([{ id: 'c1', name: 'Old Channel' }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify([{ id: 'c2', name: 'New Channel' }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const baseAccount = {
      platform: 'misskey' as const,
      name: 'Cache User',
      username: 'cacheuser',
      address: 'misskey.cache.test',
      avatarurl: '',
      add_mizuna_versinon: '6.7.0',
    };

    const first = await fetchMisskeyChannels({ ...baseAccount, token: 'tok_v1' });
    const second = await fetchMisskeyChannels({ ...baseAccount, token: 'tok_v2' });

    expect(first.map((c) => c.id)).toEqual(['c1']);
    expect(second.map((c) => c.id)).toEqual(['c2']);

    fetchSpy.mockRestore();
  });
});
