import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from 'solid-js';
import { Portal } from '@solidjs/web';
import {
  fetchServerCustomEmojiList,
  type CustomEmojiItem,
} from '../services/misskeyApi';
import {
  getRecentEmojis,
  getPinnedEmojis,
  togglePinnedEmoji,
} from '../utils/customEmojiStorage';
import { useApp } from '../store/appStore';
import { animateModalEnter } from '../utils/animation';

interface CustomEmojiPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectEmoji: (emojiName: string) => void;
}

type EmojiGridSize = 'sm' | 'md' | 'lg';

const PAGE_SIZE = 120;

export function CustomEmojiPickerModal(props: CustomEmojiPickerModalProps) {
  const { currentUser, pushModalBackHandler, showToast, t } = useApp();

  const [emojis, setEmojis] = createSignal<CustomEmojiItem[]>([]);
  const [isLoading, setIsLoading] = createSignal(false);
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null);
  const [searchQuery, setSearchQuery] = createSignal('');
  const [selectedCategory, setSelectedCategory] = createSignal<string>('all');
  const [displayLimit, setDisplayLimit] = createSignal(PAGE_SIZE);
  const [gridSize, setGridSize] = createSignal<EmojiGridSize>('sm');
  const [inspectMode, setInspectMode] = createSignal(false);
  const [inspectedEmoji, setInspectedEmoji] = createSignal<CustomEmojiItem | null>(null);
  const [detailEmoji, setDetailEmoji] = createSignal<CustomEmojiItem | null>(null);
  const [copiedName, setCopiedName] = createSignal<string | null>(null);

  const [pinnedNames, setPinnedNames] = createSignal<string[]>([]);
  const [recentNames, setRecentNames] = createSignal<string[]>([]);

  let backdropRef: HTMLDivElement | undefined;
  let cardRef: HTMLDivElement | undefined;
  let searchInputRef: HTMLInputElement | undefined;
  let longPressTimer: number | undefined;
  let longPressStart: { x: number; y: number } | null = null;
  let suppressNextClick = false;

  const currentAddress = () => currentUser()?.address || '';

  const loadEmojis = async (targetAddress?: string) => {
    const address = targetAddress || currentAddress();
    if (!address) {
      setErrorMessage(t('note.custom_emoji_no_account'));
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    try {
      const list = await fetchServerCustomEmojiList(address);
      setEmojis(list);
    } catch (err: any) {
      console.error('Failed to load custom emojis:', err);
      setErrorMessage(t('emoji_picker.error'));
    } finally {
      setIsLoading(false);
    }
  };

  createEffect(
    () => [props.isOpen, currentUser()] as const,
    ([isOpen, user]) => {
      if (isOpen) {
        setSearchQuery('');
        setSelectedCategory('all');
        setDisplayLimit(PAGE_SIZE);
        setInspectedEmoji(null);
        setDetailEmoji(null);
        setCopiedName(null);

        const addr = user?.address || '';
        if (addr) {
          setPinnedNames(getPinnedEmojis(addr));
          setRecentNames(getRecentEmojis(addr));
          loadEmojis(addr);
        } else {
          setErrorMessage(t('note.custom_emoji_no_account'));
        }

        const cleanupBack = pushModalBackHandler(() => {
          if (detailEmoji()) {
            setDetailEmoji(null);
            return;
          }
          props.onClose();
        });
        const handleKeyDown = (e: KeyboardEvent) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            if (detailEmoji()) {
              setDetailEmoji(null);
              return;
            }
            props.onClose();
          }
        };

        window.addEventListener('keydown', handleKeyDown);

        return () => {
          cleanupBack();
          window.removeEventListener('keydown', handleKeyDown);
        };
      }
    }
  );

  // 絵文字名から絵文字オブジェクトへのマップ
  const emojiMap = createMemo(() => {
    const map = new Map<string, CustomEmojiItem>();
    for (const item of emojis()) {
      map.set(item.name, item);
    }
    return map;
  });

  // 固定した絵文字一覧
  const pinnedEmojiItems = createMemo(() => {
    const map = emojiMap();
    return pinnedNames()
      .map((name) => map.get(name))
      .filter((item): item is CustomEmojiItem => Boolean(item));
  });

  // 最近使った絵文字一覧（固定済みは除外して重複をなくす）
  const recentEmojiItems = createMemo(() => {
    const map = emojiMap();
    const pinnedSet = new Set(pinnedNames());
    return recentNames()
      .filter((name) => !pinnedSet.has(name))
      .map((name) => map.get(name))
      .filter((item): item is CustomEmojiItem => Boolean(item));
  });

  // カテゴリー一覧と件数
  const categories = createMemo(() => {
    const map = new Map<string, number>();
    for (const item of emojis()) {
      const cat = item.category || 'その他';
      map.set(cat, (map.get(cat) || 0) + 1);
    }

    const sortedNames = Array.from(map.keys()).sort((a, b) => {
      if (a === 'その他') return 1;
      if (b === 'その他') return -1;
      return a.localeCompare(b);
    });

    return sortedNames.map((name) => ({
      name,
      count: map.get(name) || 0,
    }));
  });

  // 検索＆カテゴリーで絞り込み
  const filteredEmojis = createMemo(() => {
    const q = searchQuery().trim().toLowerCase();
    const cat = selectedCategory();
    const all = emojis();

    return all.filter((item) => {
      // カテゴリ絞り込み
      if (cat !== 'all' && item.category !== cat) {
        return false;
      }
      // 検索クエリ絞り込み
      if (q) {
        const nameMatch = item.name.toLowerCase().includes(q);
        const aliasMatch = item.aliases.some((a) => a.toLowerCase().includes(q));
        if (!nameMatch && !aliasMatch) {
          return false;
        }
      }
      return true;
    });
  });

  // 表示件数分だけスライス
  const displayedEmojis = createMemo(() => {
    return filteredEmojis().slice(0, displayLimit());
  });

  const hasMore = createMemo(() => {
    return filteredEmojis().length > displayLimit();
  });

  const remainingCount = createMemo(() => {
    return Math.max(0, filteredEmojis().length - displayLimit());
  });

  const handleLoadMore = () => {
    setDisplayLimit((prev) => prev + PAGE_SIZE);
  };

  const handleScroll = (e: Event) => {
    const el = e.currentTarget as HTMLDivElement;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 240 && hasMore()) {
      handleLoadMore();
    }
  };

  // 絵文字選択時（最近使った絵文字への登録は実際の送信成功時に行う）
  const handleSelect = (name: string) => {
    props.onSelectEmoji(name);
    props.onClose();
  };

  // ピン留めトグル
  const handleTogglePin = (name: string) => {
    const addr = currentAddress();
    if (!addr) return;
    const { list } = togglePinnedEmoji(addr, name);
    setPinnedNames(list);
  };

  const isPinned = (name: string) => pinnedNames().includes(name);

  const handleCopyShortcode = async (name: string) => {
    const shortcode = `:${name}:`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shortcode);
        setCopiedName(name);
        showToast(`${shortcode} をコピーしました`, 'success');
        window.setTimeout(() => {
          if (copiedName() === name) {
            setCopiedName(null);
          }
        }, 1600);
      }
    } catch {
      showToast('コピーに失敗しました', 'error');
    }
  };

  const openEmojiDetail = (item: CustomEmojiItem) => {
    setInspectedEmoji(item);
    setDetailEmoji(item);
  };

  const clearLongPress = () => {
    if (longPressTimer !== undefined) {
      window.clearTimeout(longPressTimer);
      longPressTimer = undefined;
    }
    longPressStart = null;
  };

  // 絵文字セルコンポーネント（固定・最近・全一覧で再利用）
  const renderEmojiCell = (item: CustomEmojiItem) => {
    const pinned = () => isPinned(item.name);

    return (
      <div
        class={`mizuna-emoji-cell-wrap ${pinned() ? 'is-pinned' : ''} ${
          inspectedEmoji()?.name === item.name ? 'is-inspected' : ''
        }`}
      >
        <button
          type="button"
          class="mizuna-emoji-cell"
          role="listitem"
          onMouseEnter={() => setInspectedEmoji(item)}
          onFocus={() => setInspectedEmoji(item)}
          onPointerDown={(e) => {
            if (e.pointerType === 'touch') {
              clearLongPress();
              suppressNextClick = false;
              longPressStart = { x: e.clientX, y: e.clientY };
              longPressTimer = window.setTimeout(() => {
                suppressNextClick = true;
                longPressStart = null;
                openEmojiDetail(item);
              }, 420);
            }
          }}
          onPointerUp={clearLongPress}
          onPointerCancel={clearLongPress}
          onPointerMove={(e) => {
            if (!longPressStart) return;
            const dx = e.clientX - longPressStart.x;
            const dy = e.clientY - longPressStart.y;
            if (Math.hypot(dx, dy) > 10) {
              clearLongPress();
            }
          }}
          onClick={() => {
            if (suppressNextClick) {
              suppressNextClick = false;
              return;
            }
            if (inspectMode()) {
              openEmojiDetail(item);
              return;
            }
            handleSelect(item.name);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            if (suppressNextClick) {
              return;
            }
            handleTogglePin(item.name);
          }}
          title={`:${item.name}: (右クリックで固定 / 長押し・虫眼鏡で拡大)`}
          aria-label={`:${item.name}:`}
        >
          <img
            class="mizuna-emoji-cell-img"
            src={item.url}
            alt={item.name}
            loading="lazy"
            decoding="async"
          />
        </button>
        <button
          type="button"
          class="mizuna-emoji-zoom-btn"
          title="拡大・詳細情報"
          aria-label={`${item.name} を拡大表示`}
          onClick={(e) => {
            e.stopPropagation();
            openEmojiDetail(item);
          }}
        >
          <i>zoom_in</i>
        </button>
        <button
          type="button"
          class={`mizuna-emoji-pin-btn ${pinned() ? 'is-active' : ''}`}
          title={pinned() ? t('emoji_picker.unpin_tooltip') : t('emoji_picker.pin_tooltip')}
          aria-label={pinned() ? t('emoji_picker.unpin_tooltip') : t('emoji_picker.pin_tooltip')}
          onClick={(e) => {
            e.stopPropagation();
            handleTogglePin(item.name);
          }}
        >
          <i>push_pin</i>
        </button>
      </div>
    );
  };

  return (
    <Show when={props.isOpen}>
      <Portal>
        <div
          class="mizuna-modal-portal mizuna-emoji-picker-portal"
          role="dialog"
          aria-modal="true"
          aria-label={t('emoji_picker.title')}
        >
          {/* 背景オーバーレイ */}
          <div
            ref={(el) => {
              backdropRef = el;
            }}
            class="mizuna-modal-backdrop"
            onClick={() => props.onClose()}
          />

          {/* モーダルカード */}
          <div
            ref={(el) => {
              cardRef = el;
              if (el) {
                requestAnimationFrame(() => {
                  animateModalEnter(cardRef, backdropRef);
                });
              }
            }}
            class="mizuna-picker-modal mizuna-emoji-picker-modal"
            onClick={(e) => e.stopPropagation()}
          >
            {/* ヘッダー */}
            <div class="mizuna-picker-header">
              <div class="mizuna-picker-title-wrap">
                <i class="mizuna-dialog-icon">add_reaction</i>
                <div class="mizuna-emoji-picker-title-row">
                  <h3 class="mizuna-picker-title">{t('emoji_picker.title')}</h3>
                  <Show when={currentUser()}>
                    {(user) => (
                      <span class="mizuna-emoji-picker-instance-badge">
                        @{user().address}
                      </span>
                    )}
                  </Show>
                </div>
              </div>
              <button
                type="button"
                class="mizuna-icon-btn-sm"
                onClick={props.onClose}
                aria-label={t('emoji_picker.close')}
              >
                <i>close</i>
              </button>
            </div>

            {/* フィルター・検索エリア */}
            <div class="mizuna-emoji-picker-controls">
              {/* 検索バー */}
              <div class="mizuna-emoji-picker-search-bar">
                <i class="mizuna-search-icon">search</i>
                <input
                  ref={searchInputRef}
                  type="text"
                  class="mizuna-emoji-picker-search-input"
                  placeholder={t('emoji_picker.search_placeholder')}
                  value={searchQuery()}
                  onInput={(e) => {
                    setSearchQuery(e.currentTarget.value);
                    setDisplayLimit(PAGE_SIZE);
                  }}
                />
                <Show when={searchQuery().length > 0}>
                  <button
                    type="button"
                    class="mizuna-search-clear-btn"
                    onClick={() => {
                      setSearchQuery('');
                      setDisplayLimit(PAGE_SIZE);
                      searchInputRef?.focus();
                    }}
                    aria-label="検索クリア"
                  >
                    <i>close</i>
                  </button>
                </Show>
              </div>

              {/* カテゴリー選択 & 表示サイズ切り替え */}
              <div class="mizuna-emoji-picker-filter-row">
                <Show when={!isLoading() && categories().length > 0}>
                  <div class="mizuna-emoji-category-select-wrap">
                    <i class="mizuna-category-icon">folder</i>
                    <select
                      class="mizuna-emoji-category-select"
                      value={selectedCategory()}
                      onChange={(e) => {
                        setSelectedCategory(e.currentTarget.value);
                        setDisplayLimit(PAGE_SIZE);
                      }}
                    >
                      <option value="all">
                        {t('emoji_picker.category_all')} ({emojis().length})
                      </option>
                      <For each={categories()}>
                        {(cat) => (
                          <option value={cat.name}>
                            {cat.name} ({cat.count})
                          </option>
                        )}
                      </For>
                    </select>
                  </div>
                </Show>

                <div class="mizuna-emoji-size-toggle" role="group" aria-label="表示サイズ">
                  <i class="mizuna-emoji-size-icon">zoom_in</i>
                  {(
                    [
                      ['sm', '標準'],
                      ['md', '大'],
                      ['lg', '特大'],
                    ] as const
                  ).map(([size, label]) => (
                    <button
                      type="button"
                      class={`mizuna-emoji-size-btn ${gridSize() === size ? 'is-active' : ''}`}
                      onClick={() => setGridSize(size)}
                      aria-pressed={gridSize() === size ? 'true' : 'false'}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  class={`mizuna-emoji-inspect-mode-btn ${inspectMode() ? 'is-active' : ''}`}
                  onClick={() => setInspectMode((prev) => !prev)}
                  aria-pressed={inspectMode() ? 'true' : 'false'}
                  title="オンにすると絵文字タップで拡大・詳細を表示します"
                >
                  <i>info</i>
                  <span>詳細確認</span>
                </button>
              </div>
            </div>

            {/* 絵文字グリッドコンテンツ */}
            <div class="mizuna-emoji-picker-body" onScroll={handleScroll}>
              <Show when={isLoading()}>
                <div class="mizuna-emoji-state-box">
                  <div class="mizuna-spinner" />
                  <p>{t('emoji_picker.loading')}</p>
                </div>
              </Show>

              <Show when={!isLoading() && errorMessage()}>
                <div class="mizuna-emoji-state-box is-error">
                  <i class="mizuna-empty-icon">error</i>
                  <p>{errorMessage()}</p>
                  <button
                    type="button"
                    class="mizuna-btn mizuna-btn-outline"
                    onClick={() => loadEmojis()}
                  >
                    <i>refresh</i>
                    <span>{t('emoji_picker.retry')}</span>
                  </button>
                </div>
              </Show>

              <Show when={!isLoading() && !errorMessage()}>
                <Show
                  when={filteredEmojis().length > 0}
                  fallback={
                    <div class="mizuna-emoji-state-box">
                      <i class="mizuna-empty-icon">sentiment_dissatisfied</i>
                      <p>{t('emoji_picker.empty')}</p>
                    </div>
                  }
                >
                  {/* 検索なし かつ カテゴリ全選択時: 固定 & 最近 セクションを表示 */}
                  <Show when={searchQuery().trim() === '' && selectedCategory() === 'all'}>
                    {/* 固定した絵文字 */}
                    <Show when={pinnedEmojiItems().length > 0}>
                      <div class="mizuna-emoji-section">
                        <div class="mizuna-emoji-section-header">
                          <i class="mizuna-section-icon is-pinned">push_pin</i>
                          <span>{t('emoji_picker.section_pinned')}</span>
                          <span class="mizuna-section-count">({pinnedEmojiItems().length})</span>
                        </div>
                        <div class={`mizuna-emoji-grid size-${gridSize()}`} role="list">
                          <For each={pinnedEmojiItems()}>
                            {(item) => renderEmojiCell(item)}
                          </For>
                        </div>
                      </div>
                    </Show>

                    {/* 最近使った絵文字 */}
                    <Show when={recentEmojiItems().length > 0}>
                      <div class="mizuna-emoji-section">
                        <div class="mizuna-emoji-section-header">
                          <i class="mizuna-section-icon">history</i>
                          <span>{t('emoji_picker.section_recent')}</span>
                          <span class="mizuna-section-count">({recentEmojiItems().length})</span>
                        </div>
                        <div class={`mizuna-emoji-grid size-${gridSize()}`} role="list">
                          <For each={recentEmojiItems()}>
                            {(item) => renderEmojiCell(item)}
                          </For>
                        </div>
                      </div>
                    </Show>

                    <div class="mizuna-emoji-section-header mizuna-emoji-section-divider">
                      <i class="mizuna-section-icon">grid_view</i>
                      <span>{t('emoji_picker.section_all')}</span>
                      <span class="mizuna-section-count">({emojis().length})</span>
                    </div>
                  </Show>

                  {/* メインの絵文字グリッド */}
                  <div class={`mizuna-emoji-grid size-${gridSize()}`} role="list">
                    <For each={displayedEmojis()}>
                      {(item) => renderEmojiCell(item)}
                    </For>
                  </div>

                  {/* 「さらに表示」ボタン */}
                  <Show when={hasMore()}>
                    <div class="mizuna-emoji-more-wrap">
                      <button
                        type="button"
                        class="mizuna-btn mizuna-btn-outline mizuna-emoji-more-btn"
                        onClick={handleLoadMore}
                      >
                        <i>expand_more</i>
                        <span>さらに表示 (残り {remainingCount()} 件)</span>
                      </button>
                    </div>
                  </Show>
                </Show>
              </Show>
            </div>

            {/* 絵文字インスペクタバー（ホバー/フォーカス時の拡大＆情報表示） */}
            <div class="mizuna-emoji-inspector-bar">
              <Show
                when={inspectedEmoji()}
                fallback={
                  <div class="mizuna-emoji-inspector-placeholder">
                    <i>info</i>
                    <span>絵文字にカーソルを合わせるか虫眼鏡ボタンで拡大・情報を表示できます</span>
                  </div>
                }
              >
                {(item) => (
                  <>
                    <button
                      type="button"
                      class="mizuna-emoji-inspector-thumb"
                      onClick={() => openEmojiDetail(item())}
                      title="クリックしてさらに拡大"
                      aria-label={`${item().name} を拡大プレビュー`}
                    >
                      <img src={item().url} alt={item().name} />
                    </button>
                    <div class="mizuna-emoji-inspector-meta">
                      <div class="mizuna-emoji-inspector-name-row">
                        <code class="mizuna-emoji-inspector-shortcode">:{item().name}:</code>
                        <span class="mizuna-emoji-inspector-badge">{item().category}</span>
                        <Show when={item().isSensitive}>
                          <span class="mizuna-emoji-inspector-badge is-sensitive">センシティブ</span>
                        </Show>
                      </div>
                      <Show when={item().aliases.length > 0 || item().license}>
                        <div class="mizuna-emoji-inspector-sub">
                          <Show when={item().aliases.length > 0}>
                            <span>別名: {item().aliases.join(', ')}</span>
                          </Show>
                          <Show when={item().license}>
                            <span>ライセンス: {item().license}</span>
                          </Show>
                        </div>
                      </Show>
                    </div>
                    <div class="mizuna-emoji-inspector-actions">
                      <button
                        type="button"
                        class="mizuna-icon-btn-sm"
                        onClick={() => handleCopyShortcode(item().name)}
                        title={`:${item().name}: をコピー`}
                        aria-label={`:${item().name}: をコピー`}
                      >
                        <i>{copiedName() === item().name ? 'check' : 'content_copy'}</i>
                      </button>
                      <button
                        type="button"
                        class="mizuna-icon-btn-sm"
                        onClick={() => openEmojiDetail(item())}
                        title="拡大・詳細表示"
                        aria-label="拡大・詳細表示"
                      >
                        <i>zoom_in</i>
                      </button>
                    </div>
                  </>
                )}
              </Show>
            </div>

            {/* 特大拡大＆詳細オーバーレイ */}
            <Show when={detailEmoji()}>
              {(item) => (
                <div
                  class="mizuna-emoji-detail-overlay"
                  role="dialog"
                  aria-modal="true"
                  aria-label={`:${item().name}: の詳細`}
                  onClick={() => setDetailEmoji(null)}
                >
                  <div
                    class="mizuna-emoji-detail-card"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div class="mizuna-emoji-detail-header">
                      <code class="mizuna-emoji-detail-shortcode">:{item().name}:</code>
                      <button
                        type="button"
                        class="mizuna-icon-btn-sm"
                        onClick={() => setDetailEmoji(null)}
                        aria-label="詳細を閉じる"
                      >
                        <i>close</i>
                      </button>
                    </div>

                    <div class="mizuna-emoji-detail-preview">
                      <img src={item().url} alt={item().name} />
                    </div>

                    <div class="mizuna-emoji-detail-info">
                      <div class="mizuna-emoji-detail-row">
                        <span class="mizuna-emoji-detail-label">カテゴリ</span>
                        <span class="mizuna-emoji-detail-value">{item().category}</span>
                      </div>
                      <Show when={item().aliases.length > 0}>
                        <div class="mizuna-emoji-detail-row">
                          <span class="mizuna-emoji-detail-label">別名</span>
                          <span class="mizuna-emoji-detail-value">
                            {item().aliases.join(', ')}
                          </span>
                        </div>
                      </Show>
                      <Show when={item().license}>
                        <div class="mizuna-emoji-detail-row">
                          <span class="mizuna-emoji-detail-label">ライセンス</span>
                          <span class="mizuna-emoji-detail-value">{item().license}</span>
                        </div>
                      </Show>
                      <Show when={item().isSensitive}>
                        <div class="mizuna-emoji-detail-row">
                          <span class="mizuna-emoji-detail-label">属性</span>
                          <span class="mizuna-emoji-inspector-badge is-sensitive">センシティブ</span>
                        </div>
                      </Show>
                    </div>

                    <div class="mizuna-emoji-detail-actions">
                      <button
                        type="button"
                        class="mizuna-btn mizuna-btn-outline"
                        onClick={() => handleCopyShortcode(item().name)}
                      >
                        <i>{copiedName() === item().name ? 'check' : 'content_copy'}</i>
                        <span>コピー</span>
                      </button>
                      <button
                        type="button"
                        class={`mizuna-btn mizuna-btn-outline ${isPinned(item().name) ? 'is-active' : ''}`}
                        onClick={() => handleTogglePin(item().name)}
                      >
                        <i>push_pin</i>
                        <span>{isPinned(item().name) ? '固定解除' : 'ピン留め'}</span>
                      </button>
                      <button
                        type="button"
                        class="mizuna-btn mizuna-btn-primary"
                        onClick={() => handleSelect(item().name)}
                      >
                        <i>add_reaction</i>
                        <span>挿入</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </Show>
          </div>
        </div>
      </Portal>
    </Show>
  );
}
