import { createEffect, createMemo, createSignal, For, onCleanup, onSettled, Show } from 'solid-js';
import {
  getAccountPlatform,
  isBlueskyAccount,
  isMastodonAccount,
} from '../db/database';
import { sendBlueskyDirectMessage } from '../services/blueskyApi';
import { searchDmRecipients, type DmRecipient } from '../services/dmService';
import { createMastodonStatus } from '../services/mastodonApi';
import { createMisskeyNote } from '../services/misskeyApi';
import { useApp } from '../store/appStore';
import { animateViewEnter } from '../utils/animation';
import { getDisplayAvatarUrl } from '../utils/image';
import { hasBlueskyChatPermission } from '../utils/version';
import { PlatformIcon } from './PlatformIcon';

interface SentDmMessage {
  id: string;
  text: string;
  recipients: DmRecipient[];
  createdAt: string;
  accountId?: number;
}

export function DmView() {
  const {
    accounts,
    currentUser,
    switchAccount,
    settings,
    showToast,
    reauthenticateAccount,
    isReauthenticating,
  } = useApp();

  let containerRef: HTMLDivElement | undefined;
  let searchTimer: number | undefined;

  const [recipients, setRecipients] = createSignal<DmRecipient[]>([]);
  const [searchQuery, setSearchQuery] = createSignal('');
  const [searchResults, setSearchResults] = createSignal<DmRecipient[]>([]);
  const [isSearching, setIsSearching] = createSignal(false);
  const [searchError, setSearchError] = createSignal<string | null>(null);
  const [messageText, setMessageText] = createSignal('');
  const [isSending, setIsSending] = createSignal(false);
  const [sentMessages, setSentMessages] = createSignal<SentDmMessage[]>([]);

  onSettled(() => {
    animateViewEnter(containerRef);
  });

  onCleanup(() => {
    if (searchTimer !== undefined) {
      window.clearTimeout(searchTimer);
    }
  });

  // アカウント切替時は宛先と検索結果をリセット
  createEffect(
    () => currentUser()?.id,
    () => {
      setRecipients([]);
      setSearchQuery('');
      setSearchResults([]);
      setSearchError(null);
    }
  );

  const needsBlueskyReauth = createMemo(() => {
    const acc = currentUser();
    return Boolean(acc && isBlueskyAccount(acc) && !hasBlueskyChatPermission(acc.add_mizuna_versinon));
  });

  const currentAccountMessages = createMemo(() => {
    const accId = currentUser()?.id;
    return sentMessages().filter((m) => m.accountId === accId);
  });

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
      const selectedIds = new Set(recipients().map((r) => r.id));
      setSearchResults(list.filter((item) => !selectedIds.has(item.id)));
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
    }, 280);
  };

  const handleAddRecipient = (item: DmRecipient) => {
    setRecipients((prev) => (prev.some((r) => r.id === item.id) ? prev : [...prev, item]));
    setSearchQuery('');
    setSearchResults([]);
    setSearchError(null);
  };

  const handleRemoveRecipient = (id: string) => {
    setRecipients((prev) => prev.filter((r) => r.id !== id));
  };

  const handleSend = async (e?: Event) => {
    if (e) e.preventDefault();
    const acc = currentUser();
    if (!acc || isSending()) return;

    if (recipients().length === 0) {
      showToast('DM の宛先を選択してください', 'warning');
      return;
    }

    const body = messageText().trim();
    if (!body) {
      showToast('メッセージを入力してください', 'warning');
      return;
    }

    if (needsBlueskyReauth()) {
      showToast('Bluesky DM を送信するには再認証が必要です', 'warning');
      return;
    }

    setIsSending(true);
    try {
      if (isBlueskyAccount(acc)) {
        await sendBlueskyDirectMessage(
          acc,
          body,
          recipients().map((r) => r.id),
          { appendFromMizuna: false }
        );
      } else if (isMastodonAccount(acc)) {
        await createMastodonStatus(acc, body, null, 'specified', false, {
          dmRecipientAccts: recipients().map((r) => r.acct),
        });
      } else {
        await createMisskeyNote(acc, body, null, 'specified', false, undefined, undefined, {
          visibleUserIds: recipients().map((r) => r.id),
        });
      }

      setSentMessages((prev) => [
        ...prev,
        {
          id: `dm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          text: body,
          recipients: [...recipients()],
          createdAt: new Date().toISOString(),
          accountId: acc.id,
        },
      ]);
      setMessageText('');
      showToast('ダイレクトメッセージを送信しました', 'success');
    } catch (err: any) {
      console.error('Failed to send DM:', err);
      showToast(err?.message || 'DM の送信に失敗しました', 'error');
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div ref={containerRef} class="mizuna-dm-view">
      {/* ヘッダー */}
      <div class="mizuna-section-header mizuna-dm-header">
        <div>
          <h2 class="mizuna-section-title">ダイレクトメッセージ</h2>
          <p class="mizuna-dm-subtitle">宛先を指定して送信専用の DM を送れます</p>
        </div>
        <Show when={accounts().length > 1}>
          <div class="mizuna-dm-account-select-wrap">
            <Show when={currentUser()} keyed>
              {(acc) => <PlatformIcon platform={getAccountPlatform(acc)} size={15} />}
            </Show>
            <select
              id="dm_account_select"
              class="mizuna-dm-account-select"
              aria-label="DM 送信元アカウント"
              value={String(currentUser()?.id ?? '')}
              onChange={(e) => {
                const id = Number(e.currentTarget.value);
                if (!Number.isNaN(id)) void switchAccount(id, true);
              }}
            >
              <For each={accounts()}>
                {(acc) => (
                  <option value={String(acc.id ?? '')}>
                    @{acc.username}@{acc.address}
                  </option>
                )}
              </For>
            </select>
          </div>
        </Show>
      </div>

      {/* Bluesky チャット権限不足バナー */}
      <Show when={needsBlueskyReauth()}>
        <div class="mizuna-dm-auth-banner" role="alert">
          <div class="mizuna-dm-auth-banner-text">
            <i>lock</i>
            <span>
              Bluesky の DM 送信には新しい権限（transition:chat.bsky）が必要です。
            </span>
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

      {/* 宛先バー */}
      <div class="mizuna-dm-recipient-card">
        <div class="mizuna-dm-recipient-label">
          <i>person_add</i>
          <span>宛先</span>
        </div>

        <Show when={recipients().length > 0}>
          <div class="mizuna-dm-recipient-chips">
            <For each={recipients()}>
              {(item) => (
                <span class="mizuna-dm-recipient-chip">
                  <img
                    src={getDisplayAvatarUrl(item.avatarUrl, settings().is_visible_icon)}
                    alt=""
                    class="mizuna-dm-chip-avatar"
                  />
                  <span class="mizuna-dm-chip-name">{item.acct}</span>
                  <button
                    type="button"
                    class="mizuna-dm-chip-remove"
                    aria-label={`${item.acct} を削除`}
                    onClick={() => handleRemoveRecipient(item.id)}
                  >
                    <i>close</i>
                  </button>
                </span>
              )}
            </For>
          </div>
        </Show>

        <div class="mizuna-dm-search-wrap">
          <i class="mizuna-dm-search-icon" aria-hidden="true">
            search
          </i>
          <input
            id="dm_recipient_search_input"
            type="text"
            class="mizuna-dm-search-input"
            placeholder="ユーザー名・表示名で宛先を検索..."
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

        <Show when={!isSearching() && searchQuery().trim().length > 0 && searchResults().length === 0 && !searchError()}>
          <p class="mizuna-dm-search-status">一致するユーザーが見つかりませんでした</p>
        </Show>

        <Show when={searchResults().length > 0}>
          <div class="mizuna-dm-search-results" role="listbox" aria-label="検索結果">
            <For each={searchResults()}>
              {(item) => (
                <button
                  type="button"
                  class="mizuna-dm-search-item"
                  onClick={() => handleAddRecipient(item)}
                >
                  <img
                    src={getDisplayAvatarUrl(item.avatarUrl, settings().is_visible_icon)}
                    alt=""
                    class="mizuna-dm-result-avatar"
                  />
                  <div class="mizuna-dm-result-meta">
                    <span class="mizuna-dm-result-name">{item.name}</span>
                    <span class="mizuna-dm-result-acct">{item.acct}</span>
                  </div>
                  <i class="mizuna-dm-result-add" aria-hidden="true">
                    add_circle
                  </i>
                </button>
              )}
            </For>
          </div>
        </Show>
      </div>

      {/* チャット風メッセージログ（このセッションで送信した履歴） */}
      <div class="mizuna-dm-thread-area">
        <Show
          when={currentAccountMessages().length > 0}
          fallback={
            <div class="mizuna-dm-empty">
              <i>chat_bubble_outline</i>
              <p>送信したダイレクトメッセージはここに表示されます</p>
            </div>
          }
        >
          <div class="mizuna-dm-bubble-list">
            <For each={currentAccountMessages()}>
              {(msg) => (
                <div class="mizuna-dm-bubble-row">
                  <div class="mizuna-dm-bubble">
                    <div class="mizuna-dm-bubble-to">
                      宛先: {msg.recipients.map((r) => r.acct).join(', ')}
                    </div>
                    <p class="mizuna-dm-bubble-text">{msg.text}</p>
                    <div class="mizuna-dm-bubble-meta">
                      <span>送信済み</span>
                      <span>
                        {new Date(msg.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>
      </div>

      {/* 下部チャット入力バー */}
      <form class="mizuna-dm-composer" onSubmit={handleSend}>
        <textarea
          id="dm_message_input"
          class="mizuna-dm-textarea"
          rows={2}
          placeholder="メッセージを入力..."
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
          class="mizuna-btn mizuna-btn-primary mizuna-dm-send-btn"
          disabled={isSending() || !messageText().trim() || recipients().length === 0 || needsBlueskyReauth()}
          aria-label="DM を送信"
        >
          <i>{isSending() ? 'hourglass_top' : 'send'}</i>
          <span>送信</span>
        </button>
      </form>
    </div>
  );
}
