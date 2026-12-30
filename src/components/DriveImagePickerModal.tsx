import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from 'solid-js';
import { Portal } from '@solidjs/web';
import {
  fetchDriveFolders,
  fetchDriveImages,
  type MisskeyDriveFolder,
  type MisskeyFile,
} from '../services/misskeyApi';
import { useApp } from '../store/appStore';
import { animateModalEnter } from '../utils/animation';
import {
  matchesDateFilter,
  sortDriveFiles,
  type DateFilterPreset,
  type DriveSortKey,
} from '../utils/driveFilter';
import {
  getFileCategoryIcon,
  isAudioMimeType,
  isImageMimeType,
  isVideoMimeType,
} from '../utils/fileType';

interface DriveImagePickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenLocalFilePicker: () => void;
  onSelectDriveFiles?: (files: MisskeyFile[]) => void;
  currentAttachedCount?: number;
  attachedDriveIds?: string[];
}

type PickerStep = 'choose' | 'drive';
type MediaTypeFilter = 'all' | 'image' | 'video' | 'audio' | 'other';

interface BreadcrumbItem {
  id: string | null;
  name: string;
}

export function DriveImagePickerModal(props: DriveImagePickerModalProps) {
  const {
    currentUser,
    attachedImages,
    addAttachedDriveFiles,
    showToast,
    pushModalBackHandler,
    t,
  } = useApp();

  const [step, setStep] = createSignal<PickerStep>('choose');
  const [driveFolders, setDriveFolders] = createSignal<MisskeyDriveFolder[]>([]);
  const [allKnownFolders, setAllKnownFolders] = createSignal<MisskeyDriveFolder[]>([]);
  const [driveFiles, setDriveFiles] = createSignal<MisskeyFile[]>([]);
  const [breadcrumbs, setBreadcrumbs] = createSignal<BreadcrumbItem[]>([
    { id: null, name: 'マイドライブ' },
  ]);
  const [searchQuery, setSearchQuery] = createSignal('');
  const [mediaTypeFilter, setMediaTypeFilter] = createSignal<MediaTypeFilter>('all');
  const [datePreset, setDatePreset] = createSignal<DateFilterPreset>('all');
  const [dateFrom, setDateFrom] = createSignal('');
  const [dateTo, setDateTo] = createSignal('');
  const [sortKey, setSortKey] = createSignal<DriveSortKey>('newest');
  const [selectedFiles, setSelectedFiles] = createSignal<MisskeyFile[]>([]);
  const [isLoading, setIsLoading] = createSignal(false);
  const [isLoadingMore, setIsLoadingMore] = createSignal(false);
  const [hasMore, setHasMore] = createSignal(false);
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null);

  const currentFolderId = createMemo(() => {
    const trail = breadcrumbs();
    return trail[trail.length - 1]?.id ?? null;
  });

  const filteredFolders = createMemo(() => {
    const q = searchQuery().trim().toLowerCase();
    if (!q) return driveFolders();
    return driveFolders().filter((f) => f.name.toLowerCase().includes(q));
  });

  const filteredFiles = createMemo(() => {
    const q = searchQuery().trim().toLowerCase();
    const mediaType = mediaTypeFilter();
    const preset = datePreset();
    const fromDate = dateFrom();
    const toDate = dateTo();
    const filtered = driveFiles().filter((f) => {
      if (mediaType === 'image' && f.type && !f.type.startsWith('image/')) return false;
      if (mediaType === 'video' && !f.type?.startsWith('video/')) return false;
      if (mediaType === 'audio' && !isAudioMimeType(f.type)) return false;
      if (
        mediaType === 'other' &&
        (isImageMimeType(f.type) || isVideoMimeType(f.type) || isAudioMimeType(f.type))
      ) {
        return false;
      }
      if (!matchesDateFilter(f.createdAt, { preset, fromDate, toDate })) return false;
      if (!q) return true;
      return (
        f.name.toLowerCase().includes(q) ||
        Boolean(f.comment && f.comment.toLowerCase().includes(q))
      );
    });
    return sortDriveFiles(filtered, sortKey());
  });

  const mergeKnownFolders = (loaded: MisskeyDriveFolder[]) => {
    if (loaded.length === 0) return;
    setAllKnownFolders((prev) => {
      const map = new Map<string, MisskeyDriveFolder>();
      for (const item of prev) map.set(item.id, item);
      for (const item of loaded) map.set(item.id, item);
      return Array.from(map.values());
    });
  };

  let backdropRef: HTMLDivElement | undefined;
  let cardRef: HTMLDivElement | undefined;

  const attachedDriveIds = createMemo(() => {
    if (props.attachedDriveIds) {
      return new Set<string>(props.attachedDriveIds);
    }
    const set = new Set<string>();
    for (const img of attachedImages()) {
      if (img.driveFileId) set.add(img.driveFileId);
    }
    return set;
  });

  const selectedIndexMap = createMemo(() => {
    const map = new Map<string, number>();
    selectedFiles().forEach((f, idx) => map.set(f.id, idx + 1));
    return map;
  });

  const loadDriveFiles = async (
    reset = false,
    targetFolderId: string | null = currentFolderId(),
    targetMediaType: MediaTypeFilter = mediaTypeFilter()
  ) => {
    const user = currentUser();
    if (!user) return;

    if (reset) {
      setIsLoading(true);
      setErrorMessage(null);
      setHasMore(false);
    } else {
      setIsLoadingMore(true);
    }

    try {
      const currentList = reset ? [] : driveFiles();
      const untilId =
        currentList.length > 0 ? currentList[currentList.length - 1].id : undefined;
      const DRIVE_IMAGE_PAGE_SIZE = 24;

      if (reset) {
        const [folders, fetched] = await Promise.all([
          fetchDriveFolders(user, { folderId: targetFolderId, limit: 50 }).catch(
            () => [] as MisskeyDriveFolder[]
          ),
          fetchDriveImages(user, {
            limit: DRIVE_IMAGE_PAGE_SIZE + 1,
            folderId: targetFolderId,
            mediaType: targetMediaType,
          }),
        ]);
        const hasMoreItems = fetched.length > DRIVE_IMAGE_PAGE_SIZE;
        const pageItems = hasMoreItems ? fetched.slice(0, DRIVE_IMAGE_PAGE_SIZE) : fetched;
        setDriveFolders(folders);
        mergeKnownFolders(folders);
        setDriveFiles(pageItems);
        setHasMore(hasMoreItems);
      } else {
        const fetched = await fetchDriveImages(user, {
          limit: DRIVE_IMAGE_PAGE_SIZE + 1,
          untilId,
          folderId: targetFolderId,
          mediaType: targetMediaType,
        });
        const hasMoreItems = fetched.length > DRIVE_IMAGE_PAGE_SIZE;
        const pageItems = hasMoreItems ? fetched.slice(0, DRIVE_IMAGE_PAGE_SIZE) : fetched;
        const existingIds = new Set(currentList.map((f) => f.id));
        const deduped = pageItems.filter((f) => !existingIds.has(f.id));
        setDriveFiles([...currentList, ...deduped]);
        setHasMore(hasMoreItems && deduped.length > 0);
      }
    } catch (err) {
      console.error('Failed to load Misskey Drive images:', err);
      setErrorMessage(t('note.drive_error'));
    } finally {
      setIsLoading(false);
      setIsLoadingMore(false);
    }
  };

  const handleEnterFolder = (folder: MisskeyDriveFolder) => {
    setBreadcrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
    setSearchQuery('');
    void loadDriveFiles(true, folder.id);
  };

  const handleBreadcrumbClick = (index: number) => {
    const trail = breadcrumbs();
    if (index < 0 || index >= trail.length || index === trail.length - 1) return;
    const nextTrail = trail.slice(0, index + 1);
    const targetId = nextTrail[nextTrail.length - 1]?.id ?? null;
    setBreadcrumbs(nextTrail);
    setSearchQuery('');
    void loadDriveFiles(true, targetId);
  };

  const handleFolderFilterSelect = (folderIdValue: string) => {
    const targetId = folderIdValue ? folderIdValue : null;
    if (targetId === currentFolderId()) return;
    if (targetId === null) {
      setBreadcrumbs([{ id: null, name: 'マイドライブ' }]);
    } else {
      const targetFolder = allKnownFolders().find((f) => f.id === targetId);
      setBreadcrumbs([
        { id: null, name: 'マイドライブ' },
        { id: targetId, name: targetFolder?.name ?? 'フォルダ' },
      ]);
    }
    setSearchQuery('');
    void loadDriveFiles(true, targetId);
  };

  const handleMediaTypeChange = (nextType: MediaTypeFilter) => {
    if (nextType === mediaTypeFilter()) return;
    setMediaTypeFilter(nextType);
    void loadDriveFiles(true, currentFolderId(), nextType);
  };

  createEffect(
    () => props.isOpen,
    (isOpen) => {
      if (isOpen) {
        // モーダルを開いた時点ではまだ通信せず、まず選択肢を表示する
        setStep('choose');
        setBreadcrumbs([{ id: null, name: 'マイドライブ' }]);
        setDriveFolders([]);
        setAllKnownFolders([]);
        setDriveFiles([]);
        setSearchQuery('');
        setMediaTypeFilter('all');
        setDatePreset('all');
        setDateFrom('');
        setDateTo('');
        setSortKey('newest');
        setSelectedFiles([]);
        setErrorMessage(null);

        const cleanupBack = pushModalBackHandler(() => props.onClose());
        const handleKeyDown = (e: KeyboardEvent) => {
          if (e.key === 'Escape') {
            e.preventDefault();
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

  createEffect(
    () => props.isOpen && step() === 'drive',
    (inDrive) => {
      if (!inDrive) return;
      return pushModalBackHandler(() => setStep('choose'));
    }
  );

  createEffect(
    () => props.isOpen && step() === 'drive' && breadcrumbs().length > 1,
    (inSubfolder) => {
      if (!inSubfolder) return;
      return pushModalBackHandler(() => {
        const trail = breadcrumbs();
        if (trail.length > 1) {
          handleBreadcrumbClick(trail.length - 2);
        }
      });
    }
  );

  const handleSelectFromDevice = () => {
    props.onOpenLocalFilePicker();
    setTimeout(() => {
      props.onClose();
    }, 0);
  };

  const handleOpenDriveLibrary = () => {
    setStep('drive');
    loadDriveFiles(true);
  };

  const toggleSelectFile = (file: MisskeyFile) => {
    if (attachedDriveIds().has(file.id)) return;

    const currentSelected = selectedFiles();
    const exists = currentSelected.some((f) => f.id === file.id);
    if (exists) {
      setSelectedFiles(currentSelected.filter((f) => f.id !== file.id));
      return;
    }

    const baseCount = props.currentAttachedCount ?? attachedImages().length;
    if (baseCount + currentSelected.length >= 16) {
      showToast('画像は16枚までです', 'warning');
      return;
    }

    setSelectedFiles([...currentSelected, file]);
  };

  const handleConfirmSelection = () => {
    const chosen = selectedFiles();
    if (chosen.length === 0) return;
    if (props.onSelectDriveFiles) {
      props.onSelectDriveFiles(chosen);
    } else {
      addAttachedDriveFiles(chosen);
    }
    props.onClose();
  };

  return (
    <Show when={props.isOpen}>
      <Portal>
        <div
          class="mizuna-modal-portal mizuna-drive-picker-portal"
          role="dialog"
          aria-modal="true"
          aria-label={t('note.image_picker_title')}
        >
          <div
            ref={(el) => {
              backdropRef = el;
            }}
            class="mizuna-modal-backdrop"
            onClick={() => props.onClose()}
          />

          <div
            ref={(el) => {
              cardRef = el;
              if (el) {
                requestAnimationFrame(() => {
                  animateModalEnter(cardRef, backdropRef);
                });
              }
            }}
            class="mizuna-picker-modal mizuna-drive-picker-modal"
            onClick={(e) => e.stopPropagation()}
          >
            {/* ヘッダー */}
            <div class="mizuna-picker-header">
              <div class="mizuna-picker-title-wrap">
                <Show
                  when={step() === 'drive'}
                  fallback={
                    <div class="mizuna-picker-icon">
                      <i>add_photo_alternate</i>
                    </div>
                  }
                >
                  <button
                    type="button"
                    class="mizuna-icon-btn-sm"
                    onClick={() => setStep('choose')}
                    aria-label={t('common.back')}
                    title={t('common.back')}
                  >
                    <i>arrow_back</i>
                  </button>
                </Show>
                <div>
                  <h3 class="mizuna-picker-title">
                    {step() === 'choose'
                      ? t('note.image_picker_title')
                      : t('note.drive_section_title')}
                  </h3>
                  <Show when={step() === 'choose'}>
                    <p class="mizuna-picker-sub">{t('note.image_picker_sub')}</p>
                  </Show>
                </div>
              </div>

              <div class="mizuna-drive-header-actions">
                <Show when={step() === 'drive'}>
                  <button
                    type="button"
                    class="mizuna-icon-btn-sm"
                    onClick={() => loadDriveFiles(true)}
                    disabled={isLoading()}
                    title={t('common.refresh')}
                    aria-label={t('common.refresh')}
                  >
                    <i>refresh</i>
                  </button>
                </Show>
                <button
                  type="button"
                  class="mizuna-icon-btn-sm"
                  onClick={() => props.onClose()}
                  aria-label={t('common.close')}
                >
                  <i>close</i>
                </button>
              </div>
            </div>

            <div class="mizuna-drive-picker-body">
              {/* ステップ1: 追加方法の選択（この段階ではAPI通信を行わない） */}
              <Show when={step() === 'choose'}>
                <div class="mizuna-drive-choice-list">
                  <button
                    type="button"
                    class="mizuna-drive-upload-card"
                    onClick={handleSelectFromDevice}
                  >
                    <div class="mizuna-drive-upload-icon">
                      <i>upload_file</i>
                    </div>
                    <div class="mizuna-drive-upload-text">
                      <span class="mizuna-drive-upload-title">
                        {t('note.upload_from_device')}
                      </span>
                      <span class="mizuna-drive-upload-sub">
                        {t('note.upload_from_device_sub')}
                      </span>
                    </div>
                    <i class="mizuna-drive-upload-arrow">chevron_right</i>
                  </button>

                  <button
                    type="button"
                    class="mizuna-drive-upload-card is-drive-choice"
                    onClick={handleOpenDriveLibrary}
                  >
                    <div class="mizuna-drive-upload-icon is-drive">
                      <i>cloud_done</i>
                    </div>
                    <div class="mizuna-drive-upload-text">
                      <span class="mizuna-drive-upload-title">
                        {t('note.select_from_drive')}
                      </span>
                      <span class="mizuna-drive-upload-sub">
                        {t('note.select_from_drive_sub')}
                      </span>
                    </div>
                    <i class="mizuna-drive-upload-arrow">chevron_right</i>
                  </button>
                </div>
              </Show>

              {/* ステップ2: Misskeyドライブ（フォルダ移動・アップロード済み画像）の取得・選択 */}
              <Show when={step() === 'drive'}>
                <div class="mizuna-drive-section">
                  <Show when={breadcrumbs().length > 1 || driveFolders().length > 0}>
                    <nav class="mizuna-drive-picker-breadcrumbs" aria-label="フォルダ階層">
                      <For each={breadcrumbs()}>
                        {(crumb, index) => {
                          const isLast = () => index() === breadcrumbs().length - 1;
                          return (
                            <>
                              <Show when={index() > 0}>
                                <i class="mizuna-drive-picker-crumb-sep">chevron_right</i>
                              </Show>
                              <button
                                type="button"
                                class={`mizuna-drive-picker-crumb-btn ${isLast() ? 'is-current' : ''}`}
                                disabled={isLast() || isLoading()}
                                onClick={() => handleBreadcrumbClick(index())}
                              >
                                {crumb.name}
                              </button>
                            </>
                          );
                        }}
                      </For>
                    </nav>
                  </Show>

                  <Show when={isLoading()}>
                    <div class="mizuna-drive-status">
                      <div class="mizuna-spinner" />
                      <span>{t('note.drive_loading')}</span>
                    </div>
                  </Show>

                  <Show when={!isLoading() && errorMessage()}>
                    <div class="mizuna-drive-status is-error">
                      <i>error_outline</i>
                      <span>{errorMessage()}</span>
                    </div>
                  </Show>

                  <Show when={!isLoading() && !errorMessage()}>
                    <div class="mizuna-drive-picker-filters">
                      <div class="mizuna-drive-picker-search-wrap">
                        <i>search</i>
                        <input
                          type="search"
                          class="mizuna-drive-picker-search"
                          placeholder="ファイル・フォルダ名で検索..."
                          aria-label="ドライブ内検索"
                          value={searchQuery()}
                          onInput={(e) => setSearchQuery(e.currentTarget.value)}
                        />
                      </div>

                      <div class="mizuna-drive-subfilters">
                        <label class="mizuna-drive-subfilter-item">
                          <i>perm_media</i>
                          <select
                            class="mizuna-drive-subfilter-select"
                            aria-label="メディア種別絞り込み"
                            value={mediaTypeFilter()}
                            onChange={(e) =>
                              handleMediaTypeChange(e.currentTarget.value as MediaTypeFilter)
                            }
                          >
                            <option value="all">すべて</option>
                            <option value="image">画像</option>
                            <option value="video">動画</option>
                            <option value="audio">音声</option>
                            <option value="other">その他</option>
                          </select>
                        </label>

                        <Show when={allKnownFolders().length > 0 || breadcrumbs().length > 1}>
                          <label class="mizuna-drive-subfilter-item">
                            <i>folder</i>
                            <select
                              class="mizuna-drive-subfilter-select"
                              aria-label="フォルダ絞り込み"
                              value={currentFolderId() ?? ''}
                              onChange={(e) => handleFolderFilterSelect(e.currentTarget.value)}
                            >
                              <option value="">マイドライブ（最上位）</option>
                              <For each={allKnownFolders()}>
                                {(folder) => <option value={folder.id}>{folder.name}</option>}
                              </For>
                            </select>
                          </label>
                        </Show>

                        <label class="mizuna-drive-subfilter-item">
                          <i>calendar_today</i>
                          <select
                            class="mizuna-drive-subfilter-select"
                            aria-label="日付絞り込み"
                            value={datePreset()}
                            onChange={(e) => setDatePreset(e.currentTarget.value as DateFilterPreset)}
                          >
                            <option value="all">全期間</option>
                            <option value="today">今日</option>
                            <option value="7d">過去7日間</option>
                            <option value="30d">過去30日間</option>
                            <option value="custom">期間を指定</option>
                          </select>
                        </label>

                        <label class="mizuna-drive-subfilter-item">
                          <i>sort</i>
                          <select
                            class="mizuna-drive-subfilter-select"
                            aria-label="並び替え"
                            value={sortKey()}
                            onChange={(e) => setSortKey(e.currentTarget.value as DriveSortKey)}
                          >
                            <option value="newest">新しい順</option>
                            <option value="oldest">古い順</option>
                            <option value="name">名前順</option>
                          </select>
                        </label>

                        <Show when={datePreset() === 'custom'}>
                          <div class="mizuna-drive-date-range">
                            <input
                              type="date"
                              class="mizuna-drive-date-input"
                              aria-label="開始日"
                              value={dateFrom()}
                              onInput={(e) => setDateFrom(e.currentTarget.value)}
                            />
                            <span>〜</span>
                            <input
                              type="date"
                              class="mizuna-drive-date-input"
                              aria-label="終了日"
                              value={dateTo()}
                              onInput={(e) => setDateTo(e.currentTarget.value)}
                            />
                          </div>
                        </Show>
                      </div>
                    </div>
                  </Show>

                  <Show
                    when={
                      !isLoading() &&
                      !errorMessage() &&
                      filteredFolders().length === 0 &&
                      filteredFiles().length === 0
                    }
                  >
                    <div class="mizuna-drive-status">
                      <i>perm_media</i>
                      <span>
                        {searchQuery().trim() || datePreset() !== 'all'
                          ? '条件に一致する画像やフォルダが見つかりませんでした'
                          : t('note.drive_empty')}
                      </span>
                    </div>
                  </Show>

                  <Show when={!isLoading() && !errorMessage() && filteredFolders().length > 0}>
                    <div class="mizuna-drive-picker-folders">
                      <For each={filteredFolders()}>
                        {(folder) => (
                          <button
                            type="button"
                            class="mizuna-drive-picker-folder-btn"
                            onClick={() => handleEnterFolder(folder)}
                          >
                            <i>folder</i>
                            <span class="mizuna-drive-picker-folder-name" title={folder.name}>
                              {folder.name}
                            </span>
                            <i class="mizuna-drive-picker-folder-arrow">chevron_right</i>
                          </button>
                        )}
                      </For>
                    </div>
                  </Show>

                  <Show when={!isLoading() && filteredFiles().length > 0}>
                    <div class="mizuna-drive-grid">
                      <For each={filteredFiles()}>
                        {(file) => {
                          const isAlreadyAttached = () => attachedDriveIds().has(file.id);
                          const isImage = () => isImageMimeType(file.type);
                          const isVideo = () => isVideoMimeType(file.type);
                          const selectedOrder = () => selectedIndexMap().get(file.id);
                          const isSelected = () => Boolean(selectedOrder());

                          return (
                            <button
                              type="button"
                              class={`mizuna-drive-item ${isSelected() ? 'is-selected' : ''} ${
                                isAlreadyAttached() ? 'is-attached' : ''
                              }`}
                              disabled={isAlreadyAttached()}
                              onClick={() => toggleSelectFile(file)}
                              title={file.name}
                            >
                              <Show
                                when={isImage() || Boolean(file.thumbnailUrl)}
                                fallback={
                                  <div class="mizuna-drive-picker-video-placeholder">
                                    <i>{getFileCategoryIcon(file.type, file.name)}</i>
                                    <Show when={!isVideo()}>
                                      <span class="mizuna-media-file-name">{file.name}</span>
                                    </Show>
                                  </div>
                                }
                              >
                                <img
                                  src={isImage() ? file.thumbnailUrl || file.url : file.thumbnailUrl!}
                                  alt={file.name}
                                  loading="lazy"
                                  decoding="async"
                                />
                              </Show>
                              <Show when={isVideo()}>
                                <span class="mizuna-video-thumb-badge" aria-hidden="true">
                                  <i>play_arrow</i>
                                </span>
                              </Show>
                              <Show when={isAlreadyAttached()}>
                                <span class="mizuna-drive-attached-badge">
                                  {t('note.drive_already_attached')}
                                </span>
                              </Show>
                              <Show when={selectedOrder()} keyed>
                                {(order) => (
                                  <span class="mizuna-drive-select-badge">{order}</span>
                                )}
                              </Show>
                            </button>
                          );
                        }}
                      </For>
                    </div>

                    <Show when={hasMore()}>
                      <div class="mizuna-drive-more-wrap">
                        <button
                          type="button"
                          class="mizuna-btn mizuna-btn-outline mizuna-drive-more-btn"
                          onClick={() => loadDriveFiles(false)}
                          disabled={isLoadingMore()}
                        >
                          <Show
                            when={!isLoadingMore()}
                            fallback={<div class="mizuna-spinner small" />}
                          >
                            <i>expand_more</i>
                          </Show>
                          <span>{t('note.drive_load_more')}</span>
                        </button>
                      </div>
                    </Show>
                  </Show>
                </div>
              </Show>
            </div>

            {/* フッター（ステップ2で選択中画像があるときに表示） */}
            <Show when={step() === 'drive' && selectedFiles().length > 0}>
              <div class="mizuna-drive-picker-footer">
                <button
                  type="button"
                  class="mizuna-btn mizuna-btn-primary mizuna-drive-confirm-btn"
                  onClick={handleConfirmSelection}
                >
                  <i>check_circle</i>
                  <span>
                    {t('note.drive_add_selected', { count: selectedFiles().length })}
                  </span>
                </button>
              </div>
            </Show>
          </div>
        </div>
      </Portal>
    </Show>
  );
}
