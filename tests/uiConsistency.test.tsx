// @ts-ignore
import * as fs from 'fs';
// @ts-ignore
import * as path from 'path';
// @ts-ignore
declare const process: any;
import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent } from '@solidjs/testing-library';
import { ModalActions } from '../src/components/ModalActions';

const ROOT_DIR = process.cwd();
const COMPONENTS_DIR = path.join(ROOT_DIR, 'src/components');
const STYLES_DIR = path.join(ROOT_DIR, 'src/styles');

function readComponent(name: string): string {
  return fs.readFileSync(path.join(COMPONENTS_DIR, name), 'utf8');
}

function readAllStyles(): string {
  const files = (fs.readdirSync(STYLES_DIR) as string[])
    .filter((f) => f.endsWith('.css'))
    .sort();
  return files.map((f) => fs.readFileSync(path.join(STYLES_DIR, f), 'utf8')).join('\n');
}

describe('UI Design & Consistency Guards', () => {
  describe('ModalActions shared component', () => {
    it('renders cancel (outline) and confirm (primary) together inside .is-primary', () => {
      const onCancel = vi.fn();
      const onConfirm = vi.fn();
      const { container, getByText } = render(() => (
        <ModalActions
          onCancel={onCancel}
          confirmLabel="保存"
          confirmType="button"
          onConfirm={onConfirm}
        />
      ));

      const primaryGroup = container.querySelector('.mizuna-drive-modal-actions-group.is-primary');
      expect(primaryGroup).not.toBeNull();

      const cancelBtn = getByText('キャンセル');
      const confirmBtn = getByText('保存');
      expect(primaryGroup!.contains(cancelBtn)).toBe(true);
      expect(primaryGroup!.contains(confirmBtn)).toBe(true);
      expect(cancelBtn.classList.contains('mizuna-btn-outline')).toBe(true);
      expect(cancelBtn.classList.contains('mizuna-btn-text')).toBe(false);
      expect(confirmBtn.classList.contains('mizuna-btn-primary')).toBe(true);

      fireEvent.click(cancelBtn);
      expect(onCancel).toHaveBeenCalledTimes(1);

      fireEvent.click(confirmBtn);
      expect(onConfirm).toHaveBeenCalledTimes(1);
    });

    it('splits secondary actions into a separate left group when provided', () => {
      const { container, getByText } = render(() => (
        <ModalActions
          secondary={
            <button type="button" class="mizuna-btn mizuna-btn-danger-outline mizuna-btn-sm">
              削除
            </button>
          }
          onCancel={() => {}}
          confirmLabel="保存"
        />
      ));

      const root = container.querySelector('.mizuna-drive-modal-actions');
      expect(root?.classList.contains('mizuna-drive-modal-actions-split')).toBe(true);

      const groups = container.querySelectorAll('.mizuna-drive-modal-actions-group');
      expect(groups.length).toBe(2);
      expect(groups[0].contains(getByText('削除'))).toBe(true);
      expect(groups[1].classList.contains('is-primary')).toBe(true);
      expect(groups[1].contains(getByText('キャンセル'))).toBe(true);
      expect(groups[1].contains(getByText('保存'))).toBe(true);
    });
  });

  describe('Component & CSS static consistency rules', () => {
    it('DriveView uses ModalActions and styled pill buttons for Cancel and inline folder creation', () => {
      const driveView = readComponent('DriveView.tsx');
      expect(driveView).toContain('<ModalActions');
      expect(driveView).not.toMatch(/class="[^"]*mizuna-btn-text[^"]*"[\s\S]{0,120}キャンセル/);
      expect(driveView).toContain('mizuna-btn mizuna-btn-outline mizuna-btn-sm mizuna-drive-inline-folder-trigger');
    });

    it('all modal/overlay views register pushModalBackHandler for Android/browser back consistency', () => {
      const modalViews = [
        'DriveView.tsx',
        'NoteView.tsx',
        'HistoryView.tsx',
        'DriveImagePickerModal.tsx',
        'DraftsModal.tsx',
        'CustomEmojiPickerModal.tsx',
      ];
      for (const file of modalViews) {
        const src = readComponent(file);
        expect(src, `${file} must use pushModalBackHandler`).toContain('pushModalBackHandler');
      }
    });

    it('styles keep primary modal actions non-wrapping so Cancel and Save stay side by side', () => {
      const css = readAllStyles();
      expect(css).toMatch(
        /\.mizuna-drive-modal-actions-group\.is-primary\s*\{[^}]*margin-left:\s*auto;[^}]*flex-wrap:\s*nowrap;/s
      );
      expect(css).toContain('.mizuna-drive-inline-folder-row');
    });
  });
});
