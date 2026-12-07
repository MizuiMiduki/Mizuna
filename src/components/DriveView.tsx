import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';
import { useApp } from '../store/appStore';
import { isBlueskyAccount, isMastodonAccount, type AccountRecord } from '../db/database';
import { ToolsEditorModal } from './ToolsEditorModal';
import type { ToolsEditorPresets } from '../utils/toolsBridge';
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

interface BreadcrumbItem {
  id: string | null;
  name: string;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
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

export function DriveView() {
  const { accounts, currentUser, settings, switchAccount, setCurrentView, showToast, openDialog } =
    useApp();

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
    { id: null, name: 'ルート' },
  ]);
  const [searchQuery, setSearchQuery] = createSignal('');
  const [isLoading, setIsLoading] = createSignal(false);
  const [isLoadingMore, setIsLoadingMore] = createSignal(false);
  const [hasMoreFiles, setHasMoreFiles] = createSignal(false);
  const [isUploading, setIsUploading] = createSignal(false);
  const [isDragOver, setIsDragOver] = createSignal(false);
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null);

  // モーダル系状態
  const [editingFile, setEditingFile] = createSignal<MisskeyFile | null>(null);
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

  const [allKnownFolders, setAllKnownFolders] = createSignal<MisskeyDriveFolder[]>([]);
  const [pendingEditFile, setPendingEditFile] = createSignal<File | null>(null);
  const [isFetchingForEdit, setIsFetchingForEdit] = createSignal(false);

  let fileInputRef: HTMLInputElement | undefined;
  let editUploadInputRef: HTMLInputElement | undefined;

  const editorPresets = createMemo<ToolsEditorPresets>(() => {
    const s = settings();
    const acc = activeMisskeyAccount();
    const defaultUserText = acc ? `@${acc.username}@${acc.address}` : '';
    const signatureText = s.signature_text?.trim() || s.watermark_text?.trim() || defaultUserText;
    const watermarkText = s.watermark_text?.trim() || defaultUserText || '@username@instance';
    const sigPos = s.signature_position ?? s.watermark_position;
    const hasSigPos = Boolean(sigPos && sigPos !== 'none');
    const resolvedSigPos = sigPos && sigPos !== 'none' ? sigPos : 'bottom-right';
    return {
      watermark: {
        enabled: Boolean(s.watermark_enabled && watermarkText),
        text: watermarkText,
        pattern: s.watermark_pattern || 'diagonal',
        opacity: (s.watermark_opacity ?? 22) / 100,
      },
      signature: {
        enabled: Boolean(hasSigPos && signatureText),
        text: signatureText,
        position: resolvedSigPos,
        opacity: (s.watermark_opacity ?? 45) / 100,
      },
    };
  });

  const handleEditExistingFile = async (file: MisskeyFile) => {
    if (isFetchingForEdit()) return;
    setIsFetchingForEdit(true);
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
      showToast('サーバー制限（CORS）等のため画像を直接読み込めませんでした。端末から「加工してアップロード」をご利用ください。', 'warning');
    } finally {
      setIsFetchingForEdit(false);
    }
  };

  const currentFolderId = createMemo(() => {
    const trail = breadcrumbs();
    return trail[trail.length - 1]?.id ?? null;
  });

  const usagePercent = createMemo(() => {
    const info = driveInfo();
    if (!info || info.capacity <= 0) return 0;
    return Math.min(100, Math.round((info.usage / info.capacity) * 100));
  });

  const filteredFolders = createMemo(() => {
    const q = searchQuery().trim().toLowerCase();
    if (!q) return folders();
    return folders().filter((f) => f.name.toLowerCase().includes(q));
  });

  const filteredFiles = createMemo(() => {
    const q = searchQuery().trim().toLowerCase();
    if (!q) return files();
    return files().filter(
      (f) =>
        f.name.toLowerCase().includes(q) ||
        (f.comment && f.comment.toLowerCase().includes(q)) ||
        f.type.toLowerCase().includes(q)
    );
  });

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
    options?: { refreshInfo?: boolean }
  ) => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const [folderList, fileList, info] = await Promise.all([
        fetchDriveFolders(account, { folderId, limit: 50 }),
        fetchDriveFiles(account, { folderId, limit: 40 }),
        options?.refreshInfo !== false ? fetchDriveInfo(account) : Promise.resolve(driveInfo()),
      ]);
      setFolders(folderList);
      mergeKnownFolders(folderList);
      setFiles(fileList);
      setHasMoreFiles(fileList.length >= 40);
      if (info) setDriveInfo(info);
    } catch (err) {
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
      setIsLoading(false);
    }
  };

  // アカウント変更時はルートに戻して読込
  createEffect(
    () => activeMisskeyAccount(),
    (acc) => {
      setBreadcrumbs([{ id: null, name: 'ルート' }]);
      setAllKnownFolders([]);
      setSearchQuery('');
      if (acc) {
        void loadFolderContents(acc, null, { refreshInfo: true });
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

  const handleLoadMoreFiles = async () => {
    const acc = activeMisskeyAccount();
    const current = files();
    if (!acc || isLoadingMore() || current.length === 0) return;
    const untilId = current[current.length - 1].id;
    setIsLoadingMore(true);
    try {
      const more = await fetchDriveFiles(acc, {
        folderId: currentFolderId(),
        limit: 40,
        untilId,
      });
      if (more.length > 0) {
        const existingIds = new Set(current.map((f) => f.id));
        const unique = more.filter((f) => !existingIds.has(f.id));
        setFiles([...current, ...unique]);
      }
      setHasMoreFiles(more.length >= 40);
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
    let successCount = 0;
    const uploaded: MisskeyFile[] = [];
    const targetFolderId = currentFolderId();

    try {
      for (const file of list) {
        const created = await uploadDriveFile(acc, file, {
          folderId: targetFolderId,
        });
        uploaded.push(created);
        successCount++;
      }
      if (uploaded.length > 0) {
        setFiles((prev) => [...uploaded.reverse(), ...prev]);
      }
      showToast(`${successCount} 件のファイルをアップロードしました`, 'success');
      try {
        const info = await fetchDriveInfo(acc);
        setDriveInfo(info);
      } catch {
        // 容量表示の更新失敗は致命的ではない
      }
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

  const openEditFolderModal = async (folder: MisskeyDriveFolder, e: MouseEvent) => {
    e.stopPropagation();
    setEditingFolder(folder);
    setEditFolderName(folder.name);
    setEditFolderParentId(folder.parentId ?? null);
    const acc = activeMisskeyAccount();
    if (acc) {
      try {
        const rootFolders = await fetchDriveFolders(acc, { folderId: null, limit: 50 });
        mergeKnownFolders(rootFolders);
      } catch {
        // ignore
      }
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

  const handleDeleteFolder = (folder: MisskeyDriveFolder, e: MouseEvent) => {
    e.stopPropagation();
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
    setEditingFile(file);
    setEditFileName(file.name);
    setEditFileComment(file.comment ?? '');
    setEditFileSensitive(Boolean(file.isSensitive));
    setEditFileFolderId(file.folderId ?? currentFolderId());
    const acc = activeMisskeyAccount();
    if (acc) {
      try {
        const rootFolders = await fetchDriveFolders(acc, { folderId: null, limit: 50 });
        mergeKnownFolders(rootFolders);
      } catch {
        // ignore
      }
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
              try {
                const info = await fetchDriveInfo(acc);
                setDriveInfo(info);
              } catch {
                // ignore
              }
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

  const handleCopyFileUrl = async (url: string, e?: MouseEvent) => {
    e?.stopPropagation();
    try {
      await navigator.clipboard.writeText(url);
      showToast('ファイル URL をコピーしました', 'success');
    } catch {
      showToast('URL のコピーに失敗しました', 'error');
    }
  };

  return (
    <div
      class={`mizuna-drive-view ${isDragOver() ? 'is-drag-over' : ''}`}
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
      <div class="mizuna-drive-header">
        <div class="mizuna-drive-title-row">
          <div class="mizuna-drive-title-group">
            <button
              type="button"
              class="mizuna-btn mizuna-btn-ghost mizuna-btn-sm"
              onClick={() => setCurrentView('note')}
              title="投稿画面へ戻る"
            >
              <i>arrow_back</i>
            </button>
            <h2 class="mizuna-section-title">
              <i>cloud</i>
              <span>Misskey ドライブ管理</span>
            </h2>
          </div>

          <Show when={misskeyAccounts().length > 1}>
            <select
              class="mizuna-drive-account-select"
              aria-label="管理する Misskey アカウント"
              value={String(activeMisskeyAccount()?.id ?? '')}
              onChange={(e) => {
                const nextId = Number(e.currentTarget.value);
                if (Number.isFinite(nextId)) {
                  switchAccount(nextId);
                }
              }}
            >
              <For each={misskeyAccounts()}>
                {(acc) => (
                  <option value={String(acc.id)}>
                    @{acc.username}@{acc.address}
                  </option>
                )}
              </For>
            </select>
          </Show>
        </div>

        <Show when={activeMisskeyAccount()}>
          {(acc) => (
            <div class="mizuna-drive-account-meta">
              <span class="mizuna-drive-account-label">
                @{acc().username}@{acc().address}
              </span>
              <Show when={driveInfo()}>
                {(info) => (
                  <div class="mizuna-drive-capacity">
                    <span class="mizuna-drive-capacity-text">
                      {formatBytes(info().usage)} / {formatBytes(info().capacity)} ({usagePercent()}%)
                    </span>
                    <div class="mizuna-drive-capacity-bar" aria-hidden="true">
                      <div
                        class="mizuna-drive-capacity-fill"
                        style={{ width: `${usagePercent()}%` }}
                      />
                    </div>
                  </div>
                )}
              </Show>
            </div>
          )}
        </Show>
      </div>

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
        {/* パンくず & ツールバー */}
        <div class="mizuna-drive-toolbar">
          <nav class="mizuna-drive-breadcrumbs" aria-label="フォルダ階層">
            <For each={breadcrumbs()}>
              {(crumb, idx) => (
                <>
                  <Show when={idx() > 0}>
                    <span class="mizuna-drive-crumb-sep">/</span>
                  </Show>
                  <button
                    type="button"
                    class={`mizuna-drive-crumb-btn ${
                      idx() === breadcrumbs().length - 1 ? 'is-current' : ''
                    }`}
                    onClick={() => handleBreadcrumbClick(idx())}
                    disabled={idx() === breadcrumbs().length - 1}
                  >
                    <Show when={idx() === 0}>
                      <i>home</i>
                    </Show>
                    <span>{crumb.name}</span>
                  </button>
                </>
              )}
            </For>
          </nav>

          <div class="mizuna-drive-actions">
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
            <button
              type="button"
              class="mizuna-btn mizuna-btn-primary mizuna-btn-sm"
              onClick={() => fileInputRef?.click()}
              disabled={isUploading()}
            >
              <i>{isUploading() ? 'hourglass_top' : 'upload_file'}</i>
              <span>{isUploading() ? 'アップロード中...' : 'アップロード'}</span>
            </button>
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
            <button
              type="button"
              class="mizuna-btn mizuna-btn-outline mizuna-btn-sm"
              onClick={() => editUploadInputRef?.click()}
              disabled={isUploading()}
            >
              <i>tune</i>
              <span>加工してアップロード</span>
            </button>
            <button
              type="button"
              class="mizuna-btn mizuna-btn-outline mizuna-btn-sm"
              onClick={() => {
                setNewFolderName('');
                setIsCreateFolderOpen(true);
              }}
            >
              <i>create_new_folder</i>
              <span>新規フォルダ</span>
            </button>
            <button
              type="button"
              class="mizuna-btn mizuna-btn-ghost mizuna-btn-sm"
              onClick={handleRefresh}
              disabled={isLoading()}
              title="再読み込み"
              aria-label="ドライブを再読み込み"
            >
              <i>refresh</i>
            </button>
          </div>
        </div>

        {/* 検索バー */}
        <div class="mizuna-drive-search-wrap">
          <i>search</i>
          <input
            type="search"
            class="mizuna-drive-search-input"
            placeholder="このフォルダ内のファイル・フォルダを検索..."
            value={searchQuery()}
            onInput={(e) => setSearchQuery(e.currentTarget.value)}
          />
        </div>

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
          {/* フォルダ一覧 */}
          <Show when={filteredFolders().length > 0}>
            <section class="mizuna-drive-section" aria-label="フォルダ">
              <h3 class="mizuna-drive-section-label">フォルダ ({filteredFolders().length})</h3>
              <div class="mizuna-drive-folder-grid">
                <For each={filteredFolders()}>
                  {(folder) => (
                    <div
                      class="mizuna-drive-folder-card"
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
                      <div class="mizuna-drive-folder-main">
                        <i class="mizuna-drive-folder-icon">folder</i>
                        <div class="mizuna-drive-folder-info">
                          <span class="mizuna-drive-folder-name">{folder.name}</span>
                          <Show
                            when={
                              folder.foldersCount !== undefined || folder.filesCount !== undefined
                            }
                          >
                            <span class="mizuna-drive-folder-counts">
                              {folder.foldersCount ?? 0} フォルダ / {folder.filesCount ?? 0} ファイル
                            </span>
                          </Show>
                        </div>
                      </div>
                      <div class="mizuna-drive-item-actions">
                        <button
                          type="button"
                          class="mizuna-drive-icon-btn"
                          title="フォルダを編集・移動"
                          aria-label={`フォルダ ${folder.name} を編集`}
                          onClick={(e) => void openEditFolderModal(folder, e)}
                        >
                          <i>edit</i>
                        </button>
                        <button
                          type="button"
                          class="mizuna-drive-icon-btn is-danger"
                          title="フォルダを削除"
                          aria-label={`フォルダ ${folder.name} を削除`}
                          onClick={(e) => handleDeleteFolder(folder, e)}
                        >
                          <i>delete</i>
                        </button>
                      </div>
                    </div>
                  )}
                </For>
              </div>
            </section>
          </Show>

          {/* ファイル一覧 */}
          <section class="mizuna-drive-section" aria-label="ファイル">
            <h3 class="mizuna-drive-section-label">ファイル ({filteredFiles().length})</h3>
            <Show
              when={filteredFiles().length > 0}
              fallback={
                <Show when={filteredFolders().length === 0}>
                  <div class="mizuna-drive-empty-folder">
                    <i>folder_open</i>
                    <p>このフォルダは空です。ファイルをドラッグ＆ドロップまたはアップロードできます。</p>
                  </div>
                </Show>
              }
            >
              <div class="mizuna-drive-file-grid">
                <For each={filteredFiles()}>
                  {(file) => {
                    const isImage = () => file.type?.startsWith('image/');
                    return (
                      <div
                        class="mizuna-drive-file-card"
                        onClick={() => void openEditFileModal(file)}
                      >
                        <div class="mizuna-drive-file-thumb">
                          <Show
                            when={isImage()}
                            fallback={
                              <div class="mizuna-drive-file-icon-box">
                                <i>{getFileIcon(file.type || '')}</i>
                              </div>
                            }
                          >
                            <img
                              src={file.thumbnailUrl || file.url}
                              alt={file.comment || file.name}
                              loading="lazy"
                              class={file.isSensitive ? 'is-sensitive' : ''}
                            />
                          </Show>
                          <Show when={file.isSensitive}>
                            <span class="mizuna-drive-nsfw-badge">NSFW</span>
                          </Show>
                        </div>

                        <div class="mizuna-drive-file-body">
                          <div class="mizuna-drive-file-name" title={file.name}>
                            {file.name}
                          </div>
                          <div class="mizuna-drive-file-meta">
                            <span>{file.size ? formatBytes(file.size) : file.type}</span>
                          </div>
                        </div>

                        <div class="mizuna-drive-file-footer">
                          <button
                            type="button"
                            class="mizuna-drive-icon-btn"
                            title="URL をコピー"
                            aria-label={`${file.name} の URL をコピー`}
                            onClick={(e) => void handleCopyFileUrl(file.url, e)}
                          >
                            <i>link</i>
                          </button>
                          <button
                            type="button"
                            class="mizuna-drive-icon-btn"
                            title="編集・移動"
                            aria-label={`${file.name} を編集`}
                            onClick={(e) => {
                              e.stopPropagation();
                              void openEditFileModal(file);
                            }}
                          >
                            <i>edit</i>
                          </button>
                          <button
                            type="button"
                            class="mizuna-drive-icon-btn is-danger"
                            title="削除"
                            aria-label={`${file.name} を削除`}
                            onClick={(e) => handleDeleteFile(file, e)}
                          >
                            <i>delete</i>
                          </button>
                        </div>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>

            <Show when={hasMoreFiles()}>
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
      </Show>

      {/* 新規フォルダ作成モーダル */}
      <Show when={isCreateFolderOpen()}>
        <div
          class="mizuna-drive-modal-backdrop"
          onClick={() => setIsCreateFolderOpen(false)}
        >
          <form
            class="mizuna-drive-modal"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCreateFolderSubmit}
          >
            <h3>新規フォルダを作成</h3>
            <label class="mizuna-drive-field">
              <span>フォルダ名</span>
              <input
                type="text"
                required
                placeholder="例: 写真・イラスト"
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

      {/* フォルダ編集・移動モーダル */}
      <Show when={editingFolder()}>
        {(folder) => (
          <div
            class="mizuna-drive-modal-backdrop"
            onClick={() => setEditingFolder(null)}
          >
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
              <label class="mizuna-drive-field">
                <span>移動先フォルダ</span>
                <select
                  value={editFolderParentId() ?? ''}
                  onChange={(e) =>
                    setEditFolderParentId(e.currentTarget.value ? e.currentTarget.value : null)
                  }
                >
                  <option value="">ルート（最上位）</option>
                  <For each={allKnownFolders().filter((f) => f.id !== folder().id)}>
                    {(candidate) => <option value={candidate.id}>{candidate.name}</option>}
                  </For>
                </select>
              </label>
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

      {/* ファイル編集・プレビューモーダル */}
      <Show when={editingFile()}>
        {(file) => (
          <div
            class="mizuna-drive-modal-backdrop"
            onClick={() => setEditingFile(null)}
          >
            <form
              class="mizuna-drive-modal"
              onClick={(e) => e.stopPropagation()}
              onSubmit={handleSaveFile}
            >
              <h3>ファイル詳細・編集</h3>
              <Show when={file().type?.startsWith('image/')}>
                <div class="mizuna-drive-modal-preview">
                  <img src={file().url} alt={file().comment || file().name} />
                </div>
              </Show>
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
              <label class="mizuna-drive-field">
                <span>移動先フォルダ</span>
                <select
                  value={editFileFolderId() ?? ''}
                  onChange={(e) =>
                    setEditFileFolderId(e.currentTarget.value ? e.currentTarget.value : null)
                  }
                >
                  <option value="">ルート（最上位）</option>
                  <For each={allKnownFolders()}>
                    {(candidate) => <option value={candidate.id}>{candidate.name}</option>}
                  </For>
                </select>
              </label>
              <label class="mizuna-drive-checkbox">
                <input
                  type="checkbox"
                  checked={editFileSensitive()}
                  onChange={(e) => setEditFileSensitive(e.currentTarget.checked)}
                />
                <span>センシティブ（NSFW / 閲覧注意）としてマークする</span>
              </label>
              <div class="mizuna-drive-modal-actions">
                <button
                  type="button"
                  class="mizuna-btn mizuna-btn-error-text"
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
                <div style={{ flex: 1 }} />
                <button
                  type="button"
                  class="mizuna-btn mizuna-btn-text"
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
    </div>
  );
}
