import { createEffect, createMemo, createSignal, For, onCleanup, onSettled, Show, untrack } from 'solid-js';
import { isBlueskyAccount, isMastodonAccount } from '../db/database';
import { sendBlueskyDirectMessage } from '../services/blueskyApi';
import {
  DM_PAGE_SIZE,
  fetchDmRoomMessagesPage,
  fetchIncomingDmConversationsPage,
  searchDmRecipients,
  stripSelfMentionsFromDmText,
  type DmMediaItem,
  type DmRecipient,
  type DmThreadConversation,
  type DmThreadMessage,
} from '../services/dmService';
import { createMastodonStatus } from '../services/mastodonApi';
import { createMisskeyNote, uploadImagesToDrive, type MisskeyFile } from '../services/misskeyApi';
import { useApp } from '../store/appStore';
import { animateViewEnter, createRefreshSpinController } from '../utils/animation';
import { getDisplayAvatarUrl } from '../utils/image';
import { lazyView } from '../utils/lazyView';
import { isSafeHttpUrl } from '../utils/mfm';
import { safeLocalStorage } from '../utils/storage';
import { detectUrlsInText } from '../utils/urlLinks';
import { hasBlueskyChatPermission } from '../utils/version';

const DriveImagePickerModal = lazyView(
  () => import('./DriveImagePickerModal'),
  'DriveImagePickerModal'
);
const CustomEmojiPickerModal = lazyView(
  () => import('./CustomEmojiPickerModal'),
  'CustomEmojiPickerModal'
);

interface DmPendingAttachment {
  id: string;
  file?: File;
  driveFile?: MisskeyFile;
  previewUrl: string;
  name: string;
  mimeType: string;
  isVideo: boolean;
}

const DM_STORAGE_PREFIX = 'mizuna_dm_convos_v1_';
const DM_PINNED_STORAGE_PREFIX = 'mizuna_dm_pinned_v1_';

function loadPinnedPartnerIds(accountId?: number): string[] {
  if (accountId === undefined) return [];
  try {
    const raw = safeLocalStorage.getItem(`${DM_PINNED_STORAGE_PREFIX}${accountId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function savePinnedPartnerIds(accountId: number | undefined, ids: string[]): void {
  if (accountId === undefined) return;
  try {
    safeLocalStorage.setItem(`${DM_PINNED_STORAGE_PREFIX}${accountId}`, JSON.stringify(ids));
  } catch {
    // ignore storage quota errors
  }
}

function loadAccountConversations(accountId?: number): DmThreadConversation[] {
  if (accountId === undefined) return [];
  try {
    const raw = safeLocalStorage.getItem(`${DM_STORAGE_PREFIX}${accountId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map((c: any) => ({
          ...c,
          messages: Array.isArray(c.messages)
            ? c.messages.map((m: any) => ({
                ...m,
                isMine: typeof m.isMine === 'boolean' ? m.isMine : true,
              }))
            : [],
        }))
      : [];
  } catch {
    return [];
  }
}

function saveAccountConversations(accountId: number | undefined, list: DmThreadConversation[]): void {
  if (accountId === undefined) return;
  try {
    safeLocalStorage.setItem(`${DM_STORAGE_PREFIX}${accountId}`, JSON.stringify(list.slice(0, 50)));
  } catch {
    // ignore storage quota errors
  }
}

function mergeMessages(
  localMsgs: DmThreadMessage[],
  remoteMsgs: DmThreadMessage[]
): DmThreadMessage[] {
  const byId = new Map<string, DmThreadMessage>();
  for (const m of localMsgs) byId.set(m.id, m);
  for (const m of remoteMsgs) byId.set(m.id, m);
  return Array.from(byId.values()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function mergeConversations(
  localList: DmThreadConversation[],
  remoteList: DmThreadConversation[]
): DmThreadConversation[] {
  const map = new Map<string, DmThreadConversation>();
  for (const c of localList) {
    map.set(c.partner.id, c);
  }
  for (const r of remoteList) {
    const existing = map.get(r.partner.id);
    if (existing) {
      const mergedMsgs = mergeMessages(existing.messages, r.messages);
      const latestAt =
        mergedMsgs[mergedMsgs.length - 1]?.createdAt ||
        (r.updatedAt > existing.updatedAt ? r.updatedAt : existing.updatedAt);
      map.set(r.partner.id, {
        ...existing,
        partner: r.partner,
        messages: mergedMsgs,
        updatedAt: latestAt,
        convoId: r.convoId ?? existing.convoId,
        lastStatusId: r.lastStatusId ?? existing.lastStatusId,
        unread: r.unread ?? existing.unread,
      });
    } else {
      map.set(r.partner.id, r);
    }
  }
  return Array.from(map.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function renderDmTextWithLinks(text: string) {
  const matches = detectUrlsInText(text);
  if (matches.length === 0) return text;

  const parts: Array<string | ReturnType<typeof Object>> = [];
  let cursor = 0;
  for (const m of matches) {
    if (m.start > cursor) {
      parts.push(text.slice(cursor, m.start));
    }
    if (isSafeHttpUrl(m.uri)) {
      parts.push(
        <a
          href={m.uri}
          target="_blank"
          rel="nofollow noopener noreferrer"
          class="mizuna-dm-link"
        >
          {m.text}
        </a>
      );
    } else {
      parts.push(m.text);
    }
    cursor = m.end;
  }
  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return <>{parts}</>;
}

function getDmDateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

const LOCALE_MAP: Record<string, string> = {
  ja_jp: 'ja-JP',
  en_us: 'en-US',
  ru_ru: 'ru-RU',
  ko_kr: 'ko-KR',
  zh_cn: 'zh-CN',
  zh_tw: 'zh-TW',
  de_de: 'de-DE',
  fr_fr: 'fr-FR',
  es_es: 'es-ES',
  pt_br: 'pt-BR',
};

function formatDmDateDivider(iso: string, lang?: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  if (!lang || lang === 'ja_jp') {
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  }
  return d.toLocaleDateString(LOCALE_MAP[lang] || 'en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function formatDmListTimestamp(iso: string, lang?: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const locale = lang ? (LOCALE_MAP[lang] || 'en-US') : undefined;
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  }
  if (!lang || lang === 'ja_jp') {
    if (d.getFullYear() === now.getFullYear()) {
      return `${d.getMonth() + 1}/${d.getDate()}`;
    }
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
  }
  if (d.getFullYear() === now.getFullYear()) {
    return d.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
  }
  return d.toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function DmView() {
  const {
    currentUser,
    settings,
    showToast,
    reauthenticateAccount,
    isReauthenticating,
    pushModalBackHandler,
    setHasUnreadDm,
    t,
  } = useApp();

  let containerRef: HTMLDivElement | undefined;
  let roomCanvasRef: HTMLDivElement | undefined;
  let threadEndRef: HTMLDivElement | undefined;
  let fileInputRef: HTMLInputElement | undefined;
  let messageInputRef: HTMLTextAreaElement | undefined;
  let listRefreshIconRef: HTMLElement | undefined;
  let roomRefreshIconRef: HTMLElement | undefined;
  const listRefreshSpin = createRefreshSpinController();
  const roomRefreshSpin = createRefreshSpinController();
  let searchTimer: number | undefined;

  const [conversations, setConversations] = createSignal<DmThreadConversation[]>([]);
  const [pinnedPartnerIds, setPinnedPartnerIds] = createSignal<string[]>([]);
  const [activePartner, setActivePartner] = createSignal<DmRecipient | null>(null);
  const [searchQuery, setSearchQuery] = createSignal('');
  const [searchResults, setSearchResults] = createSignal<DmRecipient[]>([]);
  const [isSearching, setIsSearching] = createSignal(false);
  const [searchError, setSearchError] = createSignal<string | null>(null);
  const [isLoadingInbox, setIsLoadingInbox] = createSignal(false);
  const [listCursor, setListCursor] = createSignal<string | undefined>(undefined);
  const [hasMoreList, setHasMoreList] = createSignal(false);
  const [isLoadingMoreList, setIsLoadingMoreList] = createSignal(false);
  const [visibleCount, setVisibleCount] = createSignal(DM_PAGE_SIZE);
  const [olderCursor, setOlderCursor] = createSignal<string | undefined>(undefined);
  const [hasMoreOlder, setHasMoreOlder] = createSignal(false);
  const [isLoadingOlder, setIsLoadingOlder] = createSignal(false);
  const [messageText, setMessageText] = createSignal('');
  const [attachedFiles, setAttachedFiles] = createSignal<DmPendingAttachment[]>([]);
  const [isDrivePickerOpen, setIsDrivePickerOpen] = createSignal(false);
  const [isCustomEmojiPickerOpen, setIsCustomEmojiPickerOpen] = createSignal(false);
  const [isSending, setIsSending] = createSignal(false);
  const [keyboardRoomHeight, setKeyboardRoomHeight] = createSignal<number | null>(null);
  let baseViewportHeight = typeof window !== 'undefined' ? window.innerHeight : 800;

  const syncDmKeyboardState = () => {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;
    const currentH = vv ? vv.height : window.innerHeight;
    if (currentH > baseViewportHeight) {
      baseViewportHeight = currentH;
    }
    const isFocusedInDm = document.activeElement?.id === 'dm_message_input';
    const isShrunk = currentH < baseViewportHeight * 0.82;
    const isKeyboardActive =
      Boolean(activePartner()) && (isShrunk || (isFocusedInDm && window.innerWidth <= 768));

    if (isKeyboardActive) {
      document.documentElement.classList.add('mizuna-dm-keyboard-open');
      // interactive-widget=resizes-content で Layout Viewport 自体が縮んでいる場合は flex(100dvh) に任せる
      const layoutShrunkWithKeyboard = vv ? Math.abs(window.innerHeight - vv.height) < 24 : true;
      if (layoutShrunkWithKeyboard) {
        setKeyboardRoomHeight(null);
      } else {
        setKeyboardRoomHeight(Math.max(200, Math.round(currentH - 62)));
      }
      if (window.scrollY !== 0) {
        window.scrollTo(0, 0);
      }
    } else {
      document.documentElement.classList.remove('mizuna-dm-keyboard-open');
      setKeyboardRoomHeight(null);
      if (window.scrollY !== 0) {
        window.scrollTo(0, 0);
      }
    }
  };

  onSettled(() => {
    animateViewEnter(containerRef);
    const vv = window.visualViewport;
    if (vv) {
      vv.addEventListener('resize', syncDmKeyboardState);
      vv.addEventListener('scroll', syncDmKeyboardState);
    }
    window.addEventListener('resize', syncDmKeyboardState);
  });

  const revokeAttachmentUrls = () => {
    for (const item of untrack(attachedFiles)) {
      if (item.file && item.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(item.previewUrl);
      }
    }
  };

  const clearAttachments = () => {
    revokeAttachmentUrls();
    setAttachedFiles([]);
  };

  onCleanup(() => {
    if (searchTimer !== undefined) {
      window.clearTimeout(searchTimer);
    }
    const vv = window.visualViewport;
    if (vv) {
      vv.removeEventListener('resize', syncDmKeyboardState);
      vv.removeEventListener('scroll', syncDmKeyboardState);
    }
    window.removeEventListener('resize', syncDmKeyboardState);
    document.documentElement.classList.remove('mizuna-dm-keyboard-open');
    document.documentElement.classList.remove('mizuna-dm-room-open');
    const meta = document.querySelector('meta[name="viewport"]');
    if (meta) {
      meta.setAttribute('content', 'width=device-width, initial-scale=1.0, interactive-widget=overlays-content');
    }
    listRefreshSpin.cancel();
    roomRefreshSpin.cancel();
    revokeAttachmentUrls();
  });

  const needsBlueskyReauth = createMemo(() => {
    const acc = currentUser();
    return Boolean(acc && isBlueskyAccount(acc) && !hasBlueskyChatPermission(acc.add_mizuna_versinon));
  });

  const loadIncomingDms = async (silent = false) => {
    const acc = currentUser();
    if (!acc || isLoadingInbox()) return;
    if (isBlueskyAccount(acc) && !hasBlueskyChatPermission(acc.add_mizuna_versinon)) return;

    setIsLoadingInbox(true);
    try {
      const page = await fetchIncomingDmConversationsPage(acc, { limit: DM_PAGE_SIZE });
      if (currentUser()?.id !== acc.id) return;
      setListCursor(page.cursor);
      setHasMoreList(page.hasMore);
      setConversations((prev) => {
        const merged = mergeConversations(prev, page.conversations);
        saveAccountConversations(acc.id, merged);
        return merged;
      });
    } catch (err) {
      console.warn('Failed to fetch incoming DMs:', err);
      if (!silent) {
        showToast('新着 DM の取得に失敗しました', 'error');
      }
    } finally {
      setIsLoadingInbox(false);
    }
  };

  const loadMoreConversations = async () => {
    const acc = currentUser();
    const cursor = listCursor();
    if (!acc || !cursor || !hasMoreList() || isLoadingMoreList()) return;
    setIsLoadingMoreList(true);
    try {
      const page = await fetchIncomingDmConversationsPage(acc, {
        limit: DM_PAGE_SIZE,
        cursor,
      });
      if (currentUser()?.id !== acc.id) return;
      setListCursor(page.cursor);
      setHasMoreList(page.hasMore);
      if (page.conversations.length > 0) {
        setConversations((prev) => {
          const merged = mergeConversations(prev, page.conversations);
          saveAccountConversations(acc.id, merged);
          return merged;
        });
      }
    } catch {
      showToast('過去のトークの読み込みに失敗しました', 'error');
    } finally {
      setIsLoadingMoreList(false);
    }
  };

  // アカウント切替時はそのアカウントのトーク履歴・ピン留めを読み込み、新着DMを自動取得
  createEffect(
    () => currentUser()?.id,
    (accId) => {
      setConversations(loadAccountConversations(accId));
      setPinnedPartnerIds(loadPinnedPartnerIds(accId));
      setListCursor(undefined);
      setHasMoreList(false);
      setIsLoadingMoreList(false);
      setActivePartner(null);
      setSearchQuery('');
      setSearchResults([]);
      setSearchError(null);
      setMessageText('');
      clearAttachments();
      if (accId !== undefined) {
        void loadIncomingDms(true);
      }
    }
  );

  // 会話一覧の未読状態を下部メニューの DM 未読バッジへ同期
  createEffect(
    () => conversations().some((c) => Boolean(c.unread)),
    (hasUnread) => {
      setHasUnreadDm(hasUnread);
    }
  );

  // 投稿履歴と同じ滑らかな回転・減速着地アニメーションをリロードボタンへ適用
  createEffect(
    () => isLoadingInbox(),
    (loading) => {
      listRefreshSpin.update(listRefreshIconRef, loading);
      roomRefreshSpin.update(roomRefreshIconRef, loading);
    }
  );

  const sortedConversations = createMemo(() => {
    const pinnedSet = new Set(pinnedPartnerIds());
    const list = conversations();
    const pinned: DmThreadConversation[] = [];
    const regular: DmThreadConversation[] = [];
    for (const c of list) {
      if (pinnedSet.has(c.partner.id)) {
        pinned.push(c);
      } else {
        regular.push(c);
      }
    }
    return [...pinned, ...regular];
  });

  const isPartnerPinned = (partnerId: string) => pinnedPartnerIds().includes(partnerId);

  const togglePinPartner = (partnerId: string) => {
    const acc = currentUser();
    const current = pinnedPartnerIds();
    const next = current.includes(partnerId)
      ? current.filter((id) => id !== partnerId)
      : [partnerId, ...current];
    setPinnedPartnerIds(next);
    savePinnedPartnerIds(acc?.id, next);
  };

  // Android 戻るボタン対応：トークルームからトーク一覧へ戻る + 下部ドック非表示制御 + viewport切替
  createEffect(
    () => Boolean(activePartner()),
    (inRoom) => {
      const meta = typeof document !== 'undefined' ? document.querySelector('meta[name="viewport"]') : null;
      if (!inRoom) {
        if (meta) {
          meta.setAttribute('content', 'width=device-width, initial-scale=1.0, interactive-widget=overlays-content');
        }
        document.documentElement.classList.remove('mizuna-dm-room-open');
        document.documentElement.classList.remove('mizuna-dm-keyboard-open');
        setKeyboardRoomHeight(null);
        if (typeof window !== 'undefined' && window.scrollY !== 0) {
          window.scrollTo(0, 0);
        }
        return;
      }
      if (meta) {
        meta.setAttribute('content', 'width=device-width, initial-scale=1.0, interactive-widget=resizes-content');
      }
      document.documentElement.classList.add('mizuna-dm-room-open');
      return pushModalBackHandler(() => {
        setActivePartner(null);
      });
    }
  );

  const activeConversation = createMemo(() => {
    const partner = activePartner();
    if (!partner) return null;
    return conversations().find((c) => c.partner.id === partner.id) ?? null;
  });

  const activeMessages = createMemo(() => activeConversation()?.messages ?? []);
  const displayedMessages = createMemo(() => {
    const msgs = activeMessages();
    const count = visibleCount();
    return msgs.length <= count ? msgs : msgs.slice(msgs.length - count);
  });

  const scrollThreadToBottom = (instant = false) => {
    requestAnimationFrame(() => {
      if (roomCanvasRef) {
        if (instant) {
          roomCanvasRef.scrollTop = roomCanvasRef.scrollHeight;
        } else if (typeof roomCanvasRef.scrollTo === 'function') {
          roomCanvasRef.scrollTo({ top: roomCanvasRef.scrollHeight, behavior: 'smooth' });
        } else {
          roomCanvasRef.scrollTop = roomCanvasRef.scrollHeight;
        }
        return;
      }
      if (threadEndRef && typeof threadEndRef.scrollIntoView === 'function') {
        threadEndRef.scrollIntoView({ behavior: instant ? 'auto' : 'smooth', block: 'end' });
      }
    });
  };

  const runSearch = async (query: string) => {
    const acc = currentUser();
    const trimmed = query.trim();
    if (!acc || !trimmed) {
      setSearchResults([]);
      setSearchError(null);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);
    setSearchError(null);
    try {
      const list = await searchDmRecipients(acc, trimmed, 10);
      if (currentUser()?.id !== acc.id || searchQuery().trim() !== trimmed) return;
      setSearchResults(list);
    } catch (err) {
      if (currentUser()?.id !== acc.id || searchQuery().trim() !== trimmed) return;
      console.error('DM recipient search error:', err);
      setSearchResults([]);
      setSearchError('ユーザーの検索に失敗しました');
    } finally {
      setIsSearching(false);
    }
  };

  const handleSearchInput = (value: string) => {
    setSearchQuery(value);
    if (searchTimer !== undefined) {
      window.clearTimeout(searchTimer);
    }
    if (!value.trim()) {
      setSearchResults([]);
      setSearchError(null);
      setIsSearching(false);
      return;
    }
    searchTimer = window.setTimeout(() => {
      void runSearch(value);
    }, 260);
  };

  const refreshActiveRoom = async () => {
    const acc = currentUser();
    const partner = activePartner();
    if (!acc || !partner) return;
    await loadIncomingDms(true);
    const convo = conversations().find((c) => c.partner.id === partner.id);
    if (!convo) return;
    try {
      const page = await fetchDmRoomMessagesPage(acc, convo, { limit: DM_PAGE_SIZE });
      setOlderCursor(page.cursor);
      setHasMoreOlder(page.hasMore);
      setConversations((prev) => {
        const next = prev.map((c) =>
          c.partner.id === partner.id
            ? { ...c, messages: mergeMessages(c.messages, page.messages), unread: false }
            : c
        );
        saveAccountConversations(acc.id, next);
        return next;
      });
      scrollThreadToBottom(false);
    } catch {
      // ignore room fetch errors
    }
  };

  const loadOlderMessages = async () => {
    const acc = currentUser();
    const partner = activePartner();
    if (!acc || !partner) return;
    const convo = activeConversation() ?? {
      partner,
      messages: [],
      updatedAt: new Date().toISOString(),
    };
    const canvas = roomCanvasRef;

    const prevScrollHeight = canvas?.scrollHeight ?? 0;
    const prevScrollTop = canvas?.scrollTop ?? 0;

    // 1. ローカルに未表示の古いメッセージがあれば通信せずに展開
    if (convo.messages.length > visibleCount()) {
      setVisibleCount((c) => c + DM_PAGE_SIZE);
      requestAnimationFrame(() => {
        if (canvas) {
          canvas.scrollTop = prevScrollTop + (canvas.scrollHeight - prevScrollHeight);
        }
      });
      return;
    }

    // 2. サーバーにさらに古いメッセージがあればページング取得
    if (!hasMoreOlder() || isLoadingOlder()) return;
    setIsLoadingOlder(true);
    try {
      const page = await fetchDmRoomMessagesPage(acc, convo, {
        limit: DM_PAGE_SIZE,
        cursor: olderCursor(),
      });
      setOlderCursor(page.cursor);
      setHasMoreOlder(page.hasMore);
      if (page.messages.length > 0) {
        setConversations((prev) => {
          const existing = prev.find((c) => c.partner.id === partner.id);
          const next = existing
            ? prev.map((c) =>
                c.partner.id === partner.id
                  ? { ...c, messages: mergeMessages(c.messages, page.messages) }
                  : c
              )
            : [
                {
                  partner,
                  messages: page.messages,
                  updatedAt:
                    page.messages[page.messages.length - 1]?.createdAt ||
                    new Date().toISOString(),
                },
                ...prev,
              ];
          saveAccountConversations(acc.id, next);
          return next;
        });
        setVisibleCount((c) => c + page.messages.length);
        requestAnimationFrame(() => {
          if (canvas) {
            canvas.scrollTop = prevScrollTop + (canvas.scrollHeight - prevScrollHeight);
          }
        });
      }
    } catch {
      // ignore pagination errors
    } finally {
      setIsLoadingOlder(false);
    }
  };

  const handleRoomScroll = (e: Event) => {
    const el = e.currentTarget as HTMLDivElement;
    if (el.scrollTop <= 48) {
      void loadOlderMessages();
    }
  };

  const openChatRoom = (partner: DmRecipient) => {
    setActivePartner(partner);
    setSearchQuery('');
    setSearchResults([]);
    setSearchError(null);
    setVisibleCount(DM_PAGE_SIZE);
    setOlderCursor(undefined);
    setIsLoadingOlder(false);
    clearAttachments();

    const acc = currentUser();
    const convo = conversations().find((c) => c.partner.id === partner.id);
    if (acc && convo?.unread) {
      setConversations((prev) => {
        const next = prev.map((c) =>
          c.partner.id === partner.id ? { ...c, unread: false } : c
        );
        saveAccountConversations(acc.id, next);
        return next;
      });
    }
    setHasMoreOlder(Boolean(acc && !isMastodonAccount(acc)));
    scrollThreadToBottom(true);

    const targetConvo: DmThreadConversation = convo ?? {
      partner,
      messages: [],
      updatedAt: new Date().toISOString(),
    };

    if (acc && (!isBlueskyAccount(acc) || targetConvo.convoId)) {
      void fetchDmRoomMessagesPage(acc, targetConvo, { limit: DM_PAGE_SIZE })
        .then((page) => {
          if (currentUser()?.id !== acc.id || activePartner()?.id !== partner.id) return;
          setOlderCursor(page.cursor);
          setHasMoreOlder(page.hasMore);
          if (page.messages.length > 0 || convo) {
            setConversations((prev) => {
              const existing = prev.find((c) => c.partner.id === partner.id);
              const next = existing
                ? prev.map((c) =>
                    c.partner.id === partner.id
                      ? { ...c, messages: mergeMessages(c.messages, page.messages), unread: false }
                      : c
                  )
                : [
                    {
                      partner,
                      messages: page.messages,
                      updatedAt:
                        page.messages[page.messages.length - 1]?.createdAt ||
                        new Date().toISOString(),
                    },
                    ...prev,
                  ];
              saveAccountConversations(acc.id, next);
              return next;
            });
            scrollThreadToBottom(true);
          }
        })
        .catch(() => {});
    }
  };

  const getMaxAttachments = () => {
    const acc = currentUser();
    if (acc && isMastodonAccount(acc)) {
      return acc.mastodonMaxMedia || 4;
    }
    return 16;
  };

  const handleFileSelect = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const current = attachedFiles();
    const maxCount = getMaxAttachments();
    const remaining = Math.max(0, maxCount - current.length);
    if (remaining === 0) {
      showToast(`添付できるファイルは最大 ${maxCount} 件までです`, 'warning');
      return;
    }
    const added: DmPendingAttachment[] = Array.from(files)
      .slice(0, remaining)
      .map((file) => ({
        id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        name: file.name,
        mimeType: file.type,
        isVideo: file.type.startsWith('video/'),
      }));
    setAttachedFiles([...current, ...added]);
  };

  const handleSelectDriveFiles = (files: MisskeyFile[]) => {
    if (!files || files.length === 0) return;
    const current = attachedFiles();
    const existingDriveIds = new Set(
      current.map((a) => a.driveFile?.id).filter((id): id is string => Boolean(id))
    );
    const maxCount = getMaxAttachments();
    const remaining = Math.max(0, maxCount - current.length);
    if (remaining === 0) {
      showToast(`添付できるファイルは最大 ${maxCount} 件までです`, 'warning');
      return;
    }
    const added: DmPendingAttachment[] = files
      .filter((f) => !existingDriveIds.has(f.id))
      .slice(0, remaining)
      .map((f) => ({
        id: `drive_${f.id}`,
        driveFile: f,
        previewUrl: f.thumbnailUrl || f.url,
        name: f.name,
        mimeType: f.type,
        isVideo: f.type.startsWith('video/'),
      }));
    if (added.length > 0) {
      setAttachedFiles([...current, ...added]);
    }
  };

  const removeAttachment = (index: number) => {
    const current = attachedFiles();
    const target = current[index];
    if (target?.file && target.previewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(target.previewUrl);
    }
    setAttachedFiles(current.filter((_, i) => i !== index));
  };

  const handleSelectCustomEmoji = (emojiName: string) => {
    const snippet = `:${emojiName}: `;
    const el = messageInputRef;
    const current = messageText();
    if (el && typeof el.selectionStart === 'number' && typeof el.selectionEnd === 'number') {
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const nextText = `${current.slice(0, start)}${snippet}${current.slice(end)}`;
      setMessageText(nextText);
      requestAnimationFrame(() => {
        if (!messageInputRef) return;
        const pos = start + snippet.length;
        messageInputRef.focus();
        messageInputRef.setSelectionRange(pos, pos);
        messageInputRef.style.height = '24px';
        const nextHeight = Math.min(96, Math.max(24, messageInputRef.scrollHeight));
        messageInputRef.style.height = `${nextHeight}px`;
        messageInputRef.style.overflowY = messageInputRef.scrollHeight > 96 ? 'auto' : 'hidden';
      });
    } else {
      setMessageText(`${current}${snippet}`);
    }
  };

  const handleSend = async (e?: Event) => {
    if (e) e.preventDefault();
    const acc = currentUser();
    const partner = activePartner();
    if (!acc || !partner || isSending()) return;

    const body = messageText().trim();
    const attachments = attachedFiles();
    if (!body && attachments.length === 0) return;

    if (needsBlueskyReauth()) {
      showToast('Bluesky DM を送信するには再認証が必要です', 'warning');
      return;
    }

    if (isBlueskyAccount(acc) && attachments.length > 0) {
      showToast('Bluesky の DM はテキスト送信のみ対応しています', 'warning');
      return;
    }

    setIsSending(true);
    try {
      const localFilesToSend = attachments
        .map((a) => a.file)
        .filter((f): f is File => Boolean(f));
      const driveFileIds = attachments
        .map((a) => a.driveFile?.id)
        .filter((id): id is string => Boolean(id));
      let sentMedia: DmMediaItem[] | undefined;

      if (isBlueskyAccount(acc)) {
        await sendBlueskyDirectMessage(acc, body, [partner.id], { appendFromMizuna: false });
      } else if (isMastodonAccount(acc)) {
        const res = await createMastodonStatus(acc, body, null, 'specified', false, {
          files: localFilesToSend.length > 0 ? localFilesToSend : undefined,
          dmRecipientAccts: [partner.acct],
        });
        if (res.files && res.files.length > 0) {
          sentMedia = res.files.map((f) => ({
            url: f.url,
            thumbnailUrl: f.thumbnailUrl || f.url,
            type: f.type,
            name: f.name,
          }));
        }
      } else {
        const uploadedIds =
          localFilesToSend.length > 0 ? await uploadImagesToDrive(localFilesToSend, acc) : [];
        const allFileIds = [...driveFileIds, ...uploadedIds];
        const created = await createMisskeyNote(
          acc,
          body,
          null,
          'specified',
          false,
          allFileIds.length > 0 ? allFileIds : undefined,
          undefined,
          {
            visibleUserIds: [partner.id],
          }
        );
        if (created.files && created.files.length > 0) {
          sentMedia = created.files.map((f) => ({
            url: f.url,
            thumbnailUrl: f.thumbnailUrl || f.url,
            type: f.type,
            name: f.name,
          }));
        }
      }

      if (!sentMedia && attachments.length > 0) {
        sentMedia = attachments.map((a) => ({
          url: a.driveFile?.url || a.previewUrl,
          thumbnailUrl: a.previewUrl,
          type: a.mimeType,
          name: a.name,
        }));
      }

      const now = new Date().toISOString();
      const newMsg: DmThreadMessage = {
        id: `dm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        text: body,
        createdAt: now,
        isMine: true,
        media: sentMedia,
      };

      setConversations((prev) => {
        const existing = prev.find((c) => c.partner.id === partner.id);
        const updated: DmThreadConversation = existing
          ? {
              ...existing,
              partner,
              messages: [...existing.messages, newMsg],
              updatedAt: now,
            }
          : {
              partner,
              messages: [newMsg],
              updatedAt: now,
            };
        const next = [updated, ...prev.filter((c) => c.partner.id !== partner.id)];
        saveAccountConversations(acc.id, next);
        return next;
      });

      setMessageText('');
      if (sentMedia?.every((m) => !m.url.startsWith('blob:'))) {
        clearAttachments();
      } else {
        setAttachedFiles([]);
      }
      scrollThreadToBottom();
    } catch (err: any) {
      console.error('Failed to send DM:', err);
      showToast(err?.message || 'DM の送信に失敗しました', 'error');
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div ref={containerRef} class="mizuna-dm-view">
      {/* Bluesky チャット権限不足バナー */}
      <Show when={needsBlueskyReauth()}>
        <div class="mizuna-dm-auth-banner" role="alert">
          <div class="mizuna-dm-auth-banner-text">
            <i>lock</i>
            <span>{t('dm.bsky_reauth_required')}</span>
          </div>
          <button
            type="button"
            id="dm_bsky_reauth_btn"
            class="mizuna-btn mizuna-btn-primary mizuna-btn-sm"
            disabled={isReauthenticating()}
            onClick={() => {
              const acc = currentUser();
              if (acc) void reauthenticateAccount(acc);
            }}
          >
            <i>key</i>
            <span>{t('dm.reauth_btn')}</span>
          </button>
        </div>
      </Show>

      <Show
        when={activePartner()}
        keyed
        fallback={
          /* =========================================
             1. トーク一覧・相手検索画面 (LINE/Messenger風)
             ========================================= */
          <div class="mizuna-dm-list-screen">
            <div class="mizuna-section-header mizuna-dm-header">
              <h2 class="mizuna-section-title">{t('dm.title')}</h2>
              <button
                type="button"
                id="dm_refresh_btn"
                class="mizuna-tool-icon-btn"
                onClick={() => void loadIncomingDms(false)}
                disabled={isLoadingInbox()}
                aria-label="新着 DM を取得"
                title="新着 DM を取得"
                aria-busy={isLoadingInbox() ? 'true' : 'false'}
              >
                <i ref={listRefreshIconRef} aria-hidden="true">refresh</i>
              </button>
            </div>

            {/* ドライブと統一されたピル型検索バー */}
            <div class="mizuna-gdrive-search-pill">
              <i class="mizuna-gdrive-search-icon" aria-hidden="true">
                search
              </i>
              <input
                id="dm_recipient_search_input"
                type="text"
                class="mizuna-gdrive-search-input"
                placeholder={t('dm.search_placeholder')}
                value={searchQuery()}
                onInput={(e) => handleSearchInput(e.currentTarget.value)}
                aria-label="DM 宛先検索"
              />
              <Show when={isSearching()}>
                <div class="mizuna-spinner small" />
              </Show>
              <Show when={searchQuery().length > 0 && !isSearching()}>
                <button
                  type="button"
                  class="mizuna-gdrive-icon-circle"
                  aria-label="検索をクリア"
                  onClick={() => handleSearchInput('')}
                >
                  <i>close</i>
                </button>
              </Show>
            </div>

            <Show when={searchError()}>
              <p class="mizuna-dm-search-status is-error">{searchError()}</p>
            </Show>

            {/* 検索結果リスト */}
            <Show when={searchQuery().trim().length > 0}>
              <Show
                when={searchResults().length > 0}
                fallback={
                  <Show when={!isSearching() && !searchError()}>
                    <p class="mizuna-dm-search-status">{t('dm.search_no_users')}</p>
                  </Show>
                }
              >
                <div class="mizuna-dm-connected-list" role="listbox" aria-label="検索結果">
                  <For each={searchResults()}>
                    {(item) => (
                      <button
                        type="button"
                        class="mizuna-dm-convo-row mizuna-dm-search-item"
                        onClick={() => openChatRoom(item)}
                      >
                        <img
                          src={getDisplayAvatarUrl(item.avatarUrl, settings().is_visible_icon)}
                          alt=""
                          class="mizuna-dm-row-avatar"
                        />
                        <div class="mizuna-dm-row-body">
                          <span class="mizuna-dm-row-name">{item.name}</span>
                          <span class="mizuna-dm-row-sub">{item.acct}</span>
                        </div>
                        <i class="mizuna-dm-row-chevron" aria-hidden="true">
                          chevron_right
                        </i>
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </Show>

            {/* 最近のトーク履歴 */}
            <Show when={searchQuery().trim().length === 0}>
              <Show
                when={conversations().length > 0}
                fallback={
                  <div class="mizuna-dm-empty-card">
                    <div class="mizuna-dm-empty-icon">
                      <i>forum</i>
                    </div>
                    <p class="mizuna-dm-empty-title">{t('dm.empty_title')}</p>
                    <p class="mizuna-dm-empty-desc">
                      {t('dm.empty_desc')}
                    </p>
                  </div>
                }
              >
                <div class="mizuna-dm-connected-list">
                  <For each={sortedConversations()}>
                    {(convo) => {
                      const lastMsg = () => convo.messages[convo.messages.length - 1];
                      const pinned = () => isPartnerPinned(convo.partner.id);
                      return (
                        <div class={`mizuna-dm-convo-item ${pinned() ? 'is-pinned' : ''}`}>
                          <button
                            type="button"
                            class="mizuna-dm-convo-row"
                            onClick={() => openChatRoom(convo.partner)}
                          >
                            <img
                              src={getDisplayAvatarUrl(
                                convo.partner.avatarUrl,
                                settings().is_visible_icon
                              )}
                              alt=""
                              class="mizuna-dm-row-avatar"
                            />
                            <div class="mizuna-dm-row-body">
                              <div class="mizuna-dm-row-top">
                                <span class="mizuna-dm-row-name">{convo.partner.name}</span>
                                <Show when={lastMsg()}>
                                  {(m) => (
                                    <span class="mizuna-dm-row-time">
                                      {formatDmListTimestamp(m().createdAt, settings().language)}
                                    </span>
                                  )}
                                </Show>
                              </div>
                              <span class="mizuna-dm-row-sub">
                                {lastMsg()
                                  ? stripSelfMentionsFromDmText(lastMsg()!.text, currentUser()) ||
                                    (lastMsg()!.media?.length ? '（画像・ファイル）' : '')
                                  : convo.partner.acct}
                              </span>
                            </div>
                            <Show when={convo.unread}>
                              <span class="mizuna-dm-unread-dot" aria-label="未読" />
                            </Show>
                          </button>
                          <button
                            type="button"
                            class={`mizuna-dm-pin-btn ${pinned() ? 'is-pinned' : ''}`}
                            aria-label={pinned() ? 'ピン留めを解除' : 'トークをピン留め'}
                            title={pinned() ? 'ピン留めを解除' : 'トークをピン留め'}
                            aria-pressed={pinned() ? 'true' : 'false'}
                            onClick={() => togglePinPartner(convo.partner.id)}
                          >
                            <i>push_pin</i>
                          </button>
                        </div>
                      );
                    }}
                  </For>
                </div>
                <Show when={hasMoreList()}>
                  <div class="mizuna-dm-older-status">
                    <button
                      type="button"
                      id="dm_load_more_convos_btn"
                      class="mizuna-dm-load-older-btn"
                      disabled={isLoadingMoreList()}
                      onClick={() => void loadMoreConversations()}
                    >
                      <Show
                        when={!isLoadingMoreList()}
                        fallback={
                          <>
                            <div class="mizuna-spinner small" />
                            <span>{t('common.loading')}</span>
                          </>
                        }
                      >
                        <>
                          <i>history</i>
                          <span>{t('dm.load_more_convos')}</span>
                        </>
                      </Show>
                    </button>
                  </div>
                </Show>
              </Show>
            </Show>
          </div>
        }
      >
        {(partner) => (
          /* =========================================
             2. トークルーム画面 (LINE/Messenger × M3E)
             ========================================= */
          <div
            class="mizuna-dm-room"
            style={
              keyboardRoomHeight() !== null
                ? { height: `${keyboardRoomHeight()}px` }
                : undefined
            }
          >
            {/* トークヘッダー */}
            <div class="mizuna-dm-room-bar">
              <button
                type="button"
                id="dm_back_btn"
                class="mizuna-dm-back-btn"
                aria-label="トーク一覧に戻る"
                onClick={() => setActivePartner(null)}
              >
                <i>arrow_back</i>
              </button>
              <img
                src={getDisplayAvatarUrl(partner.avatarUrl, settings().is_visible_icon)}
                alt=""
                class="mizuna-dm-room-avatar"
              />
              <div class="mizuna-dm-room-meta">
                <span class="mizuna-dm-room-name">{partner.name}</span>
                <span class="mizuna-dm-room-acct">{partner.acct}</span>
              </div>
              <button
                type="button"
                id="dm_room_pin_btn"
                class={`mizuna-dm-pin-btn ${isPartnerPinned(partner.id) ? 'is-pinned' : ''}`}
                aria-label={isPartnerPinned(partner.id) ? 'ピン留めを解除' : 'トークをピン留め'}
                title={isPartnerPinned(partner.id) ? 'ピン留めを解除' : 'トークをピン留め'}
                aria-pressed={isPartnerPinned(partner.id) ? 'true' : 'false'}
                onClick={() => togglePinPartner(partner.id)}
              >
                <i>push_pin</i>
              </button>
              <button
                type="button"
                id="dm_room_refresh_btn"
                class="mizuna-tool-icon-btn"
                aria-label="トークを更新"
                title="トークを更新"
                aria-busy={isLoadingInbox() ? 'true' : 'false'}
                disabled={isLoadingInbox()}
                onClick={() => void refreshActiveRoom()}
              >
                <i ref={roomRefreshIconRef} aria-hidden="true">refresh</i>
              </button>
            </div>

            {/* チャットバブルエリア */}
            <div
              ref={roomCanvasRef}
              class="mizuna-dm-room-canvas"
              onScroll={handleRoomScroll}
            >
              <Show
                when={displayedMessages().length > 0}
                fallback={
                  <div class="mizuna-dm-room-intro">
                    <img
                      src={getDisplayAvatarUrl(partner.avatarUrl, settings().is_visible_icon)}
                      alt=""
                      class="mizuna-dm-intro-avatar"
                    />
                    <span class="mizuna-dm-intro-name">{partner.name}</span>
                    <span class="mizuna-dm-intro-acct">{partner.acct}</span>
                    <p class="mizuna-dm-intro-hint">
                      この相手とダイレクトメッセージを送受信できます
                    </p>
                  </div>
                }
              >
                <Show
                  when={
                    isLoadingOlder() ||
                    hasMoreOlder() ||
                    activeMessages().length > displayedMessages().length
                  }
                >
                  <div class="mizuna-dm-older-status">
                    <Show
                      when={!isLoadingOlder()}
                      fallback={
                        <>
                          <div class="mizuna-spinner small" />
                          <span>{t('dm.loading_older')}</span>
                        </>
                      }
                    >
                      <button
                        type="button"
                        id="dm_load_older_btn"
                        class="mizuna-dm-load-older-btn"
                        onClick={() => void loadOlderMessages()}
                      >
                        <i>history</i>
                        <span>{t('dm.load_older')}</span>
                      </button>
                    </Show>
                  </div>
                </Show>
                <div class="mizuna-dm-bubble-list">
                  <For each={displayedMessages()}>
                    {(msg, index) => {
                      const showDateDivider = () => {
                        const i = index();
                        if (i === 0) return true;
                        const prevMsg = displayedMessages()[i - 1];
                        return !prevMsg || getDmDateKey(prevMsg.createdAt) !== getDmDateKey(msg.createdAt);
                      };
                      return (
                        <>
                          <Show when={showDateDivider()}>
                            <div class="mizuna-dm-date-divider">
                              <span>{formatDmDateDivider(msg.createdAt, settings().language)}</span>
                            </div>
                          </Show>
                          <div class={`mizuna-dm-bubble-row ${msg.isMine ? 'is-mine' : 'is-theirs'}`}>
                        <Show when={msg.isMine}>
                          <span class="mizuna-dm-bubble-time">
                            {new Date(msg.createdAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </Show>
                        <div class={`mizuna-dm-bubble ${msg.isMine ? 'is-mine' : 'is-theirs'}`}>
                          <Show when={msg.media && msg.media.length > 0}>
                            <div class="mizuna-dm-bubble-media">
                              <For each={msg.media}>
                                {(mediaItem) => (
                                  <Show
                                    when={mediaItem.type?.startsWith('video/')}
                                    fallback={
                                      <a
                                        href={mediaItem.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        class="mizuna-dm-media-link"
                                      >
                                        <img
                                          src={mediaItem.thumbnailUrl || mediaItem.url}
                                          alt={mediaItem.name || '添付画像'}
                                          class="mizuna-dm-media-img"
                                          loading="lazy"
                                        />
                                      </a>
                                    }
                                  >
                                    <video
                                      src={mediaItem.url}
                                      controls
                                      playsinline
                                      class="mizuna-dm-media-video"
                                    />
                                  </Show>
                                )}
                              </For>
                            </div>
                          </Show>
                          <Show when={msg.text.trim().length > 0}>
                            <p class="mizuna-dm-bubble-text">
                              {renderDmTextWithLinks(
                                stripSelfMentionsFromDmText(msg.text, currentUser())
                              )}
                            </p>
                          </Show>
                        </div>
                        <Show when={!msg.isMine}>
                          <span class="mizuna-dm-bubble-time">
                            {new Date(msg.createdAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </Show>
                      </div>
                        </>
                      );
                    }}
                  </For>
                </div>
              </Show>
              <div ref={threadEndRef} />
            </div>

            {/* 添付ファイルプレビュー */}
            <Show when={attachedFiles().length > 0}>
              <div class="mizuna-dm-attachments">
                <For each={attachedFiles()}>
                  {(item, idx) => (
                    <div class="mizuna-dm-attach-thumb">
                      <Show
                        when={item.isVideo}
                        fallback={<img src={item.previewUrl} alt={item.name} />}
                      >
                        <video src={item.previewUrl} muted />
                      </Show>
                      <button
                        type="button"
                        class="mizuna-dm-attach-remove"
                        aria-label="添付を削除"
                        onClick={() => removeAttachment(idx())}
                      >
                        <i>close</i>
                      </button>
                    </div>
                  )}
                </For>
              </div>
            </Show>

            {/* 下部 M3E ピル型メッセージ入力バー */}
            <form class="mizuna-dm-composer" onSubmit={handleSend}>
              <Show when={!isBlueskyAccount(currentUser())}>
                <input
                  ref={fileInputRef}
                  id="dm_file_input"
                  type="file"
                  multiple
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    handleFileSelect(e.currentTarget.files);
                    e.currentTarget.value = '';
                  }}
                />
                <button
                  type="button"
                  id="dm_attach_btn"
                  class="mizuna-dm-attach-btn"
                  aria-label="メディアを添付"
                  title="メディアを添付"
                  disabled={isSending() || attachedFiles().length >= getMaxAttachments()}
                  onClick={() => {
                    const acc = currentUser();
                    if (!acc) return;
                    if (isMastodonAccount(acc)) {
                      fileInputRef?.click();
                      return;
                    }
                    setIsDrivePickerOpen(true);
                  }}
                >
                  <i>image</i>
                </button>
              </Show>
              <Show when={!isBlueskyAccount(currentUser()) && settings().is_enable_custom_emoji}>
                <button
                  type="button"
                  id="dm_emoji_btn"
                  class="mizuna-dm-attach-btn"
                  aria-label="カスタム絵文字を挿入"
                  title="カスタム絵文字を挿入"
                  disabled={isSending()}
                  onClick={() => setIsCustomEmojiPickerOpen(true)}
                >
                  <i>add_reaction</i>
                </button>
              </Show>
              <textarea
                ref={messageInputRef}
                id="dm_message_input"
                class="mizuna-dm-textarea"
                rows={1}
                placeholder={t('dm.message_placeholder')}
                value={messageText()}
                onInput={(e) => {
                  const el = e.currentTarget;
                  setMessageText(el.value);
                  el.style.height = '24px';
                  const nextHeight = Math.min(96, Math.max(24, el.scrollHeight));
                  el.style.height = `${nextHeight}px`;
                  el.style.overflowY = el.scrollHeight > 96 ? 'auto' : 'hidden';
                }}
                onFocus={() => {
                  syncDmKeyboardState();
                  window.setTimeout(() => {
                    syncDmKeyboardState();
                    scrollThreadToBottom(true);
                  }, 120);
                }}
                onBlur={() => {
                  window.setTimeout(() => {
                    syncDmKeyboardState();
                    if (typeof window !== 'undefined') {
                      window.scrollTo(0, 0);
                    }
                  }, 80);
                }}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                aria-label="DM メッセージ入力"
              />
              <button
                type="submit"
                id="dm_send_btn"
                class="mizuna-dm-send-fab"
                disabled={
                  isSending() ||
                  (!messageText().trim() && attachedFiles().length === 0) ||
                  needsBlueskyReauth()
                }
                aria-label="DM を送信"
              >
                <i>{isSending() ? 'hourglass_top' : 'send'}</i>
              </button>
            </form>

            {/* Misskey ドライブ / 端末ファイル選択モーダル */}
            <DriveImagePickerModal
              isOpen={isDrivePickerOpen()}
              onClose={() => setIsDrivePickerOpen(false)}
              onOpenLocalFilePicker={() => fileInputRef?.click()}
              onSelectDriveFiles={handleSelectDriveFiles}
              currentAttachedCount={attachedFiles().length}
              attachedDriveIds={attachedFiles()
                .map((a) => a.driveFile?.id)
                .filter((id): id is string => Boolean(id))}
            />

            {/* カスタム絵文字ピッカーモーダル */}
            <CustomEmojiPickerModal
              isOpen={isCustomEmojiPickerOpen()}
              onClose={() => setIsCustomEmojiPickerOpen(false)}
              onSelectEmoji={handleSelectCustomEmoji}
            />
          </div>
        )}
      </Show>
    </div>
  );
}
