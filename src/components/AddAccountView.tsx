import { createSignal, For, onSettled, Show } from 'solid-js';
import { buildMiAuthUrl, checkServerExists } from '../services/misskeyApi';
import { useApp } from '../store/appStore';
import { safeLocalStorage } from '../utils/storage';
import { FloatingBackButton } from './FloatingBackButton';
import { PlatformIcon } from './PlatformIcon';
import { animateViewEnter } from '../utils/animation';

const SUGGESTED_SERVERS = ['misskey.io', 'misskey.systems'];

export function AddAccountView() {
  const {
    accounts,
    setCurrentView,
    startBlueskyOAuth,
    addBlueskyAccount,
    importAccountsFromFile,
    showToast,
  } = useApp();
  const [selectedPlatform, setSelectedPlatform] = createSignal<'misskey' | 'bluesky'>('misskey');
  const [bskyAuthMode, setBskyAuthMode] = createSignal<'oauth' | 'app_password'>('oauth');
  const [serverAddress, setServerAddress] = createSignal('');
  const [isCheckingServer, setIsCheckingServer] = createSignal(false);
  const [bskyOAuthHandle, setBskyOAuthHandle] = createSignal('');
  const [isStartingBskyOAuth, setIsStartingBskyOAuth] = createSignal(false);
  const [bskyIdentifier, setBskyIdentifier] = createSignal('');
  const [bskyPassword, setBskyPassword] = createSignal('');
  const [bskyServiceHost, setBskyServiceHost] = createSignal('bsky.social');
  const [isLoggingInBsky, setIsLoggingInBsky] = createSignal(false);
  const [selectedJsonFile, setSelectedJsonFile] = createSignal<File | null>(null);

  let containerRef: HTMLDivElement | undefined;
  let jsonInputRef: HTMLInputElement | undefined;

  onSettled(() => {
    animateViewEnter(containerRef, 14);
  });

  const handleAddServerSubmit = async (e?: Event) => {
    e?.preventDefault();
    if (isCheckingServer()) return;

    const cleanAddress = serverAddress()
      .trim()
      .replace(/^https?:\/\//, '')
      .replace(/\/+$/, '');

    if (!cleanAddress) {
      showToast('アドレスを入力してください', 'error');
      return;
    }

    setIsCheckingServer(true);
    try {
      const exists = await checkServerExists(cleanAddress);
      if (!exists) {
        showToast('アドレスのサーバーは見つかりませんでした', 'error');
        return;
      }

      let sessionId: string;
      if (typeof crypto !== 'undefined') {
        if (typeof crypto.randomUUID === 'function') {
          sessionId = crypto.randomUUID();
        } else if (typeof crypto.getRandomValues === 'function') {
          const arr = new Uint8Array(16);
          crypto.getRandomValues(arr);
          sessionId = Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
        } else {
          sessionId = `${Date.now()}-${performance.now().toString(36)}`;
        }
      } else {
        sessionId = `${Date.now()}-${performance.now().toString(36)}`;
      }

      safeLocalStorage.setItem('add_server_address', cleanAddress);
      const miauthUrl = buildMiAuthUrl(cleanAddress, sessionId);
      location.assign(miauthUrl);
    } catch (err) {
      console.error('MiAuth redirect error:', err);
      showToast('サーバーの確認中にエラーが発生しました', 'error');
    } finally {
      setIsCheckingServer(false);
    }
  };

  const handleBlueskyOAuthSubmit = async (e?: Event) => {
    e?.preventDefault();
    if (isStartingBskyOAuth()) return;
    setIsStartingBskyOAuth(true);
    try {
      await startBlueskyOAuth(bskyOAuthHandle());
    } finally {
      setIsStartingBskyOAuth(false);
    }
  };

  const handleBlueskySubmit = async (e?: Event) => {
    e?.preventDefault();
    if (isLoggingInBsky()) return;
    if (!bskyIdentifier().trim() || !bskyPassword().trim()) {
      showToast('ハンドルとアプリパスワードを入力してください', 'warning');
      return;
    }
    setIsLoggingInBsky(true);
    try {
      await addBlueskyAccount(bskyIdentifier(), bskyPassword(), bskyServiceHost());
    } finally {
      setIsLoggingInBsky(false);
    }
  };

  const handleImportSubmit = async (e?: Event) => {
    e?.preventDefault();
    const file = selectedJsonFile();
    if (!file) {
      showToast('インポートするファイルを選択してください', 'warning');
      return;
    }
    await importAccountsFromFile(file);
  };

  return (
    <div ref={containerRef} class="mizuna-add-account-view">
      {/* 上部ナビゲーションまたはウェルカムヒーロー */}
      <Show
        when={accounts().length > 0}
        fallback={
          <div class="mizuna-onboarding-hero">
            <img src="/icon.png" alt="Mizuna" class="mizuna-hero-icon" />
            <h1 class="mizuna-hero-title">Mizuna へようこそ</h1>
            <p class="mizuna-hero-sub">
              無駄なタイムライン通信を省き、ノート投稿だけに特化した超軽量Misskeyクライアント
            </p>
          </div>
        }
      >
        <div class="mizuna-section-header">
          <div>
            <h2 class="mizuna-section-title">アカウントを追加</h2>
          </div>
        </div>
      </Show>

      {/* カード1: Misskey / Bluesky アカウント連携 */}
      <section class="mizuna-glass-card">
        <div class="mizuna-card-head">
          <div class="mizuna-card-icon-badge">
            <PlatformIcon platform={selectedPlatform()} size={22} />
          </div>
          <div>
            <h3 class="mizuna-card-title">アカウントを連携して追加</h3>
          </div>
        </div>

        <div class="mizuna-platform-tabs" role="tablist">
          <button
            type="button"
            id="platform_tab_misskey"
            role="tab"
            aria-selected={selectedPlatform() === 'misskey' ? 'true' : 'false'}
            class={`mizuna-platform-tab ${selectedPlatform() === 'misskey' ? 'is-active' : ''}`}
            onClick={() => setSelectedPlatform('misskey')}
          >
            <PlatformIcon platform="misskey" size={16} />
            <span>Misskey</span>
          </button>
          <button
            type="button"
            id="platform_tab_bluesky"
            role="tab"
            aria-selected={selectedPlatform() === 'bluesky' ? 'true' : 'false'}
            class={`mizuna-platform-tab ${selectedPlatform() === 'bluesky' ? 'is-active' : ''}`}
            onClick={() => setSelectedPlatform('bluesky')}
          >
            <PlatformIcon platform="bluesky" size={16} />
            <span>Bluesky</span>
          </button>
        </div>

        <Show when={selectedPlatform() === 'misskey'}>
          <form onSubmit={handleAddServerSubmit} class="mizuna-add-form">
          <div class="mizuna-input-group">
            <span class="mizuna-input-prefix">https://</span>
            <input
              autocomplete="off"
              class="server_address mizuna-modern-input"
              list="server_address_list"
              placeholder="misskey.io"
              type="text"
              value={serverAddress()}
              onInput={(e) => setServerAddress(e.currentTarget.value)}
            />
            <button
              id="add_account_server_button"
              type="submit"
              class="mizuna-btn mizuna-btn-primary mizuna-input-submit"
              disabled={isCheckingServer()}
            >
              <Show
                when={!isCheckingServer()}
                fallback={
                  <>
                    <div class="mizuna-spinner small" />
                    <span>接続確認中...</span>
                  </>
                }
              >
                <span>認証へ進む</span>
                <i>arrow_forward</i>
              </Show>
            </button>
          </div>

          <datalist id="server_address_list">
            <For each={SUGGESTED_SERVERS}>{(srv) => <option value={srv} />}</For>
          </datalist>

          <div class="mizuna-quick-servers">
            <span class="mizuna-quick-label">クイック選択:</span>
            <For each={SUGGESTED_SERVERS}>
              {(srv) => (
                <button
                  type="button"
                  class={`mizuna-server-pill ${serverAddress() === srv ? 'is-active' : ''}`}
                  onClick={() => setServerAddress(srv)}
                >
                  <i>public</i>
                  <span>{srv}</span>
                </button>
              )}
            </For>
          </div>
        </form>
        </Show>

        <Show when={selectedPlatform() === 'bluesky'}>
          <div class="mizuna-bsky-auth-mode-switch">
            <button
              type="button"
              id="bsky_auth_mode_oauth"
              class={`mizuna-server-pill ${bskyAuthMode() === 'oauth' ? 'is-active' : ''}`}
              onClick={() => setBskyAuthMode('oauth')}
            >
              <i>verified_user</i>
              <span>OAuth認証 (推奨)</span>
            </button>
            <button
              type="button"
              id="bsky_auth_mode_app_password"
              class={`mizuna-server-pill ${bskyAuthMode() === 'app_password' ? 'is-active' : ''}`}
              onClick={() => setBskyAuthMode('app_password')}
            >
              <i>key</i>
              <span>アプリパスワード</span>
            </button>
          </div>

          <Show when={bskyAuthMode() === 'oauth'}>
            <form onSubmit={handleBlueskyOAuthSubmit} class="mizuna-add-form mizuna-bsky-form">
              <div class="mizuna-bsky-field">
                <label for="bsky_oauth_handle_input" class="mizuna-bsky-label">
                  ハンドルまたはPDSサーバー（省略可）
                </label>
                <input
                  id="bsky_oauth_handle_input"
                  type="text"
                  autocomplete="username"
                  class="mizuna-modern-input"
                  placeholder="user.bsky.social（空欄でもbsky.socialで認証可）"
                  value={bskyOAuthHandle()}
                  onInput={(e) => setBskyOAuthHandle(e.currentTarget.value)}
                />
              </div>

              <p class="mizuna-bsky-hint">
                Bluesky の公式認証画面へ移動し、パスワードを Mizuna に保存せずに安全に連携できます。
              </p>

              <button
                id="add_bluesky_oauth_button"
                type="submit"
                class="mizuna-btn mizuna-btn-primary"
                disabled={isStartingBskyOAuth()}
              >
                <Show
                  when={!isStartingBskyOAuth()}
                  fallback={
                    <>
                      <div class="mizuna-spinner small" />
                      <span>認証画面を準備中...</span>
                    </>
                  }
                >
                  <span>Bluesky で認証へ進む</span>
                  <i>arrow_forward</i>
                </Show>
              </button>
            </form>
          </Show>

          <Show when={bskyAuthMode() === 'app_password'}>
          <form onSubmit={handleBlueskySubmit} class="mizuna-add-form mizuna-bsky-form">
            <div class="mizuna-bsky-field">
              <label for="bsky_identifier_input" class="mizuna-bsky-label">
                ハンドルまたはメールアドレス
              </label>
              <input
                id="bsky_identifier_input"
                type="text"
                autocomplete="username"
                class="mizuna-modern-input"
                placeholder="user.bsky.social"
                value={bskyIdentifier()}
                onInput={(e) => setBskyIdentifier(e.currentTarget.value)}
              />
            </div>

            <div class="mizuna-bsky-field">
              <label for="bsky_password_input" class="mizuna-bsky-label">
                アプリパスワード
              </label>
              <input
                id="bsky_password_input"
                type="password"
                autocomplete="current-password"
                class="mizuna-modern-input"
                placeholder="xxxx-xxxx-xxxx-xxxx"
                value={bskyPassword()}
                onInput={(e) => setBskyPassword(e.currentTarget.value)}
              />
            </div>

            <div class="mizuna-bsky-field">
              <label for="bsky_service_input" class="mizuna-bsky-label">
                サーバー (PDS)
              </label>
              <input
                id="bsky_service_input"
                type="text"
                autocomplete="off"
                class="mizuna-modern-input"
                placeholder="bsky.social"
                value={bskyServiceHost()}
                onInput={(e) => setBskyServiceHost(e.currentTarget.value)}
              />
            </div>

            <p class="mizuna-bsky-hint">
              ※ 安全のためメインパスワードではなく、Bluesky の「設定 → プライバシーとセキュリティ → アプリパスワード」から発行したパスワードをご利用ください。
            </p>

            <button
              id="add_bluesky_account_button"
              type="submit"
              class="mizuna-btn mizuna-btn-primary"
              disabled={isLoggingInBsky()}
            >
              <Show
                when={!isLoggingInBsky()}
                fallback={
                  <>
                    <div class="mizuna-spinner small" />
                    <span>ログイン中...</span>
                  </>
                }
              >
                <span>Bluesky でログイン</span>
                <i>arrow_forward</i>
              </Show>
            </button>
          </form>
          </Show>
        </Show>
      </section>

      {/* カード2: JSONバックアップからインポート */}
      <section class="mizuna-glass-card">
        <div class="mizuna-card-head">
          <div class="mizuna-card-icon-badge is-secondary">
            <i>restore_page</i>
          </div>
          <div>
            <h3 class="mizuna-card-title">エクスポートしたデータから復元</h3>
          </div>
        </div>

        <form onSubmit={handleImportSubmit} class="mizuna-import-row">
          <input
            ref={jsonInputRef}
            type="file"
            accept=".json,application/json"
            id="import_userdata_input"
            style="display: none;"
            onChange={(e) => {
              const f = e.currentTarget.files?.[0] ?? null;
              setSelectedJsonFile(f);
            }}
          />

          <button
            type="button"
            class="mizuna-file-dropzone"
            onClick={() => jsonInputRef?.click()}
          >
            <i>folder_open</i>
            <span class="mizuna-file-name">
              {selectedJsonFile()
                ? selectedJsonFile()!.name
                : 'クリックして JSON ファイルを選択...'}
            </span>
          </button>

          <button
            id="import_userdata_input_button"
            type="submit"
            class="mizuna-btn mizuna-btn-tonal"
          >
            <i>upload</i>
            <span>インポート</span>
          </button>
        </form>
      </section>

      <Show when={accounts().length > 0}>
        <FloatingBackButton
          onClick={() => setCurrentView('accounts')}
          label="一覧へもどる"
        />
      </Show>
    </div>
  );
}
