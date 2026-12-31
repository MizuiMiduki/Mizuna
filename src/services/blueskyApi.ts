import { db, resolveMizunaSignature, type AccountRecord, type BlueskySelfLabel } from '../db/database';
import { createDpopProof, refreshBlueskyOAuthToken } from './blueskyOAuth';
import type { MisskeyFile, MisskeyNote } from './misskeyApi';
import { detectUrlsInText } from '../utils/urlLinks';

export interface BlueskyFacet {
  index: {
    byteStart: number;
    byteEnd: number;
  };
  features: Array<
    | { $type: 'app.bsky.richtext.facet#link'; uri: string }
    | { $type: 'app.bsky.richtext.facet#tag'; tag: string }
    | { $type: 'app.bsky.richtext.facet#mention'; did: string }
  >;
}

export function normalizeBlueskyHost(rawHost?: string): string {
  const cleaned = (rawHost || 'bsky.social')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  return cleaned || 'bsky.social';
}

export function buildBlueskyServiceUrl(rawHost?: string): string {
  return `https://${normalizeBlueskyHost(rawHost)}`;
}

/**
 * Bluesky の文字数（書記素数 / 300上限）をカウントする
 */
export function countBlueskyGraphemes(text: string): number {
  if (!text) return 0;
  if (typeof Intl !== 'undefined' && typeof (Intl as any).Segmenter === 'function') {
    const segmenter = new (Intl as any).Segmenter('und', { granularity: 'grapheme' });
    let count = 0;
    for (const _ of segmenter.segment(text)) {
      count++;
    }
    return count;
  }
  return [...text].length;
}

/**
 * AT URI (at://did/collection/rkey) を分解する
 */
export function parseAtUri(uri: string): { repo: string; collection: string; rkey: string } | null {
  if (!uri.startsWith('at://')) return null;
  const parts = uri.slice(5).split('/');
  if (parts.length < 3) return null;
  return {
    repo: parts[0],
    collection: parts[1],
    rkey: parts.slice(2).join('/'),
  };
}

/**
 * AT URI から Web URL (https://bsky.app/profile/{handleOrDid}/post/{rkey}) を生成する
 */
export function buildBlueskyWebUrl(handleOrDid: string, atUri: string): string {
  const parsed = parseAtUri(atUri);
  if (!parsed) return `https://bsky.app/profile/${encodeURIComponent(handleOrDid)}`;
  return `https://bsky.app/profile/${encodeURIComponent(handleOrDid)}/post/${encodeURIComponent(
    parsed.rkey
  )}`;
}

/**
 * テキスト内の URL・ハッシュタグ・メンションから AT Protocol Facets (UTF-8 バイト位置) を生成する
 */
export async function detectBlueskyFacets(
  text: string,
  serviceHost = 'bsky.social'
): Promise<BlueskyFacet[]> {
  if (!text) return [];
  const encoder = new TextEncoder();
  const facets: BlueskyFacet[] = [];

  const toByteIndex = (charIndex: number): number => encoder.encode(text.slice(0, charIndex)).length;

  // 1. URLs (http(s):// 付き、およびスキーム無しドメイン URL)
  for (const urlMatch of detectUrlsInText(text)) {
    facets.push({
      index: {
        byteStart: toByteIndex(urlMatch.start),
        byteEnd: toByteIndex(urlMatch.end),
      },
      features: [{ $type: 'app.bsky.richtext.facet#link', uri: urlMatch.uri }],
    });
  }

  let match: RegExpExecArray | null;

  // 2. Hashtags
  const tagRegex = /(?:^|[\s\u3000(（[「『])(#([^\s\u3000#.,!?。、！？()（）[\]「」『』]+))/g;
  while ((match = tagRegex.exec(text)) !== null) {
    const fullHashTag = match[1];
    const tag = match[2];
    if (!tag) continue;
    const hashOffset = match[0].indexOf(fullHashTag);
    const start = match.index + hashOffset;
    const end = start + fullHashTag.length;
    facets.push({
      index: {
        byteStart: toByteIndex(start),
        byteEnd: toByteIndex(end),
      },
      features: [{ $type: 'app.bsky.richtext.facet#tag', tag: tag.slice(0, 64) }],
    });
  }

  // 3. Mentions (@handle.domain)
  const mentionRegex = /(?:^|[\s\u3000(（[「『])(@([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+))/g;
  const serviceUrl = buildBlueskyServiceUrl(serviceHost);
  while ((match = mentionRegex.exec(text)) !== null) {
    const fullMention = match[1];
    const handle = match[2];
    const mentionOffset = match[0].indexOf(fullMention);
    const start = match.index + mentionOffset;
    const end = start + fullMention.length;
    try {
      const resolveRes = await fetch(
        `${serviceUrl}/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(handle)}`
      );
      if (resolveRes.ok) {
        const data = await resolveRes.json();
        if (typeof data?.did === 'string' && data.did.startsWith('did:')) {
          facets.push({
            index: {
              byteStart: toByteIndex(start),
              byteEnd: toByteIndex(end),
            },
            features: [{ $type: 'app.bsky.richtext.facet#mention', did: data.did }],
          });
        }
      }
    } catch {
      // Ignore mention resolution failure
    }
  }

  facets.sort((a, b) => a.index.byteStart - b.index.byteStart);
  return facets;
}

export async function fetchBlueskyWithAuth(
  account: AccountRecord,
  xrpcPath: string,
  init: RequestInit = {}
): Promise<Response> {
  if (!account.dpopPublicJwk || !account.dpopPrivateJwk) {
    throw new Error('Bluesky OAuth credentials are missing');
  }

  const serviceUrl = buildBlueskyServiceUrl(account.address);
  const fullUrl = `${serviceUrl}${xrpcPath}`;

  const makeOAuthRequest = async (accessToken: string, nonce?: string) => {
    const headers = new Headers(init.headers || {});
    const dpop = await createDpopProof({
      htm: init.method || 'GET',
      htu: fullUrl,
      publicJwk: account.dpopPublicJwk!,
      privateJwk: account.dpopPrivateJwk!,
      nonce,
      accessToken,
    });
    headers.set('Authorization', `DPoP ${accessToken}`);
    headers.set('DPoP', dpop);
    return fetch(fullUrl, {
      ...init,
      headers,
    });
  };

  let res = await makeOAuthRequest(account.token, account.dpopNonce);
  const nextNonce = res.headers?.get?.('DPoP-Nonce') || undefined;
  if (nextNonce) {
    account.dpopNonce = nextNonce;
    if (typeof account.id === 'number') {
      await db.account.update(account.id, { dpopNonce: nextNonce });
    }
  }

  if ((res.status === 400 || res.status === 401) && nextNonce) {
    let isNonceError = false;
    try {
      const errBody = await res.clone().json();
      if (errBody?.error === 'use_dpop_nonce') {
        isNonceError = true;
      }
    } catch {
      // Ignore parse error
    }
    if (isNonceError) {
      res = await makeOAuthRequest(account.token, nextNonce);
    }
  }

  if (res.status === 401 && account.refreshToken) {
    try {
      const refreshed = await refreshBlueskyOAuthToken(account);
      res = await makeOAuthRequest(refreshed.token, refreshed.dpopNonce);
    } catch {
      // Return original 401 response if refresh fails
    }
  }
  return res;
}

/**
 * 最新の Bluesky プロフィール情報を取得する
 */
export async function fetchBlueskyProfile(
  account: AccountRecord
): Promise<{ name: string; username: string; avatarurl: string; did?: string }> {
  const actor = account.did || account.username;
  let profile: any = null;
  try {
    const publicRes = await fetch(
      `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(
        actor
      )}`
    );
    if (publicRes.ok) {
      profile = await publicRes.json();
    }
  } catch {
    // Fallback to authenticated PDS request
  }

  if (!profile) {
    const res = await fetchBlueskyWithAuth(
      account,
      `/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(actor)}`
    );
    if (!res.ok) {
      throw new Error(`Failed to fetch Bluesky profile: HTTP ${res.status}`);
    }
    profile = await res.json();
  }

  return {
    name: String(profile.displayName || profile.handle || account.name),
    username: String(profile.handle || account.username),
    avatarurl: String(profile.avatar || account.avatarurl || ''),
    did: typeof profile.did === 'string' ? profile.did : account.did,
  };
}

/**
 * 画像を Bluesky PDS にアップロードする (com.atproto.repo.uploadBlob)
 */
export async function uploadBlueskyBlob(
  account: AccountRecord,
  file: File
): Promise<{ blob: any; mimeType: string; size: number }> {
  const res = await fetchBlueskyWithAuth(account, '/xrpc/com.atproto.repo.uploadBlob', {
    method: 'POST',
    headers: {
      'Content-Type': file.type || 'image/webp',
    },
    body: file,
  });

  if (!res.ok) {
    throw new Error(`Bluesky uploadBlob failed: HTTP ${res.status}`);
  }
  const data = await res.json();
  return {
    blob: data.blob,
    mimeType: file.type || 'image/webp',
    size: file.size,
  };
}

async function readVideoAspectRatio(
  file: File
): Promise<{ width: number; height: number } | undefined> {
  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return undefined;
  }
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.muted = true;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ratio?: { width: number; height: number }) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(objectUrl);
      resolve(ratio);
    };
    const timer = window.setTimeout(() => finish(undefined), 3000);
    video.onloadedmetadata = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        finish({ width: video.videoWidth, height: video.videoHeight });
      } else {
        finish(undefined);
      }
    };
    video.onerror = () => finish(undefined);
    video.src = objectUrl;
  });
}

/**
 * 動画を Bluesky 動画処理サーバー (video.bsky.app) へアップロードし、処理完了した Blob を返す
 */
export async function uploadBlueskyVideo(
  account: AccountRecord,
  file: File,
  options?: { pollIntervalMs?: number; maxPolls?: number }
): Promise<{ blob: any }> {
  const did = account.did || account.username;
  if (!did) {
    throw new Error('Bluesky account DID is missing');
  }

  const pdsServiceDid = `did:web:${normalizeBlueskyHost(account.address)}`;
  const exp = Math.floor(Date.now() / 1000) + 60 * 30;
  const authRes = await fetchBlueskyWithAuth(
    account,
    `/xrpc/com.atproto.server.getServiceAuth?aud=${encodeURIComponent(
      pdsServiceDid
    )}&lxm=com.atproto.repo.uploadBlob&exp=${exp}`
  );
  if (!authRes.ok) {
    throw new Error(`Bluesky getServiceAuth failed: HTTP ${authRes.status}`);
  }
  const authData = await authRes.json();
  const serviceToken = typeof authData?.token === 'string' ? authData.token : '';
  if (!serviceToken) {
    throw new Error('Bluesky service auth token is missing');
  }

  const uploadUrl = `https://video.bsky.app/xrpc/app.bsky.video.uploadVideo?did=${encodeURIComponent(
    did
  )}&name=${encodeURIComponent(file.name || 'video.mp4')}`;

  const uploadRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${serviceToken}`,
      'Content-Type': file.type || 'video/mp4',
    },
    body: file,
  });

  if (!uploadRes.ok && uploadRes.status !== 409) {
    throw new Error(`Bluesky uploadVideo failed: HTTP ${uploadRes.status}`);
  }

  const uploadData = await uploadRes.json();
  let jobStatus = uploadData?.jobStatus ?? uploadData;

  if (jobStatus?.state === 'JOB_STATE_COMPLETED' && jobStatus?.blob) {
    return { blob: jobStatus.blob };
  }
  if (jobStatus?.state === 'JOB_STATE_FAILED') {
    throw new Error(
      String(jobStatus.message || jobStatus.error || 'Bluesky video processing failed')
    );
  }

  const jobId = typeof jobStatus?.jobId === 'string' ? jobStatus.jobId : '';
  if (!jobId) {
    throw new Error('Bluesky uploadVideo did not return a jobId');
  }

  const pollIntervalMs = options?.pollIntervalMs ?? 1200;
  const maxPolls = options?.maxPolls ?? 90;

  for (let i = 0; i < maxPolls; i++) {
    await new Promise((r) => setTimeout(r, pollIntervalMs));
    const statusRes = await fetch(
      `https://video.bsky.app/xrpc/app.bsky.video.getJobStatus?jobId=${encodeURIComponent(jobId)}`,
      {
        headers: {
          Authorization: `Bearer ${serviceToken}`,
        },
      }
    );
    if (!statusRes.ok) {
      throw new Error(`Bluesky getJobStatus failed: HTTP ${statusRes.status}`);
    }
    const statusData = await statusRes.json();
    jobStatus = statusData?.jobStatus ?? statusData;

    if (jobStatus?.state === 'JOB_STATE_COMPLETED' && jobStatus?.blob) {
      return { blob: jobStatus.blob };
    }
    if (jobStatus?.state === 'JOB_STATE_FAILED') {
      throw new Error(
        String(jobStatus.message || jobStatus.error || 'Bluesky video processing failed')
      );
    }
  }

  throw new Error('Bluesky video processing timed out');
}

/**
 * Bluesky に投稿を作成する (com.atproto.repo.createRecord)
 */
export async function createBlueskyPost(
  account: AccountRecord,
  noteContent: string,
  cwContent: string | null,
  appendFromMizuna: boolean,
  options?: {
    files?: File[];
    fileAlts?: string[];
    selfLabels?: BlueskySelfLabel[];
    fallbackFiles?: MisskeyFile[];
    replyNote?: MisskeyNote | null;
    mizunaSignature?: string;
  }
): Promise<MisskeyNote> {
  const baseBody =
    cwContent && cwContent.trim().length > 0
      ? `[CW: ${cwContent.trim()}]\n${noteContent}`
      : noteContent;
  const sig = resolveMizunaSignature(options?.mizunaSignature);
  const suffix = appendFromMizuna ? `\n${sig}` : '';
  const finalText = baseBody ? baseBody + suffix : appendFromMizuna ? sig : '';

  const facets = await detectBlueskyFacets(finalText, account.address);

  let embed: any;
  const uploadFiles = options?.files ?? [];
  if (uploadFiles.length > 0) {
    const videoIndex = uploadFiles.findIndex((f) => f.type.startsWith('video/'));
    if (videoIndex !== -1) {
      const videoFile = uploadFiles[videoIndex];
      const [uploadedVideo, aspectRatio] = await Promise.all([
        uploadBlueskyVideo(account, videoFile),
        readVideoAspectRatio(videoFile),
      ]);
      const alt = (options?.fileAlts?.[videoIndex] ?? '').trim();
      embed = {
        $type: 'app.bsky.embed.video',
        video: uploadedVideo.blob,
        ...(alt ? { alt } : {}),
        ...(aspectRatio ? { aspectRatio } : {}),
      };
    } else {
      const targetFiles = uploadFiles.slice(0, 4);
      const uploadedImages = await Promise.all(
        targetFiles.map(async (file, i) => {
          const uploaded = await uploadBlueskyBlob(account, file);
          return {
            alt: (options?.fileAlts?.[i] ?? '').trim(),
            image: uploaded.blob,
          };
        })
      );
      embed = {
        $type: 'app.bsky.embed.images',
        images: uploadedImages,
      };
    }
  }

  let reply: any;
  const replyNote = options?.replyNote;
  if (replyNote?.bskyUri && replyNote?.bskyCid) {
    const rootUri = replyNote.bskyRootUri || replyNote.bskyUri;
    const rootCid = replyNote.bskyRootCid || replyNote.bskyCid;
    reply = {
      root: { uri: rootUri, cid: rootCid },
      parent: { uri: replyNote.bskyUri, cid: replyNote.bskyCid },
    };
  }

  const record: Record<string, unknown> = {
    $type: 'app.bsky.feed.post',
    text: finalText,
    createdAt: new Date().toISOString(),
  };
  if (facets.length > 0) record.facets = facets;
  if (embed) record.embed = embed;
  if (reply) record.reply = reply;
  const uniqueLabels = Array.from(new Set(options?.selfLabels ?? []));
  if (uniqueLabels.length > 0) {
    record.labels = {
      $type: 'com.atproto.label.defs#selfLabels',
      values: uniqueLabels.map((val) => ({ val })),
    };
  }

  const repo = account.did || account.username;
  const res = await fetchBlueskyWithAuth(account, '/xrpc/com.atproto.repo.createRecord', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      repo,
      collection: 'app.bsky.feed.post',
      record,
    }),
  });

  if (!res.ok) {
    throw new Error(`Bluesky createRecord failed: HTTP ${res.status}`);
  }

  const created = await res.json();
  const uri = String(created.uri || `at://${repo}/app.bsky.feed.post/${Date.now()}`);
  const cid = String(created.cid || '');

  return {
    id: uri,
    bskyUri: uri,
    bskyCid: cid,
    bskyRootUri: reply?.root?.uri || uri,
    bskyRootCid: reply?.root?.cid || cid,
    createdAt: String(record.createdAt),
    text: finalText,
    cw: null,
    userId: account.did || account.username,
    user: {
      id: account.did || account.username,
      name: account.name || account.username,
      username: account.username,
      avatarUrl: account.avatarurl,
    },
    visibility: 'public',
    replyId: replyNote?.id ?? null,
    reply: replyNote ?? null,
    files: options?.fallbackFiles ?? [],
    repliesCount: 0,
    renoteCount: 0,
  };
}

function mapBlueskyPostViewToNote(
  postView: any,
  extras?: { reply?: MisskeyNote | null; renote?: MisskeyNote | null; rootUri?: string; rootCid?: string }
): MisskeyNote {
  const author = postView?.author || {};
  const record = postView?.record || {};
  const embedImages = Array.isArray(postView?.embed?.images) ? postView.embed.images : [];
  const files: MisskeyFile[] = embedImages.map((img: any, idx: number) => ({
    id: `${postView?.cid || 'img'}_${idx}`,
    url: String(img.fullsize || img.thumb || ''),
    thumbnailUrl: String(img.thumb || img.fullsize || ''),
    name: String(img.alt || `image_${idx + 1}.jpg`),
    type: 'image/jpeg',
  }));
  if (postView?.embed?.playlist) {
    files.push({
      id: `${postView?.cid || 'vid'}_0`,
      url: String(postView.embed.playlist),
      thumbnailUrl: postView.embed.thumbnail ? String(postView.embed.thumbnail) : undefined,
      name: String(postView.embed.alt || 'video.mp4'),
      type: 'video/mp4',
    });
  }

  const uri = String(postView?.uri || '');
  const cid = String(postView?.cid || '');
  const replyRoot = record?.reply?.root;

  return {
    id: uri,
    bskyUri: uri,
    bskyCid: cid,
    bskyRootUri: extras?.rootUri || replyRoot?.uri || uri,
    bskyRootCid: extras?.rootCid || replyRoot?.cid || cid,
    createdAt: String(record?.createdAt || postView?.indexedAt || new Date().toISOString()),
    text: typeof record?.text === 'string' ? record.text : '',
    cw: null,
    userId: String(author.did || author.handle || ''),
    user: {
      id: String(author.did || author.handle || ''),
      name: String(author.displayName || author.handle || ''),
      username: String(author.handle || ''),
      avatarUrl: String(author.avatar || ''),
    },
    visibility: 'public',
    replyId: record?.reply?.parent?.uri || null,
    reply: extras?.reply ?? null,
    renote: extras?.renote ?? null,
    files,
    repliesCount: typeof postView?.replyCount === 'number' ? postView.replyCount : 0,
    renoteCount: typeof postView?.repostCount === 'number' ? postView.repostCount : 0,
    reactions:
      typeof postView?.likeCount === 'number' && postView.likeCount > 0
        ? { '❤️': postView.likeCount }
        : undefined,
  };
}

/**
 * Bluesky ユーザーの投稿一覧を取得する (app.bsky.feed.getAuthorFeed)
 */
export async function fetchBlueskyUserFeed(
  account: AccountRecord,
  limit = 20,
  cursor?: string
): Promise<{ notes: MisskeyNote[]; nextCursor?: string }> {
  const actor = account.did || account.username;
  const params = new URLSearchParams({
    actor,
    limit: String(limit),
    filter: 'posts_with_replies',
  });
  if (cursor) params.set('cursor', cursor);

  const res = await fetchBlueskyWithAuth(
    account,
    `/xrpc/app.bsky.feed.getAuthorFeed?${params.toString()}`
  );
  if (!res.ok) {
    throw new Error(`Bluesky getAuthorFeed failed: HTTP ${res.status}`);
  }

  const data = await res.json();
  const feed = Array.isArray(data?.feed) ? data.feed : [];
  const notes: MisskeyNote[] = feed.map((item: any) => {
    const parentPost = item?.reply?.parent;
    const replyNote = parentPost?.uri ? mapBlueskyPostViewToNote(parentPost) : null;
    const isRepost = item?.reason?.$type === 'app.bsky.feed.defs#reasonRepost';
    const baseNote = mapBlueskyPostViewToNote(item.post, { reply: replyNote });
    if (isRepost) {
      return {
        ...baseNote,
        renote: baseNote,
      };
    }
    return baseNote;
  });

  return {
    notes,
    nextCursor: typeof data?.cursor === 'string' ? data.cursor : undefined,
  };
}

/**
 * Bluesky のメンション・リプライ通知を取得する (app.bsky.notification.listNotifications)
 */
export async function fetchBlueskyNotifications(
  account: AccountRecord,
  limit = 20,
  cursor?: string
): Promise<{ notes: MisskeyNote[]; nextCursor?: string }> {
  const params = new URLSearchParams({
    limit: String(limit),
  });
  if (cursor) params.set('cursor', cursor);

  const res = await fetchBlueskyWithAuth(
    account,
    `/xrpc/app.bsky.notification.listNotifications?${params.toString()}`
  );
  if (!res.ok) {
    throw new Error(`Bluesky listNotifications failed: HTTP ${res.status}`);
  }

  const data = await res.json();
  const notifications = Array.isArray(data?.notifications) ? data.notifications : [];
  const notes: MisskeyNote[] = [];

  for (const notif of notifications) {
    if (notif?.reason !== 'reply' && notif?.reason !== 'mention') continue;
    const record = notif?.record || {};
    const author = notif?.author || {};
    const uri = String(notif?.uri || '');
    const cid = String(notif?.cid || '');
    notes.push({
      id: uri,
      bskyUri: uri,
      bskyCid: cid,
      bskyRootUri: record?.reply?.root?.uri || uri,
      bskyRootCid: record?.reply?.root?.cid || cid,
      createdAt: String(record?.createdAt || notif?.indexedAt || new Date().toISOString()),
      text: typeof record?.text === 'string' ? record.text : '',
      cw: null,
      userId: String(author.did || author.handle || ''),
      user: {
        id: String(author.did || author.handle || ''),
        name: String(author.displayName || author.handle || ''),
        username: String(author.handle || ''),
        avatarUrl: String(author.avatar || ''),
      },
      visibility: 'public',
      replyId: record?.reply?.parent?.uri || null,
      files: [],
      repliesCount: 0,
      renoteCount: 0,
    });
  }

  return {
    notes,
    nextCursor: typeof data?.cursor === 'string' ? data.cursor : undefined,
  };
}

/**
 * Bluesky の投稿を削除する (com.atproto.repo.deleteRecord)
 */
export async function deleteBlueskyPost(account: AccountRecord, atUri: string): Promise<void> {
  const parsed = parseAtUri(atUri);
  if (!parsed) {
    throw new Error('Invalid AT URI for deletion');
  }

  const res = await fetchBlueskyWithAuth(account, '/xrpc/com.atproto.repo.deleteRecord', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      repo: parsed.repo,
      collection: parsed.collection,
      rkey: parsed.rkey,
    }),
  });

  if (!res.ok) {
    throw new Error(`Bluesky deleteRecord failed: HTTP ${res.status}`);
  }
}

const BSKY_CHAT_PROXY = 'did:web:api.bsky.chat#bsky_chat';

/**
 * Bluesky DM (chat.bsky.convo.sendMessage) を送信する
 */
export async function sendBlueskyDirectMessage(
  account: AccountRecord,
  noteContent: string,
  recipientDids: string[],
  options?: {
    appendFromMizuna?: boolean;
    mizunaSignature?: string;
  }
): Promise<MisskeyNote> {
  if (recipientDids.length === 0) {
    throw new Error('DM の宛先を選択してください');
  }

  const sig = resolveMizunaSignature(options?.mizunaSignature);
  const suffix = options?.appendFromMizuna ? `\n${sig}` : '';
  const finalText = noteContent
    ? noteContent + suffix
    : options?.appendFromMizuna
    ? sig
    : '';

  if (!finalText.trim()) {
    throw new Error('メッセージ本文を入力してください');
  }

  const myDid = account.did || account.username;
  let lastMessageId = `bsky_dm_${Date.now()}`;
  let lastSentAt = new Date().toISOString();

  for (const memberDid of recipientDids) {
    const membersQuery = [myDid, memberDid]
      .filter(Boolean)
      .map((d) => `members=${encodeURIComponent(d)}`)
      .join('&');

    const convoRes = await fetchBlueskyWithAuth(
      account,
      `/xrpc/chat.bsky.convo.getConvoForMembers?${membersQuery}`,
      {
        method: 'GET',
        headers: {
          'Atproto-Proxy': BSKY_CHAT_PROXY,
        },
      }
    );

    if (!convoRes.ok) {
      if (convoRes.status === 400 || convoRes.status === 401 || convoRes.status === 403) {
        throw new Error(
          'Bluesky DM の送信権限がありません。設定 ＞ 認証管理からアカウントを再認証してください。'
        );
      }
      throw new Error(`Bluesky DM convo error: HTTP ${convoRes.status}`);
    }

    const convoData = (await convoRes.json()) as { convo?: { id?: string } };
    const convoId = convoData.convo?.id;
    if (!convoId) {
      throw new Error('Bluesky DM 会話の取得に失敗しました');
    }

    const msgRes = await fetchBlueskyWithAuth(account, '/xrpc/chat.bsky.convo.sendMessage', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Atproto-Proxy': BSKY_CHAT_PROXY,
      },
      body: JSON.stringify({
        convoId,
        message: {
          text: finalText,
        },
      }),
    });

    if (!msgRes.ok) {
      throw new Error(`Bluesky DM send failed: HTTP ${msgRes.status}`);
    }

    const msgData = (await msgRes.json()) as { id?: string; sentAt?: string };
    if (msgData.id) lastMessageId = msgData.id;
    if (msgData.sentAt) lastSentAt = msgData.sentAt;
  }

  return {
    id: lastMessageId,
    createdAt: lastSentAt,
    text: finalText,
    cw: null,
    userId: myDid,
    user: {
      id: myDid,
      name: account.name,
      username: account.username,
      avatarUrl: account.avatarurl,
    },
    visibility: 'specified',
    localOnly: false,
  };
}
