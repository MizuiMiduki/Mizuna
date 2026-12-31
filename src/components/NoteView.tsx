import { Portal } from '@solidjs/web';
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onSettled,
  Show,
} from 'solid-js';
import {
  getAccountPlatform,
  isBlueskyAccount,
  isMastodonAccount,
  resolveMizunaSignature,
  type AccountGroupPreset,
  type AccountRecord,
  type BlueskySelfLabel,
} from '../db/database';
import { PlatformIcon } from './PlatformIcon';
import { countBlueskyGraphemes, createBlueskyPost } from '../services/blueskyApi';
import { createMastodonStatus } from '../services/mastodonApi';
import { getEffectivePlatformCapabilities } from '../utils/platformCapabilities';
import {
  createAccountGroupPreset,
  filterValidGroupAccountIds,
  removeAccountGroup,
  upsertAccountGroup,
} from '../utils/accountGroups';
import {
  createDriveFolder,
  createMisskeyNote,
  fetchDriveFolders,
  fetchMisskeyChannels,
  fetchServerHashtagList,
  updateMisskeyDriveFileSensitive,
  uploadImagesToDrive,
  type HashtagItem,
  type MisskeyChannel,
  type MisskeyDriveFolder,
  type MisskeyFile,
  type MisskeyNote,
  type MisskeyPollParam,
} from '../services/misskeyApi';
import {
  MAX_THREAD_STEPS,
  useApp,
  type AttachedImageItem,
  type ThreadStepItem,
  type VisibilityType,
} from '../store/appStore';
import {
  getAccountCacheKey,
  prependNoteToHistoryCache,
} from '../store/historyStore';
import { getDisplayAvatarUrl } from '../utils/image';
import { type ImageEditState } from '../utils/imageEditor';
import { comparisonVersion, hasDrivePermission, hasChannelPermission } from '../utils/version';
import { renderMfm, insertMfmTag } from '../utils/mfm';
import { prependHttpsToSchemelessUrls } from '../utils/urlLinks';
import {
  animateModalEnter,
  animateModalLeave,
  animatePop,
  animateViewEnter,
  EASING,
  safeAnimate,
} from '../utils/animation';
import {
  type MfmSuggestion,
  getMfmTriggerInfo,
  filterMfmSuggestions,
  applyMfmSuggestion,
} from '../utils/mfmAutocomplete';
import {
  type HashtagSuggestion,
  getHashtagTriggerInfo,
  filterHashtagSuggestions,
  applyHashtagSuggestion,
  extractHashtagsFromText,
} from '../utils/hashtagAutocomplete';
import {
  applyMentionSuggestion,
  getMentionTriggerInfo,
} from '../utils/mentionAutocomplete';
import { searchDmRecipients, type DmRecipient } from '../services/dmService';
import { getRecentHashtags, addRecentHashtag } from '../utils/hashtagStorage';
import { addRecentEmoji, extractCustomEmojisFromText } from '../utils/customEmojiStorage';
import { getCaretCoordinates } from '../utils/caretCoordinates';
import { HoldHoverTip } from './HoldHoverTip';
import { ModalActions } from './ModalActions';
import { buildToolsEditorPresets, ENABLE_TOOLS_VIDEO_EDIT } from '../utils/toolsBridge';
import {
  formatFileSizeShort,
  getFileCategoryIcon,
  isAudioMimeType,
  isImageMimeType,
  isVideoMimeType,
} from '../utils/fileType';
import { lazyView } from '../utils/lazyView';

const ToolsEditorModal = lazyView(() => import('./ToolsEditorModal'), 'ToolsEditorModal');
const DraftsModal = lazyView(() => import('./DraftsModal'), 'DraftsModal');
const DriveImagePickerModal = lazyView(
  () => import('./DriveImagePickerModal'),
  'DriveImagePickerModal'
);
const CustomEmojiPickerModal = lazyView(
  () => import('./CustomEmojiPickerModal'),
  'CustomEmojiPickerModal'
);

export function NoteView() {
  const {
    accounts,
    currentUser,
    settings,
    updateSettings,
    switchAccount,
    reauthenticateAccount,
    isReauthenticating,
    setCurrentView,
    noteText,
    setNoteText,
    cwText,
    setCwText,
    cwEnabled,
    setCwEnabled,
    pollEnabled,
    setPollEnabled,
    pollChoices,
    setPollChoices,
    pollMultiple,
    setPollMultiple,
    pollExpiredAfter,
    setPollExpiredAfter,
    pollExpirationMode,
    setPollExpirationMode,
    pollCustomDays,
    setPollCustomDays,
    pollCustomHours,
    setPollCustomHours,
    pollCustomMinutes,
    setPollCustomMinutes,
    pollExpiresAtLocal,
    setPollExpiresAtLocal,
    visibility,
    setVisibility,
    localOnly,
    setLocalOnly,
    endMizuna,
    setEndMizuna,
    selectedChannel,
    setSelectedChannel,
    blueskyLabels,
    setBlueskyLabels,
    attachedImages,
    getCompressionProgress,
    addAttachedFiles,
    removeAttachedImage,
    setAttachedImageRawFile,
    toggleAttachedImageSensitive,
    setAttachedImageUploadFolder,
    updateAttachedImageAlt,
    updateAttachedImage,
    revertAttachedImage,
    reorderAttachedImages,
    moveAttachedImage,
    clearNoteForm,
    threadSteps,
    activeThreadIndex,
    getAllThreadSteps,
    addThreadStep,
    switchThreadStep,
    removeThreadStep,
    moveThreadStep,
    consumeSentThreadPrefix,
    drafts,
    draftCount,
    saveCurrentAsDraft,
    pendingOpenDraftsModal,
    setPendingOpenDraftsModal,
    replyTargetNote,
    cancelReply,
    repostDeleteTarget,
    cancelRepostDelete,
    completeRepostDeleteIfNeeded,
    failedPostAccountIds,
    setFailedPostAccountIds,
    showToast,
    openDialog,
    closeDialog,
    pushModalBackHandler,
    t,
  } = useApp();

  const [isDraftsModalOpen, setIsDraftsModalOpen] = createSignal(false);
  const [isFailedAccountsModalOpen, setIsFailedAccountsModalOpen] = createSignal(false);
  const [selectedFailedAccountIds, setSelectedFailedAccountIds] = createSignal<number[]>([]);
  createEffect(
    () => pendingOpenDraftsModal(),
    (shouldOpen) => {
      if (shouldOpen) {
        setIsDraftsModalOpen(true);
        setPendingOpenDraftsModal(false);
      }
    }
  );
  const [isDrivePickerOpen, setIsDrivePickerOpen] = createSignal(false);
  const [isCustomEmojiPickerOpen, setIsCustomEmojiPickerOpen] = createSignal(false);
  const [isInputFocused, setIsInputFocused] = createSignal(false);
  const [isSending, setIsSending] = createSignal(false);
  const [sendingStatus, setSendingStatus] = createSignal('');
  const [previewModalImageId, setPreviewModalImageId] = createSignal<string | null>(null);
  const [uploadFolderId, setUploadFolderId] = createSignal<string | null>(null);
  const [driveFoldersForUpload, setDriveFoldersForUpload] = createSignal<MisskeyDriveFolder[]>([]);
  const [isUploadFolderModalOpen, setIsUploadFolderModalOpen] = createSignal(false);
  const [draftBulkUploadFolderId, setDraftBulkUploadFolderId] = createSignal<string | null>(null);
  const [isCreatingUploadFolder, setIsCreatingUploadFolder] = createSignal(false);
  const [newUploadFolderName, setNewUploadFolderName] = createSignal('');
  const [isSubmittingUploadFolder, setIsSubmittingUploadFolder] = createSignal(false);
  let loadedUploadFoldersAccountId: number | null = null;
  const [playingLightboxVideoId, setPlayingLightboxVideoId] = createSignal<string | null>(null);
  createEffect(
    () => previewModalImageId(),
    () => {
      setPlayingLightboxVideoId(null);
    }
  );
  createEffect(
    () => currentUser()?.id ?? null,
    (accId) => {
      setUploadFolderId(null);
      if (accId !== loadedUploadFoldersAccountId) {
        setDriveFoldersForUpload([]);
        loadedUploadFoldersAccountId = null;
      }
    }
  );

  const failedPostAccounts = createMemo(() => {
    const ids = failedPostAccountIds();
    if (ids.length === 0) return [];
    const accMap = new Map(accounts().map((acc) => [acc.id, acc]));
    return ids.map((id) => accMap.get(id)).filter((acc): acc is AccountRecord => Boolean(acc));
  });

  const handleCreateUploadFolder = async (targetItemId?: string) => {
    const acc = currentUser();
    const name = newUploadFolderName().trim();
    if (isSubmittingUploadFolder()) return;
    if (!name) {
      showToast('フォルダ名を入力してください', 'warning');
      return;
    }
    if (!acc) return;
    setIsSubmittingUploadFolder(true);
    try {
      const created = await createDriveFolder(acc, name, null);
      setDriveFoldersForUpload((prev) => [created, ...prev]);
      if (targetItemId) {
        setAttachedImageUploadFolder(targetItemId, created.id);
      } else {
        setDraftBulkUploadFolderId(created.id);
        setUploadFolderId(created.id);
        for (const item of attachedImages()) {
          if (!item.driveFileId) {
            setAttachedImageUploadFolder(item.id, created.id);
          }
        }
      }
      setNewUploadFolderName('');
      setIsCreatingUploadFolder(false);
      showToast(`フォルダ「${created.name}」を作成しました`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'フォルダの作成に失敗しました', 'error');
    } finally {
      setIsSubmittingUploadFolder(false);
    }
  };

  const previewModalImage = createMemo(() => {
    const id = previewModalImageId();
    if (!id) return null;
    return attachedImages().find((img) => img.id === id) ?? null;
  });

  const currentPreviewIndex = createMemo(() => {
    const id = previewModalImageId();
    if (!id) return -1;
    return attachedImages().findIndex((img) => img.id === id);
  });

  const [lightboxDragX, setLightboxDragX] = createSignal(0);
  const [isLightboxDragging, setIsLightboxDragging] = createSignal(false);

  const handlePrevPreviewImage = () => {
    const images = attachedImages();
    if (images.length <= 1) return;
    const idx = currentPreviewIndex();
    const nextIdx = idx > 0 ? idx - 1 : images.length - 1;
    setIsLightboxDragging(false);
    setLightboxDragX(0);
    setPreviewModalImageId(images[nextIdx].id);
  };

  const handleNextPreviewImage = () => {
    const images = attachedImages();
    if (images.length <= 1) return;
    const idx = currentPreviewIndex();
    const nextIdx = idx < images.length - 1 ? idx + 1 : 0;
    setIsLightboxDragging(false);
    setLightboxDragX(0);
    setPreviewModalImageId(images[nextIdx].id);
  };

  // ライトボックスのスワイプ操作（カルーセルトラックによる指のダイレクト追従とスムーズな物理スナップ）
  let lightboxTouchStartX = 0;
  let lightboxTouchStartY = 0;
  let lightboxTouchLastX = 0;
  let lightboxTouchLastTime = 0;
  let lightboxTouchVelocityX = 0;
  let isLightboxHorizontalSwipe = false;
  let hasLightboxSwiped = false;
  let isLightboxDraggingLocal = false;
  let lightboxDragXLocal = 0;
  let lightboxSwipeResetTimer: any = null;

  const handleLightboxTouchStart = (e: TouchEvent) => {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    lightboxTouchStartX = touch.clientX;
    lightboxTouchStartY = touch.clientY;
    lightboxTouchLastX = touch.clientX;
    lightboxTouchLastTime = Date.now();
    lightboxTouchVelocityX = 0;
    isLightboxHorizontalSwipe = false;
    isLightboxDraggingLocal = true;
    lightboxDragXLocal = 0;
    setIsLightboxDragging(true);
    setLightboxDragX(0);
  };

  const handleLightboxTouchMove = (e: TouchEvent) => {
    if (!isLightboxDraggingLocal || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = touch.clientX - lightboxTouchStartX;
    const dy = touch.clientY - lightboxTouchStartY;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    // 初動判定（水平スワイプか垂直操作か）
    if (!isLightboxHorizontalSwipe && (absX > 6 || absY > 6)) {
      if (absX >= absY) {
        isLightboxHorizontalSwipe = true;
      } else {
        isLightboxDraggingLocal = false;
        lightboxDragXLocal = 0;
        setIsLightboxDragging(false);
        setLightboxDragX(0);
        return;
      }
    }

    if (isLightboxHorizontalSwipe) {
      if (e.cancelable) {
        e.preventDefault();
      }

      const now = Date.now();
      const dt = now - lightboxTouchLastTime;
      if (dt > 10) {
        lightboxTouchVelocityX = (touch.clientX - lightboxTouchLastX) / dt;
        lightboxTouchLastX = touch.clientX;
        lightboxTouchLastTime = now;
      }

      if (absX > 10) {
        hasLightboxSwiped = true;
      }

      const images = attachedImages();
      const idx = currentPreviewIndex();

      let effectiveDx = dx;
      // 1枚のみ、または両端（先頭で右、末尾で左）に引っ張る時はラバーバンド抵抗
      if (images.length <= 1) {
        effectiveDx = dx * 0.25;
      } else if (idx === 0 && dx > 0) {
        effectiveDx = dx * 0.3;
      } else if (idx === images.length - 1 && dx < 0) {
        effectiveDx = dx * 0.3;
      }

      lightboxDragXLocal = effectiveDx;
      setLightboxDragX(effectiveDx);
    }
  };

  const handleLightboxTouchEnd = () => {
    if (!isLightboxDraggingLocal) return;
    isLightboxDraggingLocal = false;
    setIsLightboxDragging(false);

    const dx = lightboxDragXLocal;
    const images = attachedImages();
    const idx = currentPreviewIndex();

    if (!isLightboxHorizontalSwipe || images.length <= 1) {
      setLightboxDragX(0);
      isLightboxHorizontalSwipe = false;
      clearTimeout(lightboxSwipeResetTimer);
      lightboxSwipeResetTimer = setTimeout(() => {
        hasLightboxSwiped = false;
      }, 120);
      return;
    }

    // フリック速度に応じた慣性判定
    const flick = Math.abs(lightboxTouchVelocityX) > 0.25 ? lightboxTouchVelocityX * 120 : 0;
    const projectedX = dx + flick;
    const threshold = 40;

    if (projectedX < -threshold && idx < images.length - 1) {
      // 次の画像へスムーズに遷移
      setPreviewModalImageId(images[idx + 1].id);
    } else if (projectedX > threshold && idx > 0) {
      // 前の画像へスムーズに遷移
      setPreviewModalImageId(images[idx - 1].id);
    }

    // オフセットを0へ戻し、CSS cubic-bezier トランジションで目的のスライドへ吸い付く
    setLightboxDragX(0);
    isLightboxHorizontalSwipe = false;
    clearTimeout(lightboxSwipeResetTimer);
    lightboxSwipeResetTimer = setTimeout(() => {
      hasLightboxSwiped = false;
    }, 120);
  };

  // プレビューモーダル表示中の左右キーナビゲーション
  createEffect(
    () => previewModalImageId(),
    (id) => {
      if (id) {
        const handleLightboxKeyDown = (e: KeyboardEvent) => {
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            handlePrevPreviewImage();
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            handleNextPreviewImage();
          }
        };
        window.addEventListener('keydown', handleLightboxKeyDown);
        return () => window.removeEventListener('keydown', handleLightboxKeyDown);
      }
    }
  );

  // サムネイルのドラッグ＆ドロップ並べ替えステート（マウスおよびタッチ端末対応）
  const [draggedImageId, setDraggedImageId] = createSignal<string | null>(null);
  const [dragOverIndex, setDragOverIndex] = createSignal<number | null>(null);
  let isDraggingItem = false;
  let isLongPressActive = false;
  let longPressTimer: ReturnType<typeof setTimeout> | null = null;
  let touchThumbStartX = 0;
  let touchThumbStartY = 0;
  let touchThumbSourceId: string | null = null;
  let touchThumbSourceIndex = -1;
  let justFinishedDrag = false;

  const cancelLongPress = () => {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  };

  const handleImageDragStart = (e: DragEvent, id: string) => {
    e.stopPropagation();
    setIsDraggingOver(false);
    if (e.dataTransfer) {
      e.dataTransfer.setData('text/plain', id);
      e.dataTransfer.effectAllowed = 'move';
    }
    isDraggingItem = true;
    setDraggedImageId(id);
  };

  const handleImageDragOver = (e: DragEvent, index: number) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'move';
    }
    setDragOverIndex(index);
  };

  const handleImageDrop = (e: DragEvent, dropIndex: number) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
    const sourceId = e.dataTransfer?.getData('text/plain') || draggedImageId();
    if (sourceId) {
      const current = attachedImages();
      const sourceIndex = current.findIndex((item) => item.id === sourceId);
      if (sourceIndex !== -1 && sourceIndex !== dropIndex) {
        const nextIds = current.map((item) => item.id);
        const [moved] = nextIds.splice(sourceIndex, 1);
        nextIds.splice(dropIndex, 0, moved);
        reorderAttachedImages(nextIds);
      }
    }
    setDraggedImageId(null);
    setDragOverIndex(null);
    isDraggingItem = false;
    justFinishedDrag = true;
    setTimeout(() => {
      justFinishedDrag = false;
    }, 150);
  };

  const handleImageDragEnd = () => {
    setDraggedImageId(null);
    setDragOverIndex(null);
    isDraggingItem = false;
    setIsDraggingOver(false);
  };

  // タッチ端末での長押しドラッグ並べ替え（通常スクロール操作を妨げない設計）
  const handleThumbTouchStart = (e: TouchEvent, id: string, index: number) => {
    if (attachedImages().length <= 1) return;
    if (e.touches.length !== 1) return;
    cancelLongPress();
    setIsDraggingOver(false);
    isLongPressActive = false;
    touchThumbStartX = e.touches[0].clientX;
    touchThumbStartY = e.touches[0].clientY;
    touchThumbSourceId = id;
    touchThumbSourceIndex = index;

    // 250ms長押しでドラッグモード開始
    longPressTimer = setTimeout(() => {
      isLongPressActive = true;
      isDraggingItem = true;
      setDraggedImageId(touchThumbSourceId);
      try {
        if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
          navigator.vibrate(30);
        }
      } catch {
        // ignore
      }
    }, 250);
  };

  const handleThumbTouchMove = (e: TouchEvent) => {
    if (!touchThumbSourceId || e.touches.length !== 1) return;
    const clientX = e.touches[0].clientX;
    const clientY = e.touches[0].clientY;
    const dx = clientX - touchThumbStartX;
    const dy = clientY - touchThumbStartY;

    // 長押し前に指が動いた場合はスクロール操作と判定し、タイマーを解除してネイティブスクロールを許可
    if (!isLongPressActive) {
      if (Math.hypot(dx, dy) > 10) {
        cancelLongPress();
        touchThumbSourceId = null;
      }
      return;
    }

    // 長押し成立後はドラッグとして処理し、画面スクロールを停止
    if (e.cancelable) e.preventDefault();
    const el = document.elementFromPoint(clientX, clientY);
    const targetItem = el?.closest('.mizuna-media-item') as HTMLElement | null;
    if (targetItem && targetItem.dataset.index !== undefined) {
      const targetIdx = parseInt(targetItem.dataset.index, 10);
      if (!isNaN(targetIdx)) {
        setDragOverIndex(targetIdx);
      }
    }
  };

  const handleThumbTouchEnd = () => {
    cancelLongPress();
    setIsDraggingOver(false);
    if (isLongPressActive && touchThumbSourceId) {
      const dropIdx = dragOverIndex();
      if (dropIdx !== null && dropIdx !== touchThumbSourceIndex) {
        const current = attachedImages();
        const nextIds = current.map((item) => item.id);
        const [moved] = nextIds.splice(touchThumbSourceIndex, 1);
        nextIds.splice(dropIdx, 0, moved);
        reorderAttachedImages(nextIds);
      }
      justFinishedDrag = true;
      setTimeout(() => {
        justFinishedDrag = false;
      }, 150);
    }
    touchThumbSourceId = null;
    touchThumbSourceIndex = -1;
    isLongPressActive = false;
    isDraggingItem = false;
    setDraggedImageId(null);
    setDragOverIndex(null);
  };

  const [editingImageItem, setEditingImageItem] = createSignal<AttachedImageItem | null>(null);
  const [fetchingDriveImageId, setFetchingDriveImageId] = createSignal<string | null>(null);
  const [isBlueskyLabelPanelOpen, setIsBlueskyLabelPanelOpen] = createSignal(false);

  const BLUESKY_SELF_LABELS: { value: BlueskySelfLabel; label: string }[] = [
    { value: 'sexual', label: '性的表現' },
    { value: 'nudity', label: 'ヌード' },
    { value: 'porn', label: 'アダルト' },
    { value: 'graphic-media', label: '暴力的・グロ' },
  ];

  const toggleBlueskyLabel = (label: BlueskySelfLabel) => {
    setBlueskyLabels((prev) =>
      prev.includes(label) ? prev.filter((item) => item !== label) : [...prev, label]
    );
  };
  const [isDraggingOver, setIsDraggingOver] = createSignal(false);
  const [isAccountPickerOpen, setIsAccountPickerOpen] = createSignal(false);
  const [multiAccountIds, setMultiAccountIds] = createSignal<number[]>([]);

  const targetAccounts = createMemo(() => {
    const ids = multiAccountIds();
    if (ids.length === 0) {
      const u = currentUser();
      return u ? [u] : [];
    }
    const list = accounts().filter((a) => a.id !== undefined && ids.includes(a.id));
    if (list.length > 0) return list;
    const u = currentUser();
    return u ? [u] : [];
  });
  const isMultiAccountMode = createMemo(() => targetAccounts().length > 1);
  const [showPreview, setShowPreview] = createSignal(false);
  const [previewCwRevealed, setPreviewCwRevealed] = createSignal(false);
  const [lastFocusedField, setLastFocusedField] = createSignal<'note' | 'cw'>('note');

  // MFM 予測変換（オートコンプリート）ステート
  const [acActive, setAcActive] = createSignal(false);
  const [acQuery, setAcQuery] = createSignal('');
  const [acStartPos, setAcStartPos] = createSignal(-1);
  const [acIndex, setAcIndex] = createSignal(0);
  const [acField, setAcField] = createSignal<'note' | 'cw'>('note');
  const [acPos, setAcPos] = createSignal<{ top: number; left: number }>({ top: 90, left: 16 });

  const acSuggestions = createMemo(() => filterMfmSuggestions(acQuery()));

  // ハッシュタグ予測変換（オートコンプリート）ステート
  const [htActive, setHtActive] = createSignal(false);
  const [htQuery, setHtQuery] = createSignal('');
  const [htStartPos, setHtStartPos] = createSignal(-1);
  const [htIndex, setHtIndex] = createSignal(0);
  const [htField, setHtField] = createSignal<'note' | 'cw'>('note');
  const [htPos, setHtPos] = createSignal<{ top: number; left: number }>({ top: 90, left: 16 });
  const [serverHashtags, setServerHashtags] = createSignal<HashtagItem[]>([]);
  const [recentHashtags, setRecentHashtags] = createSignal<string[]>([]);
  const [isLoadingHashtags, setIsLoadingHashtags] = createSignal(false);
  let lastHashtagFetchAddress = '';

  // @メンション予測変換（オートコンプリート）ステート
  const [mtActive, setMtActive] = createSignal(false);
  const [mtQuery, setMtQuery] = createSignal('');
  const [mtStartPos, setMtStartPos] = createSignal(-1);
  const [mtIndex, setMtIndex] = createSignal(0);
  const [mtField, setMtField] = createSignal<'note' | 'cw'>('note');
  const [mtPos, setMtPos] = createSignal<{ top: number; left: number }>({ top: 90, left: 16 });
  const [mtSuggestions, setMtSuggestions] = createSignal<DmRecipient[]>([]);
  const [isLoadingMentions, setIsLoadingMentions] = createSignal(false);
  const mentionSearchCache = new Map<string, DmRecipient[]>();
  let mentionSearchTimer: number | undefined;
  let isPopupInteracting = false;
  let popupBlurTimer: number | undefined;
  let popupInteractResetTimer: number | undefined;

  const markPopupInteracting = () => {
    isPopupInteracting = true;
    if (popupBlurTimer) {
      window.clearTimeout(popupBlurTimer);
      popupBlurTimer = undefined;
    }
    if (popupInteractResetTimer) {
      window.clearTimeout(popupInteractResetTimer);
      popupInteractResetTimer = undefined;
    }
  };

  const releasePopupInteracting = () => {
    if (popupInteractResetTimer) {
      window.clearTimeout(popupInteractResetTimer);
    }
    popupInteractResetTimer = window.setTimeout(() => {
      isPopupInteracting = false;
    }, 250);
  };

  const scheduleClosePopupsOnBlur = () => {
    if (popupBlurTimer) {
      window.clearTimeout(popupBlurTimer);
    }
    popupBlurTimer = window.setTimeout(() => {
      if (isPopupInteracting) return;
      setAcActive(false);
      setHtActive(false);
      setMtActive(false);
    }, 200);
  };

  const htSuggestions = createMemo(() =>
    filterHashtagSuggestions(
      settings().is_enable_hashtag ? serverHashtags() : [],
      recentHashtags(),
      htQuery(),
      20
    )
  );

  createEffect(
    () => currentUser()?.address ?? '',
    (address) => {
      if (!address) {
        setServerHashtags([]);
        setRecentHashtags([]);
        lastHashtagFetchAddress = '';
        return;
      }
      setRecentHashtags(getRecentHashtags(address));
      if (lastHashtagFetchAddress !== address) {
        setServerHashtags([]);
        lastHashtagFetchAddress = '';
      }
    }
  );

  const ensureHashtagCandidatesLoaded = async () => {
    const user = currentUser();
    if (!user?.address) return;
    setRecentHashtags(getRecentHashtags(user.address));

    if (!settings().is_enable_hashtag) return;
    if (lastHashtagFetchAddress === user.address || isLoadingHashtags()) return;

    setIsLoadingHashtags(true);
    try {
      const items = await fetchServerHashtagList(user.address);
      if (currentUser()?.address === user.address) {
        setServerHashtags(items);
        lastHashtagFetchAddress = user.address;
      }
    } catch (err) {
      console.warn('Failed to load server hashtag list:', err);
    } finally {
      setIsLoadingHashtags(false);
    }
  };

  const recordUsedHashtags = (address: string, noteBody: string, cwBody: string | null) => {
    if (!address) return;
    const tags = [
      ...extractHashtagsFromText(noteBody),
      ...(cwBody ? extractHashtagsFromText(cwBody) : []),
    ];
    if (tags.length === 0) return;

    let latest = getRecentHashtags(address);
    for (const tag of [...new Set(tags)]) {
      latest = addRecentHashtag(address, tag);
    }
    if (currentUser()?.address === address) {
      setRecentHashtags(latest);
    }
  };

  const recordUsedCustomEmojis = (address: string, noteBody: string, cwBody: string | null) => {
    if (!address) return;
    const emojis = [
      ...extractCustomEmojisFromText(noteBody),
      ...(cwBody ? extractCustomEmojisFromText(cwBody) : []),
    ];
    if (emojis.length === 0) return;

    for (const name of [...new Set(emojis)]) {
      addRecentEmoji(address, name);
    }
  };

  // Androidの戻るボタン対応：画像加工モーダル・プレビュー・アカウントピッカーを戻る操作で安全に閉じる
  createEffect(
    () => editingImageItem(),
    (item) => {
      if (item) {
        const unregister = pushModalBackHandler(() => {
          setEditingImageItem(null);
        });
        return unregister;
      }
    }
  );

  createEffect(
    () => previewModalImageId(),
    (id) => {
      if (id) {
        const unregister = pushModalBackHandler(() => {
          setPreviewModalImageId(null);
        });
        return unregister;
      }
    }
  );

  createEffect(
    () => isAccountPickerOpen(),
    (open) => {
      if (open) {
        const unregister = pushModalBackHandler(() => {
          setIsAccountPickerOpen(false);
        });
        return unregister;
      }
    }
  );

  createEffect(
    () => isUploadFolderModalOpen(),
    (open) => {
      if (open) {
        const unregister = pushModalBackHandler(() => {
          setIsUploadFolderModalOpen(false);
        });
        return unregister;
      }
    }
  );

  createEffect(
    () => isFailedAccountsModalOpen(),
    (open) => {
      if (open) {
        const unregister = pushModalBackHandler(() => {
          setIsFailedAccountsModalOpen(false);
        });
        return unregister;
      }
    }
  );

  let viewContainerRef: HTMLDivElement | undefined;
  let composerRef: HTMLElement | undefined;
  let cwSectionRef: HTMLDivElement | undefined;
  let cwInputRef: HTMLTextAreaElement | undefined;
  let noteInputRef: HTMLTextAreaElement | undefined;
  let fileInputRef: HTMLInputElement | undefined;
  let pickerCardRef: HTMLDivElement | undefined;
  let pickerBackdropRef: HTMLDivElement | undefined;

  const platformCaps = createMemo(() => getEffectivePlatformCapabilities(targetAccounts()));
  const hasBlueskyTarget = createMemo(() => platformCaps().hasBlueskyTarget);

  createEffect(
    () => ({
      acc: currentUser(),
      supportsDrive: platformCaps().supportsDrive,
      hasLocalFiles: attachedImages().some((item) => !item.driveFileId),
    }),
    ({ acc, supportsDrive, hasLocalFiles }) => {
      if (!acc || !supportsDrive || !hasLocalFiles) return;
      const accId = acc.id ?? null;
      if (accId !== null && loadedUploadFoldersAccountId === accId) return;
      loadedUploadFoldersAccountId = accId;
      void fetchDriveFolders(acc, { folderId: null, limit: 50 })
        .then((folders) => {
          if (currentUser()?.id === acc.id) {
            setDriveFoldersForUpload(folders);
          }
        })
        .catch(() => {
          // フォルダ取得失敗時はルートのみ選択可能のままにする
        });
    }
  );

  const mizunaSignature = createMemo(() =>
    resolveMizunaSignature(settings().note_end_mizuna_text)
  );
  const mizunaSignatureCharLen = createMemo(
    () =>
      (platformCaps().usesGraphemeCount
        ? countBlueskyGraphemes(mizunaSignature())
        : mizunaSignature().length) + 1
  );

  const maxCharCount = createMemo(() => {
    const base = platformCaps().maxChars;
    return endMizuna() ? Math.max(1, base - mizunaSignatureCharLen()) : base;
  });
  const isImageSupported = createMemo(() => platformCaps().supportsImageAttachment);
  const noteLength = createMemo(() =>
    platformCaps().usesGraphemeCount ? countBlueskyGraphemes(noteText()) : noteText().length
  );
  const cwLength = createMemo(() => cwText().length);

  const previewNoteText = createMemo(() => {
    const text = noteText();
    if (!endMizuna()) return text;
    const sig = mizunaSignature();
    if (!text) return sig;
    return `${text}\n${sig}`;
  });

  const renderedNoteHtml = createMemo(() => {
    if (!showPreview()) return '';
    const isMainBluesky = isBlueskyAccount(currentUser());
    const text =
      !isMainBluesky && hasBlueskyTarget()
        ? prependHttpsToSchemelessUrls(previewNoteText())
        : previewNoteText();
    return renderMfm(text, null, {
      serverAddress: currentUser()?.address,
      linkifySchemelessUrls: isMainBluesky,
    });
  });
  const renderedCwHtml = createMemo(() => {
    if (!showPreview()) return '';
    const isMainBluesky = isBlueskyAccount(currentUser());
    const text =
      !isMainBluesky && hasBlueskyTarget()
        ? prependHttpsToSchemelessUrls(cwText())
        : cwText();
    return renderMfm(text, null, {
      serverAddress: currentUser()?.address,
      linkifySchemelessUrls: isMainBluesky,
    });
  });

  const handleInsertMfm = (prefix: string, suffix: string, placeholder = '') => {
    const isCw = lastFocusedField() === 'cw' && cwEnabled();
    const targetRef = isCw ? cwInputRef : noteInputRef;
    const currentText = isCw ? cwText() : noteText();
    const setText = isCw ? setCwText : setNoteText;

    if (!targetRef) return;
    const start = targetRef.selectionStart ?? currentText.length;
    const end = targetRef.selectionEnd ?? currentText.length;

    const { newText, newCursorStart, newCursorEnd } = insertMfmTag(
      currentText,
      start,
      end,
      prefix,
      suffix,
      placeholder
    );

    setText(newText);
    setTimeout(() => {
      targetRef.focus();
      targetRef.setSelectionRange(newCursorStart, newCursorEnd);
    }, 0);
  };

  const insertSnippetAtCursor = (snippet: string, ensureLeadingSpace = false) => {
    const isCw = lastFocusedField() === 'cw' && cwEnabled();
    const targetRef = isCw ? cwInputRef : noteInputRef;
    const currentText = isCw ? cwText() : noteText();
    const setText = isCw ? setCwText : setNoteText;

    if (!targetRef) {
      const prefix =
        ensureLeadingSpace && currentText.length > 0 && !/[\s\n]$/.test(currentText) ? ' ' : '';
      setText(currentText + prefix + snippet);
      return;
    }

    const start = targetRef.selectionStart ?? currentText.length;
    const end = targetRef.selectionEnd ?? currentText.length;
    const before = currentText.substring(0, start);
    const after = currentText.substring(end);
    const prefix = ensureLeadingSpace && before.length > 0 && !/[\s\n]$/.test(before) ? ' ' : '';
    const inserted = `${prefix}${snippet}`;
    const nextText = `${before}${inserted}${after}`;
    const nextCursor = start + inserted.length;

    setText(nextText);
    setTimeout(() => {
      targetRef.focus();
      targetRef.setSelectionRange(nextCursor, nextCursor);
    }, 0);
  };

  const handleSelectCustomEmoji = (emojiName: string) => {
    insertSnippetAtCursor(`:${emojiName}: `);
  };

  const openFeatureDisabledDialog = (
    title: string,
    icon: string,
    contentText: string,
    goSettingsLabel: string,
    targetElementId: string
  ) => {
    openDialog({
      title,
      icon,
      tone: 'info',
      contentText,
      buttons: [
        {
          label: goSettingsLabel,
          variant: 'fill',
          onClick: () => {
            closeDialog();
            setCurrentView('settings');
            setTimeout(() => {
              document
                .getElementById(targetElementId)
                ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }, 150);
          },
        },
        {
          label: '閉じる',
          variant: 'border',
          onClick: () => closeDialog(),
        },
      ],
    });
  };

  const handleOpenCustomEmoji = () => {
    if (!settings().is_enable_custom_emoji) {
      openFeatureDisabledDialog(
        t('note.custom_emoji_dialog_title'),
        'add_reaction',
        t('note.custom_emoji_dialog_desc'),
        t('note.custom_emoji_dialog_go_settings'),
        'setting_enable_custom_emoji'
      );
      return;
    }

    if (!currentUser()) {
      showToast(t('note.custom_emoji_no_account'), 'warning');
      return;
    }

    setIsCustomEmojiPickerOpen(true);
  };

  const handlePreviewClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    const anchor = target?.closest('a[href]') as HTMLAnchorElement | null;
    if (!anchor) return;

    const href = anchor.getAttribute('href') || anchor.href;
    if (!href) return;

    e.preventDefault();
    e.stopPropagation();

    let resolvedUrl = href;
    try {
      const parsed = new URL(href, window.location.origin);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return;
      }
      resolvedUrl = parsed.href;
    } catch {
      return;
    }

    openDialog({
      title: t('note.preview_link_confirm_title'),
      icon: 'open_in_new',
      tone: 'info',
      contentText: t('note.preview_link_confirm_desc', { url: resolvedUrl }),
      buttons: [
        {
          label: t('note.preview_link_open'),
          variant: 'fill',
          onClick: () => {
            closeDialog();
            window.open(resolvedUrl, '_blank', 'noopener,noreferrer');
          },
        },
        {
          label: t('common.cancel'),
          variant: 'border',
          onClick: () => closeDialog(),
        },
      ],
    });
  };

  const updateAutocompletePosition = (
    targetEl: HTMLTextAreaElement,
    triggerPos: number,
    setPos: (pos: { top: number; left: number }) => void = setAcPos
  ) => {
    if (!composerRef) return;
    try {
      const caret = getCaretCoordinates(targetEl, triggerPos);
      const targetRect = targetEl.getBoundingClientRect();
      const composerRect = composerRef.getBoundingClientRect();

      if (composerRect.width === 0 || composerRect.height === 0) {
        setPos({ top: 90, left: 16 });
        return;
      }

      // Exact pixel position of the trigger character inside the composer card
      const caretTopInComposer = targetRect.top - composerRect.top + (caret.top - targetEl.scrollTop);
      const caretLeftInComposer = targetRect.left - composerRect.left + (caret.left - targetEl.scrollLeft);
      const lineHeight = caret.height || 26;

      const popupHeight = 132;
      const popupWidth = 160;

      // Determine vertical placement: below by default, or above if close to bottom
      let top: number;
      const spaceBelow = composerRect.height - (caretTopInComposer + lineHeight);
      if (spaceBelow >= popupHeight + 8 || caretTopInComposer < popupHeight + 8) {
        // Position below the line being typed (with a 4px cushion)
        top = caretTopInComposer + lineHeight + 4;
      } else {
        // Position above the line being typed (with a 4px cushion)
        top = Math.max(6, caretTopInComposer - popupHeight - 4);
      }

      // Horizontal clamp within composer bounds
      const maxLeft = Math.max(8, composerRect.width - popupWidth - 12);
      const left = Math.max(8, Math.min(caretLeftInComposer, maxLeft));

      setPos({ top, left });
    } catch {
      setPos({ top: 90, left: 16 });
    }
  };

  const handleCheckAutocomplete = (field: 'note' | 'cw', text: string, targetEl: HTMLTextAreaElement) => {
    const cursorPos = targetEl.selectionStart ?? text.length;
    if (platformCaps().supportsMfm) {
      const { active, query, startPos } = getMfmTriggerInfo(text, cursorPos);
      if (active) {
        setAcActive(true);
        setAcQuery(query);
        setAcStartPos(startPos);
        setAcIndex(0);
        setAcField(field);
        setHtActive(false);
        updateAutocompletePosition(targetEl, startPos, setAcPos);
        return;
      }
    }

    setAcActive(false);

    const ht = getHashtagTriggerInfo(text, cursorPos);
    if (ht.active) {
      setHtActive(true);
      setHtQuery(ht.query);
      setHtStartPos(ht.startPos);
      setHtIndex(0);
      setHtField(field);
      updateAutocompletePosition(targetEl, ht.startPos, setHtPos);
      void ensureHashtagCandidatesLoaded();
      setMtActive(false);
    } else {
      setHtActive(false);
    }

    if (settings().is_enable_mention_autocomplete && !ht.active) {
      const mt = getMentionTriggerInfo(text, cursorPos);
      if (mt.active) {
        setMtActive(true);
        setMtQuery(mt.query);
        setMtStartPos(mt.startPos);
        setMtIndex(0);
        setMtField(field);
        updateAutocompletePosition(targetEl, mt.startPos, setMtPos);

        const user = currentUser();
        const cacheKey = `${user?.id ?? 'none'}:${mt.query.toLowerCase()}`;
        const cached = mentionSearchCache.get(cacheKey);
        if (cached) {
          setMtSuggestions(cached);
          setIsLoadingMentions(false);
        } else if (user) {
          if (mentionSearchTimer) window.clearTimeout(mentionSearchTimer);
          setIsLoadingMentions(true);
          const queryVal = mt.query;
          mentionSearchTimer = window.setTimeout(async () => {
            try {
              const list = await searchDmRecipients(user, queryVal, 8);
              mentionSearchCache.set(cacheKey, list);
              if (mtActive() && mtQuery() === queryVal) {
                setMtSuggestions(list);
              }
            } catch {
              if (mtActive() && mtQuery() === queryVal) {
                setMtSuggestions([]);
              }
            } finally {
              setIsLoadingMentions(false);
            }
          }, 260);
        }
        return;
      }
    }
    setMtActive(false);
  };

  const handleApplyMentionSuggestion = (
    _field: 'note' | 'cw',
    suggestion: DmRecipient,
    targetRef: HTMLTextAreaElement,
    currentText: string,
    setText: (v: string) => void
  ) => {
    const cursorPos = targetRef.selectionStart ?? currentText.length;
    const { newText, newCursorPos } = applyMentionSuggestion(
      currentText,
      mtStartPos(),
      cursorPos,
      suggestion.acct
    );
    setText(newText);
    setMtActive(false);

    setTimeout(() => {
      targetRef.focus();
      targetRef.setSelectionRange(newCursorPos, newCursorPos);
    }, 0);
  };

  const handleApplySuggestion = (
    _field: 'note' | 'cw',
    suggestion: MfmSuggestion,
    targetRef: HTMLTextAreaElement,
    currentText: string,
    setText: (v: string) => void
  ) => {
    const cursorPos = targetRef.selectionStart ?? currentText.length;
    const { newText, newCursorPos } = applyMfmSuggestion(
      currentText,
      acStartPos(),
      cursorPos,
      suggestion
    );
    setText(newText);
    setAcActive(false);

    setTimeout(() => {
      targetRef.focus();
      targetRef.setSelectionRange(newCursorPos, newCursorPos);
    }, 0);
  };

  const handleApplyHashtagSuggestion = (
    _field: 'note' | 'cw',
    suggestion: HashtagSuggestion,
    targetRef: HTMLTextAreaElement,
    currentText: string,
    setText: (v: string) => void
  ) => {
    const cursorPos = targetRef.selectionStart ?? currentText.length;
    const { newText, newCursorPos } = applyHashtagSuggestion(
      currentText,
      htStartPos(),
      cursorPos,
      suggestion.tag
    );
    setText(newText);
    setHtActive(false);

    setTimeout(() => {
      targetRef.focus();
      targetRef.setSelectionRange(newCursorPos, newCursorPos);
    }, 0);
  };

  const handleTextareaKeyDown = (
    e: KeyboardEvent,
    field: 'note' | 'cw',
    text: string,
    setText: (v: string) => void,
    targetRef: HTMLTextAreaElement | undefined
  ) => {
    if (acActive() && acField() === field) {
      const list = acSuggestions();
      if (list.length > 0) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setAcIndex((prev) => (prev + 1) % list.length);
          return;
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          setAcIndex((prev) => (prev - 1 + list.length) % list.length);
          return;
        } else if (e.key === 'Enter' || e.key === 'Tab') {
          e.preventDefault();
          const selected = list[acIndex()];
          if (selected && targetRef) {
            handleApplySuggestion(field, selected, targetRef, text, setText);
          }
          return;
        } else if (e.key === 'Escape') {
          e.preventDefault();
          setAcActive(false);
          return;
        }
      }
    }

    if (htActive() && htField() === field) {
      const list = htSuggestions();
      if (e.key === 'Escape') {
        e.preventDefault();
        setHtActive(false);
        return;
      }
      if (list.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHtIndex((prev) => (prev + 1) % list.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHtIndex((prev) => (prev - 1 + list.length) % list.length);
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const selected = list[htIndex()];
        if (selected && targetRef) {
          handleApplyHashtagSuggestion(field, selected, targetRef, text, setText);
        }
      }
    }

    if (mtActive() && mtField() === field) {
      const list = mtSuggestions();
      if (e.key === 'Escape') {
        e.preventDefault();
        setMtActive(false);
        return;
      }
      if (list.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMtIndex((prev) => (prev + 1) % list.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMtIndex((prev) => (prev - 1 + list.length) % list.length);
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const selected = list[mtIndex()];
        if (selected && targetRef) {
          handleApplyMentionSuggestion(field, selected, targetRef, text, setText);
        }
      }
    }
  };

  const noteProgressPercent = createMemo(() =>
    Math.min(100, (noteLength() / maxCharCount()) * 100)
  );

  const noteZeroPadding = createMemo(() => {
    const digits = noteLength().toString().length;
    const count = Math.max(0, 5 - digits);
    return '0'.repeat(count);
  });

  const cwZeroPadding = createMemo(() => {
    const digits = cwLength().toString().length;
    const count = Math.max(0, 4 - digits);
    return '0'.repeat(count);
  });

  const noteCountStatus = createMemo(() => {
    const len = noteLength();
    const max = maxCharCount();
    if (len > max) return 'is-danger';
    if (len >= max * 0.9) return 'is-warning';
    return '';
  });

  const cwCountStatus = createMemo(() => {
    const len = cwLength();
    if (len >= 100) return 'is-danger';
    if (len >= 90) return 'is-warning';
    return '';
  });

  // CWエリア開閉のアニメーション
  createEffect(
    () => cwEnabled(),
    (open) => {
      if (!cwSectionRef) return;
      if (open) {
        safeAnimate(
          cwSectionRef,
          [
            { opacity: 0, transform: 'translateY(-6px)' },
            { opacity: 1, transform: 'translateY(0)' },
          ],
          { duration: 240, easing: EASING.outCubic }
        );
      }
    }
  );

  // ノート送信処理（通常投稿・スレッド連続投稿共通）
  const handleSendNote = async () => {
    if (isSending()) return;
    const user = currentUser();
    if (!user) {
      showToast(t('note.no_account'), 'error');
      return;
    }

    const targets = targetAccounts();
    if (targets.length === 0) {
      showToast(t('note.no_account'), 'error');
      return;
    }

    const steps = getAllThreadSteps();
    const isThread = steps.length > 1;
    const caps = platformCaps();
    const useEndMizuna = endMizuna();
    const baseMaxChars = caps.maxChars;

    // 全ステップの事前バリデーション
    const stepPolls: (MisskeyPollParam | undefined)[] = [];
    for (let idx = 0; idx < steps.length; idx++) {
      const step = steps[idx];
      const includeCw = caps.supportsCw && step.cwEnabled;
      const includePoll = caps.supportsPoll && step.pollEnabled;

      if (includeCw) {
        const trimmedCw = step.cwText.replace(/[\s\u3000]/g, '');
        if (trimmedCw.length === 0) {
          if (isThread) switchThreadStep(idx);
          showToast(t('note.empty_desc'), 'warning', t('note.cw_empty'));
          return;
        }
        if (trimmedCw.length > 100) {
          if (isThread) switchThreadStep(idx);
          showToast(t('note.cw_limit'), 'warning', t('note.cw_too_long'));
          return;
        }
      }

      const trimmedNote = step.text.replace(/[\s\u3000]/g, '');
      if (trimmedNote.length === 0 && !includePoll && step.attachedImages.length === 0) {
        if (isThread) switchThreadStep(idx);
        showToast(t('note.empty_desc'), 'warning', t('note.empty'));
        return;
      }

      let pollParam: MisskeyPollParam | undefined;
      if (includePoll) {
        const validChoices = step.pollChoices
          .map((c) => c.trim())
          .filter((c) => c.length > 0);
        if (validChoices.length < 2) {
          if (isThread) switchThreadStep(idx);
          showToast(t('note.poll_min_choices_desc'), 'warning', t('note.poll_min_choices'));
          return;
        }

        if (step.pollExpirationMode === 'custom_duration') {
          const days = Math.max(0, Number(step.pollCustomDays) || 0);
          const hours = Math.max(0, Number(step.pollCustomHours) || 0);
          const minutes = Math.max(0, Number(step.pollCustomMinutes) || 0);
          const totalMs = ((days * 24 + hours) * 60 + minutes) * 60_000;
          if (!Number.isFinite(totalMs) || totalMs < 60_000) {
            if (isThread) switchThreadStep(idx);
            showToast(t('note.poll_invalid_duration_desc'), 'warning', t('note.poll_invalid_expiration'));
            return;
          }
          pollParam = {
            choices: validChoices.slice(0, 10),
            multiple: step.pollMultiple,
            expiredAfter: Math.round(totalMs),
          };
        } else if (step.pollExpirationMode === 'datetime') {
          const localStr = step.pollExpiresAtLocal;
          const ts = localStr ? new Date(localStr).getTime() : NaN;
          if (!Number.isFinite(ts) || ts <= Date.now()) {
            if (isThread) switchThreadStep(idx);
            showToast(t('note.poll_invalid_datetime_desc'), 'warning', t('note.poll_invalid_expiration'));
            return;
          }
          pollParam = {
            choices: validChoices.slice(0, 10),
            multiple: step.pollMultiple,
            expiresAt: ts,
          };
        } else {
          pollParam = {
            choices: validChoices.slice(0, 10),
            multiple: step.pollMultiple,
            expiredAfter: step.pollExpiredAfter,
          };
        }
      }
      stepPolls.push(pollParam);

      const isLastStep = idx === steps.length - 1;
      const stepMaxChars = useEndMizuna && isLastStep ? Math.max(1, baseMaxChars - 14) : baseMaxChars;
      const stepLen = caps.usesGraphemeCount ? countBlueskyGraphemes(step.text) : step.text.length;
      if (stepLen > stepMaxChars) {
        if (isThread) switchThreadStep(idx);
        showToast(t('note.too_long'), 'warning');
        return;
      }

      const images = step.attachedImages;
      if (images.length > 0) {
        const videoCount = images.filter((item) => isVideoMimeType(item.file.type, item.name)).length;
        if (videoCount > 0 && targets.some((acc) => isBlueskyAccount(acc))) {
          if (videoCount > 1 || images.length > 1) {
            if (isThread) switchThreadStep(idx);
            showToast(
              'Bluesky は 1 回の投稿につき動画 1 本のみ（画像との混在不可）対応しています',
              'warning'
            );
            return;
          }
        }
        const hasAudio = images.some((item) => isAudioMimeType(item.file.type, item.name));
        if (hasAudio && targets.some((acc) => isBlueskyAccount(acc))) {
          if (isThread) switchThreadStep(idx);
          showToast('Bluesky への音声投稿は現在未対応です', 'warning');
          return;
        }
        const hasGenericFile = images.some(
          (item) =>
            !isImageMimeType(item.file.type, item.name) &&
            !isVideoMimeType(item.file.type, item.name) &&
            !isAudioMimeType(item.file.type, item.name)
        );
        if (hasGenericFile && targets.some((acc) => isBlueskyAccount(acc) || isMastodonAccount(acc))) {
          if (isThread) switchThreadStep(idx);
          showToast('Bluesky / Mastodon は画像・動画以外のファイル投稿に対応していません', 'warning');
          return;
        }
        if (targets.length === 1) {
          if (
            !isBlueskyAccount(targets[0]) &&
            !isMastodonAccount(targets[0]) &&
            !hasDrivePermission(targets[0].add_mizuna_versinon)
          ) {
            if (isThread) switchThreadStep(idx);
            showToast(
              'Mizuna 3.5.0以上のバージョンでアカウントを追加してください',
              'warning',
              'このアカウントでは画像付きノートが出来ません'
            );
            return;
          }
        } else {
          const unsupported = targets.filter(
            (acc) =>
              !isBlueskyAccount(acc) &&
              !isMastodonAccount(acc) &&
              !hasDrivePermission(acc.add_mizuna_versinon)
          );
          if (unsupported.length > 0) {
            if (isThread) switchThreadStep(idx);
            showToast(
              t('note.multi_image_unsupported', {
                accounts: unsupported.map((a) => `@${a.username}`).join(', '),
              }),
              'warning'
            );
            return;
          }
        }
      }
    }

    setIsSending(true);
    try {
      const includesBluesky = targets.some((acc) => isBlueskyAccount(acc));
      const needsOtherAccountDriveFetch = targets.some((acc) => acc.id !== user.id);

      // ステップごとにドライブファイルを必要に応じて事前取得するキャッシュ
      const driveFetchedByStep = new Map<string, Map<string, File>>();
      const getDriveFetchedFilesForStep = async (step: ThreadStepItem) => {
        const cached = driveFetchedByStep.get(step.id);
        if (cached) return cached;
        const map = new Map<string, File>();
        const driveItemsToFetch = needsOtherAccountDriveFetch
          ? step.attachedImages.filter((item) => Boolean(item.driveFileId))
          : [];
        if (driveItemsToFetch.length > 0) {
          setSendingStatus('ドライブファイルを取得中...');
          await Promise.all(
            driveItemsToFetch.map(async (item) => {
              const res = await fetch(item.dataUrl);
              if (!res.ok) {
                throw new Error(`ドライブファイルの取得に失敗しました (HTTP ${res.status})`);
              }
              const blob = await res.blob();
              map.set(
                item.id,
                new File([blob], item.name || 'drive_file', {
                  type: blob.type || item.file.type || 'application/octet-stream',
                })
              );
            })
          );
        }
        driveFetchedByStep.set(step.id, map);
        return map;
      };

      const sendSingleStepToAccount = async (
        targetAcc: AccountRecord,
        step: ThreadStepItem,
        stepIdx: number,
        replyNote: MisskeyNote | null,
        onStatus?: (status: string) => void
      ): Promise<MisskeyNote> => {
        const images = step.attachedImages;
        const driveFetchedFiles = await getDriveFetchedFilesForStep(step);
        const isLastStep = stepIdx === steps.length - 1;
        const stepEndMizuna = useEndMizuna && isLastStep;
        const pollParam = stepPolls[stepIdx];

        const localFiles: File[] = [];
        const localFileAlts: string[] = [];
        for (const item of images) {
          if (!item.driveFileId) {
            localFiles.push(item.compressedFile ?? item.file);
            localFileAlts.push(item.alt ?? '');
          }
        }
        const allTargetFiles: File[] = images.map((item) =>
          item.driveFileId
            ? driveFetchedFiles.get(item.id) ?? item.file
            : item.compressedFile ?? item.file
        );
        const allTargetAlts: string[] = images.map((item) => item.alt ?? '');

        const filesToSend = targetAcc.id === user.id && targets.length === 1 ? localFiles : allTargetFiles;
        const altsToSend = targetAcc.id === user.id && targets.length === 1 ? localFileAlts : allTargetAlts;

        const rawNote = step.text;
        const rawCw = step.cwText;
        const misskeyNoteText =
          targets.length > 1 && includesBluesky ? prependHttpsToSchemelessUrls(rawNote) : rawNote;
        const misskeyCwText = step.cwEnabled
          ? targets.length > 1 && includesBluesky && rawCw
            ? prependHttpsToSchemelessUrls(rawCw)
            : rawCw
          : null;

        let createdNote: MisskeyNote;
        if (isBlueskyAccount(targetAcc)) {
          const fallbackFiles: MisskeyFile[] = images.map((item) => ({
            id: item.driveFileId || item.id,
            url: item.dataUrl,
            thumbnailUrl: item.thumbUrl || item.dataUrl,
            name: item.name,
            type: item.file.type || 'image/webp',
            size: item.compressedSize ?? item.originalSize,
          }));
          createdNote = await createBlueskyPost(
            targetAcc,
            rawNote,
            step.cwEnabled ? rawCw : null,
            stepEndMizuna,
            {
              files: filesToSend,
              fileAlts: altsToSend,
              selfLabels: step.blueskyLabels,
              fallbackFiles,
              replyNote,
              mizunaSignature: mizunaSignature(),
            }
          );
        } else if (isMastodonAccount(targetAcc)) {
          const fallbackFiles: MisskeyFile[] = images.map((item) => ({
            id: item.driveFileId || item.id,
            url: item.dataUrl,
            thumbnailUrl: item.thumbUrl || item.dataUrl,
            name: item.name,
            type: item.file.type || 'image/webp',
            size: item.compressedSize ?? item.originalSize,
          }));
          createdNote = await createMastodonStatus(
            targetAcc,
            misskeyNoteText,
            misskeyCwText,
            visibility(),
            stepEndMizuna,
            {
              files: filesToSend,
              fileAlts: altsToSend,
              fallbackFiles,
              replyNote,
              poll: pollParam,
              mizunaSignature: mizunaSignature(),
            }
          );
        } else {
          let fileIds: string[] | undefined;
          if (images.length > 0) {
            const canReuseMainDriveIds = targetAcc.id === user.id;
            const filesToUpload: File[] = [];
            const sensitiveToUpload: boolean[] = [];
            const foldersToUpload: (string | null)[] = [];
            for (const item of images) {
              if (canReuseMainDriveIds && item.driveFileId) continue;
              filesToUpload.push(
                item.driveFileId
                  ? driveFetchedFiles.get(item.id) ?? item.file
                  : item.compressedFile ?? item.file
              );
              sensitiveToUpload.push(Boolean(item.isSensitive));
              foldersToUpload.push(item.uploadFolderId ?? uploadFolderId() ?? null);
            }

            let uploadedIds: string[] = [];
            if (filesToUpload.length > 0) {
              const imageRate = Math.min(90, Math.max(0, settings().image_compression_rate ?? 25));
              uploadedIds = await uploadImagesToDrive(
                filesToUpload,
                targetAcc,
                onStatus,
                sensitiveToUpload,
                canReuseMainDriveIds ? foldersToUpload : undefined,
                {
                  skipCompression: settings().image_compression_enabled === false,
                  imageQuality: Math.min(1, Math.max(0.1, (100 - imageRate) / 100)),
                }
              );
            }
            if (canReuseMainDriveIds) {
              const driveSensitiveUpdates = images.filter(
                (item) =>
                  Boolean(item.driveFileId) &&
                  Boolean(item.isSensitive) !== Boolean(item.initialDriveSensitive)
              );
              if (driveSensitiveUpdates.length > 0) {
                await Promise.all(
                  driveSensitiveUpdates.map((item) =>
                    updateMisskeyDriveFileSensitive(
                      targetAcc,
                      item.driveFileId!,
                      Boolean(item.isSensitive)
                    )
                  )
                );
              }
            }
            let uploadCursor = 0;
            fileIds = images.map((item) => {
              if (canReuseMainDriveIds && item.driveFileId) {
                return item.driveFileId;
              }
              return uploadedIds[uploadCursor++];
            });
          }

          const fallbackFiles: MisskeyFile[] = images.map((item, idx) => ({
            id: fileIds?.[idx] || item.driveFileId || item.id,
            url: item.dataUrl,
            thumbnailUrl: item.thumbUrl || item.dataUrl,
            name: item.name,
            type: item.file.type || 'image/webp',
            size: item.compressedSize ?? item.originalSize,
            ...(item.isSensitive ? { isSensitive: true } : {}),
          }));

          const activeChannelTarget =
            targets.length === 1 && stepIdx === 0 && !replyNote && caps.supportsChannels
              ? selectedChannel()
              : null;

          createdNote = await createMisskeyNote(
            targetAcc,
            misskeyNoteText,
            misskeyCwText,
            visibility(),
            stepEndMizuna,
            fileIds,
            replyNote?.id,
            {
              replyNote,
              files: fallbackFiles,
              localOnly: localOnly(),
              poll: pollParam,
              channelId: activeChannelTarget?.id ?? null,
              channel: activeChannelTarget,
              mizunaSignature: mizunaSignature(),
            }
          );
        }

        prependNoteToHistoryCache(getAccountCacheKey(targetAcc), createdNote);
        recordUsedHashtags(targetAcc.address, rawNote, step.cwEnabled ? rawCw : null);
        if (!isBlueskyAccount(targetAcc)) {
          recordUsedCustomEmojis(targetAcc.address, misskeyNoteText, misskeyCwText);
        }
        return createdNote;
      };

      if (targets.length === 1) {
        const targetAcc = targets[0];
        let currentReplyNote: MisskeyNote | null = replyTargetNote();
        let sentCount = 0;

        try {
          for (let i = 0; i < steps.length; i++) {
            setSendingStatus(
              isThread ? `${t('note.submitting')} (${i + 1}/${steps.length})` : t('note.submitting')
            );
            const created = await sendSingleStepToAccount(
              targetAcc,
              steps[i],
              i,
              currentReplyNote,
              (status) => setSendingStatus(isThread ? `${status} (${i + 1}/${steps.length})` : status)
            );
            currentReplyNote = created;
            sentCount++;
          }
        } catch (err) {
          if (isThread && sentCount > 0) {
            console.error('Thread partial failure:', err);
            consumeSentThreadPrefix(sentCount);
            showToast(
              t('note.thread_partial_failed', { sent: sentCount, failedIndex: sentCount + 1 }),
              'warning'
            );
            return;
          }
          throw err;
        }

        showToast(
          isThread ? t('note.thread_sent', { count: steps.length }) : t('note.sent'),
          'success'
        );
        setFailedPostAccountIds([]);
        clearNoteForm(false);
        setUploadFolderId(null);
        setMultiAccountIds([]);
        cancelReply();
        await completeRepostDeleteIfNeeded();
        setShowPreview(false);
        if (fileInputRef) {
          fileInputRef.value = '';
        }
      } else {
        let completedTargets = 0;
        const totalTargets = targets.length;
        setSendingStatus(`${t('note.submitting')} (0/${totalTargets})`);

        const results = await Promise.allSettled(
          targets.map(async (targetAcc) => {
            try {
              let currentReplyNote: MisskeyNote | null = null;
              for (let i = 0; i < steps.length; i++) {
                currentReplyNote = await sendSingleStepToAccount(
                  targetAcc,
                  steps[i],
                  i,
                  currentReplyNote
                );
              }
              return targetAcc;
            } finally {
              completedTargets++;
              setSendingStatus(`${t('note.submitting')} (${completedTargets}/${totalTargets})`);
            }
          })
        );

        const failedIds: number[] = [];
        const succeededIds: number[] = [];
        results.forEach((res, idx) => {
          const accId = targets[idx].id;
          if (res.status === 'fulfilled') {
            if (accId !== undefined) succeededIds.push(accId);
          } else {
            if (accId !== undefined) failedIds.push(accId);
          }
        });
        const successCount = succeededIds.length;

        if (failedIds.length === 0) {
          showToast(t('note.multi_sent', { count: successCount }), 'success');
          setFailedPostAccountIds([]);
          clearNoteForm(false);
          setMultiAccountIds([]);
          cancelReply();
          await completeRepostDeleteIfNeeded();
          setShowPreview(false);
          if (fileInputRef) {
            fileInputRef.value = '';
          }
        } else if (successCount > 0) {
          setFailedPostAccountIds((prev) => {
            const remaining = prev.filter((id) => !succeededIds.includes(id));
            return Array.from(new Set([...remaining, ...failedIds]));
          });
          showToast(
            t('note.multi_partial_sent', {
              success: successCount,
              failed: failedIds.length,
            }),
            'warning'
          );
          setMultiAccountIds(failedIds);
        } else {
          setFailedPostAccountIds((prev) => Array.from(new Set([...prev, ...failedIds])));
          showToast(t('note.send_failed'), 'error');
        }
      }
    } catch (err) {
      console.error('Send note error:', err);
      const targetIds = targets
        .map((acc) => acc.id)
        .filter((id): id is number => id !== undefined);
      if (targetIds.length > 0) {
        setFailedPostAccountIds((prev) => Array.from(new Set([...prev, ...targetIds])));
      }
      showToast(t('note.send_failed'), 'error');
    } finally {
      setIsSending(false);
      setSendingStatus('');
    }
  };

  // キーボードショートカット (Ctrl + Alt + Key)
  onSettled(() => {
    animateViewEnter(viewContainerRef, 14);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.altKey) {
        switch (event.key.toLowerCase()) {
          case 'enter':
            event.preventDefault();
            handleSendNote();
            break;
          case 'p':
            event.preventDefault();
            setVisibility('public');
            break;
          case 'h':
            event.preventDefault();
            setVisibility('home');
            break;
          case 'f':
            event.preventDefault();
            setVisibility('followers');
            break;
          case 'w':
            event.preventDefault();
            setCwEnabled((prev) => !prev);
            break;
          case 'k':
            event.preventDefault();
            setShowPreview((prev) => !prev);
            break;
          case 'm':
            event.preventDefault();
            setEndMizuna((prev) => !prev);
            break;
          case 'l':
            event.preventDefault();
            setLocalOnly((prev) => !prev);
            break;
          case 'v':
            event.preventDefault();
            if (isImageSupported()) {
              fileInputRef?.click();
            } else {
              showToast(
                'Mizuna 3.5.0以上のバージョンでアカウントを追加してください',
                'warning',
                'このアカウントでは画像付きノートが出来ません'
              );
            }
            break;
          case 'c':
            event.preventDefault();
            clearNoteForm(true);
            if (fileInputRef) fileInputRef.value = '';
            break;
          case 's':
            event.preventDefault();
            saveCurrentAsDraft();
            break;
          case 'd':
            event.preventDefault();
            setIsDraftsModalOpen((prev) => !prev);
            break;
          case 'i':
            event.preventDefault();
            noteInputRef?.focus();
            break;
          case 'o':
            event.preventDefault();
            if (!cwEnabled()) setCwEnabled(true);
            setTimeout(() => cwInputRef?.focus(), 50);
            break;
        }
      }
    };

    const handleResize = () => {
      if (acActive()) {
        const targetEl = acField() === 'cw' ? cwInputRef : noteInputRef;
        if (targetEl) {
          updateAutocompletePosition(targetEl, acStartPos());
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);
    return () => {
      cancelLongPress();
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  });

  const handleOpenPreview = (item: AttachedImageItem) => {
    if (isDraggingItem || justFinishedDrag || draggedImageId()) return;
    setPreviewModalImageId(item.id);
    setTimeout(() => {
      const el = document.getElementById('modalImage');
      if (el) {
        safeAnimate(
          el,
          [
            { transform: 'scale(0.88)', opacity: 0 },
            { transform: 'scale(1)', opacity: 1 },
          ],
          {
            duration: 240,
            easing: EASING.outBack,
          }
        );
      }
    }, 10);
  };

  const handleOpenImageEditor = async (item: AttachedImageItem) => {
    if (item.rawFile && item.rawFile.size > 0) {
      setEditingImageItem(item);
      return;
    }
    if (fetchingDriveImageId()) return;

    setFetchingDriveImageId(item.id);
    try {
      const res = await fetch(item.dataUrl);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const blob = await res.blob();
      if (blob.size === 0) {
        throw new Error('Empty image blob');
      }
      const fetchedFile = new File([blob], item.name, {
        type: blob.type || item.file.type || 'image/png',
      });
      setAttachedImageRawFile(item.id, fetchedFile);
      setEditingImageItem({ ...item, rawFile: fetchedFile });
    } catch (err) {
      console.error('Failed to fetch drive image for editing:', err);
      showToast(
        'サーバーのCORS制限などにより画像を取得できませんでした',
        'error',
        '画像編集エラー'
      );
    } finally {
      setFetchingDriveImageId(null);
    }
  };

  const handleSaveEditedImage = (
    id: string,
    editedFile: File,
    editState?: ImageEditState,
    toolsMeta?: { appliedExifFrame?: boolean }
  ) => {
    updateAttachedImage(id, editedFile, editState, toolsMeta);
    setEditingImageItem(null);
    if (previewModalImageId() === id) {
      setPreviewModalImageId(null);
    }
  };

  const handleResetImage = (id: string) => {
    revertAttachedImage(id);
    showToast('加工をリセットして元画像に戻しました', 'info');
  };

  const handlePaste = (e: ClipboardEvent) => {
    const items = e.clipboardData?.files;
    if (items && items.length > 0) {
      if (!isImageSupported()) {
        showToast(
          'Mizuna 3.5.0以上のバージョンでアカウントを追加してください',
          'warning',
          'このアカウントでは画像付きノートが出来ません'
        );
        return;
      }
      addAttachedFiles(items);
    }
  };

  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    setIsDraggingOver(false);
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      if (!isImageSupported()) {
        showToast(
          'Mizuna 3.5.0以上のバージョンでアカウントを追加してください',
          'warning',
          'このアカウントでは画像付きノートが出来ません'
        );
        return;
      }
      addAttachedFiles(e.dataTransfer.files);
    }
  };

  const selectVisibility = (val: VisibilityType, el: HTMLElement) => {
    animatePop(el);
    setVisibility(val);
  };

  const [isMultiSelectMode, setIsMultiSelectMode] = createSignal(false);

  const openAccountPicker = () => {
    setIsMultiSelectMode(multiAccountIds().length > 0);
    setIsAccountPickerOpen(true);
  };

  const closeAccountPicker = async () => {
    if (pickerCardRef && pickerBackdropRef) {
      await animateModalLeave(pickerCardRef, pickerBackdropRef);
    }
    setIsAccountPickerOpen(false);
  };

  // Misskey チャンネル選択モーダル管理
  const [isChannelPickerOpen, setIsChannelPickerOpen] = createSignal(false);
  const [channelList, setChannelList] = createSignal<MisskeyChannel[]>([]);
  const [isLoadingChannels, setIsLoadingChannels] = createSignal(false);
  const [channelLoadError, setChannelLoadError] = createSignal<string | null>(null);
  const [channelSearchQuery, setChannelSearchQuery] = createSignal('');
  let channelPickerCardRef: HTMLDivElement | undefined;
  let channelPickerBackdropRef: HTMLDivElement | undefined;

  const filteredChannels = createMemo(() => {
    const q = channelSearchQuery().trim().toLowerCase();
    const list = channelList();
    if (!q) return list;
    return list.filter(
      (ch) =>
        ch.name.toLowerCase().includes(q) ||
        (ch.description && ch.description.toLowerCase().includes(q))
    );
  });

  const getSingleMisskeyTargetKey = (account: AccountRecord | undefined): string | null => {
    if (!account || isBlueskyAccount(account) || isMastodonAccount(account)) return null;
    return `${account.id ?? ''}:${account.address}:${account.username}:${account.token}`;
  };

  const singleChannelTargetKey = createMemo(() => {
    const targets = targetAccounts();
    if (targets.length !== 1) return null;
    return getSingleMisskeyTargetKey(targets[0]);
  });

  createEffect(
    () => singleChannelTargetKey(),
    (next, prev) => {
      if (prev !== undefined && next !== prev) {
        setSelectedChannel(null);
        setChannelList([]);
        setChannelLoadError(null);
      }
    }
  );

  const loadChannelsForCurrentUser = async (forceRefresh = false) => {
    const targets = targetAccounts();
    if (targets.length !== 1) return;
    const user = targets[0];
    const requestKey = getSingleMisskeyTargetKey(user);
    if (!requestKey) return;
    if (!hasChannelPermission(user.add_mizuna_versinon)) {
      const ver = user.add_mizuna_versinon || '?';
      setChannelList([]);
      setChannelLoadError(
        `このアカウントは v6.6.0 以前（v${ver}）で追加されたため、チャンネル一覧の取得権限（read:channels）が付与されていません。アカウントを再認証してください。`
      );
      return;
    }
    setIsLoadingChannels(true);
    setChannelLoadError(null);
    try {
      const channels = await fetchMisskeyChannels(user, forceRefresh);
      if (singleChannelTargetKey() !== requestKey) return;
      setChannelList(channels);
    } catch (err) {
      if (singleChannelTargetKey() !== requestKey) return;
      setChannelLoadError(err instanceof Error ? err.message : 'チャンネル一覧の取得に失敗しました');
    } finally {
      if (singleChannelTargetKey() === requestKey) {
        setIsLoadingChannels(false);
      }
    }
  };

  const openChannelPicker = () => {
    setChannelSearchQuery('');
    setIsChannelPickerOpen(true);
    void loadChannelsForCurrentUser(false);
  };

  const closeChannelPicker = async () => {
    if (channelPickerCardRef && channelPickerBackdropRef) {
      await animateModalLeave(channelPickerCardRef, channelPickerBackdropRef);
    }
    setIsChannelPickerOpen(false);
  };

  createEffect(
    () => isChannelPickerOpen(),
    (open) => {
      if (!open) return;
      return pushModalBackHandler(() => {
        void closeChannelPicker();
      });
    }
  );

  const isAccountSelectedForMulti = (accountId: number | undefined): boolean => {
    if (accountId === undefined) return false;
    const ids = multiAccountIds();
    if (ids.length === 0) {
      return currentUser()?.id === accountId;
    }
    return ids.includes(accountId);
  };

  const toggleMultiAccount = (accountId: number | undefined) => {
    if (accountId === undefined) return;
    setMultiAccountIds((prev) => {
      const base =
        prev.length === 0
          ? currentUser()?.id !== undefined
            ? [currentUser()!.id!]
            : []
          : prev;
      if (base.includes(accountId)) {
        // 最後の1つは解除しない
        if (base.length <= 1) return base;
        return base.filter((id) => id !== accountId);
      }
      return [...base, accountId];
    });
  };

  const selectAllMultiAccounts = () => {
    const allIds = accounts()
      .map((a) => a.id)
      .filter((id): id is number => id !== undefined);
    if (allIds.length > 0) {
      setMultiAccountIds(allIds);
    }
  };

  const clearMultiAccounts = () => {
    setMultiAccountIds([]);
    setIsMultiSelectMode(false);
  };

  const toggleMultiSelectMode = () => {
    if (isMultiSelectMode()) {
      clearMultiAccounts();
      return;
    }
    if (multiAccountIds().length === 0 && currentUser()?.id !== undefined) {
      setMultiAccountIds([currentUser()!.id!]);
    }
    setIsMultiSelectMode(true);
  };

  const handleSelectAccountFromPopup = async (accountId: number | undefined) => {
    if (accountId === undefined) return;
    if (isMultiSelectMode() || multiAccountIds().length > 0) {
      toggleMultiAccount(accountId);
      return;
    }
    if (currentUser()?.id !== accountId) {
      await switchAccount(accountId);
    }
    await closeAccountPicker();
  };

  const confirmMultiAccounts = async () => {
    const ids = multiAccountIds();
    if (ids.length === 1) {
      if (currentUser()?.id !== ids[0]) {
        await switchAccount(ids[0]);
      }
      setMultiAccountIds([]);
    }
    await closeAccountPicker();
  };

  // アカウントグループ（プリセット）管理
  const accountGroups = createMemo(() => settings().account_groups ?? []);
  const [isSavingGroup, setIsSavingGroup] = createSignal(false);
  const [newGroupName, setNewGroupName] = createSignal('');

  const applyAccountGroup = async (group: AccountGroupPreset) => {
    const validIds = filterValidGroupAccountIds(group.accountIds, accounts());
    if (validIds.length === 0) {
      showToast('このグループに含まれる有効なアカウントがありません', 'warning');
      return;
    }
    if (validIds.length === 1) {
      if (currentUser()?.id !== validIds[0]) {
        await switchAccount(validIds[0]);
      }
      setMultiAccountIds([]);
      setIsMultiSelectMode(false);
    } else {
      setMultiAccountIds(validIds);
      setIsMultiSelectMode(true);
    }
    showToast(`グループ「${group.name}」を選択しました (${validIds.length}件)`, 'info');
    await closeAccountPicker();
  };

  let isMutatingAccountGroup = false;

  const handleSaveAccountGroup = async () => {
    if (isMutatingAccountGroup) return;
    const trimmed = newGroupName().trim();
    if (!trimmed) {
      showToast('グループ名を入力してください', 'warning');
      return;
    }
    const selectedIds =
      multiAccountIds().length > 0
        ? multiAccountIds()
        : currentUser()?.id !== undefined
        ? [currentUser()!.id!]
        : [];
    if (selectedIds.length === 0) {
      showToast('アカウントを選択してください', 'warning');
      return;
    }
    isMutatingAccountGroup = true;
    try {
      const nextGroup = createAccountGroupPreset(trimmed, selectedIds, accounts());
      await updateSettings({
        account_groups: upsertAccountGroup(accountGroups(), nextGroup),
      });
      setNewGroupName('');
      setIsSavingGroup(false);
      showToast(`グループ「${trimmed}」を保存しました`, 'success');
    } finally {
      isMutatingAccountGroup = false;
    }
  };

  const handleDeleteAccountGroup = async (groupId: string) => {
    if (isMutatingAccountGroup) return;
    isMutatingAccountGroup = true;
    try {
      await updateSettings({
        account_groups: removeAccountGroup(accountGroups(), groupId),
      });
    } finally {
      isMutatingAccountGroup = false;
    }
  };

  const radius = 10;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = createMemo(
    () => circumference - (noteProgressPercent() / 100) * circumference
  );

  return (
    <div
      ref={viewContainerRef}
      class="mizuna-note-view"
      onDragOver={(e) => {
        // 内部サムネイルの並べ替え中や、外部からのファイルドラッグではない場合はフォーム全体の枠線を出さない
        if (draggedImageId() || isDraggingItem || !e.dataTransfer?.types?.includes('Files')) {
          return;
        }
        e.preventDefault();
        setIsDraggingOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget || !e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsDraggingOver(false);
        }
      }}
      onDrop={(e) => {
        setIsDraggingOver(false);
        if (draggedImageId() || isDraggingItem) return;
        handleDrop(e);
      }}
    >
      {/* 統合型コンポーザーカード */}
      <section
        ref={composerRef}
        class={`mizuna-studio-composer ${isInputFocused() ? 'is-focused' : ''} ${
          isDraggingOver() ? 'is-dragging' : ''
        }`}
      >
        {/* MFM 予測変換（オートコンプリート）サジェストポップアップ */}
        <Show when={acActive() && acSuggestions().length > 0}>
          <div
            class="mizuna-mfm-autocomplete-popup"
            role="listbox"
            aria-label="MFM Suggestions"
            style={{
              top: `${acPos().top}px`,
              left: `${acPos().left}px`,
            }}
            onTouchStart={markPopupInteracting}
            onTouchEnd={releasePopupInteracting}
            onTouchCancel={releasePopupInteracting}
          >
            <div class="mizuna-mfm-ac-list">
              <For each={acSuggestions()}>
                {(item, index) => (
                  <div
                    class={`mizuna-mfm-ac-item ${index() === acIndex() ? 'is-selected' : ''}`}
                    role="option"
                    aria-selected={index() === acIndex() ? 'true' : 'false'}
                    title={item.desc}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      markPopupInteracting();
                    }}
                    onMouseUp={releasePopupInteracting}
                    onClick={() => {
                      releasePopupInteracting();
                      const targetRef = acField() === 'cw' ? cwInputRef : noteInputRef;
                      const text = acField() === 'cw' ? cwText() : noteText();
                      const setText = acField() === 'cw' ? setCwText : setNoteText;
                      if (targetRef) {
                        handleApplySuggestion(acField(), item, targetRef, text, setText);
                      }
                    }}
                  >
                    <i class="mizuna-mfm-ac-icon">{item.icon}</i>
                    <span class="mizuna-mfm-ac-tag">$[{item.label}]</span>
                  </div>
                )}
              </For>
            </div>
          </div>
        </Show>
        {/* @メンション予測変換（オートコンプリート）サジェストポップアップ */}
        <Show
          when={
            mtActive() &&
            settings().is_enable_mention_autocomplete &&
            (mtSuggestions().length > 0 || isLoadingMentions())
          }
        >
          <div
            class="mizuna-mfm-autocomplete-popup mizuna-hashtag-autocomplete-popup"
            role="listbox"
            aria-label="Mention Suggestions"
            style={{
              top: `${mtPos().top}px`,
              left: `${mtPos().left}px`,
            }}
            onTouchStart={markPopupInteracting}
            onTouchEnd={releasePopupInteracting}
            onTouchCancel={releasePopupInteracting}
          >
            <div class="mizuna-mfm-ac-list">
              <Show when={isLoadingMentions() && mtSuggestions().length === 0}>
                <div class="mizuna-hashtag-ac-loading">
                  <span class="mizuna-hashtag-ac-tag">ユーザーを検索中...</span>
                </div>
              </Show>
              <For each={mtSuggestions()}>
                {(item, index) => (
                  <div
                    class={`mizuna-mfm-ac-item mizuna-hashtag-ac-item ${
                      index() === mtIndex() ? 'is-selected' : ''
                    }`}
                    role="option"
                    aria-selected={index() === mtIndex() ? 'true' : 'false'}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      markPopupInteracting();
                    }}
                    onMouseUp={releasePopupInteracting}
                    onClick={() => {
                      releasePopupInteracting();
                      const targetRef = mtField() === 'cw' ? cwInputRef : noteInputRef;
                      const text = mtField() === 'cw' ? cwText() : noteText();
                      const setText = mtField() === 'cw' ? setCwText : setNoteText;
                      if (targetRef) {
                        handleApplyMentionSuggestion(mtField(), item, targetRef, text, setText);
                      }
                    }}
                  >
                    <img
                      src={getDisplayAvatarUrl(item.avatarUrl, settings().is_visible_icon)}
                      alt=""
                      class="mizuna-dm-chip-avatar"
                    />
                    <span class="mizuna-hashtag-ac-tag">{item.acct}</span>
                    <span class="mizuna-hashtag-ac-badge">{item.name}</span>
                  </div>
                )}
              </For>
            </div>
          </div>
        </Show>
        {/* ハッシュタグ予測変換（オートコンプリート）サジェストポップアップ */}
        <Show
          when={
            htActive() &&
            (htSuggestions().length > 0 || (settings().is_enable_hashtag && isLoadingHashtags()))
          }
        >
          <div
            class="mizuna-mfm-autocomplete-popup mizuna-hashtag-autocomplete-popup"
            role="listbox"
            aria-label="Hashtag Suggestions"
            style={{
              top: `${htPos().top}px`,
              left: `${htPos().left}px`,
            }}
            onTouchStart={markPopupInteracting}
            onTouchEnd={releasePopupInteracting}
            onTouchCancel={releasePopupInteracting}
          >
            <div class="mizuna-mfm-ac-list">
              <Show when={isLoadingHashtags() && htSuggestions().length === 0}>
                <div class="mizuna-hashtag-ac-loading">
                  <span class="mizuna-hashtag-ac-tag">{t('note.hashtag_loading')}</span>
                </div>
              </Show>
              <For each={htSuggestions()}>
                {(item, index) => (
                  <div
                    class={`mizuna-mfm-ac-item mizuna-hashtag-ac-item ${
                      index() === htIndex() ? 'is-selected' : ''
                    }`}
                    role="option"
                    aria-selected={index() === htIndex() ? 'true' : 'false'}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      markPopupInteracting();
                    }}
                    onMouseUp={releasePopupInteracting}
                    onClick={() => {
                      releasePopupInteracting();
                      const targetRef = htField() === 'cw' ? cwInputRef : noteInputRef;
                      const text = htField() === 'cw' ? cwText() : noteText();
                      const setText = htField() === 'cw' ? setCwText : setNoteText;
                      if (targetRef) {
                        handleApplyHashtagSuggestion(htField(), item, targetRef, text, setText);
                      }
                    }}
                  >
                    <span class="mizuna-hashtag-ac-hash">#</span>
                    <span class="mizuna-hashtag-ac-tag">{item.tag}</span>
                    <Show when={item.isRecent}>
                      <span class="mizuna-hashtag-ac-badge">{t('note.hashtag_recent')}</span>
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </div>
        </Show>
        {/* @メンション予測変換（オートコンプリート）サジェストポップアップ */}
        <Show
          when={
            mtActive() &&
            settings().is_enable_mention_autocomplete &&
            (mtSuggestions().length > 0 || isLoadingMentions())
          }
        >
          <div
            class="mizuna-mfm-autocomplete-popup mizuna-hashtag-autocomplete-popup"
            role="listbox"
            aria-label="Mention Suggestions"
            style={{
              top: `${mtPos().top}px`,
              left: `${mtPos().left}px`,
            }}
            onTouchStart={markPopupInteracting}
            onTouchEnd={releasePopupInteracting}
            onTouchCancel={releasePopupInteracting}
          >
            <div class="mizuna-mfm-ac-list">
              <Show when={isLoadingMentions() && mtSuggestions().length === 0}>
                <div class="mizuna-hashtag-ac-loading">
                  <span class="mizuna-hashtag-ac-tag">ユーザーを検索中...</span>
                </div>
              </Show>
              <For each={mtSuggestions()}>
                {(item, index) => (
                  <div
                    class={`mizuna-mfm-ac-item mizuna-hashtag-ac-item ${
                      index() === mtIndex() ? 'is-selected' : ''
                    }`}
                    role="option"
                    aria-selected={index() === mtIndex() ? 'true' : 'false'}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      markPopupInteracting();
                    }}
                    onMouseUp={releasePopupInteracting}
                    onClick={() => {
                      releasePopupInteracting();
                      const targetRef = mtField() === 'cw' ? cwInputRef : noteInputRef;
                      const text = mtField() === 'cw' ? cwText() : noteText();
                      const setText = mtField() === 'cw' ? setCwText : setNoteText;
                      if (targetRef) {
                        handleApplyMentionSuggestion(mtField(), item, targetRef, text, setText);
                      }
                    }}
                  >
                    <img
                      src={getDisplayAvatarUrl(item.avatarUrl, settings().is_visible_icon)}
                      alt=""
                      class="mizuna-dm-chip-avatar"
                    />
                    <span class="mizuna-hashtag-ac-tag">{item.acct}</span>
                    <span class="mizuna-hashtag-ac-badge">{item.name}</span>
                  </div>
                )}
              </For>
            </div>
          </div>
        </Show>
        {/* コンポーザー上部：投稿者情報 ＆ 公開範囲ピルセレクター */}
        <div class="mizuna-composer-header">
          <button
            type="button"
            class={`mizuna-author-chip ${isMultiAccountMode() ? 'is-multi' : ''}`}
            onClick={openAccountPicker}
          >
            <Show
              when={isMultiAccountMode()}
              fallback={
                <>
                  <div class="mizuna-author-avatar-wrap">
                    <img
                      class="mizuna-author-avatar"
                      src={getDisplayAvatarUrl(currentUser()?.avatarurl, settings().is_visible_icon)}
                      alt="user_icon"
                      decoding="async"
                      onError={(e) => {
                        e.currentTarget.onerror = null;
                        e.currentTarget.src = '/icon.png';
                      }}
                    />
                    <Show when={currentUser()}>
                      {(user) => {
                        const platform = () => getAccountPlatform(user());
                        const platformLabel = () =>
                          platform() === 'bluesky'
                            ? 'Bluesky'
                            : platform() === 'mastodon'
                            ? 'Mastodon'
                            : 'Misskey';
                        return (
                          <span
                            class={`mizuna-author-platform-badge is-${platform()}`}
                            title={platformLabel()}
                            aria-label={platformLabel()}
                          >
                            <PlatformIcon platform={platform()} size={10} />
                          </span>
                        );
                      }}
                    </Show>
                  </div>
                  <div class="mizuna-author-info">
                    <div class="mizuna-author-name-row">
                      <span class="mizuna-author-name">{currentUser()?.name ?? 'User'}</span>
                      <Show when={currentUser()}>
                        {(user) => {
                          const platform = () => getAccountPlatform(user());
                          return (
                            <span
                              class={`mizuna-platform-icon-badge is-${platform()} mizuna-author-simple-platform-badge`}
                              aria-hidden="true"
                            >
                              <PlatformIcon platform={platform()} size={11} />
                            </span>
                          );
                        }}
                      </Show>
                    </div>
                    <span class="mizuna-author-instance">
                      {isBlueskyAccount(currentUser())
                        ? `@${currentUser()?.username ?? ''}`
                        : `@${currentUser()?.username ?? ''}@${currentUser()?.address ?? ''}`}
                    </span>
                  </div>
                </>
              }
            >
              <div class="mizuna-author-avatar-stack">
                <For each={targetAccounts().slice(0, 3)}>
                  {(acc) => (
                    <img
                      class="mizuna-author-avatar is-stacked"
                      src={getDisplayAvatarUrl(acc.avatarurl, settings().is_visible_icon)}
                      alt={acc.name}
                      decoding="async"
                      onError={(e) => {
                        e.currentTarget.onerror = null;
                        e.currentTarget.src = '/icon.png';
                      }}
                    />
                  )}
                </For>
              </div>
              <div class="mizuna-author-info">
                <div class="mizuna-author-name-row">
                  <span class="mizuna-author-name">
                    {t('note.multi_account_title', { count: targetAccounts().length })}
                  </span>
                  <div class="mizuna-author-multi-platforms">
                    <For
                      each={Array.from(
                        new Set(targetAccounts().map((a) => getAccountPlatform(a)))
                      )}
                    >
                      {(platform) => (
                        <span
                          class={`mizuna-platform-icon-badge is-compact is-${platform}`}
                          aria-hidden="true"
                        >
                          <PlatformIcon platform={platform} size={10} />
                        </span>
                      )}
                    </For>
                  </div>
                </div>
                <span class="mizuna-author-instance">
                  {targetAccounts()
                    .map((a) => `@${a.username}`)
                    .join(', ')}
                </span>
              </div>
            </Show>
            <i class="mizuna-author-chevron">unfold_more</i>
          </button>

          {/* 右側グループ：公開範囲ピル ＆ 連合トグル ＆ 下書き統合ボタン */}
          <div class="mizuna-composer-header-right">
            <Show when={platformCaps().supportsVisibility}>
              {/* モダンなピル型公開範囲セレクター */}
              <div class="mizuna-visibility-pills" role="radiogroup" aria-label={t('settings.default_visibility')}>
              <HoldHoverTip label={t('note.visibility_public')} sublabel="全ユーザーに公開 (Ctrl+Alt+P)" placement="bottom">
                <button
                  type="button"
                  id="visibility_public"
                  class={`mizuna-vis-pill ${visibility() === 'public' ? 'is-active' : ''}`}
                  onClick={(e) => selectVisibility('public', e.currentTarget)}
                >
                  <i>public</i>
                  <span>{t('note.visibility_public')}</span>
                </button>
              </HoldHoverTip>
              <HoldHoverTip label={t('note.visibility_home')} sublabel="ホームTLのみに表示 (Ctrl+Alt+H)" placement="bottom">
                <button
                  type="button"
                  id="visibility_home"
                  class={`mizuna-vis-pill ${visibility() === 'home' ? 'is-active' : ''}`}
                  onClick={(e) => selectVisibility('home', e.currentTarget)}
                >
                  <i>home</i>
                  <span>{t('note.visibility_home')}</span>
                </button>
              </HoldHoverTip>
              <HoldHoverTip label={t('note.visibility_followers')} sublabel="フォロワーのみに表示 (Ctrl+Alt+F)" placement="bottom">
                <button
                  type="button"
                  id="visibility_followers"
                  class={`mizuna-vis-pill ${visibility() === 'followers' ? 'is-active' : ''}`}
                  onClick={(e) => selectVisibility('followers', e.currentTarget)}
                >
                  <i>lock</i>
                  <span>{t('note.visibility_followers')}</span>
                </button>
              </HoldHoverTip>
            </div>

            {/* 連合機能オンオフ トグル */}
            <Show when={platformCaps().supportsLocalOnly}>
            <HoldHoverTip
              label={localOnly() ? t('note.federation_off_tip') : t('note.federation_on_tip')}
              sublabel={localOnly() ? t('note.federation_off_tip_sub') : t('note.federation_on_tip_sub')}
              placement="bottom"
            >
              <button
                type="button"
                id="local_only_toggle"
                class={`mizuna-composer-federation-btn ${!localOnly() ? 'is-active' : 'is-local-only'}`}
                onClick={() => setLocalOnly((prev) => !prev)}
                aria-pressed={!localOnly() ? 'true' : 'false'}
                aria-label={localOnly() ? t('note.federation_off_tip') : t('note.federation_on_tip')}
              >
                <i>rocket_launch</i>
              </button>
            </HoldHoverTip>
            </Show>
            </Show>
          </div>
        </div>

        {/* 返信先カード (リプライ時のみ表示) */}
        <Show when={replyTargetNote()} keyed>
          {(target) => (
            <div class="mizuna-reply-target-card">
              <div class="mizuna-reply-target-main">
                <i class="mizuna-reply-target-icon">reply</i>
                <img
                  src={getDisplayAvatarUrl(target.user.avatarUrl, settings().is_visible_icon)}
                  alt=""
                  class="mizuna-reply-target-avatar"
                />
                <div class="mizuna-reply-target-content">
                  <span class="mizuna-reply-target-user">
                    {target.user.name || target.user.username} <span class="mizuna-reply-target-handle">@{target.user.username}</span>
                  </span>
                  <p class="mizuna-reply-target-text">
                    {target.cw ? `[CW] ${target.cw}` : target.text || '（添付画像またはファイル）'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                class="mizuna-reply-cancel-btn"
                onClick={cancelReply}
                title={t('history.cancel_reply')}
                aria-label={t('history.cancel_reply')}
              >
                <i>close</i>
              </button>
            </div>
          )}
        </Show>

        {/* 元投稿削除付き再投稿バナー */}
        <Show when={repostDeleteTarget()} keyed>
          {(target) => (
            <div class="mizuna-reply-target-card" role="status">
              <div class="mizuna-reply-target-main">
                <i class="mizuna-reply-target-icon">delete_sweep</i>
                <div class="mizuna-reply-target-content">
                  <span class="mizuna-reply-target-user">元投稿を削除して再投稿（送信成功時に削除）</span>
                  <p class="mizuna-reply-target-text">{target.summary}</p>
                </div>
              </div>
              <button
                type="button"
                class="mizuna-reply-cancel-btn"
                onClick={cancelRepostDelete}
                title="元投稿の削除をキャンセル"
                aria-label="元投稿の削除をキャンセル"
              >
                <i>close</i>
              </button>
            </div>
          )}
        </Show>

        {/* チャンネル投稿先バナー (Misskey チャンネル選択時のみ表示) */}
        <Show when={platformCaps().supportsChannels && !replyTargetNote() && selectedChannel()} keyed>
          {(ch) => (
            <div class="mizuna-channel-banner">
              <div class="mizuna-channel-banner-main">
                <i class="mizuna-channel-banner-icon">tv</i>
                <div class="mizuna-channel-banner-content">
                  <span class="mizuna-channel-banner-label">チャンネル投稿</span>
                  <span class="mizuna-channel-banner-name">{ch.name}</span>
                </div>
              </div>
              <button
                type="button"
                class="mizuna-reply-cancel-btn"
                onClick={() => setSelectedChannel(null)}
                title="チャンネル選択を解除"
                aria-label="チャンネル選択を解除"
              >
                <i>close</i>
              </button>
            </div>
          )}
        </Show>

        {/* スレッドステップバー（2件以上の連続投稿時のみ表示） */}
        <Show when={threadSteps().length > 0}>
          <div class="mizuna-thread-bar" role="region" aria-label={t('note.thread_label')}>
            <div class="mizuna-thread-bar-header">
              <div class="mizuna-thread-bar-title">
                <i>format_list_numbered</i>
                <span>
                  {t('note.thread_label')} ({activeThreadIndex() + 1}/{threadSteps().length})
                </span>
              </div>
              <div class="mizuna-thread-bar-actions">
                <button
                  type="button"
                  class="mizuna-thread-action-btn"
                  disabled={activeThreadIndex() <= 0}
                  onClick={() => moveThreadStep(activeThreadIndex(), -1)}
                  title={t('note.thread_move_prev')}
                  aria-label={t('note.thread_move_prev')}
                >
                  <i>chevron_left</i>
                </button>
                <button
                  type="button"
                  class="mizuna-thread-action-btn"
                  disabled={activeThreadIndex() >= threadSteps().length - 1}
                  onClick={() => moveThreadStep(activeThreadIndex(), 1)}
                  title={t('note.thread_move_next')}
                  aria-label={t('note.thread_move_next')}
                >
                  <i>chevron_right</i>
                </button>
                <button
                  type="button"
                  class="mizuna-thread-action-btn is-danger"
                  onClick={() => removeThreadStep(activeThreadIndex())}
                  title={t('note.thread_remove_step')}
                  aria-label={t('note.thread_remove_step')}
                >
                  <i>delete_outline</i>
                </button>
              </div>
            </div>
            <div class="mizuna-thread-pills" role="tablist" aria-label={t('note.thread_label')}>
              <For each={threadSteps()}>
                {(step, idx) => {
                  const isActive = () => activeThreadIndex() === idx();
                  const stepText = () => (isActive() ? noteText() : step.text);
                  const stepMediaCount = () =>
                    isActive() ? attachedImages().length : step.attachedImages.length;
                  const stepCharLen = () =>
                    platformCaps().usesGraphemeCount
                      ? countBlueskyGraphemes(stepText())
                      : stepText().length;
                  const isLast = () => idx() === threadSteps().length - 1;
                  const stepLimit = () =>
                    endMizuna() && isLast()
                      ? Math.max(1, platformCaps().maxChars - mizunaSignatureCharLen())
                      : platformCaps().maxChars;
                  const isOverLimit = () => stepCharLen() > stepLimit();
                  return (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={isActive() ? 'true' : 'false'}
                      class={`mizuna-thread-pill ${isActive() ? 'is-active' : ''} ${isOverLimit() ? 'is-over-limit' : ''}`}
                      onClick={() => {
                        switchThreadStep(idx());
                        noteInputRef?.focus();
                      }}
                    >
                      <span class="mizuna-thread-pill-num">{idx() + 1}</span>
                      <Show when={stepMediaCount() > 0}>
                        <i class="mizuna-thread-pill-media">image</i>
                      </Show>
                      <Show when={stepText().trim().length > 0}>
                        <span class="mizuna-thread-pill-preview">{stepText().trim()}</span>
                      </Show>
                    </button>
                  );
                }}
              </For>
              <Show when={threadSteps().length < MAX_THREAD_STEPS}>
                <button
                  type="button"
                  class="mizuna-thread-pill is-add"
                  onClick={() => {
                    addThreadStep();
                    noteInputRef?.focus();
                  }}
                  title={t('note.thread_add_tip')}
                  aria-label={t('note.thread_add_tip')}
                >
                  <i>add</i>
                </button>
              </Show>
            </div>
          </div>
        </Show>

        {/* MFM ツールバー */}
        <Show when={platformCaps().supportsMfm}>
        <div class="mizuna-composer-subbar">
          <div class="mizuna-mfm-toolbar" role="toolbar" aria-label="MFM Insertion Toolbar">
            <button
              type="button"
              class="mizuna-mfm-chip"
              onClick={() => handleInsertMfm('$[shake ', ']', 'text')}
              title="揺らす ($[shake ...])"
            >
              <i>vibration</i>
              <span>{t('note.mfm_tag_shake')}</span>
            </button>
            <button
              type="button"
              class="mizuna-mfm-chip"
              onClick={() => handleInsertMfm('$[bounce ', ']', 'text')}
              title="跳ねる ($[bounce ...])"
            >
              <i>sports_baseball</i>
              <span>{t('note.mfm_tag_bounce')}</span>
            </button>
            <button
              type="button"
              class="mizuna-mfm-chip"
              onClick={() => handleInsertMfm('$[spin ', ']', 'text')}
              title="回転 ($[spin ...])"
            >
              <i>rotate_right</i>
              <span>{t('note.mfm_tag_spin')}</span>
            </button>
            <button
              type="button"
              class="mizuna-mfm-chip"
              onClick={() => handleInsertMfm('$[rainbow ', ']', 'text')}
              title="虹色 ($[rainbow ...])"
            >
              <i>palette</i>
              <span>{t('note.mfm_tag_rainbow')}</span>
            </button>
            <button
              type="button"
              class="mizuna-mfm-chip"
              onClick={() => handleInsertMfm('$[tada ', ']', 'text')}
              title="祝砲 ($[tada ...])"
            >
              <i>celebration</i>
              <span>{t('note.mfm_tag_tada')}</span>
            </button>
            <button
              type="button"
              class="mizuna-mfm-chip"
              onClick={() => handleInsertMfm('$[blur ', ']', 'text')}
              title="ぼかし ($[blur ...])"
            >
              <i>blur_on</i>
              <span>{t('note.mfm_tag_blur')}</span>
            </button>
            <button
              type="button"
              class="mizuna-mfm-chip"
              onClick={() => handleInsertMfm('**', '**', 'bold')}
              title="太字 (**...**)"
            >
              <i>format_bold</i>
              <span>{t('note.mfm_tag_bold')}</span>
            </button>
            <button
              type="button"
              class="mizuna-mfm-chip"
              onClick={() => handleInsertMfm('~~', '~~', 'strike')}
              title="打消 (~~...~~)"
            >
              <i>format_strikethrough</i>
              <span>{t('note.mfm_tag_strike')}</span>
            </button>
            <button
              type="button"
              class="mizuna-mfm-chip"
              onClick={() => handleInsertMfm('$[fg.color=ff0000 ', ']', 'text')}
              title="文字色 ($[fg.color=ff0000 ...])"
            >
              <i>format_color_text</i>
              <span>{t('note.mfm_tag_color')}</span>
            </button>
            <button
              type="button"
              class="mizuna-mfm-chip"
              onClick={() => handleInsertMfm('$[ruby ', ' かんじ]', '漢字')}
              title="ルビ ($[ruby 漢字 かんじ])"
            >
              <i>translate</i>
              <span>{t('note.mfm_tag_ruby')}</span>
            </button>
          </div>
          <div class="mizuna-mfm-toolbar-divider" />
          <HoldHoverTip label={t('note.preview_tab_preview')} sublabel={t('note.preview_toggle_tip')} placement="bottom">
            <button
              type="button"
              id="preview_toggle_button"
              class={`mizuna-mfm-preview-btn ${showPreview() ? 'is-active' : ''}`}
              onClick={() => setShowPreview((prev) => !prev)}
              aria-pressed={showPreview() ? 'true' : 'false'}
              aria-label={t('note.preview_tab_preview')}
              title={t('note.preview_tab_preview')}
            >
              <i>{showPreview() ? 'visibility_off' : 'preview'}</i>
            </button>
          </HoldHoverTip>
        </div>
        </Show>

        {/* CW（閲覧注意）折りたたみ入力欄 */}
        <Show when={platformCaps().supportsCw && cwEnabled()}>
          <div ref={cwSectionRef} class="mizuna-cw-box">
            <div class="mizuna-cw-inner">
              <i class="mizuna-cw-icon">visibility_off</i>
              <textarea
                ref={cwInputRef}
                class="cw_content mizuna-cw-textarea"
                maxlength={100}
                rows={1}
                placeholder={t('note.cw_placeholder')}
                value={cwText()}
                onInput={(e) => {
                  setCwText(e.currentTarget.value);
                  handleCheckAutocomplete('cw', e.currentTarget.value, e.currentTarget);
                }}
                onKeyDown={(e) => handleTextareaKeyDown(e, 'cw', cwText(), setCwText, cwInputRef)}
                onFocus={() => {
                  setIsInputFocused(true);
                  setLastFocusedField('cw');
                }}
                onBlur={() => {
                  setIsInputFocused(false);
                  scheduleClosePopupsOnBlur();
                }}
                onScroll={() => {
                  if (acActive() && cwInputRef) {
                    updateAutocompletePosition(cwInputRef, acStartPos(), setAcPos);
                  }
                  if (htActive() && cwInputRef) {
                    updateAutocompletePosition(cwInputRef, htStartPos(), setHtPos);
                  }
                }}
              />
              <div class={`mizuna-cw-counter ${cwCountStatus()}`}>
                <span class="mizuna-zero-pad">{cwZeroPadding()}</span>
                <span id="cw_charCount">{cwLength()}</span>
                <span class="mizuna-counter-slash">/100</span>
              </div>
            </div>
          </div>
        </Show>

        {/* Bluesky コンテンツラベル選択パネル */}
        <Show when={platformCaps().supportsSelfLabels && (isBlueskyLabelPanelOpen() || blueskyLabels().length > 0)}>
          <div class="mizuna-bluesky-labels-panel" role="group" aria-label="Bluesky コンテンツラベル">
            <span class="mizuna-bluesky-labels-title">
              <i>label</i>
              <span>コンテンツラベル</span>
            </span>
            <div class="mizuna-bluesky-labels-chips">
              <For each={BLUESKY_SELF_LABELS}>
                {(item) => {
                  const isSelected = () => blueskyLabels().includes(item.value);
                  return (
                    <button
                      type="button"
                      class={`mizuna-bluesky-label-pill ${isSelected() ? 'is-active' : ''}`}
                      aria-pressed={isSelected() ? 'true' : 'false'}
                      onClick={() => toggleBlueskyLabel(item.value)}
                    >
                      {item.label}
                    </button>
                  );
                }}
              </For>
            </div>
          </div>
        </Show>
        {/* @メンション予測変換（オートコンプリート）サジェストポップアップ */}
        <Show
          when={
            mtActive() &&
            settings().is_enable_mention_autocomplete &&
            (mtSuggestions().length > 0 || isLoadingMentions())
          }
        >
          <div
            class="mizuna-mfm-autocomplete-popup mizuna-hashtag-autocomplete-popup"
            role="listbox"
            aria-label="Mention Suggestions"
            style={{
              top: `${mtPos().top}px`,
              left: `${mtPos().left}px`,
            }}
            onTouchStart={markPopupInteracting}
            onTouchEnd={releasePopupInteracting}
            onTouchCancel={releasePopupInteracting}
          >
            <div class="mizuna-mfm-ac-list">
              <Show when={isLoadingMentions() && mtSuggestions().length === 0}>
                <div class="mizuna-hashtag-ac-loading">
                  <span class="mizuna-hashtag-ac-tag">ユーザーを検索中...</span>
                </div>
              </Show>
              <For each={mtSuggestions()}>
                {(item, index) => (
                  <div
                    class={`mizuna-mfm-ac-item mizuna-hashtag-ac-item ${
                      index() === mtIndex() ? 'is-selected' : ''
                    }`}
                    role="option"
                    aria-selected={index() === mtIndex() ? 'true' : 'false'}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      markPopupInteracting();
                    }}
                    onMouseUp={releasePopupInteracting}
                    onClick={() => {
                      releasePopupInteracting();
                      const targetRef = mtField() === 'cw' ? cwInputRef : noteInputRef;
                      const text = mtField() === 'cw' ? cwText() : noteText();
                      const setText = mtField() === 'cw' ? setCwText : setNoteText;
                      if (targetRef) {
                        handleApplyMentionSuggestion(mtField(), item, targetRef, text, setText);
                      }
                    }}
                  >
                    <img
                      src={getDisplayAvatarUrl(item.avatarUrl, settings().is_visible_icon)}
                      alt=""
                      class="mizuna-dm-chip-avatar"
                    />
                    <span class="mizuna-hashtag-ac-tag">{item.acct}</span>
                    <span class="mizuna-hashtag-ac-badge">{item.name}</span>
                  </div>
                )}
              </For>
            </div>
          </div>
        </Show>

        {/* メインテキストエリア */}
        <div class="mizuna-editor-body">
          <textarea
            ref={noteInputRef}
            class="note_content mizuna-main-textarea"
            maxlength={hasBlueskyTarget() ? 600 : Math.max(3000, platformCaps().maxChars)}
            rows={6}
            placeholder={t('note.placeholder')}
            value={noteText()}
            onInput={(e) => {
              setNoteText(e.currentTarget.value);
              handleCheckAutocomplete('note', e.currentTarget.value, e.currentTarget);
            }}
            onScroll={() => {
              if (acActive() && noteInputRef) {
                updateAutocompletePosition(noteInputRef, acStartPos(), setAcPos);
              }
              if (htActive() && noteInputRef) {
                updateAutocompletePosition(noteInputRef, htStartPos(), setHtPos);
              }
            }}
            onKeyDown={(e) => handleTextareaKeyDown(e, 'note', noteText(), setNoteText, noteInputRef)}
            onFocus={() => {
              setIsInputFocused(true);
              setLastFocusedField('note');
            }}
            onBlur={() => {
              setIsInputFocused(false);
              scheduleClosePopupsOnBlur();
            }}
            onPaste={handlePaste}
          />
        </div>

        {/* リアルタイムMFMプレビュー枠（トグル表示） */}
        <Show when={showPreview()}>
          <div class="mizuna-preview-area" onClick={handlePreviewClick}>
            <div class="mizuna-preview-header">
              <span class="mizuna-preview-badge">
                <i>visibility</i>
                {t('note.preview_tab_preview')}
              </span>
              <button
                type="button"
                class="mizuna-preview-close-btn"
                onClick={() => setShowPreview(false)}
                title="プレビューを閉じる"
              >
                <i>close</i>
              </button>
            </div>

            {/* CW注釈エリア */}
            <Show when={cwEnabled()}>
              <div class="mizuna-preview-cw-card">
                <div class="mizuna-preview-cw-text">
                  <i>visibility_off</i>
                  <span innerHTML={renderedCwHtml() || t('note.cw_empty')} />
                </div>
                <button
                  type="button"
                  class="mizuna-preview-cw-toggle-btn"
                  onClick={() => setPreviewCwRevealed((prev) => !prev)}
                >
                  <i>{previewCwRevealed() ? 'visibility_off' : 'visibility'}</i>
                  <span>{previewCwRevealed() ? t('note.preview_cw_hide') : t('note.preview_cw_show')}</span>
                </button>
              </div>
            </Show>

            {/* 本文プレビュー */}
            <Show
              when={!cwEnabled() || previewCwRevealed()}
              fallback={
                <div class="mizuna-preview-empty">
                  <span>CWにより本文は隠されています。「見る」を押すと展開されます。</span>
                </div>
              }
            >
              <Show
                when={previewNoteText().length > 0}
                fallback={<div class="mizuna-preview-empty">{t('note.preview_empty')}</div>}
              >
                <div class="mizuna-preview-content" innerHTML={renderedNoteHtml()} />
              </Show>
            </Show>
          </div>
        </Show>

        {/* アンケート作成パネル */}
        <Show when={platformCaps().supportsPoll && pollEnabled()}>
          <div class="mizuna-poll-editor" aria-label={t('note.poll_title')}>
            <div class="mizuna-poll-editor-header">
              <div class="mizuna-poll-editor-title">
                <i>poll</i>
                <span>{t('note.poll_title')}</span>
              </div>
              <button
                type="button"
                class="mizuna-poll-close-btn"
                onClick={() => setPollEnabled(false)}
                aria-label={t('common.close')}
              >
                <i>close</i>
              </button>
            </div>

            <div class="mizuna-poll-choices-list">
              <For each={pollChoices().map((_, i) => i)}>
                {(idx) => (
                  <div class="mizuna-poll-choice-row">
                    <span class="mizuna-poll-choice-num">{idx + 1}</span>
                    <input
                      type="text"
                      class="mizuna-poll-choice-input"
                      maxlength={50}
                      placeholder={t('note.poll_choice_placeholder', { index: idx + 1 })}
                      value={pollChoices()[idx] ?? ''}
                      onInput={(e) => {
                        const nextVal = e.currentTarget.value;
                        setPollChoices((prev) => prev.map((item, i) => (i === idx ? nextVal : item)));
                      }}
                    />
                    <Show when={pollChoices().length > 2}>
                      <button
                        type="button"
                        class="mizuna-poll-remove-choice-btn"
                        onClick={() => {
                          setPollChoices((prev) => prev.filter((_, i) => i !== idx));
                        }}
                        aria-label={t('note.poll_remove_choice')}
                      >
                        <i>close</i>
                      </button>
                    </Show>
                  </div>
                )}
              </For>
            </div>

            <div class="mizuna-poll-editor-footer">
              <Show when={pollChoices().length < 10}>
                <button
                  type="button"
                  id="poll_add_choice_button"
                  class="mizuna-poll-add-choice-btn"
                  onClick={() => setPollChoices((prev) => (prev.length < 10 ? [...prev, ''] : prev))}
                >
                  <i>add</i>
                  <span>{t('note.poll_add_choice')}</span>
                </button>
              </Show>

              <div class="mizuna-poll-options">
                <label class="mizuna-poll-multiple-label">
                  <input
                    type="checkbox"
                    id="poll_multiple_checkbox"
                    checked={pollMultiple()}
                    onChange={(e) => setPollMultiple(e.currentTarget.checked)}
                  />
                  <span>{t('note.poll_multiple')}</span>
                </label>

                <label class="mizuna-poll-expires-label">
                  <span>{t('note.poll_expires')}</span>
                  <select
                    id="poll_expiration_mode_select"
                    class="mizuna-poll-expires-select"
                    value={pollExpirationMode()}
                    onChange={(e) => {
                      const nextMode = e.currentTarget.value as 'preset' | 'custom_duration' | 'datetime';
                      setPollExpirationMode(nextMode);
                      if (nextMode === 'datetime' && !pollExpiresAtLocal()) {
                        const d = new Date(Date.now() + 86_400_000);
                        const pad = (n: number) => String(n).padStart(2, '0');
                        setPollExpiresAtLocal(
                          `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
                            d.getHours()
                          )}:${pad(d.getMinutes())}`
                        );
                      }
                    }}
                  >
                    <option value="preset">{t('note.poll_exp_mode_preset')}</option>
                    <option value="custom_duration">{t('note.poll_exp_mode_custom')}</option>
                    <option value="datetime">{t('note.poll_exp_mode_datetime')}</option>
                  </select>
                </label>

                <Show when={pollExpirationMode() === 'preset'}>
                  <select
                    id="poll_expires_select"
                    class="mizuna-poll-expires-select"
                    aria-label={t('note.poll_expires')}
                    value={pollExpiredAfter() === null ? 'unlimited' : String(pollExpiredAfter())}
                    onChange={(e) => {
                      const val = e.currentTarget.value;
                      setPollExpiredAfter(val === 'unlimited' ? null : Number(val));
                    }}
                  >
                    <option value="300000">{t('note.poll_exp_5m')}</option>
                    <option value="900000">{t('note.poll_exp_15m')}</option>
                    <option value="1800000">{t('note.poll_exp_30m')}</option>
                    <option value="3600000">{t('note.poll_exp_1h')}</option>
                    <option value="21600000">{t('note.poll_exp_6h')}</option>
                    <option value="43200000">{t('note.poll_exp_12h')}</option>
                    <option value="86400000">{t('note.poll_exp_1d')}</option>
                    <option value="259200000">{t('note.poll_exp_3d')}</option>
                    <option value="604800000">{t('note.poll_exp_7d')}</option>
                    <option value="unlimited">{t('note.poll_exp_unlimited')}</option>
                  </select>
                </Show>

                <Show when={pollExpirationMode() === 'custom_duration'}>
                  <div class="mizuna-poll-custom-duration">
                    <label class="mizuna-poll-duration-part">
                      <input
                        type="number"
                        id="poll_custom_days_input"
                        class="mizuna-poll-custom-value-input"
                        min={0}
                        max={365}
                        value={pollCustomDays()}
                        onInput={(e) => {
                          const num = Math.max(0, Math.floor(Number(e.currentTarget.value) || 0));
                          setPollCustomDays(num);
                        }}
                      />
                      <span>{t('note.poll_unit_days')}</span>
                    </label>
                    <label class="mizuna-poll-duration-part">
                      <input
                        type="number"
                        id="poll_custom_hours_input"
                        class="mizuna-poll-custom-value-input"
                        min={0}
                        max={23}
                        value={pollCustomHours()}
                        onInput={(e) => {
                          const num = Math.max(0, Math.floor(Number(e.currentTarget.value) || 0));
                          setPollCustomHours(num);
                        }}
                      />
                      <span>{t('note.poll_unit_hours')}</span>
                    </label>
                    <label class="mizuna-poll-duration-part">
                      <input
                        type="number"
                        id="poll_custom_minutes_input"
                        class="mizuna-poll-custom-value-input"
                        min={0}
                        max={59}
                        value={pollCustomMinutes()}
                        onInput={(e) => {
                          const num = Math.max(0, Math.floor(Number(e.currentTarget.value) || 0));
                          setPollCustomMinutes(num);
                        }}
                      />
                      <span>{t('note.poll_unit_minutes')}</span>
                    </label>
                  </div>
                </Show>

                <Show when={pollExpirationMode() === 'datetime'}>
                  <input
                    type="datetime-local"
                    id="poll_expires_datetime_input"
                    class="mizuna-poll-datetime-input"
                    value={pollExpiresAtLocal()}
                    onInput={(e) => setPollExpiresAtLocal(e.currentTarget.value)}
                  />
                </Show>
              </div>
            </div>
          </div>
        </Show>

        {/* 添付画像ギャラリー */}
        <Show when={attachedImages().length > 0}>
          <div class="mizuna-media-gallery">
            <div class="mizuna-media-strip">
              <For each={attachedImages().map((i) => i.id)}>
                {(itemId, index) => {
                  const item = () => attachedImages().find((x) => x.id === itemId);
                  return (
                  <Show when={item()}>
                  <div
                    class={`mizuna-media-item ${draggedImageId() === itemId ? 'is-dragging' : ''} ${
                      dragOverIndex() === index() ? 'is-drag-over' : ''
                    } ${!item()?.driveFileId && item()?.compressedSize === undefined ? 'is-compressing' : ''}`}
                    data-index={index()}
                    draggable={attachedImages().length > 1 ? 'true' : 'false'}
                    onDragStart={(e) => handleImageDragStart(e, itemId)}
                    onDragOver={(e) => handleImageDragOver(e, index())}
                    onDragLeave={handleImageDragEnd}
                    onDrop={(e) => handleImageDrop(e, index())}
                    onDragEnd={handleImageDragEnd}
                    onTouchStart={(e) => handleThumbTouchStart(e, itemId, index())}
                    onTouchMove={handleThumbTouchMove}
                    onTouchEnd={handleThumbTouchEnd}
                    onTouchCancel={handleThumbTouchEnd}
                    onClick={() => {
                      const current = item();
                      if (current) handleOpenPreview(current);
                    }}
                  >
                    <Show
                      when={
                        isImageMimeType(item()?.file.type, item()?.name) ||
                        isVideoMimeType(item()?.file.type, item()?.name)
                      }
                      fallback={
                        <div class="mizuna-media-file-placeholder" title={item()?.name}>
                          <i>{getFileCategoryIcon(item()?.file.type, item()?.name)}</i>
                          <span class="mizuna-media-file-name">{item()?.name}</span>
                        </div>
                      }
                    >
                      <Show
                        when={!isVideoMimeType(item()?.file.type, item()?.name) || Boolean(item()?.thumbUrl)}
                        fallback={
                          <div class="mizuna-media-video-placeholder">
                            <i>movie</i>
                          </div>
                        }
                      >
                        <Show when={item()?.thumbUrl}>
                          <img
                            class="input_image_preview"
                            src={item()!.thumbUrl!}
                            alt={item()?.name ?? ''}
                            data-name={item()?.name ?? ''}
                            loading="lazy"
                            decoding="async"
                          />
                        </Show>
                      </Show>
                    </Show>
                    <Show when={isVideoMimeType(item()?.file.type, item()?.name)}>
                      <span class="mizuna-video-thumb-badge" aria-hidden="true">
                        <i>play_arrow</i>
                      </span>
                    </Show>
                    <Show when={!item()?.driveFileId && item()?.compressedSize === undefined}>
                      <div class="mizuna-media-compressing-overlay" aria-label="圧縮中">
                        <span class="mizuna-media-compressing-spinner" />
                        <span class="mizuna-media-compressing-text">圧縮中</span>
                      </div>
                    </Show>
                    <div class="mizuna-media-zoom-hint">
                      <i>zoom_in</i>
                    </div>

                    <Show
                      when={
                        isImageMimeType(item()?.file.type, item()?.name) ||
                        (isVideoMimeType(item()?.file.type, item()?.name) && ENABLE_TOOLS_VIDEO_EDIT)
                      }
                    >
                      <button
                        type="button"
                        class={`mizuna-media-edit ${item()?.editState ? 'is-edited' : ''}`}
                        title={t('note.edit_image')}
                        aria-label={t('note.edit_image')}
                        disabled={fetchingDriveImageId() === itemId}
                        onClick={(e) => {
                          e.stopPropagation();
                          const current = item();
                          if (current) void handleOpenImageEditor(current);
                        }}
                      >
                        <i>{fetchingDriveImageId() === itemId ? 'hourglass_empty' : 'edit'}</i>
                      </button>
                    </Show>
                    <Show when={platformCaps().supportsImageSensitive}>
                      <button
                        type="button"
                        class={`mizuna-media-sensitive ${item()?.isSensitive ? 'is-active' : ''}`}
                        title={item()?.isSensitive ? 'センシティブ設定を解除' : 'センシティブに設定'}
                        aria-label={item()?.isSensitive ? 'センシティブ設定を解除' : 'センシティブに設定'}
                        aria-pressed={item()?.isSensitive ? 'true' : 'false'}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleAttachedImageSensitive(itemId);
                        }}
                      >
                        <i>{item()?.isSensitive ? 'visibility_off' : 'visibility'}</i>
                      </button>
                    </Show>
                    <Show when={platformCaps().supportsImageAlt}>
                      <button
                        type="button"
                        class={`mizuna-media-alt ${item()?.alt?.trim() ? 'is-active' : ''}`}
                        title="画像の説明 (ALT) を編集"
                        aria-label="画像の説明 (ALT) を編集"
                        onClick={(e) => {
                          e.stopPropagation();
                          const current = item();
                          if (current) handleOpenPreview(current);
                          requestAnimationFrame(() => {
                            const altInput = document.getElementById('mizuna_lightbox_alt_input');
                            altInput?.focus();
                          });
                        }}
                      >
                        ALT
                      </button>
                    </Show>
                    <button
                      type="button"
                      class="mizuna-media-remove"
                      title={t('note.delete_image')}
                      aria-label={t('note.delete_image')}
                      onClick={(e) => {
                        e.stopPropagation();
                        removeAttachedImage(itemId);
                      }}
                    >
                      <i>close</i>
                    </button>
                  </div>
                  </Show>
                  );
                }}
              </For>
            </div>
            <div class="mizuna-media-footer">
              <span>
                <b>{attachedImages().length}</b> / 16 枚
              </span>
              <Show
                when={
                  platformCaps().supportsDrive &&
                  attachedImages().some((item) => !item.driveFileId)
                }
              >
                <button
                  type="button"
                  class="mizuna-btn mizuna-btn-outline mizuna-btn-sm mizuna-media-folder-trigger"
                  aria-label="アップロード先フォルダを一括設定"
                  title="アップロード先フォルダを一括設定"
                  onClick={() => {
                    setDraftBulkUploadFolderId(uploadFolderId());
                    setIsCreatingUploadFolder(false);
                    setNewUploadFolderName('');
                    setIsUploadFolderModalOpen(true);
                  }}
                >
                  <i>folder</i>
                  <span>
                    {driveFoldersForUpload().find((f) => f.id === uploadFolderId())?.name ??
                      '最上位'}
                  </span>
                </button>
              </Show>
            </div>
          </div>
        </Show>

        {/* Android Chrome で Photo Picker ではなく「カメラ / ファイル」選択シートを出すため accept は指定しない */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          id="fileInput"
          name="file"
          style="position: fixed; left: -9999px; top: -9999px; width: 1px; height: 1px; opacity: 0; pointer-events: none;"
          tabindex={-1}
          aria-hidden="true"
          disabled={!isImageSupported()}
          onChange={(e) => {
            const selected = e.currentTarget.files ? Array.from(e.currentTarget.files) : [];
            e.currentTarget.value = '';
            if (selected.length === 0) return;
            if (!isImageSupported()) {
              showToast(
                'Mizuna 3.5.0以上のバージョンでアカウントを追加してください',
                'warning',
                'このアカウントでは画像付きノートが出来ません'
              );
              return;
            }
            addAttachedFiles(selected);
          }}
        />

        {/* コンポーザー下部ツールバー */}
        <div class="mizuna-composer-footer">
          <div class="mizuna-tool-group">
            {/* 画像選択ボタン */}
            <HoldHoverTip
              label={isImageSupported() ? t('note.attach_image_tip') : '画像添付非対応'}
              sublabel={
                isImageSupported()
                  ? t('note.attach_image_tip_sub')
                  : 'v3.5.0未満で追加されたため画像添付権限がありません。アカウント管理から再認証してください。'
              }
              placement="top"
            >
              <button
                type="button"
                id="select_picture_button"
                class={`mizuna-tool-icon-action ${attachedImages().length > 0 ? 'has-badge is-active' : ''} ${!isImageSupported() ? 'is-disabled' : ''}`}
                disabled={!isImageSupported()}
                onClick={() => {
                  if (!isImageSupported()) {
                    showToast(
                      'Mizuna 3.5.0以上のバージョンでアカウントを追加してください',
                      'warning',
                      'このアカウントでは画像付きノートが出来ません'
                    );
                    return;
                  }
                  if (!platformCaps().supportsDrive) {
                    fileInputRef?.click();
                    return;
                  }
                  setIsDrivePickerOpen(true);
                }}
                aria-label={isImageSupported() ? t('note.attach_image_label') : '画像添付非対応'}
              >
                <i>image</i>
                <Show when={attachedImages().length > 0}>
                  <span class="mizuna-icon-badge">{attachedImages().length}</span>
                </Show>
              </button>
            </HoldHoverTip>

            {/* アンケートトグル */}
            <Show when={platformCaps().supportsPoll}>
              <HoldHoverTip label={t('note.poll_tip')} sublabel={t('note.poll_tip_sub')} placement="top">
                <button
                  type="button"
                  id="poll_toggle_button"
                  class={`mizuna-tool-icon-action ${pollEnabled() ? 'is-active' : ''}`}
                  aria-pressed={pollEnabled() ? 'true' : 'false'}
                  onClick={() => setPollEnabled((prev) => !prev)}
                  aria-label={t('note.poll_label')}
                >
                  <i>poll</i>
                </button>
              </HoldHoverTip>
            </Show>

            {/* CWトグル */}
            <Show when={platformCaps().supportsCw}>
              <HoldHoverTip label={t('note.cw_tip')} sublabel={t('note.cw_tip_sub')} placement="top">
                <button
                  type="button"
                  id="cw"
                  class={`mizuna-tool-icon-action ${cwEnabled() ? 'is-active' : ''}`}
                  aria-pressed={cwEnabled() ? 'true' : 'false'}
                  onClick={() => setCwEnabled((prev) => !prev)}
                  aria-label="閲覧注意 (CW)"
                >
                  <i>visibility_off</i>
                </button>
              </HoldHoverTip>
            </Show>

            {/* カスタム絵文字選択ボタン */}
            <Show when={platformCaps().supportsCustomEmoji}>
              <HoldHoverTip
                label={
                  settings().is_enable_custom_emoji
                    ? t('note.custom_emoji_tip')
                    : t('note.custom_emoji_disabled_tip')
                }
                sublabel={
                  settings().is_enable_custom_emoji
                    ? t('note.custom_emoji_tip_sub')
                    : t('note.custom_emoji_disabled_tip_sub')
                }
                placement="top"
              >
                <button
                  type="button"
                  id="select_custom_emoji_button"
                  class={`mizuna-tool-icon-action ${isCustomEmojiPickerOpen() ? 'is-active' : ''}`}
                  onClick={handleOpenCustomEmoji}
                  aria-label={t('note.custom_emoji_label')}
                >
                  <i>add_reaction</i>
                </button>
              </HoldHoverTip>
            </Show>

            {/* スレッド追加ボタン */}
            <HoldHoverTip label={t('note.thread_add_tip')} sublabel={t('note.thread_add_tip_sub')} placement="top">
              <button
                type="button"
                id="add_thread_button"
                class={`mizuna-tool-icon-action ${threadSteps().length > 0 ? 'is-active' : ''}`}
                disabled={threadSteps().length >= MAX_THREAD_STEPS}
                onClick={() => {
                  addThreadStep();
                  noteInputRef?.focus();
                }}
                aria-label={t('note.thread_add_label')}
              >
                <i>playlist_add</i>
                <Show when={threadSteps().length > 0}>
                  <span class="mizuna-icon-badge">{threadSteps().length}</span>
                </Show>
              </button>
            </HoldHoverTip>

            {/* Misskey チャンネル選択ボタン */}
            <Show when={platformCaps().supportsChannels && !replyTargetNote()}>
              <HoldHoverTip
                label="チャンネル投稿"
                sublabel={selectedChannel() ? `選択中: ${selectedChannel()!.name}` : '投稿先のMisskeyチャンネルを選択'}
                placement="top"
              >
                <button
                  type="button"
                  id="channel_select_button"
                  class={`mizuna-tool-icon-action ${selectedChannel() ? 'is-active' : ''}`}
                  aria-pressed={selectedChannel() ? 'true' : 'false'}
                  onClick={openChannelPicker}
                  aria-label="チャンネル投稿"
                >
                  <i>tv</i>
                </button>
              </HoldHoverTip>
            </Show>

            {/* (from Mizuna) トグル */}
            <HoldHoverTip label={t('note.mizuna_tip')} sublabel={t('note.mizuna_tip_sub')} placement="top">
              <button
                type="button"
                id="note_end_mizuna_checkbox"
                class={`mizuna-tool-icon-action ${endMizuna() ? 'is-active' : ''}`}
                aria-pressed={endMizuna() ? 'true' : 'false'}
                onClick={() => setEndMizuna((prev) => !prev)}
                aria-label={`${mizunaSignature()} を付ける`}
              >
                <svg
                  class="mizuna-brand-svg-icon"
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="10.2" stroke="currentColor" stroke-width="1.6" />
                  <text
                    x="12"
                    y="14"
                    text-anchor="middle"
                    fill="currentColor"
                    font-family="Inter, system-ui, -apple-system, sans-serif"
                    font-size="5.6"
                    font-weight="700"
                    letter-spacing="-0.2"
                  >
                    mizuna
                  </text>
                </svg>
              </button>
            </HoldHoverTip>

            {/* Bluesky コンテンツラベルボタン */}
            <Show when={platformCaps().supportsSelfLabels}>
              <HoldHoverTip label="コンテンツラベル" sublabel="Blueskyの自己申告ラベルを設定" placement="top">
                <button
                  type="button"
                  id="bluesky_labels_button"
                  class={`mizuna-tool-icon-action ${isBlueskyLabelPanelOpen() || blueskyLabels().length > 0 ? 'is-active' : ''}`}
                  onClick={() => setIsBlueskyLabelPanelOpen((prev) => !prev)}
                  aria-label="コンテンツラベル"
                >
                  <i>label</i>
                  <Show when={blueskyLabels().length > 0}>
                    <span class="mizuna-icon-badge">{blueskyLabels().length}</span>
                  </Show>
                </button>
              </HoldHoverTip>
            </Show>

            {/* フォームクリアボタン */}
            <HoldHoverTip label={t('note.clear_form_tip')} sublabel={t('note.clear_form_tip_sub')} placement="top">
              <button
                type="button"
                id="form_clear_button"
                class="mizuna-tool-icon-action is-danger"
                onClick={() => {
                  const executeClear = () => {
                    clearNoteForm(true);
                    setMultiAccountIds([]);
                    if (fileInputRef) fileInputRef.value = '';
                  };
                  const hasContent =
                    noteText().trim().length > 0 ||
                    cwText().trim().length > 0 ||
                    attachedImages().length > 0 ||
                    threadSteps().length > 0 ||
                    pollEnabled() ||
                    Boolean(replyTargetNote()) ||
                    multiAccountIds().length > 0;
                  if (!hasContent) {
                    executeClear();
                    return;
                  }
                  openDialog({
                    title: '入力内容をクリアしますか？',
                    icon: 'delete_sweep',
                    tone: 'danger',
                    contentText: '入力中のテキスト・添付ファイル・スレッド・アンケートがすべて消去されます。',
                    buttons: [
                      {
                        label: 'キャンセル',
                        variant: 'border',
                        onClick: closeDialog,
                      },
                      {
                        label: 'クリアする',
                        variant: 'error',
                        onClick: () => {
                          closeDialog();
                          executeClear();
                        },
                      },
                    ],
                  });
                }}
                aria-label={t('note.clear_form_tip')}
              >
                <i>delete_sweep</i>
              </button>
            </HoldHoverTip>
          </div>

          {/* 右側：文字数リングゲージ ＆ 下書きボタン ＆ 送信ボタン */}
          <div class="mizuna-submit-group">
            <div class={`mizuna-char-counter ${noteCountStatus()}`}>
              <svg class="mizuna-progress-ring" width="26" height="26" viewBox="0 0 26 26">
                <circle
                  class="mizuna-progress-ring-bg"
                  cx="13"
                  cy="13"
                  r={radius}
                  fill="transparent"
                  stroke-width="2.5"
                />
                <circle
                  class="mizuna-progress-ring-fg"
                  cx="13"
                  cy="13"
                  r={radius}
                  fill="transparent"
                  stroke-width="2.5"
                  stroke-dasharray={String(circumference)}
                  stroke-dashoffset={String(strokeDashoffset())}
                  stroke-linecap="round"
                />
              </svg>
              <span class="content_char_count">
                <span id="charCountSpace" class="mizuna-zero-pad">
                  {noteZeroPadding()}
                </span>
                <span id="charCount">{noteLength()}</span>
                <span class="mizuna-counter-slash">/</span>
                <span id="max_charCount" class="mizuna-counter-max">
                  {maxCharCount()}
                </span>
              </span>
            </div>

            <Show when={failedPostAccounts().length > 0}>
              <HoldHoverTip
                label="送信失敗アカウント"
                sublabel="タップして失敗したアカウント一覧を確認"
                placement="top"
              >
                <button
                  type="button"
                  id="failed_accounts_button"
                  class="mizuna-composer-failed-btn"
                  onClick={() => {
                    const allFailedIds = failedPostAccounts()
                      .map((acc) => acc.id)
                      .filter((id): id is number => id !== undefined);
                    setSelectedFailedAccountIds(allFailedIds);
                    setIsFailedAccountsModalOpen(true);
                  }}
                  aria-label="送信に失敗したアカウント一覧を表示"
                  title="送信に失敗したアカウント一覧を表示"
                >
                  <i>error_outline</i>
                  <span class="mizuna-chip-count">{failedPostAccounts().length}</span>
                </button>
              </HoldHoverTip>
            </Show>

            <HoldHoverTip label={t('draft.title')} sublabel={t('draft.tip_save_and_restore')} placement="top">
              <button
                type="button"
                id="draft_button"
                class={`mizuna-composer-draft-btn ${draftCount() > 0 ? 'has-badge' : ''}`}
                onClick={() => setIsDraftsModalOpen(true)}
                aria-label={t('draft.title')}
                title={t('draft.title')}
              >
                <i>drafts</i>
                <Show when={draftCount() > 0}>
                  <span class="mizuna-chip-count">{draftCount()}</span>
                </Show>
              </button>
            </HoldHoverTip>

            <button
              type="button"
              class={`note_submit mizuna-send-btn ${isSending() ? 'is-loading' : ''}`}
              disabled={isSending()}
              onClick={handleSendNote}
            >
              <Show
                when={!isSending()}
                fallback={
                  <>
                    <div class="mizuna-spinner small" />
                    <span>{sendingStatus() || t('note.submitting')}</span>
                  </>
                }
              >
                <span>
                  {threadSteps().length > 1
                    ? t('note.submit_thread', { count: threadSteps().length })
                    : t('note.submit')}
                </span>
                <i>send</i>
              </Show>
            </button>
          </div>
        </div>
      </section>

      {/* アカウント切り替えポップアップ */}
      <Show when={isAccountPickerOpen()}>
        <Portal>
          <div class="mizuna-modal-portal" role="dialog" aria-modal="true">
            <div
              ref={(el) => {
                pickerBackdropRef = el;
              }}
              class="mizuna-modal-backdrop"
              onClick={closeAccountPicker}
            />

            <div
              ref={(el) => {
                pickerCardRef = el;
                if (el) {
                  requestAnimationFrame(() => {
                    animateModalEnter(pickerCardRef, pickerBackdropRef);
                  });
                }
              }}
              class="mizuna-picker-modal"
              onClick={(e) => e.stopPropagation()}
            >
            <div class="mizuna-picker-header">
              <div class="mizuna-picker-title-wrap">
                <div class="mizuna-picker-icon">
                  <i>switch_account</i>
                </div>
                <div>
                  <h3 class="mizuna-picker-title">投稿アカウントの選択</h3>
                  <p class="mizuna-picker-sub">切り替えるアカウントをタップしてください</p>
                </div>
              </div>
              <button
                type="button"
                class="mizuna-icon-btn-sm"
                onClick={closeAccountPicker}
                aria-label="閉じる"
              >
                <i>close</i>
              </button>
            </div>

            <Show when={accounts().length > 1 && !replyTargetNote()}>
              <div class="mizuna-picker-multi-bar">
                <button
                  type="button"
                  id="multi_select_mode_toggle"
                  class={`mizuna-picker-multi-btn ${isMultiSelectMode() ? 'is-active' : ''}`}
                  aria-pressed={isMultiSelectMode() ? 'true' : 'false'}
                  onClick={toggleMultiSelectMode}
                >
                  <i>group_add</i>
                  <span>{t('note.multi_toggle')}</span>
                </button>
                <Show when={isMultiSelectMode()}>
                  <div class="mizuna-picker-multi-actions">
                    <button
                      type="button"
                      class="mizuna-picker-multi-btn"
                      onClick={selectAllMultiAccounts}
                    >
                      {t('note.multi_select_all')}
                    </button>
                    <button
                      type="button"
                      class="mizuna-picker-multi-btn"
                      onClick={clearMultiAccounts}
                    >
                      {t('note.multi_clear')}
                    </button>
                  </div>
                </Show>
              </div>

              <Show when={accountGroups().length > 0 || isMultiSelectMode()}>
                <div class="mizuna-picker-groups-section">
                  <div class="mizuna-picker-groups-header">
                    <span class="mizuna-picker-groups-title">
                      <i>bookmarks</i>
                      <span>グループ</span>
                    </span>
                    <Show when={isMultiSelectMode() && multiAccountIds().length >= 2 && !isSavingGroup()}>
                      <button
                        type="button"
                        id="save_account_group_open_btn"
                        class="mizuna-picker-group-save-trigger"
                        onClick={() => setIsSavingGroup(true)}
                      >
                        <i>add</i>
                        <span>この組み合わせを保存</span>
                      </button>
                    </Show>
                  </div>

                  <Show when={isSavingGroup()}>
                    <div class="mizuna-picker-group-form">
                      <input
                        type="text"
                        id="account_group_name_input"
                        class="mizuna-picker-group-input"
                        maxlength={32}
                        placeholder="グループ名（例：日常用）"
                        value={newGroupName()}
                        onInput={(e) => setNewGroupName(e.currentTarget.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleSaveAccountGroup();
                          }
                        }}
                      />
                      <button
                        type="button"
                        id="save_account_group_confirm_btn"
                        class="mizuna-btn mizuna-btn-primary mizuna-btn-sm"
                        onClick={() => void handleSaveAccountGroup()}
                      >
                        保存
                      </button>
                      <button
                        type="button"
                        class="mizuna-btn mizuna-btn-outline mizuna-btn-sm"
                        onClick={() => {
                          setIsSavingGroup(false);
                          setNewGroupName('');
                        }}
                      >
                        閉じる
                      </button>
                    </div>
                  </Show>

                  <Show when={accountGroups().length > 0}>
                    <div class="mizuna-picker-groups-list">
                      <For each={accountGroups()}>
                        {(group) => (
                          <div class="mizuna-picker-group-chip-wrap">
                            <button
                              type="button"
                              class="mizuna-picker-group-chip"
                              onClick={() => void applyAccountGroup(group)}
                            >
                              <span class="mizuna-picker-group-chip-name">{group.name}</span>
                              <span class="mizuna-picker-group-chip-count">
                                {group.accountIds.length}
                              </span>
                            </button>
                            <button
                              type="button"
                              class="mizuna-picker-group-chip-delete"
                              onClick={() => void handleDeleteAccountGroup(group.id)}
                              aria-label={`${group.name} を削除`}
                              title={`${group.name} を削除`}
                            >
                              <i>close</i>
                            </button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                </div>
              </Show>
            </Show>

            <div class="mizuna-picker-list">
              <For each={accounts()}>
                {(acc) => {
                  const isCurrent = () => currentUser()?.id === acc.id;
                  const isMultiChecked = () => isAccountSelectedForMulti(acc.id);
                  return (
                    <div
                      class={`mizuna-picker-item ${
                        multiAccountIds().length > 0
                          ? isMultiChecked()
                            ? 'is-active'
                            : ''
                          : isCurrent()
                          ? 'is-active'
                          : ''
                      }`}
                    >
                      <button
                        type="button"
                        class="mizuna-picker-item-main"
                        onClick={() => handleSelectAccountFromPopup(acc.id)}
                      >
                        <img
                          class="mizuna-picker-avatar"
                          src={getDisplayAvatarUrl(acc.avatarurl, settings().is_visible_icon)}
                          alt={acc.name}
                          loading="lazy"
                          decoding="async"
                          onError={(e) => {
                            e.currentTarget.onerror = null;
                            e.currentTarget.src = '/icon.png';
                          }}
                        />
                        <div class="mizuna-picker-user">
                          <div class="mizuna-picker-name-row">
                            <span class="mizuna-picker-name">{acc.name}</span>
                            <span
                              class={`mizuna-platform-icon-badge ${
                                isBlueskyAccount(acc)
                                  ? 'is-bluesky'
                                  : isMastodonAccount(acc)
                                  ? 'is-mastodon'
                                  : 'is-misskey'
                              }`}
                              title={
                                isBlueskyAccount(acc)
                                  ? 'Bluesky'
                                  : isMastodonAccount(acc)
                                  ? 'Mastodon'
                                  : 'Misskey'
                              }
                              aria-label={
                                isBlueskyAccount(acc)
                                  ? 'Bluesky'
                                  : isMastodonAccount(acc)
                                  ? 'Mastodon'
                                  : 'Misskey'
                              }
                            >
                              <PlatformIcon platform={getAccountPlatform(acc)} size={12} />
                            </span>
                          </div>
                          <span class="mizuna-picker-handle">
                            @{acc.username}
                            <Show when={!isBlueskyAccount(acc)}>@{acc.address}</Show>
                          </span>
                        </div>
                      </button>

                      <Show
                        when={accounts().length > 1 && !replyTargetNote() && isMultiSelectMode()}
                        fallback={
                          <Show when={isCurrent()}>
                            <span class="mizuna-picker-active-badge">
                              <i>check_circle</i>
                            </span>
                          </Show>
                        }
                      >
                        <button
                          type="button"
                          class={`mizuna-picker-check-btn ${isMultiChecked() ? 'is-checked' : ''}`}
                          aria-label={acc.name}
                          aria-checked={isMultiChecked() ? 'true' : 'false'}
                          role="checkbox"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleMultiAccount(acc.id);
                          }}
                        >
                          <i>
                            {isMultiChecked() ? 'check_box' : 'check_box_outline_blank'}
                          </i>
                        </button>
                      </Show>
                    </div>
                  );
                }}
              </For>
            </div>

            <Show when={isMultiSelectMode() && multiAccountIds().length > 0}>
              <div class="mizuna-picker-footer">
                <button
                  type="button"
                  class="mizuna-btn-primary mizuna-picker-confirm-btn"
                  onClick={confirmMultiAccounts}
                >
                  <i>check</i>
                  <span>{t('note.multi_confirm')}</span>
                </button>
              </div>
            </Show>
          </div>
        </div>
        </Portal>
      </Show>

      {/* Misskey チャンネル選択モーダル */}
      <Show when={isChannelPickerOpen()}>
        <Portal>
          <div class="mizuna-modal-portal" role="dialog" aria-modal="true" aria-label="チャンネルを選択">
            <div
              ref={(el) => {
                channelPickerBackdropRef = el;
              }}
              class="mizuna-modal-backdrop"
              onClick={() => void closeChannelPicker()}
            />

            <div
              ref={(el) => {
                channelPickerCardRef = el;
                if (el) {
                  requestAnimationFrame(() => {
                    animateModalEnter(channelPickerCardRef, channelPickerBackdropRef);
                  });
                }
              }}
              class="mizuna-picker-modal"
              onClick={(e) => e.stopPropagation()}
            >
              <div class="mizuna-picker-header">
                <div class="mizuna-picker-title-wrap">
                  <div class="mizuna-picker-icon">
                    <i>tv</i>
                  </div>
                  <div>
                    <h3 class="mizuna-picker-title">チャンネルを選択</h3>
                    <p class="mizuna-picker-sub">投稿先の Misskey チャンネルを選びます</p>
                  </div>
                </div>
                <div class="mizuna-channel-header-actions">
                  <button
                    type="button"
                    class="mizuna-icon-btn-sm"
                    disabled={isLoadingChannels()}
                    onClick={() => void loadChannelsForCurrentUser(true)}
                    title="チャンネル一覧を再読み込み"
                    aria-label="チャンネル一覧を再読み込み"
                  >
                    <i>refresh</i>
                  </button>
                  <button
                    type="button"
                    class="mizuna-icon-btn-sm"
                    onClick={() => void closeChannelPicker()}
                    aria-label="閉じる"
                  >
                    <i>close</i>
                  </button>
                </div>
              </div>

              <Show when={!channelLoadError() || selectedChannel()}>
                <div class="mizuna-channel-search-row">
                  <i class="mizuna-channel-search-icon">search</i>
                  <input
                    type="text"
                    id="channel_search_input"
                    class="mizuna-channel-search-input"
                    placeholder="チャンネル名で絞り込み..."
                    value={channelSearchQuery()}
                    onInput={(e) => setChannelSearchQuery(e.currentTarget.value)}
                  />
                  <Show when={selectedChannel()}>
                    <button
                      type="button"
                      class="mizuna-btn mizuna-btn-outline mizuna-btn-sm"
                      onClick={() => {
                        setSelectedChannel(null);
                        void closeChannelPicker();
                      }}
                    >
                      解除
                    </button>
                  </Show>
                </div>
              </Show>

              <div class="mizuna-picker-list">
                <Show when={isLoadingChannels() && channelList().length === 0}>
                  <div class="mizuna-channel-empty is-loading">
                    <div class="mizuna-spinner small" />
                    <span>チャンネル一覧を取得中...</span>
                  </div>
                </Show>

                <Show when={!isLoadingChannels() && channelLoadError()}>
                  <Show
                    when={channelLoadError()?.includes('read:channels')}
                    fallback={
                      <div class="mizuna-channel-empty is-error">
                        <i class="mizuna-channel-error-icon">error_outline</i>
                        <span>{channelLoadError()}</span>
                        <button
                          type="button"
                          class="mizuna-btn mizuna-btn-outline mizuna-btn-sm"
                          onClick={() => void loadChannelsForCurrentUser(true)}
                        >
                          <i>refresh</i>
                          <span>再読み込み</span>
                        </button>
                      </div>
                    }
                  >
                    <div class="mizuna-channel-empty is-error is-perm">
                      <div class="mizuna-channel-perm-icon">
                        <i>lock_person</i>
                      </div>
                      <h4 class="mizuna-channel-perm-title">チャンネルの閲覧権限がありません</h4>
                      <p class="mizuna-channel-perm-desc">{channelLoadError()}</p>
                      <div class="mizuna-channel-perm-actions">
                        <button
                          type="button"
                          class="mizuna-btn mizuna-btn-primary"
                          disabled={isReauthenticating()}
                          onClick={() => {
                            const target = targetAccounts()[0] ?? currentUser();
                            void closeChannelPicker().then(() => {
                              if (target) {
                                void reauthenticateAccount(target);
                              } else {
                                setCurrentView('add_account');
                              }
                            });
                          }}
                        >
                          <i>key</i>
                          <span>アカウントを再認証</span>
                        </button>
                      </div>
                    </div>
                  </Show>
                </Show>

                <Show when={!isLoadingChannels() && !channelLoadError() && filteredChannels().length === 0}>
                  <div class="mizuna-channel-empty">
                    <span>参加中・お気に入りのチャンネルが見つかりませんでした</span>
                  </div>
                </Show>

                <For each={filteredChannels()}>
                  {(ch) => {
                    const isSelected = () => selectedChannel()?.id === ch.id;
                    return (
                      <div class={`mizuna-picker-item ${isSelected() ? 'is-active' : ''}`}>
                        <button
                          type="button"
                          class="mizuna-picker-item-main"
                          onClick={() => {
                            setSelectedChannel(ch);
                            void closeChannelPicker();
                          }}
                        >
                          <div
                            class="mizuna-channel-item-badge"
                            style={ch.color ? { 'background-color': ch.color } : undefined}
                          >
                            <i>tv</i>
                          </div>
                          <div class="mizuna-picker-user">
                            <div class="mizuna-picker-name-row">
                              <span class="mizuna-picker-name">{ch.name}</span>
                            </div>
                            <Show when={ch.description}>
                              <span class="mizuna-picker-handle">{ch.description}</span>
                            </Show>
                          </div>
                        </button>
                        <Show when={isSelected()}>
                          <span class="mizuna-picker-current-badge">選択中</span>
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </div>
            </div>
          </div>
        </Portal>
      </Show>

      {/* 画像拡大プレビューモーダル（画像切り替え時にアンマウントせずチカチカやボタンのガタつきを防止） */}
      <Show when={Boolean(previewModalImageId() && previewModalImage())}>
        <Portal>
          <div
            id="imageModal"
            class="mizuna-lightbox"
            onClick={() => {
              if (hasLightboxSwiped) {
                hasLightboxSwiped = false;
                return;
              }
              setPreviewModalImageId(null);
            }}
            onTouchStart={handleLightboxTouchStart}
            onTouchMove={handleLightboxTouchMove}
            onTouchEnd={handleLightboxTouchEnd}
            onTouchCancel={handleLightboxTouchEnd}
          >
            {/* メイン画像ステージ */}
            <div
              class="mizuna-lightbox-stage"
              onClick={() => {
                if (hasLightboxSwiped) {
                  hasLightboxSwiped = false;
                  return;
                }
                setPreviewModalImageId(null);
              }}
            >
              {/* 複数画像プレビュー時の左右ナビゲーションボタン（画像ステージ内に配置して縦位置を固定・安定化） */}
              <Show when={attachedImages().length > 1}>
                <button
                  type="button"
                  class="mizuna-lightbox-nav-btn is-prev"
                  onClick={(e) => {
                    e.stopPropagation();
                    handlePrevPreviewImage();
                  }}
                  aria-label="前の画像"
                  title="前の画像 (←)"
                >
                  <i>chevron_left</i>
                </button>
                <button
                  type="button"
                  class="mizuna-lightbox-nav-btn is-next"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleNextPreviewImage();
                  }}
                  aria-label="次の画像"
                  title="次の画像 (→)"
                >
                  <i>chevron_right</i>
                </button>
              </Show>

              {/* カルーセルトラック */}
              <div
                class="mizuna-lightbox-track"
                style={{
                  transform: `translateX(calc(${-Math.max(0, currentPreviewIndex()) * 100}% + ${lightboxDragX()}px))`,
                  transition: isLightboxDragging() ? 'none' : 'transform 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
                }}
              >
                <For each={attachedImages()}>
                  {(item) => {
                    const isSelected = createMemo(() => item.id === previewModalImageId());
                    const isVideo = () => item.file.type.startsWith('video/');
                    const isPlaying = () => playingLightboxVideoId() === item.id;
                    return (
                      <div
                        class="mizuna-lightbox-slide"
                        onClick={() => {
                          if (hasLightboxSwiped) {
                            hasLightboxSwiped = false;
                            return;
                          }
                          setPreviewModalImageId(null);
                        }}
                      >
                        <Show
                          when={isVideo()}
                          fallback={
                            <Show
                              when={isImageMimeType(item.file.type, item.name)}
                              fallback={
                                <div
                                  class="mizuna-lightbox-file-preview"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <i class="mizuna-lightbox-file-preview-icon">
                                    {getFileCategoryIcon(item.file.type, item.name)}
                                  </i>
                                  <div class="mizuna-lightbox-file-preview-name">{item.name}</div>
                                  <div class="mizuna-lightbox-file-preview-meta">
                                    {item.file.type || 'ファイル'} ·{' '}
                                    {formatFileSizeShort(item.compressedSize ?? item.originalSize)}
                                  </div>
                                  <Show
                                    when={
                                      isAudioMimeType(item.file.type, item.name) && item.dataUrl
                                    }
                                  >
                                    <audio
                                      class="mizuna-lightbox-audio-player"
                                      src={item.dataUrl}
                                      controls
                                      preload="metadata"
                                    />
                                  </Show>
                                </div>
                              }
                            >
                              <img
                                id={isSelected() ? 'modalImage' : undefined}
                                class="mizuna-lightbox-img"
                                src={item.dataUrl}
                                alt={item.name || ''}
                                data-name={item.name || ''}
                                decoding="async"
                                draggable={false}
                                onDragStart={(e) => e.preventDefault()}
                                onClick={(e) => e.stopPropagation()}
                              />
                            </Show>
                          }
                        >
                          <Show
                            when={isPlaying()}
                            fallback={
                              <div
                                class="mizuna-lightbox-video-poster"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setPlayingLightboxVideoId(item.id);
                                }}
                              >
                                <Show
                                  when={item.thumbUrl}
                                  fallback={
                                    <div class="mizuna-video-poster-fallback is-lightbox">
                                      <i>movie</i>
                                    </div>
                                  }
                                >
                                  <img
                                    class="mizuna-lightbox-img"
                                    src={item.thumbUrl!}
                                    alt={item.name || ''}
                                    decoding="async"
                                    draggable={false}
                                    onDragStart={(e) => e.preventDefault()}
                                  />
                                </Show>
                                <button
                                  type="button"
                                  class="mizuna-video-play-btn is-large"
                                  aria-label="動画を再生"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setPlayingLightboxVideoId(item.id);
                                  }}
                                >
                                  <i>play_arrow</i>
                                </button>
                              </div>
                            }
                          >
                            <video
                              class="mizuna-lightbox-video"
                              src={item.dataUrl}
                              poster={item.thumbUrl || undefined}
                              controls
                              autoplay
                              playsinline
                              onClick={(e) => e.stopPropagation()}
                            />
                          </Show>
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </div>
            </div>

            {/* ボトムバー: ファイル情報・WebP削減率 & リセットボタン & 閉じるボタン */}
            <div class="mizuna-lightbox-bottombar">
              <div class="mizuna-lightbox-bottombar-inner" onClick={(e) => e.stopPropagation()}>
                <Show when={previewModalImage()?.id} keyed>
                  {(_id) => {
                    const img = () => previewModalImage();
                    return (
                    <>
                      <div class="mizuna-lightbox-fileinfo">
                        <div class="mizuna-lightbox-filename-row">
                          <Show when={attachedImages().length > 1}>
                            <span class="mizuna-lightbox-order-badge">
                              {currentPreviewIndex() + 1} / {attachedImages().length}
                            </span>
                          </Show>
                          <span class="mizuna-lightbox-filename" title={img()?.name}>
                            {img()?.name}
                          </span>
                        </div>
                        <div class="mizuna-lightbox-meta">
                          <Show
                            when={!img()?.driveFileId}
                            fallback={
                              <span class="mizuna-lightbox-badge">
                                {t('note.drive_badge_uploaded')}
                              </span>
                            }
                          >
                            <span class="mizuna-lightbox-raw-size">
                              {(((img()?.originalSize ?? 0) / 1024)).toFixed(1)} KB
                            </span>
                            <Show
                              when={img()?.compressedSize !== undefined}
                              fallback={
                                <div class="mizuna-lightbox-compressing-wrap">
                                  <span class="mizuna-lightbox-compressing">
                                    <span class="mizuna-lightbox-compressing-spinner" />
                                    {img()?.file.type.startsWith('video/')
                                      ? '動画圧縮中...'
                                      : 'WebP圧縮中...'}
                                  </span>
                                  <div
                                    class={`mizuna-lightbox-mini-bar ${
                                      (() => {
                                        const id = img()?.id;
                                        return id && getCompressionProgress(id) !== undefined
                                          ? 'is-determinate'
                                          : '';
                                      })()
                                    }`}
                                    role="progressbar"
                                    aria-valuemin={0}
                                    aria-valuemax={100}
                                    aria-valuenow={(() => {
                                      const id = img()?.id;
                                      return id ? getCompressionProgress(id) : undefined;
                                    })()}
                                    aria-label={
                                      img()?.file.type.startsWith('video/')
                                        ? '動画圧縮中'
                                        : 'WebP圧縮中'
                                    }
                                  >
                                    <div
                                      class="mizuna-lightbox-mini-bar-fill"
                                      style={(() => {
                                        const id = img()?.id;
                                        const p = id ? getCompressionProgress(id) : undefined;
                                        return p !== undefined ? { width: `${p}%` } : undefined;
                                      })()}
                                    />
                                  </div>
                                </div>
                              }
                            >
                              <Show
                                when={
                                  (img()?.compressedSize ?? 0) < (img()?.originalSize ?? 1)
                                }
                              >
                                <i class="mizuna-lightbox-meta-arrow">arrow_forward</i>
                                <span class="mizuna-lightbox-webp-size">
                                  {(((img()?.compressedSize ?? 0) / 1024)).toFixed(1)} KB (
                                  {img()?.file.type.startsWith('video/')
                                    ? img()?.compressedFile?.type.includes('mp4')
                                      ? 'MP4'
                                      : 'WebM'
                                    : 'WebP'}
                                  )
                                </span>
                                <span class="mizuna-lightbox-badge">
                                  {Math.max(
                                    0,
                                    Math.round(
                                      (((img()?.originalSize ?? 1) -
                                        (img()?.compressedSize ?? 0)) /
                                        (img()?.originalSize ?? 1)) *
                                        100
                                    )
                                  )}
                                  % 削減
                                </span>
                              </Show>
                            </Show>
                          </Show>
                        </div>
                      </div>

                      <div class="mizuna-lightbox-actions">
                        <Show when={platformCaps().supportsDrive && !img()?.driveFileId}>
                          <label class="mizuna-lightbox-folder-picker">
                            <i>folder</i>
                            <select
                              aria-label="このファイルの保存先フォルダ"
                              value={img()?.uploadFolderId ?? uploadFolderId() ?? ''}
                              onChange={(e) => {
                                const id = img()?.id;
                                if (!id) return;
                                setAttachedImageUploadFolder(
                                  id,
                                  e.currentTarget.value ? e.currentTarget.value : null
                                );
                              }}
                            >
                              <option value="">最上位</option>
                              <For each={driveFoldersForUpload()}>
                                {(folder) => <option value={folder.id}>{folder.name}</option>}
                              </For>
                            </select>
                          </label>
                          <button
                            type="button"
                            class="mizuna-btn mizuna-btn-outline mizuna-btn-sm mizuna-lightbox-new-folder-btn"
                            aria-label="新しいフォルダを作成"
                            title="新しいフォルダを作成"
                            onClick={() => {
                              setNewUploadFolderName('');
                              setIsCreatingUploadFolder((prev) => !prev);
                            }}
                          >
                            <i>create_new_folder</i>
                          </button>
                        </Show>
                        <Show when={platformCaps().supportsImageSensitive}>
                          <button
                            type="button"
                            class={`mizuna-btn mizuna-btn-ghost mizuna-lightbox-action-btn ${
                              img()?.isSensitive ? 'is-sensitive-active' : ''
                            }`}
                            aria-pressed={img()?.isSensitive ? 'true' : 'false'}
                            onClick={() => {
                              const id = img()?.id;
                              if (id) toggleAttachedImageSensitive(id);
                            }}
                          >
                            <i>{img()?.isSensitive ? 'visibility_off' : 'visibility'}</i>
                            <span>センシティブ</span>
                          </button>
                        </Show>
                        <Show when={img()?.editState}>
                          <button
                            type="button"
                            class="mizuna-btn mizuna-btn-ghost mizuna-lightbox-action-btn"
                            onClick={() => {
                              const id = img()?.id;
                              if (id) handleResetImage(id);
                            }}
                          >
                            <i>restart_alt</i>
                            <span>加工をリセット</span>
                          </button>
                        </Show>

                        <button
                          type="button"
                          class="circle mizuna-lightbox-close-icon-btn"
                          onClick={() => setPreviewModalImageId(null)}
                          aria-label="閉じる"
                        >
                          <i>close</i>
                        </button>
                      </div>
                      <Show
                        when={
                          platformCaps().supportsDrive &&
                          !img()?.driveFileId &&
                          isCreatingUploadFolder()
                        }
                      >
                        <div class="mizuna-drive-inline-folder-row is-compact is-lightbox">
                          <input
                            type="text"
                            placeholder="新しいフォルダ名..."
                            aria-label="新しいアップロード先フォルダ名"
                            value={newUploadFolderName()}
                            onInput={(e) => setNewUploadFolderName(e.currentTarget.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                const id = img()?.id;
                                if (id) void handleCreateUploadFolder(id);
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setIsCreatingUploadFolder(false);
                                setNewUploadFolderName('');
                              }
                            }}
                          />
                          <button
                            type="button"
                            class="mizuna-btn mizuna-btn-primary mizuna-btn-sm"
                            disabled={isSubmittingUploadFolder()}
                            onClick={() => {
                              const id = img()?.id;
                              if (id) void handleCreateUploadFolder(id);
                            }}
                          >
                            {isSubmittingUploadFolder() ? '作成中...' : '作成'}
                          </button>
                          <button
                            type="button"
                            class="mizuna-btn mizuna-btn-outline mizuna-btn-sm"
                            disabled={isSubmittingUploadFolder()}
                            onClick={() => {
                              setIsCreatingUploadFolder(false);
                              setNewUploadFolderName('');
                            }}
                          >
                            取消
                          </button>
                        </div>
                      </Show>
                      <Show when={platformCaps().supportsImageAlt}>
                        <div class="mizuna-lightbox-alt-box">
                          <div class="mizuna-lightbox-alt-header">
                            <label for="mizuna_lightbox_alt_input">ALT（画像の説明）</label>
                            <span>{(img()?.alt ?? '').length} / 1500</span>
                          </div>
                          <textarea
                            id="mizuna_lightbox_alt_input"
                            class="mizuna-lightbox-alt-input"
                            rows={2}
                            maxlength={1500}
                            placeholder="画像の内容を説明するテキストを入力..."
                            value={img()?.alt ?? ''}
                            onInput={(e) => {
                              const id = img()?.id;
                              if (id) updateAttachedImageAlt(id, e.currentTarget.value);
                            }}
                          />
                        </div>
                      </Show>
                    </>
                    );
                  }}
                </Show>
              </div>
            </div>
          </div>
        </Portal>
      </Show>

      {/* 画像加工モーダル */}
      <Show when={editingImageItem()} keyed>
        {(item) => {
          const alreadyEdited = Boolean(item.isToolsEdited);
          const unframedFile = item.hasExifFrame ? (item.rawFile || undefined) : undefined;
          const exifSourceFile = item.rawFile || item.file;
          return (
            <ToolsEditorModal
              file={alreadyEdited ? item.file : (item.rawFile || item.file)}
              unframedFile={unframedFile}
              exifSourceFile={exifSourceFile}
              presets={buildToolsEditorPresets(settings(), currentUser(), { alreadyEdited })}
              onClose={() => setEditingImageItem(null)}
              onSave={(updatedFile, meta) => {
                showToast('画像を編集しました', 'success');
                handleSaveEditedImage(item.id, updatedFile, undefined, meta);
              }}
            />
          );
        }}
      </Show>

      {/* 下書き一覧モーダル */}
      <DraftsModal
        isOpen={isDraftsModalOpen()}
        onClose={() => setIsDraftsModalOpen(false)}
      />

      {/* 画像追加・Misskeyドライブ選択モーダル */}
      <DriveImagePickerModal
        isOpen={isDrivePickerOpen()}
        onClose={() => setIsDrivePickerOpen(false)}
        onOpenLocalFilePicker={() => fileInputRef?.click()}
      />

      {/* カスタム絵文字ピッカーモーダル */}
      <CustomEmojiPickerModal
        isOpen={isCustomEmojiPickerOpen()}
        onClose={() => setIsCustomEmojiPickerOpen(false)}
        onSelectEmoji={handleSelectCustomEmoji}
      />

      {/* アップロード先フォルダ一括設定モーダル */}
      <Show when={isUploadFolderModalOpen()}>
        <Portal>
          <div
            class="mizuna-drive-modal-backdrop"
            onClick={() => setIsUploadFolderModalOpen(false)}
          >
            <form
              class="mizuna-drive-modal"
              onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => {
                e.preventDefault();
                const nextId = draftBulkUploadFolderId();
                setUploadFolderId(nextId);
                for (const item of attachedImages()) {
                  if (!item.driveFileId) {
                    setAttachedImageUploadFolder(item.id, nextId);
                  }
                }
                setIsUploadFolderModalOpen(false);
              }}
            >
              <h3>アップロード先フォルダを一括設定</h3>
              <div class="mizuna-drive-field">
                <span>保存先フォルダ</span>
                <select
                  aria-label="アップロード先フォルダ"
                  value={draftBulkUploadFolderId() ?? ''}
                  onChange={(e) =>
                    setDraftBulkUploadFolderId(e.currentTarget.value ? e.currentTarget.value : null)
                  }
                >
                  <option value="">マイドライブ（最上位）</option>
                  <For each={driveFoldersForUpload()}>
                    {(folder) => <option value={folder.id}>{folder.name}</option>}
                  </For>
                </select>
                <Show
                  when={isCreatingUploadFolder()}
                  fallback={
                    <button
                      type="button"
                      class="mizuna-btn mizuna-btn-outline mizuna-btn-sm mizuna-drive-inline-folder-trigger"
                      onClick={() => {
                        setNewUploadFolderName('');
                        setIsCreatingUploadFolder(true);
                      }}
                    >
                      <i>create_new_folder</i>
                      <span>新しいフォルダを作成</span>
                    </button>
                  }
                >
                  <div class="mizuna-drive-inline-folder-row">
                    <input
                      type="text"
                      placeholder="新しいフォルダ名"
                      aria-label="新しいアップロード先フォルダ名"
                      value={newUploadFolderName()}
                      onInput={(e) => setNewUploadFolderName(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleCreateUploadFolder();
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          setIsCreatingUploadFolder(false);
                          setNewUploadFolderName('');
                        }
                      }}
                      autofocus
                    />
                    <button
                      type="button"
                      class="mizuna-btn mizuna-btn-primary mizuna-btn-sm"
                      disabled={isSubmittingUploadFolder()}
                      onClick={() => void handleCreateUploadFolder()}
                    >
                      {isSubmittingUploadFolder() ? '作成中...' : '作成'}
                    </button>
                    <button
                      type="button"
                      class="mizuna-btn mizuna-btn-outline mizuna-btn-sm"
                      disabled={isSubmittingUploadFolder()}
                      onClick={() => {
                        setIsCreatingUploadFolder(false);
                        setNewUploadFolderName('');
                      }}
                    >
                      取消
                    </button>
                  </div>
                </Show>
              </div>
              <ModalActions
                onCancel={() => setIsUploadFolderModalOpen(false)}
                confirmLabel="適用"
              />
            </form>
          </div>
        </Portal>
      </Show>

      {/* 送信失敗アカウント一覧モーダル */}
      <Show when={isFailedAccountsModalOpen()}>
        <Portal>
          <div
            class="mizuna-drive-modal-backdrop"
            onClick={() => setIsFailedAccountsModalOpen(false)}
          >
            <div
              class="mizuna-drive-modal"
              role="dialog"
              aria-modal="true"
              aria-label="送信に失敗したアカウント"
              onClick={(e) => e.stopPropagation()}
            >
              <h3>送信に失敗したアカウント</h3>
              <p class="mizuna-failed-modal-desc">
                今回の起動中に投稿へ失敗したアカウントです。再試行するアカウントを選択してください（次回送信成功でリセットされます）。
              </p>
              <Show when={failedPostAccounts().length > 1}>
                <div class="mizuna-failed-modal-toolbar">
                  <button
                    type="button"
                    class="mizuna-btn mizuna-btn-outline mizuna-btn-sm"
                    onClick={() => {
                      const allIds = failedPostAccounts()
                        .map((acc) => acc.id)
                        .filter((id): id is number => id !== undefined);
                      const allSelected =
                        allIds.length > 0 &&
                        allIds.every((id) => selectedFailedAccountIds().includes(id));
                      setSelectedFailedAccountIds(allSelected ? [] : allIds);
                    }}
                  >
                    {failedPostAccounts().every(
                      (acc) =>
                        acc.id !== undefined && selectedFailedAccountIds().includes(acc.id)
                    )
                      ? 'すべて解除'
                      : 'すべて選択'}
                  </button>
                  <span class="mizuna-failed-modal-count">
                    {selectedFailedAccountIds().length} / {failedPostAccounts().length} 件選択中
                  </span>
                </div>
              </Show>
              <div class="mizuna-failed-modal-list">
                <For each={failedPostAccounts()}>
                  {(failedAcc) => {
                    const platform = () => getAccountPlatform(failedAcc);
                    const isChecked = () =>
                      failedAcc.id !== undefined &&
                      selectedFailedAccountIds().includes(failedAcc.id);
                    return (
                      <button
                        type="button"
                        class={`mizuna-failed-modal-item ${isChecked() ? 'is-selected' : ''}`}
                        aria-pressed={isChecked() ? 'true' : 'false'}
                        onClick={() => {
                          if (failedAcc.id === undefined) return;
                          const targetId = failedAcc.id;
                          setSelectedFailedAccountIds((prev) =>
                            prev.includes(targetId)
                              ? prev.filter((id) => id !== targetId)
                              : [...prev, targetId]
                          );
                        }}
                      >
                        <input
                          type="checkbox"
                          class="mizuna-failed-modal-checkbox"
                          checked={isChecked()}
                          tabindex={-1}
                          aria-hidden="true"
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => {
                            if (failedAcc.id === undefined) return;
                            const targetId = failedAcc.id;
                            setSelectedFailedAccountIds((prev) =>
                              prev.includes(targetId)
                                ? prev.filter((id) => id !== targetId)
                                : [...prev, targetId]
                            );
                          }}
                        />
                        <img
                          src={getDisplayAvatarUrl(failedAcc.avatarurl, settings().is_visible_icon)}
                          alt=""
                          class="mizuna-failed-modal-avatar"
                          onError={(e) => {
                            e.currentTarget.onerror = null;
                            e.currentTarget.src = '/icon.png';
                          }}
                        />
                        <div class="mizuna-failed-modal-info">
                          <span class="mizuna-failed-modal-name">
                            {failedAcc.name || failedAcc.username}
                          </span>
                          <span class="mizuna-failed-modal-handle">
                            <PlatformIcon platform={platform()} size={12} />
                            <span>
                              @{failedAcc.username}@{failedAcc.address}
                            </span>
                          </span>
                        </div>
                      </button>
                    );
                  }}
                </For>
              </div>
              <ModalActions
                cancelLabel="閉じる"
                onCancel={() => setIsFailedAccountsModalOpen(false)}
                confirmType="button"
                confirmLabel={
                  selectedFailedAccountIds().length > 1
                    ? `${selectedFailedAccountIds().length}件を選択して再試行`
                    : '選択して再試行'
                }
                confirmDisabled={selectedFailedAccountIds().length === 0}
                onConfirm={() => {
                  const selected = selectedFailedAccountIds();
                  if (selected.length === 0) return;
                  if (selected.length === 1) {
                    const targetId = selected[0];
                    setMultiAccountIds([]);
                    if (currentUser()?.id !== targetId) {
                      switchAccount(targetId);
                    }
                    const targetAcc = failedPostAccounts().find((a) => a.id === targetId);
                    setIsFailedAccountsModalOpen(false);
                    if (targetAcc) {
                      showToast(
                        `${targetAcc.name || targetAcc.username} (@${targetAcc.username}) を選択しました`,
                        'info'
                      );
                    }
                  } else {
                    setMultiAccountIds(selected);
                    setIsFailedAccountsModalOpen(false);
                    showToast(
                      `${selected.length}件のアカウントを選択しました（送信ボタンで再試行できます）`,
                      'info'
                    );
                  }
                  noteInputRef?.focus();
                }}
              />
            </div>
          </div>
        </Portal>
      </Show>
    </div>
  );
}
