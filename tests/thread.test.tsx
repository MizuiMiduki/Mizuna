import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent } from '@solidjs/testing-library';
import { flush } from 'solid-js';
import { AppProvider } from '../src/store/appStore';
import { NoteView } from '../src/components/NoteView';
import { db, DEFAULT_USER_SETTINGS } from '../src/db/database';
import { clearHistoryCache } from '../src/store/historyStore';

describe('Thread Posting Feature (v6.6.0)', () => {
  beforeEach(async () => {
    clearHistoryCache();
    await db.open();
    await db.account.clear();
    await db.setting.clear();
    await db.setting.put({
      ...DEFAULT_USER_SETTINGS,
      id: 1,
      language: 'ja_jp',
      is_check_releasenote: '6.6.0',
    });
  });

  const setupMisskeyAccount = async () => {
    const id = await db.account.add({
      platform: 'misskey',
      token: 'mk_token',
      name: 'Mizuna Tester',
      username: 'mizuna_test',
      address: 'misskey.example',
      avatarurl: '',
      add_mizuna_versinon: '6.6.0',
    });
    await db.setting.update(1, { select_user: Number(id) });
    return Number(id);
  };

  it('adds, switches, reorders, and removes thread steps in NoteView', async () => {
    await setupMisskeyAccount();
    const { container } = render(() => (
      <AppProvider>
        <NoteView />
      </AppProvider>
    ));

    await vi.waitFor(() => {
      expect(container.querySelector('.note_content')).not.toBeNull();
      expect(container.textContent).toContain('Mizuna Tester');
    });

    const textarea = () => container.querySelector('.note_content') as HTMLTextAreaElement;
    const addBtn = container.querySelector('#add_thread_button') as HTMLButtonElement;
    expect(addBtn).not.toBeNull();

    // 1件目の本文を入力
    await fireEvent.input(textarea(), { target: { value: '1件目の投稿' } });
    flush();

    // スレッドに2件目を追加
    await fireEvent.click(addBtn);
    flush();

    const pillsAfterAdd = container.querySelectorAll('.mizuna-thread-pill:not(.is-add)');
    expect(pillsAfterAdd.length).toBe(2);
    expect(textarea().value).toBe('');

    // 2件目の本文を入力
    await fireEvent.input(textarea(), { target: { value: '2件目の投稿' } });
    flush();

    // 送信ボタンがスレッド表示になっていること
    const submitBtn = container.querySelector('.note_submit') as HTMLButtonElement;
    expect(submitBtn.textContent).toContain('スレッド投稿 (2)');

    // 1件目に切り替え
    await fireEvent.click(pillsAfterAdd[0]);
    flush();
    expect(textarea().value).toBe('1件目の投稿');

    // 1件目を後ろへ移動（1件目と2件目を入れ替え）
    const moveNextBtn = container.querySelector('button[aria-label="次の位置へ移動"]') as HTMLButtonElement;
    await fireEvent.click(moveNextBtn);
    flush();

    // 現在のアクティブ（インデックス1）は '1件目の投稿'、インデックス0が '2件目の投稿'
    expect(textarea().value).toBe('1件目の投稿');
    const pillsAfterMove = container.querySelectorAll('.mizuna-thread-pill:not(.is-add)');
    await fireEvent.click(pillsAfterMove[0]);
    flush();
    expect(textarea().value).toBe('2件目の投稿');

    // インデックス0を削除すると通常モード（1件のみ）に戻る
    const removeBtn = container.querySelector('button[aria-label="この投稿を削除"]') as HTMLButtonElement;
    await fireEvent.click(removeBtn);
    flush();

    expect(container.querySelector('.mizuna-thread-bar')).toBeNull();
    expect(textarea().value).toBe('1件目の投稿');
  });

  it('publishes thread posts sequentially as reply chain on Misskey', async () => {
    await setupMisskeyAccount();

    const sentPayloads: any[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, init?: any) => {
      const urlStr = String(url);
      if (urlStr.endsWith('/api/notes/create')) {
        const body = JSON.parse(String(init?.body || '{}'));
        sentPayloads.push(body);
        const idx = sentPayloads.length;
        return {
          ok: true,
          json: async () => ({
            createdNote: {
              id: `note_${idx}`,
              createdAt: new Date().toISOString(),
              text: body.text,
              cw: body.cw ?? null,
              visibility: body.visibility ?? 'public',
              user: { id: 'u1', username: 'mizuna_test', name: 'Mizuna Tester', avatarUrl: '' },
              files: [],
            },
          }),
        } as any;
      }
      return { ok: true, json: async () => ({}) } as any;
    });

    const { container } = render(() => (
      <AppProvider>
        <NoteView />
      </AppProvider>
    ));

    await vi.waitFor(() => {
      expect(container.querySelector('.note_content')).not.toBeNull();
      expect(container.textContent).toContain('Mizuna Tester');
    });

    const textarea = () => container.querySelector('.note_content') as HTMLTextAreaElement;
    const addBtn = container.querySelector('#add_thread_button') as HTMLButtonElement;

    await fireEvent.input(textarea(), { target: { value: 'ツリー1つ目' } });
    await fireEvent.click(addBtn);
    await fireEvent.input(textarea(), { target: { value: 'ツリー2つ目' } });
    await fireEvent.click(addBtn);
    await fireEvent.input(textarea(), { target: { value: 'ツリー3つ目' } });
    flush();

    const submitBtn = container.querySelector('.note_submit') as HTMLButtonElement;
    await fireEvent.click(submitBtn);

    await vi.waitFor(() => {
      expect(sentPayloads.length).toBe(3);
    });

    expect(sentPayloads[0].text).toBe('ツリー1つ目');
    expect(sentPayloads[0].replyId).toBeUndefined();

    expect(sentPayloads[1].text).toBe('ツリー2つ目');
    expect(sentPayloads[1].replyId).toBe('note_1');

    expect(sentPayloads[2].text).toBe('ツリー3つ目');
    expect(sentPayloads[2].replyId).toBe('note_2');

    // 送信後はスレッドバーもフォームもクリアされる
    await vi.waitFor(() => {
      expect(container.querySelector('.mizuna-thread-bar')).toBeNull();
      expect(textarea().value).toBe('');
    });

    fetchSpy.mockRestore();
  });

  it('keeps remaining posts when a thread fails mid-way on single account', async () => {
    await setupMisskeyAccount();

    let callCount = 0;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, init?: any) => {
      const urlStr = String(url);
      if (urlStr.endsWith('/api/notes/create')) {
        callCount++;
        const body = JSON.parse(String(init?.body || '{}'));
        if (callCount === 2) {
          return {
            ok: false,
            status: 500,
            json: async () => ({ error: { message: 'Server error' } }),
          } as any;
        }
        return {
          ok: true,
          json: async () => ({
            createdNote: {
              id: `note_${callCount}`,
              createdAt: new Date().toISOString(),
              text: body.text,
              visibility: 'public',
              user: { id: 'u1', username: 'mizuna_test', name: 'Mizuna Tester', avatarUrl: '' },
              files: [],
            },
          }),
        } as any;
      }
      return { ok: true, json: async () => ({}) } as any;
    });

    const { container } = render(() => (
      <AppProvider>
        <NoteView />
      </AppProvider>
    ));

    await vi.waitFor(() => {
      expect(container.querySelector('.note_content')).not.toBeNull();
      expect(container.textContent).toContain('Mizuna Tester');
    });

    const textarea = () => container.querySelector('.note_content') as HTMLTextAreaElement;
    const addBtn = container.querySelector('#add_thread_button') as HTMLButtonElement;

    await fireEvent.input(textarea(), { target: { value: '1投稿目' } });
    await fireEvent.click(addBtn);
    await fireEvent.input(textarea(), { target: { value: '2投稿目（失敗する）' } });
    flush();

    const submitBtn = container.querySelector('.note_submit') as HTMLButtonElement;
    await fireEvent.click(submitBtn);

    await vi.waitFor(() => {
      expect(callCount).toBe(2);
    });

    // 1投稿目は消費され、失敗した2投稿目のみ残る（通常モード）
    await vi.waitFor(() => {
      expect(container.querySelector('.mizuna-thread-bar')).toBeNull();
      expect(textarea().value).toBe('2投稿目（失敗する）');
    });

    fetchSpy.mockRestore();
  });
});
