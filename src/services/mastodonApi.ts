import { resolveMizunaSignature, type AccountRecord } from '../db/database';
import { setBoundedMapEntry } from '../utils/cache';
import type {
  CustomEmojiItem,
  MisskeyFile,
  MisskeyNote,
  MisskeyPollParam,
} from './misskeyApi';

export const MASTODON_OAUTH_SCOPES =
  'read:accounts read:statuses read:notifications write:statuses write:media';

export interface MastodonAppRegistration {
  clientId: string;
  clientSecret: string;
}

export interface MastodonInstanceLimits {
  maxChars: number;
  maxMedia: number;
}

export interface MastodonProfileResult {
  accountId: string;
  username: string;
  name: string;
  avatarUrl: string;
  maxChars: number;
  maxMedia: number;
}

export function normalizeMastodonHost(rawHost: string): string {
  return rawHost
    .trim()
    .replace(/^@+/, '')
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .toLowerCase();
}

export function buildMastodonServiceUrl(host: string): string {
  const clean = normalizeMastodonHost(host);
  return `https://${clean}`;
}

export function mapVisibilityToMastodon(
  visibility: 'public' | 'home' | 'followers' | 'specified'
): 'public' | 'unlisted' | 'private' | 'direct' {
  if (visibility === 'home') return 'unlisted';
  if (visibility === 'followers') return 'private';
  if (visibility === 'specified') return 'direct';
  return 'public';
}

export function mapMastodonVisibilityToMisskey(
  visibility?: string
): 'public' | 'home' | 'followers' | 'specified' {
  if (visibility === 'unlisted') return 'home';
  if (visibility === 'private') return 'followers';
  if (visibility === 'direct') return 'specified';
  return 'public';
}

const HTML_ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
};

/**
 * Mastodon HTML 本文を読みやすいプレーンテキストへ変換する
 */
export function stripMastodonHtml(html: string): string {
  if (!html) return '';
  const normalized = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n');

  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(normalized, 'text/html');
      return (doc.body.textContent ?? '').replace(/\u00a0/g, ' ').trim();
    } catch {
      // フォールバック
    }
  }

  let text = normalized;
  let prev = '';
  do {
    prev = text;
    text = text.replace(/<[^>]*>/g, '');
  } while (text !== prev);

  text = text.replace(
    /&(amp|lt|gt|quot|#39|apos|nbsp);/g,
    (entity) => HTML_ENTITY_MAP[entity] ?? entity
  );

  return text.trim();
}

/**
 * Mastodon のインスタンス制限（文字数・画像枚数）を取得する
 */
export async function fetchMastodonInstanceLimits(
  rawHost: string
): Promise<MastodonInstanceLimits> {
  const serviceUrl = buildMastodonServiceUrl(rawHost);
  const fallback: MastodonInstanceLimits = { maxChars: 500, maxMedia: 4 };

  try {
    const v2Res = await fetch(`${serviceUrl}/api/v2/instance`);
    if (v2Res.ok) {
      const data = await v2Res.json();
      const maxChars = Number(data?.configuration?.statuses?.max_characters);
      const maxMedia = Number(data?.configuration?.statuses?.max_media_attachments);
      return {
        maxChars: Number.isFinite(maxChars) && maxChars > 0 ? maxChars : 500,
        maxMedia: Number.isFinite(maxMedia) && maxMedia > 0 ? maxMedia : 4,
      };
    }
  } catch {
    // Fallback to v1
  }

  try {
    const v1Res = await fetch(`${serviceUrl}/api/v1/instance`);
    if (v1Res.ok) {
      const data = await v1Res.json();
      const maxChars = Number(
        data?.configuration?.statuses?.max_characters ?? data?.max_toot_chars
      );
      const maxMedia = Number(data?.configuration?.statuses?.max_media_attachments);
      return {
        maxChars: Number.isFinite(maxChars) && maxChars > 0 ? maxChars : 500,
        maxMedia: Number.isFinite(maxMedia) && maxMedia > 0 ? maxMedia : 4,
      };
    }
  } catch {
    // Use defaults
  }

  return fallback;
}

/**
 * Mastodon OAuth アプリを動的登録する (POST /api/v1/apps)
 */
export async function registerMastodonApp(
  rawHost: string,
  redirectUri: string,
  clientName = 'Mizuna',
  website?: string
): Promise<MastodonAppRegistration> {
  const serviceUrl = buildMastodonServiceUrl(rawHost);
  const res = await fetch(`${serviceUrl}/api/v1/apps`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: clientName,
      redirect_uris: redirectUri,
      scopes: MASTODON_OAUTH_SCOPES,
      ...(website ? { website } : {}),
    }),
  });

  if (!res.ok) {
    throw new Error(`Mastodon アプリ登録に失敗しました (HTTP ${res.status})`);
  }

  const data = await res.json();
  if (!data?.client_id || !data?.client_secret) {
    throw new Error('Mastodon アプリ登録レスポンスが不正です');
  }

  return {
    clientId: String(data.client_id),
    clientSecret: String(data.client_secret),
  };
}

export function buildMastodonAuthorizeUrl(params: {
  host: string;
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const serviceUrl = buildMastodonServiceUrl(params.host);
  const url = new URL(`${serviceUrl}/oauth/authorize`);
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', MASTODON_OAUTH_SCOPES);
  url.searchParams.set('state', params.state);
  return url.toString();
}

export async function exchangeMastodonCode(params: {
  host: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  code: string;
}): Promise<string> {
  const serviceUrl = buildMastodonServiceUrl(params.host);
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    client_id: params.clientId,
    client_secret: params.clientSecret,
    redirect_uri: params.redirectUri,
    scope: MASTODON_OAUTH_SCOPES,
  });

  const res = await fetch(`${serviceUrl}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!res.ok) {
    throw new Error(`Mastodon トークン取得に失敗しました (HTTP ${res.status})`);
  }

  const data = await res.json();
  if (!data?.access_token) {
    throw new Error('Mastodon アクセストークンが取得できませんでした');
  }

  return String(data.access_token);
}

/**
 * Mastodon の認証済みプロフィールとインスタンス制限を取得する
 */
export async function fetchMastodonProfile(
  accountOrHost: AccountRecord | string,
  overrideToken?: string
): Promise<MastodonProfileResult> {
  const host = typeof accountOrHost === 'string' ? accountOrHost : accountOrHost.address;
  const token = overrideToken ?? (typeof accountOrHost === 'string' ? '' : accountOrHost.token);
  const serviceUrl = buildMastodonServiceUrl(host);

  const [credRes, limits] = await Promise.all([
    fetch(`${serviceUrl}/api/v1/accounts/verify_credentials`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
    fetchMastodonInstanceLimits(host),
  ]);

  if (!credRes.ok) {
    throw new Error(`Mastodon プロフィール取得に失敗しました (HTTP ${credRes.status})`);
  }

  const profile = await credRes.json();
  const username = String(profile.acct || profile.username || '');
  return {
    accountId: String(profile.id || ''),
    username,
    name: String(profile.display_name || username),
    avatarUrl: String(profile.avatar_static || profile.avatar || ''),
    maxChars: limits.maxChars,
    maxMedia: limits.maxMedia,
  };
}

/**
 * Mastodon に画像をアップロードする (POST /api/v2/media)
 */
export async function uploadMastodonMedia(
  account: AccountRecord,
  file: File,
  description?: string
): Promise<string> {
  const serviceUrl = buildMastodonServiceUrl(account.address);
  const formData = new FormData();
  formData.append('file', file);
  if (description && description.trim().length > 0) {
    formData.append('description', description.trim());
  }

  const res = await fetch(`${serviceUrl}/api/v2/media`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${account.token}`,
    },
    body: formData,
  });

  if (!res.ok) {
    throw new Error(`Mastodon 画像アップロードに失敗しました (HTTP ${res.status})`);
  }

  const data = await res.json();
  const mediaId = String(data?.id || '');
  if (!mediaId) {
    throw new Error('Mastodon 画像 ID が返されませんでした');
  }

  // HTTP 202 Accepted の場合は非同期処理完了を少し待つ
  if (res.status === 202) {
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 400));
      const checkRes = await fetch(`${serviceUrl}/api/v1/media/${encodeURIComponent(mediaId)}`, {
        headers: { Authorization: `Bearer ${account.token}` },
      });
      if (checkRes.status === 200) {
        break;
      }
      if (checkRes.status >= 400) {
        break;
      }
    }
  }

  return mediaId;
}

function mapMastodonEmojis(
  emojis?: Array<{ shortcode?: string; static_url?: string; url?: string }>
): Record<string, string> | undefined {
  if (!Array.isArray(emojis) || emojis.length === 0) return undefined;
  const map: Record<string, string> = {};
  for (const e of emojis) {
    if (e?.shortcode && (e.static_url || e.url)) {
      map[e.shortcode] = e.static_url || e.url!;
    }
  }
  return Object.keys(map).length > 0 ? map : undefined;
}

function mapMastodonMediaToFiles(
  attachments?: Array<{
    id?: string;
    type?: string;
    url?: string;
    preview_url?: string;
    description?: string | null;
  }>
): MisskeyFile[] | undefined {
  if (!Array.isArray(attachments) || attachments.length === 0) return undefined;
  return attachments.map((att, idx) => ({
    id: String(att.id || `masto-media-${idx}`),
    url: String(att.url || att.preview_url || ''),
    thumbnailUrl: String(att.preview_url || att.url || ''),
    name: att.description || `media-${idx + 1}`,
    type: att.type === 'video' || att.type === 'gifv' ? 'video/mp4' : 'image/webp',
    size: 0,
  }));
}

/**
 * Mastodon Status オブジェクトを Mizuna 共通の MisskeyNote 形式へ変換する
 */
export function convertMastodonStatusToMisskeyNote(
  status: any,
  instanceHost: string,
  fallbackAccount?: AccountRecord
): MisskeyNote {
  const reblog = status?.reblog
    ? convertMastodonStatusToMisskeyNote(status.reblog, instanceHost)
    : undefined;

  const acct = status?.account;
  const username = String(acct?.acct || acct?.username || fallbackAccount?.username || 'user');
  const displayName = String(acct?.display_name || username || fallbackAccount?.name || 'User');
  const avatarUrl = String(
    acct?.avatar_static || acct?.avatar || fallbackAccount?.avatarurl || '/icon.png'
  );

  return {
    id: String(status?.id || `masto-${Date.now()}`),
    createdAt: String(status?.created_at || new Date().toISOString()),
    text: status?.content ? stripMastodonHtml(String(status.content)) : null,
    cw: status?.spoiler_text ? String(status.spoiler_text) : null,
    visibility: mapMastodonVisibilityToMisskey(status?.visibility),
    replyId: status?.in_reply_to_id ? String(status.in_reply_to_id) : null,
    repliesCount: typeof status?.replies_count === 'number' ? status.replies_count : 0,
    renoteCount: typeof status?.reblogs_count === 'number' ? status.reblogs_count : 0,
    reactions:
      typeof status?.favourites_count === 'number' && status.favourites_count > 0
        ? { '⭐': status.favourites_count }
        : {},
    emojis: mapMastodonEmojis(status?.emojis),
    userId: String(acct?.id || fallbackAccount?.mastodonAccountId || 'masto-user'),
    user: {
      id: String(acct?.id || fallbackAccount?.mastodonAccountId || 'masto-user'),
      name: displayName,
      username,
      avatarUrl,
      emojis: mapMastodonEmojis(acct?.emojis),
    },
    files: mapMastodonMediaToFiles(status?.media_attachments),
    ...(reblog ? { renote: reblog } : {}),
  };
}

/**
 * Mastodon に投稿する (POST /api/v1/statuses)
 */
export async function createMastodonStatus(
  account: AccountRecord,
  noteContent: string,
  cwContent: string | null,
  visibility: 'public' | 'home' | 'followers' | 'specified',
  appendFromMizuna: boolean,
  options?: {
    files?: File[];
    fileAlts?: string[];
    fallbackFiles?: MisskeyFile[];
    replyNote?: MisskeyNote | null;
    poll?: MisskeyPollParam;
    dmRecipientAccts?: string[];
    mizunaSignature?: string;
  }
): Promise<MisskeyNote> {
  const serviceUrl = buildMastodonServiceUrl(account.address);
  const sig = resolveMizunaSignature(options?.mizunaSignature);
  const suffix = appendFromMizuna ? `\n${sig}` : '';
  let finalText = noteContent
    ? noteContent + suffix
    : appendFromMizuna
    ? sig
    : '';

  if (visibility === 'specified' && options?.dmRecipientAccts && options.dmRecipientAccts.length > 0) {
    const missingMentions = options.dmRecipientAccts
      .map((acct) => (acct.startsWith('@') ? acct : `@${acct}`))
      .filter((mention) => !finalText.toLowerCase().includes(mention.toLowerCase()));
    if (missingMentions.length > 0) {
      finalText = finalText ? `${missingMentions.join(' ')} ${finalText}` : missingMentions.join(' ');
    }
  }

  const uploadFiles = options?.files ?? [];
  const maxMedia = account.mastodonMaxMedia || 4;
  const targetFiles = uploadFiles.slice(0, maxMedia);
  const mediaIds = await Promise.all(
    targetFiles.map((file, i) => uploadMastodonMedia(account, file, options?.fileAlts?.[i]))
  );

  const payload: Record<string, unknown> = {
    status: finalText,
    visibility: mapVisibilityToMastodon(visibility),
  };

  if (cwContent && cwContent.trim().length > 0) {
    payload.spoiler_text = cwContent.trim();
  }

  if (mediaIds.length > 0) {
    payload.media_ids = mediaIds;
  }

  if (options?.replyNote?.id) {
    payload.in_reply_to_id = options.replyNote.id;
  }

  if (options?.poll && options.poll.choices.length >= 2) {
    const nowSec = Math.floor(Date.now() / 1000);
    let expiresIn = 86400; // 24h default
    if (typeof options.poll.expiredAfter === 'number') {
      expiresIn = Math.max(300, Math.round(options.poll.expiredAfter / 1000));
    } else if (typeof options.poll.expiresAt === 'number') {
      expiresIn = Math.max(300, Math.round(options.poll.expiresAt / 1000) - nowSec);
    }
    payload.poll = {
      options: options.poll.choices,
      expires_in: expiresIn,
      multiple: Boolean(options.poll.multiple),
    };
  }

  const res = await fetch(`${serviceUrl}/api/v1/statuses`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${account.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    let errMsg = `HTTP ${res.status}`;
    try {
      const errData = await res.json();
      if (errData?.error) errMsg = String(errData.error);
    } catch {
      // ignore
    }
    throw new Error(`Mastodon 投稿に失敗しました: ${errMsg}`);
  }

  const created = await res.json();
  const converted = convertMastodonStatusToMisskeyNote(created, account.address, account);
  if ((!converted.files || converted.files.length === 0) && options?.fallbackFiles?.length) {
    converted.files = options.fallbackFiles;
  }
  return converted;
}

/**
 * Mastodon の自分の投稿履歴を取得する
 */
export async function fetchMastodonUserStatuses(
  account: AccountRecord,
  maxId?: string,
  limit = 20
): Promise<{ notes: MisskeyNote[]; nextMaxId?: string }> {
  const serviceUrl = buildMastodonServiceUrl(account.address);
  let accountId = account.mastodonAccountId;
  if (!accountId) {
    const profile = await fetchMastodonProfile(account);
    accountId = profile.accountId;
  }

  const url = new URL(
    `${serviceUrl}/api/v1/accounts/${encodeURIComponent(accountId)}/statuses`
  );
  url.searchParams.set('limit', String(limit));
  if (maxId) url.searchParams.set('max_id', maxId);

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${account.token}` },
  });

  if (!res.ok) {
    throw new Error(`Mastodon 投稿履歴の取得に失敗しました (HTTP ${res.status})`);
  }

  const statuses: any[] = await res.json();
  const notes = Array.isArray(statuses)
    ? statuses.map((s) => convertMastodonStatusToMisskeyNote(s, account.address, account))
    : [];
  const nextMaxId =
    notes.length >= limit && notes.length > 0 ? notes[notes.length - 1].id : undefined;

  return { notes, nextMaxId };
}

/**
 * Mastodon のメンション通知を取得する
 */
export async function fetchMastodonNotifications(
  account: AccountRecord,
  maxId?: string,
  limit = 20
): Promise<{ notes: MisskeyNote[]; nextMaxId?: string }> {
  const serviceUrl = buildMastodonServiceUrl(account.address);
  const url = new URL(`${serviceUrl}/api/v1/notifications`);
  url.searchParams.append('types[]', 'mention');
  url.searchParams.set('limit', String(limit));
  if (maxId) url.searchParams.set('max_id', maxId);

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${account.token}` },
  });

  if (!res.ok) {
    throw new Error(`Mastodon 通知の取得に失敗しました (HTTP ${res.status})`);
  }

  const notifications: any[] = await res.json();
  const notes: MisskeyNote[] = [];
  if (Array.isArray(notifications)) {
    for (const n of notifications) {
      if (n?.status) {
        notes.push(convertMastodonStatusToMisskeyNote(n.status, account.address, account));
      }
    }
  }
  const nextMaxId =
    Array.isArray(notifications) && notifications.length >= limit && notifications.length > 0
      ? String(notifications[notifications.length - 1].id)
      : undefined;

  return { notes, nextMaxId };
}

/**
 * Mastodon のスレッド（前後の投稿）を取得する
 */
export async function fetchMastodonStatusContext(
  account: AccountRecord,
  statusId: string
): Promise<MisskeyNote[]> {
  const serviceUrl = buildMastodonServiceUrl(account.address);
  const res = await fetch(
    `${serviceUrl}/api/v1/statuses/${encodeURIComponent(statusId)}/context`,
    {
      headers: { Authorization: `Bearer ${account.token}` },
    }
  );
  if (!res.ok) {
    throw new Error(`Mastodon リプライの取得に失敗しました (HTTP ${res.status})`);
  }
  const data = await res.json();
  const descendants = Array.isArray(data?.descendants) ? data.descendants : [];
  return descendants.map((s: any) =>
    convertMastodonStatusToMisskeyNote(s, account.address, account)
  );
}

/**
 * Mastodon の投稿を削除する
 */
export async function deleteMastodonStatus(
  account: AccountRecord,
  statusId: string
): Promise<void> {
  const serviceUrl = buildMastodonServiceUrl(account.address);
  const res = await fetch(`${serviceUrl}/api/v1/statuses/${encodeURIComponent(statusId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${account.token}` },
  });
  if (!res.ok) {
    throw new Error(`Mastodon 投稿の削除に失敗しました (HTTP ${res.status})`);
  }
}

const mastodonEmojiListCache = new Map<string, CustomEmojiItem[]>();

/**
 * Mastodon インスタンスのカスタム絵文字一覧を取得する
 */
export async function fetchMastodonCustomEmojiList(
  rawHost: string
): Promise<CustomEmojiItem[]> {
  const host = normalizeMastodonHost(rawHost);
  if (!host) return [];

  const cached = mastodonEmojiListCache.get(host);
  if (cached) return cached;

  const serviceUrl = buildMastodonServiceUrl(host);
  const res = await fetch(`${serviceUrl}/api/v1/custom_emojis`);
  if (!res.ok) {
    throw new Error(`Mastodon カスタム絵文字の取得に失敗しました (HTTP ${res.status})`);
  }

  const raw: any[] = await res.json();
  const list: CustomEmojiItem[] = [];
  const seen = new Set<string>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (item?.visible_in_picker === false) continue;
      if (item?.shortcode && (item.static_url || item.url) && !seen.has(item.shortcode)) {
        seen.add(item.shortcode);
        list.push({
          name: String(item.shortcode),
          url: String(item.static_url || item.url),
          category: item.category ? String(item.category).trim() : 'その他',
          aliases: [],
        });
      }
    }
  }

  setBoundedMapEntry(mastodonEmojiListCache, host, list, 8);
  return list;
}
