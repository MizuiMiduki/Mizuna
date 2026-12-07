import { Show } from 'solid-js';
import type { JSX } from '@solidjs/web';

export interface ModalActionsProps {
  /** 左側に配置する補助・破壊的アクション（削除、加工して保存など） */
  secondary?: JSX.Element;
  /** キャンセルボタンのラベル（デフォルト: キャンセル） */
  cancelLabel?: string;
  /** キャンセルボタン押下時のコールバック */
  onCancel: () => void;
  /** キャンセルボタンの無効状態 */
  cancelDisabled?: boolean;
  /** 確定ボタンのラベル */
  confirmLabel: string;
  /** 確定ボタンの type 属性（デフォルト: submit） */
  confirmType?: 'submit' | 'button';
  /** 確定ボタン押下時のコールバック */
  onConfirm?: (e: MouseEvent) => void;
  /** 確定ボタンの無効状態 */
  confirmDisabled?: boolean;
}

/**
 * モーダル下部のアクションボタン行を統一する共通コンポーネント。
 * 狭いスマホ画面幅（360px）でもキャンセルと確定ボタンが縦に折り返されないようグループ化する。
 */
export function ModalActions(props: ModalActionsProps) {
  return (
    <div
      class={`mizuna-drive-modal-actions ${
        props.secondary ? 'mizuna-drive-modal-actions-split' : ''
      }`}
    >
      <Show when={props.secondary}>
        <div class="mizuna-drive-modal-actions-group">{props.secondary}</div>
      </Show>
      <div class="mizuna-drive-modal-actions-group is-primary">
        <button
          type="button"
          class="mizuna-btn mizuna-btn-outline"
          disabled={props.cancelDisabled}
          onClick={() => props.onCancel()}
        >
          {props.cancelLabel ?? 'キャンセル'}
        </button>
        <button
          type={props.confirmType ?? 'submit'}
          class="mizuna-btn mizuna-btn-primary"
          disabled={props.confirmDisabled}
          onClick={(e) => props.onConfirm?.(e)}
        >
          {props.confirmLabel}
        </button>
      </div>
    </div>
  );
}
