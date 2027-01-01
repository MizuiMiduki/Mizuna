import { createEffect, createSignal, For, onSettled, Show, untrack } from 'solid-js';
import { useApp } from '../store/appStore';
import { SUPPORTED_LANGUAGES } from '../i18n';
import { applyCustomCss, sanitizeCustomCss } from '../utils/customCss';
import { clearAppCacheAndReload } from '../utils/cacheClear';
import { safeSessionStorage } from '../utils/storage';
import { animateViewEnter } from '../utils/animation';
import { PlatformIcon } from './PlatformIcon';
import { AccountAuthPanel } from './AccountAuthPanel';
import { DEFAULT_MIZUNA_SIGNATURE, resolveMizunaSignature } from '../db/database';

type SettingsCategory = 'menu' | 'post' | 'misskey' | 'media' | 'appearance' | 'data' | 'auth' | 'css';

const SETTINGS_CATEGORIES: Array<{
  id: Exclude<SettingsCategory, 'menu'>;
  icon: string;
  label: string;
  desc: string;
}> = [
  {
    id: 'post',
    icon: 'edit_note',
    label: '投稿設定',
    desc: '公開範囲の初期値、ハッシュタグ、(from Mizuna)',
  },
  {
    id: 'misskey',
    icon: 'misskey',
    label: 'Misskey 専用',
    desc: '公開範囲・連合設定、カスタム絵文字入力',
  },
  {
    id: 'media',
    icon: 'image',
    label: 'メディア・署名',
    desc: '画像・動画圧縮、自動署名、画像透かし',
  },
  {
    id: 'appearance',
    icon: 'palette',
    label: '外観・言語',
    desc: 'テーマカラー、ダークモード、表示サイズ、言語',
  },
  {
    id: 'data',
    icon: 'tune',
    label: 'データ管理',
    desc: '同期・バックアップ、キャッシュ削除',
  },
  {
    id: 'auth',
    icon: 'key',
    label: '認証管理',
    desc: 'アカウント別再認証、連携トークン管理',
  },
  {
    id: 'css',
    icon: 'code',
    label: 'カスタムCSS',
    desc: 'カスタムCSSの編集・適用（サポート対象外）',
  },
];

export function SettingsView() {
  const {
    currentUser,
    settings,
    updateSettings,
    updateAccountThemeColor,
    isSyncingAccounts,
    syncAllAccounts,
    exportAccounts,
    importAccountsFromFile,
    exportSettings,
    importSettingsFromFile,
    hasPendingUpdate,
    applyPendingUpdate,
    pushModalBackHandler,
    showToast,
    t,
  } = useApp();
  let panelRef: HTMLDivElement | undefined;
  let accountFileInputRef: HTMLInputElement | undefined;
  let settingFileInputRef: HTMLInputElement | undefined;

  const initialSettings = untrack(settings);
  const [customCssValue, setCustomCssValue] = createSignal(initialSettings.custom_css ?? '');
  const [cssWarnings, setCssWarnings] = createSignal<string[]>([]);
  const [isCssDirty, setIsCssDirty] = createSignal(false);
  const [signatureValue, setSignatureValue] = createSignal(initialSettings.signature_text ?? '');
  const [isSignatureDirty, setIsSignatureDirty] = createSignal(false);
  const [mizunaSigValue, setMizunaSigValue] = createSignal(
    initialSettings.note_end_mizuna_text ?? DEFAULT_MIZUNA_SIGNATURE
  );
  const [isMizunaSigDirty, setIsMizunaSigDirty] = createSignal(false);
  const [watermarkValue, setWatermarkValue] = createSignal(initialSettings.watermark_text ?? '');
  const [isWatermarkDirty, setIsWatermarkDirty] = createSignal(false);
  const [activeCategory, setActiveCategory] = createSignal<SettingsCategory>('menu');
  const [collapsedGroups, setCollapsedGroups] = createSignal<Record<string, boolean>>({});

  createEffect(
    () => [settings().signature_text, isSignatureDirty()] as const,
    ([sig, dirty]) => {
      if (!dirty) {
        setSignatureValue(sig ?? '');
      }
    }
  );

  createEffect(
    () => [settings().note_end_mizuna_text, isMizunaSigDirty()] as const,
    ([sig, dirty]) => {
      if (!dirty) {
        setMizunaSigValue(sig ?? DEFAULT_MIZUNA_SIGNATURE);
      }
    }
  );

  createEffect(
    () => [settings().watermark_text, isWatermarkDirty()] as const,
    ([wm, dirty]) => {
      if (!dirty) {
        setWatermarkValue(wm ?? '');
      }
    }
  );

  const defaultSignaturePlaceholder = () => {
    const user = currentUser();
    if (!user) return '@username@instance';
    return `@${user.username}@${user.address}`;
  };

  const defaultWatermarkPlaceholder = () => {
    const user = currentUser();
    if (!user) return '@username@instance';
    return `@${user.username}@${user.address}`;
  };

  createEffect(
    () => [settings().custom_css, isCssDirty()] as const,
    ([css, dirty]) => {
      // 外部から設定が更新された場合にシグナルと同期（編集中でない場合）
      if (!dirty) {
        setCustomCssValue(css ?? '');
      }
    }
  );

  const [isSavingCss, setIsSavingCss] = createSignal(false);
  const [isClearingCss, setIsClearingCss] = createSignal(false);

  const handleSaveCustomCss = async () => {
    if (isSavingCss()) return;
    setIsSavingCss(true);
    try {
      const raw = customCssValue();
      const { sanitizedCss, warnings } = sanitizeCustomCss(raw);
      setCssWarnings(warnings);
      applyCustomCss(sanitizedCss);
      await updateSettings({ custom_css: sanitizedCss });
      setCustomCssValue(sanitizedCss);
      setIsCssDirty(false);

      if (warnings.length > 0) {
        showToast(t('settings.custom_css_warning'), 'warning');
      } else {
        showToast(t('settings.custom_css_saved'), 'success');
      }
    } finally {
      setIsSavingCss(false);
    }
  };

  const handleClearCustomCss = async () => {
    if (isClearingCss()) return;
    setIsClearingCss(true);
    try {
      setCustomCssValue('');
      setCssWarnings([]);
      setIsCssDirty(false);
      applyCustomCss('');
      await updateSettings({ custom_css: '' });
      showToast(t('settings.custom_css_saved'), 'success');
    } finally {
      setIsClearingCss(false);
    }
  };

  onSettled(() => {
    animateViewEnter(panelRef);
  });

  const [isClearingCache, setIsClearingCache] = createSignal(false);
  const [searchQuery, setSearchQuery] = createSignal('');

  const matches = (...keywords: (string | undefined | null)[]) => {
    const q = searchQuery().trim().toLowerCase();
    if (!q) return true;
    return keywords.some((k) => k && k.toLowerCase().includes(q));
  };

  // 1. 投稿設定（共通）
  const showAppendMizuna = () =>
    matches(t('settings.group_post'), t('settings.append_mizuna'), 'from mizuna', 'ミズナ', '署名', 'signature');
  const showEnableHashtag = () => matches(t('settings.group_post'), t('settings.enable_hashtag'), t('settings.enable_hashtag_desc'), 'ハッシュタグ', 'タグ', 'hashtag', 'tag', '通信量');
  const showEnableMentionAutocomplete = () => matches(t('settings.group_post'), '@メンション候補の自動取得', 'メンション', 'mention', 'ユーザー検索', '通信量');
  const showGroupPost = () => showAppendMizuna() || showEnableHashtag() || showEnableMentionAutocomplete();

  // 1-b. Misskey専用設定
  const showPostVisibility = () => matches('Misskey専用設定', 'misskey', t('settings.default_visibility'), t('settings.visibility_public'), t('settings.visibility_home'), t('settings.visibility_followers'), '公開範囲', 'visibility');
  const showDefaultFederation = () => matches('Misskey専用設定', 'misskey', t('settings.default_federation'), t('settings.default_federation_desc'), '連合', 'ローカル', 'federation', 'local', 'localOnly');
  const showEnableCustomEmoji = () => matches('Misskey専用設定', 'misskey', t('settings.enable_custom_emoji'), t('settings.enable_custom_emoji_desc'), 'カスタム絵文字', '絵文字', 'emoji', 'custom emoji', '通信量');
  const showGroupMisskey = () => showPostVisibility() || showDefaultFederation() || showEnableCustomEmoji();

  // 2. 画像署名設定
  const showSignaturePos = () => matches(t('settings.group_signature'), t('settings.signature_auto_position'), t('settings.signature_auto_position_desc'), t('settings.signature_pos_none'), t('settings.signature_pos_bottom_right'), t('settings.signature_pos_bottom_left'), t('settings.signature_pos_top_right'), t('settings.signature_pos_top_left'), '署名', 'クレジット', 'signature', 'credit');
  const showSignatureText = () => matches(t('settings.group_signature'), t('settings.signature_setting'), t('settings.signature_setting_desc'), '署名文字', 'クレジット文字');
  const showGroupSignature = () => showSignaturePos() || showSignatureText();

  // 3. 画像透かし設定
  const showWatermarkEnabled = () => matches(t('settings.group_watermark'), t('settings.watermark_auto_enabled'), t('settings.watermark_auto_enabled_desc'), '画像透かし', '透かし', 'ウォーターマーク', 'watermark');
  const showWatermarkPattern = () => matches(t('settings.group_watermark'), t('settings.watermark_pattern_setting'), t('settings.watermark_pattern_diagonal'), t('settings.watermark_pattern_grid'), t('settings.watermark_pattern_center_huge'), 'パターン', 'pattern');
  const showWatermarkText = () => matches(t('settings.group_watermark'), t('settings.watermark_setting'), t('settings.watermark_setting_desc'), '透かし文字');
  const showWatermarkOpacity = () => matches(t('settings.group_watermark'), t('settings.watermark_opacity'), t('settings.watermark_opacity_desc'), '不透明度', 'opacity', '濃さ');
  const showGroupWatermark = () => showWatermarkEnabled() || showWatermarkPattern() || showWatermarkText() || showWatermarkOpacity();

  // 3-2. メディア圧縮設定
  const DEFAULT_COMPRESSION_RATE = 25;
  const DEFAULT_WATERMARK_OPACITY = 22;
  const showImageCompression = () =>
    matches('メディア圧縮', '画像圧縮', '自動圧縮', '圧縮オフ', '画質', 'WebP', '圧縮率', 'image', 'compression');
  const showVideoCompression = () =>
    matches('メディア圧縮', '動画圧縮', '自動圧縮', '圧縮オフ', '画質', 'MP4', 'WebM', '圧縮率', 'video', 'compression');
  const showGroupMediaCompression = () => showImageCompression() || showVideoCompression();

  const handleDetentSliderInput = (
    rawValue: number,
    prevValue: number,
    defaultValue: number,
    inputEl: HTMLInputElement,
    onUpdate: (val: number) => void
  ) => {
    const snapped = Math.abs(rawValue - defaultValue) <= 3 ? defaultValue : rawValue;
    if (snapped === defaultValue) {
      inputEl.value = String(defaultValue);
      if (prevValue !== defaultValue && typeof navigator !== 'undefined') {
        navigator.vibrate?.(8);
      }
    }
    onUpdate(snapped);
  };

  const renderDetentSlider = (opts: {
    id: string;
    icon: string;
    title: string;
    desc: string;
    min?: number;
    max?: number;
    defaultValue: number;
    leftLabel?: string;
    centerLabel?: string;
    rightLabel?: string;
    marginTop?: string;
    value: () => number;
    onChange: (val: number) => void;
  }) => {
    const min = opts.min ?? 10;
    const max = opts.max ?? 100;
    const defaultRatio = (opts.defaultValue - min) / (max - min);
    const tickLeft = `calc(${defaultRatio * 100}% + ${(0.5 - defaultRatio) * 18}px)`;
    const isDefault = () => opts.value() === opts.defaultValue;

    let touchGesture: {
      active: boolean;
      cancelled: boolean;
      startX: number;
      startY: number;
      initialValue: number;
    } | null = null;

    return (
      <div class="mizuna-setting-col" style={opts.marginTop ? { 'margin-top': opts.marginTop } : undefined}>
        <div class="mizuna-setting-info">
          <div class="mizuna-setting-title">
            <i aria-hidden="true">{opts.icon}</i>
            <span>{opts.title}</span>
          </div>
          <div class="mizuna-setting-desc">{opts.desc}</div>
        </div>
        <div class="mizuna-detent-slider-row">
          <div class="mizuna-detent-slider-wrap">
            <span
              class={`mizuna-detent-tick ${isDefault() ? 'is-snapped' : ''}`}
              style={{ left: tickLeft }}
              aria-hidden="true"
            />
            <input
              id={opts.id}
              type="range"
              min={min}
              max={max}
              step={1}
              value={opts.value()}
              aria-label={opts.title}
              onPointerDown={(e) => {
                if (e.pointerType === 'mouse') {
                  touchGesture = null;
                  return;
                }
                touchGesture = {
                  active: false,
                  cancelled: false,
                  startX: e.clientX,
                  startY: e.clientY,
                  initialValue: opts.value(),
                };
              }}
              onPointerMove={(e) => {
                if (!touchGesture || touchGesture.active || touchGesture.cancelled) return;
                const dx = Math.abs(e.clientX - touchGesture.startX);
                const dy = Math.abs(e.clientY - touchGesture.startY);
                if (dy >= 8 && dx <= dy * 1.5) {
                  touchGesture.cancelled = true;
                  e.currentTarget.value = String(touchGesture.initialValue);
                } else if (dx >= 10 && dx > dy * 1.5) {
                  touchGesture.active = true;
                }
              }}
              onPointerUp={(e) => {
                if (touchGesture && !touchGesture.active) {
                  e.currentTarget.value = String(touchGesture.initialValue);
                }
                touchGesture = null;
              }}
              onPointerCancel={(e) => {
                if (touchGesture) {
                  e.currentTarget.value = String(touchGesture.initialValue);
                  touchGesture = null;
                }
              }}
              onInput={(e) => {
                if (touchGesture && !touchGesture.active) {
                  e.currentTarget.value = String(touchGesture.initialValue);
                  return;
                }
                handleDetentSliderInput(
                  Number(e.currentTarget.value),
                  opts.value(),
                  opts.defaultValue,
                  e.currentTarget,
                  opts.onChange
                );
              }}
              class="mizuna-slider mizuna-detent-slider"
            />
          </div>
          <button
            type="button"
            class={`mizuna-detent-value-btn ${isDefault() ? 'is-default' : ''}`}
            title={`クリックで標準値 (${opts.defaultValue}%) に戻す`}
            onClick={() => opts.onChange(opts.defaultValue)}
          >
            {opts.value()}%
          </button>
        </div>
        <div class="mizuna-detent-scale-labels">
          <span>{opts.leftLabel ?? `${min}%`}</span>
          <span class={isDefault() ? 'is-default-label' : ''}>
            {opts.centerLabel ?? `標準 ${opts.defaultValue}%`}
          </span>
          <span>{opts.rightLabel ?? `${max}%`}</span>
        </div>
      </div>
    );
  };

  // 4. 外観・テーマ設定
  const showUiMode = () => matches(t('settings.group_appearance'), t('settings.ui_mode'), t('settings.ui_mode_desc'), t('settings.ui_mode_normal'), t('settings.ui_mode_large'), t('settings.ui_mode_medium'), t('settings.ui_mode_small'), t('settings.ui_mode_simple'), '表示サイズ', 'サイズ', 'scale', 'ui mode');
  const showColorMode = () => matches(t('settings.group_appearance'), t('settings.color_mode'), t('settings.color_light'), t('settings.color_auto'), t('settings.color_dark'), 'ダークモード', 'dark mode', 'ライト', 'ダーク', 'テーマ', 'theme');
  const showPickTheme = () => matches(t('settings.group_appearance'), t('settings.pick_theme_color'), 'テーマカラー', 'theme color', '抽出');
  const showColorVision = () => matches(t('settings.group_appearance'), '色覚サポート', '表示プリセット', '色覚', '色盲', 'カラーユニバーサル', 'ハイコントラスト', '赤・緑', '青・黄', 'color vision', 'accessibility', 'contrast');
  const showHideAvatar = () => matches(t('settings.group_appearance'), t('settings.hide_avatar'), 'アイコン', 'アバター', 'avatar');
  const showGroupAppearance = () => showUiMode() || showColorMode() || showPickTheme() || showHideAvatar();

  // 5. 言語設定
  const showLanguage = () =>
    matches(
      t('settings.group_language'),
      t('settings.language'),
      t('settings.language_desc'),
      '言語',
      'language',
      '日本語',
      'English',
      'Русский',
      '한국어',
      '简体中文',
      '繁體中文',
      'Deutsch',
      'Français',
      'Español',
      'Português (Brasil)',
      'russian',
      'korean',
      'chinese',
      'traditional chinese',
      'german',
      'french',
      'spanish',
      'portuguese'
    );
  const showGroupLanguage = () => showLanguage();

  // 6. アカウント同期・バックアップ設定
  const showSyncAll = () => matches(t('settings.group_sync_backup'), t('settings.sync_all'), t('settings.sync_all_desc'), t('settings.sync_button'), '同期', 'sync');
  const showExport = () => matches(t('settings.group_sync_backup'), t('settings.export_data'), t('settings.export_button'), 'エクスポート', 'export', 'バックアップ', 'backup');
  const showImportAccounts = () => matches(t('settings.group_sync_backup'), 'アカウントデータのインポート', t('settings.import_button'), 'インポート', 'import', '復元', 'アカウント', 'account');
  const showExportSettings = () => matches(t('settings.group_sync_backup'), t('settings.export_settings'), t('settings.export_settings_desc'), t('settings.export_button'), 'エクスポート', 'export', 'バックアップ', 'backup', '設定');
  const showImportSettings = () => matches(t('settings.group_sync_backup'), t('settings.import_settings'), t('settings.import_settings_desc'), t('settings.import_button'), 'インポート', 'import', '復元', '設定');
  const showGroupSyncBackup = () => showSyncAll() || showExport() || showImportAccounts() || showExportSettings() || showImportSettings();

  // 7. その他（更新・キャッシュ設定）
  const showPendingUpdate = () => hasPendingUpdate() && matches(t('settings.group_other'), t('update.pending_title'), t('update.pending_desc'), 'アップデート', '更新', 'update', 'その他', 'other');
  const showClearCache = () => matches(t('settings.group_other'), t('settings.clear_cache'), t('settings.clear_cache_desc'), t('settings.reload_button'), 'キャッシュ', 'cache', 'クリア', 'clear', 'その他', 'other');
  const showGroupOther = () => showPendingUpdate() || showClearCache();

  // 8. カスタムCSS
  const showCustomCss = () => matches(t('settings.group_custom_css'), t('settings.custom_css'), t('settings.custom_css_desc'), 'カスタムcss', 'custom css', 'スタイル', 'style');
  const showGroupCustomCss = () => showCustomCss();

  // 9. 認証管理
  const showAuthManager = () => matches('認証管理', '認証情報', '再認証', 'トークン', '連携アプリ', 'auth', 'token', 'reauth');

  const hasAnyMatch = () =>
    showGroupPost() ||
    showGroupMisskey() ||
    showGroupSignature() ||
    showGroupWatermark() ||
    showGroupAppearance() ||
    showGroupLanguage() ||
    showGroupSyncBackup() ||
    showGroupOther() ||
    showGroupCustomCss() ||
    showAuthManager();

  const isSearching = () => searchQuery().trim().length > 0;
  const isShowingMenu = () => !isSearching() && activeCategory() === 'menu';
  const currentCategoryMeta = () =>
    SETTINGS_CATEGORIES.find((c) => c.id === activeCategory()) ?? null;
  const isCategoryVisible = (category: Exclude<SettingsCategory, 'menu'>) =>
    isSearching() || activeCategory() === category;
  const isGroupExpanded = (groupKey: string) =>
    isSearching() || activeCategory() !== 'menu' || !collapsedGroups()[groupKey];
  const toggleGroup = (groupKey: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupKey]: !prev[groupKey] }));
  };

  createEffect(
    () => !isSearching() && activeCategory() !== 'menu',
    (inSubcategory) => {
      if (!inSubcategory) return;
      return pushModalBackHandler(() => {
        setActiveCategory('menu');
      });
    }
  );

  const renderGroupHeader = (
    groupKey: string,
    icon: string,
    label: string,
    isWarning = false
  ) => {
    const expanded = () => isGroupExpanded(groupKey);
    const showChevron = () => false;
    return (
      <button
        type="button"
        class={`mizuna-group-header ${isWarning ? 'is-warning' : ''} ${expanded() ? 'is-expanded' : 'is-collapsed'}`}
        onClick={() => {
          if (showChevron()) toggleGroup(groupKey);
        }}
        aria-expanded={expanded() ? 'true' : 'false'}
      >
        <span class="mizuna-group-header-left">
          <span class="mizuna-group-icon" aria-hidden="true">
            <Show when={icon === 'misskey'} fallback={<i>{icon}</i>}>
              <PlatformIcon platform="misskey" size={16} />
            </Show>
          </span>
          <span class="mizuna-group-label">{label}</span>
        </span>
        <Show when={showChevron()}>
          <i class={`mizuna-group-chevron ${expanded() ? 'is-open' : ''}`} aria-hidden="true">
            expand_more
          </i>
        </Show>
      </button>
    );
  };

  const handleAccountFileChange = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file) {
      await importAccountsFromFile(file);
      input.value = '';
    }
  };

  const handleSettingFileChange = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file) {
      await importSettingsFromFile(file);
      input.value = '';
    }
  };

  const handleClearCache = async () => {
    if (isClearingCache()) return;
    setIsClearingCache(true);
    await clearAppCacheAndReload();
  };

  return (
    <div ref={panelRef} class="mizuna-settings-view">
      <div class="mizuna-section-header">
        <div>
          <h2 class="mizuna-section-title">{t('settings.title')}</h2>
        </div>
      </div>

      <div class="mizuna-settings-toolbar">
        <div class="mizuna-settings-search-wrap">
          <div class="mizuna-gdrive-search-pill">
            <i class="mizuna-gdrive-search-icon" aria-hidden="true">search</i>
            <input
              type="text"
              id="settings_search_input"
              class="mizuna-gdrive-search-input"
              value={searchQuery()}
              onInput={(e) => setSearchQuery(e.currentTarget.value)}
              placeholder={t('settings.search_placeholder') || '設定を検索...'}
              aria-label={t('settings.search_placeholder') || '設定を検索'}
            />
            <Show when={searchQuery().trim().length > 0}>
              <button
                type="button"
                class="mizuna-gdrive-icon-circle"
                onClick={() => setSearchQuery('')}
                title={t('settings.search_clear') || 'クリア'}
                aria-label={t('settings.search_clear') || 'クリア'}
              >
                <i>close</i>
              </button>
            </Show>
          </div>
        </div>

        <Show when={!isSearching() && activeCategory() !== 'menu'}>
          <div class="mizuna-settings-subnav">
            <button
              type="button"
              id="settings_back_to_menu_btn"
              class="mizuna-settings-back-btn"
              onClick={() => setActiveCategory('menu')}
            >
              <i aria-hidden="true">arrow_back</i>
              <span>{t('settings.top_label')}</span>
            </button>
            <span class="mizuna-settings-subnav-title">{currentCategoryMeta()?.label}</span>
          </div>
        </Show>
      </div>

      <Show
        when={!isShowingMenu()}
        fallback={
          <div class="mizuna-settings-menu-list" role="navigation" aria-label="設定カテゴリ">
            <For each={SETTINGS_CATEGORIES}>
              {(cat) => (
                <button
                  type="button"
                  id={`settings_menu_btn_${cat.id}`}
                  class="mizuna-settings-menu-item"
                  onClick={() => setActiveCategory(cat.id)}
                >
                  <span class="mizuna-settings-menu-icon" aria-hidden="true">
                    <Show when={cat.icon === 'misskey'} fallback={<i>{cat.icon}</i>}>
                      <PlatformIcon platform="misskey" size={20} />
                    </Show>
                  </span>
                  <span class="mizuna-settings-menu-body">
                    <span class="mizuna-settings-menu-title">{cat.label}</span>
                    <span class="mizuna-settings-menu-desc">{cat.desc}</span>
                  </span>
                  <i class="mizuna-settings-menu-arrow" aria-hidden="true">
                    chevron_right
                  </i>
                </button>
              )}
            </For>
          </div>
        }
      >
        <div class="mizuna-settings-panel">
        <div class="cp_tabpanel tab1" id="first_tab">
          {/* 認証管理セクション */}
          <Show when={isCategoryVisible('auth') && showAuthManager()}>
            <AccountAuthPanel />
          </Show>

          {/* 該当なし空状態 */}
          <Show when={!hasAnyMatch()}>
            <div class="mizuna-settings-empty">
              <i class="mizuna-empty-icon">search_off</i>
              <div class="mizuna-empty-title">{t('settings.search_no_results') || '一致する設定が見つかりません'}</div>
              <button
                type="button"
                class="mizuna-btn mizuna-btn-outline"
                onClick={() => setSearchQuery('')}
              >
                <i>refresh</i>
                <span>{t('settings.search_clear') || '検索をクリア'}</span>
              </button>
            </div>
          </Show>

          {/* 投稿設定グループ（共通） */}
          <Show when={isCategoryVisible('post') && showGroupPost()}>
            <div class="mizuna-setting-group">
              {renderGroupHeader('post', 'edit_note', t('settings.group_post'))}

              <Show when={isGroupExpanded('post')}>
                <div class="mizuna-setting-card">
                {/* (from Mizuna) 付与 */}
                <Show when={showAppendMizuna()}>
                  <div class="mizuna-setting-row">
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title"><i aria-hidden="true">auto_awesome</i><span>{t('settings.append_mizuna')}</span></div>
                    </div>
                    <div class="mizuna-seg-pills">
                      <button
                        type="button"
                        id="is_note_end_mizuna_false"
                        class={`mizuna-seg-pill ${
                          !settings().is_note_end_mizuna ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ is_note_end_mizuna: false })}
                      >
                        <span>OFF</span>
                      </button>
                      <button
                        type="button"
                        id="is_note_end_mizuna_true"
                        class={`mizuna-seg-pill ${
                          settings().is_note_end_mizuna ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ is_note_end_mizuna: true })}
                      >
                        <span>ON</span>
                      </button>
                    </div>
                  </div>

                  <div class="mizuna-setting-col" style={{ 'margin-top': '12px' }}>
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title">
                        <i aria-hidden="true">edit</i>
                        <span>投稿末尾の署名テキスト</span>
                      </div>
                      <div class="mizuna-setting-desc">
                        投稿末尾に付与するテキストを変更できます（空欄時は {DEFAULT_MIZUNA_SIGNATURE} が使用されます）。
                      </div>
                    </div>
                    <div class="mizuna-watermark-input-wrap">
                      <input
                        type="text"
                        id="settings_mizuna_signature_input"
                        class="mizuna-watermark-input"
                        maxlength={64}
                        value={mizunaSigValue()}
                        placeholder={DEFAULT_MIZUNA_SIGNATURE}
                        onInput={(e) => {
                          const nextVal = e.currentTarget.value;
                          setIsMizunaSigDirty(true);
                          setMizunaSigValue(nextVal);
                          void updateSettings({ note_end_mizuna_text: nextVal });
                        }}
                        onBlur={async () => {
                          const resolved = resolveMizunaSignature(mizunaSigValue());
                          setMizunaSigValue(resolved);
                          setIsMizunaSigDirty(false);
                          await updateSettings({ note_end_mizuna_text: resolved });
                        }}
                      />
                      <button
                        type="button"
                        id="settings_mizuna_signature_reset_btn"
                        class="mizuna-btn mizuna-btn-tonal mizuna-watermark-clear-btn"
                        disabled={resolveMizunaSignature(mizunaSigValue()) === DEFAULT_MIZUNA_SIGNATURE}
                        title="初期設定（(from Mizuna)）に戻す"
                        onClick={async () => {
                          setMizunaSigValue(DEFAULT_MIZUNA_SIGNATURE);
                          setIsMizunaSigDirty(false);
                          await updateSettings({ note_end_mizuna_text: DEFAULT_MIZUNA_SIGNATURE });
                          showToast('署名を初期設定に戻しました', 'info');
                        }}
                      >
                        <i>restart_alt</i>
                        <span>{t('settings.reset_default')}</span>
                      </button>
                    </div>
                  </div>
                </Show>

                {/* ハッシュタグ候補の自動取得 */}
                <Show when={showEnableHashtag()}>
                  <div class="mizuna-setting-row" id="setting_enable_hashtag">
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title"><i aria-hidden="true">tag</i><span>{t('settings.enable_hashtag')}</span></div>
                      <div class="mizuna-setting-desc">{t('settings.enable_hashtag_desc')}</div>
                    </div>
                    <div class="mizuna-seg-pills">
                      <button
                        type="button"
                        id="is_enable_hashtag_false"
                        class={`mizuna-seg-pill ${
                          !settings().is_enable_hashtag ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ is_enable_hashtag: false })}
                      >
                        <span>OFF</span>
                      </button>
                      <button
                        type="button"
                        id="is_enable_hashtag_true"
                        class={`mizuna-seg-pill ${
                          settings().is_enable_hashtag ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ is_enable_hashtag: true })}
                      >
                        <span>ON</span>
                      </button>
                    </div>
                  </div>
                </Show>

                {/* @メンション候補の自動取得 */}
                <Show when={showEnableMentionAutocomplete()}>
                  <div class="mizuna-setting-row" id="setting_enable_mention_autocomplete">
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title"><i aria-hidden="true">alternate_email</i><span>{t('settings.enable_mention_autocomplete')}</span></div>
                      <div class="mizuna-setting-desc">{t('settings.enable_mention_autocomplete_desc')}</div>
                    </div>
                    <div class="mizuna-seg-pills">
                      <button
                        type="button"
                        id="is_enable_mention_autocomplete_false"
                        class={`mizuna-seg-pill ${
                          !settings().is_enable_mention_autocomplete ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ is_enable_mention_autocomplete: false })}
                      >
                        <span>OFF</span>
                      </button>
                      <button
                        type="button"
                        id="is_enable_mention_autocomplete_true"
                        class={`mizuna-seg-pill ${
                          settings().is_enable_mention_autocomplete ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ is_enable_mention_autocomplete: true })}
                      >
                        <span>ON</span>
                      </button>
                    </div>
                  </div>
                </Show>
                </div>
              </Show>
            </div>
          </Show>

          {/* Misskey専用設定グループ */}
          <Show when={isCategoryVisible('misskey') && showGroupMisskey()}>
            <div class="mizuna-setting-group">
              {renderGroupHeader('misskey', 'misskey', 'Misskey専用設定')}

              <Show when={isGroupExpanded('misskey')}>
                <div class="mizuna-setting-card">
                {/* デフォルト投稿範囲 */}
                <Show when={showPostVisibility()}>
                  <div class="mizuna-setting-row">
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title"><i aria-hidden="true">public</i><span>{t('settings.default_visibility')}</span></div>
                    </div>
                    <div class="mizuna-seg-pills">
                      <button
                        type="button"
                        id="visibility_public"
                        class={`mizuna-seg-pill ${
                          settings().default_visibility === 1 ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ default_visibility: 1 })}
                      >
                        <i>public</i>
                        <span>{t('settings.visibility_public')}</span>
                      </button>
                      <button
                        type="button"
                        id="visibility_home"
                        class={`mizuna-seg-pill ${
                          settings().default_visibility === 2 ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ default_visibility: 2 })}
                      >
                        <i>home</i>
                        <span>{t('settings.visibility_home')}</span>
                      </button>
                      <button
                        type="button"
                        id="visibility_followers"
                        class={`mizuna-seg-pill ${
                          settings().default_visibility === 3 ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ default_visibility: 3 })}
                      >
                        <i>lock</i>
                        <span>{t('settings.visibility_followers')}</span>
                      </button>
                    </div>
                  </div>
                </Show>

                {/* デフォルトの連合機能 */}
                <Show when={showDefaultFederation()}>
                  <div class="mizuna-setting-row">
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title"><i aria-hidden="true">hub</i><span>{t('settings.default_federation')}</span></div>
                      <div class="mizuna-setting-desc">{t('settings.default_federation_desc')}</div>
                    </div>
                    <div class="mizuna-seg-pills">
                      <button
                        type="button"
                        id="default_federation_false"
                        class={`mizuna-seg-pill ${
                          settings().default_local_only ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ default_local_only: true })}
                      >
                        <span>OFF</span>
                      </button>
                      <button
                        type="button"
                        id="default_federation_true"
                        class={`mizuna-seg-pill ${
                          !settings().default_local_only ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ default_local_only: false })}
                      >
                        <span>ON</span>
                      </button>
                    </div>
                  </div>
                </Show>

                {/* カスタム絵文字の入力 */}
                <Show when={showEnableCustomEmoji()}>
                  <div class="mizuna-setting-row" id="setting_enable_custom_emoji">
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title"><i aria-hidden="true">add_reaction</i><span>{t('settings.enable_custom_emoji')}</span></div>
                      <div class="mizuna-setting-desc">{t('settings.enable_custom_emoji_desc')}</div>
                    </div>
                    <div class="mizuna-seg-pills">
                      <button
                        type="button"
                        id="is_enable_custom_emoji_false"
                        class={`mizuna-seg-pill ${
                          !settings().is_enable_custom_emoji ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ is_enable_custom_emoji: false })}
                      >
                        <span>OFF</span>
                      </button>
                      <button
                        type="button"
                        id="is_enable_custom_emoji_true"
                        class={`mizuna-seg-pill ${
                          settings().is_enable_custom_emoji ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ is_enable_custom_emoji: true })}
                      >
                        <span>ON</span>
                      </button>
                    </div>
                  </div>
                </Show>
                </div>
              </Show>
            </div>
          </Show>

          {/* 画像署名（クレジット）設定グループ */}
          <Show when={isCategoryVisible('media') && showGroupSignature()}>
            <div class="mizuna-setting-group">
              {renderGroupHeader('signature', 'draw', t('settings.group_signature'))}

              <Show when={isGroupExpanded('signature')}>
                <div class="mizuna-setting-card">
                {/* 画像への署名（クレジット）付与 */}
                <Show when={showSignaturePos()}>
                  <div class="mizuna-setting-row">
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title"><i aria-hidden="true">draw</i><span>{t('settings.signature_auto_position')}</span></div>
                      <div class="mizuna-setting-desc">{t('settings.signature_auto_position_desc')}</div>
                    </div>
                    <div class="mizuna-seg-pills mizuna-seg-pills-wrap">
                      <button
                        type="button"
                        class={`mizuna-seg-pill ${(settings().signature_position ?? 'none') === 'none' ? 'is-active' : ''}`}
                        onClick={() => updateSettings({ signature_position: 'none' })}
                      >
                        <span>{t('settings.signature_pos_none')}</span>
                      </button>
                      <button
                        type="button"
                        class={`mizuna-seg-pill ${settings().signature_position === 'bottom-right' ? 'is-active' : ''}`}
                        onClick={() => updateSettings({ signature_position: 'bottom-right' })}
                      >
                        <span>{t('settings.signature_pos_bottom_right')}</span>
                      </button>
                      <button
                        type="button"
                        class={`mizuna-seg-pill ${settings().signature_position === 'bottom-left' ? 'is-active' : ''}`}
                        onClick={() => updateSettings({ signature_position: 'bottom-left' })}
                      >
                        <span>{t('settings.signature_pos_bottom_left')}</span>
                      </button>
                      <button
                        type="button"
                        class={`mizuna-seg-pill ${settings().signature_position === 'top-right' ? 'is-active' : ''}`}
                        onClick={() => updateSettings({ signature_position: 'top-right' })}
                      >
                        <span>{t('settings.signature_pos_top_right')}</span>
                      </button>
                      <button
                        type="button"
                        class={`mizuna-seg-pill ${settings().signature_position === 'top-left' ? 'is-active' : ''}`}
                        onClick={() => updateSettings({ signature_position: 'top-left' })}
                      >
                        <span>{t('settings.signature_pos_top_left')}</span>
                      </button>
                    </div>
                  </div>
                </Show>

                {/* 画像の署名文字 */}
                <Show when={showSignatureText()}>
                  <div class="mizuna-setting-col" style={{ "margin-top": "12px" }}>
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title"><i aria-hidden="true">edit_note</i><span>{t('settings.signature_setting')}</span></div>
                      <div class="mizuna-setting-desc">{t('settings.signature_setting_desc')}</div>
                    </div>
                    <div class="mizuna-watermark-input-wrap">
                      <input
                        type="text"
                        id="settings_signature_text"
                        class="mizuna-watermark-input"
                        value={signatureValue()}
                        placeholder={defaultSignaturePlaceholder()}
                        onInput={(e) => {
                          setIsSignatureDirty(true);
                          setSignatureValue(e.currentTarget.value);
                        }}
                        onBlur={async () => {
                          setIsSignatureDirty(false);
                          await updateSettings({ signature_text: signatureValue().trim() });
                        }}
                      />
                      <Show when={signatureValue()}>
                        <button
                          type="button"
                          class="mizuna-btn mizuna-btn-tonal mizuna-watermark-clear-btn"
                          title="リセット (デフォルトに戻す)"
                          onClick={async () => {
                            setSignatureValue('');
                            setIsSignatureDirty(false);
                            await updateSettings({ signature_text: '' });
                          }}
                        >
                          <i>clear</i>
                          <span>{t('settings.reset')}</span>
                        </button>
                      </Show>
                    </div>
                  </div>
                </Show>
                </div>
              </Show>
            </div>
          </Show>

          {/* 画像透かし設定グループ */}
          <Show when={isCategoryVisible('media') && showGroupWatermark()}>
            <div class="mizuna-setting-group">
              {renderGroupHeader('watermark', 'branding_watermark', t('settings.group_watermark'))}

              <Show when={isGroupExpanded('watermark')}>
                <div class="mizuna-setting-card">
                {/* 画像透かしの自動付与 (ON/OFF) */}
                <Show when={showWatermarkEnabled()}>
                  <div class="mizuna-setting-row">
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title"><i aria-hidden="true">branding_watermark</i><span>{t('settings.watermark_auto_enabled')}</span></div>
                      <div class="mizuna-setting-desc">{t('settings.watermark_auto_enabled_desc')}</div>
                    </div>
                    <div class="mizuna-seg-pills">
                      <button
                        type="button"
                        class={`mizuna-seg-pill ${!settings().watermark_enabled ? 'is-active' : ''}`}
                        onClick={() => updateSettings({ watermark_enabled: false })}
                      >
                        <span>OFF</span>
                      </button>
                      <button
                        type="button"
                        class={`mizuna-seg-pill ${settings().watermark_enabled ? 'is-active' : ''}`}
                        onClick={() => updateSettings({ watermark_enabled: true })}
                      >
                        <span>ON</span>
                      </button>
                    </div>
                  </div>
                </Show>

                {/* 画像透かしパターン */}
                <Show when={showWatermarkPattern()}>
                  <div class="mizuna-setting-row" style={{ "margin-top": "12px" }}>
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title"><i aria-hidden="true">grid_on</i><span>{t('settings.watermark_pattern_setting')}</span></div>
                    </div>
                    <div class="mizuna-seg-pills">
                      <button
                        type="button"
                        class={`mizuna-seg-pill ${(settings().watermark_pattern ?? 'diagonal') === 'diagonal' ? 'is-active' : ''}`}
                        onClick={() => updateSettings({ watermark_pattern: 'diagonal' })}
                      >
                        <span>{t('settings.watermark_pattern_diagonal')}</span>
                      </button>
                      <button
                        type="button"
                        class={`mizuna-seg-pill ${settings().watermark_pattern === 'grid' ? 'is-active' : ''}`}
                        onClick={() => updateSettings({ watermark_pattern: 'grid' })}
                      >
                        <span>{t('settings.watermark_pattern_grid')}</span>
                      </button>
                      <button
                        type="button"
                        class={`mizuna-seg-pill ${settings().watermark_pattern === 'center-huge' ? 'is-active' : ''}`}
                        onClick={() => updateSettings({ watermark_pattern: 'center-huge' })}
                      >
                        <span>{t('settings.watermark_pattern_center_huge')}</span>
                      </button>
                    </div>
                  </div>
                </Show>

                {/* 画像透かし文字 */}
                <Show when={showWatermarkText()}>
                  <div class="mizuna-setting-col" style={{ "margin-top": "12px" }}>
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title"><i aria-hidden="true">water_drop</i><span>{t('settings.watermark_setting')}</span></div>
                      <div class="mizuna-setting-desc">{t('settings.watermark_setting_desc')}</div>
                    </div>
                    <div class="mizuna-watermark-input-wrap">
                      <input
                        type="text"
                        id="settings_watermark_text"
                        class="mizuna-watermark-input"
                        value={watermarkValue()}
                        placeholder={defaultWatermarkPlaceholder()}
                        onInput={(e) => {
                          setIsWatermarkDirty(true);
                          setWatermarkValue(e.currentTarget.value);
                        }}
                        onBlur={async () => {
                          setIsWatermarkDirty(false);
                          await updateSettings({ watermark_text: watermarkValue().trim() });
                        }}
                      />
                      <Show when={watermarkValue()}>
                        <button
                          type="button"
                          class="mizuna-btn mizuna-btn-tonal mizuna-watermark-clear-btn"
                          title="リセット (デフォルトに戻す)"
                          onClick={async () => {
                            setWatermarkValue('');
                            setIsWatermarkDirty(false);
                            await updateSettings({ watermark_text: '' });
                          }}
                        >
                          <i>clear</i>
                          <span>{t('settings.reset')}</span>
                        </button>
                      </Show>
                    </div>
                  </div>
                </Show>

                {/* 画像透かし不透明度 */}
                <Show when={showWatermarkOpacity()}>
                  {renderDetentSlider({
                    id: 'watermark_opacity_slider',
                    icon: 'opacity',
                    title: t('settings.watermark_opacity'),
                    desc: t('settings.watermark_opacity_desc'),
                    min: 1,
                    max: 100,
                    defaultValue: DEFAULT_WATERMARK_OPACITY,
                    leftLabel: '薄い (1%)',
                    centerLabel: `標準 ${DEFAULT_WATERMARK_OPACITY}%`,
                    rightLabel: '濃い (100%)',
                    marginTop: '12px',
                    value: () => settings().watermark_opacity ?? DEFAULT_WATERMARK_OPACITY,
                    onChange: (val) => updateSettings({ watermark_opacity: val }),
                  })}
                </Show>
                </div>
              </Show>
            </div>
          </Show>

          {/* メディア圧縮設定グループ */}
          <Show when={isCategoryVisible('media') && showGroupMediaCompression()}>
            <div class="mizuna-setting-group">
              {renderGroupHeader('compression', 'compress', 'メディア圧縮')}

              <Show when={isGroupExpanded('compression')}>
                <div class="mizuna-setting-card">
                  <Show when={showImageCompression()}>
                    <div class="mizuna-setting-row">
                      <div class="mizuna-setting-info">
                        <div class="mizuna-setting-title">
                          <i aria-hidden="true">image</i>
                          <span>{t('settings.image_auto_compress')}</span>
                        </div>
                        <div class="mizuna-setting-desc">
                          アップロード前に画像をWebPへ変換して容量を削減します
                        </div>
                      </div>
                      <div class="mizuna-seg-pills">
                        <button
                          type="button"
                          class={`mizuna-seg-pill ${
                            settings().image_compression_enabled === false ? 'is-active' : ''
                          }`}
                          onClick={() => updateSettings({ image_compression_enabled: false })}
                        >
                          <i>block</i>
                          <span>オフ</span>
                        </button>
                        <button
                          type="button"
                          class={`mizuna-seg-pill ${
                            settings().image_compression_enabled !== false ? 'is-active' : ''
                          }`}
                          onClick={() => updateSettings({ image_compression_enabled: true })}
                        >
                          <i>check</i>
                          <span>有効</span>
                        </button>
                      </div>
                    </div>
                    <Show when={settings().image_compression_enabled !== false}>
                      {renderDetentSlider({
                        id: 'image_compression_rate_slider',
                        icon: 'tune',
                        title: '画像の圧縮率',
                        desc: 'WebP変換時の圧縮率を指定します（高いほど容量が軽くなり、画質は下がります）',
                        min: 0,
                        max: 90,
                        defaultValue: DEFAULT_COMPRESSION_RATE,
                        leftLabel: '高画質（0%）',
                        centerLabel: `標準 ${DEFAULT_COMPRESSION_RATE}%`,
                        rightLabel: '軽量（90%）',
                        marginTop: '12px',
                        value: () => settings().image_compression_rate ?? DEFAULT_COMPRESSION_RATE,
                        onChange: (val) => updateSettings({ image_compression_rate: val }),
                      })}
                    </Show>
                  </Show>
                  <Show when={showImageCompression() && showVideoCompression()}>
                    <div class="mizuna-setting-divider" />
                  </Show>
                  <Show when={showVideoCompression()}>
                    <div class="mizuna-setting-row">
                      <div class="mizuna-setting-info">
                        <div class="mizuna-setting-title">
                          <i aria-hidden="true">movie</i>
                          <span>{t('settings.video_auto_compress')}</span>
                        </div>
                        <div class="mizuna-setting-desc">
                          アップロード前に動画を再圧縮して容量を削減します
                        </div>
                      </div>
                      <div class="mizuna-seg-pills">
                        <button
                          type="button"
                          class={`mizuna-seg-pill ${
                            settings().video_compression_enabled === false ? 'is-active' : ''
                          }`}
                          onClick={() => updateSettings({ video_compression_enabled: false })}
                        >
                          <i>block</i>
                          <span>オフ</span>
                        </button>
                        <button
                          type="button"
                          class={`mizuna-seg-pill ${
                            settings().video_compression_enabled !== false ? 'is-active' : ''
                          }`}
                          onClick={() => updateSettings({ video_compression_enabled: true })}
                        >
                          <i>check</i>
                          <span>有効</span>
                        </button>
                      </div>
                    </div>
                    <Show when={settings().video_compression_enabled !== false}>
                      {renderDetentSlider({
                        id: 'video_compression_rate_slider',
                        icon: 'tune',
                        title: '動画の圧縮率',
                        desc: 'アップロード前の動画再圧縮の圧縮率を指定します（高いほど容量が軽くなり、画質は下がります）',
                        min: 0,
                        max: 90,
                        defaultValue: DEFAULT_COMPRESSION_RATE,
                        leftLabel: '高画質（0%）',
                        centerLabel: `標準 ${DEFAULT_COMPRESSION_RATE}%`,
                        rightLabel: '軽量（90%）',
                        marginTop: '12px',
                        value: () => settings().video_compression_rate ?? DEFAULT_COMPRESSION_RATE,
                        onChange: (val) => updateSettings({ video_compression_rate: val }),
                      })}
                    </Show>
                  </Show>
                </div>
              </Show>
            </div>
          </Show>

          {/* 外観・テーマ設定グループ */}
          <Show when={isCategoryVisible('appearance') && showGroupAppearance()}>
            <div class="mizuna-setting-group">
              {renderGroupHeader('appearance', 'palette', t('settings.group_appearance'))}

              <Show when={isGroupExpanded('appearance')}>
                <div class="mizuna-setting-card">
                {/* 表示サイズ (通常 / 大 / 中 / 小 / シンプル) */}
                <Show when={showUiMode()}>
                  <div class="mizuna-setting-row">
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title"><i aria-hidden="true">dashboard_customize</i><span>{t('settings.ui_mode')}</span></div>
                      <div class="mizuna-setting-desc">{t('settings.ui_mode_desc')}</div>
                    </div>
                    <div class="mizuna-seg-pills mizuna-seg-pills-wrap">
                      <button
                        type="button"
                        id="ui_mode_normal"
                        class={`mizuna-seg-pill ${
                          (settings().ui_mode ?? 1) === 1 ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ ui_mode: 1 })}
                      >
                        <i>aspect_ratio</i>
                        <span>{t('settings.ui_mode_normal')}</span>
                      </button>
                      <button
                        type="button"
                        id="ui_mode_large"
                        class={`mizuna-seg-pill ${
                          settings().ui_mode === 3 ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ ui_mode: 3 })}
                      >
                        <i>zoom_in</i>
                        <span>{t('settings.ui_mode_large')}</span>
                      </button>
                      <button
                        type="button"
                        id="ui_mode_medium"
                        class={`mizuna-seg-pill ${
                          settings().ui_mode === 4 ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ ui_mode: 4 })}
                      >
                        <i>text_fields</i>
                        <span>{t('settings.ui_mode_medium')}</span>
                      </button>
                      <button
                        type="button"
                        id="ui_mode_small"
                        class={`mizuna-seg-pill ${
                          settings().ui_mode === 5 ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ ui_mode: 5 })}
                      >
                        <i>zoom_out</i>
                        <span>{t('settings.ui_mode_small')}</span>
                      </button>
                      <button
                        type="button"
                        id="ui_mode_simple"
                        class={`mizuna-seg-pill ${
                          settings().ui_mode === 2 ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ ui_mode: 2 })}
                      >
                        <i>space_dashboard</i>
                        <span>{t('settings.ui_mode_simple')}</span>
                      </button>
                    </div>
                  </div>
                </Show>

                {/* ダークモード */}
                <Show when={showColorMode()}>
                  <div class="mizuna-setting-row">
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title"><i aria-hidden="true">dark_mode</i><span>{t('settings.color_mode')}</span></div>
                    </div>
                    <div class="mizuna-seg-pills">
                      <button
                        type="button"
                        id="darkmode_disable"
                        class={`mizuna-seg-pill ${
                          settings().is_darkmode === 1 ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ is_darkmode: 1 })}
                      >
                        <i>light_mode</i>
                        <span>{t('settings.color_light')}</span>
                      </button>
                      <button
                        type="button"
                        id="darkmode_auto"
                        class={`mizuna-seg-pill ${
                          settings().is_darkmode === 2 ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ is_darkmode: 2 })}
                      >
                        <i>brightness_auto</i>
                        <span>{t('settings.color_auto')}</span>
                      </button>
                      <button
                        type="button"
                        id="darkmode_enable"
                        class={`mizuna-seg-pill ${
                          settings().is_darkmode === 3 ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ is_darkmode: 3 })}
                      >
                        <i>dark_mode</i>
                        <span>{t('settings.color_dark')}</span>
                      </button>
                    </div>
                  </div>
                </Show>

                {/* ダイナミックテーマカラー */}
                <Show when={showPickTheme()}>
                  <div class="mizuna-setting-row">
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title"><i aria-hidden="true">palette</i><span>{t('settings.pick_theme_color')}</span></div>
                    </div>
                    <div class="mizuna-seg-pills">
                      <button
                        type="button"
                        id="is_get_icon_keycolor_false"
                        class={`mizuna-seg-pill ${
                          !settings().is_pick_theme_color ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ is_pick_theme_color: false })}
                      >
                        <span>OFF</span>
                      </button>
                      <button
                        type="button"
                        id="is_get_icon_keycolor_true"
                        class={`mizuna-seg-pill ${
                          settings().is_pick_theme_color ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ is_pick_theme_color: true })}
                      >
                        <span>ON</span>
                      </button>
                    </div>
                  </div>

                  {/* 手動テーマカラー選択（全部共通 / アカウントごと） */}
                  {(() => {
                    const isPerAccount = () => settings().theme_color_scope === 'per_account';
                    const activeColor = () => {
                      const acc = currentUser();
                      if (isPerAccount() && acc?.themeColor) return acc.themeColor;
                      return settings().custom_theme_color || '#2b8cbe';
                    };
                    const applyPickedColor = async (hex: string) => {
                      const acc = currentUser();
                      if (isPerAccount() && acc?.id !== undefined) {
                        await updateAccountThemeColor(acc.id, hex);
                        if (settings().is_pick_theme_color) {
                          await updateSettings({ is_pick_theme_color: false });
                        }
                      } else {
                        await updateSettings({
                          custom_theme_color: hex,
                          is_pick_theme_color: false,
                        });
                      }
                    };
                    const resetPickedColor = async () => {
                      const acc = currentUser();
                      if (isPerAccount() && acc?.id !== undefined) {
                        await updateAccountThemeColor(acc.id, '');
                      } else {
                        await updateSettings({ custom_theme_color: '' });
                      }
                    };
                    const presetSwatches = [
                      { label: 'ミズナブルー', hex: '#2b8cbe' },
                      { label: 'ロイヤルブルー', hex: '#1976d2' },
                      { label: 'パープル', hex: '#7b1fa2' },
                      { label: 'ローズ', hex: '#c2185b' },
                      { label: 'オレンジ', hex: '#e65100' },
                      { label: 'フォレスト', hex: '#2e7d32' },
                      { label: 'ティール', hex: '#00838f' },
                      { label: 'スレート', hex: '#455a64' },
                    ];

                    return (
                      <div class="mizuna-setting-col">
                        <div class="mizuna-setting-info">
                          <div class="mizuna-setting-title">
                            <i aria-hidden="true">color_lens</i>
                            <span>{t('settings.custom_theme_color_label')}</span>
                          </div>
                          <p class="mizuna-setting-desc">
                            {isPerAccount()
                              ? `選択中のアカウント（${currentUser()?.name || '未選択'}）ごとに好きな色を設定できます。`
                              : 'すべてのアカウントに共通のテーマカラーを設定できます。'}
                          </p>
                        </div>

                        <div class="mizuna-seg-pills">
                          <button
                            type="button"
                            id="theme_scope_global"
                            class={`mizuna-seg-pill ${!isPerAccount() ? 'is-active' : ''}`}
                            onClick={() => updateSettings({ theme_color_scope: 'global' })}
                          >
                            <span>{t('settings.theme_scope_global')}</span>
                          </button>
                          <button
                            type="button"
                            id="theme_scope_per_account"
                            class={`mizuna-seg-pill ${isPerAccount() ? 'is-active' : ''}`}
                            onClick={() => updateSettings({ theme_color_scope: 'per_account' })}
                          >
                            <span>{t('settings.theme_scope_per_account')}</span>
                          </button>
                        </div>

                        <div class="mizuna-theme-picker-bar">
                          <div class="mizuna-theme-swatches" role="group" aria-label="テーマカラー候補">
                            <For each={presetSwatches}>
                              {(swatch) => (
                                <button
                                  type="button"
                                  class={`mizuna-theme-swatch ${
                                    activeColor().toLowerCase() === swatch.hex.toLowerCase() &&
                                    !settings().is_pick_theme_color
                                      ? 'is-active'
                                      : ''
                                  }`}
                                  style={{ background: swatch.hex }}
                                  title={swatch.label}
                                  aria-label={swatch.label}
                                  onClick={() => void applyPickedColor(swatch.hex)}
                                />
                              )}
                            </For>
                            <label
                              class="mizuna-theme-color-input-wrap"
                              title="自由な色を選ぶ"
                            >
                              <input
                                id="custom_theme_color_picker"
                                type="color"
                                class="mizuna-theme-color-input"
                                value={activeColor()}
                                onInput={(e) => void applyPickedColor(e.currentTarget.value)}
                                aria-label="自由なテーマカラーを選択"
                              />
                              <i>colorize</i>
                            </label>
                          </div>
                          <button
                            type="button"
                            id="reset_custom_theme_color_btn"
                            class="mizuna-btn mizuna-btn-outline mizuna-btn-sm"
                            onClick={() => void resetPickedColor()}
                          >
                            初期色に戻す
                          </button>
                        </div>
                      </div>
                    );
                  })()}
                </Show>

                {/* 色覚サポート・視認性プリセット */}
                <Show when={showColorVision()}>
                  <div class="mizuna-setting-col">
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title">
                        <i aria-hidden="true">accessibility_new</i>
                        <span>{t('settings.color_vision_label')}</span>
                      </div>
                      <p class="mizuna-setting-desc">
                        アイコンから抽出したテーマカラーはそのまま活かしながら、見分けやすい配色とコントラストに調整します。
                      </p>
                    </div>
                    <div class="mizuna-seg-pills is-wrap">
                      <button
                        type="button"
                        id="color_vision_none"
                        class={`mizuna-seg-pill ${
                          (settings().color_vision_preset ?? 'none') === 'none' ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ color_vision_preset: 'none' })}
                      >
                        <span>オフ</span>
                      </button>
                      <button
                        type="button"
                        id="color_vision_red_green"
                        class={`mizuna-seg-pill ${
                          settings().color_vision_preset === 'red_green' ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ color_vision_preset: 'red_green' })}
                      >
                        <span>{t('settings.color_vision_red_green')}</span>
                      </button>
                      <button
                        type="button"
                        id="color_vision_blue_yellow"
                        class={`mizuna-seg-pill ${
                          settings().color_vision_preset === 'blue_yellow' ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ color_vision_preset: 'blue_yellow' })}
                      >
                        <span>{t('settings.color_vision_blue_yellow')}</span>
                      </button>
                      <button
                        type="button"
                        id="color_vision_high_contrast"
                        class={`mizuna-seg-pill ${
                          settings().color_vision_preset === 'high_contrast' ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ color_vision_preset: 'high_contrast' })}
                      >
                        <span>{t('settings.color_vision_high_contrast')}</span>
                      </button>
                    </div>
                  </div>
                </Show>

                {/* アイコン非表示 */}
                <Show when={showHideAvatar()}>
                  <div class="mizuna-setting-row">
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title"><i aria-hidden="true">no_accounts</i><span>{t('settings.hide_avatar')}</span></div>
                    </div>
                    <div class="mizuna-seg-pills">
                      <button
                        type="button"
                        id="is_visible_icon_false"
                        class={`mizuna-seg-pill ${
                          settings().is_visible_icon ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ is_visible_icon: true })}
                      >
                        <span>OFF</span>
                      </button>
                      <button
                        type="button"
                        id="is_visible_icon_true"
                        class={`mizuna-seg-pill ${
                          !settings().is_visible_icon ? 'is-active' : ''
                        }`}
                        onClick={() => updateSettings({ is_visible_icon: false })}
                      >
                        <span>ON</span>
                      </button>
                    </div>
                  </div>
                </Show>
                </div>
              </Show>
            </div>
          </Show>

          {/* 言語設定グループ */}
          <Show when={isCategoryVisible('appearance') && showGroupLanguage()}>
            <div class="mizuna-setting-group">
              {renderGroupHeader('language', 'translate', t('settings.group_language'))}

              <Show when={isGroupExpanded('language')}>
                <div class="mizuna-setting-card">
                <Show when={showLanguage()}>
                  <div class="mizuna-setting-row">
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title"><i aria-hidden="true">translate</i><span>{t('settings.language')}</span></div>
                      <div class="mizuna-setting-desc">{t('settings.language_desc')}</div>
                    </div>

                    <div class="mizuna-select-wrapper">
                      <select
                        id="settings_language"
                        class="mizuna-select"
                        value={settings().language}
                        onChange={(e) => updateSettings({ language: e.currentTarget.value as any })}
                        aria-label={t('settings.language')}
                      >
                        <For each={SUPPORTED_LANGUAGES}>
                          {(lang) => (
                            <option value={lang.code} selected={settings().language === lang.code}>
                              {lang.label}
                            </option>
                          )}
                        </For>
                      </select>
                      <i class="mizuna-select-arrow" aria-hidden="true">
                        expand_more
                      </i>
                    </div>
                  </div>
                </Show>
                </div>
              </Show>
            </div>
          </Show>

          {/* 同期・バックアップグループ */}
          <Show when={isCategoryVisible('data') && showGroupSyncBackup()}>
            <div class="mizuna-setting-group">
              {renderGroupHeader('sync', 'cloud_sync', t('settings.group_sync_backup'))}

              <Show when={isGroupExpanded('sync')}>
                <div class="mizuna-setting-card">
                <Show when={showSyncAll()}>
                  <div class="mizuna-setting-row">
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title"><i aria-hidden="true">sync</i><span>{t('settings.sync_all')}</span></div>
                      <div class="mizuna-setting-desc">
                        {t('settings.sync_all_desc')}
                      </div>
                    </div>
                    <button
                      type="button"
                      class="sync_account_data mizuna-btn mizuna-btn-tonal"
                      disabled={isSyncingAccounts()}
                      onClick={syncAllAccounts}
                    >
                      <i class={isSyncingAccounts() ? 'is-spinning' : ''}>sync</i>
                      <span>{isSyncingAccounts() ? t('settings.syncing') : t('settings.sync_button')}</span>
                    </button>
                  </div>
                </Show>

                <Show when={showExport()}>
                  <div class="mizuna-setting-row">
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title"><i aria-hidden="true">download</i><span>{t('settings.export_data')}</span></div>
                    </div>
                    <button
                      type="button"
                      class="export_account_data mizuna-btn mizuna-btn-outline"
                      onClick={exportAccounts}
                    >
                      <i>download</i>
                      <span>{t('settings.export_button')}</span>
                    </button>
                  </div>
                </Show>

                <Show when={showImportAccounts()}>
                  <div class="mizuna-setting-row">
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title"><i aria-hidden="true">person_add</i><span>{t('settings.import_accounts')}</span></div>
                      <div class="mizuna-setting-desc">{t('settings.import_accounts_desc')}</div>
                    </div>
                    <input
                      ref={accountFileInputRef}
                      type="file"
                      accept=".json,application/json"
                      id="import_account_input"
                      style="display: none;"
                      onChange={handleAccountFileChange}
                    />
                    <button
                      type="button"
                      class="import_account_data mizuna-btn mizuna-btn-outline"
                      onClick={() => accountFileInputRef?.click()}
                    >
                      <i>upload</i>
                      <span>{t('settings.import_button')}</span>
                    </button>
                  </div>
                </Show>

                <Show when={showExportSettings()}>
                  <div class="mizuna-setting-row">
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title"><i aria-hidden="true">settings_backup_restore</i><span>{t('settings.export_settings')}</span></div>
                      <div class="mizuna-setting-desc">{t('settings.export_settings_desc')}</div>
                    </div>
                    <button
                      type="button"
                      class="export_settings_data mizuna-btn mizuna-btn-outline"
                      onClick={exportSettings}
                    >
                      <i>download</i>
                      <span>{t('settings.export_button')}</span>
                    </button>
                  </div>
                </Show>

                <Show when={showImportSettings()}>
                  <div class="mizuna-setting-row">
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title"><i aria-hidden="true">upload</i><span>{t('settings.import_settings')}</span></div>
                      <div class="mizuna-setting-desc">{t('settings.import_settings_desc')}</div>
                    </div>
                    <input
                      ref={settingFileInputRef}
                      type="file"
                      accept=".json,application/json"
                      id="import_setting_input"
                      style="display: none;"
                      onChange={handleSettingFileChange}
                    />
                    <button
                      type="button"
                      class="import_settings_data mizuna-btn mizuna-btn-outline"
                      onClick={() => settingFileInputRef?.click()}
                    >
                      <i>upload</i>
                      <span>{t('settings.import_button')}</span>
                    </button>
                  </div>
                </Show>
                </div>
              </Show>
            </div>
          </Show>

          {/* その他（更新・キャッシュ設定）グループ */}
          <Show when={isCategoryVisible('data') && showGroupOther()}>
            <div class="mizuna-setting-group">
              {renderGroupHeader('other', 'build', t('settings.group_other'))}

              <Show when={isGroupExpanded('other')}>
                <div class="mizuna-setting-card">
                <Show when={showPendingUpdate()}>
                  <div class="mizuna-setting-row" style="background: color-mix(in srgb, var(--primary) 12%, transparent); border-radius: 14px; padding: 14px 16px; margin-bottom: 12px; border: 1px solid color-mix(in srgb, var(--primary) 30%, transparent);">
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title" style="color: var(--primary); font-weight: 700; display: flex; align-items: center; gap: 6px;">
                        <i style="font-size: 20px;">system_update</i>
                        <span>{t('update.pending_title')}</span>
                      </div>
                      <div class="mizuna-setting-desc">
                        {t('update.pending_desc')}
                      </div>
                    </div>
                    <button
                      type="button"
                      class="mizuna-btn mizuna-btn-primary"
                      onClick={applyPendingUpdate}
                    >
                      <i>restart_alt</i>
                      <span>{t('update.apply_now')}</span>
                    </button>
                  </div>
                </Show>

                <Show when={showClearCache()}>
                  <div class="mizuna-setting-row">
                    <div class="mizuna-setting-info">
                      <div class="mizuna-setting-title"><i aria-hidden="true">cleaning_services</i><span>{t('settings.clear_cache')}</span></div>
                      <div class="mizuna-setting-desc">{t('settings.clear_cache_desc')}</div>
                    </div>
                    <button
                      type="button"
                      class="mizuna_clear_cache mizuna-btn mizuna-btn-outline"
                      onClick={handleClearCache}
                      disabled={isClearingCache()}
                    >
                      <i class={isClearingCache() ? 'is-spinning' : ''}>refresh</i>
                      <span>{isClearingCache() ? (t('settings.syncing') || 'クリア中...') : t('settings.reload_button')}</span>
                    </button>
                  </div>
                </Show>
                </div>
              </Show>
            </div>
          </Show>

          {/* カスタムCSSグループ（最下部に別枠で配置・警戒枠表示） */}
          <Show when={isCategoryVisible('css') && showGroupCustomCss()}>
            <div class="mizuna-setting-group">
              {renderGroupHeader('custom_css', 'code', t('settings.group_custom_css'), true)}

              <Show when={isGroupExpanded('custom_css')}>
                <div class="mizuna-setting-card mizuna-setting-card-warning">
                <div class="mizuna-setting-col">
                  <div class="mizuna-setting-info">
                    <div class="mizuna-setting-title"><i aria-hidden="true">code</i><span>{t('settings.custom_css')}</span></div>
                    <div class="mizuna-setting-desc">{t('settings.custom_css_desc')}</div>
                  </div>

                  <div class="mizuna-custom-css-wrapper">
                    <textarea
                      id="settings_custom_css"
                      class="mizuna-custom-css-textarea"
                      placeholder={t('settings.custom_css_placeholder')}
                      value={customCssValue()}
                      onInput={(e) => {
                        setCustomCssValue(e.currentTarget.value);
                        setIsCssDirty(true);
                      }}
                      rows={6}
                      spellcheck={false}
                      aria-label={t('settings.custom_css')}
                    />

                    <Show when={cssWarnings().length > 0}>
                      <div class="mizuna-custom-css-warnings">
                        <i class="mizuna-warning-icon">warning</i>
                        <div class="mizuna-warning-list">
                          <For each={cssWarnings()}>
                            {(w) => <div class="mizuna-warning-item">{w}</div>}
                          </For>
                        </div>
                      </div>
                    </Show>

                    <div class="mizuna-custom-css-actions">
                      <button
                        type="button"
                        id="save_custom_css"
                        class="mizuna-btn mizuna-btn-primary"
                        disabled={isSavingCss()}
                        onClick={handleSaveCustomCss}
                      >
                        <i>save</i>
                        <span>{t('settings.custom_css_save')}</span>
                      </button>
                      <button
                        type="button"
                        id="clear_custom_css"
                        class="mizuna-btn mizuna-btn-outline"
                        onClick={handleClearCustomCss}
                        disabled={!customCssValue() && !settings().custom_css}
                      >
                        <i>delete</i>
                        <span>{t('settings.custom_css_clear')}</span>
                      </button>
                    </div>

                    <div class="mizuna-custom-css-disclaimer">
                      {t('settings.custom_css_disclaimer')}
                    </div>
                  </div>
                </div>
              </div>
              </Show>
            </div>
          </Show>
        </div>
      </div>
      </Show>
    </div>
  );
}
