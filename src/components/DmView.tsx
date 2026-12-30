import { createEffect, createMemo, createSignal, For, onCleanup, onSettled, Show } from 'solid-js';
import { isBlueskyAccount, isMastodonAccount } from '../db/database';
import { sendBlueskyDirectMessage } from '../services/blueskyApi';
import {
  fetchDmRoomMessages,
  fetchIncomingDmConversations,
  searchDmRecipients,
  stripSelfMentionsFromDmText,
  type DmRecipient,
  type DmThreadConversation,
  type DmThreadMessage,
} from '../services/dmService';
import { createMastodonStatus } from '../services/mastodonApi';
import { createMisskeyNote } from '../services/misskeyApi';
import { useApp } from '../store/appStore';
import { animateViewEnter } from '../utils/animation';
import { getDisplayAvatarUrl } from '../utils/image';
import { isSafeHttpUrl } from '../utils/mfm';
import { safeLocalStorage } from '../utils/storage';
import { detectUrlsInText } from '../utils/urlLinks';
import { hasBlueskyChatPermission } from '../utils/version';

const DM_STORAGE_PREFIX = 'mizuna_dm_convos_v1_';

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
    safeLocalStorage.setItem(`${DM_STORAGE_PREFIX}${accountId}`, JSON.stringify(list.slice(0, 30)));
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

export function DmView() {
  const {
    currentUser,
    settings,
    showToast,
    reauthenticateAccount,
    isReauthenticating,
    pushModalBackHandler,
  } = useApp();

  let containerRef: HTMLDivElement | undefined;
  let threadEndRef: HTMLDivElement | undefined;
  let searchTimer: number | undefined;

  const [conversations, setConversations] = createSignal<DmThreadConversation[]>([]);
  const [activePartner, setActivePartner] = createSignal<DmRecipient | null>(null);
  const [searchQuery, setSearchQuery] = createSignal('');
  const [searchResults, setSearchResults] = createSignal<DmRecipient[]>([]);
  const [isSearching, setIsSearching] = createSignal(false);
  const [searchError, setSearchError] = createSignal<string | null>(null);
  const [isLoadingInbox, setIsLoadingInbox] = createSignal(false);
  const [messageText, setMessageText] = createSignal('');
  const [isSending, setIsSending] = createSignal(false);

  onSettled(() => {
    animateViewEnter(containerRef);
  });

  onCleanup(() => {
    if (searchTimer !== undefined) {
      window.clearTimeout(searchTimer);
    }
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
      const incoming = await fetchIncomingDmConversations(acc);
      setConversations((prev) => {
        const merged = mergeConversations(prev, incoming);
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

  // アカウント切替時はそのアカウントのトーク履歴を読み込み、新着DMを自動取得
  createEffect(
    () => currentUser()?.id,
    (accId) => {
      setConversations(loadAccountConversations(accId));
      setActivePartner(null);
      setSearchQuery('');
      setSearchResults([]);
      setSearchError(null);
      setMessageText('');
      if (accId !== undefined) {
        void loadIncomingDms(true);
      }
    }
  );

  // Android 戻るボタン対応：トークルームからトーク一覧へ戻る
  createEffect(
    () => Boolean(activePartner()),
    (inRoom) => {
      if (!inRoom) return;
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

  const scrollThreadToBottom = () => {
    requestAnimationFrame(() => {
      if (threadEndRef && typeof threadEndRef.scrollIntoView === 'function') {
        threadEndRef.scrollIntoView({ behavior: 'smooth', block: 'end' });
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
      setSearchResults(list);
    } catch (err) {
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
      const roomMsgs = await fetchDmRoomMessages(acc, convo);
      setConversations((prev) => {
        const next = prev.map((c) =>
          c.partner.id === partner.id
            ? { ...c, messages: mergeMessages(c.messages, roomMsgs), unread: false }
            : c
        );
        saveAccountConversations(acc.id, next);
        return next;
      });
      scrollThreadToBottom();
    } catch {
      // ignore room fetch errors
    }
  };

  const openChatRoom = (partner: DmRecipient) => {
    setActivePartner(partner);
    setSearchQuery('');
    setSearchResults([]);
    setSearchError(null);
    scrollThreadToBottom();

    const acc = currentUser();
    const convo = conversations().find((c) => c.partner.id === partner.id);
    if (acc && convo && (convo.convoId || convo.lastStatusId)) {
      void fetchDmRoomMessages(acc, convo)
        .then((roomMsgs) => {
          setConversations((prev) => {
            const next = prev.map((c) =>
              c.partner.id === partner.id
                ? { ...c, messages: mergeMessages(c.messages, roomMsgs), unread: false }
                : c
            );
            saveAccountConversations(acc.id, next);
            return next;
          });
          scrollThreadToBottom();
        })
        .catch(() => {});
    }
  };

  const handleSend = async (e?: Event) => {
    if (e) e.preventDefault();
    const acc = currentUser();
    const partner = activePartner();
    if (!acc || !partner || isSending()) return;

    const body = messageText().trim();
    if (!body) return;

    if (needsBlueskyReauth()) {
      showToast('Bluesky DM を送信するには再認証が必要です', 'warning');
      return;
    }

    setIsSending(true);
    try {
      if (isBlueskyAccount(acc)) {
        await sendBlueskyDirectMessage(acc, body, [partner.id], { appendFromMizuna: false });
      } else if (isMastodonAccount(acc)) {
        await createMastodonStatus(acc, body, null, 'specified', false, {
          dmRecipientAccts: [partner.acct],
        });
      } else {
        await createMisskeyNote(acc, body, null, 'specified', false, undefined, undefined, {
          visibleUserIds: [partner.id],
        });
      }

      const now = new Date().toISOString();
      const newMsg: DmThreadMessage = {
        id: `dm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        text: body,
        createdAt: now,
        isMine: true,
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
            <span>Bluesky の DM には新しい権限（transition:chat.bsky）が必要です。</span>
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
            <span>再認証</span>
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
              <h2 class="mizuna-section-title">トーク</h2>
              <button
                type="button"
                id="dm_refresh_btn"
                class="mizuna-tool-icon-btn"
                onClick={() => void loadIncomingDms(false)}
                disabled={isLoadingInbox()}
                aria-label="新着 DM を取得"
                title="新着 DM を取得"
              >
                <i class={isLoadingInbox() ? 'is-spinning' : ''}>refresh</i>
              </button>
            </div>

            {/* M3E ピル型検索バー */}
            <div class="mizuna-dm-search-pill">
              <i class="mizuna-dm-search-icon" aria-hidden="true">
                search
              </i>
              <input
                id="dm_recipient_search_input"
                type="text"
                class="mizuna-dm-search-input"
                placeholder="ユーザーを検索してトークを開始..."
                value={searchQuery()}
                onInput={(e) => handleSearchInput(e.currentTarget.value)}
                aria-label="DM 宛先検索"
              />
              <Show when={isSearching()}>
                <div class="mizuna-spinner small" />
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
                    <p class="mizuna-dm-search-status">一致するユーザーが見つかりませんでした</p>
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
                    <p class="mizuna-dm-empty-title">トークを始めましょう</p>
                    <p class="mizuna-dm-empty-desc">
                      上の検索欄からユーザーを選ぶと、LINE や Messenger のようなチャット画面で DM をやり取りできます。
                    </p>
                  </div>
                }
              >
                <div class="mizuna-dm-section-label">最近のトーク</div>
                <div class="mizuna-dm-connected-list">
                  <For each={conversations()}>
                    {(convo) => {
                      const lastMsg = () => convo.messages[convo.messages.length - 1];
                      return (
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
                                    {new Date(m().createdAt).toLocaleTimeString([], {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    })}
                                  </span>
                                )}
                              </Show>
                            </div>
                            <span class="mizuna-dm-row-sub">
                              {lastMsg()
                                ? stripSelfMentionsFromDmText(lastMsg()!.text, currentUser())
                                : convo.partner.acct}
                            </span>
                          </div>
                          <Show when={convo.unread}>
                            <span class="mizuna-dm-unread-dot" aria-label="未読" />
                          </Show>
                          <i class="mizuna-dm-row-chevron" aria-hidden="true">
                            chevron_right
                          </i>
                        </button>
                      );
                    }}
                  </For>
                </div>
              </Show>
            </Show>
          </div>
        }
      >
        {(partner) => (
          /* =========================================
             2. トークルーム画面 (LINE/Messenger × M3E)
             ========================================= */
          <div class="mizuna-dm-room">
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
                id="dm_room_refresh_btn"
                class="mizuna-dm-back-btn"
                aria-label="トークを更新"
                disabled={isLoadingInbox()}
                onClick={() => void refreshActiveRoom()}
              >
                <i class={isLoadingInbox() ? 'is-spinning' : ''}>refresh</i>
              </button>
            </div>

            {/* チャットバブルエリア */}
            <div class="mizuna-dm-room-canvas">
              <Show
                when={activeMessages().length > 0}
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
                <div class="mizuna-dm-bubble-list">
                  <For each={activeMessages()}>
                    {(msg) => (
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
                          <p class="mizuna-dm-bubble-text">
                            {renderDmTextWithLinks(
                              stripSelfMentionsFromDmText(msg.text, currentUser())
                            )}
                          </p>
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
                    )}
                  </For>
                </div>
              </Show>
              <div ref={threadEndRef} />
            </div>

            {/* 下部 M3E ピル型メッセージ入力バー */}
            <form class="mizuna-dm-composer" onSubmit={handleSend}>
              <textarea
                id="dm_message_input"
                class="mizuna-dm-textarea"
                rows={1}
                placeholder="メッセージ"
                value={messageText()}
                onInput={(e) => {
                  const el = e.currentTarget;
                  setMessageText(el.value);
                  el.style.height = '24px';
                  const nextHeight = Math.min(96, Math.max(24, el.scrollHeight));
                  el.style.height = `${nextHeight}px`;
                  el.style.overflowY = el.scrollHeight > 96 ? 'auto' : 'hidden';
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
                disabled={isSending() || !messageText().trim() || needsBlueskyReauth()}
                aria-label="DM を送信"
              >
                <i>{isSending() ? 'hourglass_top' : 'send'}</i>
              </button>
            </form>
          </div>
        )}
      </Show>
    </div>
  );
}
