import { Portal } from '@solidjs/web';
import { createEffect, For, Show } from 'solid-js';
import { isBlueskyAccount, type AccountGroupPreset, type AccountRecord } from '../db/database';
import { useApp } from '../store/appStore';
import { animateModalEnter, animateModalLeave } from '../utils/animation';
import { getDisplayAvatarUrl } from '../utils/image';
import { ModalActions } from './ModalActions';

export interface AccountGroupModalProps {
  isOpen: boolean;
  editingGroup: AccountGroupPreset | null;
  groupName: string;
  selectedAccountIds: number[];
  accounts: AccountRecord[];
  isVisibleIcon: boolean;
  onChangeName: (name: string) => void;
  onToggleAccountId: (accountId: number | undefined) => void;
  onSave: (e?: Event) => void;
  onDelete?: (group: AccountGroupPreset) => void;
  onClose: () => void;
}

/**
 * 投稿先アカウントグループの作成・編集モーダル
 */
export function AccountGroupModal(props: AccountGroupModalProps) {
  const { pushModalBackHandler } = useApp();
  let cardRef: HTMLDivElement | undefined;
  let backdropRef: HTMLDivElement | undefined;

  const handleClose = async () => {
    if (cardRef && backdropRef) {
      await animateModalLeave(cardRef, backdropRef);
    }
    props.onClose();
  };

  createEffect(
    () => props.isOpen,
    (open) => {
      if (!open) return;
      return pushModalBackHandler(() => {
        void handleClose();
      });
    }
  );

  return (
    <Show when={props.isOpen}>
      <Portal>
        <div
          class="mizuna-modal-portal"
          role="dialog"
          aria-modal="true"
          aria-label="投稿先グループ設定"
        >
          <div
            ref={(el) => {
              backdropRef = el;
            }}
            class="mizuna-modal-backdrop"
            onClick={() => void handleClose()}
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
            class="mizuna-modal-card mizuna-acc-group-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div class="mizuna-picker-header">
              <div class="mizuna-picker-header-main">
                <div class="mizuna-channel-item-badge">
                  <i>bookmarks</i>
                </div>
                <div>
                  <h3 class="mizuna-picker-title">
                    {props.editingGroup ? 'グループを編集' : 'グループを作成'}
                  </h3>
                  <p class="mizuna-picker-sub">投稿先にまとめて選択するアカウントを選びます</p>
                </div>
              </div>
              <button
                type="button"
                class="mizuna-icon-btn-sm"
                onClick={() => void handleClose()}
                aria-label="閉じる"
              >
                <i>close</i>
              </button>
            </div>

            <form class="mizuna-acc-group-modal-form" onSubmit={(e) => props.onSave(e)}>
              <div class="mizuna-acc-group-field">
                <label class="mizuna-acc-group-field-label" for="account_group_modal_name_input">
                  グループ名
                </label>
                <input
                  type="text"
                  id="account_group_modal_name_input"
                  class="mizuna-acc-group-modal-input"
                  maxlength={32}
                  placeholder="例：日常、趣味用"
                  value={props.groupName}
                  onInput={(e) => props.onChangeName(e.currentTarget.value)}
                />
              </div>

              <div class="mizuna-acc-group-field">
                <div class="mizuna-acc-group-field-label">
                  含めるアカウント（{props.selectedAccountIds.length}件選択中）
                </div>
                <div class="mizuna-acc-group-account-list">
                  <For each={props.accounts}>
                    {(acc) => {
                      const isChecked = () =>
                        acc.id !== undefined && props.selectedAccountIds.includes(acc.id);
                      return (
                        <button
                          type="button"
                          class={`mizuna-acc-group-account-row ${isChecked() ? 'is-selected' : ''}`}
                          onClick={() => props.onToggleAccountId(acc.id)}
                        >
                          <span class="mizuna-acc-group-checkbox" aria-hidden="true">
                            <i>{isChecked() ? 'check_box' : 'check_box_outline_blank'}</i>
                          </span>
                          <img
                            src={getDisplayAvatarUrl(acc.avatarurl, props.isVisibleIcon)}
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
                  <Show when={props.editingGroup && props.onDelete}>
                    <button
                      type="button"
                      class="mizuna-btn mizuna-btn-danger-outline mizuna-btn-sm"
                      onClick={() => {
                        if (props.editingGroup && props.onDelete) {
                          props.onDelete(props.editingGroup);
                        }
                      }}
                    >
                      削除
                    </button>
                  </Show>
                }
                onCancel={() => void handleClose()}
                confirmLabel="保存"
                confirmType="submit"
              />
            </form>
          </div>
        </div>
      </Portal>
    </Show>
  );
}
