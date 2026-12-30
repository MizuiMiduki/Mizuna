import { isBlueskyAccount, isMastodonAccount, type AccountRecord } from '../db/database';
import { fetchBlueskyWithAuth } from './blueskyApi';
import {
  buildMastodonServiceUrl,
  fetchMastodonStatusContext,
  stripMastodonHtml,
} from './mastodonApi';
import { fetchMyUserId, fetchUserMentions } from './misskeyApi';

const BSKY_CHAT_PROXY = 'did:web:api.bsky.chat#bsky_chat';

export interface DmRecipient {
  id: string;
  username: string;
  acct: string;
  name: string;
  avatarUrl?: string;
}

export interface DmThreadMessage {
  id: string;
  text: string;
  createdAt: string;
  isMine: boolean;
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

/**
 * 新着 DM 会話一覧を取得する（Misskey / Mastodon / Bluesky）
 */
export async function fetchIncomingDmConversations(
  account: AccountRecord
): Promise<DmThreadConversation[]> {
  if (isBlueskyAccount(account)) {
    const myDid = account.did || account.username;
    const res = await fetchBlueskyWithAuth(account, '/xrpc/chat.bsky.convo.listConvos?limit=20', {
      method: 'GET',
      headers: {
        'Atproto-Proxy': BSKY_CHAT_PROXY,
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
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
    return convos;
  }

  if (isMastodonAccount(account)) {
    const serviceUrl = buildMastodonServiceUrl(account.address);
    const res = await fetch(`${serviceUrl}/api/v1/conversations?limit=30`, {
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
      } | null;
    }>;

    const myAcctLower = account.username.toLowerCase();
    const convos: DmThreadConversation[] = [];
    for (const item of Array.isArray(list) ? list : []) {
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
      const messages: DmThreadMessage[] = last?.id
        ? [
            {
              id: last.id,
              text: text || '（添付ファイル）',
              createdAt: last.created_at || new Date().toISOString(),
              isMine: senderAcct === myAcctLower,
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
    return convos;
  }

  // Misskey: /api/notes/mentions から visibility === 'specified' を抽出
  const myId = await fetchMyUserId(account);
  const mentions = await fetchUserMentions(account, { limit: 30 });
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
    const rawBody = note.cw ? `[CW: ${note.cw}]\n${note.text || ''}` : note.text || '（添付ファイル）';
    const msg: DmThreadMessage = {
      id: note.id,
      text: stripSelfMentionsFromDmText(rawBody, account),
      createdAt: note.createdAt,
      isMine: false,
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

  return Array.from(grouped.values()).map((c) => ({
    ...c,
    messages: c.messages.sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
  }));
}

/**
 * 特定トークルームのメッセージ履歴を取得する（Bluesky / Mastodon 対応）
 */
export async function fetchDmRoomMessages(
  account: AccountRecord,
  convo: DmThreadConversation
): Promise<DmThreadMessage[]> {
  if (isBlueskyAccount(account) && convo.convoId) {
    const myDid = account.did || account.username;
    const res = await fetchBlueskyWithAuth(
      account,
      `/xrpc/chat.bsky.convo.getMessages?convoId=${encodeURIComponent(convo.convoId)}&limit=30`,
      {
        method: 'GET',
        headers: {
          'Atproto-Proxy': BSKY_CHAT_PROXY,
        },
      }
    );
    if (!res.ok) return convo.messages;
    const data = (await res.json()) as {
      messages?: Array<{
        id?: string;
        text?: string;
        sentAt?: string;
        sender?: { did?: string };
      }>;
    };
    return (data.messages ?? [])
      .filter((m) => Boolean(m.id && m.text))
      .map((m) => ({
        id: m.id!,
        text: m.text!,
        createdAt: m.sentAt || new Date().toISOString(),
        isMine: m.sender?.did === myDid,
      }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  if (isMastodonAccount(account) && convo.lastStatusId) {
    const myAcctLower = account.username.toLowerCase();
    const all = await fetchMastodonStatusContext(account, convo.lastStatusId);
    const mapped = all.map((n) => ({
      id: n.id,
      text: stripSelfMentionsFromDmText(n.text || '（添付ファイル）', account),
      createdAt: n.createdAt,
      isMine: n.user.username.toLowerCase() === myAcctLower,
    }));
    const existingIds = new Set(mapped.map((m) => m.id));
    for (const m of convo.messages) {
      if (!existingIds.has(m.id)) mapped.push(m);
    }
    return mapped.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  return convo.messages;
}
