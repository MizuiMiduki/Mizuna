import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { Portal } from '@solidjs/web';
import { useApp } from '../store/appStore';
import { animateViewEnter } from '../utils/animation';
import { isBlueskyAccount, isMastodonAccount, type AccountRecord } from '../db/database';
import {
  createDriveFolder,
  deleteDriveFile,
  deleteDriveFolder,
  fetchDriveFiles,
  fetchDriveFolders,
  fetchDriveInfo,
  MisskeyApiError,
  updateDriveFile,
  updateDriveFolder,
  uploadDriveFile,
  type MisskeyDriveFolder,
  type MisskeyDriveInfo,
  type MisskeyFile,
} from '../services/misskeyApi';
import { ToolsEditorModal } from './ToolsEditorModal';
import { buildToolsEditorPresets } from '../utils/toolsBridge';
import {
  matchesDateFilter,
  sortDriveFiles,
  type DateFilterPreset,
  type DriveSortKey,
} from '../utils/driveFilter';

interface BreadcrumbItem {
  id: string | null;
  name: string;
}

type ViewMode = 'grid' | 'list';
type SortKey = DriveSortKey;
type FileCategory = 'all' | 'image' | 'video' | 'audio' | 'document';

const CATEGORY_CHIPS: readonly { id: FileCategory; label: string; icon: string }[] = [
  { id: 'all', label: 'すべて', icon: 'apps' },
  { id: 'image', label: '画像', icon: 'image' },
  { id: 'video', label: '動画', icon: 'movie' },
  { id: 'audio', label: '音声', icon: 'audio_file' },
  { id: 'document', label: '書類', icon: 'description' },
];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

function formatDateShort(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('ja-JP', { year: 'numeric', month: 'short', day: 'numeric' });
}

function getFileIcon(mimeType: string): string {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'movie';
  if (mimeType.startsWith('audio/')) return 'audio_file';
  if (mimeType.includes('pdf') || mimeType.startsWith('text/')) return 'description';
  if (mimeType.includes('zip') || mimeType.includes('archive') || mimeType.includes('compressed')) {
    return 'folder_zip';
  }
  return 'insert_drive_file';
}

function matchesCategory(mimeType: string, category: FileCategory): boolean {
  if (category === 'all') return true;
  if (category === 'image') return mimeType.startsWith('image/');
  if (category === 'video') return mimeType.startsWith('video/');
  if (category === 'audio') return mimeType.startsWith('audio/');
  if (category === 'document') {
    return (
      mimeType.includes('pdf') ||
      mimeType.startsWith('text/') ||
      mimeType.includes('json') ||
      mimeType.includes('document')
    );
  }
  return true;
}

function getDriveFileTypeParam(category: FileCategory): string | undefined {
  if (category === 'image') return 'image/*';
  if (category === 'video') return 'video/*';
  if (category === 'audio') return 'audio/*';
  return undefined;
}

interface DriveRootCacheEntry {
  driveInfo: MisskeyDriveInfo | null;
  folders: MisskeyDriveFolder[];
  files: MisskeyFile[];
  hasMoreFiles: boolean;
}

const driveRootCache = new Map<string, DriveRootCacheEntry>();

function getDriveCacheKey(account: AccountRecord): string {
  return `${account.address}:${account.username}`;
}

export function clearDriveViewCache(): void {
  driveRootCache.clear();
}

export function DriveView() {
  const {
    accounts,
    currentUser,
    settings,
    switchAccount,
    setCurrentView,
    showToast,
    openDialog,
    pushModalBackHandler,
  } = useApp();

  const misskeyAccounts = createMemo(() =>
    accounts().filter((acc) => !isBlueskyAccount(acc) && !isMastodonAccount(acc))
  );

  const activeMisskeyAccount = createMemo<AccountRecord | null>(() => {
    const cur = currentUser();
    if (cur && !isBlueskyAccount(cur) && !isMastodonAccount(cur)) {
      return cur;
    }
    return misskeyAccounts()[0] ?? null;
  });

  const [driveInfo, setDriveInfo] = createSignal<MisskeyDriveInfo | null>(null);
  const [folders, setFolders] = createSignal<MisskeyDriveFolder[]>([]);
  const [files, setFiles] = createSignal<MisskeyFile[]>([]);
  const [breadcrumbs, setBreadcrumbs] = createSignal<BreadcrumbItem[]>([
    { id: null, name: 'マイドライブ' },
  ]);
  const [searchQuery, setSearchQuery] = createSignal('');
  const [viewMode, setViewMode] = createSignal<ViewMode>('grid');
  const [sortKey, setSortKey] = createSignal<SortKey>('newest');
  const [categoryFilter, setCategoryFilter] = createSignal<FileCategory>('all');
  const [datePreset, setDatePreset] = createSignal<DateFilterPreset>('all');
  const [dateFrom, setDateFrom] = createSignal('');
  const [dateTo, setDateTo] = createSignal('');
  const DRIVE_FILES_PAGE_SIZE = 10;
  const [isLoading, setIsLoading] = createSignal(false);
  const [isLoadingMore, setIsLoadingMore] = createSignal(false);
  const [hasMoreFiles, setHasMoreFiles] = createSignal(false);
  const [isUploading, setIsUploading] = createSignal(false);
  const [isDragOver, setIsDragOver] = createSignal(false);
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null);

  const [selectedFileIds, setSelectedFileIds] = createSignal<string[]>([]);
  const [selectedFolderIds, setSelectedFolderIds] = createSignal<string[]>([]);
  const [isSelectionMode, setIsSelectionMode] = createSignal(false);
  const [isBulkMoving, setIsBulkMoving] = createSignal(false);
  const [bulkMoveTargetId, setBulkMoveTargetId] = createSignal<string | null>(null);

  const [isNewMenuOpen, setIsNewMenuOpen] = createSignal(false);
  const [openMenuKey, setOpenMenuKey] = createSignal<string | null>(null);

  const [editingFile, setEditingFile] = createSignal<MisskeyFile | null>(null);
  const [isDetailVideoPlaying, setIsDetailVideoPlaying] = createSignal(false);
  const [editFileName, setEditFileName] = createSignal('');
  const [editFileComment, setEditFileComment] = createSignal('');
  const [editFileSensitive, setEditFileSensitive] = createSignal(false);
  const [editFileFolderId, setEditFileFolderId] = createSignal<string | null>(null);
  const [isSavingFile, setIsSavingFile] = createSignal(false);

  const [editingFolder, setEditingFolder] = createSignal<MisskeyDriveFolder | null>(null);
  const [editFolderName, setEditFolderName] = createSignal('');
  const [editFolderParentId, setEditFolderParentId] = createSignal<string | null>(null);
  const [isSavingFolder, setIsSavingFolder] = createSignal(false);

  const [isCreateFolderOpen, setIsCreateFolderOpen] = createSignal(false);
  const [newFolderName, setNewFolderName] = createSignal('');
  const [isCreatingFolder, setIsCreatingFolder] = createSignal(false);
  const [inlineFolderTarget, setInlineFolderTarget] = createSignal<
    'editFolder' | 'bulkMove' | 'editFile' | null
  >(null);
  const [inlineFolderName, setInlineFolderName] = createSignal('');
  const [isCreatingInlineFolder, setIsCreatingInlineFolder] = createSignal(false);

  const [allKnownFolders, setAllKnownFolders] = createSignal<MisskeyDriveFolder[]>([]);
  const [pendingEditFile, setPendingEditFile] = createSignal<File | null>(null);
  const [isFetchingForEdit, setIsFetchingForEdit] = createSignal(false);
  const [lightboxFile, setLightboxFile] = createSignal<MisskeyFile | null>(null);
  const [lightboxRotation, setLightboxRotation] = createSignal(0);

  const lightboxImageList = createMemo(() =>
    filteredFiles().filter((f) => f.type?.startsWith('image/'))
  );
  const lightboxIndex = createMemo(() => {
    const cur = lightboxFile();
    if (!cur) return -1;
    return lightboxImageList().findIndex((f) => f.id === cur.id);
  });

  const openDriveLightbox = (file: MisskeyFile) => {
    setLightboxRotation(0);
    setLightboxFile(file);
  };

  const closeDriveLightbox = () => {
    setLightboxFile(null);
    setLightboxRotation(0);
  };

  const handlePrevLightboxImage = () => {
    const list = lightboxImageList();
    if (list.length <= 1) return;
    const idx = lightboxIndex();
    const nextIdx = idx > 0 ? idx - 1 : list.length - 1;
    setLightboxRotation(0);
    setLightboxFile(list[nextIdx]);
  };

  const handleNextLightboxImage = () => {
    const list = lightboxImageList();
    if (list.length <= 1) return;
    const idx = lightboxIndex();
    const nextIdx = idx < list.length - 1 ? idx + 1 : 0;
    setLightboxRotation(0);
    setLightboxFile(list[nextIdx]);
  };

  createEffect(
    () => Boolean(lightboxFile()),
    (isOpen) => {
      if (!isOpen) return;
      const cleanupBack = pushModalBackHandler(() => closeDriveLightbox());
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeDriveLightbox();
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          handlePrevLightboxImage();
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          handleNextLightboxImage();
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => {
        cleanupBack();
        window.removeEventListener('keydown', handleKeyDown);
      };
    }
  );

  createEffect(
    () => Boolean(pendingEditFile()),
    (isOpen) => {
      if (!isOpen) return;
      return pushModalBackHandler(() => setPendingEditFile(null));
    }
  );

  createEffect(
    () => Boolean(editingFile()),
    (isOpen) => {
      if (!isOpen) return;
      return pushModalBackHandler(() => {
        setIsDetailVideoPlaying(false);
        setEditingFile(null);
      });
    }
  );

  createEffect(
    () => Boolean(editingFolder()),
    (isOpen) => {
      if (!isOpen) return;
      return pushModalBackHandler(() => setEditingFolder(null));
    }
  );

  createEffect(
    () => isCreateFolderOpen(),
    (isOpen) => {
      if (!isOpen) return;
      return pushModalBackHandler(() => setIsCreateFolderOpen(false));
    }
  );

  createEffect(
    () => isBulkMoving(),
    (isOpen) => {
      if (!isOpen) return;
      return pushModalBackHandler(() => setIsBulkMoving(false));
    }
  );

  createEffect(
    () => isNewMenuOpen(),
    (isOpen) => {
      if (!isOpen) return;
      return pushModalBackHandler(() => setIsNewMenuOpen(false));
    }
  );

  createEffect(
    () => breadcrumbs().length > 1,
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

  let fileInputRef: HTMLInputElement | undefined;
  let editUploadInputRef: HTMLInputElement | undefined;
  let containerRef: HTMLDivElement | undefined;

  onSettled(() => {
    animateViewEnter(containerRef);
  });

  const currentFolderId = createMemo(() => {
    const trail = breadcrumbs();
    return trail[trail.length - 1]?.id ?? null;
  });

  const usagePercent = createMemo(() => {
    const info = driveInfo();
    if (!info || info.capacity <= 0) return 0;
    return Math.min(100, Math.round((info.usage / info.capacity) * 100));
  });

  const totalSelectedCount = createMemo(
    () => selectedFileIds().length + selectedFolderIds().length
  );

  const editorPresets = createMemo(() =>
    buildToolsEditorPresets(settings(), activeMisskeyAccount())
  );

  let rootFoldersLoadedForAccountId: number | null = null;

  const refreshDriveCapacity = async (account: AccountRecord) => {
    try {
      const info = await fetchDriveInfo(account);
      setDriveInfo(info);
    } catch {
      // 容量表示の更新失敗は操作全体のエラーにしない
    }
  };

  const ensureRootFoldersCached = async (account: AccountRecord) => {
    const accId = account.id ?? null;
    if (accId !== null && rootFoldersLoadedForAccountId === accId) return;
    try {
      const rootFolders = await fetchDriveFolders(account, { folderId: null, limit: 50 });
      mergeKnownFolders(rootFolders);
      if (accId !== null) rootFoldersLoadedForAccountId = accId;
    } catch {
      // ignore
    }
  };

  const filteredFolders = createMemo(() => {
    const q = searchQuery().trim().toLowerCase();
    const list = q
      ? folders().filter((f) => f.name.toLowerCase().includes(q))
      : [...folders()];
    if (sortKey() === 'name') {
      return list.sort((a, b) => a.name.localeCompare(b.name, 'ja'));
    }
    return list;
  });

  const filteredFiles = createMemo(() => {
    const q = searchQuery().trim().toLowerCase();
    const cat = categoryFilter();
    const preset = datePreset();
    const fromDate = dateFrom();
    const toDate = dateTo();
    const list = files().filter((f) => {
      if (!matchesCategory(f.type || '', cat)) return false;
      if (!matchesDateFilter(f.createdAt, { preset, fromDate, toDate })) return false;
      if (!q) return true;
      return (
        f.name.toLowerCase().includes(q) ||
        (f.comment && f.comment.toLowerCase().includes(q)) ||
        (f.type && f.type.toLowerCase().includes(q))
      );
    });
    return sortDriveFiles(list, sortKey());
  });

  const clearSelection = () => {
    setSelectedFileIds([]);
    setSelectedFolderIds([]);
    setIsSelectionMode(false);
  };

  const selectAllInCurrentFolder = () => {
    setSelectedFolderIds(filteredFolders().map((f) => f.id));
    setSelectedFileIds(filteredFiles().map((f) => f.id));
    setIsSelectionMode(true);
  };

  const isSelecting = createMemo(() => isSelectionMode() || totalSelectedCount() > 0);

  const toggleFileSelection = (fileId: string, e?: Event) => {
    e?.stopPropagation();
    setSelectedFileIds((prev) =>
      prev.includes(fileId) ? prev.filter((id) => id !== fileId) : [...prev, fileId]
    );
  };

  const toggleFolderSelection = (folderId: string, e?: Event) => {
    e?.stopPropagation();
    setSelectedFolderIds((prev) =>
      prev.includes(folderId) ? prev.filter((id) => id !== folderId) : [...prev, folderId]
    );
  };

  const mergeKnownFolders = (loaded: MisskeyDriveFolder[]) => {
    setAllKnownFolders((prev) => {
      const map = new Map<string, MisskeyDriveFolder>();
      for (const item of prev) map.set(item.id, item);
      for (const item of loaded) map.set(item.id, item);
      return Array.from(map.values());
    });
  };

  const loadFolderContents = async (
    account: AccountRecord,
    folderId: string | null,
    options?: { refreshInfo?: boolean; category?: FileCategory; silent?: boolean }
  ) => {
    const isSilent = Boolean(options?.silent);
    if (!isSilent) {
      setIsLoading(true);
      setHasMoreFiles(false);
    }
    setErrorMessage(null);
    if (!isSilent) {
      clearSelection();
      setOpenMenuKey(null);
    }
    const activeCategory = options?.category ?? categoryFilter();
    const typeParam = getDriveFileTypeParam(activeCategory);
    try {
      const [folderList, fileList, info] = await Promise.all([
        fetchDriveFolders(account, { folderId, limit: 50 }),
        fetchDriveFiles(account, {
          folderId,
          limit: DRIVE_FILES_PAGE_SIZE + 1,
          type: typeParam,
        }),
        options?.refreshInfo !== false ? fetchDriveInfo(account) : Promise.resolve(driveInfo()),
      ]);
      const hasMore = fileList.length > DRIVE_FILES_PAGE_SIZE;
      const pageFiles = hasMore ? fileList.slice(0, DRIVE_FILES_PAGE_SIZE) : fileList;
      setFolders(folderList);
      mergeKnownFolders(folderList);
      setFiles(pageFiles);
      setHasMoreFiles(hasMore);
      if (info) setDriveInfo(info);
      if (folderId === null && activeCategory === 'all') {
        driveRootCache.set(getDriveCacheKey(account), {
          driveInfo: info ?? null,
          folders: folderList,
          files: pageFiles,
          hasMoreFiles: hasMore,
        });
      }
    } catch (err) {
      if (isSilent) return;
      const isPerm =
        err instanceof MisskeyApiError && (err.status === 401 || err.status === 403);
      const msg = isPerm
        ? 'ドライブ操作の権限が不足しています。アカウント管理画面から再認証してください。'
        : err instanceof Error
          ? err.message
          : 'ドライブ情報の読み込みに失敗しました';
      setErrorMessage(msg);
      showToast(msg, 'error');
    } finally {
      if (!isSilent) {
        setIsLoading(false);
      }
    }
  };

  createEffect(
    () => activeMisskeyAccount(),
    (acc) => {
      setBreadcrumbs([{ id: null, name: 'マイドライブ' }]);
      setAllKnownFolders([]);
      rootFoldersLoadedForAccountId = null;
      setSearchQuery('');
      clearSelection();
      if (acc) {
        const cached = driveRootCache.get(getDriveCacheKey(acc));
        if (cached) {
          setDriveInfo(cached.driveInfo);
          setFolders(cached.folders);
          mergeKnownFolders(cached.folders);
          setFiles(cached.files);
          setHasMoreFiles(cached.hasMoreFiles);
          setIsLoading(false);
          void loadFolderContents(acc, null, { refreshInfo: true, silent: true });
        } else {
          void loadFolderContents(acc, null, { refreshInfo: true });
        }
      } else {
        setDriveInfo(null);
        setFolders([]);
        setFiles([]);
      }
    }
  );

  const handleRefresh = () => {
    const acc = activeMisskeyAccount();
    if (!acc || isLoading()) return;
    void loadFolderContents(acc, currentFolderId(), { refreshInfo: true });
  };

  const handleEnterFolder = (folder: MisskeyDriveFolder) => {
    if (isSelecting()) {
      toggleFolderSelection(folder.id);
      return;
    }
    const acc = activeMisskeyAccount();
    if (!acc) return;
    setBreadcrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
    setSearchQuery('');
    void loadFolderContents(acc, folder.id, { refreshInfo: false });
  };

  const handleBreadcrumbClick = (index: number) => {
    const acc = activeMisskeyAccount();
    const trail = breadcrumbs();
    if (!acc || index < 0 || index >= trail.length || index === trail.length - 1) return;
    const nextTrail = trail.slice(0, index + 1);
    const targetId = nextTrail[nextTrail.length - 1]?.id ?? null;
    setBreadcrumbs(nextTrail);
    setSearchQuery('');
    void loadFolderContents(acc, targetId, { refreshInfo: false });
  };

  const handleCategoryChange = (nextCategory: FileCategory) => {
    const prevCategory = categoryFilter();
    setCategoryFilter(nextCategory);
    const acc = activeMisskeyAccount();
    if (!acc) return;
    if (getDriveFileTypeParam(prevCategory) !== getDriveFileTypeParam(nextCategory)) {
      void loadFolderContents(acc, currentFolderId(), {
        refreshInfo: false,
        category: nextCategory,
      });
    }
  };

  const handleFolderFilterSelect = (folderIdValue: string) => {
    const acc = activeMisskeyAccount();
    if (!acc) return;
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
    void loadFolderContents(acc, targetId, { refreshInfo: false });
  };

  const handleLoadMoreFiles = async () => {
    const acc = activeMisskeyAccount();
    const current = files();
    if (!acc || isLoadingMore() || current.length === 0) return;
    const untilId = current[current.length - 1].id;
    setIsLoadingMore(true);
    try {
      const more = await fetchDriveFiles(acc, {
        folderId: currentFolderId(),
        limit: DRIVE_FILES_PAGE_SIZE + 1,
        untilId,
        type: getDriveFileTypeParam(categoryFilter()),
      });
      const hasMore = more.length > DRIVE_FILES_PAGE_SIZE;
      const pageItems = hasMore ? more.slice(0, DRIVE_FILES_PAGE_SIZE) : more;
      let addedCount = 0;
      if (pageItems.length > 0) {
        const existingIds = new Set(current.map((f) => f.id));
        const unique = pageItems.filter((f) => !existingIds.has(f.id));
        addedCount = unique.length;
        if (unique.length > 0) {
          setFiles([...current, ...unique]);
        }
      }
      setHasMoreFiles(hasMore && addedCount > 0);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '追加読み込みに失敗しました', 'error');
    } finally {
      setIsLoadingMore(false);
    }
  };

  const handleUploadFiles = async (selectedFiles: FileList | File[]) => {
    const acc = activeMisskeyAccount();
    const list = Array.from(selectedFiles);
    if (!acc || list.length === 0 || isUploading()) return;

    setIsUploading(true);
    const targetFolderId = currentFolderId();

    try {
      const uploaded = await Promise.all(
        list.map((file) => uploadDriveFile(acc, file, { folderId: targetFolderId }))
      );
      if (uploaded.length > 0) {
        setFiles((prev) => [...uploaded, ...prev]);
      }
      showToast(`${uploaded.length} 件のファイルをアップロードしました`, 'success');
      void refreshDriveCapacity(acc);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'ファイルのアップロードに失敗しました',
        'error'
      );
    } finally {
      setIsUploading(false);
      if (fileInputRef) {
        fileInputRef.value = '';
      }
    }
  };

  const handleEditExistingFile = async (file: MisskeyFile) => {
    if (isFetchingForEdit()) return;
    setIsFetchingForEdit(true);
    setOpenMenuKey(null);
    try {
      const res = await fetch(file.url);
      if (!res.ok) {
        throw new Error(`画像の取得に失敗しました (HTTP ${res.status})`);
      }
      const blob = await res.blob();
      const loadedFile = new File([blob], file.name || 'drive-image.png', {
        type: blob.type || file.type || 'image/png',
      });
      setEditingFile(null);
      setPendingEditFile(loadedFile);
    } catch {
      showToast(
        'サーバー制限（CORS）等のため画像を直接読み込めませんでした。端末から「画像を加工してアップロード」をご利用ください。',
        'warning'
      );
    } finally {
      setIsFetchingForEdit(false);
    }
  };

  const handleCreateFolderSubmit = async (e: Event) => {
    e.preventDefault();
    const acc = activeMisskeyAccount();
    const name = newFolderName().trim();
    if (!acc || !name || isCreatingFolder()) return;

    setIsCreatingFolder(true);
    try {
      const created = await createDriveFolder(acc, name, currentFolderId());
      setFolders((prev) => [created, ...prev]);
      mergeKnownFolders([created]);
      setNewFolderName('');
      setIsCreateFolderOpen(false);
      showToast(`フォルダ「${created.name}」を作成しました`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'フォルダの作成に失敗しました', 'error');
    } finally {
      setIsCreatingFolder(false);
    }
  };

  const resetInlineFolderCreator = () => {
    setInlineFolderTarget(null);
    setInlineFolderName('');
  };

  const openEditFolderModal = async (folder: MisskeyDriveFolder, e?: MouseEvent) => {
    e?.stopPropagation();
    setOpenMenuKey(null);
    resetInlineFolderCreator();
    setEditingFolder(folder);
    setEditFolderName(folder.name);
    setEditFolderParentId(folder.parentId ?? null);
    const acc = activeMisskeyAccount();
    if (acc) {
      void ensureRootFoldersCached(acc);
    }
  };

  const handleSaveFolder = async (e: Event) => {
    e.preventDefault();
    const acc = activeMisskeyAccount();
    const target = editingFolder();
    const nextName = editFolderName().trim();
    if (!acc || !target || !nextName || isSavingFolder()) return;

    setIsSavingFolder(true);
    try {
      const nextParentId = editFolderParentId();
      const updated = await updateDriveFolder(acc, target.id, {
        name: nextName,
        parentId: nextParentId,
      });
      if ((updated.parentId ?? null) !== currentFolderId()) {
        setFolders((prev) => prev.filter((f) => f.id !== target.id));
      } else {
        setFolders((prev) => prev.map((f) => (f.id === target.id ? { ...f, ...updated } : f)));
      }
      mergeKnownFolders([updated]);
      setEditingFolder(null);
      showToast('フォルダを更新しました', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'フォルダの更新に失敗しました', 'error');
    } finally {
      setIsSavingFolder(false);
    }
  };

  const handleDeleteFolder = (folder: MisskeyDriveFolder, e?: MouseEvent) => {
    e?.stopPropagation();
    setOpenMenuKey(null);
    const acc = activeMisskeyAccount();
    if (!acc) return;

    openDialog({
      title: 'フォルダの削除',
      contentText: `フォルダ「${folder.name}」を削除してもよろしいですか？（空のフォルダのみ削除できるサーバーもあります）`,
      buttons: [
        { label: 'キャンセル', variant: 'text' },
        {
          label: '削除する',
          variant: 'error',
          onClick: async () => {
            try {
              await deleteDriveFolder(acc, folder.id);
              setFolders((prev) => prev.filter((f) => f.id !== folder.id));
              setAllKnownFolders((prev) => prev.filter((f) => f.id !== folder.id));
              showToast(`フォルダ「${folder.name}」を削除しました`, 'success');
            } catch (err) {
              showToast(
                err instanceof Error ? err.message : 'フォルダの削除に失敗しました',
                'error'
              );
            }
          },
        },
      ],
    });
  };

  const openEditFileModal = async (file: MisskeyFile) => {
    if (isSelecting()) {
      toggleFileSelection(file.id);
      return;
    }
    setOpenMenuKey(null);
    setIsDetailVideoPlaying(false);
    resetInlineFolderCreator();
    setEditingFile(file);
    setEditFileName(file.name);
    setEditFileComment(file.comment ?? '');
    setEditFileSensitive(Boolean(file.isSensitive));
    setEditFileFolderId(file.folderId ?? currentFolderId());
    const acc = activeMisskeyAccount();
    if (acc) {
      void ensureRootFoldersCached(acc);
    }
  };

  const handleSaveFile = async (e: Event) => {
    e.preventDefault();
    const acc = activeMisskeyAccount();
    const target = editingFile();
    const nextName = editFileName().trim();
    if (!acc || !target || !nextName || isSavingFile()) return;

    setIsSavingFile(true);
    try {
      const nextFolderId = editFileFolderId();
      const updated = await updateDriveFile(acc, target.id, {
        name: nextName,
        comment: editFileComment().trim() || null,
        isSensitive: editFileSensitive(),
        folderId: nextFolderId,
      });

      if ((updated.folderId ?? null) !== currentFolderId()) {
        setFiles((prev) => prev.filter((f) => f.id !== target.id));
      } else {
        setFiles((prev) => prev.map((f) => (f.id === target.id ? { ...f, ...updated } : f)));
      }
      setEditingFile(null);
      showToast('ファイル情報を更新しました', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'ファイルの更新に失敗しました', 'error');
    } finally {
      setIsSavingFile(false);
    }
  };

  const handleDeleteFile = (file: MisskeyFile, e?: MouseEvent) => {
    e?.stopPropagation();
    setOpenMenuKey(null);
    const acc = activeMisskeyAccount();
    if (!acc) return;

    openDialog({
      title: 'ファイルの削除',
      contentText: `「${file.name}」をドライブから完全に削除しますか？この操作は取り消せません。`,
      buttons: [
        { label: 'キャンセル', variant: 'text' },
        {
          label: '削除する',
          variant: 'error',
          onClick: async () => {
            try {
              await deleteDriveFile(acc, file.id);
              setFiles((prev) => prev.filter((f) => f.id !== file.id));
              if (editingFile()?.id === file.id) {
                setEditingFile(null);
              }
              showToast(`「${file.name}」を削除しました`, 'success');
              void refreshDriveCapacity(acc);
            } catch (err) {
              showToast(
                err instanceof Error ? err.message : 'ファイルの削除に失敗しました',
                'error'
              );
            }
          },
        },
      ],
    });
  };

  const handleBulkDelete = () => {
    const acc = activeMisskeyAccount();
    const fIds = selectedFileIds();
    const dIds = selectedFolderIds();
    if (!acc || fIds.length + dIds.length === 0) return;

    openDialog({
      title: '選択アイテムの削除',
      contentText: `選択中の ${fIds.length + dIds.length} 件を削除しますか？この操作は取り消せません。`,
      buttons: [
        { label: 'キャンセル', variant: 'text' },
        {
          label: '削除する',
          variant: 'error',
          onClick: async () => {
            try {
              await Promise.all([
                ...fIds.map((fid) => deleteDriveFile(acc, fid)),
                ...dIds.map((did) => deleteDriveFolder(acc, did)),
              ]);
              setFiles((prev) => prev.filter((f) => !fIds.includes(f.id)));
              setFolders((prev) => prev.filter((f) => !dIds.includes(f.id)));
              clearSelection();
              showToast(`${fIds.length + dIds.length} 件を削除しました`, 'success');
              void refreshDriveCapacity(acc);
            } catch (err) {
              showToast(err instanceof Error ? err.message : '一括削除に失敗しました', 'error');
            }
          },
        },
      ],
    });
  };

  const openBulkMoveModal = () => {
    resetInlineFolderCreator();
    setBulkMoveTargetId(currentFolderId());
    setIsBulkMoving(true);
    const acc = activeMisskeyAccount();
    if (acc) {
      void ensureRootFoldersCached(acc);
    }
  };

  const handleBulkMoveSubmit = async (e: Event) => {
    e.preventDefault();
    const acc = activeMisskeyAccount();
    const fIds = selectedFileIds();
    const dIds = selectedFolderIds();
    const targetId = bulkMoveTargetId();
    if (!acc || fIds.length + dIds.length === 0) return;

    try {
      await Promise.all([
        ...fIds.map((fid) => updateDriveFile(acc, fid, { folderId: targetId })),
        ...dIds
          .filter((did) => did !== targetId)
          .map((did) => updateDriveFolder(acc, did, { parentId: targetId })),
      ]);
      if (targetId !== currentFolderId()) {
        setFiles((prev) => prev.filter((f) => !fIds.includes(f.id)));
        setFolders((prev) => prev.filter((f) => !dIds.includes(f.id)));
      }
      clearSelection();
      setIsBulkMoving(false);
      showToast(`${fIds.length + dIds.length} 件を移動しました`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '移動に失敗しました', 'error');
    }
  };

  const handleCopyFileUrl = async (url: string, e?: MouseEvent) => {
    e?.stopPropagation();
    setOpenMenuKey(null);
    try {
      await navigator.clipboard.writeText(url);
      showToast('URL をコピーしました', 'success');
    } catch {
      showToast('URL のコピーに失敗しました', 'error');
    }
  };

  const renderFileMenu = (file: MisskeyFile, isImage: () => boolean) => {
    const menuKey = `file:${file.id}`;
    return (
      <div class="mizuna-gdrive-menu-anchor">
        <button
          type="button"
          class="mizuna-gdrive-icon-circle"
          aria-label={`${file.name} のメニュー`}
          onClick={(e) => {
            e.stopPropagation();
            setOpenMenuKey((cur) => (cur === menuKey ? null : menuKey));
          }}
        >
          <i>more_vert</i>
        </button>
        <Show when={openMenuKey() === menuKey}>
          <div class="mizuna-gdrive-popover" onClick={(e) => e.stopPropagation()}>
            <button type="button" onClick={() => void openEditFileModal(file)}>
              <i>info</i>
              <span>詳細・名前変更・移動</span>
            </button>
            <Show when={isImage()}>
              <button type="button" onClick={() => void handleEditExistingFile(file)}>
                <i>tune</i>
                <span>加工して保存</span>
              </button>
            </Show>
            <button type="button" onClick={(e) => void handleCopyFileUrl(file.url, e)}>
              <i>link</i>
              <span>リンクをコピー</span>
            </button>
            <button
              type="button"
              class="is-danger"
              onClick={(e) => handleDeleteFile(file, e)}
            >
              <i>delete</i>
              <span>削除</span>
            </button>
          </div>
        </Show>
      </div>
    );
  };

  const handleCreateInlineFolder = async (
    parentId: string | null,
    onSelect: (folderId: string) => void
  ) => {
    const acc = activeMisskeyAccount();
    const name = inlineFolderName().trim();
    if (!acc || !name || isCreatingInlineFolder()) return;

    setIsCreatingInlineFolder(true);
    try {
      const created = await createDriveFolder(acc, name, parentId);
      mergeKnownFolders([created]);
      if ((created.parentId ?? null) === currentFolderId()) {
        setFolders((prev) => [created, ...prev]);
      }
      onSelect(created.id);
      resetInlineFolderCreator();
      showToast(`フォルダ「${created.name}」を作成しました`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'フォルダの作成に失敗しました', 'error');
    } finally {
      setIsCreatingInlineFolder(false);
    }
  };

  const renderInlineFolderCreator = (
    target: 'editFolder' | 'bulkMove' | 'editFile',
    parentId: string | null,
    onSelect: (folderId: string) => void
  ) => (
    <Show
      when={inlineFolderTarget() === target}
      fallback={
        <button
          type="button"
          class="mizuna-drive-inline-folder-trigger"
          onClick={() => {
            setInlineFolderTarget(target);
            setInlineFolderName('');
          }}
        >
          ＋ 新しいフォルダを作成
        </button>
      }
    >
      <div class="mizuna-drive-inline-folder-row">
        <input
          type="text"
          placeholder="新しいフォルダ名"
          value={inlineFolderName()}
          onInput={(e) => setInlineFolderName(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void handleCreateInlineFolder(parentId, onSelect);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              resetInlineFolderCreator();
            }
          }}
          autofocus
        />
        <button
          type="button"
          class="mizuna-btn mizuna-btn-primary"
          disabled={!inlineFolderName().trim() || isCreatingInlineFolder()}
          onClick={() => void handleCreateInlineFolder(parentId, onSelect)}
        >
          {isCreatingInlineFolder() ? '作成中...' : '作成'}
        </button>
        <button
          type="button"
          class="mizuna-btn mizuna-btn-outline"
          disabled={isCreatingInlineFolder()}
          onClick={resetInlineFolderCreator}
        >
          取消
        </button>
      </div>
    </Show>
  );

  return (
    <div
      ref={containerRef}
      class={`mizuna-gdrive-page ${isDragOver() ? 'is-drag-over' : ''}`}
      onClick={() => {
        if (openMenuKey()) setOpenMenuKey(null);
        if (isNewMenuOpen()) setIsNewMenuOpen(false);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        setIsDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
          void handleUploadFiles(e.dataTransfer.files);
        }
      }}
    >
      <input
        ref={(el) => {
          fileInputRef = el;
        }}
        type="file"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.currentTarget.files && e.currentTarget.files.length > 0) {
            void handleUploadFiles(e.currentTarget.files);
          }
        }}
      />
      <input
        ref={(el) => {
          editUploadInputRef = el;
        }}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          const picked = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (picked) {
            setPendingEditFile(picked);
          }
        }}
      />

      <Show
        when={activeMisskeyAccount()}
        fallback={
          <div class="mizuna-drive-empty-state">
            <i>cloud_off</i>
            <p>ドライブ管理を利用できる Misskey アカウントがありません。</p>
            <button
              type="button"
              class="mizuna-btn mizuna-btn-primary"
              onClick={() => setCurrentView('add_account')}
            >
              <i>person_add</i>
              <span>アカウントを追加</span>
            </button>
          </div>
        }
      >
        {(acc) => (
          <>
            {/* Google Drive 風の検索バー（上部ピル） */}
            <div class="mizuna-gdrive-top-bar">
              <div class="mizuna-gdrive-search-pill">
                <i class="mizuna-gdrive-search-icon">search</i>
                <input
                  type="search"
                  class="mizuna-gdrive-search-input"
                  placeholder="ドライブ内を検索"
                  value={searchQuery()}
                  onInput={(e) => setSearchQuery(e.currentTarget.value)}
                />
                <Show when={searchQuery()}>
                  <button
                    type="button"
                    class="mizuna-gdrive-icon-circle"
                    aria-label="検索をクリア"
                    onClick={() => setSearchQuery('')}
                  >
                    <i>close</i>
                  </button>
                </Show>
                <button
                  type="button"
                  class="mizuna-gdrive-icon-circle"
                  onClick={handleRefresh}
                  disabled={isLoading()}
                  title="最新の状態に更新"
                  aria-label="ドライブを再読み込み"
                >
                  <i>refresh</i>
                </button>
              </div>

              <div class="mizuna-gdrive-subrow">
                <div class="mizuna-gdrive-account-chip">
                  <i>cloud</i>
                  <Show
                    when={misskeyAccounts().length > 1}
                    fallback={
                      <span>
                        @{acc().username}@{acc().address}
                      </span>
                    }
                  >
                    <select
                      class="mizuna-gdrive-account-select"
                      aria-label="管理する Misskey アカウント"
                      value={String(acc().id)}
                      onChange={(e) => {
                        const nextId = Number(e.currentTarget.value);
                        if (Number.isFinite(nextId)) switchAccount(nextId);
                      }}
                    >
                      <For each={misskeyAccounts()}>
                        {(item) => (
                          <option value={String(item.id)}>
                            @{item.username}@{item.address}
                          </option>
                        )}
                      </For>
                    </select>
                  </Show>
                </div>

                <Show when={driveInfo()}>
                  {(info) => (
                    <div class="mizuna-gdrive-storage-pill" title="ドライブ容量">
                      <div class="mizuna-gdrive-storage-bar" aria-hidden="true">
                        <div
                          class="mizuna-gdrive-storage-fill"
                          style={{ width: `${usagePercent()}%` }}
                        />
                      </div>
                      <span>
                        {formatBytes(info().usage)} / {formatBytes(info().capacity)} ({usagePercent()}%)
                      </span>
                    </div>
                  )}
                </Show>
              </div>
            </div>

            <Show
              when={!isSelecting()}
              fallback={
                <div class="mizuna-gdrive-selection-bar">
                  <div class="mizuna-gdrive-selection-left">
                    <button
                      type="button"
                      class="mizuna-gdrive-icon-circle"
                      aria-label="選択を解除"
                      onClick={clearSelection}
                    >
                      <i>close</i>
                    </button>
                    <span>{totalSelectedCount()} 件選択中</span>
                  </div>
                  <div class="mizuna-gdrive-selection-actions">
                    <button
                      type="button"
                      class="mizuna-btn mizuna-btn-ghost mizuna-btn-sm"
                      onClick={selectAllInCurrentFolder}
                    >
                      <i>select_all</i>
                      <span>すべて</span>
                    </button>
                    <button
                      type="button"
                      class="mizuna-btn mizuna-btn-ghost mizuna-btn-sm"
                      disabled={totalSelectedCount() === 0}
                      onClick={() => void openBulkMoveModal()}
                    >
                      <i>drive_file_move</i>
                      <span>移動</span>
                    </button>
                    <button
                      type="button"
                      class="mizuna-btn mizuna-btn-ghost mizuna-btn-sm is-danger-text"
                      disabled={totalSelectedCount() === 0}
                      onClick={handleBulkDelete}
                    >
                      <i>delete</i>
                      <span>削除</span>
                    </button>
                  </div>
                </div>
              }
            >
              <div class="mizuna-gdrive-nav-row">
                <nav class="mizuna-gdrive-breadcrumbs" aria-label="フォルダ階層">
                  <Show when={breadcrumbs().length > 1}>
                    <button
                      type="button"
                      class="mizuna-gdrive-icon-circle"
                      aria-label="1つ上のフォルダへ戻る"
                      title="上のフォルダへ"
                      onClick={() => handleBreadcrumbClick(breadcrumbs().length - 2)}
                    >
                      <i>arrow_back</i>
                    </button>
                  </Show>
                  <For each={breadcrumbs()}>
                    {(crumb, idx) => (
                      <>
                        <Show when={idx() > 0}>
                          <i class="mizuna-gdrive-crumb-arrow">chevron_right</i>
                        </Show>
                        <button
                          type="button"
                          class={`mizuna-gdrive-crumb-btn ${
                            idx() === breadcrumbs().length - 1 ? 'is-current' : ''
                          }`}
                          onClick={() => handleBreadcrumbClick(idx())}
                          disabled={idx() === breadcrumbs().length - 1}
                        >
                          <span>{crumb.name}</span>
                        </button>
                      </>
                    )}
                  </For>
                </nav>

                <div class="mizuna-gdrive-view-controls">
                  <button
                    type="button"
                    class="mizuna-gdrive-icon-circle"
                    aria-label="複数選択モード"
                    title="複数選択"
                    onClick={() => setIsSelectionMode(true)}
                  >
                    <i>checklist</i>
                  </button>
                  <select
                    class="mizuna-gdrive-sort-select"
                    aria-label="並び替え"
                    value={sortKey()}
                    onChange={(e) => setSortKey(e.currentTarget.value as SortKey)}
                  >
                    <option value="newest">新しい順</option>
                    <option value="oldest">古い順</option>
                    <option value="name">名前順</option>
                    <option value="size">サイズ順</option>
                  </select>
                  <button
                    type="button"
                    class="mizuna-gdrive-icon-circle"
                    aria-label={viewMode() === 'grid' ? 'リスト表示に切り替え' : 'グリッド表示に切り替え'}
                    title={viewMode() === 'grid' ? 'リスト表示' : 'グリッド表示'}
                    onClick={() => setViewMode((m) => (m === 'grid' ? 'list' : 'grid'))}
                  >
                    <i>{viewMode() === 'grid' ? 'view_list' : 'grid_view'}</i>
                  </button>
                </div>
              </div>

              <div class="mizuna-gdrive-chips" role="tablist" aria-label="ファイル種別フィルタ">
                <For each={CATEGORY_CHIPS}>
                  {(chip) => (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={categoryFilter() === chip.id ? 'true' : 'false'}
                      class={`mizuna-gdrive-chip ${categoryFilter() === chip.id ? 'is-active' : ''}`}
                      onClick={() => handleCategoryChange(chip.id)}
                    >
                      <i>{chip.icon}</i>
                      <span>{chip.label}</span>
                    </button>
                  )}
                </For>
              </div>

              <div class="mizuna-drive-subfilters">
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
            </Show>

            <Show when={errorMessage()}>
              {(err) => (
                <div class="mizuna-drive-error">
                  <i>error</i>
                  <span>{err()}</span>
                  <button
                    type="button"
                    class="mizuna-btn mizuna-btn-outline mizuna-btn-sm"
                    onClick={() => setCurrentView('accounts')}
                  >
                    アカウント管理へ
                  </button>
                </div>
              )}
            </Show>

            <Show
              when={!isLoading()}
              fallback={
                <div class="mizuna-drive-loading">
                  <div class="mizuna-spinner" />
                  <span>ドライブを読み込み中...</span>
                </div>
              }
            >
              <Show when={filteredFolders().length > 0}>
                <section class="mizuna-drive-section" aria-label="フォルダ">
                  <h3 class="mizuna-gdrive-section-title">フォルダ</h3>
                  <div
                    class={
                      viewMode() === 'list'
                        ? 'mizuna-gdrive-list'
                        : 'mizuna-gdrive-folder-grid'
                    }
                  >
                    <For each={filteredFolders()}>
                      {(folder) => {
                        const menuKey = `folder:${folder.id}`;
                        const isSelected = () => selectedFolderIds().includes(folder.id);
                        return (
                          <div
                            class={`mizuna-gdrive-folder-item ${isSelected() ? 'is-selected' : ''}`}
                            role="button"
                            tabindex={0}
                            onClick={() => handleEnterFolder(folder)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleEnterFolder(folder);
                              }
                            }}
                          >
                            <button
                              type="button"
                              class={`mizuna-gdrive-select-check ${isSelected() ? 'is-checked' : ''} ${isSelecting() ? 'is-visible' : ''}`}
                              aria-label={`フォルダ ${folder.name} を選択`}
                              onClick={(e) => toggleFolderSelection(folder.id, e)}
                            >
                              <i>{isSelected() ? 'check_circle' : 'radio_button_unchecked'}</i>
                            </button>
                            <i class="mizuna-gdrive-folder-icon">folder</i>
                            <div class="mizuna-gdrive-folder-meta">
                              <span class="mizuna-gdrive-item-name">{folder.name}</span>
                              <Show when={viewMode() === 'list'}>
                                <span class="mizuna-gdrive-item-sub">
                                  {folder.foldersCount ?? 0} フォルダ / {folder.filesCount ?? 0} ファイル
                                </span>
                              </Show>
                            </div>
                            <div class="mizuna-gdrive-menu-anchor">
                              <button
                                type="button"
                                class="mizuna-gdrive-icon-circle"
                                aria-label={`フォルダ ${folder.name} のメニュー`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOpenMenuKey((cur) => (cur === menuKey ? null : menuKey));
                                }}
                              >
                                <i>more_vert</i>
                              </button>
                              <Show when={openMenuKey() === menuKey}>
                                <div
                                  class="mizuna-gdrive-popover"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <button
                                    type="button"
                                    onClick={(e) => void openEditFolderModal(folder, e)}
                                  >
                                    <i>edit</i>
                                    <span>名前変更・移動</span>
                                  </button>
                                  <button
                                    type="button"
                                    class="is-danger"
                                    onClick={(e) => handleDeleteFolder(folder, e)}
                                  >
                                    <i>delete</i>
                                    <span>削除</span>
                                  </button>
                                </div>
                              </Show>
                            </div>
                          </div>
                        );
                      }}
                    </For>
                  </div>
                </section>
              </Show>

              <section class="mizuna-drive-section" aria-label="ファイル">
                <h3 class="mizuna-gdrive-section-title">ファイル</h3>
                <Show
                  when={filteredFiles().length > 0}
                  fallback={
                    <Show when={filteredFolders().length === 0}>
                      <Show
                        when={
                          searchQuery().trim() ||
                          categoryFilter() !== 'all' ||
                          datePreset() !== 'all'
                        }
                        fallback={
                          <div class="mizuna-drive-empty-folder">
                            <i>folder_open</i>
                            <p>ファイルやフォルダはありません。右下の「＋ 新規」から追加できます。</p>
                          </div>
                        }
                      >
                        <div class="mizuna-drive-empty-folder">
                          <i>search_off</i>
                          <p>条件に一致するファイルやフォルダが見つかりませんでした。</p>
                          <button
                            type="button"
                            class="mizuna-btn mizuna-btn-outline mizuna-btn-sm"
                            onClick={() => {
                              setSearchQuery('');
                              setDatePreset('all');
                              setDateFrom('');
                              setDateTo('');
                              handleCategoryChange('all');
                            }}
                          >
                            条件をリセット
                          </button>
                        </div>
                      </Show>
                    </Show>
                  }
                >
                  <div
                    class={
                      viewMode() === 'list' ? 'mizuna-gdrive-list' : 'mizuna-gdrive-file-grid'
                    }
                  >
                    <For each={filteredFiles()}>
                      {(file) => {
                        const isImage = () => file.type?.startsWith('image/');
                        const isVideo = () => file.type?.startsWith('video/');
                        const isSelected = () => selectedFileIds().includes(file.id);

                        return (
                          <div
                            class={`mizuna-gdrive-file-card ${
                              viewMode() === 'list' ? 'is-list' : ''
                            } ${isSelected() ? 'is-selected' : ''}`}
                            onClick={() => void openEditFileModal(file)}
                          >
                            <Show when={viewMode() === 'grid'}>
                              <div class="mizuna-gdrive-card-header">
                                <button
                                  type="button"
                                  class={`mizuna-gdrive-select-check ${isSelected() ? 'is-checked' : ''} ${isSelecting() ? 'is-visible' : ''}`}
                                  aria-label={`${file.name} を選択`}
                                  onClick={(e) => toggleFileSelection(file.id, e)}
                                >
                                  <i>{isSelected() ? 'check_circle' : 'radio_button_unchecked'}</i>
                                </button>
                                <i class="mizuna-gdrive-type-icon">
                                  {getFileIcon(file.type || '')}
                                </i>
                                <span class="mizuna-gdrive-item-name" title={file.name}>
                                  {file.name}
                                </span>
                                {renderFileMenu(file, isImage)}
                              </div>
                            </Show>

                            <div class="mizuna-gdrive-file-thumb">
                              <Show
                                when={isImage() || (isVideo() && Boolean(file.thumbnailUrl))}
                                fallback={
                                  <div class="mizuna-drive-file-icon-box">
                                    <i>{getFileIcon(file.type || '')}</i>
                                  </div>
                                }
                              >
                                <img
                                  src={
                                    isVideo()
                                      ? file.thumbnailUrl!
                                      : file.thumbnailUrl || file.url
                                  }
                                  alt={file.comment || file.name}
                                  loading="lazy"
                                  class={file.isSensitive ? 'is-sensitive' : ''}
                                />
                              </Show>
                              <Show when={isVideo() && Boolean(file.thumbnailUrl)}>
                                <span class="mizuna-video-thumb-badge" aria-hidden="true">
                                  <i>play_arrow</i>
                                </span>
                              </Show>
                              <Show when={file.isSensitive}>
                                <span class="mizuna-drive-nsfw-badge">NSFW</span>
                              </Show>
                            </div>

                            <Show when={viewMode() === 'list'}>
                              <div class="mizuna-gdrive-list-info">
                                <span class="mizuna-gdrive-item-name" title={file.name}>
                                  {file.name}
                                </span>
                                <span class="mizuna-gdrive-item-sub">
                                  {formatDateShort(file.createdAt)}
                                  {file.size ? ` · ${formatBytes(file.size)}` : ''}
                                </span>
                              </div>
                              <button
                                type="button"
                                class={`mizuna-gdrive-select-check ${isSelected() ? 'is-checked' : ''} ${isSelecting() ? 'is-visible' : ''}`}
                                aria-label={`${file.name} を選択`}
                                onClick={(e) => toggleFileSelection(file.id, e)}
                              >
                                <i>{isSelected() ? 'check_circle' : 'radio_button_unchecked'}</i>
                              </button>
                              {renderFileMenu(file, isImage)}
                            </Show>
                          </div>
                        );
                      }}
                    </For>
                  </div>
                </Show>

                <Show when={hasMoreFiles() && filteredFiles().length > 0}>
                  <div class="mizuna-drive-load-more">
                    <button
                      type="button"
                      class="mizuna-btn mizuna-btn-outline"
                      onClick={() => void handleLoadMoreFiles()}
                      disabled={isLoadingMore()}
                    >
                      {isLoadingMore() ? '読み込み中...' : 'さらに読み込む'}
                    </button>
                  </div>
                </Show>
              </section>
            </Show>

            <div class="mizuna-gdrive-fab-wrap" onClick={(e) => e.stopPropagation()}>
              <div
                class={`mizuna-gdrive-new-menu ${isNewMenuOpen() ? 'is-open' : ''}`}
                role="menu"
                aria-label="新規作成メニュー"
                aria-hidden={isNewMenuOpen() ? 'false' : 'true'}
              >
                <button
                  type="button"
                  role="menuitem"
                  tabindex={isNewMenuOpen() ? 0 : -1}
                  onClick={() => {
                    setIsNewMenuOpen(false);
                    setNewFolderName('');
                    setIsCreateFolderOpen(true);
                  }}
                >
                  <i>create_new_folder</i>
                  <span>新しいフォルダ</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  tabindex={isNewMenuOpen() ? 0 : -1}
                  disabled={isUploading()}
                  onClick={() => {
                    setIsNewMenuOpen(false);
                    fileInputRef?.click();
                  }}
                >
                  <i>upload_file</i>
                  <span>ファイルをアップロード</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  tabindex={isNewMenuOpen() ? 0 : -1}
                  disabled={isUploading()}
                  onClick={() => {
                    setIsNewMenuOpen(false);
                    editUploadInputRef?.click();
                  }}
                >
                  <i>tune</i>
                  <span>画像を加工してアップロード</span>
                </button>
              </div>

              <button
                type="button"
                class={`mizuna-gdrive-fab ${isNewMenuOpen() ? 'is-open' : ''}`}
                aria-expanded={isNewMenuOpen() ? 'true' : 'false'}
                onClick={() => setIsNewMenuOpen((v) => !v)}
                disabled={isUploading()}
              >
                <i class={isNewMenuOpen() && !isUploading() ? 'is-rotated' : ''}>
                  {isUploading() ? 'hourglass_top' : 'add'}
                </i>
                <span>{isUploading() ? '処理中...' : '新規'}</span>
              </button>
            </div>
          </>
        )}
      </Show>

      <Show when={isCreateFolderOpen()}>
        <div class="mizuna-drive-modal-backdrop" onClick={() => setIsCreateFolderOpen(false)}>
          <form
            class="mizuna-drive-modal"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCreateFolderSubmit}
          >
            <h3>新しいフォルダ</h3>
            <label class="mizuna-drive-field">
              <span>フォルダ名</span>
              <input
                type="text"
                required
                placeholder="無題のフォルダ"
                value={newFolderName()}
                onInput={(e) => setNewFolderName(e.currentTarget.value)}
              />
            </label>
            <div class="mizuna-drive-modal-actions">
              <button
                type="button"
                class="mizuna-btn mizuna-btn-text"
                onClick={() => setIsCreateFolderOpen(false)}
              >
                キャンセル
              </button>
              <button
                type="submit"
                class="mizuna-btn mizuna-btn-primary"
                disabled={isCreatingFolder() || !newFolderName().trim()}
                onClick={(e) => void handleCreateFolderSubmit(e)}
              >
                {isCreatingFolder() ? '作成中...' : '作成'}
              </button>
            </div>
          </form>
        </div>
      </Show>

      <Show when={editingFolder()}>
        {(folder) => (
          <div class="mizuna-drive-modal-backdrop" onClick={() => setEditingFolder(null)}>
            <form
              class="mizuna-drive-modal"
              onClick={(e) => e.stopPropagation()}
              onSubmit={handleSaveFolder}
            >
              <h3>フォルダを編集</h3>
              <label class="mizuna-drive-field">
                <span>フォルダ名</span>
                <input
                  type="text"
                  required
                  value={editFolderName()}
                  onInput={(e) => setEditFolderName(e.currentTarget.value)}
                />
              </label>
              <div class="mizuna-drive-field">
                <span>移動先フォルダ</span>
                <select
                  value={editFolderParentId() ?? ''}
                  onChange={(e) =>
                    setEditFolderParentId(e.currentTarget.value ? e.currentTarget.value : null)
                  }
                >
                  <option value="">マイドライブ（最上位）</option>
                  <For each={allKnownFolders().filter((f) => f.id !== folder().id)}>
                    {(candidate) => <option value={candidate.id}>{candidate.name}</option>}
                  </For>
                </select>
                {renderInlineFolderCreator('editFolder', editFolderParentId(), (id) =>
                  setEditFolderParentId(id)
                )}
              </div>
              <div class="mizuna-drive-modal-actions">
                <button
                  type="button"
                  class="mizuna-btn mizuna-btn-text"
                  onClick={() => setEditingFolder(null)}
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  class="mizuna-btn mizuna-btn-primary"
                  disabled={isSavingFolder() || !editFolderName().trim()}
                  onClick={(e) => void handleSaveFolder(e)}
                >
                  {isSavingFolder() ? '保存中...' : '保存'}
                </button>
              </div>
            </form>
          </div>
        )}
      </Show>

      <Show when={isBulkMoving()}>
        <div class="mizuna-drive-modal-backdrop" onClick={() => setIsBulkMoving(false)}>
          <form
            class="mizuna-drive-modal"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleBulkMoveSubmit}
          >
            <h3>{totalSelectedCount()} 件の移動先を選択</h3>
            <div class="mizuna-drive-field">
              <span>移動先フォルダ</span>
              <select
                value={bulkMoveTargetId() ?? ''}
                onChange={(e) =>
                  setBulkMoveTargetId(e.currentTarget.value ? e.currentTarget.value : null)
                }
              >
                <option value="">マイドライブ（最上位）</option>
                <For
                  each={allKnownFolders().filter((f) => !selectedFolderIds().includes(f.id))}
                >
                  {(candidate) => <option value={candidate.id}>{candidate.name}</option>}
                </For>
              </select>
              {renderInlineFolderCreator('bulkMove', bulkMoveTargetId(), (id) =>
                setBulkMoveTargetId(id)
              )}
            </div>
            <div class="mizuna-drive-modal-actions">
              <button
                type="button"
                class="mizuna-btn mizuna-btn-outline"
                onClick={() => setIsBulkMoving(false)}
              >
                キャンセル
              </button>
              <button
                type="submit"
                class="mizuna-btn mizuna-btn-primary"
                onClick={(e) => void handleBulkMoveSubmit(e)}
              >
                ここに移動
              </button>
            </div>
          </form>
        </div>
      </Show>

      <Show when={editingFile()}>
        {(file) => (
          <div
            class="mizuna-drive-modal-backdrop"
            onClick={() => {
              setIsDetailVideoPlaying(false);
              setEditingFile(null);
            }}
          >
            <form
              class="mizuna-drive-modal"
              onClick={(e) => e.stopPropagation()}
              onSubmit={handleSaveFile}
            >
              <h3>ファイルの詳細</h3>
              <Show when={file().type?.startsWith('image/')}>
                <div class="mizuna-drive-modal-preview">
                  <img src={file().url} alt={file().comment || file().name} />
                  <button
                    type="button"
                    class="mizuna-drive-modal-zoom-btn"
                    aria-label="画像を最大表示"
                    title="最大表示"
                    onClick={() => openDriveLightbox(file())}
                  >
                    <i>zoom_in</i>
                  </button>
                </div>
              </Show>
              <Show when={file().type?.startsWith('video/')}>
                <div class="mizuna-drive-modal-preview">
                  <Show
                    when={isDetailVideoPlaying()}
                    fallback={
                      <div
                        class="mizuna-video-poster-wrap"
                        onClick={() => setIsDetailVideoPlaying(true)}
                      >
                        <Show
                          when={file().thumbnailUrl}
                          fallback={
                            <div class="mizuna-video-poster-fallback">
                              <i>movie</i>
                            </div>
                          }
                        >
                          <img
                            src={file().thumbnailUrl!}
                            alt={file().comment || file().name}
                          />
                        </Show>
                        <button
                          type="button"
                          class="mizuna-video-play-btn"
                          aria-label="動画を再生"
                          onClick={(e) => {
                            e.stopPropagation();
                            setIsDetailVideoPlaying(true);
                          }}
                        >
                          <i>play_arrow</i>
                        </button>
                      </div>
                    }
                  >
                    <video
                      class="mizuna-drive-modal-video"
                      src={file().url}
                      poster={file().thumbnailUrl || undefined}
                      controls
                      autoplay
                      playsinline
                    />
                  </Show>
                </div>
              </Show>
              <div class="mizuna-gdrive-modal-meta-row">
                <span>
                  {file().type || 'unknown'}
                  {file().size ? ` · ${formatBytes(file().size!)}` : ''}
                  {file().createdAt ? ` · ${formatDateShort(file().createdAt)}` : ''}
                </span>
                <div class="mizuna-gdrive-modal-meta-actions">
                  <button
                    type="button"
                    class="mizuna-btn mizuna-btn-outline mizuna-btn-sm"
                    onClick={() => void handleCopyFileUrl(file().url)}
                  >
                    <i>link</i>
                    <span>URLコピー</span>
                  </button>
                </div>
              </div>
              <label class="mizuna-drive-field">
                <span>ファイル名</span>
                <input
                  type="text"
                  required
                  value={editFileName()}
                  onInput={(e) => setEditFileName(e.currentTarget.value)}
                />
              </label>
              <label class="mizuna-drive-field">
                <span>説明文（Alt テキスト）</span>
                <textarea
                  rows={2}
                  placeholder="画像の説明を入力..."
                  value={editFileComment()}
                  onInput={(e) => setEditFileComment(e.currentTarget.value)}
                />
              </label>
              <div class="mizuna-drive-field">
                <span>移動先フォルダ</span>
                <select
                  value={editFileFolderId() ?? ''}
                  onChange={(e) =>
                    setEditFileFolderId(e.currentTarget.value ? e.currentTarget.value : null)
                  }
                >
                  <option value="">マイドライブ（最上位）</option>
                  <For each={allKnownFolders()}>
                    {(candidate) => <option value={candidate.id}>{candidate.name}</option>}
                  </For>
                </select>
                {renderInlineFolderCreator('editFile', editFileFolderId(), (id) =>
                  setEditFileFolderId(id)
                )}
              </div>
              <label class="mizuna-drive-checkbox">
                <input
                  type="checkbox"
                  checked={editFileSensitive()}
                  onChange={(e) => setEditFileSensitive(e.currentTarget.checked)}
                />
                <span>センシティブ（NSFW / 閲覧注意）としてマークする</span>
              </label>
              <div class="mizuna-drive-modal-actions mizuna-drive-modal-actions-split">
                <div class="mizuna-drive-modal-actions-group">
                  <button
                    type="button"
                    class="mizuna-btn mizuna-btn-danger-outline mizuna-btn-sm"
                    onClick={() => handleDeleteFile(file())}
                  >
                    削除
                  </button>
                  <Show when={file().type?.startsWith('image/')}>
                    <button
                      type="button"
                      class="mizuna-btn mizuna-btn-outline mizuna-btn-sm"
                      disabled={isFetchingForEdit()}
                      onClick={() => void handleEditExistingFile(file())}
                    >
                      <i>tune</i>
                      <span>{isFetchingForEdit() ? '読込中...' : '加工して保存'}</span>
                    </button>
                  </Show>
                </div>
                <div class="mizuna-drive-modal-actions-group is-primary">
                  <button
                    type="button"
                    class="mizuna-btn mizuna-btn-outline"
                    onClick={() => setEditingFile(null)}
                  >
                    キャンセル
                  </button>
                  <button
                    type="submit"
                    class="mizuna-btn mizuna-btn-primary"
                    disabled={isSavingFile() || !editFileName().trim()}
                    onClick={(e) => void handleSaveFile(e)}
                  >
                    {isSavingFile() ? '保存中...' : '保存'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}
      </Show>

      <Show when={pendingEditFile()} keyed>
        {(fileToEdit) => (
          <ToolsEditorModal
            file={fileToEdit}
            exifSourceFile={fileToEdit}
            presets={editorPresets()}
            onSave={(editedFile) => {
              setPendingEditFile(null);
              void handleUploadFiles([editedFile]);
            }}
            onClose={() => setPendingEditFile(null)}
          />
        )}
      </Show>

      <Show when={lightboxFile()} keyed>
        {(file) => {
          const isRotatedSideways = () => Math.abs(lightboxRotation() % 180) === 90;
          return (
            <Portal>
              <div
                class="mizuna-lightbox"
                role="dialog"
                aria-modal="true"
                aria-label={file.name || '画像プレビュー'}
                onClick={() => closeDriveLightbox()}
              >
                <div class="mizuna-lightbox-stage">
                  <Show when={lightboxImageList().length > 1}>
                    <button
                      type="button"
                      class="circle mizuna-lightbox-nav-btn is-prev"
                      onClick={(e) => {
                        e.stopPropagation();
                        handlePrevLightboxImage();
                      }}
                      aria-label="前の画像"
                      title="前の画像 (←)"
                    >
                      <i>chevron_left</i>
                    </button>
                    <button
                      type="button"
                      class="circle mizuna-lightbox-nav-btn is-next"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleNextLightboxImage();
                      }}
                      aria-label="次の画像"
                      title="次の画像 (→)"
                    >
                      <i>chevron_right</i>
                    </button>
                  </Show>

                  <div class="mizuna-lightbox-slide" onClick={() => closeDriveLightbox()}>
                    <img
                      class={`mizuna-lightbox-img mizuna-drive-lightbox-img ${
                        isRotatedSideways() ? 'is-rotated-sideways' : ''
                      }`}
                      src={file.url}
                      alt={file.comment || file.name}
                      style={{
                        transform: `rotate(${lightboxRotation()}deg)`,
                      }}
                      draggable={false}
                      onDragStart={(e) => e.preventDefault()}
                      onClick={(e) => e.stopPropagation()}
                    />
                  </div>
                </div>

                <div class="mizuna-lightbox-bottombar">
                  <div class="mizuna-lightbox-bottombar-inner" onClick={(e) => e.stopPropagation()}>
                    <div class="mizuna-lightbox-fileinfo">
                      <div class="mizuna-lightbox-filename-row">
                        <Show when={lightboxImageList().length > 1 && lightboxIndex() >= 0}>
                          <span class="mizuna-lightbox-order-badge">
                            {lightboxIndex() + 1} / {lightboxImageList().length}
                          </span>
                        </Show>
                        <span class="mizuna-lightbox-filename" title={file.name}>
                          {file.name}
                        </span>
                      </div>
                    </div>

                    <div class="mizuna-lightbox-actions">
                      <button
                        type="button"
                        class="circle mizuna-lightbox-close-icon-btn"
                        onClick={() => setLightboxRotation((r) => r - 90)}
                        aria-label="左に90度回転"
                        title="左に90度回転"
                      >
                        <i>rotate_left</i>
                      </button>
                      <button
                        type="button"
                        class="circle mizuna-lightbox-close-icon-btn"
                        onClick={() => setLightboxRotation((r) => r + 90)}
                        aria-label="右に90度回転"
                        title="右に90度回転"
                      >
                        <i>rotate_right</i>
                      </button>
                      <button
                        type="button"
                        class="circle mizuna-lightbox-close-icon-btn"
                        onClick={() => closeDriveLightbox()}
                        aria-label="閉じる"
                        title="閉じる"
                      >
                        <i>close</i>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </Portal>
          );
        }}
      </Show>
    </div>
  );
}
