import { Portal } from '@solidjs/web';
import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { useApp } from '../store/appStore';
import { getDisplayAvatarUrl } from '../utils/image';
import { escapeHtml } from '../utils/mfm';
import { getMissingPermissions } from '../utils/version';
import {
  getAccountPlatform,
  isBlueskyAccount,
  isMastodonAccount,
  type AccountGroupPreset,
  type AccountRecord,
} from '../db/database';
import { PlatformIcon } from './PlatformIcon';
import { ModalActions } from './ModalActions';
import { animateModalLeave, EASING, prefersReducedMotion, safeAnimate } from '../utils/animation';

export function AccountView() {
  const {
    accounts,
    currentUser,
    settings,
    updateSettings,
    switchAccount,
    deleteSelectedAccounts,
    reorderAccounts,
    setCurrentView,
    openDialog,
    showToast,
    pushModalBackHandler,
  } = useApp();

  const [isDeleteMode, setIsDeleteMode] = createSignal(false);
  const [isReorderMode, setIsReorderMode] = createSignal(false);
  const [selectedIds, setSelectedIds] = createSignal<number[]>([]);
  const [draggedIndex, setDraggedIndex] = createSignal<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = createSignal<number | null>(null);
  let listRef: HTMLDivElement | undefined;

  // アカウントグループ管理
  const accountGroups = createMemo(() => settings().account_groups ?? []);
  const [isGroupModalOpen, setIsGroupModalOpen] = createSignal(false);
  const [editingGroupId, setEditingGroupId] = createSignal<string | null>(null);
  const [groupNameInput, setGroupNameInput] = createSignal('');
  const [groupAccountIdsInput, setGroupAccountIdsInput] = createSignal<number[]>([]);
  let groupModalCardRef: HTMLDivElement | undefined;
  let groupModalBackdropRef: HTMLDivElement | undefined;

  const openCreateGroupModal = () => {
    setEditingGroupId(null);
    setGroupNameInput('');
    const currentId = currentUser()?.id;
    setGroupAccountIdsInput(currentId !== undefined ? [currentId] : []);
    setIsGroupModalOpen(true);
  };

  const openEditGroupModal = (group: AccountGroupPreset) => {
    setEditingGroupId(group.id);
    setGroupNameInput(group.name);
    const validIds = group.accountIds.filter((id) =>
      accounts().some((acc) => acc.id === id)
    );
    setGroupAccountIdsInput(validIds);
    setIsGroupModalOpen(true);
  };

  const closeGroupModal = async () => {
    if (groupModalCardRef && groupModalBackdropRef) {
      await animateModalLeave(groupModalCardRef, groupModalBackdropRef);
    }
    setIsGroupModalOpen(false);
  };

  createEffect(
    () => isGroupModalOpen(),
    (open) => {
      if (!open) return;
      return pushModalBackHandler(() => {
        void closeGroupModal();
      });
    }
  );

  const toggleGroupAccountId = (accountId: number | undefined) => {
    if (accountId === undefined) return;
    setGroupAccountIdsInput((prev) =>
      prev.includes(accountId) ? prev.filter((id) => id !== accountId) : [...prev, accountId]
    );
  };

  const handleSaveGroup = async (e?: Event) => {
    e?.preventDefault();
    const trimmed = groupNameInput().trim();
    if (!trimmed) {
      showToast('グループ名を入力してください', 'warning');
      return;
    }
    const validIds = Array.from(new Set(groupAccountIdsInput())).filter((id) =>
      accounts().some((acc) => acc.id === id)
    );
    if (validIds.length === 0) {
      showToast('グループに含めるアカウントを1件以上選択してください', 'warning');
      return;
    }
    const editId = editingGroupId();
    if (editId) {
      const updated = accountGroups().map((g) =>
        g.id === editId ? { ...g, name: trimmed, accountIds: validIds } : g
      );
      await updateSettings({ account_groups: updated });
      showToast(`グループ「${trimmed}」を更新しました`, 'success');
    } else {
      const nextGroup: AccountGroupPreset = {
        id: `grp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: trimmed,
        accountIds: validIds,
      };
      await updateSettings({ account_groups: [...accountGroups(), nextGroup] });
      showToast(`グループ「${trimmed}」を作成しました`, 'success');
    }
    await closeGroupModal();
  };

  const handleDeleteGroup = (group: AccountGroupPreset) => {
    openDialog({
      title: 'グループの削除',
      icon: 'delete_outline',
      tone: 'danger',
      contentText: `グループ「${group.name}」を削除してもよろしいですか？（アカウント自体は削除されません）`,
      buttons: [
        { label: 'キャンセル', variant: 'border' },
        {
          label: '削除する',
          variant: 'error',
          onClick: async () => {
            await updateSettings({
              account_groups: accountGroups().filter((g) => g.id !== group.id),
            });
            showToast(`グループ「${group.name}」を削除しました`, 'info');
            if (isGroupModalOpen() && editingGroupId() === group.id) {
              await closeGroupModal();
            }
          },
        },
      ],
    });
  };

  onSettled(() => {
    if (listRef) {
      const cards = listRef.querySelectorAll<HTMLElement>('.mizuna-acc-card');
      if (cards.length > 0 && !prefersReducedMotion()) {
        cards.forEach((card, i) => {
          safeAnimate(
            card,
            [
              { opacity: 0, transform: 'translateY(14px)' },
              { opacity: 1, transform: 'translateY(0)' },
            ],
            {
              duration: 300,
              delay: i * 45,
              easing: EASING.outCubic,
              fill: 'backwards',
            }
          );
        });
      }
    }
  });

  const toggleDeleteMode = () => {
    setIsDeleteMode((prev) => !prev);
    setIsReorderMode(false);
    setSelectedIds([]);
  };

  const toggleReorderMode = () => {
    setIsReorderMode((prev) => !prev);
    setIsDeleteMode(false);
    setSelectedIds([]);
    setDraggedIndex(null);
    setDragOverIndex(null);
  };

  const showPermissionNotice = (account: AccountRecord) => {
    const missingPerms = getMissingPermissions(account.add_mizuna_versinon);
    const permDescriptions: Record<string, string> = {
      'write:drive': '画像・動画の添付（ドライブへのアップロード）',
      'read:notes': '投稿履歴・リプライの閲覧',
      'read:notifications': 'メンション一覧の取得',
      'read:channels': 'チャンネル一覧の取得・チャンネル投稿',
    };

    const safeUser = escapeHtml(account.username);
    const safeAddr = escapeHtml(account.address);
    const safeVer = escapeHtml(account.add_mizuna_versinon);

    openDialog({
      title: 'アカウント権限の確認',
      icon: 'warning',
      tone: 'warning',
      badgeText: 'PERMISSION NOTICE',
      contentHtml: `
        <div style="font-size: 0.95rem; line-height: 1.6; margin-bottom: 12px;">
          <strong>@${safeUser}@${safeAddr}</strong> は <strong>v${safeVer}</strong> で追加されたため、最新の機能に必要な権限が不足しています。
        </div>
        <div class="mizuna-modal-AlertBox" style="margin-bottom: 12px;">
          <div style="font-weight: 700; margin-bottom: 6px;">利用できない機能・不足している権限:</div>
          <ul style="margin: 0; padding-left: 20px; line-height: 1.5;">
            ${missingPerms
              .map(
                (p) =>
                  `<li><code>${escapeHtml(p)}</code> (${permDescriptions[p] || '追加機能権限'})</li>`
              )
              .join('')}
          </ul>
        </div>
        <div style="font-size: 0.85rem; color: var(--on-surface-variant); line-height: 1.5;">
          ※ 画像付きノートの投稿、投稿履歴の閲覧、チャンネル一覧の取得を行うには、アカウント追加画面から同一サーバーで再度認証を行ってください（現在のトークンや設定は最新の権限で上書き更新されます）。
        </div>
      `,
      buttons: [
        {
          label: '閉じる',
          variant: 'border',
        },
        {
          label: '再認証する',
          variant: 'fill',
          onClick: () => {
            setCurrentView('add_account');
          },
        },
      ],
    });
  };

  const moveAccount = async (fromIndex: number, toIndex: number) => {
    const list = [...accounts()];
    if (fromIndex < 0 || fromIndex >= list.length || toIndex < 0 || toIndex >= list.length) {
      return;
    }
    const [moved] = list.splice(fromIndex, 1);
    list.splice(toIndex, 0, moved);

    const newIds = list.map((a) => a.id).filter((id): id is number => id !== undefined);
    await reorderAccounts(newIds);
  };

  const handleDragStart = (e: DragEvent, index: number) => {
    if (!isReorderMode()) return;
    setDraggedIndex(index);
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(index));
    }
  };

  const handleDragOver = (e: DragEvent, index: number) => {
    if (!isReorderMode()) return;
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'move';
    }
    setDragOverIndex(index);
  };

  const handleDragLeave = () => {
    setDragOverIndex(null);
  };

  const handleDrop = async (e: DragEvent, targetIndex: number) => {
    if (!isReorderMode()) return;
    e.preventDefault();
    const sourceIndex = draggedIndex();
    setDraggedIndex(null);
    setDragOverIndex(null);

    if (sourceIndex !== null && sourceIndex !== targetIndex) {
      await moveAccount(sourceIndex, targetIndex);
    }
  };

  const handleDragEnd = () => {
    setDraggedIndex(null);
    setDragOverIndex(null);
  };

  const toggleSelectId = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleCardClick = async (id: number | undefined) => {
    if (id === undefined) return;
    if (isReorderMode()) {
      return; // 並べ替えモード中はアカウント切り替えを防止
    }
    if (isDeleteMode()) {
      toggleSelectId(id);
      return;
    }
    await switchAccount(id);
  };

  const handleConfirmDelete = () => {
    const ids = selectedIds();
    if (ids.length === 0) {
      showToast('削除するアカウントを選択してください', 'warning');
      return;
    }

    openDialog({
      title: 'アカウントの登録解除',
      icon: 'person_remove',
      tone: 'danger',
      badgeText: `${ids.length} ACCOUNT${ids.length > 1 ? 'S' : ''}`,
      contentText: `選択した ${ids.length} 件のアカウントを Mizuna から登録解除してもよろしいですか？（Misskeyサーバー上のアカウント自体は削除されません）`,
      buttons: [
        {
          label: 'キャンセル',
          variant: 'border',
        },
        {
          label: '登録解除する',
          variant: 'error',
          onClick: async () => {
            await deleteSelectedAccounts(ids);
            setIsDeleteMode(false);
            setSelectedIds([]);
          },
        },
      ],
    });
  };

  return (
    <div class="mizuna-account-view">
      {/* セクションヘッダー */}
      <div class="mizuna-section-header">
        <div>
          <h2 class="mizuna-section-title">アカウント管理</h2>
        </div>

        <div class="mizuna-header-actions">
          <Show when={!isDeleteMode()}>
            <button
              type="button"
              class={`mizuna-btn ${isReorderMode() ? 'mizuna-btn-primary' : 'mizuna-btn-outline'}`}
              onClick={toggleReorderMode}
              disabled={accounts().length <= 1}
              title="アカウントの表示順を並べ替え"
            >
              <i>{isReorderMode() ? 'check' : 'swap_vert'}</i>
              <span>{isReorderMode() ? '完了' : '並べ替え'}</span>
            </button>
          </Show>

          <Show when={!isReorderMode()}>
            <button
              type="button"
              class={`mizuna-btn ${isDeleteMode() ? 'mizuna-btn-tonal' : 'mizuna-btn-outline'}`}
              onClick={toggleDeleteMode}
            >
              <i>{isDeleteMode() ? 'close' : 'delete_outline'}</i>
              <span>{isDeleteMode() ? 'キャンセル' : '選択削除'}</span>
            </button>
          </Show>

          <Show when={!isDeleteMode() && !isReorderMode()}>
            <button
              type="button"
              class="add_account_floating_button mizuna-btn mizuna-btn-primary"
              onClick={() => setCurrentView('add_account')}
            >
              <i>person_add</i>
              <span>アカウント追加</span>
            </button>
          </Show>
        </div>
      </div>

      {/* 削除モード時のアクションバー */}
      <Show when={isDeleteMode()}>
        <div class="mizuna-delete-banner">
          <span>
            削除するアカウントを選択してください（現在 <b>{selectedIds().length}</b> 件選択中）
          </span>
          <button
            type="button"
            class="mizuna-btn mizuna-btn-danger"
            disabled={selectedIds().length === 0}
            onClick={handleConfirmDelete}
          >
            <i>delete_forever</i>
            <span>削除実行</span>
          </button>
        </div>
      </Show>

      {/* アカウントカードグリッド */}
      <div ref={listRef} class="account_display_area mizuna-acc-grid">
        <For each={accounts()}>
          {(account, index) => {
            const isActive = () => currentUser()?.id === account.id;
            const isChecked = () =>
              account.id !== undefined && selectedIds().includes(account.id);
            const isDragging = () => draggedIndex() === index();
            const isDragOver = () => dragOverIndex() === index();

            return (
              <div
                id="account_card"
                data-id={account.id}
                draggable={isReorderMode() ? 'true' : 'false'}
                onDragStart={(e) => handleDragStart(e, index())}
                onDragOver={(e) => handleDragOver(e, index())}
                onDragLeave={handleDragLeave}
                onDrop={(e) => handleDrop(e, index())}
                onDragEnd={handleDragEnd}
                class={`mizuna-acc-card ${isActive() ? 'is-active' : ''} ${
                  isChecked() ? 'is-selected-delete' : ''
                } ${isDragging() ? 'is-dragging' : ''} ${isDragOver() ? 'is-drag-over' : ''} ${
                  isReorderMode() ? 'is-reordering' : ''
                }`}
                onClick={() => handleCardClick(account.id)}
              >
                <Show when={isDeleteMode()}>
                  <div class="mizuna-acc-check" onClick={(e) => e.stopPropagation()}>
                    <label class="checkbox">
                      <input
                        type="checkbox"
                        class="delete_select_checknox"
                        checked={isChecked()}
                        onChange={() => account.id !== undefined && toggleSelectId(account.id)}
                      />
                      <span />
                    </label>
                  </div>
                </Show>

                <div class="mizuna-acc-avatar-wrap">
                  <img
                    class="mizuna-acc-avatar"
                    src={getDisplayAvatarUrl(account.avatarurl, settings().is_visible_icon)}
                    alt={account.name}
                    loading="lazy"
                    decoding="async"
                    onError={(e) => {
                      e.currentTarget.onerror = null;
                      e.currentTarget.src = '/icon.png';
                    }}
                  />
                  <Show when={isActive()}>
                    <span class="mizuna-acc-check-badge" title="現在選択中">
                      <i>check</i>
                    </span>
                  </Show>
                </div>

                <div class="mizuna-acc-body">
                  <div class="mizuna-acc-toprow">
                    <span class="mizuna-acc-name">{account.name}</span>
                    <Show when={!isReorderMode()}>
                      <Show
                        when={
                          !isBlueskyAccount(account) &&
                          !isMastodonAccount(account) &&
                          getMissingPermissions(account.add_mizuna_versinon).length > 0
                        }
                      >
                        <button
                          type="button"
                          class="mizuna-perm-warning-badge"
                          title="利用できない機能があります（タップして詳細を確認）"
                          aria-label="利用できない機能を確認"
                          onClick={(e) => {
                            e.stopPropagation();
                            showPermissionNotice(account);
                          }}
                        >
                          <i>warning</i>
                        </button>
                      </Show>
                    </Show>
                    <span
                      class={`mizuna-platform-icon-badge ${
                        isBlueskyAccount(account)
                          ? 'is-bluesky'
                          : isMastodonAccount(account)
                          ? 'is-mastodon'
                          : 'is-misskey'
                      }`}
                      title={
                        isBlueskyAccount(account)
                          ? 'Bluesky'
                          : isMastodonAccount(account)
                          ? 'Mastodon'
                          : 'Misskey'
                      }
                      aria-label={
                        isBlueskyAccount(account)
                          ? 'Bluesky'
                          : isMastodonAccount(account)
                          ? 'Mastodon'
                          : 'Misskey'
                      }
                    >
                      <PlatformIcon platform={getAccountPlatform(account)} size={14} />
                    </span>
                    <Show when={!isReorderMode()}>
                      <span class="mizuna-ver-tag" title="追加時のMizunaバージョン">
                        v{account.add_mizuna_versinon}
                      </span>
                    </Show>
                    <Show when={isActive()}>
                      <span class="mizuna-active-pill">ACTIVE</span>
                    </Show>
                  </div>
                  <div class="mizuna-acc-handle">
                    @{account.username}
                    <Show when={!isBlueskyAccount(account)}>
                      <span class="mizuna-acc-host">@{account.address}</span>
                    </Show>
                  </div>
                </div>

                <Show when={isReorderMode()}>
                  <div
                    class="mizuna-acc-reorder-controls"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span class="mizuna-reorder-drag-handle" title="ドラッグして並べ替え">
                      <i>drag_indicator</i>
                    </span>
                  </div>
                </Show>
              </div>
            );
          }}
        </For>
      </div>

      {/* 投稿先アカウントグループ管理セクション */}
      <Show when={!isDeleteMode() && !isReorderMode()}>
        <section class="mizuna-acc-groups-section" aria-label="投稿先アカウントグループ">
          <div class="mizuna-acc-groups-header">
            <div class="mizuna-acc-groups-title-wrap">
              <i>bookmarks</i>
              <h3 class="mizuna-acc-groups-title">投稿先グループ</h3>
            </div>
            <button
              type="button"
              id="create_account_group_btn"
              class="mizuna-btn mizuna-btn-outline mizuna-btn-sm"
              disabled={accounts().length === 0}
              onClick={openCreateGroupModal}
            >
              <i>add</i>
              <span>グループ作成</span>
            </button>
          </div>

          <Show
            when={accountGroups().length > 0}
            fallback={
              <p class="mizuna-acc-groups-empty">
                よく使う複数アカウントの組み合わせをグループとして保存し、投稿画面から切り替えられます。
              </p>
            }
          >
            <div class="mizuna-acc-groups-list">
              <For each={accountGroups()}>
                {(group) => {
                  const memberAccounts = () =>
                    group.accountIds
                      .map((id) => accounts().find((a) => a.id === id))
                      .filter((a): a is AccountRecord => Boolean(a));
                  return (
                    <div class="mizuna-acc-group-card">
                      <div class="mizuna-acc-group-info">
                        <div class="mizuna-acc-group-name-row">
                          <span class="mizuna-acc-group-name">{group.name}</span>
                          <span class="mizuna-acc-group-count">{memberAccounts().length}件</span>
                        </div>
                        <div class="mizuna-acc-group-members">
                          <Show
                            when={memberAccounts().length > 0}
                            fallback={<span>有効なアカウントがありません</span>}
                          >
                            <For each={memberAccounts()}>
                              {(member) => (
                                <span class="mizuna-acc-group-member-chip">
                                  <img
                                    src={getDisplayAvatarUrl(member.avatarurl, settings().is_visible_icon)}
                                    alt=""
                                    class="mizuna-acc-group-member-avatar"
                                  />
                                  <span>{member.name}</span>
                                </span>
                              )}
                            </For>
                          </Show>
                        </div>
                      </div>
                      <div class="mizuna-acc-group-actions">
                        <button
                          type="button"
                          class="mizuna-icon-btn-sm"
                          title={`グループ「${group.name}」を編集`}
                          aria-label={`グループ「${group.name}」を編集`}
                          onClick={() => openEditGroupModal(group)}
                        >
                          <i>edit</i>
                        </button>
                        <button
                          type="button"
                          class="mizuna-icon-btn-sm is-danger"
                          title={`グループ「${group.name}」を削除`}
                          aria-label={`グループ「${group.name}」を削除`}
                          onClick={() => handleDeleteGroup(group)}
                        >
                          <i>delete_outline</i>
                        </button>
                      </div>
                    </div>
                  );
                }}
              </For>
            </div>
          </Show>
        </section>
      </Show>

      {/* グループ作成・編集モーダル */}
      <Show when={isGroupModalOpen()}>
        <Portal>
          <div class="mizuna-modal-portal" role="dialog" aria-modal="true" aria-label="投稿先グループ設定">
            <div
              ref={(el) => {
                groupModalBackdropRef = el;
              }}
              class="mizuna-modal-backdrop"
              onClick={() => void closeGroupModal()}
            />
            <div
              ref={(el) => {
                groupModalCardRef = el;
              }}
              class="mizuna-modal-card mizuna-acc-group-modal"
            >
              <div class="mizuna-picker-header">
                <div class="mizuna-picker-header-main">
                  <div class="mizuna-channel-item-badge">
                    <i>bookmarks</i>
                  </div>
                  <div>
                    <h3 class="mizuna-picker-title">
                      {editingGroupId() ? 'グループを編集' : 'グループを作成'}
                    </h3>
                    <p class="mizuna-picker-sub">投稿先にまとめて選択するアカウントを選びます</p>
                  </div>
                </div>
                <button
                  type="button"
                  class="mizuna-icon-btn-sm"
                  onClick={() => void closeGroupModal()}
                  aria-label="閉じる"
                >
                  <i>close</i>
                </button>
              </div>

              <form class="mizuna-acc-group-modal-form" onSubmit={(e) => void handleSaveGroup(e)}>
                <div class="mizuna-acc-group-field">
                  <label class="mizuna-acc-group-field-label" for="account_group_modal_name_input">
                    グループ名
                  </label>
                  <input
                    type="text"
                    id="account_group_modal_name_input"
                    class="mizuna-acc-group-modal-input"
                    maxlength={32}
                    placeholder="例：告知用、サブアカウント"
                    value={groupNameInput()}
                    onInput={(e) => setGroupNameInput(e.currentTarget.value)}
                  />
                </div>

                <div class="mizuna-acc-group-field">
                  <div class="mizuna-acc-group-field-label">
                    含めるアカウント（{groupAccountIdsInput().length}件選択中）
                  </div>
                  <div class="mizuna-acc-group-account-list">
                    <For each={accounts()}>
                      {(acc) => {
                        const isChecked = () =>
                          acc.id !== undefined && groupAccountIdsInput().includes(acc.id);
                        return (
                          <button
                            type="button"
                            class={`mizuna-acc-group-account-row ${isChecked() ? 'is-selected' : ''}`}
                            onClick={() => toggleGroupAccountId(acc.id)}
                          >
                            <span class="mizuna-acc-group-checkbox" aria-hidden="true">
                              <i>{isChecked() ? 'check_box' : 'check_box_outline_blank'}</i>
                            </span>
                            <img
                              src={getDisplayAvatarUrl(acc.avatarurl, settings().is_visible_icon)}
                              alt=""
                              class="mizuna-acc-group-row-avatar"
                            />
                            <div class="mizuna-acc-group-row-text">
                              <span class="mizuna-acc-group-row-name">{acc.name}</span>
                              <span class="mizuna-acc-group-row-handle">
                                @{acc.username}
                                <Show when={!isBlueskyAccount(acc)}>@{acc.address}</Show>
                              </span>
                            </div>
                          </button>
                        );
                      }}
                    </For>
                  </div>
                </div>

                <ModalActions
                  secondary={
                    <Show when={editingGroupId()}>
                      {(editId) => {
                        const target = () => accountGroups().find((g) => g.id === editId());
                        return (
                          <Show when={target()}>
                            {(g) => (
                              <button
                                type="button"
                                class="mizuna-btn mizuna-btn-danger-outline mizuna-btn-sm"
                                onClick={() => handleDeleteGroup(g())}
                              >
                                削除
                              </button>
                            )}
                          </Show>
                        );
                      }}
                    </Show>
                  }
                  onCancel={() => void closeGroupModal()}
                  confirmLabel="保存"
                  confirmType="submit"
                />
              </form>
            </div>
          </div>
        </Portal>
      </Show>
    </div>
  );
}
