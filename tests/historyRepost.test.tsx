import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent } from '@solidjs/testing-library';
import { Show, flush } from 'solid-js';
import { AppProvider, useApp } from '../src/store/appStore';
import { HistoryView } from '../src/components/HistoryView';
import { NoteView } from '../src/components/NoteView';
import { DialogHost } from '../src/components/DialogHost';
import { db, DEFAULT_USER_SETTINGS } from '../src/db/database';
import { clearHistoryCache } from '../src/store/historyStore';

function TestShell() {
  const { currentView, forceSetCurrentView } = useApp();
  return (
    <>
      <button
        type="button"
        id="go_history_test_btn"
        onClick={() => forceSetCurrentView('history')}
      />
      <Show when={currentView() === 'history'} fallback={<NoteView />}>
        <HistoryView />
      </Show>
      <DialogHost />
    </>
  );
}

describe('History Repost / Copy to Composer (v6.8.0)', () => {
  beforeEach(async () => {
    clearHistoryCache();
    await db.open();
    await db.account.clear();
    await db.setting.clear();
    await db.setting.put({
      ...DEFAULT_USER_SETTINGS,
      id: 1,
      language: 'ja_jp',
      is_check_releasenote: '6.8.0',
    });
  });

  it('copies past note text, CW, and visibility into NoteView when clicking repost', async () => {
    const accId = Number(
      await db.account.add({
        platform: 'misskey',
        token: 'mk_token',
        name: 'Mizuna Tester',
        username: 'mizuna_test',
        address: 'misskey.example',
        avatarurl: '',
        add_mizuna_versinon: '6.8.0',
      })
    );
    await db.setting.update(1, { select_user: accId });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.endsWith('/api/i')) {
        return {
          ok: true,
          json: async () => ({ id: 'u1', username: 'mizuna_test', name: 'Mizuna Tester' }),
        } as any;
      }
      if (urlStr.endsWith('/api/users/notes')) {
        return {
          ok: true,
          json: async () => [
            {
              id: 'hist_1',
              createdAt: new Date().toISOString(),
              text: '新刊のお知らせです！',
              cw: '告知',
              visibility: 'home',
              localOnly: true,
              user: { id: 'u1', username: 'mizuna_test', name: 'Mizuna Tester', avatarUrl: '' },
              files: [],
            },
          ],
        } as any;
      }
      return { ok: true, json: async () => ({}) } as any;
    });

    const { container } = render(() => (
      <AppProvider>
        <TestShell />
      </AppProvider>
    ));

    await vi.waitFor(() => {
      expect(container.textContent).toContain('Mizuna Tester');
    });

    const goHistoryBtn = container.querySelector('#go_history_test_btn') as HTMLButtonElement;
    await fireEvent.click(goHistoryBtn);
    flush();

    await vi.waitFor(() => {
      expect(container.textContent).toContain('告知');
      expect(container.querySelector('button[aria-label="コピーして再投稿"]')).not.toBeNull();
    });

    const repostBtn = container.querySelector('button[aria-label="コピーして再投稿"]') as HTMLButtonElement;
    expect(repostBtn).not.toBeNull();
    await fireEvent.click(repostBtn);
    flush();

    let copyOnlyBtn: HTMLButtonElement | undefined;
    await vi.waitFor(() => {
      copyOnlyBtn = Array.from(document.body.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'コピーして投稿'
      ) as HTMLButtonElement | undefined;
      expect(copyOnlyBtn).toBeDefined();
    });
    await fireEvent.click(copyOnlyBtn!);
    flush();

    await vi.waitFor(() => {
      const noteTextarea = container.querySelector('.note_content') as HTMLTextAreaElement | null;
      expect(noteTextarea).not.toBeNull();
      expect(noteTextarea?.value).toBe('新刊のお知らせです！');
      const cwTextarea = container.querySelector('.cw_content') as HTMLTextAreaElement | null;
      expect(cwTextarea?.value).toBe('告知');
    });

    fetchSpy.mockRestore();
  });

  it('deletes the original note after posting when selecting 元投稿を削除して再投稿', async () => {
    const accId = await db.account.add({
      token: 'tok_repost_del',
      name: 'Mizuna Tester',
      username: 'tester',
      address: 'misskey.repostdel.test',
      avatarurl: 'https://misskey.repostdel.test/avatar.png',
      add_mizuna_versinon: '6.8.0',
    });
    await db.setting.update(1, { select_user: accId as number });

    const deletedIds: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.endsWith('/api/i')) {
        return new Response(
          JSON.stringify({ id: 'u1', username: 'tester', name: 'Mizuna Tester' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/users/notes')) {
        return new Response(
          JSON.stringify([
            {
              id: 'note_orig_del',
              createdAt: '2026-12-30T10:00:00.000Z',
              text: '修正前の投稿',
              cw: null,
              visibility: 'public',
              localOnly: false,
              user: {
                id: 'u1',
                name: 'Mizuna Tester',
                username: 'tester',
                avatarUrl: 'https://misskey.repostdel.test/avatar.png',
              },
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/notes/create')) {
        return new Response(
          JSON.stringify({ createdNote: { id: 'note_new_123', text: '修正後の投稿' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/notes/delete')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        deletedIds.push(body.noteId);
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const { container } = render(() => (
      <AppProvider>
        <TestShell />
      </AppProvider>
    ));

    await vi.waitFor(() => {
      expect(container.textContent).toContain('Mizuna Tester');
    });

    await fireEvent.click(container.querySelector('#go_history_test_btn') as HTMLButtonElement);
    flush();

    await vi.waitFor(() => {
      expect(container.querySelector('button[aria-label="コピーして再投稿"]')).not.toBeNull();
    });

    await fireEvent.click(container.querySelector('button[aria-label="コピーして再投稿"]') as HTMLButtonElement);
    flush();

    let deleteRepostBtn: HTMLButtonElement | undefined;
    await vi.waitFor(() => {
      deleteRepostBtn = Array.from(document.body.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === '元投稿を削除して再投稿'
      ) as HTMLButtonElement | undefined;
      expect(deleteRepostBtn).toBeDefined();
    });
    await fireEvent.click(deleteRepostBtn!);
    flush();

    await vi.waitFor(() => {
      expect(container.textContent).toContain('元投稿を削除して再投稿（送信成功時に削除）');
      const noteTextarea = container.querySelector('.note_content') as HTMLTextAreaElement | null;
      expect(noteTextarea?.value).toBe('修正前の投稿');
    });

    const noteTextarea = container.querySelector('.note_content') as HTMLTextAreaElement;
    await fireEvent.input(noteTextarea, { target: { value: '修正後の投稿' } });
    flush();

    const submitBtn = container.querySelector('.note_submit') as HTMLButtonElement;
    await fireEvent.click(submitBtn);
    flush();

    await vi.waitFor(() => {
      expect(deletedIds).toContain('note_orig_del');
    });

    fetchSpy.mockRestore();
  });
});
