import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, fireEvent, waitFor, cleanup } from '@solidjs/testing-library';
import { AppProvider } from '../src/store/appStore';
import { CustomEmojiPickerModal } from '../src/components/CustomEmojiPickerModal';
import { db, DEFAULT_USER_SETTINGS } from '../src/db/database';
import { clearServerEmojiCache } from '../src/services/misskeyApi';
import { safeSessionStorage, safeLocalStorage } from '../src/utils/storage';

describe('CustomEmojiPickerModal zoom and inspector', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(async () => {
    clearServerEmojiCache();
    safeSessionStorage.clear();
    safeLocalStorage.clear();
    sessionStorage.clear();
    await db.open();
    await db.account.clear();
    await db.setting.clear();
    await db.setting.put({
      ...DEFAULT_USER_SETTINGS,
      id: 1,
      language: 'ja_jp',
      is_check_releasenote: '5.0.0',
    });
    await db.account.add({
      id: 1,
      token: 'tok_test',
      name: 'テストユーザー',
      username: 'test_user',
      address: 'misskey.io',
      avatarurl: 'https://example.com/avatar.webp',
      add_mizuna_versinon: '5.0.0',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          emojis: [
            {
              name: 'mizuna_happy',
              url: 'https://misskey.io/emojis/happy.webp',
              category: 'キャラクター',
              aliases: ['happy', 'smile'],
              license: 'CC BY 4.0',
              isSensitive: false,
            },
            {
              name: 'mizuna_spicy',
              url: 'https://misskey.io/emojis/spicy.webp',
              category: 'リアクション',
              aliases: [],
              isSensitive: true,
            },
          ],
        }),
      })
    );
  });

  it('supports grid size switching, hover inspector info, and detail overlay', async () => {
    const onClose = vi.fn();
    const onSelectEmoji = vi.fn();

    render(() => (
      <AppProvider>
        <CustomEmojiPickerModal
          isOpen={true}
          onClose={onClose}
          onSelectEmoji={onSelectEmoji}
        />
      </AppProvider>
    ));

    await waitFor(() => {
      expect(document.querySelector('button[aria-label=":mizuna_happy:"]')).toBeTruthy();
    });

    // 初期状態ではフッターの説明プレースホルダは表示されない
    expect(document.querySelector('.mizuna-emoji-inspector-bar')).toBeNull();

    // 1. グリッドサイズ切り替え (標準 -> 大 -> 特大)
    const gridBefore = document.querySelector('.mizuna-emoji-grid');
    expect(gridBefore?.classList.contains('size-sm')).toBe(true);

    const largeBtn = Array.from(document.querySelectorAll('.mizuna-emoji-size-btn')).find(
      (btn) => btn.textContent?.trim() === '大'
    ) as HTMLButtonElement;
    fireEvent.click(largeBtn);
    await waitFor(() => {
      expect(document.querySelector('.mizuna-emoji-grid')?.classList.contains('size-md')).toBe(true);
    });

    const xlargeBtn = Array.from(document.querySelectorAll('.mizuna-emoji-size-btn')).find(
      (btn) => btn.textContent?.trim() === '特大'
    ) as HTMLButtonElement;
    fireEvent.click(xlargeBtn);
    await waitFor(() => {
      expect(document.querySelector('.mizuna-emoji-grid')?.classList.contains('size-lg')).toBe(true);
    });

    // 2. ホバーでインスペクタバーに詳細情報が表示される
    const happyCell = document.querySelector(
      'button[aria-label=":mizuna_happy:"]'
    ) as HTMLButtonElement;
    fireEvent.mouseEnter(happyCell);

    await waitFor(() => {
      const inspectorBar = document.querySelector('.mizuna-emoji-inspector-bar');
      expect(inspectorBar?.textContent).toContain(':mizuna_happy:');
      expect(inspectorBar?.textContent).toContain('キャラクター');
      expect(inspectorBar?.textContent).toContain('happy, smile');
      expect(inspectorBar?.textContent).toContain('CC BY 4.0');
    });

    // 3. ヘッダーの「詳細」モードでセルをタップすると特大拡大＆詳細オーバーレイが開き、Escapeでオーバーレイのみ閉じる
    const detailModeBtn = Array.from(document.querySelectorAll('.mizuna-emoji-mode-btn')).find(
      (btn) => btn.textContent?.includes('詳細')
    ) as HTMLButtonElement;
    fireEvent.click(detailModeBtn);
    await waitFor(() => {
      expect(detailModeBtn.classList.contains('is-active')).toBe(true);
    });

    const spicyCell = document.querySelector(
      'button[aria-label=":mizuna_spicy:"]'
    ) as HTMLButtonElement;
    fireEvent.click(spicyCell);

    await waitFor(() => {
      const detailOverlay = document.querySelector('.mizuna-emoji-detail-overlay');
      expect(detailOverlay).toBeTruthy();
      expect(detailOverlay?.textContent).toContain(':mizuna_spicy:');
      expect(detailOverlay?.textContent).toContain('センシティブ');
    });

    // Escape で詳細オーバーレイのみ閉じる（ピッカー自体は閉じない）
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(document.querySelector('.mizuna-emoji-detail-overlay')).toBeNull();
    });
    expect(onClose).not.toHaveBeenCalled();

    // 再度開いて「挿入」を押すと絵文字が選択される
    fireEvent.click(spicyCell);
    await waitFor(() => {
      expect(document.querySelector('.mizuna-emoji-detail-overlay')).toBeTruthy();
    });
    const insertBtn = Array.from(
      document.querySelectorAll('.mizuna-emoji-detail-actions button')
    ).find((btn) => btn.textContent?.includes('挿入')) as HTMLButtonElement;
    fireEvent.click(insertBtn);

    expect(onSelectEmoji).toHaveBeenCalledWith('mizuna_spicy');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('supports pin mode from the header mode selector without overlay buttons on cells', async () => {
    const onClose = vi.fn();
    const onSelectEmoji = vi.fn();

    render(() => (
      <AppProvider>
        <CustomEmojiPickerModal
          isOpen={true}
          onClose={onClose}
          onSelectEmoji={onSelectEmoji}
        />
      </AppProvider>
    ));

    await waitFor(() => {
      expect(document.querySelector('button[aria-label=":mizuna_happy:"]')).toBeTruthy();
    });

    // セル上のオーバーレイボタンが存在しないこと
    expect(document.querySelector('.mizuna-emoji-zoom-btn')).toBeNull();
    expect(document.querySelector('.mizuna-emoji-pin-btn')).toBeNull();

    const pinModeBtn = Array.from(document.querySelectorAll('.mizuna-emoji-mode-btn')).find(
      (btn) => btn.textContent?.includes('固定')
    ) as HTMLButtonElement;
    fireEvent.click(pinModeBtn);
    await waitFor(() => {
      expect(pinModeBtn.classList.contains('is-active')).toBe(true);
    });

    const happyCell = document.querySelector(
      'button[aria-label=":mizuna_happy:"]'
    ) as HTMLButtonElement;
    fireEvent.click(happyCell);

    await waitFor(() => {
      expect(document.body.textContent).toContain('固定した絵文字');
    });

    expect(onSelectEmoji).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
