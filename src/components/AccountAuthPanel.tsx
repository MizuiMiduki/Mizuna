import { createMemo, createSignal, For, Show } from 'solid-js';
import {
  getAccountPlatform,
  isBlueskyAccount,
  isMastodonAccount,
} from '../db/database';
import { useApp } from '../store/appStore';
import { getDisplayAvatarUrl } from '../utils/image';
import { getMissingPermissions } from '../utils/version';
import { PlatformIcon } from './PlatformIcon';

/**
 * 設定画面の「認証管理」パネル
 * - 各アカウントの権限状態表示とワンタップ再認証（再認証時に旧トークンを自動失効）
 * - サーバー側の連携アプリ・API設定画面へのショートカット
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
    window.open(`https://${cleanAddress}/settings/api`, '_blank', 'noopener,noreferrer');
  };

  return (
    <div class="mizuna-auth-panel">
      {/* 1. アカウント別の認証状態・ワンタップ再認証 */}
      <section class="mizuna-auth-section" aria-label="アカウント認証状態">
        <div class="mizuna-auth-section-header">
          <div class="mizuna-acc-groups-title-wrap">
            <i>verified_user</i>
            <h3 class="mizuna-acc-groups-title">アカウント別・再認証</h3>
          </div>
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
                const isMisskey = !isBlueskyAccount(acc) && !isMastodonAccount(acc);
                const missing = () => (isMisskey ? getMissingPermissions(acc.add_mizuna_versinon) : []);
                return (
                  <div class="mizuna-auth-account-card">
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
                          <span class="mizuna-ver-tag">v{acc.add_mizuna_versinon}</span>
                        </div>
                        <div class="mizuna-auth-account-handle">
                          @{acc.username}
                          <Show when={!isBlueskyAccount(acc)}>@{acc.address}</Show>
                        </div>
                        <Show
                          when={missing().length > 0}
                          fallback={
                            <div class="mizuna-auth-status-ok">
                              <i>check_circle</i>
                              <span>最新の権限で認証済み</span>
                            </div>
                          }
                        >
                          <div class="mizuna-auth-status-warn">
                            <i>warning</i>
                            <span>不足権限: {missing().join(', ')}</span>
                          </div>
                        </Show>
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
            <span>{selectedMisskeyAccount()?.address} の API 設定を開く</span>
          </button>
        </Show>
      </section>
    </div>
  );
}
