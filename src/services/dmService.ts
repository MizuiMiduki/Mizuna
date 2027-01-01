import { isBlueskyAccount, isMastodonAccount, type AccountRecord } from '../db/database';
import { fetchBlueskyWithAuth } from './blueskyApi';
import {
  buildMastodonServiceUrl,
  fetchMastodonStatusContext,
  stripMastodonHtml,
} from './mastodonApi';
import { fetchMyUserId, fetchUserMentions, fetchUserNotes, type MisskeyNote } from './misskeyApi';

const BSKY_CHAT_PROXY = 'did:web:api.bsky.chat#bsky_chat';
export const DM_PAGE_SIZE = 25;

export interface DmRoomMessagesPage {
  messages: DmThreadMessage[];
  cursor?: string;
  hasMore: boolean;
}

export interface DmRecipient {
  id: string;
  username: string;
  acct: string;
  name: string;
  avatarUrl?: string;
}

export interface DmMediaItem {
  url: string;
  thumbnailUrl?: string;
  type?: string;
  name?: string;
}

export interface DmThreadMessage {
  id: string;
  text: string;
  createdAt: string;
  isMine: boolean;
  media?: DmMediaItem[];
}

export interface DmThreadConversation {
  partner: DmRecipient;
  messages: DmThreadMessage[];
  updatedAt: string;
  convoId?: string;
  lastStatusId?: string;
  unread?: boolean;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * DM メッセージ本文から自分宛てのメンション（@username / @username@host）を除去する
 */
export function stripSelfMentionsFromDmText(
  text: string,
  account?: Pick<AccountRecord, 'username' | 'address'> | null
): string {
  if (!text || !account?.username) return text;
  const username = account.username.trim().replace(/^@+/, '');
  if (!username) return text;

  const cleanHost = (account.address || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  const escapedUser = escapeRegExp(username);
  const hostPart = cleanHost ? `(?:@${escapeRegExp(cleanHost)})?` : '';
  const mentionRe = new RegExp(
    `(^|[\\s\\u3000(<\\[「『（])@${escapedUser}${hostPart}(?=$|[\\s\\u3000)>\\]」』）.,!?;:、。！？])`,
    'gi'
  );

  const stripped = text
    .replace(mentionRe, '$1')
    .replace(/^[ \t]+/gm, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/^\n+/, '')
    .trim();

  return stripped.length > 0 ? stripped : text;
}

/**
 * 選択中アカウントのプラットフォームに応じて DM 宛先ユーザーを検索する
 */
export async function searchDmRecipients(
  account: AccountRecord,
  query: string,
  limit = 10
): Promise<DmRecipient[]> {
  const trimmed = query.trim().replace(/^@/, '');
  if (!trimmed) return [];

  if (isBlueskyAccount(account)) {
    const path = `/xrpc/app.bsky.actor.searchActors?q=${encodeURIComponent(trimmed)}&limit=${limit}`;
    const res = await fetchBlueskyWithAuth(account, path, { method: 'GET' });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      actors?: Array<{
        did?: string;
        handle?: string;
        displayName?: string;
        avatar?: string;
      }>;
    };
    return (data.actors ?? [])
      .filter((a) => Boolean(a.did && a.handle))
      .map((a) => ({
        id: a.did!,
        username: a.handle!,
        acct: `@${a.handle!}`,
        name: a.displayName || a.handle!,
        avatarUrl: a.avatar,
      }));
  }

  if (isMastodonAccount(account)) {
    const serviceUrl = buildMastodonServiceUrl(account.address);
    const res = await fetch(
      `${serviceUrl}/api/v1/accounts/search?q=${encodeURIComponent(trimmed)}&limit=${limit}&resolve=true`,
      {
        headers: {
          Authorization: `Bearer ${account.token}`,
        },
      }
    );
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const list = (await res.json()) as Array<{
      id?: string;
      username?: string;
      acct?: string;
      display_name?: string;
      avatar?: string;
    }>;
    return (Array.isArray(list) ? list : [])
      .filter((u) => Boolean(u.acct || u.username))
      .map((u) => {
        const acctVal = u.acct || u.username!;
        return {
          id: acctVal,
          username: u.username || acctVal,
          acct: acctVal.startsWith('@') ? acctVal : `@${acctVal}`,
          name: u.display_name || u.username || acctVal,
          avatarUrl: u.avatar,
        };
      });
  }

  // Misskey
  const cleanAddress = account.address.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const res = await fetch(`https://${cleanAddress}/api/users/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      i: account.token,
      query: trimmed,
      limit,
      detail: false,
    }),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const users = (await res.json()) as Array<{
    id?: string;
    username?: string;
    host?: string | null;
    name?: string | null;
    avatarUrl?: string;
  }>;
  return (Array.isArray(users) ? users : [])
    .filter((u) => Boolean(u.id && u.username))
    .map((u) => {
      const fullAcct = u.host ? `@${u.username}@${u.host}` : `@${u.username}`;
      return {
        id: u.id!,
        username: u.username!,
        acct: fullAcct,
        name: u.name || u.username!,
        avatarUrl: u.avatarUrl,
      };
    });
}

export interface DmConversationsPage {
  conversations: DmThreadConversation[];
  cursor?: string;
  hasMore: boolean;
}

/**
 * 受信した新着DM・会話一覧をページング取得する（Bluesky / Mastodon / Misskey 対応）
 */
export async function fetchIncomingDmConversationsPage(
  account: AccountRecord,
  options?: { limit?: number; cursor?: string }
): Promise<DmConversationsPage> {
  const limit = options?.limit ?? DM_PAGE_SIZE;

  if (isBlueskyAccount(account)) {
    const myDid = account.did || account.username;
    const cursorParam = options?.cursor ? `&cursor=${encodeURIComponent(options.cursor)}` : '';
    const res = await fetchBlueskyWithAuth(
      account,
      `/xrpc/chat.bsky.convo.listConvos?limit=${limit}${cursorParam}`,
      {
        method: 'GET',
        headers: {
          'Atproto-Proxy': BSKY_CHAT_PROXY,
        },
      }
    );
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      cursor?: string;
      convos?: Array<{
        id: string;
        unreadCount?: number;
        members?: Array<{
          did?: string;
          handle?: string;
          displayName?: string;
          avatar?: string;
        }>;
        lastMessage?: {
          id?: string;
          text?: string;
          sentAt?: string;
          sender?: { did?: string };
        };
      }>;
    };

    const convos: DmThreadConversation[] = [];
    for (const c of data.convos ?? []) {
      const other =
        c.members?.find((m) => m.did && m.did !== myDid) ?? c.members?.[0];
      if (!other?.did) continue;
      const handle = other.handle || other.did;
      const partner: DmRecipient = {
        id: other.did,
        username: handle,
        acct: `@${handle}`,
        name: other.displayName || handle,
        avatarUrl: other.avatar,
      };
      const messages: DmThreadMessage[] = c.lastMessage?.text
        ? [
            {
              id: c.lastMessage.id || `bsky_${c.id}`,
              text: c.lastMessage.text,
              createdAt: c.lastMessage.sentAt || new Date().toISOString(),
              isMine: c.lastMessage.sender?.did === myDid,
            },
          ]
        : [];
      convos.push({
        partner,
        messages,
        updatedAt: c.lastMessage?.sentAt || new Date().toISOString(),
        convoId: c.id,
        unread: (c.unreadCount ?? 0) > 0,
      });
    }
    return {
      conversations: convos,
      cursor: data.cursor,
      hasMore: Boolean(data.cursor && convos.length > 0),
    };
  }

  if (isMastodonAccount(account)) {
    const serviceUrl = buildMastodonServiceUrl(account.address);
    const maxIdParam = options?.cursor ? `&max_id=${encodeURIComponent(options.cursor)}` : '';
    const res = await fetch(`${serviceUrl}/api/v1/conversations?limit=${limit}${maxIdParam}`, {
      headers: {
        Authorization: `Bearer ${account.token}`,
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const list = (await res.json()) as Array<{
      id: string;
      unread?: boolean;
      accounts?: Array<{
        id?: string;
        username?: string;
        acct?: string;
        display_name?: string;
        avatar?: string;
      }>;
      last_status?: {
        id?: string;
        created_at?: string;
        content?: string;
        account?: { username?: string; acct?: string };
        media_attachments?: Array<{
          url?: string;
          preview_url?: string;
          type?: string;
          description?: string | null;
        }>;
      } | null;
    }>;

    const rawList = Array.isArray(list) ? list : [];
    const myAcctLower = account.username.toLowerCase();
    const convos: DmThreadConversation[] = [];
    for (const item of rawList) {
      const other = item.accounts?.[0];
      if (!other) continue;
      const acctVal = other.acct || other.username || other.id || '';
      if (!acctVal) continue;
      const partner: DmRecipient = {
        id: acctVal,
        username: other.username || acctVal,
        acct: acctVal.startsWith('@') ? acctVal : `@${acctVal}`,
        name: other.display_name || other.username || acctVal,
        avatarUrl: other.avatar,
      };
      const last = item.last_status;
      const rawText = last?.content ? stripMastodonHtml(last.content) : '';
      const text = rawText ? stripSelfMentionsFromDmText(rawText, account) : '';
      const senderAcct = (last?.account?.acct || last?.account?.username || '').toLowerCase();
      const media: DmMediaItem[] = (last?.media_attachments ?? [])
        .filter((m) => Boolean(m.url))
        .map((m) => ({
          url: m.url!,
          thumbnailUrl: m.preview_url || m.url!,
          type: m.type === 'video' || m.type === 'gifv' ? 'video/mp4' : 'image/jpeg',
          name: m.description || undefined,
        }));
      const messages: DmThreadMessage[] = last?.id
        ? [
            {
              id: last.id,
              text: text || (media.length > 0 ? '' : '（添付ファイル）'),
              createdAt: last.created_at || new Date().toISOString(),
              isMine: senderAcct === myAcctLower,
              media: media.length > 0 ? media : undefined,
            },
          ]
        : [];
      convos.push({
        partner,
        messages,
        updatedAt: last?.created_at || new Date().toISOString(),
        lastStatusId: last?.id,
        unread: Boolean(item.unread),
      });
    }
    const lastId = rawList[rawList.length - 1]?.id;
    return {
      conversations: convos,
      cursor: lastId,
      hasMore: Boolean(lastId && rawList.length >= limit),
    };
  }

  // Misskey: /api/notes/mentions から visibility === 'specified' を抽出
  const myId = await fetchMyUserId(account);
  const mentions = await fetchUserMentions(account, {
    limit,
    untilId: options?.cursor,
  });
  const dmNotes = mentions.filter((n) => n.visibility === 'specified');

  const grouped = new Map<string, DmThreadConversation>();
  for (const note of dmNotes) {
    const isMine = note.userId === myId;
    if (isMine || !note.user?.id) continue;
    const u = note.user as typeof note.user & { host?: string | null };
    const fullAcct = u.host ? `@${u.username}@${u.host}` : `@${u.username}`;
    const partner: DmRecipient = {
      id: u.id,
      username: u.username,
      acct: fullAcct,
      name: u.name || u.username,
      avatarUrl: u.avatarUrl,
    };
    const media: DmMediaItem[] = (note.files ?? [])
      .filter((f) => Boolean(f.url))
      .map((f) => ({
        url: f.url,
        thumbnailUrl: f.thumbnailUrl || f.url,
        type: f.type,
        name: f.name,
      }));
    const rawBody = note.cw
      ? `[CW: ${note.cw}]\n${note.text || ''}`
      : note.text || (media.length > 0 ? '' : '（添付ファイル）');
    const msg: DmThreadMessage = {
      id: note.id,
      text: rawBody ? stripSelfMentionsFromDmText(rawBody, account) : '',
      createdAt: note.createdAt,
      isMine: false,
      media: media.length > 0 ? media : undefined,
    };
    const existing = grouped.get(partner.id);
    if (existing) {
      existing.messages.push(msg);
      if (note.createdAt > existing.updatedAt) {
        existing.updatedAt = note.createdAt;
      }
    } else {
      grouped.set(partner.id, {
        partner,
        messages: [msg],
        updatedAt: note.createdAt,
      });
    }
  }

  const lastMentionId = mentions[mentions.length - 1]?.id;
  return {
    conversations: Array.from(grouped.values()).map((c) => ({
      ...c,
      messages: c.messages.sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    })),
    cursor: lastMentionId,
    hasMore: Boolean(lastMentionId && mentions.length >= limit),
  };
}

/**
 * 新着 DM 会話一覧を取得する（Misskey / Mastodon / Bluesky）
 */
export async function fetchIncomingDmConversations(
  account: AccountRecord
): Promise<DmThreadConversation[]> {
  const page = await fetchIncomingDmConversationsPage(account, { limit: DM_PAGE_SIZE });
  return page.conversations;
}

interface MisskeyDmCursorState {
  mentionsUntilId?: string;
  sentUntilId?: string;
  mentionsDone?: boolean;
  sentDone?: boolean;
}

function parseMisskeyDmCursor(raw?: string): MisskeyDmCursorState {
  if (!raw) return {};
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as MisskeyDmCursorState;
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // fall through
    }
  }
  return { mentionsUntilId: raw };
}

function isMisskeyNoteForPartner(note: MisskeyNote, partner: DmRecipient): boolean {
  if (note.visibility !== 'specified') return false;
  if (Array.isArray(note.visibleUserIds) && note.visibleUserIds.includes(partner.id)) {
    return true;
  }
  if (Array.isArray(note.mentions) && note.mentions.includes(partner.id)) {
    return true;
  }
  if (note.reply?.userId && note.reply.userId === partner.id) {
    return true;
  }
  const text = (note.text || '').toLowerCase();
  const uname = partner.username.toLowerCase();
  return Boolean(uname && text.includes(`@${uname}`));
}

function mapMisskeyNoteToDmMessage(
  note: MisskeyNote,
  account: AccountRecord,
  isMine: boolean
): DmThreadMessage {
  const media: DmMediaItem[] = (note.files ?? [])
    .filter((f) => Boolean(f.url))
    .map((f) => ({
      url: f.url,
      thumbnailUrl: f.thumbnailUrl || f.url,
      type: f.type,
      name: f.name,
    }));
  const rawBody = note.cw
    ? `[CW: ${note.cw}]\n${note.text || ''}`
    : note.text || (media.length > 0 ? '' : '（添付ファイル）');
  return {
    id: note.id,
    text: rawBody ? stripSelfMentionsFromDmText(rawBody, account) : '',
    createdAt: note.createdAt,
    isMine,
    media: media.length > 0 ? media : undefined,
  };
}

/**
 * 特定トークルームのメッセージ履歴をページング取得する（Bluesky / Mastodon / Misskey 対応）
 */
export async function fetchDmRoomMessagesPage(
  account: AccountRecord,
  convo: DmThreadConversation,
  options?: { limit?: number; cursor?: string }
): Promise<DmRoomMessagesPage> {
  const limit = options?.limit ?? DM_PAGE_SIZE;

  if (isBlueskyAccount(account) && convo.convoId) {
    const myDid = account.did || account.username;
    const cursorParam = options?.cursor ? `&cursor=${encodeURIComponent(options.cursor)}` : '';
    const res = await fetchBlueskyWithAuth(
      account,
      `/xrpc/chat.bsky.convo.getMessages?convoId=${encodeURIComponent(convo.convoId)}&limit=${limit}${cursorParam}`,
      {
        method: 'GET',
        headers: {
          'Atproto-Proxy': BSKY_CHAT_PROXY,
        },
      }
    );
    if (!res.ok) {
      return { messages: options?.cursor ? [] : convo.messages, hasMore: false };
    }
    const data = (await res.json()) as {
      cursor?: string;
      messages?: Array<{
        id?: string;
        text?: string;
        sentAt?: string;
        sender?: { did?: string };
      }>;
    };
    const messages = (data.messages ?? [])
      .filter((m) => Boolean(m.id && m.text))
      .map((m) => ({
        id: m.id!,
        text: m.text!,
        createdAt: m.sentAt || new Date().toISOString(),
        isMine: m.sender?.did === myDid,
      }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    return {
      messages,
      cursor: data.cursor,
      hasMore: Boolean(data.cursor && messages.length > 0),
    };
  }

  if (isMastodonAccount(account)) {
    if (options?.cursor || !convo.lastStatusId) {
      return { messages: [], hasMore: false };
    }
    const myAcctLower = account.username.toLowerCase();
    const all = await fetchMastodonStatusContext(account, convo.lastStatusId);
    const mapped = all.map((n) => {
      const media: DmMediaItem[] = (n.files ?? [])
        .filter((f) => Boolean(f.url))
        .map((f) => ({
          url: f.url,
          thumbnailUrl: f.thumbnailUrl || f.url,
          type: f.type,
          name: f.name,
        }));
      return {
        id: n.id,
        text: n.text
          ? stripSelfMentionsFromDmText(n.text, account)
          : media.length > 0
          ? ''
          : '（添付ファイル）',
        createdAt: n.createdAt,
        isMine: n.user.username.toLowerCase() === myAcctLower,
        media: media.length > 0 ? media : undefined,
      };
    });
    return {
      messages: mapped.sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
      hasMore: false,
    };
  }

  // Misskey: 相手からのメンション (/api/notes/mentions) と自分の送信DM (/api/users/notes) の両方を順に取得
  const cursorState = parseMisskeyDmCursor(options?.cursor);
  const collected = new Map<string, DmThreadMessage>();
  const maxRounds = 2;

  for (let round = 0; round < maxRounds; round++) {
    if (cursorState.mentionsDone && cursorState.sentDone) break;

    const [mentionsRes, sentRes] = await Promise.allSettled([
      cursorState.mentionsDone
        ? Promise.resolve([] as MisskeyNote[])
        : fetchUserMentions(account, {
            limit,
            untilId: cursorState.mentionsUntilId,
          }),
      cursorState.sentDone
        ? Promise.resolve([] as MisskeyNote[])
        : fetchUserNotes(account, {
            limit,
            untilId: cursorState.sentUntilId,
          }),
    ]);

    const mentions =
      mentionsRes.status === 'fulfilled' && Array.isArray(mentionsRes.value)
        ? mentionsRes.value
        : [];
    const sentNotes =
      sentRes.status === 'fulfilled' && Array.isArray(sentRes.value) ? sentRes.value : [];

    for (const note of mentions) {
      if (note.visibility === 'specified' && note.userId === convo.partner.id) {
        collected.set(note.id, mapMisskeyNoteToDmMessage(note, account, false));
      }
    }

    for (const note of sentNotes) {
      if (isMisskeyNoteForPartner(note, convo.partner)) {
        if (!collected.has(note.id)) {
          collected.set(note.id, mapMisskeyNoteToDmMessage(note, account, true));
        }
      }
    }

    if (mentions.length >= limit && mentions[mentions.length - 1]?.id) {
      cursorState.mentionsUntilId = mentions[mentions.length - 1].id;
    } else {
      cursorState.mentionsDone = true;
    }

    if (sentNotes.length >= limit && sentNotes[sentNotes.length - 1]?.id) {
      cursorState.sentUntilId = sentNotes[sentNotes.length - 1].id;
    } else {
      cursorState.sentDone = true;
    }

    if (collected.size > 0) break;
  }

  const hasMore = !(Boolean(cursorState.mentionsDone) && Boolean(cursorState.sentDone));
  const messages = Array.from(collected.values()).sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt)
  );

  return {
    messages,
    cursor: hasMore ? JSON.stringify(cursorState) : undefined,
    hasMore,
  };
}

/**
 * 特定トークルームのメッセージ履歴を取得する（Bluesky / Mastodon 対応）
 */
export async function fetchDmRoomMessages(
  account: AccountRecord,
  convo: DmThreadConversation
): Promise<DmThreadMessage[]> {
  const page = await fetchDmRoomMessagesPage(account, convo);
  const existingIds = new Set(page.messages.map((m) => m.id));
  const merged = [...page.messages];
  for (const m of convo.messages) {
    if (!existingIds.has(m.id)) merged.push(m);
  }
  return merged.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
