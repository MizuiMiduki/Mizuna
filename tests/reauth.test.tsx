import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent } from '@solidjs/testing-library';
import { db, DEFAULT_USER_SETTINGS } from '../src/db/database';
import { revokeMisskeyToken, startMisskeyMiAuth } from '../src/services/misskeyApi';
import { AppProvider, useApp } from '../src/store/appStore';
import { SettingsView } from '../src/components/SettingsView';
import { DialogHost } from '../src/components/DialogHost';
import { safeLocalStorage } from '../src/utils/storage';
import { clearHistoryCache } from '../src/store/historyStore';

describe('One-tap Re-authentication & Old Token Revocation (v6.8.0)', () => {
  beforeEach(async () => {
    clearHistoryCache();
    safeLocalStorage.clear();
    await db.open();
    await db.account.clear();
    await db.setting.clear();
    await db.setting.put({
      ...DEFAULT_USER_SETTINGS,
      id: 1,
      select_user: 0,
    });
    window.history.replaceState({}, '', '/');
  });

  it('revokeMisskeyToken posts to /api/i/revoke-token and handles failures gracefully', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockRejectedValueOnce(new Error('network error'));

    const ok = await revokeMisskeyToken('https://misskey.io/', 'old_token_123');
    expect(ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://misskey.io/api/i/revoke-token',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ i: 'old_token_123' }),
      })
    );

    const ng = await revokeMisskeyToken('misskey.io', 'old_token_456');
    expect(ng).toBe(false);

    fetchSpy.mockRestore();
  });

  it('startMisskeyMiAuth saves server address and invokes redirect with MiAuth URL', () => {
    const redirectSpy = vi.fn();
    const url = startMisskeyMiAuth('https://misskey.design/', redirectSpy);

    expect(safeLocalStorage.getItem('add_server_address')).toBe('misskey.design');
    expect(url).toContain('https://misskey.design/miauth/');
    expect(url).toContain('read:channels');
    expect(redirectSpy).toHaveBeenCalledWith(url);
  });

  it('updates an existing Misskey account token when re-authenticating via MiAuth callback without calling i/revoke-token', async () => {
    const existingId = Number(
      await db.account.add({
        platform: 'misskey',
        token: 'legacy_old_token',
        name: 'Legacy User',
        username: 'reauthuser',
        address: 'misskey.reauth.test',
        avatarurl: 'https://misskey.reauth.test/old.png',
        add_mizuna_versinon: '3.4.0',
      })
    );
    await db.setting.update(1, { select_user: existingId });

    safeLocalStorage.setItem('add_server_address', 'misskey.reauth.test');
    window.history.replaceState({}, '', '/?session=sess-reauth-1');

    const revokedTokens: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/miauth/sess-reauth-1/check')) {
        return new Response(
          JSON.stringify({
            ok: true,
            token: 'fresh_new_token',
            user: {
              id: 'u_reauth',
              name: 'Updated User',
              username: 'reauthuser',
              avatarUrl: 'https://misskey.reauth.test/new.png',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/i/revoke-token')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        revokedTokens.push(body.i);
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    let ctxRef: ReturnType<typeof useApp> | undefined;
    function Probe() {
      ctxRef = useApp();
      return null;
    }

    render(() => (
      <AppProvider>
        <Probe />
      </AppProvider>
    ));

    await vi.waitFor(async () => {
      const acc = await db.account.get(existingId);
      expect(acc?.token).toBe('fresh_new_token');
    });

    expect(revokedTokens).toEqual([]);
    expect(ctxRef?.currentUser()?.token).toBe('fresh_new_token');

    fetchSpy.mockRestore();
  });

  it('renders auth status and server API settings shortcut in SettingsView auth management category', async () => {
    const accId = Number(
      await db.account.add({
        platform: 'misskey',
        token: 'active_tok_1',
        name: 'Auth Manager User',
        username: 'authmgr',
        address: 'misskey.apps.test',
        avatarurl: '',
        add_mizuna_versinon: '3.4.0',
      })
    );
    await db.setting.update(1, { select_user: accId });

    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    const { container } = render(() => (
      <AppProvider>
        <SettingsView />
        <DialogHost />
      </AppProvider>
    ));

    await vi.waitFor(() => {
      expect(container.querySelector('#settings_menu_btn_auth')).not.toBeNull();
    });
    await fireEvent.click(container.querySelector('#settings_menu_btn_auth')!);

    await vi.waitFor(() => {
      expect(container.textContent).toContain('要再認証 1件');
      expect(container.textContent).toContain('Misskey MiAuth');
      expect(container.textContent).toContain('ドライブ・画像');
      expect(container.querySelector('#open_server_api_settings_btn')).not.toBeNull();
    });

    await fireEvent.click(container.querySelector('#open_server_api_settings_btn')!);
    expect(openSpy).toHaveBeenCalledWith(
      'https://misskey.apps.test/settings/apps',
      '_blank',
      'noopener,noreferrer'
    );

    openSpy.mockRestore();
  });
});
