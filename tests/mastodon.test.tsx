import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@solidjs/testing-library';
import { flush } from 'solid-js';
import { AppProvider } from '../src/store/appStore';
import { AddAccountView } from '../src/components/AddAccountView';
import { NoteView } from '../src/components/NoteView';
import { HistoryView } from '../src/components/HistoryView';
import { db, DEFAULT_USER_SETTINGS, type AccountRecord } from '../src/db/database';
import { clearHistoryCache } from '../src/store/historyStore';
import { getEffectivePlatformCapabilities } from '../src/utils/platformCapabilities';
import {
  buildMastodonAuthorizeUrl,
  createMastodonStatus,
  deleteMastodonStatus,
  exchangeMastodonCode,
  fetchMastodonCustomEmojiList,
  fetchMastodonUserStatuses,
  registerMastodonApp,
  stripMastodonHtml,
} from '../src/services/mastodonApi';

describe('Mastodon Support (v6.0.0)', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(async () => {
    clearHistoryCache();
    await db.open();
    await db.account.clear();
    await db.setting.clear();
    await db.draft.clear();
    await db.setting.put({
      ...DEFAULT_USER_SETTINGS,
      id: 1,
      language: 'ja_jp',
      is_check_releasenote: '6.0.0',
    });
  });

  describe('platformCapabilities', () => {
    const misskeyAcc: AccountRecord = {
      id: 1,
      platform: 'misskey',
      token: 'mk',
      name: 'Misskey',
      username: 'mk',
      address: 'misskey.io',
      avatarurl: '',
      add_mizuna_versinon: '6.0.0',
    };
    const mastodonAcc: AccountRecord = {
      id: 2,
      platform: 'mastodon',
      token: 'masto',
      mastodonAccountId: '42',
      mastodonMaxChars: 500,
      mastodonMaxMedia: 4,
      name: 'Mastodon',
      username: 'masto',
      address: 'mastodon.social',
      avatarurl: '',
      add_mizuna_versinon: '6.0.0',
    };
    const blueskyAcc: AccountRecord = {
      id: 3,
      platform: 'bluesky',
      authMethod: 'oauth',
      token: 'bsky',
      name: 'Bluesky',
      username: 'bsky.bsky.social',
      address: 'bsky.social',
      avatarurl: '',
      add_mizuna_versinon: '6.0.0',
    };

    it('uses Mastodon capabilities when only Mastodon is selected', () => {
      const caps = getEffectivePlatformCapabilities([mastodonAcc]);
      expect(caps.maxChars).toBe(500);
      expect(caps.maxImages).toBe(4);
      expect(caps.supportsVisibility).toBe(true);
      expect(caps.supportsLocalOnly).toBe(false);
      expect(caps.supportsCw).toBe(true);
      expect(caps.supportsMfm).toBe(false);
      expect(caps.supportsCustomEmoji).toBe(true);
      expect(caps.supportsPoll).toBe(true);
    });

    it('uses intersection of capabilities when mixing Misskey + Mastodon (disables custom emoji across servers)', () => {
      const caps = getEffectivePlatformCapabilities([misskeyAcc, mastodonAcc]);
      expect(caps.maxChars).toBe(500);
      expect(caps.maxImages).toBe(4);
      expect(caps.supportsVisibility).toBe(true);
      expect(caps.supportsLocalOnly).toBe(false);
      expect(caps.supportsCw).toBe(true);
      expect(caps.supportsMfm).toBe(false);
      expect(caps.supportsCustomEmoji).toBe(false);
      expect(caps.supportsPoll).toBe(true);
      expect(caps.supportsImageSensitive).toBe(true);
      expect(caps.supportsImageAlt).toBe(true);
    });

    it('disables custom emoji when selecting accounts on different servers of the same platform, but allows same server', () => {
      const misskeyOther: AccountRecord = { ...misskeyAcc, id: 10, address: 'misskey.design' };
      const misskeySame: AccountRecord = { ...misskeyAcc, id: 11, username: 'mk2' };
      const mastoOther: AccountRecord = { ...mastodonAcc, id: 12, address: 'mstdn.jp' };

      expect(getEffectivePlatformCapabilities([misskeyAcc, misskeyOther]).supportsCustomEmoji).toBe(false);
      expect(getEffectivePlatformCapabilities([mastodonAcc, mastoOther]).supportsCustomEmoji).toBe(false);
      expect(getEffectivePlatformCapabilities([misskeyAcc, misskeySame]).supportsCustomEmoji).toBe(true);
    });

    it('restricts to lowest common denominator when mixing Mastodon + Bluesky', () => {
      const caps = getEffectivePlatformCapabilities([mastodonAcc, blueskyAcc]);
      expect(caps.maxChars).toBe(300);
      expect(caps.maxImages).toBe(4);
      expect(caps.supportsVisibility).toBe(false);
      expect(caps.supportsLocalOnly).toBe(false);
      expect(caps.supportsCw).toBe(false);
      expect(caps.supportsMfm).toBe(false);
      expect(caps.supportsCustomEmoji).toBe(false);
      expect(caps.supportsPoll).toBe(false);
      expect(caps.supportsImageSensitive).toBe(false);
      expect(caps.supportsImageAlt).toBe(true);
      expect(caps.supportsSelfLabels).toBe(true);
      expect(caps.usesGraphemeCount).toBe(true);
    });
  });

  describe('mastodonApi', () => {
    it('strips Mastodon HTML paragraphs and line breaks cleanly', () => {
      expect(stripMastodonHtml('<p>Hello<br>World</p><p>Second &amp; &lt;tag&gt;</p>')).toBe(
        'Hello\nWorld\n\nSecond & <tag>'
      );
      expect(stripMastodonHtml('<scr<script>ipt>alert(1)</script>')).not.toContain('<script>');
      expect(stripMastodonHtml('&amp;lt;script&amp;gt;')).toBe('&lt;script&gt;');
    });

    it('registers app, builds authorize URL, and exchanges code', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
        const u = String(url);
        if (u.includes('/api/v1/apps')) {
          return {
            ok: true,
            json: async () => ({ client_id: 'cid_1', client_secret: 'csec_1' }),
          } as any;
        }
        if (u.includes('/oauth/token')) {
          return {
            ok: true,
            json: async () => ({ access_token: 'masto_tok_1' }),
          } as any;
        }
        return { ok: false } as any;
      });

      const reg = await registerMastodonApp('mastodon.social', 'https://mizuna.app/', 'Mizuna');
      expect(reg).toEqual({ clientId: 'cid_1', clientSecret: 'csec_1' });

      const authUrl = buildMastodonAuthorizeUrl({
        host: 'mastodon.social',
        clientId: reg.clientId,
        redirectUri: 'https://mizuna.app/',
        state: 'st_1',
      });
      expect(authUrl).toContain('https://mastodon.social/oauth/authorize');
      expect(authUrl).toContain('client_id=cid_1');
      expect(authUrl).toContain('state=st_1');

      const token = await exchangeMastodonCode({
        host: 'mastodon.social',
        clientId: reg.clientId,
        clientSecret: reg.clientSecret,
        redirectUri: 'https://mizuna.app/',
        code: 'code_123',
      });
      expect(token).toBe('masto_tok_1');

      fetchSpy.mockRestore();
    });

    it('uploads media, creates status with visibility/CW/poll, fetches statuses, and deletes status', async () => {
      const acc: AccountRecord = {
        id: 1,
        platform: 'mastodon',
        token: 'masto_tok',
        mastodonAccountId: '42',
        mastodonMaxChars: 500,
        mastodonMaxMedia: 4,
        name: 'Masto User',
        username: 'masto_user',
        address: 'mastodon.social',
        avatarurl: '',
        add_mizuna_versinon: '6.0.0',
      };

      let postedBody: any = null;
      let uploadedMediaDescription: any = null;
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, init: any) => {
        const u = String(url);
        if (u.includes('/api/v2/media')) {
          uploadedMediaDescription = (init?.body as FormData)?.get('description');
          return {
            ok: true,
            status: 200,
            json: async () => ({ id: 'media_99' }),
          } as any;
        }
        if (u.includes('/api/v1/statuses') && init?.method === 'POST') {
          postedBody = JSON.parse(String(init.body || '{}'));
          return {
            ok: true,
            json: async () => ({
              id: 'status_101',
              created_at: '2026-12-01T12:00:00Z',
              content: '<p>Mastodon投稿</p>',
              spoiler_text: 'CW見出し',
              visibility: 'unlisted',
              url: 'https://mastodon.social/@masto_user/101',
              account: {
                id: '42',
                username: 'masto_user',
                acct: 'masto_user',
                display_name: 'Masto User',
              },
              media_attachments: [
                { id: 'media_99', type: 'image', url: 'https://cdn/img.webp', preview_url: 'https://cdn/img.webp' },
              ],
            }),
          } as any;
        }
        if (u.includes('/api/v1/accounts/42/statuses')) {
          return {
            ok: true,
            json: async () => [
              {
                id: 'status_101',
                created_at: '2026-12-01T12:00:00Z',
                content: '<p>取得テスト</p>',
                visibility: 'public',
                account: { id: '42', username: 'masto_user', acct: 'masto_user', display_name: 'Masto User' },
              },
            ],
          } as any;
        }
        if (u.includes('/api/v1/statuses/status_101') && init?.method === 'DELETE') {
          return { ok: true, json: async () => ({}) } as any;
        }
        if (u.includes('/api/v1/custom_emojis')) {
          return {
            ok: true,
            json: async () => [
              { shortcode: 'blobcat', static_url: 'https://mastodon.social/emoji/blobcat.png', category: 'Cats', visible_in_picker: true },
              { shortcode: 'hidden_one', static_url: 'https://mastodon.social/emoji/hidden.png', visible_in_picker: false },
            ],
          } as any;
        }
        return { ok: false, status: 404 } as any;
      });

      const file = new File(['abc'], 'pic.webp', { type: 'image/webp' });
      const created = await createMastodonStatus(acc, 'Mastodon投稿', 'CW見出し', 'home', false, {
        files: [file],
        fileAlts: ['猫のイラスト'],
        poll: { choices: ['A', 'B'], multiple: false, expiredAfter: 3600000 },
      });

      expect(uploadedMediaDescription).toBe('猫のイラスト');
      expect(postedBody.visibility).toBe('unlisted');
      expect(postedBody.spoiler_text).toBe('CW見出し');
      expect(postedBody.media_ids).toEqual(['media_99']);
      expect(postedBody.poll).toEqual({ options: ['A', 'B'], expires_in: 3600, multiple: false });
      expect(created.id).toBe('status_101');
      expect(created.text).toBe('Mastodon投稿');
      expect(created.cw).toBe('CW見出し');

      const feed = await fetchMastodonUserStatuses(acc);
      expect(feed.notes).toHaveLength(1);
      expect(feed.notes[0].text).toBe('取得テスト');

      await deleteMastodonStatus(acc, 'status_101');

      const emojis = await fetchMastodonCustomEmojiList('mastodon.social');
      expect(emojis).toEqual([
        {
          name: 'blobcat',
          url: 'https://mastodon.social/emoji/blobcat.png',
          category: 'Cats',
          aliases: [],
        },
      ]);

      fetchSpy.mockRestore();
    });
  });

  describe('UI Integration: AddAccountView, NoteView, and HistoryView', () => {
    it('renders Mastodon tab and instance input in AddAccountView', async () => {
      render(() => (
        <AppProvider>
          <AddAccountView />
        </AppProvider>
      ));

      await new Promise((r) => setTimeout(r, 40));
      flush();

      const mastoTab = document.getElementById('platform_tab_mastodon') as HTMLButtonElement;
      expect(mastoTab).toBeInTheDocument();
      fireEvent.click(mastoTab);
      flush();

      const mastoInput = document.getElementById('mastodon_instance_input') as HTMLInputElement;
      expect(mastoInput).toBeInTheDocument();
      expect(document.getElementById('add_mastodon_oauth_button')).toBeInTheDocument();

      const dropdownBtn = screen.getByRole('button', { name: 'Mastodonサーバー候補を表示' });
      fireEvent.click(dropdownBtn);
      flush();

      const mstdnJpOption = screen.getByRole('button', { name: /mstdn\.jp/ });
      fireEvent.click(mstdnJpOption);
      flush();
      expect(mastoInput.value).toBe('mstdn.jp');
    });

    it('shows Mastodon 500 char limit, visibility, CW, poll, hides MFM/federation, and posts to Mastodon', async () => {
      await db.account.add({
        id: 1,
        platform: 'mastodon',
        token: 'masto_tok',
        mastodonAccountId: '42',
        mastodonMaxChars: 500,
        mastodonMaxMedia: 4,
        name: 'Mastodonテスト',
        username: 'masto_test',
        address: 'mastodon.social',
        avatarurl: '',
        add_mizuna_versinon: '6.0.0',
      });

      let mastoBody: any = null;
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, init: any) => {
        if (String(url).includes('/api/v1/statuses') && init?.method === 'POST') {
          mastoBody = JSON.parse(String(init.body || '{}'));
          return {
            ok: true,
            json: async () => ({
              id: 'masto_new_1',
              created_at: '2026-12-01T12:00:00Z',
              content: '<p>こんにちはMastodon</p>',
              visibility: 'public',
              account: { id: '42', username: 'masto_test', acct: 'masto_test', display_name: 'Mastodonテスト' },
            }),
          } as any;
        }
        return { ok: false } as any;
      });

      render(() => (
        <AppProvider>
          <NoteView />
        </AppProvider>
      ));

      await vi.waitFor(() => {
        expect(screen.getByText('Mastodonテスト')).toBeInTheDocument();
      });

      expect(document.getElementById('visibility_public')).toBeInTheDocument();
      expect(document.getElementById('cw')).toBeInTheDocument();
      expect(document.getElementById('poll_toggle_button')).toBeInTheDocument();
      expect(document.getElementById('local_only_toggle')).toBeNull();
      expect(document.querySelector('.mizuna-mfm-toolbar')).toBeNull();
      expect(document.getElementById('max_charCount')?.textContent).toContain('500');

      const textarea = document.querySelector('.mizuna-main-textarea') as HTMLTextAreaElement;
      textarea.value = 'こんにちはMastodon';
      fireEvent.input(textarea);
      flush();

      fireEvent.click(document.querySelector('.note_submit')!);
      await vi.waitFor(() => {
        expect(mastoBody).not.toBeNull();
      });

      expect(mastoBody.status).toBe('こんにちはMastodon');
      fetchSpy.mockRestore();
    });

    it('renders Mastodon statuses in HistoryView', async () => {
      await db.account.add({
        id: 1,
        platform: 'mastodon',
        token: 'masto_tok',
        mastodonAccountId: '42',
        name: 'Mastodonテスト',
        username: 'masto_test',
        address: 'mastodon.social',
        avatarurl: '',
        add_mizuna_versinon: '6.0.0',
      });

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
        if (String(url).includes('/api/v1/accounts/42/statuses')) {
          return {
            ok: true,
            json: async () => [
              {
                id: 'masto_hist_1',
                created_at: '2026-12-01T12:00:00Z',
                content: '<p>Mastodon履歴アイテム</p>',
                visibility: 'public',
                account: { id: '42', username: 'masto_test', acct: 'masto_test', display_name: 'Mastodonテスト' },
              },
            ],
          } as any;
        }
        return { ok: false } as any;
      });

      render(() => (
        <AppProvider>
          <HistoryView />
        </AppProvider>
      ));

      await vi.waitFor(() => {
        expect(screen.getByText('Mastodon履歴アイテム')).toBeInTheDocument();
      });

      fetchSpy.mockRestore();
    });
  });
});
