import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@solidjs/testing-library';
import { flush } from 'solid-js';
import { AppProvider } from '../src/store/appStore';
import { AddAccountView } from '../src/components/AddAccountView';
import { NoteView } from '../src/components/NoteView';
import { HistoryView } from '../src/components/HistoryView';
import { db, DEFAULT_USER_SETTINGS, type AccountRecord } from '../src/db/database';
import { clearHistoryCache } from '../src/store/historyStore';
import {
  buildBlueskyWebUrl,
  countBlueskyGraphemes,
  createBlueskyPost,
  createBlueskySession,
  deleteBlueskyPost,
  detectBlueskyFacets,
  fetchBlueskyUserFeed,
} from '../src/services/blueskyApi';
import {
  completeBlueskyOAuthCallback,
  createDpopProof,
  generateDpopKeyPair,
  startBlueskyOAuthLogin,
} from '../src/services/blueskyOAuth';

describe('Bluesky (AT Protocol) Support (v5.0.0)', () => {
  beforeEach(async () => {
    clearHistoryCache();
    await db.open();
    await db.account.clear();
    await db.setting.clear();
    await db.setting.put({
      ...DEFAULT_USER_SETTINGS,
      id: 1,
      language: 'ja_jp',
      is_check_releasenote: '5.0.0',
    });
  });

  describe('blueskyApi utilities and XRPC', () => {
    it('counts graphemes accurately for ASCII, Japanese, and emojis', () => {
      expect(countBlueskyGraphemes('hello')).toBe(5);
      expect(countBlueskyGraphemes('こんにちは🌸')).toBe(6);
    });

    it('computes UTF-8 byte offsets for URLs, hashtags, and mentions in facets', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
        if (String(url).includes('resolveHandle')) {
          return {
            ok: true,
            json: async () => ({ did: 'did:plc:mention123' }),
          } as any;
        }
        return { ok: false } as any;
      });

      const text = '見て https://example.com #テスト @alice.bsky.social';
      const facets = await detectBlueskyFacets(text, 'bsky.social');
      expect(facets).toHaveLength(3);
      expect(facets[0].features[0]).toEqual({
        $type: 'app.bsky.richtext.facet#link',
        uri: 'https://example.com',
      });
      expect(facets[1].features[0]).toEqual({
        $type: 'app.bsky.richtext.facet#tag',
        tag: 'テスト',
      });
      expect(facets[2].features[0]).toEqual({
        $type: 'app.bsky.richtext.facet#mention',
        did: 'did:plc:mention123',
      });

      // Verify UTF-8 byte indices for Japanese prefix "見て " (3+3+1 = 7 bytes)
      expect(facets[0].index.byteStart).toBe(7);
      fetchSpy.mockRestore();
    });

    it('creates session and fetches profile', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
        const u = String(url);
        if (u.includes('com.atproto.server.createSession')) {
          return {
            ok: true,
            json: async () => ({
              accessJwt: 'jwt_access',
              refreshJwt: 'jwt_refresh',
              did: 'did:plc:abc',
              handle: 'mizuna.bsky.social',
            }),
          } as any;
        }
        if (u.includes('app.bsky.actor.getProfile')) {
          return {
            ok: true,
            json: async () => ({
              did: 'did:plc:abc',
              handle: 'mizuna.bsky.social',
              displayName: 'Mizuna User',
              avatar: 'https://cdn.bsky.app/avatar.jpg',
            }),
          } as any;
        }
        return { ok: false } as any;
      });

      const session = await createBlueskySession('mizuna.bsky.social', 'app-pass-123');
      expect(session).toEqual({
        accessJwt: 'jwt_access',
        refreshJwt: 'jwt_refresh',
        did: 'did:plc:abc',
        handle: 'mizuna.bsky.social',
        pdsHost: 'bsky.social',
        displayName: 'Mizuna User',
        avatarUrl: 'https://cdn.bsky.app/avatar.jpg',
      });

      fetchSpy.mockRestore();
    });

    it('refreshes expired token on 401 and posts with image blob', async () => {
      const accId = (await db.account.add({
        platform: 'bluesky',
        token: 'expired_jwt',
        refreshToken: 'refresh_jwt_1',
        did: 'did:plc:abc',
        name: 'Mizuna User',
        username: 'mizuna.bsky.social',
        address: 'bsky.social',
        avatarurl: '',
        add_mizuna_versinon: '5.0.0',
      })) as number;

      const acc = (await db.account.get(accId)) as AccountRecord;
      let uploadAttempts = 0;

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
        const u = String(url);
        if (u.includes('com.atproto.repo.uploadBlob')) {
          uploadAttempts++;
          if (uploadAttempts === 1) {
            return { ok: false, status: 401 } as any;
          }
          return {
            ok: true,
            json: async () => ({ blob: { $type: 'blob', ref: { $link: 'bafy123' } } }),
          } as any;
        }
        if (u.includes('com.atproto.server.refreshSession')) {
          return {
            ok: true,
            json: async () => ({
              accessJwt: 'fresh_jwt',
              refreshJwt: 'refresh_jwt_2',
              did: 'did:plc:abc',
              handle: 'mizuna.bsky.social',
            }),
          } as any;
        }
        if (u.includes('com.atproto.repo.createRecord')) {
          return {
            ok: true,
            json: async () => ({
              uri: 'at://did:plc:abc/app.bsky.feed.post/3k123',
              cid: 'cid_xyz',
            }),
          } as any;
        }
        return { ok: false } as any;
      });

      const dummyFile = new File(['abc'], 'pic.webp', { type: 'image/webp' });
      const created = await createBlueskyPost(acc, '画像投稿 #Mizuna', null, false, {
        files: [dummyFile],
      });

      expect(uploadAttempts).toBe(2);
      expect(created.bskyUri).toBe('at://did:plc:abc/app.bsky.feed.post/3k123');
      expect(buildBlueskyWebUrl('mizuna.bsky.social', created.bskyUri!)).toBe(
        'https://bsky.app/profile/mizuna.bsky.social/post/3k123'
      );

      const updatedAcc = await db.account.get(accId);
      expect(updatedAcc?.token).toBe('fresh_jwt');
      expect(updatedAcc?.refreshToken).toBe('refresh_jwt_2');

      fetchSpy.mockRestore();
    });

    it('fetches author feed and deletes post', async () => {
      const acc: AccountRecord = {
        id: 1,
        platform: 'bluesky',
        token: 'jwt_ok',
        did: 'did:plc:abc',
        name: 'Mizuna User',
        username: 'mizuna.bsky.social',
        address: 'bsky.social',
        avatarurl: '',
        add_mizuna_versinon: '5.0.0',
      };

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
        const u = String(url);
        if (u.includes('app.bsky.feed.getAuthorFeed')) {
          return {
            ok: true,
            json: async () => ({
              cursor: 'cur_2',
              feed: [
                {
                  post: {
                    uri: 'at://did:plc:abc/app.bsky.feed.post/rkey1',
                    cid: 'cid1',
                    author: {
                      did: 'did:plc:abc',
                      handle: 'mizuna.bsky.social',
                      displayName: 'Mizuna User',
                    },
                    record: {
                      text: 'Hello Bluesky',
                      createdAt: '2026-11-29T12:00:00Z',
                    },
                    replyCount: 1,
                    repostCount: 2,
                    likeCount: 3,
                  },
                },
              ],
            }),
          } as any;
        }
        if (u.includes('com.atproto.repo.deleteRecord')) {
          return { ok: true, json: async () => ({}) } as any;
        }
        return { ok: false } as any;
      });

      const feed = await fetchBlueskyUserFeed(acc, 10);
      expect(feed.nextCursor).toBe('cur_2');
      expect(feed.notes).toHaveLength(1);
      expect(feed.notes[0].text).toBe('Hello Bluesky');
      expect(feed.notes[0].reactions).toEqual({ '❤️': 3 });

      await deleteBlueskyPost(acc, 'at://did:plc:abc/app.bsky.feed.post/rkey1');
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://bsky.social/xrpc/com.atproto.repo.deleteRecord',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            repo: 'did:plc:abc',
            collection: 'app.bsky.feed.post',
            rkey: 'rkey1',
          }),
        })
      );

      fetchSpy.mockRestore();
    });
  });

  describe('AddAccountView: Bluesky Login', () => {
    it('adds a Bluesky account via app password form', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
        const u = String(url);
        if (u.includes('com.atproto.server.createSession')) {
          return {
            ok: true,
            json: async () => ({
              accessJwt: 'bsky_tok',
              refreshJwt: 'bsky_ref',
              did: 'did:plc:added',
              handle: 'added.bsky.social',
            }),
          } as any;
        }
        if (u.includes('app.bsky.actor.getProfile')) {
          return {
            ok: true,
            json: async () => ({
              did: 'did:plc:added',
              handle: 'added.bsky.social',
              displayName: 'Added User',
              avatar: '',
            }),
          } as any;
        }
        return { ok: false } as any;
      });

      render(() => (
        <AppProvider>
          <AddAccountView />
        </AppProvider>
      ));

      await new Promise((resolve) => setTimeout(resolve, 40));
      flush();

      fireEvent.click(document.getElementById('platform_tab_bluesky')!);
      flush();

      fireEvent.click(document.getElementById('bsky_auth_mode_app_password')!);
      flush();

      const idInput = document.getElementById('bsky_identifier_input') as HTMLInputElement;
      const pwInput = document.getElementById('bsky_password_input') as HTMLInputElement;
      idInput.value = 'added.bsky.social';
      fireEvent.input(idInput);
      pwInput.value = 'xxxx-xxxx-xxxx-xxxx';
      fireEvent.input(pwInput);
      flush();

      fireEvent.click(document.getElementById('add_bluesky_account_button')!);

      await vi.waitFor(async () => {
        const all = await db.account.toArray();
        expect(all).toHaveLength(1);
        expect(all[0].platform).toBe('bluesky');
        expect(all[0].username).toBe('added.bsky.social');
        expect(all[0].did).toBe('did:plc:added');
      });

      fetchSpy.mockRestore();
    });

    it('supports AT Protocol OAuth PKCE + DPoP + PAR flow and callback', async () => {
      const { publicJwk, privateJwk } = await generateDpopKeyPair();
      const dpopJwt = await createDpopProof({
        htm: 'POST',
        htu: 'https://bsky.social/oauth/par',
        publicJwk,
        privateJwk,
        accessToken: 'tok_123',
      });
      expect(dpopJwt.split('.')).toHaveLength(3);

      let capturedState = '';
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, init: any) => {
        const u = String(url);
        if (u.includes('oauth-protected-resource')) {
          return {
            ok: true,
            json: async () => ({ authorization_servers: ['https://bsky.social'] }),
          } as any;
        }
        if (u.includes('oauth-authorization-server')) {
          return {
            ok: true,
            json: async () => ({
              issuer: 'https://bsky.social',
              authorization_endpoint: 'https://bsky.social/oauth/authorize',
              token_endpoint: 'https://bsky.social/oauth/token',
              pushed_authorization_request_endpoint: 'https://bsky.social/oauth/par',
            }),
          } as any;
        }
        if (u.includes('/oauth/par')) {
          const body = new URLSearchParams(String(init?.body || ''));
          capturedState = body.get('state') || '';
          expect(init?.headers?.DPoP).toBeTruthy();
          return {
            ok: true,
            headers: new Headers({ 'DPoP-Nonce': 'nonce_1' }),
            json: async () => ({ request_uri: 'urn:ietf:params:oauth:request_uri:req123' }),
          } as any;
        }
        if (u.includes('/oauth/token')) {
          return {
            ok: true,
            headers: new Headers({ 'DPoP-Nonce': 'nonce_2' }),
            json: async () => ({
              access_token: 'oauth_access_1',
              refresh_token: 'oauth_refresh_1',
              sub: 'did:plc:oauthuser',
            }),
          } as any;
        }
        if (u.includes('plc.directory/')) {
          return {
            ok: true,
            headers: new Headers(),
            json: async () => ({
              id: 'did:plc:oauthuser',
              alsoKnownAs: ['at://oauth.bsky.social'],
              service: [
                {
                  id: '#atproto_pds',
                  type: 'AtprotoPersonalDataServer',
                  serviceEndpoint: 'https://morel.us-east.host.bsky.network',
                },
              ],
            }),
          } as any;
        }
        if (u.includes('app.bsky.actor.getProfile')) {
          return {
            ok: true,
            headers: new Headers(),
            json: async () => ({
              did: 'did:plc:oauthuser',
              handle: 'oauth.bsky.social',
              displayName: 'OAuth User',
              avatar: 'https://cdn.bsky.app/oauth.jpg',
            }),
          } as any;
        }
        if (u.includes('com.atproto.repo.createRecord')) {
          const authHeader =
            init?.headers instanceof Headers
              ? init.headers.get('Authorization')
              : init?.headers?.Authorization;
          const dpopHeader =
            init?.headers instanceof Headers ? init.headers.get('DPoP') : init?.headers?.DPoP;
          expect(authHeader).toBe('DPoP oauth_access_1');
          expect(dpopHeader).toBeTruthy();
          return {
            ok: true,
            headers: new Headers(),
            json: async () => ({
              uri: 'at://did:plc:oauthuser/app.bsky.feed.post/o1',
              cid: 'cid_o1',
            }),
          } as any;
        }
        return { ok: false, headers: new Headers() } as any;
      });

      const authUrl = await startBlueskyOAuthLogin();
      expect(authUrl).toContain('https://bsky.social/oauth/authorize');
      expect(authUrl).toContain('request_uri=urn%3Aietf%3Aparams%3Aoauth%3Arequest_uri%3Areq123');
      expect(capturedState).not.toBe('');

      const result = await completeBlueskyOAuthCallback(
        `?code=code_abc&state=${encodeURIComponent(capturedState)}&iss=${encodeURIComponent(
          'https://bsky.social'
        )}`
      );
      expect(result.handle).toBe('oauth.bsky.social');
      expect(result.displayName).toBe('OAuth User');
      expect(result.avatarUrl).toBe('https://cdn.bsky.app/oauth.jpg');
      expect(result.pdsHost).toBe('morel.us-east.host.bsky.network');
      expect(result.accessToken).toBe('oauth_access_1');
      expect(result.dpopPrivateJwk).toBeDefined();

      const oauthAcc: AccountRecord = {
        id: 10,
        platform: 'bluesky',
        authMethod: 'oauth',
        token: result.accessToken,
        refreshToken: result.refreshToken,
        did: result.did,
        dpopPublicJwk: result.dpopPublicJwk,
        dpopPrivateJwk: result.dpopPrivateJwk,
        oauthTokenEndpoint: result.tokenEndpoint,
        oauthIssuer: result.issuer,
        oauthClientId: result.clientId,
        dpopNonce: result.dpopNonce,
        name: result.displayName,
        username: result.handle,
        address: result.pdsHost,
        avatarurl: result.avatarUrl,
        add_mizuna_versinon: '5.0.0',
      };

      const posted = await createBlueskyPost(oauthAcc, 'OAuth投稿テスト', null, false);
      expect(posted.bskyUri).toBe('at://did:plc:oauthuser/app.bsky.feed.post/o1');

      fetchSpy.mockRestore();
    });
  });

  describe('NoteView: Bluesky Posting & Cross-posting', () => {
    it('shows 300 char limit, hides Misskey visibility pills, and posts to Bluesky', async () => {
      await db.account.add({
        id: 1,
        platform: 'bluesky',
        token: 'bsky_jwt',
        refreshToken: 'bsky_ref',
        did: 'did:plc:bsky1',
        name: 'Blueskyテスト',
        username: 'bskytest.bsky.social',
        address: 'bsky.social',
        avatarurl: '',
        add_mizuna_versinon: '5.0.0',
      });

      let bskyCreateBody: any = null;
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, init: any) => {
        if (String(url).includes('com.atproto.repo.createRecord')) {
          bskyCreateBody = JSON.parse(String(init?.body || '{}'));
          return {
            ok: true,
            json: async () => ({
              uri: 'at://did:plc:bsky1/app.bsky.feed.post/new1',
              cid: 'cid_new1',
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
        expect(screen.getByText('Blueskyテスト')).toBeInTheDocument();
      });
      flush();

      expect(document.getElementById('max_charCount')?.textContent).toBe('300');
      expect(document.getElementById('visibility_public')).toBeNull();
      expect(document.querySelector('.mizuna-composer-subbar')).toBeNull();

      const textarea = document.querySelector('.note_content') as HTMLTextAreaElement;
      textarea.value = 'Blueskyへ投稿テスト #Mizuna';
      fireEvent.input(textarea);
      flush();

      fireEvent.click(document.querySelector('.note_submit')!);
      await vi.waitFor(() => {
        expect(bskyCreateBody).not.toBeNull();
      });

      expect(bskyCreateBody.repo).toBe('did:plc:bsky1');
      expect(bskyCreateBody.collection).toBe('app.bsky.feed.post');
      expect(bskyCreateBody.record.text).toBe('Blueskyへ投稿テスト #Mizuna');
      expect(bskyCreateBody.record.facets).toHaveLength(1);

      fetchSpy.mockRestore();
    });

    it('hides Misskey-only features (CW, Poll, Custom Emoji, Visibility, MFM) when Bluesky is included in multi-post', async () => {
      await db.account.add({
        id: 1,
        platform: 'misskey',
        token: 'misskey_tok',
        name: 'Misskeyテスト',
        username: 'mkuser',
        address: 'misskey.io',
        avatarurl: '',
        add_mizuna_versinon: '5.0.0',
      });
      await db.account.add({
        id: 2,
        platform: 'bluesky',
        token: 'bsky_jwt',
        refreshToken: 'bsky_ref',
        did: 'did:plc:bsky1',
        name: 'Blueskyテスト',
        username: 'bskytest.bsky.social',
        address: 'bsky.social',
        avatarurl: '',
        add_mizuna_versinon: '5.0.0',
      });

      render(() => (
        <AppProvider>
          <NoteView />
        </AppProvider>
      ));

      await vi.waitFor(() => {
        expect(screen.getByText('Misskeyテスト')).toBeInTheDocument();
      });
      flush();

      // Initially Misskey-only: CW, Poll, Custom Emoji, Visibility, MFM are visible
      expect(document.getElementById('cw')).toBeInTheDocument();
      expect(document.getElementById('poll_toggle_button')).toBeInTheDocument();
      expect(document.getElementById('select_custom_emoji_button')).toBeInTheDocument();
      expect(document.getElementById('visibility_public')).toBeInTheDocument();
      expect(document.querySelector('.mizuna-composer-subbar')).toBeInTheDocument();

      // Open account picker, click 同時送信, select all, confirm
      fireEvent.click(document.querySelector('.mizuna-author-chip')!);
      flush();
      fireEvent.click(document.getElementById('multi_select_mode_toggle')!);
      flush();
      fireEvent.click(await screen.findByRole('button', { name: /すべて選択|Select all/i }));
      flush();
      fireEvent.click(await screen.findByRole('button', { name: /(確定|Confirm)/i }));
      flush();

      // Now Bluesky is included -> Misskey-only features are hidden, 300-char limit & image button remain
      expect(document.getElementById('max_charCount')?.textContent).toBe('300');
      expect(document.getElementById('cw')).toBeNull();
      expect(document.getElementById('poll_toggle_button')).toBeNull();
      expect(document.getElementById('select_custom_emoji_button')).toBeNull();
      expect(document.getElementById('visibility_public')).toBeNull();
      expect(document.querySelector('.mizuna-composer-subbar')).toBeNull();
      expect(document.getElementById('select_picture_button')).toBeInTheDocument();
      expect(document.getElementById('note_end_mizuna_checkbox')).toBeInTheDocument();
    });
  });

  describe('HistoryView: Bluesky Feed', () => {
    it('renders Bluesky posts in HistoryView', async () => {
      await db.account.add({
        id: 1,
        platform: 'bluesky',
        token: 'bsky_jwt',
        refreshToken: 'bsky_ref',
        did: 'did:plc:bsky1',
        name: 'Blueskyテスト',
        username: 'bskytest.bsky.social',
        address: 'bsky.social',
        avatarurl: '',
        add_mizuna_versinon: '5.0.0',
      });

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
        if (String(url).includes('app.bsky.feed.getAuthorFeed')) {
          return {
            ok: true,
            json: async () => ({
              feed: [
                {
                  post: {
                    uri: 'at://did:plc:bsky1/app.bsky.feed.post/p1',
                    cid: 'cid_p1',
                    author: {
                      did: 'did:plc:bsky1',
                      handle: 'bskytest.bsky.social',
                      displayName: 'Blueskyテスト',
                    },
                    record: {
                      text: 'Bluesky履歴アイテム',
                      createdAt: '2026-11-29T12:00:00Z',
                    },
                  },
                },
              ],
            }),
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
        expect(screen.getByText('Bluesky履歴アイテム')).toBeInTheDocument();
      });

      fetchSpy.mockRestore();
    });
  });
});
