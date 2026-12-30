import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent } from '@solidjs/testing-library';
import { flush } from 'solid-js';
import { AppProvider } from '../src/store/appStore';
import { SettingsView } from '../src/components/SettingsView';
import { NoteView } from '../src/components/NoteView';
import {
  db,
  DEFAULT_MIZUNA_SIGNATURE,
  DEFAULT_USER_SETTINGS,
  resolveMizunaSignature,
} from '../src/db/database';
import { clearHistoryCache } from '../src/store/historyStore';

describe('Custom Mizuna Signature (v6.8.0)', () => {
  beforeEach(async () => {
    clearHistoryCache();
    await db.open();
    await db.account.clear();
    await db.setting.clear();
    await db.setting.put({
      ...DEFAULT_USER_SETTINGS,
      id: 1,
      select_user: 0,
      note_end_mizuna_text: DEFAULT_MIZUNA_SIGNATURE,
    });
  });

  it('resolveMizunaSignature falls back to default for empty or whitespace strings', () => {
    expect(resolveMizunaSignature(undefined)).toBe('(from Mizuna)');
    expect(resolveMizunaSignature(null)).toBe('(from Mizuna)');
    expect(resolveMizunaSignature('')).toBe('(from Mizuna)');
    expect(resolveMizunaSignature('   ')).toBe('(from Mizuna)');
    expect(resolveMizunaSignature(' (via Mizuna Custom) ')).toBe('(via Mizuna Custom)');
  });

  it('allows customizing and resetting signature text in SettingsView', async () => {
    render(() => (
      <AppProvider>
        <SettingsView />
      </AppProvider>
    ));

    await vi.waitFor(() => {
      expect(document.getElementById('settings_menu_btn_post')).not.toBeNull();
    });
    await fireEvent.click(document.getElementById('settings_menu_btn_post')!);
    flush();

    const input = document.getElementById('settings_mizuna_signature_input') as HTMLInputElement;
    const resetBtn = document.getElementById('settings_mizuna_signature_reset_btn') as HTMLButtonElement;
    expect(input).not.toBeNull();
    expect(resetBtn.disabled).toBe(true);

    await fireEvent.input(input, { target: { value: '(posted via Mizuna)' } });
    await fireEvent.blur(input);

    await vi.waitFor(async () => {
      const saved = await db.setting.get(1);
      expect(saved?.note_end_mizuna_text).toBe('(posted via Mizuna)');
      expect(resetBtn.disabled).toBe(false);
    });

    await fireEvent.click(resetBtn);

    await vi.waitFor(async () => {
      const saved = await db.setting.get(1);
      expect(saved?.note_end_mizuna_text).toBe(DEFAULT_MIZUNA_SIGNATURE);
      expect(input.value).toBe(DEFAULT_MIZUNA_SIGNATURE);
      expect(resetBtn.disabled).toBe(true);
    });
  });

  it('appends custom signature to Misskey note payload when endMizuna is enabled', async () => {
    const accId = Number(
      await db.account.add({
        platform: 'misskey',
        token: 'sig_tok',
        name: 'Sig User',
        username: 'siguser',
        address: 'misskey.sig.test',
        avatarurl: '',
        add_mizuna_versinon: '6.8.0',
      })
    );
    await db.setting.update(1, {
      select_user: accId,
      is_note_end_mizuna: true,
      note_end_mizuna_text: '#MizunaCustom',
    });

    let sentPayload: any = null;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/notes/create')) {
        sentPayload = JSON.parse(String(init?.body ?? '{}'));
        return new Response(
          JSON.stringify({
            createdNote: {
              id: 'note_sig_1',
              text: sentPayload.text,
              createdAt: new Date().toISOString(),
              visibility: 'public',
            },
          }),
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
      expect(container.textContent).toContain('Sig User');
      expect(container.querySelector('.note_content')).not.toBeNull();
    });

    const textarea = container.querySelector('.note_content') as HTMLTextAreaElement;
    await fireEvent.input(textarea, { target: { value: 'カスタム署名テスト' } });

    const submitBtn = container.querySelector('.note_submit') as HTMLButtonElement;
    await fireEvent.click(submitBtn);

    await vi.waitFor(() => {
      expect(sentPayload).not.toBeNull();
    });

    expect(sentPayload.text).toBe('カスタム署名テスト\n#MizunaCustom');
    fetchSpy.mockRestore();
  });
});
