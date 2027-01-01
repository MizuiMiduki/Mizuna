import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent } from '@solidjs/testing-library';
import { flush } from 'solid-js';
import { AppProvider, useApp } from '../src/store/appStore';
import { DmView } from '../src/components/DmView';
import { FooterNav } from '../src/components/FooterNav';
import { db, DEFAULT_USER_SETTINGS } from '../src/db/database';
import { createMisskeyNote } from '../src/services/misskeyApi';
import { createMastodonStatus } from '../src/services/mastodonApi';
import { sendBlueskyDirectMessage } from '../src/services/blueskyApi';
import {
  DM_PAGE_SIZE,
  fetchDmRoomMessagesPage,
  fetchIncomingDmConversations,
  fetchIncomingDmConversationsPage,
  stripSelfMentionsFromDmText,
} from '../src/services/dmService';
import { hasBlueskyChatPermission } from '../src/utils/version';

describe('DM Feature (v6.9.0)', () => {
  beforeEach(async () => {
    await db.open();
    await db.account.clear();
    await db.setting.clear();
    await db.setting.put({
      ...DEFAULT_USER_SETTINGS,
      id: 1,
      language: 'ja_jp',
    });
  });

  it('hasBlueskyChatPermission checks >= 6.9.0', () => {
    expect(hasBlueskyChatPermission('6.8.0')).toBe(false);
    expect(hasBlueskyChatPermission('6.9.0')).toBe(true);
    expect(hasBlueskyChatPermission('6.10.0')).toBe(true);
  });

  it('createMisskeyNote sends visibility=specified with visibleUserIds', async () => {
    let sentBody: any = null;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      sentBody = JSON.parse(String(init?.body ?? '{}'));
      return new Response(
        JSON.stringify({
          createdNote: { id: 'dm_1', createdAt: '2026-12-31T00:00:00.000Z', text: '秘密メッセージ' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    await createMisskeyNote(
      {
        token: 'tok_mk',
        name: 'Tester',
        username: 'tester',
        address: 'misskey.dm.test',
        avatarurl: '',
        add_mizuna_versinon: '6.9.0',
      },
      '秘密メッセージ',
      null,
      'specified',
      false,
      undefined,
      undefined,
      { visibleUserIds: ['u_target_1', 'u_target_2'] }
    );

    expect(sentBody.visibility).toBe('specified');
    expect(sentBody.visibleUserIds).toEqual(['u_target_1', 'u_target_2']);
    fetchSpy.mockRestore();
  });

  it('createMastodonStatus maps specified to direct and prepends recipient mentions', async () => {
    let sentBody: any = null;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      sentBody = JSON.parse(String(init?.body ?? '{}'));
      return new Response(
        JSON.stringify({
          id: 'masto_dm_1',
          created_at: '2026-12-31T00:00:00.000Z',
          content: '<p>@alice@mastodon.social こんにちは</p>',
          visibility: 'direct',
          account: { id: '1', username: 'tester', acct: 'tester', display_name: 'Tester', avatar: '' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    await createMastodonStatus(
      {
        platform: 'mastodon',
        token: 'tok_masto',
        name: 'Tester',
        username: 'tester',
        address: 'mastodon.dm.test',
        avatarurl: '',
        add_mizuna_versinon: '6.9.0',
      },
      'こんにちは',
      null,
      'specified',
      false,
      { dmRecipientAccts: ['@alice@mastodon.social'] }
    );

    expect(sentBody.visibility).toBe('direct');
    expect(sentBody.status).toBe('@alice@mastodon.social こんにちは');
    fetchSpy.mockRestore();
  });

  it('sendBlueskyDirectMessage calls chat.bsky.convo.getConvoForMembers and sendMessage with Atproto-Proxy', async () => {
    const calledUrls: string[] = [];
    const proxyHeaders: Array<string | null> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      calledUrls.push(url);
      const headers = new Headers(init?.headers);
      proxyHeaders.push(headers.get('Atproto-Proxy'));
      if (url.includes('getConvoForMembers')) {
        return new Response(JSON.stringify({ convo: { id: 'convo_123' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({ id: 'msg_1', sentAt: '2026-12-31T00:00:00.000Z' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const kp = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify']
    );
    const pubJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
    const privJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);

    const res = await sendBlueskyDirectMessage(
      {
        platform: 'bluesky',
        token: 'bsky_tok',
        did: 'did:plc:me',
        dpopPublicJwk: pubJwk,
        dpopPrivateJwk: privJwk,
        name: 'Bsky Tester',
        username: 'tester.bsky.social',
        address: 'bsky.social',
        avatarurl: '',
        add_mizuna_versinon: '6.9.0',
      },
      'Bluesky DMテスト',
      ['did:plc:alice']
    );

    expect(calledUrls.some((u) => u.includes('chat.bsky.convo.getConvoForMembers'))).toBe(true);
    expect(calledUrls.some((u) => u.includes('chat.bsky.convo.sendMessage'))).toBe(true);
    expect(proxyHeaders.every((h) => h === 'did:web:api.bsky.chat#bsky_chat')).toBe(true);
    expect(res.text).toBe('Bluesky DMテスト');
    fetchSpy.mockRestore();
  });

  it('DmView searches recipients, selects one, and sends a Misskey DM chat bubble', async () => {
    const accId = await db.account.add({
      token: 'tok_dm_view',
      name: 'DM Sender',
      username: 'dmsender',
      address: 'misskey.dmview.test',
      avatarurl: 'https://misskey.dmview.test/avatar.png',
      add_mizuna_versinon: '6.9.0',
    });
    await db.setting.update(1, { select_user: accId as number });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.endsWith('/api/users/search')) {
        return new Response(
          JSON.stringify([
            {
              id: 'u_bob',
              username: 'bob',
              host: null,
              name: 'Bob',
              avatarUrl: 'https://misskey.dmview.test/bob.png',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/notes/create')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        expect(body.visibility).toBe('specified');
        expect(body.visibleUserIds).toEqual(['u_bob']);
        return new Response(
          JSON.stringify({
            createdNote: { id: 'dm_sent_1', createdAt: '2026-12-31T00:00:00.000Z', text: body.text },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    let ctxRef: ReturnType<typeof useApp> | undefined;
    function Probe() {
      ctxRef = useApp();
      return null;
    }

    const { container } = render(() => (
      <AppProvider>
        <Probe />
        <DmView />
      </AppProvider>
    ));

    await vi.waitFor(() => {
      expect(ctxRef?.isInitializing()).toBe(false);
      expect(ctxRef?.currentUser()?.id).toBe(accId);
      expect(container.querySelector('#dm_recipient_search_input')).not.toBeNull();
    });

    const searchInput = container.querySelector('#dm_recipient_search_input') as HTMLInputElement;
    await fireEvent.input(searchInput, { target: { value: 'bob' } });

    await vi.waitFor(() => {
      expect(container.textContent).toContain('Bob');
    });

    const resultBtn = container.querySelector('.mizuna-dm-search-item') as HTMLButtonElement;
    await fireEvent.click(resultBtn);
    flush();

    expect(container.querySelector('#dm_back_btn')).not.toBeNull();
    expect(container.textContent).toContain('@bob');

    const msgInput = container.querySelector('#dm_message_input') as HTMLTextAreaElement;
    await fireEvent.input(msgInput, { target: { value: 'チャットテスト' } });
    flush();

    const sendBtn = container.querySelector('#dm_send_btn') as HTMLButtonElement;
    await fireEvent.click(sendBtn);

    await vi.waitFor(() => {
      expect(container.textContent).toContain('チャットテスト');
    });

    await fireEvent.click(container.querySelector('#dm_back_btn') as HTMLButtonElement);
    flush();
    expect(container.querySelector('.mizuna-dm-connected-list')).not.toBeNull();
    expect(container.textContent).toContain('Bob');
    expect(container.textContent).toContain('チャットテスト');

    fetchSpy.mockRestore();
  });

  it('fetchIncomingDmConversations fetches incoming DMs for Misskey and Mastodon', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.endsWith('/api/i')) {
        return new Response(JSON.stringify({ id: 'u_me', username: 'me' }), { status: 200 });
      }
      if (url.endsWith('/api/notes/mentions')) {
        return new Response(
          JSON.stringify([
            {
              id: 'mk_dm_1',
              createdAt: '2026-12-31T00:01:00.000Z',
              text: 'Misskey新着DM',
              cw: null,
              visibility: 'specified',
              userId: 'u_sender',
              user: { id: 'u_sender', username: 'sender', host: null, name: 'Sender', avatarUrl: '' },
            },
            {
              id: 'mk_pub_1',
              createdAt: '2026-12-31T00:00:00.000Z',
              text: '公開メンション',
              cw: null,
              visibility: 'public',
              userId: 'u_sender',
              user: { id: 'u_sender', username: 'sender', host: null, name: 'Sender', avatarUrl: '' },
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/conversations')) {
        return new Response(
          JSON.stringify([
            {
              id: 'masto_c1',
              unread: true,
              accounts: [{ id: '10', username: 'm_alice', acct: 'm_alice@masto.test', display_name: 'M Alice', avatar: '' }],
              last_status: {
                id: 'st_1',
                created_at: '2026-12-31T00:02:00.000Z',
                content: '<p>Mastodon新着DM</p>',
                account: { username: 'm_alice', acct: 'm_alice@masto.test' },
              },
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const mkConvos = await fetchIncomingDmConversations({
      token: 'tok_mk',
      name: 'Me',
      username: 'me',
      address: 'misskey.in.test',
      avatarurl: '',
      add_mizuna_versinon: '6.9.0',
    });
    expect(mkConvos).toHaveLength(1);
    expect(mkConvos[0].messages[0].text).toBe('Misskey新着DM');

    const mastoConvos = await fetchIncomingDmConversations({
      platform: 'mastodon',
      token: 'tok_masto',
      name: 'Me',
      username: 'me',
      address: 'masto.in.test',
      avatarurl: '',
      add_mizuna_versinon: '6.9.0',
    });
    expect(mastoConvos).toHaveLength(1);
    expect(mastoConvos[0].unread).toBe(true);
    expect(mastoConvos[0].messages[0].text).toBe('Mastodon新着DM');

    fetchSpy.mockRestore();
  });

  it('stripSelfMentionsFromDmText strips @me and @me@host while preserving other mentions and emails', () => {
    const me = { username: 'Mizui_Miduki', address: 'misskey.io' };
    expect(stripSelfMentionsFromDmText('@Mizui_Miduki こんにちは', me)).toBe('こんにちは');
    expect(stripSelfMentionsFromDmText('@mizui_miduki@misskey.io\nお疲れ様', me)).toBe('お疲れ様');
    expect(stripSelfMentionsFromDmText('確認 @Mizui_Miduki お願いします', me)).toBe('確認 お願いします');
    expect(stripSelfMentionsFromDmText('@other_user こんにちは', me)).toBe('@other_user こんにちは');
    expect(stripSelfMentionsFromDmText('contact@Mizui_Miduki.jp', me)).toBe('contact@Mizui_Miduki.jp');
    expect(stripSelfMentionsFromDmText('@Mizui_Miduki', me)).toBe('@Mizui_Miduki');
  });

  it('DmView hides self mentions and renders URLs as clickable links in chat bubbles', async () => {
    const accId = await db.account.add({
      token: 'tok_dm_link',
      name: 'DM Receiver',
      username: 'receiver',
      address: 'misskey.dmlink.test',
      avatarurl: '',
      add_mizuna_versinon: '6.9.0',
    });
    await db.setting.update(1, { select_user: accId as number });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.endsWith('/api/i')) {
        return new Response(JSON.stringify({ id: 'u_me', username: 'receiver' }), { status: 200 });
      }
      if (url.endsWith('/api/notes/mentions')) {
        return new Response(
          JSON.stringify([
            {
              id: 'mk_dm_link_1',
              createdAt: '2026-12-31T00:05:00.000Z',
              text: '@receiver@misskey.dmlink.test 詳細はこちら https://example.com/info と docs.example.org です',
              cw: null,
              visibility: 'specified',
              userId: 'u_alice',
              user: { id: 'u_alice', username: 'alice', host: null, name: 'Alice', avatarUrl: '' },
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    let ctxRef: ReturnType<typeof useApp> | undefined;
    function Probe() {
      ctxRef = useApp();
      return null;
    }

    const { container } = render(() => (
      <AppProvider>
        <Probe />
        <DmView />
      </AppProvider>
    ));

    await vi.waitFor(() => {
      expect(ctxRef?.isInitializing()).toBe(false);
      expect(container.textContent).toContain('Alice');
    });

    // トーク一覧プレビューにも自分へのメンションが出ない
    const previewSub = container.querySelector('.mizuna-dm-row-sub');
    expect(previewSub?.textContent).not.toContain('@receiver');
    expect(previewSub?.textContent).toContain('詳細はこちら');

    // ルームを開くとリンクが <a> として描画される
    const convoRow = container.querySelector('.mizuna-dm-convo-row') as HTMLButtonElement;
    await fireEvent.click(convoRow);
    flush();

    const bubbleText = container.querySelector('.mizuna-dm-bubble-text');
    expect(bubbleText?.textContent).not.toContain('@receiver');
    const links = Array.from(container.querySelectorAll('a.mizuna-dm-link')) as HTMLAnchorElement[];
    expect(links).toHaveLength(2);
    expect(links[0].getAttribute('href')).toBe('https://example.com/info');
    expect(links[1].getAttribute('href')).toBe('https://docs.example.org');
    expect(links[0].getAttribute('target')).toBe('_blank');

    fetchSpy.mockRestore();
  });

  it('DmView shows latest 15 messages first and loads older messages on upward scroll', async () => {
    const accId = await db.account.add({
      token: 'tok_dm_paging',
      name: 'DM Paging',
      username: 'paging_me',
      address: 'misskey.dmpaging.test',
      avatarurl: '',
      add_mizuna_versinon: '6.9.0',
    });
    await db.setting.update(1, { select_user: accId as number });

    const page1Notes = Array.from({ length: DM_PAGE_SIZE }, (_, idx) => {
      const n = DM_PAGE_SIZE + 5 - idx; // newest DM_PAGE_SIZE (above older 5..1)
      return {
        id: `mk_note_${n}`,
        createdAt: `2026-12-31T00:${String(n).padStart(2, '0')}:00.000Z`,
        text: `メッセージ ${n}`,
        cw: null,
        visibility: 'specified',
        userId: 'u_alice',
        user: { id: 'u_alice', username: 'alice', host: null, name: 'Alice', avatarUrl: '' },
      };
    });

    const page2Notes = Array.from({ length: 5 }, (_, idx) => {
      const n = 5 - idx; // n=5..1 (older 5)
      return {
        id: `mk_note_${n}`,
        createdAt: `2026-12-31T00:${String(n).padStart(2, '0')}:00.000Z`,
        text: `メッセージ ${n}`,
        cw: null,
        visibility: 'specified',
        userId: 'u_alice',
        user: { id: 'u_alice', username: 'alice', host: null, name: 'Alice', avatarUrl: '' },
      };
    });

    const requestedUntilIds: Array<string | undefined> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.endsWith('/api/i')) {
        return new Response(JSON.stringify({ id: 'u_me', username: 'paging_me' }), { status: 200 });
      }
      if (url.endsWith('/api/notes/mentions')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        requestedUntilIds.push(body.untilId);
        expect(body.limit).toBe(DM_PAGE_SIZE);
        return new Response(
          JSON.stringify(body.untilId ? page2Notes : page1Notes),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    let ctxRef: ReturnType<typeof useApp> | undefined;
    function Probe() {
      ctxRef = useApp();
      return null;
    }

    const { container } = render(() => (
      <AppProvider>
        <Probe />
        <DmView />
      </AppProvider>
    ));

    await vi.waitFor(() => {
      expect(ctxRef?.isInitializing()).toBe(false);
      expect(container.textContent).toContain('Alice');
    });

    await fireEvent.click(container.querySelector('.mizuna-dm-convo-row') as HTMLButtonElement);
    flush();

    await vi.waitFor(() => {
      expect(container.querySelectorAll('.mizuna-dm-bubble-row')).toHaveLength(DM_PAGE_SIZE);
      expect(requestedUntilIds.length).toBeGreaterThanOrEqual(2);
    });
    // openChatRoom 内の fetchDmRoomMessagesPage の then ブロック完了を待つ
    await new Promise((r) => setTimeout(r, 20));
    expect(container.textContent).toContain('メッセージ 20');
    expect(container.textContent).not.toContain('メッセージ 1\n');
    expect(container.textContent).not.toContain('メッセージ 5');

    // 上端へスクロールして古いページを読み込む
    const canvas = container.querySelector('.mizuna-dm-room-canvas') as HTMLDivElement;
    Object.defineProperty(canvas, 'scrollTop', { value: 0, writable: true });
    await fireEvent.scroll(canvas);

    await vi.waitFor(() => {
      expect(container.querySelectorAll('.mizuna-dm-bubble-row')).toHaveLength(DM_PAGE_SIZE + 5);
    });
    expect(requestedUntilIds).toContain('mk_note_6');
    expect(container.textContent).toContain('メッセージ 1');

    // fetchDmRoomMessagesPage 単体でも limit と cursor が効く
    const page = await fetchDmRoomMessagesPage(
      {
        token: 'tok_dm_paging',
        name: 'DM Paging',
        username: 'paging_me',
        address: 'misskey.dmpaging.test',
        avatarurl: '',
        add_mizuna_versinon: '6.9.0',
      },
      {
        partner: { id: 'u_alice', username: 'alice', acct: '@alice', name: 'Alice' },
        messages: [],
        updatedAt: '2026-12-31T00:20:00.000Z',
      }
    );
    expect(page.messages).toHaveLength(DM_PAGE_SIZE);
    expect(page.hasMore).toBe(true);
    expect(JSON.parse(page.cursor || '{}').mentionsUntilId).toBe('mk_note_6');

    fetchSpy.mockRestore();
  });

  it('DmView shows custom emoji picker button only when is_enable_custom_emoji is enabled', async () => {
    const accId = await db.account.add({
      token: 'tok_dm_emoji',
      name: 'DM Emoji',
      username: 'emoji_me',
      address: 'misskey.dmemoji.test',
      avatarurl: '',
      add_mizuna_versinon: '6.10.0',
    });
    await db.setting.update(1, { select_user: accId as number, is_enable_custom_emoji: true });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.endsWith('/api/users/search')) {
        return new Response(
          JSON.stringify([{ id: 'u_bob', username: 'bob', host: null, name: 'Bob', avatarUrl: '' }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    let ctxRef: ReturnType<typeof useApp> | undefined;
    function Probe() {
      ctxRef = useApp();
      return null;
    }

    const { container } = render(() => (
      <AppProvider>
        <Probe />
        <DmView />
      </AppProvider>
    ));

    await vi.waitFor(() => {
      expect(ctxRef?.isInitializing()).toBe(false);
    });

    await fireEvent.input(container.querySelector('#dm_recipient_search_input') as HTMLInputElement, {
      target: { value: 'bob' },
    });
    await vi.waitFor(() => {
      expect(container.querySelector('.mizuna-dm-search-item')).not.toBeNull();
    });
    await fireEvent.click(container.querySelector('.mizuna-dm-search-item') as HTMLButtonElement);
    flush();

    expect(container.querySelector('#dm_emoji_btn')).not.toBeNull();

    await ctxRef?.updateSettings({ is_enable_custom_emoji: false });
    flush();
    expect(container.querySelector('#dm_emoji_btn')).toBeNull();

    fetchSpy.mockRestore();
  });

  it('DmView pins conversations to top and syncs unread badge with FooterNav', async () => {
    const accId = await db.account.add({
      token: 'tok_dm_pin',
      name: 'DM Pin',
      username: 'pin_me',
      address: 'misskey.dmpin.test',
      avatarurl: '',
      add_mizuna_versinon: '6.10.0',
    });
    await db.setting.update(1, { select_user: accId as number });

    window.localStorage.setItem(
      `mizuna_dm_convos_v1_${accId}`,
      JSON.stringify([
        {
          partner: { id: 'u_newer', username: 'newer', acct: '@newer', name: 'Newer User' },
          messages: [
            { id: 'm1', text: '最新メッセージ', createdAt: '2026-12-31T02:00:00.000Z', isMine: false },
          ],
          updatedAt: '2026-12-31T02:00:00.000Z',
          unread: false,
        },
        {
          partner: { id: 'u_older', username: 'older', acct: '@older', name: 'Older User' },
          messages: [
            { id: 'm2', text: '未読メッセージ', createdAt: '2026-12-31T01:00:00.000Z', isMine: false },
          ],
          updatedAt: '2026-12-31T01:00:00.000Z',
          unread: true,
        },
      ])
    );

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    let ctxRef: ReturnType<typeof useApp> | undefined;
    function Probe() {
      ctxRef = useApp();
      return null;
    }

    const { container } = render(() => (
      <AppProvider>
        <Probe />
        <DmView />
        <FooterNav />
      </AppProvider>
    ));

    await vi.waitFor(() => {
      expect(ctxRef?.isInitializing()).toBe(false);
      expect(container.querySelectorAll('.mizuna-dm-convo-item')).toHaveLength(2);
    });

    // 未読があるため下部メニューに未読ドットが表示されている
    expect(container.querySelector('#dm_icon .mizuna-dock-unread-badge')).not.toBeNull();

    // 初期順は Newer User -> Older User
    const rowsBefore = Array.from(container.querySelectorAll('.mizuna-dm-row-name')).map(
      (el) => el.textContent
    );
    expect(rowsBefore).toEqual(['Newer User', 'Older User']);

    // Older User をピン留めすると先頭に移動する
    const pinButtons = container.querySelectorAll('.mizuna-dm-pin-btn');
    await fireEvent.click(pinButtons[1] as HTMLButtonElement);
    flush();

    const rowsAfterPin = Array.from(container.querySelectorAll('.mizuna-dm-row-name')).map(
      (el) => el.textContent
    );
    expect(rowsAfterPin).toEqual(['Older User', 'Newer User']);

    // Older User のトークを開くと未読が解除され、下部メニューの未読ドットも消える
    const firstRowBtn = container.querySelectorAll('.mizuna-dm-convo-row')[0] as HTMLButtonElement;
    await fireEvent.click(firstRowBtn);
    flush();

    await vi.waitFor(() => {
      expect(container.querySelector('#dm_icon .mizuna-dock-unread-badge')).toBeNull();
      expect(container.querySelector('.mizuna-dm-date-divider')?.textContent).toMatch(
        /\d{4}年\d{1,2}月\d{1,2}日/
      );
    });

    fetchSpy.mockRestore();
  });

  it('fetchIncomingDmConversationsPage paginates conversations with cursor for Mastodon', async () => {
    const mastoAcc = {
      id: 21,
      platform: 'mastodon' as const,
      name: 'Me',
      username: 'me',
      address: 'mastodon.social',
      token: 'tok',
      avatarurl: '',
      add_mizuna_versinon: '6.10.0',
    };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('max_id=c2')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(
        JSON.stringify([
          {
            id: 'c1',
            unread: false,
            accounts: [{ id: 'u1', username: 'alice', acct: 'alice', display_name: 'Alice' }],
            last_status: {
              id: 's1',
              created_at: '2026-12-31T10:00:00.000Z',
              content: '<p>hi</p>',
              account: { username: 'alice' },
            },
          },
          {
            id: 'c2',
            unread: false,
            accounts: [{ id: 'u2', username: 'bob', acct: 'bob', display_name: 'Bob' }],
            last_status: {
              id: 's2',
              created_at: '2026-12-31T09:00:00.000Z',
              content: '<p>yo</p>',
              account: { username: 'bob' },
            },
          },
        ]),
        { status: 200 }
      );
    });

    const page1 = await fetchIncomingDmConversationsPage(mastoAcc, { limit: 2 });
    expect(page1.conversations).toHaveLength(2);
    expect(page1.cursor).toBe('c2');
    expect(page1.hasMore).toBe(true);

    const page2 = await fetchIncomingDmConversationsPage(mastoAcc, {
      limit: 2,
      cursor: page1.cursor,
    });
    expect(page2.conversations).toHaveLength(0);
    expect(page2.hasMore).toBe(false);

    fetchSpy.mockRestore();
  });
});
