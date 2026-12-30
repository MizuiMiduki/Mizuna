import { describe, it, expect, beforeEach } from 'vitest';
import { render, fireEvent } from '@solidjs/testing-library';
import { AppProvider } from '../src/store/appStore';
import { AccountView } from '../src/components/AccountView';
import { DialogHost } from '../src/components/DialogHost';
import { db, DEFAULT_USER_SETTINGS } from '../src/db/database';
import { clearHistoryCache } from '../src/store/historyStore';

describe('AccountView Group Management (v6.7.0)', () => {
  beforeEach(async () => {
    clearHistoryCache();
    await db.open();
    await db.account.clear();
    await db.setting.clear();
    await db.setting.put({
      ...DEFAULT_USER_SETTINGS,
      id: 1,
      select_user: 0,
      account_groups: [],
    });
  });

  it('creates, edits, and deletes account groups from AccountView', async () => {
    const acc1 = Number(
      await db.account.add({
        platform: 'misskey',
        token: 'tok1',
        name: 'Account One',
        username: 'acc1',
        address: 'misskey.io',
        avatarurl: '',
        add_mizuna_versinon: '6.7.0',
      })
    );
    const acc2 = Number(
      await db.account.add({
        platform: 'bluesky',
        token: 'tok2',
        name: 'Account Two',
        username: 'acc2.bsky.social',
        address: 'bsky.social',
        avatarurl: '',
        add_mizuna_versinon: '6.7.0',
      })
    );
    await db.setting.update(1, { select_user: acc1 });

    const { container } = render(() => (
      <AppProvider>
        <AccountView />
        <DialogHost />
      </AppProvider>
    ));

    // グループタブへ切り替える
    await vi.waitFor(() => {
      expect(container.querySelector('#account_tab_groups')).not.toBeNull();
    });
    await fireEvent.click(container.querySelector('#account_tab_groups')!);

    // グループ作成モーダルを開く（アカウント読み込み完了＝ボタン有効化を待つ）
    await vi.waitFor(() => {
      const btn = container.querySelector('#create_account_group_btn') as HTMLButtonElement | null;
      expect(btn).not.toBeNull();
      expect(btn!.disabled).toBe(false);
    });
    await fireEvent.click(container.querySelector('#create_account_group_btn')!);

    await vi.waitFor(() => {
      expect(document.querySelector('#account_group_modal_name_input')).not.toBeNull();
    });

    const nameInput = document.querySelector('#account_group_modal_name_input') as HTMLInputElement;
    await fireEvent.input(nameInput, { target: { value: '管理画面グループ' } });

    // 2件目も選択して保存
    const accountRows = document.querySelectorAll('.mizuna-acc-group-account-row');
    expect(accountRows.length).toBe(2);
    await fireEvent.click(accountRows[1]);

    const saveBtn = Array.from(document.querySelectorAll('.mizuna-acc-group-modal button')).find(
      (btn) => btn.textContent?.includes('保存')
    ) as HTMLButtonElement;
    await fireEvent.click(saveBtn);

    await vi.waitFor(async () => {
      const saved = await db.setting.get(1);
      expect(saved?.account_groups?.length).toBe(1);
      expect(saved?.account_groups?.[0].name).toBe('管理画面グループ');
      expect(saved?.account_groups?.[0].accountIds).toEqual([acc1, acc2]);
    });

    // 編集ボタンからグループ名を変更
    await vi.waitFor(() => {
      expect(container.querySelector('.mizuna-acc-group-card')).not.toBeNull();
    });
    const editBtn = container.querySelector(
      '.mizuna-acc-group-actions button[aria-label*="編集"]'
    ) as HTMLButtonElement;
    await fireEvent.click(editBtn);

    await vi.waitFor(() => {
      expect(document.querySelector('#account_group_modal_name_input')).not.toBeNull();
    });
    const editNameInput = document.querySelector('#account_group_modal_name_input') as HTMLInputElement;
    await fireEvent.input(editNameInput, { target: { value: '編集後グループ' } });

    const updateSaveBtn = Array.from(
      document.querySelectorAll('.mizuna-acc-group-modal button')
    ).find((btn) => btn.textContent?.includes('保存')) as HTMLButtonElement;
    await fireEvent.click(updateSaveBtn);

    await vi.waitFor(async () => {
      const saved = await db.setting.get(1);
      expect(saved?.account_groups?.[0].name).toBe('編集後グループ');
    });

    // 削除ボタンで確認ダイアログ経由で削除
    const deleteBtn = container.querySelector(
      '.mizuna-acc-group-actions button[aria-label*="削除"]'
    ) as HTMLButtonElement;
    await fireEvent.click(deleteBtn);

    await vi.waitFor(() => {
      const confirmDeleteBtn = Array.from(document.querySelectorAll('button')).find(
        (btn) => btn.textContent?.trim() === '削除する'
      );
      expect(confirmDeleteBtn).not.toBeUndefined();
    });
    const confirmDeleteBtn = Array.from(document.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === '削除する'
    ) as HTMLButtonElement;
    await fireEvent.click(confirmDeleteBtn);

    await vi.waitFor(async () => {
      const saved = await db.setting.get(1);
      expect(saved?.account_groups?.length).toBe(0);
    });
  });
});
