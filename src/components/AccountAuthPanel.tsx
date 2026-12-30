import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';
import {
  getAccountPlatform,
  isBlueskyAccount,
  isMastodonAccount,
  type AccountRecord,
} from '../db/database';
import {
  fetchMisskeyAuthorizedApps,
  revokeMisskeyTokenById,
  type MisskeyAuthorizedApp,
} from '../services/misskeyApi';
import { useApp } from '../store/appStore';
import { getDisplayAvatarUrl } from '../utils/image';
import { getMissingPermissions } from '../utils/version';
import { PlatformIcon } from './PlatformIcon';

function formatShortDate(iso?: string | null): string {
  if (!iso) return '未使用';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(
    d.getDate()
  ).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(
    2,
    '0'
  )}`;
}

/**
 * アカウント管理画面の「認証管理」タブパネル
 * - 各アカウントの権限状態表示とワンタップ再認証
 * - Misskey サーバー側の連携済みトークン一覧（i/apps）取得と失効（i/revoke-token）
 */
export function AccountAuthPanel() {
  const {
    accounts,
    currentUser,
    settings,
    reauthenticateAccount,
    openDialog,
    showToast,
  } = useApp();

  const misskeyAccounts = createMemo(() =>
    accounts().filter((acc) => !isBlueskyAccount(acc) && !isMastodonAccount(acc))
  );

  const [selectedMisskeyId, setSelectedMisskeyId] = createSignal<number | null>(null);
  const [authorizedApps, setAuthorizedApps] = createSignal<MisskeyAuthorizedApp[]>([]);
  const [isLoadingApps, setIsLoadingApps] = createSignal(false);
  const [appsError, setAppsError] = createSignal<string | null>(null);
  const [revokingId, setRevokingId] = createSignal<string | null>(null);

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

  const loadAuthorizedApps = async (account: AccountRecord | null) => {
    if (!account) {
      setAuthorizedApps([]);
      setAppsError(null);
      return;
    }
    const targetKey = `${account.id ?? ''}:${account.address}:${account.token}`;
    setIsLoadingApps(true);
    setAppsError(null);
    try {
      const list = await fetchMisskeyAuthorizedApps(account);
      const latest = selectedMisskeyAccount();
      const latestKey = latest ? `${latest.id ?? ''}:${latest.address}:${latest.token}` : '';
      if (latestKey !== targetKey) return;
      setAuthorizedApps(list);
    } catch (err) {
      const latest = selectedMisskeyAccount();
      const latestKey = latest ? `${latest.id ?? ''}:${latest.address}:${latest.token}` : '';
      if (latestKey !== targetKey) return;
      setAuthorizedApps([]);
      setAppsError(err instanceof Error ? err.message : '連携アプリ一覧の取得に失敗しました');
    } finally {
      setIsLoadingApps(false);
    }
  };

  createEffect(
    () => {
      const acc = selectedMisskeyAccount();
      return acc ? `${acc.id ?? ''}:${acc.address}:${acc.token}` : '';
    },
    () => {
      void loadAuthorizedApps(selectedMisskeyAccount());
    }
  );

  const handleRevokeApp = (account: AccountRecord, app: MisskeyAuthorizedApp) => {
    openDialog({
      title: '認証トークンの削除',
      icon: 'key_off',
      tone: 'danger',
      contentText: `「${app.name || '名称未設定アプリ'}」の認証トークンをサーバー（${account.address}）から削除（失効）しますか？\n※ 現在 Mizuna で使用中のトークンを削除すると、再度認証が必要になります。`,
      buttons: [
        { label: 'キャンセル', variant: 'border' },
        {
          label: '削除する',
          variant: 'error',
          onClick: async () => {
            setRevokingId(app.id);
            try {
              const ok = await revokeMisskeyTokenById(account, app.id);
              if (ok) {
                setAuthorizedApps((prev) => prev.filter((item) => item.id !== app.id));
                showToast(`「${app.name}」の認証情報を削除しました`, 'success');
              } else {
                showToast('認証情報の削除に失敗しました', 'error');
              }
            } finally {
              setRevokingId(null);
            }
          },
        },
      ],
    });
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

      {/* 2. Misskey サーバー側の連携トークン管理 */}
      <section class="mizuna-auth-section" aria-label="サーバー側の認証トークン管理">
        <div class="mizuna-auth-section-header">
          <div class="mizuna-acc-groups-title-wrap">
            <i>key</i>
            <h3 class="mizuna-acc-groups-title">サーバー側の連携トークン</h3>
          </div>
          <Show when={selectedMisskeyAccount()}>
            {(acc) => (
              <button
                type="button"
                id="refresh_authorized_apps_btn"
                class="mizuna-icon-btn-sm"
                disabled={isLoadingApps()}
                onClick={() => void loadAuthorizedApps(acc())}
                title="連携トークン一覧を再読み込み"
                aria-label="連携トークン一覧を再読み込み"
              >
                <i>refresh</i>
              </button>
            )}
          </Show>
        </div>

        <Show
          when={misskeyAccounts().length > 0}
          fallback={
            <p class="mizuna-acc-groups-empty">
              Misskey アカウントが登録されていないため、サーバー側のトークン一覧は表示できません。
            </p>
          }
        >
          <Show when={misskeyAccounts().length > 1}>
            <div class="mizuna-auth-server-select-wrap">
              <select
                id="auth_manager_account_select"
                class="mizuna-auth-server-select"
                aria-label="トークンを確認する Misskey アカウント"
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

          <Show when={isLoadingApps()}>
            <div class="mizuna-channel-empty is-loading">
              <div class="mizuna-spinner small" />
              <span>連携トークンを取得中...</span>
            </div>
          </Show>

          <Show when={!isLoadingApps() && appsError()}>
            <div class="mizuna-channel-empty is-error">
              <i class="mizuna-channel-error-icon">error_outline</i>
              <span>{appsError()}</span>
            </div>
          </Show>

          <Show when={!isLoadingApps() && !appsError() && authorizedApps().length === 0}>
            <p class="mizuna-acc-groups-empty">
              サーバー側に連携済みアプリ・トークンが見つかりませんでした。
            </p>
          </Show>

          <Show when={!isLoadingApps() && !appsError() && authorizedApps().length > 0}>
            <div class="mizuna-auth-token-list">
              <For each={authorizedApps()}>
                {(app) => {
                  const acc = selectedMisskeyAccount();
                  const perms = () => app.permission ?? [];
                  return (
                    <div class="mizuna-auth-token-card">
                      <div class="mizuna-auth-token-info">
                        <div class="mizuna-auth-token-title-row">
                          <span class="mizuna-auth-token-name">{app.name || '名称未設定'}</span>
                          <span class="mizuna-acc-group-count">{perms().length}権限</span>
                        </div>
                        <div class="mizuna-auth-token-meta">
                          <span>作成: {formatShortDate(app.createdAt)}</span>
                          <span>最終利用: {formatShortDate(app.lastUsedAt)}</span>
                        </div>
                        <Show when={perms().length > 0}>
                          <div class="mizuna-auth-token-perms">
                            <For each={perms().slice(0, 6)}>
                              {(perm) => <span class="mizuna-auth-perm-chip">{perm}</span>}
                            </For>
                            <Show when={perms().length > 6}>
                              <span class="mizuna-auth-perm-chip">+{perms().length - 6}</span>
                            </Show>
                          </div>
                        </Show>
                      </div>
                      <button
                        type="button"
                        class="mizuna-btn mizuna-btn-danger-outline mizuna-btn-sm"
                        disabled={revokingId() === app.id || !acc}
                        onClick={() => {
                          if (acc) handleRevokeApp(acc, app);
                        }}
                      >
                        <i>delete_outline</i>
                        <span>削除</span>
                      </button>
                    </div>
                  );
                }}
              </For>
            </div>
          </Show>
        </Show>
      </section>
    </div>
  );
}
