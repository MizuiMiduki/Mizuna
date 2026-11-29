import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@solidjs/testing-library';
import { flush } from 'solid-js';
import { AppProvider } from '../src/store/appStore';
import { NoteView } from '../src/components/NoteView';
import { HistoryView } from '../src/components/HistoryView';
import { db, DEFAULT_USER_SETTINGS } from '../src/db/database';
import { createMisskeyNote, voteMisskeyPoll } from '../src/services/misskeyApi';
import { clearHistoryCache } from '../src/store/historyStore';

describe('Poll Feature (v4.4.0)', () => {
  beforeEach(async () => {
    clearHistoryCache();
    await db.open();
    await db.account.clear();
    await db.setting.clear();
    await db.draft.clear();
    await db.setting.put({
      ...DEFAULT_USER_SETTINGS,
      id: 1,
      language: 'ja_jp',
      is_check_releasenote: '4.4.0',
    });
    await db.account.add({
      id: 1,
      token: 'tok_poll_test',
      name: 'テストユーザー',
      username: 'poll_user',
      address: 'misskey.io',
      avatarurl: 'https://example.com/avatar.webp',
      add_mizuna_versinon: '4.4.0',
    });
  });

  describe('misskeyApi poll support', () => {
    it('createMisskeyNote sends poll payload and voteMisskeyPoll posts vote', async () => {
      const calls: Array<{ url: string; body: any }> = [];
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, init: any) => {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        calls.push({ url: String(url), body });
        if (String(url).includes('/api/notes/create')) {
          return {
            ok: true,
            json: async () => ({
              createdNote: {
                id: 'note_poll_1',
                createdAt: new Date().toISOString(),
                text: null,
                cw: null,
                userId: 'u1',
                user: { id: 'u1', username: 'poll_user' },
                visibility: 'public',
                poll: {
                  multiple: true,
                  expiresAt: null,
                  choices: [
                    { text: 'りんご', votes: 0, isVoted: false },
                    { text: 'みかん', votes: 0, isVoted: false },
                  ],
                },
              },
            }),
          } as any;
        }
        if (String(url).includes('/api/notes/polls/vote')) {
          return { ok: true, json: async () => ({}) } as any;
        }
        return { ok: false } as any;
      });

      const acc = {
        id: 1,
        token: 'tok_poll_test',
        name: 'テストユーザー',
        username: 'poll_user',
        address: 'misskey.io',
        avatarurl: '',
        add_mizuna_versinon: '4.4.0',
      };

      const note = await createMisskeyNote(acc, '', null, 'public', false, undefined, undefined, {
        poll: {
          choices: ['りんご', 'みかん'],
          multiple: true,
          expiredAfter: null,
        },
      });

      expect(calls[0].url).toBe('https://misskey.io/api/notes/create');
      expect(calls[0].body.text).toBeUndefined();
      expect(calls[0].body.poll).toEqual({
        choices: ['りんご', 'みかん'],
        multiple: true,
        expiredAfter: null,
      });
      expect(note.poll?.choices).toHaveLength(2);

      await voteMisskeyPoll(acc, 'note_poll_1', 1);
      expect(calls[1].url).toBe('https://misskey.io/api/notes/polls/vote');
      expect(calls[1].body).toEqual({
        i: 'tok_poll_test',
        noteId: 'note_poll_1',
        choice: 1,
      });

      fetchSpy.mockRestore();
    });
  });

  describe('NoteView: Poll Composer', () => {
    it('allows creating and submitting a poll with choices, multiple option, and duration', async () => {
      let submittedBody: any = null;
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, init: any) => {
        if (String(url).includes('/api/notes/create')) {
          submittedBody = JSON.parse(String(init?.body || '{}'));
          return {
            ok: true,
            json: async () => ({
              createdNote: {
                id: 'created_poll_1',
                createdAt: new Date().toISOString(),
                text: submittedBody.text ?? null,
                cw: null,
                userId: 'u1',
                user: { id: 'u1', username: 'poll_user' },
                visibility: 'public',
              },
            }),
          } as any;
        }
        return { ok: false } as any;
      });

      render(() => (
        <AppProvider>
          <NoteView />
        </AppProvider>
      ));

      await vi.waitFor(() => {
        expect(screen.getByText('テストユーザー')).toBeInTheDocument();
      });
      flush();

      const pollToggleBtn = document.getElementById('poll_toggle_button') as HTMLButtonElement;
      expect(pollToggleBtn).toBeInTheDocument();
      fireEvent.click(pollToggleBtn);
      flush();

      expect(document.querySelector('.mizuna-poll-editor')).toBeInTheDocument();

      const addChoiceBtn = document.getElementById('poll_add_choice_button') as HTMLButtonElement;
      fireEvent.click(addChoiceBtn);
      flush();

      const choiceInputs = document.querySelectorAll('.mizuna-poll-choice-input') as NodeListOf<HTMLInputElement>;
      expect(choiceInputs.length).toBe(3);

      choiceInputs[0].value = '選択肢A';
      fireEvent.input(choiceInputs[0]);
      choiceInputs[1].value = '選択肢B';
      fireEvent.input(choiceInputs[1]);
      choiceInputs[2].value = '選択肢C';
      fireEvent.input(choiceInputs[2]);

      const multipleCheckbox = document.getElementById('poll_multiple_checkbox') as HTMLInputElement;
      multipleCheckbox.checked = true;
      fireEvent.change(multipleCheckbox);

      const expiresSelect = document.getElementById('poll_expires_select') as HTMLSelectElement;
      expiresSelect.value = '3600000';
      fireEvent.change(expiresSelect);

      const textarea = document.querySelector('.note_content') as HTMLTextAreaElement;
      textarea.value = '好きなのはどれ？';
      fireEvent.input(textarea);
      flush();

      const sendBtn = document.querySelector('.note_submit') as HTMLButtonElement;
      fireEvent.click(sendBtn);

      await vi.waitFor(() => {
        expect(submittedBody).not.toBeNull();
      });
      flush();

      expect(submittedBody.text).toBe('好きなのはどれ？');
      expect(submittedBody.poll).toEqual({
        choices: ['選択肢A', '選択肢B', '選択肢C'],
        multiple: true,
        expiredAfter: 3600000,
      });

      fetchSpy.mockRestore();
    });

    it('prevents submitting a poll with fewer than 2 non-empty choices', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => ({ ok: false }) as any);

      render(() => (
        <AppProvider>
          <NoteView />
        </AppProvider>
      ));

      await vi.waitFor(() => {
        expect(screen.getByText('テストユーザー')).toBeInTheDocument();
      });
      flush();

      fireEvent.click(document.getElementById('poll_toggle_button')!);
      flush();

      const choiceInputs = document.querySelectorAll('.mizuna-poll-choice-input') as NodeListOf<HTMLInputElement>;
      choiceInputs[0].value = 'ひとつだけ';
      fireEvent.input(choiceInputs[0]);

      const sendBtn = document.querySelector('.note_submit') as HTMLButtonElement;
      fireEvent.click(sendBtn);

      await new Promise((resolve) => setTimeout(resolve, 50));
      flush();

      const createdCalled = fetchSpy.mock.calls.some(([url]) =>
        String(url).includes('/api/notes/create')
      );
      expect(createdCalled).toBe(false);

      fetchSpy.mockRestore();
    });

    it('supports custom duration and specific datetime expiration modes', async () => {
      const submittedBodies: any[] = [];
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, init: any) => {
        if (String(url).includes('/api/notes/create')) {
          const body = JSON.parse(String(init?.body || '{}'));
          submittedBodies.push(body);
          return {
            ok: true,
            json: async () => ({
              createdNote: {
                id: `created_poll_${submittedBodies.length}`,
                createdAt: new Date().toISOString(),
                text: body.text ?? null,
                cw: null,
                userId: 'u1',
                user: { id: 'u1', username: 'poll_user' },
                visibility: 'public',
              },
            }),
          } as any;
        }
        return { ok: false } as any;
      });

      render(() => (
        <AppProvider>
          <NoteView />
        </AppProvider>
      ));

      await vi.waitFor(() => {
        expect(screen.getByText('テストユーザー')).toBeInTheDocument();
      });
      flush();

      // 1) Custom duration: 1 day 2 hours 45 minutes
      fireEvent.click(document.getElementById('poll_toggle_button')!);
      flush();

      let choiceInputs = document.querySelectorAll('.mizuna-poll-choice-input') as NodeListOf<HTMLInputElement>;
      choiceInputs[0].value = 'A';
      fireEvent.input(choiceInputs[0]);
      choiceInputs[1].value = 'B';
      fireEvent.input(choiceInputs[1]);

      const modeSelect = document.getElementById('poll_expiration_mode_select') as HTMLSelectElement;
      modeSelect.value = 'custom_duration';
      fireEvent.change(modeSelect);
      flush();

      const customDaysInput = document.getElementById('poll_custom_days_input') as HTMLInputElement;
      customDaysInput.value = '1';
      fireEvent.input(customDaysInput);

      const customHoursInput = document.getElementById('poll_custom_hours_input') as HTMLInputElement;
      customHoursInput.value = '2';
      fireEvent.input(customHoursInput);

      const customMinutesInput = document.getElementById('poll_custom_minutes_input') as HTMLInputElement;
      customMinutesInput.value = '45';
      fireEvent.input(customMinutesInput);
      flush();

      fireEvent.click(document.querySelector('.note_submit')!);
      await vi.waitFor(() => {
        expect(submittedBodies.length).toBe(1);
        expect(document.querySelector('.mizuna-poll-editor')).toBeNull();
      });
      flush();
      expect(submittedBodies[0].poll).toEqual({
        choices: ['A', 'B'],
        multiple: false,
        expiredAfter: ((1 * 24 + 2) * 60 + 45) * 60_000,
      });

      // 2) Specific datetime mode
      fireEvent.click(document.getElementById('poll_toggle_button')!);
      flush();

      choiceInputs = document.querySelectorAll('.mizuna-poll-choice-input') as NodeListOf<HTMLInputElement>;
      choiceInputs[0].value = 'X';
      fireEvent.input(choiceInputs[0]);
      choiceInputs[1].value = 'Y';
      fireEvent.input(choiceInputs[1]);

      const modeSelect2 = document.getElementById('poll_expiration_mode_select') as HTMLSelectElement;
      modeSelect2.value = 'datetime';
      fireEvent.change(modeSelect2);
      flush();

      const futureDate = new Date(Date.now() + 7200_000);
      const pad = (n: number) => String(n).padStart(2, '0');
      const localVal = `${futureDate.getFullYear()}-${pad(futureDate.getMonth() + 1)}-${pad(
        futureDate.getDate()
      )}T${pad(futureDate.getHours())}:${pad(futureDate.getMinutes())}`;

      const dtInput = document.getElementById('poll_expires_datetime_input') as HTMLInputElement;
      dtInput.value = localVal;
      fireEvent.input(dtInput);
      flush();

      fireEvent.click(document.querySelector('.note_submit')!);
      await vi.waitFor(() => {
        expect(submittedBodies.length).toBe(2);
      });
      expect(submittedBodies[1].poll).toEqual({
        choices: ['X', 'Y'],
        multiple: false,
        expiresAt: new Date(localVal).getTime(),
      });

      fetchSpy.mockRestore();
    });
  });

  describe('HistoryView: Poll Display & Voting', () => {
    it('renders poll choices and handles voting', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
        const u = String(url);
        if (u.includes('/api/i')) {
          return { ok: true, json: async () => ({ id: 'u1' }) } as any;
        }
        if (u.includes('/api/users/notes')) {
          return {
            ok: true,
            json: async () => [
              {
                id: 'hist_poll_1',
                createdAt: new Date().toISOString(),
                text: '投票テスト',
                cw: null,
                userId: 'u1',
                user: { id: 'u1', username: 'poll_user', name: 'テストユーザー' },
                visibility: 'public',
                poll: {
                  multiple: false,
                  expiresAt: null,
                  choices: [
                    { text: 'はい', votes: 2, isVoted: false },
                    { text: 'いいえ', votes: 1, isVoted: false },
                  ],
                },
              },
            ],
          } as any;
        }
        if (u.includes('/api/notes/polls/vote')) {
          return { ok: true, json: async () => ({}) } as any;
        }
        return { ok: true, json: async () => ({ emojis: [] }) } as any;
      });

      render(() => (
        <AppProvider>
          <HistoryView />
        </AppProvider>
      ));

      await new Promise((resolve) => setTimeout(resolve, 80));
      flush();

      expect(screen.getByText('はい')).toBeInTheDocument();
      expect(screen.getByText('いいえ')).toBeInTheDocument();
      expect(screen.getByText('3 票')).toBeInTheDocument();

      fireEvent.click(screen.getByText('はい'));
      await new Promise((resolve) => setTimeout(resolve, 50));
      flush();

      expect(screen.getByText('4 票')).toBeInTheDocument();
      const votedBtn = screen.getByText('はい').closest('button');
      expect(votedBtn?.classList.contains('is-voted')).toBe(true);

      fetchSpy.mockRestore();
    });
  });
});
