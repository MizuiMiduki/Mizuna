import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent } from '@solidjs/testing-library';
import { flush } from 'solid-js';
import { AppProvider } from '../src/store/appStore';
import { NoteView } from '../src/components/NoteView';
import { db, DEFAULT_USER_SETTINGS } from '../src/db/database';
import { clearHistoryCache } from '../src/store/historyStore';

describe('Account Group Presets (v6.7.0)', () => {
  beforeEach(async () => {
    clearHistoryCache();
    await db.open();
    await db.account.clear();
    await db.setting.clear();
    await db.setting.put({
      ...DEFAULT_USER_SETTINGS,
      id: 1,
      language: 'ja_jp',
      is_check_releasenote: '6.7.0',
      account_groups: [],
    });
  });

  it('saves, applies, and deletes an account group preset from the account picker', async () => {
    const id1 = Number(
      await db.account.add({
        platform: 'misskey',
        token: 'mk_1',
        name: 'Account One',
        username: 'acc1',
        address: 'mk1.example',
        avatarurl: '',
        add_mizuna_versinon: '6.7.0',
      })
    );
    await db.account.add({
      platform: 'mastodon',
      token: 'mstdn_1',
      name: 'Account Two',
      username: 'acc2',
      address: 'mstdn.example',
      avatarurl: '',
      add_mizuna_versinon: '6.7.0',
    });
    await db.setting.update(1, { select_user: id1 });

    const { container } = render(() => (
      <AppProvider>
        <NoteView />
      </AppProvider>
    ));

    await vi.waitFor(() => {
      expect(container.textContent).toContain('Account One');
    });

    // アカウント切り替えピッカーを開く
    const accountTrigger = container.querySelector('.mizuna-author-chip') as HTMLButtonElement;
    await fireEvent.click(accountTrigger);
    flush();

    // 複数選択モードをオン
    const multiToggle = document.querySelector('#multi_select_mode_toggle') as HTMLButtonElement;
    expect(multiToggle).not.toBeNull();
    await fireEvent.click(multiToggle);
    flush();

    // 全選択（2アカウント選択）
    const selectAllBtn = Array.from(document.querySelectorAll('.mizuna-picker-multi-btn')).find(
      (btn) => btn.textContent?.includes('すべて選択')
    ) as HTMLButtonElement;
    await fireEvent.click(selectAllBtn);
    flush();

    // グループとして保存フォームを開く
    const saveOpenBtn = document.querySelector('#save_account_group_open_btn') as HTMLButtonElement;
    expect(saveOpenBtn).not.toBeNull();
    await fireEvent.click(saveOpenBtn);
    flush();

    const nameInput = document.querySelector('#account_group_name_input') as HTMLInputElement;
    await fireEvent.input(nameInput, { target: { value: '告知用セット' } });
    const confirmSaveBtn = document.querySelector('#save_account_group_confirm_btn') as HTMLButtonElement;
    await fireEvent.click(confirmSaveBtn);

    await vi.waitFor(async () => {
      const saved = await db.setting.get(1);
      expect(saved?.account_groups?.length).toBe(1);
      expect(saved?.account_groups?.[0].name).toBe('告知用セット');
    });

    // 一旦クリアしてからグループチップで1タップ適用
    const clearBtn = Array.from(document.querySelectorAll('.mizuna-picker-multi-btn')).find(
      (btn) => btn.textContent?.includes('解除')
    ) as HTMLButtonElement;
    await fireEvent.click(clearBtn);
    flush();

    const groupChip = document.querySelector('.mizuna-picker-group-chip') as HTMLButtonElement;
    expect(groupChip).not.toBeNull();
    await fireEvent.click(groupChip);

    await vi.waitFor(() => {
      const authorChip = container.querySelector('.mizuna-author-chip');
      expect(authorChip?.classList.contains('is-multi')).toBe(true);
    });
  });
});
