import { createEffect, createMemo, createSignal, For, onCleanup, onSettled, Show } from 'solid-js';
import { isBlueskyAccount, isMastodonAccount } from '../db/database';
import { sendBlueskyDirectMessage } from '../services/blueskyApi';
import { searchDmRecipients, type DmRecipient } from '../services/dmService';
import { createMastodonStatus } from '../services/mastodonApi';
import { createMisskeyNote } from '../services/misskeyApi';
import { useApp } from '../store/appStore';
import { animateViewEnter } from '../utils/animation';
import { getDisplayAvatarUrl } from '../utils/image';
import { safeLocalStorage } from '../utils/storage';
import { hasBlueskyChatPermission } from '../utils/version';

interface ChatMessageItem {
  id: string;
  text: string;
  createdAt: string;
}

interface DmConversation {
  partner: DmRecipient;
  messages: ChatMessageItem[];
  updatedAt: string;
}

const DM_STORAGE_PREFIX = 'mizuna_dm_convos_v1_';

function loadAccountConversations(accountId?: number): DmConversation[] {
  if (accountId === undefined) return [];
  try {
    const raw = safeLocalStorage.getItem(`${DM_STORAGE_PREFIX}${accountId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveAccountConversations(accountId: number | undefined, list: DmConversation[]): void {
  if (accountId === undefined) return;
  try {
    safeLocalStorage.setItem(`${DM_STORAGE_PREFIX}${accountId}`, JSON.stringify(list.slice(0, 30)));
  } catch {
    // ignore storage quota errors
  }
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

  const [conversations, setConversations] = createSignal<DmConversation[]>([]);
  const [activePartner, setActivePartner] = createSignal<DmRecipient | null>(null);
  const [searchQuery, setSearchQuery] = createSignal('');
  const [searchResults, setSearchResults] = createSignal<DmRecipient[]>([]);
  const [isSearching, setIsSearching] = createSignal(false);
  const [searchError, setSearchError] = createSignal<string | null>(null);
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

  // アカウント切替時はそのアカウントのトーク履歴を読み込み、ルーム状態をリセット
  createEffect(
    () => currentUser()?.id,
    (accId) => {
      setConversations(loadAccountConversations(accId));
      setActivePartner(null);
      setSearchQuery('');
      setSearchResults([]);
      setSearchError(null);
      setMessageText('');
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

  const needsBlueskyReauth = createMemo(() => {
    const acc = currentUser();
    return Boolean(acc && isBlueskyAccount(acc) && !hasBlueskyChatPermission(acc.add_mizuna_versinon));
  });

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

  const openChatRoom = (partner: DmRecipient) => {
    setActivePartner(partner);
    setSearchQuery('');
    setSearchResults([]);
    setSearchError(null);
    scrollThreadToBottom();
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
      const newMsg: ChatMessageItem = {
        id: `dm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        text: body,
        createdAt: now,
      };

      setConversations((prev) => {
        const existing = prev.find((c) => c.partner.id === partner.id);
        const updated: DmConversation = existing
          ? {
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
            <span>Bluesky の DM 送信には新しい権限（transition:chat.bsky）が必要です。</span>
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
                      上の検索欄からユーザーを選ぶと、LINE や Messenger のようなチャット画面で DM を送信できます。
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
                              {lastMsg()?.text ?? convo.partner.acct}
                            </span>
                          </div>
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
                      この相手へ送信専用のダイレクトメッセージを送れます
                    </p>
                  </div>
                }
              >
                <div class="mizuna-dm-bubble-list">
                  <For each={activeMessages()}>
                    {(msg) => (
                      <div class="mizuna-dm-bubble-row">
                        <span class="mizuna-dm-bubble-time">
                          {new Date(msg.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                        <div class="mizuna-dm-bubble">
                          <p class="mizuna-dm-bubble-text">{msg.text}</p>
                        </div>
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
                placeholder={`${partner.name} へメッセージ...`}
                value={messageText()}
                onInput={(e) => setMessageText(e.currentTarget.value)}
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
