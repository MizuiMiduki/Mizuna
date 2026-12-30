import { mizuna_options } from '../config/mizunaOptions';
import { resolveMizunaSignature, type AccountRecord } from '../db/database';
import { compressAndConvertToWebP } from '../utils/image';
import { isImageMimeType } from '../utils/fileType';
import { safeLocalStorage, safeSessionStorage } from '../utils/storage';
import { setBoundedMapEntry } from '../utils/cache';

export interface MiAuthCheckResponse {
  ok: boolean;
  token?: string;
  user?: {
    id: string;
    name: string | null;
    username: string;
    avatarUrl: string;
  };
}

export interface MisskeyUserResponse {
  id: string;
  name: string | null;
  username: string;
  avatarUrl: string;
}

export class MisskeyApiError extends Error {
  status?: number;
  code?: string;
  isAuthError: boolean;
  isNetworkError: boolean;

  constructor(
    message: string,
    options?: { status?: number; code?: string; isAuthError?: boolean; isNetworkError?: boolean }
  ) {
    super(message);
    this.name = 'MisskeyApiError';
    this.status = options?.status;
    this.code = options?.code;
    this.isAuthError = options?.isAuthError ?? false;
    this.isNetworkError = options?.isNetworkError ?? false;
  }
}

export interface MisskeyPollChoice {
  text: string;
  votes: number;
  isVoted: boolean;
}

export interface MisskeyPoll {
  multiple: boolean;
  expiresAt: string | null;
  choices: MisskeyPollChoice[];
}

export interface MisskeyPollParam {
  choices: string[];
  multiple?: boolean;
  expiredAfter?: number | null;
  expiresAt?: number | null;
}

export interface MisskeyChannel {
  id: string;
  name: string;
  description?: string | null;
  bannerUrl?: string | null;
  color?: string;
  isSensitive?: boolean;
  allowRenoteToExternal?: boolean;
}

export interface NoteParam {
  i: string;
  text?: string;
  visibility: 'public' | 'home' | 'followers';
  localOnly?: boolean;
  cw?: string;
  fileIds?: string[];
  replyId?: string;
  channelId?: string;
  poll?: MisskeyPollParam;
}

export interface MisskeyCustomEmoji {
  name: string;
  url: string;
  category?: string | null;
  host?: string | null;
  aliases?: string[];
  license?: string | null;
  isSensitive?: boolean;
}

export interface CustomEmojiItem {
  name: string;
  url: string;
  category: string;
  aliases: string[];
  license?: string | null;
  isSensitive?: boolean;
}

export interface HashtagItem {
  tag: string;
  chart?: number[];
  usersCount?: number;
  mentionedUsersCount?: number;
  mentionedLocalUsersCount?: number;
  attachedUsersCount?: number;
  attachedLocalUsersCount?: number;
}

export interface MisskeyNoteUser {
  id: string;
  name: string | null;
  username: string;
  avatarUrl: string;
  emojis?: MisskeyCustomEmoji[] | Record<string, string>;
  instance?: {
    name?: string;
    faviconUrl?: string;
  };
}

export interface MisskeyFile {
  id: string;
  url: string;
  thumbnailUrl?: string;
  name: string;
  type: string;
  size?: number;
  createdAt?: string;
  isSensitive?: boolean;
  folderId?: string | null;
  comment?: string | null;
}

export interface MisskeyDriveFolder {
  id: string;
  createdAt: string;
  name: string;
  parentId?: string | null;
  foldersCount?: number;
  filesCount?: number;
}

export interface MisskeyDriveInfo {
  capacity: number;
  usage: number;
}

export interface MisskeyNote {
  id: string;
  createdAt: string;
  text: string | null;
  cw: string | null;
  userId: string;
  user: MisskeyNoteUser;
  replyId?: string | null;
  reply?: MisskeyNote | null;
  renoteId?: string | null;
  renote?: MisskeyNote | null;
  visibility: 'public' | 'home' | 'followers' | 'specified';
  localOnly?: boolean;
  channelId?: string | null;
  channel?: {
    id: string;
    name: string;
    color?: string;
  } | null;
  files?: MisskeyFile[];
  repliesCount?: number;
  renoteCount?: number;
  reactions?: Record<string, number>;
  reactionEmojis?: Record<string, string>;
  emojis?: MisskeyCustomEmoji[] | Record<string, string>;
  poll?: MisskeyPoll | null;
  /** Bluesky AT Protocol metadata (when note originates from Bluesky) */
  bskyUri?: string;
  bskyCid?: string;
  bskyRootUri?: string;
  bskyRootCid?: string;
}

// ユーザーIDのインメモリキャッシュ (token -> userId)
const userIdCache = new Map<string, string>();

// サーバーカスタム絵文字のインメモリキャッシュ (address -> Map<emojiName, emojiUrl>)
const serverEmojiCache = new Map<string, Map<string, string>>();
const EMOJI_CACHE_KEY_PREFIX = 'mizuna_emojis:';

// サーバーカスタム絵文字リストのインメモリキャッシュ (address -> CustomEmojiItem[])
const serverEmojiListCache = new Map<string, CustomEmojiItem[]>();
const EMOJI_LIST_CACHE_KEY_PREFIX = 'mizuna_emoji_list:';

// サーバーハッシュタグリストのインメモリキャッシュ (address -> HashtagItem[])
const serverHashtagListCache = new Map<string, HashtagItem[]>();
const HASHTAG_LIST_CACHE_KEY_PREFIX = 'mizuna_hashtag_list:';

/**
 * インスタンスのカスタム絵文字一覧 (/api/emojis) を取得し、絵文字名からURLへのマップを返す
 * メモリキャッシュおよびセッションキャッシュを活用して高速化
 */
export async function fetchServerEmojis(rawAddress: string): Promise<Map<string, string>> {
  const address = rawAddress.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (!address || address.includes(' ') || !address.includes('.')) {
    return new Map();
  }

  const cached = serverEmojiCache.get(address);
  if (cached) {
    return cached;
  }

  // セッションストレージキャッシュを確認
  const storageKey = `${EMOJI_CACHE_KEY_PREFIX}${address}`;
  const storedJson = safeSessionStorage.getItem(storageKey);
  if (storedJson) {
    try {
      const parsed: [string, string][] = JSON.parse(storedJson);
      if (Array.isArray(parsed)) {
        const restoredMap = new Map<string, string>(parsed);
        setBoundedMapEntry(serverEmojiCache, address, restoredMap, 8);
        return restoredMap;
      }
    } catch {
      // JSON parse error, fallback to fetch
    }
  }

  try {
    const res = await fetch(`https://${address}/api/emojis`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });

    let data: any;
    if (res.ok) {
      data = await res.json();
    } else {
      const getRes = await fetch(`https://${address}/api/emojis`);
      if (getRes.ok) {
        data = await getRes.json();
      }
    }

    if (data) {
      const map = new Map<string, string>();
      const list: MisskeyCustomEmoji[] = Array.isArray(data)
        ? data
        : Array.isArray(data?.emojis)
        ? data.emojis
        : [];

      for (const item of list) {
        if (item && item.name && item.url) {
          const lower = item.name.toLowerCase();
          map.set(lower, item.url);
          map.set(`${lower}@.`, item.url);
          if (item.aliases && Array.isArray(item.aliases)) {
            for (const alias of item.aliases) {
              if (alias) {
                const lowerAlias = alias.toLowerCase();
                map.set(lowerAlias, item.url);
                map.set(`${lowerAlias}@.`, item.url);
              }
            }
          }
        }
      }

      setBoundedMapEntry(serverEmojiCache, address, map, 8);
      try {
        safeSessionStorage.setItem(storageKey, JSON.stringify(Array.from(map.entries())));
      } catch {
        // 容量制限時はインメモリのみ保持
      }
      return map;
    }
  } catch (err) {
    console.warn(`Failed to fetch custom emojis from ${address}:`, err);
  }

  return new Map();
}

export function clearServerEmojiCache(): void {
  serverEmojiCache.clear();
  serverEmojiListCache.clear();
}

/**
 * インスタンスのカスタム絵文字一覧 (/api/emojis) を取得し、絵文字ピッカー用のリストを返す
 * メモリキャッシュおよびセッションキャッシュを活用して高速化・通信量削減
 */
export async function fetchServerCustomEmojiList(rawAddress: string): Promise<CustomEmojiItem[]> {
  const address = rawAddress.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (!address || address.includes(' ') || !address.includes('.')) {
    return [];
  }

  const cached = serverEmojiListCache.get(address);
  if (cached) {
    return cached;
  }

  // セッションストレージキャッシュを確認
  const storageKey = `${EMOJI_LIST_CACHE_KEY_PREFIX}${address}`;
  const storedJson = safeSessionStorage.getItem(storageKey);
  if (storedJson) {
    try {
      const parsed: CustomEmojiItem[] = JSON.parse(storedJson);
      if (Array.isArray(parsed)) {
        setBoundedMapEntry(serverEmojiListCache, address, parsed, 8);
        return parsed;
      }
    } catch {
      // JSON parse error
    }
  }

  try {
    const res = await fetch(`https://${address}/api/emojis`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });

    let data: any;
    if (res.ok) {
      data = await res.json();
    } else {
      const getRes = await fetch(`https://${address}/api/emojis`);
      if (getRes.ok) {
        data = await getRes.json();
      }
    }

    if (data) {
      const rawList: MisskeyCustomEmoji[] = Array.isArray(data)
        ? data
        : Array.isArray(data?.emojis)
        ? data.emojis
        : [];

      const list: CustomEmojiItem[] = [];
      const seen = new Set<string>();

      for (const item of rawList) {
        if (item && item.name && item.url && !seen.has(item.name)) {
          seen.add(item.name);
          list.push({
            name: item.name,
            url: item.url,
            category: item.category?.trim() || 'その他',
            aliases: Array.isArray(item.aliases) ? item.aliases.filter(Boolean) : [],
            ...(item.license ? { license: item.license } : {}),
            ...(item.isSensitive ? { isSensitive: true } : {}),
          });
        }
      }

      setBoundedMapEntry(serverEmojiListCache, address, list, 8);
      try {
        // 絵文字件数が過大な場合はセッションストレージのQuota制限(約5MB)を回避するためインメモリのみ保持
        if (list.length <= 1000) {
          safeSessionStorage.setItem(storageKey, JSON.stringify(list));
        }
      } catch {
        // 容量制限時はインメモリのみ保持
      }

      // serverEmojiCache (Map) も同期
      if (!serverEmojiCache.has(address)) {
        const map = new Map<string, string>();
        for (const item of list) {
          const lower = item.name.toLowerCase();
          map.set(lower, item.url);
          map.set(`${lower}@.`, item.url);
          for (const alias of item.aliases) {
            const lowerAlias = alias.toLowerCase();
            map.set(lowerAlias, item.url);
            map.set(`${lowerAlias}@.`, item.url);
          }
        }
        setBoundedMapEntry(serverEmojiCache, address, map, 8);
      }

      return list;
    }

    throw new Error(`Failed to fetch emojis from ${address} (HTTP status: ${res.status})`);
  } catch (err) {
    console.warn(`Failed to fetch custom emoji list from ${address}:`, err);
    throw err;
  }
}

function normalizeHashtagItem(raw: unknown): HashtagItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const rawTag = typeof record.tag === 'string' ? record.tag.trim() : '';
  if (!rawTag) return null;
  const tag = rawTag.startsWith('#') ? rawTag.slice(1) : rawTag;
  if (!tag) return null;
  return {
    tag,
    chart: Array.isArray(record.chart) ? record.chart.filter((v): v is number => typeof v === 'number') : undefined,
    usersCount: typeof record.usersCount === 'number' ? record.usersCount : undefined,
    mentionedUsersCount: typeof record.mentionedUsersCount === 'number' ? record.mentionedUsersCount : undefined,
    mentionedLocalUsersCount: typeof record.mentionedLocalUsersCount === 'number' ? record.mentionedLocalUsersCount : undefined,
    attachedUsersCount: typeof record.attachedUsersCount === 'number' ? record.attachedUsersCount : undefined,
    attachedLocalUsersCount: typeof record.attachedLocalUsersCount === 'number' ? record.attachedLocalUsersCount : undefined,
  };
}

function mergeHashtagItems(trendItems: HashtagItem[], listItems: HashtagItem[]): HashtagItem[] {
  const seen = new Set<string>();
  const merged: HashtagItem[] = [];
  for (const item of [...trendItems, ...listItems]) {
    const key = item.tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }
  return merged;
}

function normalizeHashtagAddress(rawAddress: string): string {
  return rawAddress.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
}

export function clearServerHashtagCache(address?: string): void {
  if (address) {
    const cleanAddress = normalizeHashtagAddress(address);
    serverHashtagListCache.delete(cleanAddress);
    try {
      sessionStorage.removeItem(`${HASHTAG_LIST_CACHE_KEY_PREFIX}${cleanAddress}`);
    } catch {
      // Ignore storage error
    }
    return;
  }

  serverHashtagListCache.clear();
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key && key.startsWith(HASHTAG_LIST_CACHE_KEY_PREFIX)) {
        sessionStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage error
  }
}

/**
 * 指定した Misskey インスタンスのトレンド / 人気ハッシュタグリストを取得する (インメモリ + セッションキャッシュ付き)
 */
export async function fetchServerHashtagList(
  address: string,
  forceRefresh = false
): Promise<HashtagItem[]> {
  const cleanAddress = normalizeHashtagAddress(address);
  if (!cleanAddress || cleanAddress.includes(' ') || !cleanAddress.includes('.')) return [];

  if (!forceRefresh) {
    const memCached = serverHashtagListCache.get(cleanAddress);
    if (memCached) return memCached;

    try {
      const sessionRaw = sessionStorage.getItem(`${HASHTAG_LIST_CACHE_KEY_PREFIX}${cleanAddress}`);
      if (sessionRaw) {
        const parsed = JSON.parse(sessionRaw) as HashtagItem[];
        if (Array.isArray(parsed)) {
          setBoundedMapEntry(serverHashtagListCache, cleanAddress, parsed, 12);
          return parsed;
        }
      }
    } catch {
      // Ignore parse error
    }
  }

  let trendItems: HashtagItem[] = [];
  let listItems: HashtagItem[] = [];
  let lastError: unknown = null;

  try {
    const trendRes = await fetch(`https://${cleanAddress}/api/hashtags/trend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    if (trendRes.ok) {
      const data = await trendRes.json();
      if (Array.isArray(data)) {
        trendItems = data.map(normalizeHashtagItem).filter((item): item is HashtagItem => item !== null);
      }
    }
  } catch (err) {
    lastError = err;
  }

  try {
    const listRes = await fetch(`https://${cleanAddress}/api/hashtags/list`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        limit: 100,
        sort: '+attachedUsers',
      }),
    });
    if (listRes.ok) {
      const data = await listRes.json();
      if (Array.isArray(data)) {
        listItems = data.map(normalizeHashtagItem).filter((item): item is HashtagItem => item !== null);
      }
    }
  } catch (err) {
    lastError = err;
  }

  const merged = mergeHashtagItems(trendItems, listItems);
  if (merged.length === 0 && lastError) {
    console.warn(`Failed to fetch hashtag list from ${address}:`, lastError);
    throw lastError;
  }

  setBoundedMapEntry(serverHashtagListCache, cleanAddress, merged, 12);
  try {
    sessionStorage.setItem(
      `${HASHTAG_LIST_CACHE_KEY_PREFIX}${cleanAddress}`,
      JSON.stringify(merged)
    );
  } catch {
    // Ignore storage quota error
  }
  return merged;
}

/**
 * サーバーサイド(PHP)を使わず、ブラウザから直接Misskeyサーバーの生存確認を行う
 * 1. Misskey API (/api/meta) にPOSTリクエストを送信 (CORS標準対応)
 * 2. 万が一 /api/meta がカスタム制限されているサーバーの場合は no-cors での疎通確認にフォールバック
 */
export async function checkServerExists(rawAddress: string): Promise<boolean> {
  const address = rawAddress.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (!address || address.includes(' ') || !address.includes('.')) {
    return false;
  }

  // 1. Misskey公式API (/api/meta) で確認
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const metaRes = await fetch(`https://${address}/api/meta`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ detail: false }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (metaRes.ok) {
      return true;
    }
  } catch {
    // 次の疎通確認へフォールバック
  }

  // 2. HTTPS到達性チェック (mode: 'no-cors' はDNS解決・TLS接続成功時にopaqueレスポンスを返し、存在しないドメインではTypeErrorを投げる)
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    await fetch(`https://${address}/`, {
      method: 'HEAD',
      mode: 'no-cors',
      signal: controller.signal,
    });
    clearTimeout(timer);
    return true;
  } catch {
    return false;
  }
}

/**
 * MiAuth認証ページへリダイレクトするURLを生成する
 */
export function buildMiAuthUrl(address: string, sessionId: string): string {
  const cleanAddress = address.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const callbackOrigin = `${location.protocol}//${location.host}`;
  const appNameWithVersion = `${mizuna_options.app_name} v${mizuna_options.mizuna_version}`;
  return `https://${cleanAddress}/miauth/${sessionId}?name=${encodeURIComponent(
    appNameWithVersion
  )}&callback=${encodeURIComponent(callbackOrigin)}&permission=write:notes,read:account,write:drive,read:drive,read:notes,read:notifications,read:channels`;
}

/**
 * MiAuth 用のセッションIDを生成する
 */
export function generateMiAuthSessionId(): string {
  if (typeof crypto !== 'undefined') {
    if (typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    if (typeof crypto.getRandomValues === 'function') {
      const arr = new Uint8Array(16);
      crypto.getRandomValues(arr);
      return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
    }
  }
  return `${Date.now()}-${performance.now().toString(36)}`;
}

/**
 * 指定サーバーの MiAuth 認証ページへリダイレクトする
 */
export function startMisskeyMiAuth(
  address: string,
  redirect: (url: string) => void = (url) => location.assign(url)
): string {
  const cleanAddress = address.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const sessionId = generateMiAuthSessionId();
  safeLocalStorage.setItem('add_server_address', cleanAddress);
  const miauthUrl = buildMiAuthUrl(cleanAddress, sessionId);
  redirect(miauthUrl);
  return miauthUrl;
}

/**
 * 古い Misskey アクセストークンをサーバー側で失効（削除）する（失敗時は false を返す）
 */
export async function revokeMisskeyToken(address: string, token: string): Promise<boolean> {
  const cleanAddress = address.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (!cleanAddress || !token) return false;
  try {
    const res = await fetch(`https://${cleanAddress}/api/i/revoke-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ i: token }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * MiAuthセッションからアカウント情報を取得する
 */
export async function checkMiAuthSession(
  address: string,
  sessionId: string
): Promise<MiAuthCheckResponse> {
  const cleanAddress = address.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const url = `https://${cleanAddress}/api/miauth/${encodeURIComponent(sessionId)}/check`;
  const res = await fetch(url, {
    method: 'POST',
  });
  if (!res.ok) {
    return { ok: false };
  }
  return (await res.json()) as MiAuthCheckResponse;
}

/**
 * 登録済みアカウントの最新プロフィール情報をサーバーから取得する
 * - 10秒のタイムアウト付き
 * - 認証失効(401/403/AUTHENTICATION_FAILED)やネットワーク断・サーバー停止を詳細に判定
 */
export async function fetchLatestAccountInfo(
  account: AccountRecord,
  timeoutMs = 10000
): Promise<MisskeyUserResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const cleanAddress = account.address.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
    const url = `https://${cleanAddress}/api/i`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ i: account.token }),
      signal: controller.signal,
    });

    if (!res.ok) {
      let code: string | undefined;
      let errorMsg = `HTTP ${res.status}`;
      try {
        const errJson = await res.json();
        if (errJson?.error) {
          code = errJson.error.code;
          errorMsg = errJson.error.message || code || errorMsg;
        }
      } catch {
        // レスポンスがJSONでない場合はステータスコードを使用
      }

      const isAuth =
        res.status === 401 ||
        res.status === 403 ||
        code === 'AUTHENTICATION_FAILED' ||
        code === 'INVALID_PARAM';

      throw new MisskeyApiError(errorMsg, {
        status: res.status,
        code,
        isAuthError: isAuth,
      });
    }

    const data = (await res.json()) as MisskeyUserResponse;
    if (!data || typeof data !== 'object' || !data.username) {
      throw new MisskeyApiError('不正なユーザー情報レスポンスを受信しました');
    }
    return data;
  } catch (err: any) {
    if (err instanceof MisskeyApiError) {
      throw err;
    }
    if (err?.name === 'AbortError') {
      throw new MisskeyApiError('通信がタイムアウトしました（サーバー無応答）', {
        isNetworkError: true,
      });
    }
    throw new MisskeyApiError(err?.message || 'サーバーに接続できませんでした', {
      isNetworkError: true,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 画像をWebP圧縮してMisskeyドライブへアップロードする
 */
export async function uploadImagesToDrive(
  files: File[],
  account: AccountRecord,
  onStatusChange?: (statusText: string) => void,
  sensitiveFlags?: boolean[],
  folderIds?: (string | null | undefined)[] | string | null,
  options?: { skipCompression?: boolean; imageQuality?: number }
): Promise<string[]> {
  const skipCompression = Boolean(options?.skipCompression);
  const imageQuality = options?.imageQuality ?? 0.75;
  const shouldCompressImage = (file: File) =>
    !skipCompression && isImageMimeType(file.type, file.name) && file.type !== 'image/webp';
  const needsCompression = files.some(shouldCompressImage);
  if (needsCompression) {
    onStatusChange?.('画像圧縮中...');
  }
  const compressedFiles = await Promise.all(
    files.map((file) =>
      shouldCompressImage(file) ? compressAndConvertToWebP(file, imageQuality) : Promise.resolve(file)
    )
  );

  onStatusChange?.(`アップロード中 (0/${compressedFiles.length})...`);
  const fileIds: string[] = new Array(compressedFiles.length);
  let completedCount = 0;

  await Promise.all(
    compressedFiles.map(async (file, index) => {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('i', account.token);
      const targetFolderId = Array.isArray(folderIds) ? folderIds[index] : folderIds;
      if (targetFolderId) {
        formData.append('folderId', targetFolderId);
      }
      if (sensitiveFlags?.[index]) {
        formData.append('isSensitive', 'true');
      }

      const res = await fetch(`https://${account.address}/api/drive/files/create`, {
        method: 'POST',
        body: formData,
      });

      if (!res.ok) {
        throw new Error(`ファイルのアップロードに失敗しました: ${file.name}`);
      }

      const data = await res.json();
      fileIds[index] = data.id;
      completedCount++;
      onStatusChange?.(`アップロード中 (${completedCount}/${compressedFiles.length})...`);
    })
  );

  return fileIds;
}

/**
 * 既存のMisskeyドライブファイルのセンシティブ設定を更新する
 */
export async function updateMisskeyDriveFileSensitive(
  account: AccountRecord,
  fileId: string,
  isSensitive: boolean
): Promise<void> {
  const res = await fetch(`https://${account.address}/api/drive/files/update`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      i: account.token,
      fileId,
      isSensitive,
    }),
  });
  if (!res.ok) {
    throw new Error(`画像のセンシティブ設定の更新に失敗しました (HTTP ${res.status})`);
  }
}

/**
 * ノートを送信する (リプライ対応・作成されたノートオブジェクトを返す)
 */
export async function createMisskeyNote(
  account: AccountRecord,
  noteContent: string,
  cwContent: string | null,
  visibility: 'public' | 'home' | 'followers',
  appendFromMizuna: boolean,
  fileIds?: string[],
  replyId?: string,
  extra?: {
    replyNote?: MisskeyNote | null;
    files?: MisskeyFile[];
    localOnly?: boolean;
    poll?: MisskeyPollParam;
    channelId?: string | null;
    channel?: MisskeyChannel | null;
    mizunaSignature?: string;
  }
): Promise<MisskeyNote> {
  const sig = resolveMizunaSignature(extra?.mizunaSignature);
  const suffix = appendFromMizuna ? `\n${sig}` : '';
  const finalText = noteContent ? noteContent + suffix : appendFromMizuna ? sig : '';
  const param: NoteParam = {
    i: account.token,
    visibility,
  };

  if (finalText.length > 0) {
    param.text = finalText;
  }

  if (extra?.localOnly !== undefined) {
    param.localOnly = extra.localOnly;
  }

  if (cwContent && cwContent.length > 0) {
    param.cw = cwContent;
  }

  if (fileIds && fileIds.length > 0) {
    param.fileIds = fileIds;
  }

  if (replyId && replyId.length > 0) {
    param.replyId = replyId;
  }

  if (extra?.channelId && extra.channelId.length > 0) {
    param.channelId = extra.channelId;
  }

  if (extra?.poll && extra.poll.choices.length >= 2) {
    param.poll = extra.poll;
  }

  const res = await fetch(`https://${account.address}/api/notes/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(param),
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }

  let data: any = null;
  try {
    data = await res.json();
  } catch {
    // JSON でない場合はフォールバック
  }

  const rawCreated = data?.createdNote ?? data ?? {};
  const createdNote: MisskeyNote = {
    id: rawCreated.id || `local_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: rawCreated.createdAt || new Date().toISOString(),
    text: rawCreated.text !== undefined ? rawCreated.text : finalText,
    cw:
      rawCreated.cw !== undefined
        ? rawCreated.cw
        : cwContent && cwContent.length > 0
        ? cwContent
        : null,
    userId: rawCreated.userId || String(account.id ?? account.username),
    user: rawCreated.user?.username
      ? rawCreated.user
      : {
          id: String(account.id ?? account.username),
          name: account.name || account.username,
          username: account.username,
          avatarUrl: account.avatarurl,
        },
    visibility: rawCreated.visibility || visibility,
    localOnly: rawCreated.localOnly !== undefined ? rawCreated.localOnly : extra?.localOnly,
    channelId:
      rawCreated.channelId !== undefined
        ? rawCreated.channelId
        : extra?.channelId || null,
    channel:
      rawCreated.channel !== undefined
        ? rawCreated.channel
        : extra?.channel
        ? { id: extra.channel.id, name: extra.channel.name, color: extra.channel.color }
        : null,
    replyId: rawCreated.replyId !== undefined ? rawCreated.replyId : replyId || null,
    reply: rawCreated.reply !== undefined ? rawCreated.reply : extra?.replyNote ?? null,
    files:
      Array.isArray(rawCreated.files) && rawCreated.files.length > 0
        ? rawCreated.files
        : extra?.files ?? [],
    repliesCount: rawCreated.repliesCount ?? 0,
    emojis: rawCreated.emojis,
    poll:
      rawCreated.poll !== undefined
        ? rawCreated.poll
        : extra?.poll
        ? {
            multiple: Boolean(extra.poll.multiple),
            expiresAt:
              typeof extra.poll.expiresAt === 'number'
                ? new Date(extra.poll.expiresAt).toISOString()
                : typeof extra.poll.expiredAfter === 'number'
                ? new Date(Date.now() + extra.poll.expiredAfter).toISOString()
                : null,
            choices: extra.poll.choices.map((choiceText) => ({
              text: choiceText,
              votes: 0,
              isVoted: false,
            })),
          }
        : undefined,
  };

  return createdNote;
}

/**
 * アンケートに投票する (/api/notes/polls/vote)
 */
export async function voteMisskeyPoll(
  account: AccountRecord,
  noteId: string,
  choice: number
): Promise<void> {
  const res = await fetch(`https://${account.address}/api/notes/polls/vote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      i: account.token,
      noteId,
      choice,
    }),
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
}

const USER_ID_STORAGE_PREFIX = 'mizuna_uid:';

/**
 * 自身のMisskeyアカウントIDを取得（ストレージ＆メモリキャッシュ対応）
 * キャッシュが存在する場合は /api/i の往復通信を省略して即座に返却
 */
export async function fetchMyUserId(account: AccountRecord): Promise<string> {
  const cacheKey = `${account.address}:${account.token}`;
  const cached = userIdCache.get(cacheKey);
  if (cached) return cached;

  const storageKey = `${USER_ID_STORAGE_PREFIX}${account.address}:${account.username}`;
  const storedId = safeLocalStorage.getItem(storageKey);
  if (storedId) {
    setBoundedMapEntry(userIdCache, cacheKey, storedId, 64);
    return storedId;
  }

  const res = await fetch(`https://${account.address}/api/i`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ i: account.token }),
  });

  if (!res.ok) {
    throw new MisskeyApiError(`ユーザー情報の取得に失敗しました (HTTP ${res.status})`, {
      status: res.status,
      isAuthError: res.status === 401 || res.status === 403,
    });
  }

  const data = await res.json();
  if (!data?.id) {
    throw new Error('ユーザーIDが見つかりませんでした');
  }

  setBoundedMapEntry(userIdCache, cacheKey, data.id, 64);
  safeLocalStorage.setItem(storageKey, data.id);
  return data.id;
}

/**
 * 自分の投稿履歴を取得する (Issue #129)
 * 直近10件ずつ取得しページネーション可能
 */
export async function fetchUserNotes(
  account: AccountRecord,
  options?: { untilId?: string; sinceId?: string; limit?: number }
): Promise<MisskeyNote[]> {
  const userId = await fetchMyUserId(account);
  const limit = options?.limit ?? 10;

  const payload: Record<string, unknown> = {
    i: account.token,
    userId,
    limit,
    includeReplies: true,
    includeMyRenotes: false,
  };

  if (options?.untilId) payload.untilId = options.untilId;
  if (options?.sinceId) payload.sinceId = options.sinceId;

  const res = await fetch(`https://${account.address}/api/users/notes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new MisskeyApiError(`投稿履歴の取得に失敗しました (HTTP ${res.status})`, {
      status: res.status,
    });
  }

  const notes: MisskeyNote[] = await res.json();
  return Array.isArray(notes) ? notes : [];
}

/**
 * 特定のノートに付いたリプライ一覧を取得する (Issue #130)
 */
export async function fetchNoteChildren(
  account: AccountRecord,
  noteId: string,
  options?: { untilId?: string; limit?: number }
): Promise<MisskeyNote[]> {
  const payload: Record<string, unknown> = {
    i: account.token,
    noteId,
    limit: options?.limit ?? 10,
  };
  if (options?.untilId) payload.untilId = options.untilId;

  const res = await fetch(`https://${account.address}/api/notes/children`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new MisskeyApiError(`リプライ一覧の取得に失敗しました (HTTP ${res.status})`, {
      status: res.status,
    });
  }

  const children: MisskeyNote[] = await res.json();
  return Array.isArray(children) ? children : [];
}

/**
 * 自分宛てのリプライ/メンション一覧を取得する (Issue #130)
 */
export async function fetchUserMentions(
  account: AccountRecord,
  options?: { untilId?: string; limit?: number }
): Promise<MisskeyNote[]> {
  const payload: Record<string, unknown> = {
    i: account.token,
    limit: options?.limit ?? 10,
  };
  if (options?.untilId) payload.untilId = options.untilId;

  const res = await fetch(`https://${account.address}/api/notes/mentions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new MisskeyApiError(`メンション一覧の取得に失敗しました (HTTP ${res.status})`, {
      status: res.status,
    });
  }

  const mentions: MisskeyNote[] = await res.json();
  return Array.isArray(mentions) ? mentions : [];
}

/**
 * 自分の投稿（ノート）を削除する
 */
export async function deleteMisskeyNote(
  account: AccountRecord,
  noteId: string
): Promise<void> {
  const res = await fetch(`https://${account.address}/api/notes/delete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      i: account.token,
      noteId,
    }),
  });

  if (!res.ok) {
    throw new MisskeyApiError(`投稿の削除に失敗しました (HTTP ${res.status})`, {
      status: res.status,
      isAuthError: res.status === 401 || res.status === 403,
    });
  }
}

/**
 * Misskeyドライブにアップロード済みの画像一覧を取得する
 * - 第一優先: `/api/drive/files` (read:drive 権限がある場合)
 * - フォールバック: `read:drive` 未付与の既存アカウントでも利用できるよう `/api/users/notes` (withFiles: true) から添付済み画像を抽出
 */
export async function fetchDriveImages(
  account: AccountRecord,
  options?: {
    untilId?: string;
    limit?: number;
    folderId?: string | null;
    includeVideos?: boolean;
    mediaType?: 'all' | 'image' | 'video' | 'audio' | 'other';
  }
): Promise<MisskeyFile[]> {
  const limit = options?.limit ?? 24;
  const mediaType =
    options?.mediaType ?? (options?.includeVideos ? 'all' : 'image');
  const payload: Record<string, unknown> = {
    i: account.token,
    limit,
  };
  if (mediaType === 'image') {
    payload.type = 'image/*';
  } else if (mediaType === 'video') {
    payload.type = 'video/*';
  } else if (mediaType === 'audio') {
    payload.type = 'audio/*';
  }
  if (options && 'folderId' in options) {
    payload.folderId = options.folderId ?? null;
  }
  if (options?.untilId) {
    payload.untilId = options.untilId;
  }

  try {
    const res = await fetch(`https://${account.address}/api/drive/files`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (res.ok) {
      const files: MisskeyFile[] = await res.json();
      if (Array.isArray(files)) {
        return files.filter((f) => {
          if (!f || !f.id || !f.url) return false;
          if (mediaType === 'image') return !f.type || f.type.startsWith('image/');
          if (mediaType === 'video') return Boolean(f.type?.startsWith('video/'));
          return !f.type || f.type.startsWith('image/') || f.type.startsWith('video/');
        });
      }
    }
  } catch {
    // フォールバックへ進む
  }

  // フォールバック: 自分の画像付き投稿からアップロード済みファイル一覧を抽出
  const userId = await fetchMyUserId(account);
  const notesPayload: Record<string, unknown> = {
    i: account.token,
    userId,
    limit: 30,
    withFiles: true,
    includeMyRenotes: false,
  };
  if (options?.untilId) {
    notesPayload.untilId = options.untilId;
  }

  const notesRes = await fetch(`https://${account.address}/api/users/notes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(notesPayload),
  });

  if (!notesRes.ok) {
    throw new MisskeyApiError(`アップロード済み画像の取得に失敗しました (HTTP ${notesRes.status})`, {
      status: notesRes.status,
    });
  }

  const notes: MisskeyNote[] = await notesRes.json();
  if (!Array.isArray(notes)) return [];

  const seenIds = new Set<string>();
  const collected: MisskeyFile[] = [];
  for (const note of notes) {
    if (Array.isArray(note.files)) {
      for (const file of note.files) {
        if (file && file.id && file.url && (!file.type || file.type.startsWith('image/')) && !seenIds.has(file.id)) {
          seenIds.add(file.id);
          collected.push(file);
        }
      }
    }
  }
  return collected;
}

/**
 * 最新のリリースノート記事情報を RSS フィードから取得する
 * 対象 RSS: https://blossomsarchive.com/blog/category/mizuna/feed/
 * (万が一の CORS 制約時は WordPress REST API に自動フォールバック)
 */
export async function fetchLatestReleaseNote(): Promise<{ title: string; link: string } | null> {
  const rssUrl = 'https://blossomsarchive.com/blog/category/mizuna/feed/';

  // 1. RSS フィードからの取得
  try {
    const res = await fetch(rssUrl);
    if (res.ok) {
      const xmlText = await res.text();

      // DOMParser による抽出
      if (typeof DOMParser !== 'undefined') {
        const parser = new DOMParser();
        const xml = parser.parseFromString(xmlText, 'text/xml');
        const item = xml.querySelector('item');
        if (item) {
          const title = item.querySelector('title')?.textContent?.trim();
          const link = item.querySelector('link')?.textContent?.trim();
          if (link) {
            return {
              title: title || `Mizuna v${mizuna_options.mizuna_version}`,
              link,
            };
          }
        }
      }

      // 正規表現による抽出（CDATA対応・フォールバック）
      const itemMatch = xmlText.match(/<item[\s\S]*?<\/item>/i);
      if (itemMatch) {
        const itemContent = itemMatch[0];
        const linkMatch = itemContent.match(/<link>([\s\S]*?)<\/link>/i);
        const titleMatch = itemContent.match(/<title>([\s\S]*?)<\/title>/i);
        if (linkMatch && linkMatch[1]) {
          const cleanLink = linkMatch[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1').trim();
          const cleanTitle = titleMatch && titleMatch[1]
            ? titleMatch[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1').trim()
            : `Mizuna v${mizuna_options.mizuna_version}`;
          return { title: cleanTitle, link: cleanLink };
        }
      }
    }
  } catch (err) {
    console.warn('[ReleaseNote] RSS直接取得失敗、WordPress REST APIへフォールバック:', err);
  }

  // 2. ブラウザ CORS 等による制限時のフォールバック (CORSヘッダー付きの WP REST API)
  try {
    const apiUrl = 'https://blossomsarchive.com/wp-json/wp/v2/posts?categories=162&per_page=1';
    const res = await fetch(apiUrl);
    if (res.ok) {
      const data = await res.json();
      const latestPost = data?.[0];
      if (latestPost && latestPost.link) {
        return {
          title: latestPost.title?.rendered ?? `Mizuna v${mizuna_options.mizuna_version}`,
          link: latestPost.link,
        };
      }
    }
  } catch (apiErr) {
    console.error('[ReleaseNote] REST APIフォールバック失敗:', apiErr);
  }

  // 3. 最終フォールバック (カテゴリ一覧URL)
  return {
    title: `Mizuna v${mizuna_options.mizuna_version} リリースノート`,
    link: 'https://blossomsarchive.com/blog/category/mizuna/',
  };
}

export interface AnnouncementItem {
  id: string | number;
  title: string;
  link: string;
  date: string;
  snippet?: string;
}

export interface AnnouncementsResult {
  items: AnnouncementItem[];
  totalPages: number;
  totalItems: number;
  currentPage: number;
}

export function formatAnnouncementDate(dateStr: string): string {
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    const day = d.getDate();
    return `${y}年${m}月${day}日`;
  } catch {
    return dateStr;
  }
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&#8216;/g, '‘')
    .replace(/&#8217;/g, '’')
    .replace(/&#8220;/g, '“')
    .replace(/&#8221;/g, '”')
    .replace(/&#8230;|&hellip;/g, '…')
    .replace(/&#160;|&nbsp;/g, ' ')
    .replace(/&amp;/g, '&'); // &amp; は二重展開を防ぐため最後にデコード
}

function stripHtmlTags(input: string): string {
  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(input, 'text/html');
      return doc.body.textContent || '';
    } catch {
      // フォールバック
    }
  }
  let sanitized = input;
  let prev = '';
  do {
    prev = sanitized;
    sanitized = sanitized.replace(/<[^>]*>/g, '');
  } while (sanitized !== prev);
  return sanitized;
}

export async function fetchAnnouncements(page = 1, perPage = 10): Promise<AnnouncementsResult> {
  // 1. まず CORS サポートがある WordPress REST API を優先試行 (_fields で必要項目のみ取得し高速化)
  try {
    const apiUrl = `https://blossomsarchive.com/wp-json/wp/v2/posts?categories=162&per_page=${perPage}&page=${page}&_fields=id,date,link,title,excerpt`;
    const res = await fetch(apiUrl);
    if (res.ok) {
      const totalPages = parseInt(res.headers.get('x-wp-totalpages') || '1', 10);
      const totalItems = parseInt(res.headers.get('x-wp-total') || '0', 10);
      const data = await res.json();
      const items: AnnouncementItem[] = data.map((post: any) => ({
        id: post.id,
        title: post.title?.rendered ? decodeHtmlEntities(post.title.rendered) : '無題',
        link: post.link,
        date: post.date,
        snippet: post.excerpt?.rendered
          ? decodeHtmlEntities(stripHtmlTags(post.excerpt.rendered)).trim()
          : undefined,
      }));
      return {
        items,
        totalPages: Math.max(1, totalPages),
        totalItems,
        currentPage: page,
      };
    }
  } catch (err) {
    console.warn('[Announcements] WordPress REST API 取得失敗、RSS フィードへフォールバック:', err);
  }

  // 2. RSS フィードからの取得（フォールバック）
  try {
    const rssUrl =
      page === 1
        ? 'https://blossomsarchive.com/blog/category/mizuna/feed/'
        : `https://blossomsarchive.com/blog/category/mizuna/feed/?paged=${page}`;
    const res = await fetch(rssUrl);
    if (res.ok) {
      const xmlText = await res.text();
      const itemMatches = xmlText.match(/<item[\s\S]*?<\/item>/gi) || [];
      const clean = (s: string) => decodeHtmlEntities(s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1').trim());

      const items: AnnouncementItem[] = itemMatches.map((itemXml, idx) => {
        const titleMatch = itemXml.match(/<title>([\s\S]*?)<\/title>/i);
        const linkMatch = itemXml.match(/<link>([\s\S]*?)<\/link>/i);
        const dateMatch = itemXml.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
        const descMatch = itemXml.match(/<description>([\s\S]*?)<\/description>/i);
        return {
          id: `rss_${page}_${idx}`,
          title: clean(titleMatch ? titleMatch[1] : `お知らせ (${idx + 1})`),
          link: clean(linkMatch ? linkMatch[1] : 'https://blossomsarchive.com/blog/category/mizuna/'),
          date: clean(dateMatch ? dateMatch[1] : ''),
          snippet: descMatch ? clean(stripHtmlTags(descMatch[1])) : undefined,
        };
      });

      return {
        items,
        totalPages: items.length >= perPage ? page + 1 : page,
        totalItems: items.length,
        currentPage: page,
      };
    }
  } catch (rssErr) {
    console.error('[Announcements] RSS フィード取得失敗:', rssErr);
  }

  return {
    items: [],
    totalPages: 1,
    totalItems: 0,
    currentPage: page,
  };
}

// ==========================================
// Misskey ドライブ管理 API
// ==========================================

async function extractMisskeyErrorDetail(res: Response): Promise<string> {
  try {
    const errBody = await res.json();
    if (errBody?.error?.message) {
      return String(errBody.error.message);
    }
  } catch {
    // ignore non-JSON error body
  }
  return '';
}

async function postMisskeyDriveApi<T>(
  account: AccountRecord,
  endpoint: string,
  payload: Record<string, unknown>,
  fallbackMessage: string
): Promise<T> {
  const res = await fetch(`https://${account.address}/api/${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      i: account.token,
      ...payload,
    }),
  });

  if (!res.ok) {
    const errorDetail = await extractMisskeyErrorDetail(res);
    throw new MisskeyApiError(
      errorDetail ? `${fallbackMessage}: ${errorDetail}` : `${fallbackMessage} (HTTP ${res.status})`,
      { status: res.status }
    );
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const text = await res.text();
  if (!text) {
    return undefined as T;
  }
  return JSON.parse(text) as T;
}

/**
 * ドライブ容量・使用量を取得する
 */
export async function fetchDriveInfo(account: AccountRecord): Promise<MisskeyDriveInfo> {
  return postMisskeyDriveApi<MisskeyDriveInfo>(
    account,
    'drive',
    {},
    'ドライブ情報の取得に失敗しました'
  );
}

/**
 * 指定フォルダ内のファイル一覧を取得する（folderId が null の場合はルート直下）
 */
export async function fetchDriveFiles(
  account: AccountRecord,
  options?: { folderId?: string | null; limit?: number; untilId?: string; type?: string }
): Promise<MisskeyFile[]> {
  const payload: Record<string, unknown> = {
    limit: options?.limit ?? 40,
  };
  if (options && 'folderId' in options) {
    payload.folderId = options.folderId ?? null;
  }
  if (options?.untilId) {
    payload.untilId = options.untilId;
  }
  if (options?.type) {
    payload.type = options.type;
  }
  const files = await postMisskeyDriveApi<MisskeyFile[]>(
    account,
    'drive/files',
    payload,
    'ドライブファイルの取得に失敗しました'
  );
  return Array.isArray(files) ? files : [];
}

/**
 * 指定フォルダ内のサブフォルダ一覧を取得する（folderId が null の場合はルート直下）
 */
export async function fetchDriveFolders(
  account: AccountRecord,
  options?: { folderId?: string | null; limit?: number; untilId?: string }
): Promise<MisskeyDriveFolder[]> {
  const payload: Record<string, unknown> = {
    limit: options?.limit ?? 50,
  };
  if (options && 'folderId' in options) {
    payload.folderId = options.folderId ?? null;
  }
  if (options?.untilId) {
    payload.untilId = options.untilId;
  }
  const folders = await postMisskeyDriveApi<MisskeyDriveFolder[]>(
    account,
    'drive/folders',
    payload,
    'フォルダ一覧の取得に失敗しました'
  );
  return Array.isArray(folders) ? folders : [];
}

/**
 * ドライブに新規ファイルをアップロードする
 */
export async function uploadDriveFile(
  account: AccountRecord,
  file: File,
  options?: {
    folderId?: string | null;
    name?: string;
    isSensitive?: boolean;
    comment?: string;
  }
): Promise<MisskeyFile> {
  const formData = new FormData();
  formData.append('i', account.token);
  formData.append('file', file);
  if (options?.folderId) {
    formData.append('folderId', options.folderId);
  }
  if (options?.name) {
    formData.append('name', options.name);
  }
  if (options?.isSensitive) {
    formData.append('isSensitive', 'true');
  }
  if (options?.comment) {
    formData.append('comment', options.comment);
  }

  const res = await fetch(`https://${account.address}/api/drive/files/create`, {
    method: 'POST',
    body: formData,
  });

  if (!res.ok) {
    const errorDetail = await extractMisskeyErrorDetail(res);
    throw new MisskeyApiError(
      errorDetail
        ? `ファイルのアップロードに失敗しました: ${errorDetail}`
        : `ファイルのアップロードに失敗しました (${file.name}, HTTP ${res.status})`,
      { status: res.status }
    );
  }

  return (await res.json()) as MisskeyFile;
}

/**
 * ドライブファイルのプロパティ（名前・フォルダ・センシティブ・説明文）を更新する
 */
export async function updateDriveFile(
  account: AccountRecord,
  fileId: string,
  updates: {
    folderId?: string | null;
    name?: string;
    isSensitive?: boolean;
    comment?: string | null;
  }
): Promise<MisskeyFile> {
  return postMisskeyDriveApi<MisskeyFile>(
    account,
    'drive/files/update',
    {
      fileId,
      ...updates,
    },
    'ファイル情報の更新に失敗しました'
  );
}

/**
 * ドライブファイルを削除する
 */
export async function deleteDriveFile(account: AccountRecord, fileId: string): Promise<void> {
  await postMisskeyDriveApi<void>(
    account,
    'drive/files/delete',
    { fileId },
    'ファイルの削除に失敗しました'
  );
}

/**
 * ドライブに新しいフォルダを作成する
 */
export async function createDriveFolder(
  account: AccountRecord,
  name: string,
  parentId?: string | null
): Promise<MisskeyDriveFolder> {
  const payload: Record<string, unknown> = { name };
  if (parentId !== undefined) {
    payload.parentId = parentId;
  }
  return postMisskeyDriveApi<MisskeyDriveFolder>(
    account,
    'drive/folders/create',
    payload,
    'フォルダの作成に失敗しました'
  );
}

/**
 * ドライブフォルダの名前や親フォルダを更新する
 */
export async function updateDriveFolder(
  account: AccountRecord,
  folderId: string,
  updates: {
    name?: string;
    parentId?: string | null;
  }
): Promise<MisskeyDriveFolder> {
  return postMisskeyDriveApi<MisskeyDriveFolder>(
    account,
    'drive/folders/update',
    {
      folderId,
      ...updates,
    },
    'フォルダの更新に失敗しました'
  );
}

/**
 * ドライブフォルダを削除する
 */
export async function deleteDriveFolder(account: AccountRecord, folderId: string): Promise<void> {
  await postMisskeyDriveApi<void>(
    account,
    'drive/folders/delete',
    { folderId },
    'フォルダの削除に失敗しました'
  );
}

const channelListCache = new Map<string, MisskeyChannel[]>();

/**
 * 参加中・所有・お気に入りの Misskey チャンネル一覧を取得する（オンデマンド・キャッシュ付き）
 */
export async function fetchMisskeyChannels(
  account: AccountRecord,
  forceRefresh = false
): Promise<MisskeyChannel[]> {
  const cacheKey = `${account.address}:${account.username}:${account.token}`;
  if (!forceRefresh && channelListCache.has(cacheKey)) {
    return channelListCache.get(cacheKey)!;
  }

  const endpoints = [
    { path: 'channels/followed', body: { i: account.token, limit: 100 } },
    { path: 'channels/owned', body: { i: account.token, limit: 100 } },
    { path: 'channels/my-favorites', body: { i: account.token } },
  ];

  const results = await Promise.allSettled(
    endpoints.map(async (ep) => {
      const res = await fetch(`https://${account.address}/api/${ep.path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ep.body),
      });
      if (!res.ok) {
        let errorCode: string | undefined;
        try {
          const errJson = (await res.json()) as { error?: { code?: string } };
          errorCode = errJson?.error?.code;
        } catch {
          // ignore JSON parse error
        }
        const err = new Error(`HTTP ${res.status}`) as Error & {
          status?: number;
          code?: string;
        };
        err.status = res.status;
        err.code = errorCode;
        throw err;
      }
      const data = await res.json();
      return Array.isArray(data) ? (data as MisskeyChannel[]) : [];
    })
  );

  const succeeded = results.filter(
    (r): r is PromiseFulfilledResult<MisskeyChannel[]> => r.status === 'fulfilled'
  );
  const hasPermissionError = results.some((r) => {
    if (r.status !== 'rejected') return false;
    const reason = r.reason as { status?: number; code?: string } | undefined;
    return (
      reason?.status === 401 ||
      reason?.status === 403 ||
      reason?.code === 'PERMISSION_DENIED'
    );
  });

  const seen = new Set<string>();
  const merged: MisskeyChannel[] = [];
  for (const res of succeeded) {
    for (const ch of res.value) {
      if (!ch?.id || seen.has(ch.id)) continue;
      seen.add(ch.id);
      merged.push(ch);
    }
  }

  if (succeeded.length === 0 || (merged.length === 0 && hasPermissionError)) {
    if (hasPermissionError) {
      throw new Error(
        'チャンネル一覧の取得権限（read:channels）がありません。アカウント設定から再認証してください。'
      );
    }
    throw new Error('チャンネル一覧の取得に失敗しました');
  }

  setBoundedMapEntry(channelListCache, cacheKey, merged, 16);
  return merged;
}

export interface MisskeyAuthorizedApp {
  id: string;
  name: string;
  description?: string | null;
  iconUrl?: string | null;
  permission?: string[];
  createdAt?: string;
  lastUsedAt?: string | null;
}

/**
 * Misskey サーバー側に登録されている連携済みアプリ／トークン一覧を取得する（POST /api/i/apps）
 */
export async function fetchMisskeyAuthorizedApps(
  account: AccountRecord
): Promise<MisskeyAuthorizedApp[]> {
  const cleanAddress = account.address.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const res = await fetch(`https://${cleanAddress}/api/i/apps`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ i: account.token, limit: 100 }),
  });
  if (!res.ok) {
    let errorCode: string | undefined;
    try {
      const errJson = (await res.json()) as { error?: { code?: string } };
      errorCode = errJson?.error?.code;
    } catch {
      // ignore
    }
    if (res.status === 401 || res.status === 403 || errorCode === 'PERMISSION_DENIED') {
      throw new Error(
        '連携アプリ一覧の取得権限がありません。アカウントを再認証するか、サーバー側の設定から確認してください。'
      );
    }
    throw new Error(`連携アプリ一覧の取得に失敗しました (HTTP ${res.status})`);
  }
  const data = await res.json();
  return Array.isArray(data) ? (data as MisskeyAuthorizedApp[]) : [];
}

/**
 * Misskey サーバー側の指定トークン（tokenId）を失効させる（POST /api/i/revoke-token）
 */
export async function revokeMisskeyTokenById(
  account: AccountRecord,
  tokenId: string
): Promise<boolean> {
  const cleanAddress = account.address.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (!cleanAddress || !account.token || !tokenId) return false;
  try {
    const res = await fetch(`https://${cleanAddress}/api/i/revoke-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ i: account.token, tokenId }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
