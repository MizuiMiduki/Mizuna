import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent } from '@solidjs/testing-library';
import { flush } from 'solid-js';
import { AppProvider } from '../src/store/appStore';
import { NoteView } from '../src/components/NoteView';
import { db, DEFAULT_USER_SETTINGS } from '../src/db/database';
import {
  applyMentionSuggestion,
  getMentionTriggerInfo,
} from '../src/utils/mentionAutocomplete';

describe('Mention Autocomplete (@) Feature (v6.9.0)', () => {
  beforeEach(async () => {
    await db.open();
    await db.account.clear();
    await db.setting.clear();
    await db.setting.put({
      ...DEFAULT_USER_SETTINGS,
      id: 1,
      language: 'ja_jp',
    });
  });

  it('getMentionTriggerInfo detects @query at start or after whitespace, ignoring mid-word @', () => {
    expect(getMentionTriggerInfo('@ali', 4)).toEqual({
      active: true,
      query: 'ali',
      startPos: 0,
    });
    expect(getMentionTriggerInfo('hello @bob', 10)).toEqual({
      active: true,
      query: 'bob',
      startPos: 6,
    });
    expect(getMentionTriggerInfo('user@example', 12).active).toBe(false);
    expect(getMentionTriggerInfo('@', 1).active).toBe(false);
  });

  it('applyMentionSuggestion replaces @query with @acct and trailing space', () => {
    const res = applyMentionSuggestion('hello @al world', 6, 9, '@alice@example.com');
    expect(res.newText).toBe('hello @alice@example.com  world');
    expect(res.newCursorPos).toBe(25);
  });

  it('does NOT fetch mention suggestions when is_enable_mention_autocomplete is false (default)', async () => {
    const accId = await db.account.add({
      token: 'tok_m_off',
      name: 'Mention Off',
      username: 'moff',
      address: 'misskey.moff.test',
      avatarurl: '',
      add_mizuna_versinon: '6.9.0',
    });
    await db.setting.update(1, { select_user: accId as number, is_enable_mention_autocomplete: false });

    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const { container } = render(() => (
      <AppProvider>
        <NoteView />
      </AppProvider>
    ));

    await vi.waitFor(() => {
      expect(container.querySelector('.note_content')).not.toBeNull();
    });

    const textarea = container.querySelector('.note_content') as HTMLTextAreaElement;
    textarea.value = '@alice';
    textarea.selectionStart = 6;
    textarea.selectionEnd = 6;
    await fireEvent.input(textarea, { target: { value: '@alice' } });
    flush();

    await new Promise((r) => setTimeout(r, 350));
    const userSearchCalls = fetchSpy.mock.calls.filter(([input]) =>
      String(input).includes('/api/users/search')
    );
    expect(userSearchCalls.length).toBe(0);
    fetchSpy.mockRestore();
  });

  it('fetches and inserts mention suggestion when is_enable_mention_autocomplete is true', async () => {
    const accId = await db.account.add({
      token: 'tok_m_on',
      name: 'Mention On',
      username: 'mon',
      address: 'misskey.mon.test',
      avatarurl: '',
      add_mizuna_versinon: '6.9.0',
    });
    await db.setting.update(1, { select_user: accId as number, is_enable_mention_autocomplete: true });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.endsWith('/api/users/search')) {
        return new Response(
          JSON.stringify([
            {
              id: 'u_alice',
              username: 'alice',
              host: null,
              name: 'Alice',
              avatarUrl: 'https://misskey.mon.test/alice.png',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const { container } = render(() => (
      <AppProvider>
        <NoteView />
      </AppProvider>
    ));

    await vi.waitFor(() => {
      expect(container.querySelector('.note_content')).not.toBeNull();
      expect(container.textContent).toContain('Mention On');
    });

    const textarea = container.querySelector('.note_content') as HTMLTextAreaElement;
    textarea.focus();
    textarea.value = 'こんにちは @al';
    textarea.setSelectionRange(9, 9);
    await fireEvent.input(textarea, { target: { value: 'こんにちは @al' } });
    flush();

    await vi.waitFor(
      () => {
        expect(container.querySelector('[aria-label="Mention Suggestions"]')).not.toBeNull();
        expect(container.textContent).toContain('@alice');
      },
      { timeout: 2500 }
    );

    const opt = container.querySelector('[aria-label="Mention Suggestions"] [role="option"]') as HTMLElement;
    await fireEvent.click(opt);
    flush();

    expect(textarea.value).toBe('こんにちは @alice ');
    fetchSpy.mockRestore();
  });
});
