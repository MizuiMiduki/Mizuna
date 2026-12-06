import { createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { getAccountPlatform } from '../db/database';
import { buildMiAuthUrl, checkServerExists } from '../services/misskeyApi';
import {
  fetchMastodonServerDirectory,
  fetchMisskeyServerDirectory,
  type DirectoryServerItem,
} from '../services/serverDirectory';
import { useApp } from '../store/appStore';
import { safeLocalStorage } from '../utils/storage';
import { FloatingBackButton } from './FloatingBackButton';
import { PlatformIcon } from './PlatformIcon';
import { animateViewEnter } from '../utils/animation';

const SUGGESTED_MISSKEY_SERVERS = [
  'misskey.io',
  'misskey.systems',
  'misskey.design',
  'nijimiss.moe',
  'sushi.ski',
];

const SUGGESTED_MASTODON_SERVERS = [
  'mastodon.social',
  'mstdn.jp',
  'pawoo.net',
  'fedibird.com',
];

export function AddAccountView() {
  const {
    accounts,
    setCurrentView,
    startBlueskyOAuth,
    startMastodonOAuth,
    importAccountsFromFile,
    showToast,
  } = useApp();
  const [selectedPlatform, setSelectedPlatform] = createSignal<'misskey' | 'bluesky' | 'mastodon'>('misskey');
  const [serverAddress, setServerAddress] = createSignal('');
  const [isCheckingServer, setIsCheckingServer] = createSignal(false);
  const [bskyOAuthHandle, setBskyOAuthHandle] = createSignal('');
  const [isStartingBskyOAuth, setIsStartingBskyOAuth] = createSignal(false);
  const [mastoHost, setMastoHost] = createSignal('');
  const [isStartingMastoOAuth, setIsStartingMastoOAuth] = createSignal(false);
  const [selectedJsonFile, setSelectedJsonFile] = createSignal<File | null>(null);
  const [isMisskeyDropdownOpen, setIsMisskeyDropdownOpen] = createSignal(false);
  const [isMastodonDropdownOpen, setIsMastodonDropdownOpen] = createSignal(false);
  const [misskeyDirItems, setMisskeyDirItems] = createSignal<DirectoryServerItem[]>([]);
  const [mastodonDirItems, setMastodonDirItems] = createSignal<DirectoryServerItem[]>([]);
  const [isLoadingMisskeyDir, setIsLoadingMisskeyDir] = createSignal(false);
  const [isLoadingMastodonDir, setIsLoadingMastodonDir] = createSignal(false);
  let hasFetchedMisskeyDir = false;
  let hasFetchedMastodonDir = false;

  let containerRef: HTMLDivElement | undefined;
  let jsonInputRef: HTMLInputElement | undefined;

  const ensureMisskeyDirectory = () => {
    if (hasFetchedMisskeyDir) return;
    hasFetchedMisskeyDir = true;
    setIsLoadingMisskeyDir(true);
    fetchMisskeyServerDirectory()
      .then((items) => setMisskeyDirItems(items))
      .catch(() => {
        // オフライン等の場合は組み込みプリセットのみ表示
      })
      .finally(() => setIsLoadingMisskeyDir(false));
  };

  const ensureMastodonDirectory = () => {
    if (hasFetchedMastodonDir) return;
    hasFetchedMastodonDir = true;
    setIsLoadingMastodonDir(true);
    fetchMastodonServerDirectory()
      .then((items) => setMastodonDirItems(items))
      .catch(() => {
        // オフライン等の場合は組み込みプリセットのみ表示
      })
      .finally(() => setIsLoadingMastodonDir(false));
  };

  const mergeServerOptions = (
    existingHosts: string[],
    presets: string[],
    directory: DirectoryServerItem[],
    query: string
  ): DirectoryServerItem[] => {
    const map = new Map<string, DirectoryServerItem>();
    for (const host of [...existingHosts, ...presets]) {
      const clean = host.trim().toLowerCase();
      if (clean && !map.has(clean)) map.set(clean, { host: clean });
    }
    for (const item of directory) {
      if (item.host && !map.has(item.host)) {
        map.set(item.host, item);
      } else if (item.host && item.name && map.has(item.host) && !map.get(item.host)?.name) {
        map.set(item.host, { ...map.get(item.host)!, name: item.name });
      }
    }
    const q = query.trim().toLowerCase();
    const all = Array.from(map.values());
    if (!q) return all;
    return all.filter(
      (item) =>
        item.host.includes(q) || (item.name && item.name.toLowerCase().includes(q))
    );
  };

  const misskeyServerOptions = createMemo(() => {
    const existing = accounts()
      .filter((acc) => getAccountPlatform(acc) === 'misskey' && acc.address)
      .map((acc) => acc.address);
    return mergeServerOptions(
      existing,
      SUGGESTED_MISSKEY_SERVERS,
      misskeyDirItems(),
      serverAddress()
    );
  });

  const mastodonServerOptions = createMemo(() => {
    const existing = accounts()
      .filter((acc) => getAccountPlatform(acc) === 'mastodon' && acc.address)
      .map((acc) => acc.address);
    return mergeServerOptions(
      existing,
      SUGGESTED_MASTODON_SERVERS,
      mastodonDirItems(),
      mastoHost()
    );
  });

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

  const handleMastodonOAuthSubmit = async (e?: Event) => {
    e?.preventDefault();
    if (isStartingMastoOAuth()) return;
    setIsStartingMastoOAuth(true);
    try {
      await startMastodonOAuth(mastoHost());
    } finally {
      setIsStartingMastoOAuth(false);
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
              無駄なタイムライン通信を省き、投稿だけに特化した超軽量SNSクライアント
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
          <button
            type="button"
            id="platform_tab_mastodon"
            role="tab"
            aria-selected={selectedPlatform() === 'mastodon' ? 'true' : 'false'}
            class={`mizuna-platform-tab ${selectedPlatform() === 'mastodon' ? 'is-active' : ''}`}
            onClick={() => setSelectedPlatform('mastodon')}
          >
            <PlatformIcon platform="mastodon" size={16} />
            <span>Mastodon</span>
          </button>
        </div>

        <Show when={selectedPlatform() === 'misskey'}>
          <form onSubmit={handleAddServerSubmit} class="mizuna-add-form">
          <div class="mizuna-server-combobox">
            <div class="mizuna-input-group">
              <span class="mizuna-input-prefix">https://</span>
              <input
                autocomplete="off"
                class="server_address mizuna-modern-input"
                placeholder="misskey.io"
                type="text"
                value={serverAddress()}
                onFocus={() => {
                  setIsMisskeyDropdownOpen(true);
                  ensureMisskeyDirectory();
                }}
                onBlur={() => {
                  setTimeout(() => setIsMisskeyDropdownOpen(false), 120);
                }}
                onInput={(e) => {
                  setServerAddress(e.currentTarget.value);
                  setIsMisskeyDropdownOpen(true);
                }}
              />
              <button
                type="button"
                class="mizuna-server-dropdown-btn"
                aria-label="Misskeyサーバー候補を表示"
                aria-expanded={isMisskeyDropdownOpen() ? 'true' : 'false'}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const next = !isMisskeyDropdownOpen();
                  setIsMisskeyDropdownOpen(next);
                  if (next) ensureMisskeyDirectory();
                }}
              >
                <i>{isMisskeyDropdownOpen() ? 'expand_less' : 'expand_more'}</i>
              </button>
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

            <Show when={isMisskeyDropdownOpen()}>
              <ul class="mizuna-server-dropdown" role="listbox" aria-label="Misskeyサーバー候補">
                <Show when={isLoadingMisskeyDir()}>
                  <li class="mizuna-server-dropdown-status">公式サーバー一覧を取得中...</li>
                </Show>
                <For each={misskeyServerOptions()}>
                  {(item) => (
                    <li role="option" aria-selected={serverAddress() === item.host ? 'true' : 'false'}>
                      <button
                        type="button"
                        class={`mizuna-server-dropdown-item ${serverAddress() === item.host ? 'is-active' : ''}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setServerAddress(item.host);
                          setIsMisskeyDropdownOpen(false);
                        }}
                      >
                        <span class="mizuna-server-dropdown-host">{item.host}</span>
                        <Show when={item.name}>
                          <span class="mizuna-server-dropdown-name">{item.name}</span>
                        </Show>
                      </button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </div>
        </form>
        </Show>

        <Show when={selectedPlatform() === 'bluesky'}>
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

        <Show when={selectedPlatform() === 'mastodon'}>
          <form onSubmit={handleMastodonOAuthSubmit} class="mizuna-add-form mizuna-bsky-form">
            <div class="mizuna-bsky-field">
              <label for="mastodon_instance_input" class="mizuna-bsky-label">
                サーバーアドレス
              </label>
              <div class="mizuna-server-combobox">
                <div class="mizuna-input-group">
                  <span class="mizuna-input-prefix">https://</span>
                  <input
                    id="mastodon_instance_input"
                    type="text"
                    autocomplete="off"
                    class="mizuna-modern-input"
                    placeholder="mastodon.social"
                    value={mastoHost()}
                    onFocus={() => {
                      setIsMastodonDropdownOpen(true);
                      ensureMastodonDirectory();
                    }}
                    onBlur={() => {
                      setTimeout(() => setIsMastodonDropdownOpen(false), 120);
                    }}
                    onInput={(e) => {
                      setMastoHost(e.currentTarget.value);
                      setIsMastodonDropdownOpen(true);
                    }}
                  />
                  <button
                    type="button"
                    class="mizuna-server-dropdown-btn"
                    aria-label="Mastodonサーバー候補を表示"
                    aria-expanded={isMastodonDropdownOpen() ? 'true' : 'false'}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      const next = !isMastodonDropdownOpen();
                      setIsMastodonDropdownOpen(next);
                      if (next) ensureMastodonDirectory();
                    }}
                  >
                    <i>{isMastodonDropdownOpen() ? 'expand_less' : 'expand_more'}</i>
                  </button>
                </div>

                <Show when={isMastodonDropdownOpen()}>
                  <ul class="mizuna-server-dropdown" role="listbox" aria-label="Mastodonサーバー候補">
                    <Show when={isLoadingMastodonDir()}>
                      <li class="mizuna-server-dropdown-status">公式サーバー一覧を取得中...</li>
                    </Show>
                    <For each={mastodonServerOptions()}>
                      {(item) => (
                        <li role="option" aria-selected={mastoHost() === item.host ? 'true' : 'false'}>
                          <button
                            type="button"
                            class={`mizuna-server-dropdown-item ${mastoHost() === item.host ? 'is-active' : ''}`}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              setMastoHost(item.host);
                              setIsMastodonDropdownOpen(false);
                            }}
                          >
                            <span class="mizuna-server-dropdown-host">{item.host}</span>
                          </button>
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
              </div>
            </div>

            <p class="mizuna-bsky-hint">
              Mastodon サーバーの認証画面へ移動し、OAuth2 で安全に連携します（Pleroma / Akkoma 等の互換サーバーにも対応）。
            </p>

            <button
              id="add_mastodon_oauth_button"
              type="submit"
              class="mizuna-btn mizuna-btn-primary"
              disabled={isStartingMastoOAuth()}
            >
              <Show
                when={!isStartingMastoOAuth()}
                fallback={
                  <>
                    <div class="mizuna-spinner small" />
                    <span>認証画面を準備中...</span>
                  </>
                }
              >
                <span>Mastodon で認証へ進む</span>
                <i>arrow_forward</i>
              </Show>
            </button>
          </form>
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
