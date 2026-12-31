import { createMemo, createSignal, For, Show } from 'solid-js';
import {
  getAccountPlatform,
  isBlueskyAccount,
  isMastodonAccount,
} from '../db/database';
import { useApp } from '../store/appStore';
import { getDisplayAvatarUrl } from '../utils/image';
import {
  getMissingPermissions,
  hasBlueskyChatPermission,
  hasChannelPermission,
  hasDrivePermission,
  hasHistoryPermission,
} from '../utils/version';
import { PlatformIcon } from './PlatformIcon';

/**
 * 設定画面の「認証管理」パネル
 * - アカウントごとの認証方式・登録バージョン・機能別の権限診断
 * - ワンタップ再認証とサーバー側の API 設定画面ショートカット
 */
export function AccountAuthPanel() {
  const {
    accounts,
    currentUser,
    settings,
    reauthenticateAccount,
    isReauthenticating,
  } = useApp();

  const misskeyAccounts = createMemo(() =>
    accounts().filter((acc) => !isBlueskyAccount(acc) && !isMastodonAccount(acc))
  );

  const outdatedCount = createMemo(
    () =>
      accounts().filter((acc) => {
        if (isBlueskyAccount(acc)) {
          return !hasBlueskyChatPermission(acc.add_mizuna_versinon);
        }
        if (isMastodonAccount(acc)) return false;
        return getMissingPermissions(acc.add_mizuna_versinon).length > 0;
      }).length
  );

  const [selectedMisskeyId, setSelectedMisskeyId] = createSignal<number | null>(null);

  const selectedMisskeyAccount = createMemo(() => {
    const list = misskeyAccounts();
    if (list.length === 0) return null;
    const explicit = list.find((a) => a.id === selectedMisskeyId());
    if (explicit) return explicit;
    const curr = currentUser();
    if (curr && !isBlueskyAccount(curr) && !isMastodonAccount(curr)) {
      return list.find((a) => a.id === curr.id) ?? list[0];
    }
    return list[0];
  });

  const openServerApiSettings = () => {
    const acc = selectedMisskeyAccount();
    if (!acc) return;
    const cleanAddress = acc.address.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
    window.open(`https://${cleanAddress}/settings/apps`, '_blank', 'noopener,noreferrer');
  };

  return (
    <div class="mizuna-auth-panel">
      {/* 1. アカウント別の認証方式・機能権限診断 */}
      <section class="mizuna-auth-section" aria-label="アカウント認証状態">
        <div class="mizuna-auth-section-header">
          <div class="mizuna-acc-groups-title-wrap">
            <i>verified_user</i>
            <h3 class="mizuna-acc-groups-title">認証方式・機能権限の診断</h3>
          </div>
          <Show when={accounts().length > 0}>
            <span
              class={`mizuna-auth-summary-pill ${
                outdatedCount() > 0 ? 'is-warn' : 'is-ok'
              }`}
            >
              {outdatedCount() > 0
                ? `要再認証 ${outdatedCount()}件`
                : `すべて最新 (${accounts().length}件)`}
            </span>
          </Show>
        </div>

        <Show
          when={accounts().length > 0}
          fallback={
            <p class="mizuna-acc-groups-empty">登録されているアカウントがありません。</p>
          }
        >
          <div class="mizuna-auth-account-list">
            <For each={accounts()}>
              {(acc) => {
                const isBsky = isBlueskyAccount(acc);
                const isMasto = isMastodonAccount(acc);
                const isMisskey = !isBsky && !isMasto;
                const authMethod = isBsky
                  ? 'Bluesky OAuth 2.0'
                  : isMasto
                  ? 'Mastodon OAuth 2.0'
                  : 'Misskey MiAuth';
                const missing = () =>
                  isMisskey
                    ? getMissingPermissions(acc.add_mizuna_versinon)
                    : isBsky && !hasBlueskyChatPermission(acc.add_mizuna_versinon)
                    ? ['transition:chat.bsky']
                    : [];
                const capabilities = () =>
                  isMisskey
                    ? [
                        { label: 'ノート投稿', ok: true },
                        { label: 'ドライブ・画像', ok: hasDrivePermission(acc.add_mizuna_versinon) },
                        { label: '投稿履歴', ok: hasHistoryPermission(acc.add_mizuna_versinon) },
                        { label: 'チャンネル', ok: hasChannelPermission(acc.add_mizuna_versinon) },
                        { label: 'DM送信', ok: true },
                      ]
                    : isBsky
                    ? [
                        { label: '投稿・メディア', ok: true },
                        { label: '投稿履歴', ok: true },
                        { label: 'DM送信', ok: hasBlueskyChatPermission(acc.add_mizuna_versinon) },
                      ]
                    : [
                        { label: '投稿・メディア', ok: true },
                        { label: '投稿履歴', ok: true },
                        { label: 'DM送信', ok: true },
                      ];

                return (
                  <div class="mizuna-auth-account-card is-diagnostic">
                    <div class="mizuna-auth-card-top">
                      <div class="mizuna-auth-account-main">
                        <img
                          src={getDisplayAvatarUrl(acc.avatarurl, settings().is_visible_icon)}
                          alt=""
                          class="mizuna-acc-group-row-avatar"
                        />
                        <div class="mizuna-auth-account-info">
                          <div class="mizuna-auth-account-name-row">
                            <span class="mizuna-auth-account-name">{acc.name}</span>
                            <PlatformIcon platform={getAccountPlatform(acc)} size={14} />
                          </div>
                          <div class="mizuna-auth-account-handle">
                            @{acc.username}
                            <Show when={!isBsky}>@{acc.address}</Show>
                          </div>
                          <div class="mizuna-auth-meta-badges">
                            <span class="mizuna-auth-method-tag">{authMethod}</span>
                            <span class="mizuna-ver-tag">
                              {acc.add_mizuna_versinon ? `v${acc.add_mizuna_versinon}` : '旧バージョン'}
                            </span>
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        class={`mizuna-btn mizuna-btn-sm ${
                          missing().length > 0 ? 'mizuna-btn-primary' : 'mizuna-btn-outline'
                        }`}
                        disabled={isReauthenticating()}
                        onClick={() => void reauthenticateAccount(acc)}
                      >
                        <i>key</i>
                        <span>再認証</span>
                      </button>
                    </div>

                    <div class="mizuna-auth-cap-grid" aria-label="機能別の権限状態">
                      <For each={capabilities()}>
                        {(cap) => (
                          <span class={`mizuna-auth-cap-chip ${cap.ok ? 'is-ok' : 'is-locked'}`}>
                            <i aria-hidden="true">{cap.ok ? 'check_circle' : 'lock'}</i>
                            <span>{cap.label}</span>
                          </span>
                        )}
                      </For>
                    </div>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>
      </section>

      {/* 2. Misskey サーバー側の連携トークン管理ショートカット */}
      <section class="mizuna-auth-section" aria-label="サーバー側の認証トークン管理">
        <div class="mizuna-auth-section-header">
          <div class="mizuna-acc-groups-title-wrap">
            <i>key</i>
            <h3 class="mizuna-acc-groups-title">サーバー側の連携トークン整理</h3>
          </div>
        </div>

        <Show
          when={misskeyAccounts().length > 0}
          fallback={
            <p class="mizuna-acc-groups-empty">
              Misskey アカウントが登録されていません。
            </p>
          }
        >
          <p class="mizuna-acc-groups-empty" style={{ 'margin-bottom': '12px' }}>
            Misskey の仕様上、再認証時に以前のトークンをアプリ側から自動削除することはできません。不要になった古い連携トークンの確認・削除は、サーバー側の API 設定画面から行ってください。
          </p>

          <Show when={misskeyAccounts().length > 1}>
            <div class="mizuna-auth-server-select-wrap">
              <select
                id="auth_manager_account_select"
                class="mizuna-auth-server-select"
                aria-label="連携設定を開く Misskey アカウント"
                value={String(selectedMisskeyAccount()?.id ?? '')}
                onChange={(e) => {
                  const id = Number(e.currentTarget.value);
                  if (!Number.isNaN(id)) setSelectedMisskeyId(id);
                }}
              >
                <For each={misskeyAccounts()}>
                  {(acc) => (
                    <option value={String(acc.id ?? '')}>
                      @{acc.username}@{acc.address}
                    </option>
                  )}
                </For>
              </select>
            </div>
          </Show>

          <button
            type="button"
            id="open_server_api_settings_btn"
            class="mizuna-btn mizuna-btn-outline"
            onClick={openServerApiSettings}
          >
            <i>open_in_new</i>
            <span>{selectedMisskeyAccount()?.address} の連携アプリ設定を開く</span>
          </button>
        </Show>
      </section>
    </div>
  );
}
