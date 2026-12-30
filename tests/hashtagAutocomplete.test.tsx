import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@solidjs/testing-library';
import { flush } from 'solid-js';
import { AppProvider } from '../src/store/appStore';
import { NoteView } from '../src/components/NoteView';
import { SettingsView } from '../src/components/SettingsView';
import { db, DEFAULT_USER_SETTINGS } from '../src/db/database';
import { safeSessionStorage, safeLocalStorage } from '../src/utils/storage';
import {
  fetchServerHashtagList,
  clearServerHashtagCache,
} from '../src/services/misskeyApi';
import {
  getHashtagTriggerInfo,
  filterHashtagSuggestions,
  applyHashtagSuggestion,
  extractHashtagsFromText,
} from '../src/utils/hashtagAutocomplete';
import { addRecentHashtag, clearRecentHashtags, getRecentHashtags } from '../src/utils/hashtagStorage';

describe('Hashtag Autocomplete Feature (v4.4.0)', () => {
  beforeEach(async () => {
    clearServerHashtagCache();
    clearRecentHashtags('misskey.io');
    safeSessionStorage.clear();
    safeLocalStorage.clear();
    sessionStorage.clear();
    localStorage.clear();
    await db.open();
    await db.account.clear();
    await db.setting.clear();
    await db.setting.put({
      ...DEFAULT_USER_SETTINGS,
      id: 1,
      language: 'ja_jp',
      is_check_releasenote: '4.4.0',
      is_enable_hashtag: false,
    });
    await db.account.add({
      id: 1,
      token: 'tok_test',
      name: 'テストユーザー',
      username: 'test_user',
      address: 'misskey.io',
      avatarurl: 'https://example.com/avatar.webp',
      add_mizuna_versinon: '4.4.0',
    });
  });

  describe('hashtagAutocomplete utilities', () => {
    it('detects # trigger at start or after whitespace', () => {
      expect(getHashtagTriggerInfo('#', 1)).toEqual({ active: true, query: '', startPos: 0 });
      expect(getHashtagTriggerInfo('hello #mi', 9)).toEqual({ active: true, query: 'mi', startPos: 6 });
      expect(getHashtagTriggerInfo('foo#bar', 7)).toEqual({ active: false, query: '', startPos: -1 });
      expect(getHashtagTriggerInfo('#tag next', 9)).toEqual({ active: false, query: '', startPos: -1 });
    });

    it('filters and deduplicates recent and server hashtags', () => {
      const server = [
        { tag: 'Misskey', usersCount: 50 },
        { tag: 'Mizuna', usersCount: 30 },
        { tag: 'アート', usersCount: 20 },
      ];
      const recent = ['misskey', '日常'];

      const all = filterHashtagSuggestions(server, recent, '', 10);
      expect(all.map((s) => s.tag)).toEqual(['misskey', '日常', 'Mizuna', 'アート']);
      expect(all[0].isRecent).toBe(true);

      const filtered = filterHashtagSuggestions(server, recent, 'mi', 10);
      expect(filtered.map((s) => s.tag)).toEqual(['misskey', 'Mizuna']);
    });

    it('applies hashtag suggestion and appends space', () => {
      const result = applyHashtagSuggestion('こんにちは #mi', 6, 9, 'Misskey');
      expect(result.newText).toBe('こんにちは #Misskey ');
      expect(result.newCursorPos).toBe('こんにちは #Misskey '.length);
    });

    it('extracts hashtags from note text', () => {
      expect(extractHashtagsFromText('テスト #Misskey #日本語_タグ\n#Mizuna')).toEqual([
        'Misskey',
        '日本語_タグ',
        'Mizuna',
      ]);
    });
  });

  describe('fetchServerHashtagList API Service', () => {
    it('fetches trend and list hashtags and caches them', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
        const u = String(url);
        if (u.includes('/api/hashtags/trend')) {
          return {
            ok: true,
            json: async () => [{ tag: 'Misskey', usersCount: 100 }],
          } as any;
        }
        if (u.includes('/api/hashtags/list')) {
          return {
            ok: true,
            json: async () => [
              { tag: 'misskey', attachedUsersCount: 200 },
              { tag: 'Mizuna', attachedUsersCount: 80 },
            ],
          } as any;
        }
        return { ok: false } as any;
      });

      const list1 = await fetchServerHashtagList('misskey.io');
      expect(list1.map((i) => i.tag)).toEqual(['Misskey', 'Mizuna']);
      expect(fetchSpy).toHaveBeenCalledTimes(2);

      // 2nd call hits cache
      const list2 = await fetchServerHashtagList('misskey.io');
      expect(list2.map((i) => i.tag)).toEqual(['Misskey', 'Mizuna']);
      expect(fetchSpy).toHaveBeenCalledTimes(2);

      fetchSpy.mockRestore();
    });
  });

  describe('SettingsView: Hashtag Setting', () => {
    it('displays hashtag suggestions toggle defaulting to OFF and allows toggling ON', async () => {
      render(() => (
        <AppProvider>
          <SettingsView />
        </AppProvider>
      ));

      await new Promise((resolve) => setTimeout(resolve, 50));
      flush();

      const postMenuBtn = document.getElementById('settings_menu_btn_post') as HTMLButtonElement;
      expect(postMenuBtn).toBeInTheDocument();
      fireEvent.click(postMenuBtn);
      flush();

      expect(screen.getByText('ハッシュタグ候補の自動取得')).toBeInTheDocument();

      const btnOn = document.getElementById('is_enable_hashtag_true') as HTMLButtonElement;
      const btnOff = document.getElementById('is_enable_hashtag_false') as HTMLButtonElement;
      expect(btnOn).toBeInTheDocument();
      expect(btnOff).toBeInTheDocument();
      expect(btnOff.classList.contains('is-active')).toBe(true);
      expect(btnOn.classList.contains('is-active')).toBe(false);

      fireEvent.click(btnOn);
      await new Promise((resolve) => setTimeout(resolve, 50));
      flush();

      expect(btnOn.classList.contains('is-active')).toBe(true);
    });
  });

  describe('NoteView: Hashtag Autocomplete Popup', () => {
    it('fetches server hashtags when enabled and inserts selected hashtag', async () => {
      await db.setting.update(1, { is_enable_hashtag: true });

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
        const u = String(url);
        if (u.includes('/api/hashtags/trend')) {
          return {
            ok: true,
            json: async () => [{ tag: 'Misskey', usersCount: 50 }],
          } as any;
        }
        if (u.includes('/api/hashtags/list')) {
          return {
            ok: true,
            json: async () => [{ tag: 'Mizuna', attachedUsersCount: 20 }],
          } as any;
        }
        return { ok: false } as any;
      });

      render(() => (
        <AppProvider>
          <NoteView />
        </AppProvider>
      ));

      await new Promise((resolve) => setTimeout(resolve, 50));
      flush();

      const textarea = document.querySelector('.note_content') as HTMLTextAreaElement;
      expect(textarea).toBeInTheDocument();

      textarea.value = 'テスト #mi';
      textarea.selectionStart = 7;
      textarea.selectionEnd = 7;
      fireEvent.input(textarea);

      await new Promise((resolve) => setTimeout(resolve, 60));
      flush();

      const popup = screen.getByLabelText('Hashtag Suggestions');
      expect(popup).toBeInTheDocument();
      expect(within(popup).getByText('Misskey')).toBeInTheDocument();
      expect(within(popup).getByText('Mizuna')).toBeInTheDocument();

      fireEvent.click(within(popup).getByText('Mizuna'));
      flush();

      expect(textarea.value).toBe('テスト #Mizuna ');
      fetchSpy.mockRestore();
    });

    it('does not fetch from server when disabled, but still suggests local recent hashtags', async () => {
      addRecentHashtag('misskey.io', 'ローカルタグ');
      expect(getRecentHashtags('misskey.io')).toEqual(['ローカルタグ']);

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => ({ ok: false }) as any);

      render(() => (
        <AppProvider>
          <NoteView />
        </AppProvider>
      ));

      await new Promise((resolve) => setTimeout(resolve, 50));
      flush();

      const textarea = document.querySelector('.note_content') as HTMLTextAreaElement;
      textarea.value = '#ロー';
      textarea.selectionStart = 3;
      textarea.selectionEnd = 3;
      fireEvent.input(textarea);

      await new Promise((resolve) => setTimeout(resolve, 50));
      flush();

      const hashtagApiCalled = fetchSpy.mock.calls.some(([url]) =>
        String(url).includes('/api/hashtags/')
      );
      expect(hashtagApiCalled).toBe(false);
      const popup = screen.getByLabelText('Hashtag Suggestions');
      expect(popup).toBeInTheDocument();
      expect(within(popup).getByText('ローカルタグ')).toBeInTheDocument();

      fetchSpy.mockRestore();
    });
  });
});
