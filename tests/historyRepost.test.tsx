import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent } from '@solidjs/testing-library';
import { Show, flush } from 'solid-js';
import { AppProvider, useApp } from '../src/store/appStore';
import { HistoryView } from '../src/components/HistoryView';
import { NoteView } from '../src/components/NoteView';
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

    await vi.waitFor(() => {
      const noteTextarea = container.querySelector('.note_content') as HTMLTextAreaElement | null;
      expect(noteTextarea).not.toBeNull();
      expect(noteTextarea?.value).toBe('新刊のお知らせです！');
      const cwTextarea = container.querySelector('.cw_content') as HTMLTextAreaElement | null;
      expect(cwTextarea?.value).toBe('告知');
    });

    fetchSpy.mockRestore();
  });
});
