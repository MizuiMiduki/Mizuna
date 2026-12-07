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

interface DriveImagePickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenLocalFilePicker: () => void;
}

type PickerStep = 'choose' | 'drive';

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
  const [driveFiles, setDriveFiles] = createSignal<MisskeyFile[]>([]);
  const [breadcrumbs, setBreadcrumbs] = createSignal<BreadcrumbItem[]>([
    { id: null, name: 'マイドライブ' },
  ]);
  const [selectedFiles, setSelectedFiles] = createSignal<MisskeyFile[]>([]);
  const [isLoading, setIsLoading] = createSignal(false);
  const [isLoadingMore, setIsLoadingMore] = createSignal(false);
  const [hasMore, setHasMore] = createSignal(false);
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null);

  const currentFolderId = createMemo(() => {
    const trail = breadcrumbs();
    return trail[trail.length - 1]?.id ?? null;
  });

  let backdropRef: HTMLDivElement | undefined;
  let cardRef: HTMLDivElement | undefined;

  const attachedDriveIds = createMemo(() => {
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

  const loadDriveFiles = async (reset = false, targetFolderId: string | null = currentFolderId()) => {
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
          }),
        ]);
        const hasMoreItems = fetched.length > DRIVE_IMAGE_PAGE_SIZE;
        const pageItems = hasMoreItems ? fetched.slice(0, DRIVE_IMAGE_PAGE_SIZE) : fetched;
        setDriveFolders(folders);
        setDriveFiles(pageItems);
        setHasMore(hasMoreItems);
      } else {
        const fetched = await fetchDriveImages(user, {
          limit: DRIVE_IMAGE_PAGE_SIZE + 1,
          untilId,
          folderId: targetFolderId,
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
    void loadDriveFiles(true, folder.id);
  };

  const handleBreadcrumbClick = (index: number) => {
    const trail = breadcrumbs();
    if (index < 0 || index >= trail.length || index === trail.length - 1) return;
    const nextTrail = trail.slice(0, index + 1);
    const targetId = nextTrail[nextTrail.length - 1]?.id ?? null;
    setBreadcrumbs(nextTrail);
    void loadDriveFiles(true, targetId);
  };

  createEffect(
    () => props.isOpen,
    (isOpen) => {
      if (isOpen) {
        // モーダルを開いた時点ではまだ通信せず、まず選択肢を表示する
        setStep('choose');
        setBreadcrumbs([{ id: null, name: 'マイドライブ' }]);
        setDriveFolders([]);
        setDriveFiles([]);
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

    if (attachedImages().length + currentSelected.length >= 16) {
      showToast('画像は16枚までです', 'warning');
      return;
    }

    setSelectedFiles([...currentSelected, file]);
  };

  const handleConfirmSelection = () => {
    const chosen = selectedFiles();
    if (chosen.length === 0) return;
    addAttachedDriveFiles(chosen);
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

                  <Show
                    when={
                      !isLoading() &&
                      !errorMessage() &&
                      driveFolders().length === 0 &&
                      driveFiles().length === 0
                    }
                  >
                    <div class="mizuna-drive-status">
                      <i>perm_media</i>
                      <span>{t('note.drive_empty')}</span>
                    </div>
                  </Show>

                  <Show when={!isLoading() && !errorMessage() && driveFolders().length > 0}>
                    <div class="mizuna-drive-picker-folders">
                      <For each={driveFolders()}>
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

                  <Show when={!isLoading() && driveFiles().length > 0}>
                    <div class="mizuna-drive-grid">
                      <For each={driveFiles()}>
                        {(file) => {
                          const isAlreadyAttached = () => attachedDriveIds().has(file.id);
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
                              <img
                                src={file.thumbnailUrl || file.url}
                                alt={file.name}
                                loading="lazy"
                                decoding="async"
                              />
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
