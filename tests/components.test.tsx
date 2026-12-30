import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@solidjs/testing-library';
import { onSettled, flush } from 'solid-js';
import PullToRefresh from 'pulltorefreshjs';
import { AppProvider } from '../src/store/appStore';
import { Header } from '../src/components/Header';
import { FooterNav } from '../src/components/FooterNav';
import { AboutView } from '../src/components/AboutView';
import { ShortcutsView } from '../src/components/ShortcutsView';
import { AnnouncementsView } from '../src/components/AnnouncementsView';
import { HoldHoverTip } from '../src/components/HoldHoverTip';
import { AccountView } from '../src/components/AccountView';
import { SettingsView } from '../src/components/SettingsView';
import { NoteView } from '../src/components/NoteView';
import { useApp } from '../src/store/appStore';
import { DialogHost } from '../src/components/DialogHost';
import { SnackbarHost } from '../src/components/SnackbarHost';
import { db, DEFAULT_USER_SETTINGS } from '../src/db/database';
import { safeSessionStorage, safeLocalStorage } from '../src/utils/storage';

describe('UI Components', () => {
  beforeEach(async () => {
    safeSessionStorage.clear();
    safeLocalStorage.clear();
    sessionStorage.clear();
    await db.open();
    await db.account.clear();
    await db.setting.clear();
    await db.setting.put({
      ...DEFAULT_USER_SETTINGS,
      id: 1,
      language: 'ja_jp',
      is_check_releasenote: '3.14.0',
    });
    await db.account.add({
      token: 'tok_test',
      name: 'テストユーザー',
      username: 'test_user',
      address: 'misskey.io',
      avatarurl: 'https://example.com/avatar.webp',
      add_mizuna_versinon: '3.10.0',
    });
  });

  describe('Header & FooterNav', () => {
    it('ヘッダーにタイトルとお知らせ・設定アイコンが表示されること', async () => {
      let currentAppView: any;
      function TestConsumer() {
        const { currentView } = useApp();
        currentAppView = currentView;
        return null;
      }

      render(() => (
        <AppProvider>
          <Header />
          <TestConsumer />
        </AppProvider>
      ));

      expect(await screen.findByText('Mizuna')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /(お知らせ|Announcements)/ })).toBeInTheDocument();

      // 初期化待機
      await new Promise((r) => setTimeout(r, 80));

      // ヘッダーに設定ボタンが存在し、クリックで設定画面へ遷移すること
      const settingsBtn = screen.getByRole('button', { name: /(設定|Settings)/ });
      expect(settingsBtn).toBeInTheDocument();
      fireEvent.click(settingsBtn);
      flush();
      expect(currentAppView()).toBe('settings');
    });

    it('ヘッダーで PullToRefresh がヘッダー要素をターゲットに初期化され、多言語メッセージが設定されること', async () => {
      const initSpy = vi.spyOn(PullToRefresh, 'init');

      const { unmount } = render(() => (
        <AppProvider>
          <Header />
        </AppProvider>
      ));

      await new Promise((r) => setTimeout(r, 60));

      expect(initSpy).toHaveBeenCalled();
      const lastCall = initSpy.mock.calls[initSpy.mock.calls.length - 1][0];
      expect(lastCall).toBeDefined();
      expect(lastCall?.instructionsPullToRefresh).toMatch(/(下に引っ張って再読み込み|Pull down to refresh)/);
      expect(lastCall?.instructionsReleaseToRefresh).toMatch(/(指を離して再読み込み|Release to reload)/);
      expect(lastCall?.instructionsRefreshing).toMatch(/(再読み込み中\.\.\.|Reloading\.\.\.)/);
      expect(lastCall?.shouldPullToRefresh?.()).toBe(true);

      const destroySpy = vi.spyOn(PullToRefresh, 'destroyAll');
      unmount();
      expect(destroySpy).toHaveBeenCalled();

      initSpy.mockRestore();
      destroySpy.mockRestore();
    });

    it('CSSでブラウザデフォルトの pull-to-refresh が無効化されていること', async () => {
      // @ts-ignore
      const fs = await import('node:fs');
      // @ts-ignore
      const path = await import('node:path');
      // @ts-ignore
      const cssPath = path.resolve(process.cwd(), 'src/styles/base.css');
      const cssContent = fs.readFileSync(cssPath, 'utf-8');

      expect(cssContent).toMatch(/overscroll-behavior-y:\s*none/);
    });

    it('フッターナビゲーションにアカウント管理ボタンと投稿履歴ボタンが存在すること', async () => {
      render(() => (
        <AppProvider>
          <FooterNav />
        </AppProvider>
      ));

      // アカウントが存在するため aria-label="アカウント管理" のボタンが描画される
      const accountBtn = await screen.findByRole('button', { name: /(アカウント管理|Accounts)/ });
      expect(accountBtn).toBeInTheDocument();

      const historyBtn = await screen.findByRole('button', { name: /(投稿履歴|History)/ });
      expect(historyBtn).toBeInTheDocument();
    });

    it('フッターナビゲーションのアクティブピルインジケーターが初期描画時に配置されること', async () => {
      const originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;
      HTMLElement.prototype.getBoundingClientRect = function () {
        return {
          width: 60,
          height: 56,
          top: 100,
          left: 100,
          bottom: 156,
          right: 160,
          x: 100,
          y: 100,
          toJSON: () => {},
        };
      };

      try {
        const { container } = render(() => (
          <AppProvider>
            <FooterNav />
          </AppProvider>
        ));

        await screen.findByRole('button', { name: /(投稿履歴|History)/ });
        await new Promise((resolve) => setTimeout(resolve, 50));

        const activePill = container.querySelector('.mizuna-dock-active-pill') as HTMLElement;
        expect(activePill).toBeInTheDocument();
        expect(activePill.style.opacity).toBe('1');
        expect(activePill.style.width).toBe('60px');
      } finally {
        HTMLElement.prototype.getBoundingClientRect = originalGetBoundingClientRect;
      }
    });

    it('メニューバーのボタンを再度押しても投稿画面に戻らず、対象の画面を維持すること', async () => {
      let currentAppView: any;
      function TestConsumer() {
        const { currentView } = useApp();
        currentAppView = currentView;
        return null;
      }

      render(() => (
        <AppProvider>
          <FooterNav />
          <TestConsumer />
        </AppProvider>
      ));

      const historyBtn = await screen.findByRole('button', { name: /(投稿履歴|History)/ });

      // 1回目のクリック: 投稿履歴画面へ遷移
      fireEvent.click(historyBtn);
      flush();
      expect(currentAppView()).toBe('history');

      // 2回目のクリック: 投稿画面（note）に戻らず history のまま維持されること
      fireEvent.click(historyBtn);
      flush();
      expect(currentAppView()).toBe('history');

      // アカウントボタンも同様
      const accountBtn = await screen.findByRole('button', { name: /(アカウント管理|Accounts)/ });
      fireEvent.click(accountBtn);
      flush();
      expect(currentAppView()).toBe('accounts');

      // 2回目のクリックでも accounts のまま維持されること
      fireEvent.click(accountBtn);
      flush();
      expect(currentAppView()).toBe('accounts');
    });

    it('メニューバーに定義されていない画面（about, shortcuts, announcements等）ではメニューバーが表示されないこと', async () => {
      function TestWrapper() {
        const { forceSetCurrentView } = useApp();
        onSettled(() => {
          forceSetCurrentView('about');
        });
        return <FooterNav />;
      }

      const { container } = render(() => (
        <AppProvider>
          <TestWrapper />
        </AppProvider>
      ));
      flush();

      expect(container.querySelector('.mizuna-floating-dock')).not.toBeInTheDocument();
    });

    it('メニューバーの横スワイプ操作で画面遷移できること（右スワイプで右の画面へ、左スワイプで左の画面へ）', async () => {
      let currentAppView: any;
      function TestConsumer() {
        const { currentView, forceSetCurrentView } = useApp();
        onSettled(() => {
          forceSetCurrentView('note');
        });
        currentAppView = currentView;
        return null;
      }

      const { container } = render(() => (
        <AppProvider>
          <FooterNav />
          <TestConsumer />
        </AppProvider>
      ));
      flush();

      await screen.findByRole('button', { name: /(投稿履歴|History)/ });
      const dock = container.querySelector('.mizuna-floating-dock') as HTMLElement;
      expect(dock).toBeInTheDocument();

      // 初期状態は note (投稿画面)
      expect(currentAppView()).toBe('note');

      // 右スワイプ (note -> history: 右にある投稿履歴画面へ): startX: 100 -> moveX: 160 (dx: +60)
      fireEvent(dock, new PointerEvent('pointerdown', { bubbles: true, clientX: 100, clientY: 100, button: 0 }));
      fireEvent(dock, new PointerEvent('pointermove', { bubbles: true, clientX: 160, clientY: 100 }));
      fireEvent(dock, new PointerEvent('pointerup', { bubbles: true, clientX: 160, clientY: 100 }));
      flush();

      expect(currentAppView()).toBe('history');

      // 左スワイプ (history -> note: 左にある投稿画面へ): startX: 200 -> moveX: 140 (dx: -60)
      fireEvent(dock, new PointerEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 100, button: 0 }));
      fireEvent(dock, new PointerEvent('pointermove', { bubbles: true, clientX: 140, clientY: 100 }));
      fireEvent(dock, new PointerEvent('pointerup', { bubbles: true, clientX: 140, clientY: 100 }));
      flush();

      expect(currentAppView()).toBe('note');

      // 再度左スワイプ (note -> accounts: 左にあるアカウント管理画面へ): startX: 200 -> moveX: 140 (dx: -60)
      fireEvent(dock, new PointerEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 100, button: 0 }));
      fireEvent(dock, new PointerEvent('pointermove', { bubbles: true, clientX: 140, clientY: 100 }));
      fireEvent(dock, new PointerEvent('pointerup', { bubbles: true, clientX: 140, clientY: 100 }));
      flush();

      expect(currentAppView()).toBe('accounts');
    });

    it('メニューバーをアカウント一覧から投稿履歴まで大きくスワイプして直接遷移できること（大スワイプ対応）', async () => {
      let currentAppView: any;
      function TestConsumer() {
        const { currentView, forceSetCurrentView } = useApp();
        onSettled(() => {
          forceSetCurrentView('accounts');
        });
        currentAppView = currentView;
        return null;
      }

      const { container } = render(() => (
        <AppProvider>
          <FooterNav />
          <TestConsumer />
        </AppProvider>
      ));
      flush();

      await screen.findByRole('button', { name: /(投稿履歴|History)/ });
      const dock = container.querySelector('.mizuna-floating-dock') as HTMLElement;
      expect(dock).toBeInTheDocument();

      // 初期状態は accounts (アカウント管理画面)
      expect(currentAppView()).toBe('accounts');

      // accounts から history へ大きく右スワイプ (dx: +140) -> 投稿画面で止まらず投稿履歴まで直接移動
      fireEvent(dock, new PointerEvent('pointerdown', { bubbles: true, clientX: 50, clientY: 100, button: 0 }));
      fireEvent(dock, new PointerEvent('pointermove', { bubbles: true, clientX: 190, clientY: 100 }));
      fireEvent(dock, new PointerEvent('pointerup', { bubbles: true, clientX: 190, clientY: 100 }));
      flush();

      expect(currentAppView()).toBe('history');

      // history から accounts へ大きく左スワイプ (dx: -140) -> 投稿画面で止まらずアカウント一覧まで直接移動
      fireEvent(dock, new PointerEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 100, button: 0 }));
      fireEvent(dock, new PointerEvent('pointermove', { bubbles: true, clientX: 60, clientY: 100 }));
      fireEvent(dock, new PointerEvent('pointerup', { bubbles: true, clientX: 60, clientY: 100 }));
      flush();

      expect(currentAppView()).toBe('accounts');
    });

    it('投稿画面（中央タブ）から外側へ大きくスワイプした際にも両端の画面で正しく停止・バウンドすること', async () => {
      let currentAppView: any;
      let forceSetView: any;
      function TestConsumer() {
        const { currentView, forceSetCurrentView } = useApp();
        onSettled(() => {
          forceSetCurrentView('note');
        });
        currentAppView = currentView;
        forceSetView = forceSetCurrentView;
        return null;
      }

      const { container } = render(() => (
        <AppProvider>
          <FooterNav />
          <TestConsumer />
        </AppProvider>
      ));
      flush();

      await screen.findByRole('button', { name: /(投稿履歴|History)/ });
      const dock = container.querySelector('.mizuna-floating-dock') as HTMLElement;
      expect(dock).toBeInTheDocument();

      expect(currentAppView()).toBe('note');

      // note から右へ大きくスワイプ (dx: +200) -> 右端（history）でバウンドして history に着地
      fireEvent(dock, new PointerEvent('pointerdown', { bubbles: true, clientX: 100, clientY: 100, button: 0 }));
      fireEvent(dock, new PointerEvent('pointermove', { bubbles: true, clientX: 300, clientY: 100 }));
      fireEvent(dock, new PointerEvent('pointerup', { bubbles: true, clientX: 300, clientY: 100 }));
      flush();

      expect(currentAppView()).toBe('history');

      // 再度 note に戻す
      forceSetView('note');
      flush();
      expect(currentAppView()).toBe('note');

      // note から左へ大きくスワイプ (dx: -200) -> 左端（accounts）でバウンドして accounts に着地
      fireEvent(dock, new PointerEvent('pointerdown', { bubbles: true, clientX: 250, clientY: 100, button: 0 }));
      fireEvent(dock, new PointerEvent('pointermove', { bubbles: true, clientX: 50, clientY: 100 }));
      fireEvent(dock, new PointerEvent('pointerup', { bubbles: true, clientX: 50, clientY: 100 }));
      flush();

      expect(currentAppView()).toBe('accounts');

      // 左端（accounts）で外側に引っ張ったあと、離す直前に内側へ少し戻っても隣のドライブへ誤遷移しないこと
      vi.useFakeTimers();
      fireEvent(dock, new PointerEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 100, button: 0 }));
      vi.advanceTimersByTime(30);
      fireEvent(dock, new PointerEvent('pointermove', { bubbles: true, clientX: 150, clientY: 100 }));
      vi.advanceTimersByTime(20);
      fireEvent(dock, new PointerEvent('pointermove', { bubbles: true, clientX: 190, clientY: 100 }));
      fireEvent(dock, new PointerEvent('pointerup', { bubbles: true, clientX: 190, clientY: 100 }));
      flush();
      vi.useRealTimers();

      expect(currentAppView()).toBe('accounts');

      // 左端（accounts）から右端（history）まで思いっきり引っ張ったら、右端から2番目ではなく右端（history）に着地すること
      fireEvent(dock, new PointerEvent('pointerdown', { bubbles: true, clientX: 50, clientY: 100, button: 0 }));
      fireEvent(dock, new PointerEvent('pointermove', { bubbles: true, clientX: 250, clientY: 100 }));
      fireEvent(dock, new PointerEvent('pointerup', { bubbles: true, clientX: 250, clientY: 100 }));
      flush();

      expect(currentAppView()).toBe('history');

      // 右端（history）から左端（accounts）まで思いっきり引っ張ったら、左端から2番目ではなく左端（accounts）に着地すること
      fireEvent(dock, new PointerEvent('pointerdown', { bubbles: true, clientX: 250, clientY: 100, button: 0 }));
      fireEvent(dock, new PointerEvent('pointermove', { bubbles: true, clientX: 50, clientY: 100 }));
      fireEvent(dock, new PointerEvent('pointerup', { bubbles: true, clientX: 50, clientY: 100 }));
      flush();

      expect(currentAppView()).toBe('accounts');
    });
  });

  describe('AnnouncementsView', () => {
    it('お知らせ一覧のヘッダーと戻るボタンが表示されること', () => {
      render(() => (
        <AppProvider>
          <AnnouncementsView />
        </AppProvider>
      ));

      expect(screen.getByText(/(お知らせ|Announcements)/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /(もどる|Back)/i })).toBeInTheDocument();
    });
  });

  describe('AboutView', () => {
    it('AboutView にバージョン番号とクレジット、最新バージョンの確認ボタンが表示されること', () => {
      render(() => (
        <AppProvider>
          <AboutView />
        </AppProvider>
      ));

      expect(screen.getByText('Mizunaについて')).toBeInTheDocument();
      expect(screen.getByText('Licenses & Brand Assets')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /(更新を確認|Check)/i })).toBeInTheDocument();
    });

    it('AboutView の更新確認ボタンを押したとき、トーストを出さずにボタン内が「最新です」に切り替わること', async () => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = vi.fn().mockImplementation(async (url: string | URL | Request) => {
        const urlStr = typeof url === 'string' ? url : url.toString();
        if (urlStr.includes('version.json')) {
          return {
            ok: true,
            json: async () => ({ version: '3.14.0' }),
          } as Response;
        }
        return originalFetch(url);
      });

      render(() => (
        <AppProvider>
          <AboutView />
        </AppProvider>
      ));

      const checkBtn = screen.getByRole('button', { name: /(更新を確認|Check)/i });
      // 確認前は「最新です」になっていないこと
      expect(screen.queryByText(/(最新です|Up to date)/i)).not.toBeInTheDocument();

      fireEvent.click(checkBtn);

      // トースト「アップデートを確認中...」は表示されないこと
      expect(screen.queryByText('アップデートを確認中...')).not.toBeInTheDocument();

      // ボタン内が「最新です」に変わること
      const upToDateBtn = await screen.findByRole('button', { name: /(最新です|Up to date)/i });
      expect(upToDateBtn).toBeInTheDocument();
      expect(document.querySelector('.mizuna-check-icon')).toBeInTheDocument();

      // トースト「最新のバージョンを使用しています」も表示されないこと
      expect(screen.queryByText(/最新のバージョンを使用しています/)).not.toBeInTheDocument();

      globalThis.fetch = originalFetch;
    });
  });

  describe('ShortcutsView', () => {
    it('ショートカット一覧が表示されること', () => {
      render(() => (
        <AppProvider>
          <ShortcutsView />
        </AppProvider>
      ));

      expect(screen.getByText('ショートカット')).toBeInTheDocument();
      expect(screen.getByText('ノートを送信')).toBeInTheDocument();
    });
  });

  describe('HoldHoverTip', () => {
    it('子要素を正しくレンダリングし、ホバーでツールチップを描画すること', async () => {
      const { container } = render(() => (
        <HoldHoverTip label="テストチップ" sublabel="サブラベル" hoverDelayMs={0}>
          <button type="button">ホバー対象</button>
        </HoldHoverTip>
      ));

      const btn = screen.getByRole('button', { name: 'ホバー対象' });
      expect(btn).toBeInTheDocument();

      fireEvent.mouseEnter(container.firstElementChild!);
      expect(await screen.findByText('テストチップ')).toBeInTheDocument();
      expect(await screen.findByText('サブラベル')).toBeInTheDocument();
    });
  });

  describe('DialogHost & SnackbarHost', () => {
    it('クラッシュせずにマウントされること', () => {
      const { container } = render(() => (
        <AppProvider>
          <DialogHost />
          <SnackbarHost />
        </AppProvider>
      ));

      expect(container).toBeDefined();
    });
  });

  describe('SettingsView', () => {
    it('言語設定がプルダウンメニュー（select）として描画され、言語を切り替えられること', async () => {
      render(() => (
        <AppProvider>
          <SettingsView />
        </AppProvider>
      ));

      fireEvent.click(await screen.findByRole('button', { name: /外観・言語/ }));
      flush();
      const select = (await screen.findByRole('combobox', { name: /(表示言語|Display Language)/ })) as HTMLSelectElement;
      expect(select).toBeInTheDocument();
      expect(select.tagName.toLowerCase()).toBe('select');

      const options = select.querySelectorAll('option');
      expect(options.length).toBeGreaterThanOrEqual(2);

      fireEvent.change(select, { target: { value: 'ja_jp' } });
      expect(select.value).toBe('ja_jp');

      fireEvent.change(select, { target: { value: 'en_us' } });
      expect(select.value).toBe('en_us');
    });

    it('表示サイズ（通常 / 大 / 中 / 小 / シンプル）を切り替えられること', async () => {
      render(() => (
        <AppProvider>
          <SettingsView />
        </AppProvider>
      ));

      fireEvent.click(await screen.findByRole('button', { name: /外観・言語/ }));
      flush();
      const normalBtn = await screen.findByRole('button', { name: /(通常|Normal|標準|Standard)/ });
      const largeBtn = await screen.findByRole('button', { name: /(大|Large)/ });
      const mediumBtn = await screen.findByRole('button', { name: /(中|Medium)/ });
      const smallBtn = await screen.findByRole('button', { name: /(小|Small)/ });
      const simpleBtn = await screen.findByRole('button', { name: /(シンプル|Simple)/ });

      expect(normalBtn).toBeInTheDocument();
      expect(largeBtn).toBeInTheDocument();
      expect(mediumBtn).toBeInTheDocument();
      expect(smallBtn).toBeInTheDocument();
      expect(simpleBtn).toBeInTheDocument();

      // 初期状態は通常モードがアクティブ
      expect(normalBtn.classList.contains('is-active')).toBe(true);
      expect(largeBtn.classList.contains('is-active')).toBe(false);

      // 大サイズに切り替え
      fireEvent.click(largeBtn);
      let updated = await db.setting.get(1);
      expect(updated?.ui_mode).toBe(3);

      // シンプルモードに切り替え
      fireEvent.click(simpleBtn);
      updated = await db.setting.get(1);
      expect(updated?.ui_mode).toBe(2);
    });

    it('カスタムCSSのテキストエリアに入力し、保存・クリアできること', async () => {
      render(() => (
        <AppProvider>
          <SettingsView />
        </AppProvider>
      ));

      fireEvent.click(await screen.findByRole('button', { name: /データ・CSS/ }));
      flush();
      const textarea = (await screen.findByRole('textbox', {
        name: /(カスタムCSS|Custom CSS)/,
      })) as HTMLTextAreaElement;
      expect(textarea).toBeInTheDocument();

      // CSS を入力
      fireEvent.input(textarea, { target: { value: 'body { background: #123; }' } });
      flush();
      expect(textarea.value).toBe('body { background: #123; }');

      // 保存ボタンをクリック
      const saveBtn = screen.getByRole('button', { name: /(適用して保存|Save & Apply)/ });
      expect(saveBtn).toBeInTheDocument();
      fireEvent.click(saveBtn);
      flush();

      // スタイル要素が DOM に反映されていること
      const styleEl = document.getElementById('mizuna-user-custom-css');
      expect(styleEl).not.toBeNull();
      expect(styleEl?.textContent).toContain('body { background: #123; }');

      // クリアボタンをクリック
      const clearBtn = screen.getByRole('button', { name: /(クリア|Clear)/ });
      fireEvent.click(clearBtn);
      flush();
      expect(textarea.value).toBe('');
      expect(styleEl?.textContent).toBe('');
    });

    it('設定の検索ボックスに入力すると項目がリアルタイムに絞り込まれ、該当なし時はクリアボタンが表示されること', async () => {
      render(() => (
        <AppProvider>
          <SettingsView />
        </AppProvider>
      ));

      const searchInput = (await screen.findByRole('textbox', {
        name: /(設定を検索|Search settings)/,
      })) as HTMLInputElement;
      expect(searchInput).toBeInTheDocument();

      // 初期状態ではカテゴリメニューが表示されている
      expect(document.getElementById('settings_menu_btn_post')).toBeInTheDocument();
      expect(document.getElementById('settings_menu_btn_data')).toBeInTheDocument();

      // 「透かし」で絞り込み
      fireEvent.input(searchInput, { target: { value: '透かし' } });
      flush();
      expect(screen.getAllByText(/(画像透かし|Watermark)/).length).toBeGreaterThan(0);
      // カスタムCSSグループは非表示になる
      expect(screen.queryAllByText(/(カスタムCSS|Custom CSS)/).length).toBe(0);

      // 一致しないキーワードを入力
      fireEvent.input(searchInput, { target: { value: 'nonexistent_setting_query_12345' } });
      flush();
      // 空状態メッセージと検索クリアボタンが表示される
      expect(await screen.findByText(/(一致する設定が見つかりません|No matching settings found)/)).toBeInTheDocument();
      const clearButtons = screen.getAllByRole('button', { name: /(検索をクリア|Clear search)/i });
      expect(clearButtons.length).toBeGreaterThan(0);

      // クリアボタンをクリックしてリセット（カテゴリメニューに戻る）
      fireEvent.click(clearButtons[0]);
      flush();
      expect(searchInput.value).toBe('');
      expect(document.getElementById('settings_menu_btn_post')).toBeInTheDocument();
      expect(document.getElementById('settings_menu_btn_data')).toBeInTheDocument();
    });

    it('設定データのエクスポートおよびインポートUIが表示されること', async () => {
      render(() => (
        <AppProvider>
          <SettingsView />
        </AppProvider>
      ));

      fireEvent.click(await screen.findByRole('button', { name: /データ・CSS/ }));
      flush();

      expect(screen.getByText(/(設定データのエクスポート|Export Settings Data)/)).toBeInTheDocument();
      expect(screen.getByText(/(設定データのインポート|Import Settings Data)/)).toBeInTheDocument();

      const exportButtons = screen.getAllByRole('button', {
        name: /(エクスポート|Export)/i,
      });
      expect(exportButtons.length).toBeGreaterThanOrEqual(2);
      expect(document.querySelector('.export_settings_data')).toBeInTheDocument();
      expect(document.querySelector('.import_settings_data')).toBeInTheDocument();
      expect(screen.getByText('アカウントデータのインポート')).toBeInTheDocument();
      expect(document.querySelector('.import_account_data')).toBeInTheDocument();
      expect(document.getElementById('import_account_input')).toBeInTheDocument();
    });

    it('キャッシュクリアが独立した「その他」グループに表示されること（最新バージョンの確認はAboutViewに配置）', async () => {
      render(() => (
        <AppProvider>
          <SettingsView />
        </AppProvider>
      ));

      fireEvent.click(await screen.findByRole('button', { name: /データ・CSS/ }));
      flush();

      expect(screen.getByText(/(その他|Other)/)).toBeInTheDocument();
      expect(screen.getByText(/(アプリのキャッシュクリア|Clear App Cache)/)).toBeInTheDocument();
      expect(screen.queryByText(/(最新バージョンの確認|Check for Updates)/)).not.toBeInTheDocument();
    });

    it('カテゴリタブでの絞り込みとセクションの折りたたみ・展開ができること', async () => {
      render(() => (
        <AppProvider>
          <SettingsView />
        </AppProvider>
      ));

      // カテゴリ「Misskey 専用」を選択するとMisskey専用設定のみ表示される
      const misskeyMenu = document.getElementById('settings_menu_btn_misskey') as HTMLButtonElement;
      fireEvent.click(misskeyMenu);
      flush();
      expect(screen.getByText('Misskey専用設定')).toBeInTheDocument();
      expect(document.getElementById('visibility_public')).toBeInTheDocument();
      expect(document.getElementById('default_federation_true')).toBeInTheDocument();
      expect(document.getElementById('is_enable_custom_emoji_true')).toBeInTheDocument();
      expect(screen.queryByText(/(投稿のデフォルト設定|Default Post Settings)/)).not.toBeInTheDocument();

      // 戻るボタンでメニューへ戻り、「外観・言語」を選択できる
      const backBtn = document.getElementById('settings_back_to_menu_btn') as HTMLButtonElement;
      fireEvent.click(backBtn);
      flush();
      const appearanceMenu = document.getElementById('settings_menu_btn_appearance') as HTMLButtonElement;
      fireEvent.click(appearanceMenu);
      flush();
      expect(screen.queryByText(/(投稿のデフォルト設定|Default Post Settings)/)).not.toBeInTheDocument();
      expect(screen.getByText(/(表示言語|Display Language)/)).toBeInTheDocument();

      // 検索入力時はカテゴリを超えてヒットする
      const searchInput = screen.getByRole('textbox', { name: /(設定を検索|Search settings)/ });
      fireEvent.input(searchInput, { target: { value: '透かし' } });
      flush();
      expect(screen.getAllByText(/(画像透かし|Watermark)/).length).toBeGreaterThan(0);

      // 検索をクリアすると元のカテゴリ（外観・言語）に戻り、戻るボタンでメニューへ戻れること
      fireEvent.input(searchInput, { target: { value: '' } });
      flush();
      expect(screen.getByText(/(表示言語|Display Language)/)).toBeInTheDocument();

      const backToMenuBtn = document.getElementById('settings_back_to_menu_btn') as HTMLButtonElement;
      fireEvent.click(backToMenuBtn);
      flush();
      expect(document.getElementById('settings_menu_btn_post')).toBeInTheDocument();
      expect(document.getElementById('settings_menu_btn_appearance')).toBeInTheDocument();
    });
  });

  describe('AccountView', () => {
    it('アカウントが2件以上ある場合に並べ替えモードを起動でき、完了ボタンで終了できること', async () => {
      // 2つ目のアカウントを追加
      await db.account.add({
        token: 'tok_test_2',
        name: '第2アカウント',
        username: 'test_user_2',
        address: 'misskey.design',
        avatarurl: 'https://example.com/avatar2.webp',
        add_mizuna_versinon: '3.11.0',
      });

      render(() => (
        <AppProvider>
          <AccountView />
        </AppProvider>
      ));

      // 最初のアカウントカードを確認
      const cardsBefore = await screen.findAllByText(/(テストユーザー|第2アカウント)/);
      expect(cardsBefore.length).toBeGreaterThanOrEqual(2);

      // 並べ替えボタンをクリック
      const reorderBtn = await screen.findByRole('button', { name: /(並べ替え|swap_vert)/ });
      expect(reorderBtn).toBeInTheDocument();
      fireEvent.click(reorderBtn);
      flush();

      // ドラッグハンドルが表示されること
      const dragHandles = screen.getAllByTitle('ドラッグして並べ替え');
      expect(dragHandles.length).toBeGreaterThanOrEqual(2);

      // 完了ボタンはヘッダーに1つだけ存在すること
      const completeBtns = screen.getAllByRole('button', { name: /(完了|check)/ });
      expect(completeBtns.length).toBe(1);

      // 完了ボタンをクリックして終了
      fireEvent.click(completeBtns[0]);
      flush();
      expect(screen.queryByTitle('ドラッグして並べ替え')).not.toBeInTheDocument();
    });

    it('3.5.0未満のアカウントに「画像非対応」バッジが表示され、タップ時に不足権限ダイアログが表示されること', async () => {
      // 3.5.0未満の古いアカウントを追加
      await db.account.add({
        token: 'tok_old_user',
        name: '旧バージョンユーザー',
        username: 'old_user',
        address: 'misskey.io',
        avatarurl: 'https://example.com/avatar_old.webp',
        add_mizuna_versinon: '3.4.0',
      });

      render(() => (
        <AppProvider>
          <AccountView />
          <DialogHost />
        </AppProvider>
      ));

      // 機能制限アイコンボタンが存在すること
      const warningBadges = await screen.findAllByRole('button', { name: /利用できない機能を確認/i });
      expect(warningBadges.length).toBeGreaterThanOrEqual(1);

      // 追加した 3.4.0 アカウントのボタンをクリック
      fireEvent.click(warningBadges[warningBadges.length - 1]);

      // モーダルダイアログが開き、不足権限として write:drive が表示されること
      expect(await screen.findByText('アカウント権限の確認')).toBeInTheDocument();
      expect(screen.getByText(/write:drive/)).toBeInTheDocument();
      expect(screen.getByText(/画像・動画の添付（ドライブへのアップロード）/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '再認証する' })).toBeInTheDocument();
    });

    it('4.0.0未満のアカウントに「制限あり」ボタンが表示され、タップ時に不足権限・利用できない機能ダイアログが表示されること', async () => {
      // 3.15.0のアカウント（write:drive はあるが read:notes はない）を追加
      await db.account.add({
        token: 'tok_v315',
        name: '3.15.0ユーザー',
        username: 'user_v315',
        address: 'misskey.io',
        avatarurl: 'https://example.com/avatar_v315.webp',
        add_mizuna_versinon: '3.15.0',
      });

      render(() => (
        <AppProvider>
          <AccountView />
          <DialogHost />
        </AppProvider>
      ));

      // 制限ありボタンが存在すること
      const limitBadges = await screen.findAllByRole('button', { name: /利用できない機能を確認/i });
      expect(limitBadges.length).toBeGreaterThanOrEqual(1);

      // ボタンをクリック
      fireEvent.click(limitBadges[0]);

      // モーダルダイアログが開き、不足権限として read:notes, read:notifications, read:channels が表示されること
      expect(await screen.findByText('アカウント権限の確認')).toBeInTheDocument();
      expect(screen.getByText(/read:notes/)).toBeInTheDocument();
      expect(screen.getByText(/投稿履歴・リプライの閲覧/)).toBeInTheDocument();
      expect(screen.getByText(/read:notifications/)).toBeInTheDocument();
      expect(screen.getByText(/メンション一覧の取得/)).toBeInTheDocument();
      expect(screen.getByText(/read:channels/)).toBeInTheDocument();
      expect(screen.getByText(/チャンネル一覧の取得・チャンネル投稿/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '再認証する' })).toBeInTheDocument();
    });
  });

  describe('NoteView - 画像プレビューと圧縮表示のリアルタイム更新', () => {
    it('プレビューモーダルを開いた後、WebP圧縮完了時にリアルタイムで表示が更新されること', async () => {
      function TestWrapper() {
        const { addAttachedFiles } = useApp();

        return (
          <>
            <button
              data-testid="add-file-btn"
              onClick={() => {
                const fakeFile = new File(['test-image-content-bytes'], 'test.png', {
                  type: 'image/png',
                });
                addAttachedFiles([fakeFile]);
              }}
            >
              Add
            </button>
            <NoteView />
          </>
        );
      }

      render(() => (
        <AppProvider>
          <TestWrapper />
        </AppProvider>
      ));

      // 画像を追加
      const addBtn = screen.getByTestId('add-file-btn');
      fireEvent.click(addBtn);

      // サムネイルが表示されるのを待つ
      const thumb = await screen.findByAltText('test.png');
      expect(thumb).toBeInTheDocument();

      // サムネイルの親要素（.mizuna-media-item）をクリックしてプレビューを開く
      const mediaItem = thumb.closest('.mizuna-media-item');
      expect(mediaItem).not.toBeNull();
      fireEvent.click(mediaItem!);

      // プレビューモーダル（ライトボックス）が開く
      const modalImg = await screen.findByDisplayValue ? document.getElementById('modalImage') : document.getElementById('modalImage');
      expect(document.getElementById('imageModal')).toBeInTheDocument();

      // 圧縮完了時に、リアルタイムで "KB (WebP)" と削減率が表示されること
      const webpMeta = await screen.findByText(/KB \(WebP\)/, {}, { timeout: 3000 });
      expect(webpMeta).toBeInTheDocument();
      expect(screen.queryByText('WebP圧縮中...')).not.toBeInTheDocument();
    });

    it('加工済み画像の場合、プレビューモーダルに「加工をリセット」が表示され元画像に戻せること', async () => {
      let appHook: ReturnType<typeof useApp> | null = null;
      function TestWrapper() {
        appHook = useApp();
        return (
          <>
            <button
              data-testid="add-file-btn"
              onClick={() => {
                const fakeFile = new File(['test-bytes'], 'edit_test.png', {
                  type: 'image/png',
                });
                appHook?.addAttachedFiles([fakeFile]);
              }}
            >
              Add
            </button>
            <NoteView />
          </>
        );
      }

      render(() => (
        <AppProvider>
          <TestWrapper />
        </AppProvider>
      ));

      // 画像を追加
      fireEvent.click(screen.getByTestId('add-file-btn'));
      const thumb = await screen.findByAltText('edit_test.png');
      expect(thumb).toBeInTheDocument();

      // 手動で editState と加工済みファイルを設定
      const imgItem = appHook!.attachedImages()[0];
      const editedFile = new File(['edited-bytes'], 'edited.webp', { type: 'image/webp' });
      appHook!.updateAttachedImage(imgItem.id, editedFile, {
        rotation: 90,
        flipX: false,
        brightness: 100,
        contrast: 100,
        saturation: 100,
        aspectRatio: 'free',
        cropBox: null,
        mosaics: [],
        watermarkEnabled: false,
        watermarkText: '',
        watermarkPattern: 'diagonal',
        watermarkOpacity: 22,
        watermarkScale: 100,
        signatureEnabled: false,
        signatureText: '',
        signaturePosition: 'bottom-right',
        signatureOpacity: 85,
        signatureScale: 100,
      });

      // 最新のサムネイル要素を再取得してクリック
      const updatedThumb = await screen.findByAltText('edited.webp');
      const mediaItem = updatedThumb.closest('.mizuna-media-item');
      expect(mediaItem).not.toBeNull();
      fireEvent.click(mediaItem!);

      // 「加工をリセット」ボタンが表示されていること
      const resetBtn = await screen.findByRole('button', { name: /(加工をリセット|元画像に戻す)/ });
      expect(resetBtn).toBeInTheDocument();

      // リセットをクリック
      fireEvent.click(resetBtn);
      flush();

      // リセット後は editState が消え、「加工をリセット」ボタンも消えること
      expect(screen.queryByRole('button', { name: /(加工をリセット|元画像に戻す)/ })).not.toBeInTheDocument();
      expect(appHook!.attachedImages()[0].editState).toBeUndefined();
    });

    it('添付画像の左上にある編集ボタンをクリックしたときに画像加工モーダルが開くこと', async () => {
      let appHook: ReturnType<typeof useApp> | null = null;
      function TestWrapper() {
        appHook = useApp();
        return (
          <>
            <button
              data-testid="add-file-btn"
              onClick={() => {
                const fakeFile = new File(['test-bytes'], 'editor_open_test.png', {
                  type: 'image/png',
                });
                appHook?.addAttachedFiles([fakeFile]);
              }}
            >
              Add
            </button>
            <NoteView />
          </>
        );
      }

      render(() => (
        <AppProvider>
          <TestWrapper />
        </AppProvider>
      ));

      fireEvent.click(screen.getByTestId('add-file-btn'));
      const thumb = await screen.findByAltText('editor_open_test.png');
      expect(thumb).toBeInTheDocument();

      const editBtn = screen.getByRole('button', { name: /(画像を編集|Edit image)/i });
      expect(editBtn).toBeInTheDocument();
      fireEvent.click(editBtn);

      // BlossomsArchive Tools 連携モーダルが開き、戻るボタンとツール切り替えバーが表示されること
      const backBtn = await screen.findByRole('button', { name: /(戻る|Back)/i });
      expect(backBtn).toBeInTheDocument();
      expect(document.querySelector('.mizuna-tools-overlay')).toBeInTheDocument();
      expect(document.querySelector('.mizuna-tools-preset-bar')).toBeInTheDocument();
      expect(document.querySelector('.mizuna-tools-iframe')).toBeInTheDocument();
    });

    it('サムネイルのドラッグ＆ドロップで画像の並べ替えができ、プレビューモーダルで左右ナビゲーションボタンで別画像を閲覧できること', async () => {
      let appHook: ReturnType<typeof useApp> | null = null;
      function MultiImageTestWrapper() {
        appHook = useApp();
        return (
          <>
            <button
              data-testid="add-multi-files-btn"
              onClick={() => {
                const fileA = new File(['a'], 'image_a.png', { type: 'image/png' });
                const fileB = new File(['b'], 'image_b.png', { type: 'image/png' });
                appHook?.addAttachedFiles([fileA, fileB]);
              }}
            >
              Add Multi
            </button>
            <NoteView />
          </>
        );
      }

      render(() => (
        <AppProvider>
          <MultiImageTestWrapper />
        </AppProvider>
      ));

      fireEvent.click(screen.getByTestId('add-multi-files-btn'));
      await screen.findByAltText('image_a.png');
      await screen.findByAltText('image_b.png');
      // 非同期のWebP圧縮等完了後のDOM要素を取得
      await new Promise((r) => setTimeout(r, 100));
      const thumbA = screen.getByAltText('image_a.png');
      const thumbB = screen.getByAltText('image_b.png');
      expect(thumbA).toBeInTheDocument();
      expect(thumbB).toBeInTheDocument();

      // サムネイル上の番号バッジや移動ボタンは存在しないこと
      expect(screen.queryByTitle('画像 1')).not.toBeInTheDocument();
      expect(screen.queryByTitle('次へ移動')).not.toBeInTheDocument();
      expect(screen.queryByTitle('前へ移動')).not.toBeInTheDocument();

      // 1枚目（image_a）の要素を2枚目（image_b）の位置へドラッグ＆ドロップして並べ替え
      const itemA = thumbA.closest('.mizuna-media-item')!;
      const itemB = thumbB.closest('.mizuna-media-item')!;

      const dragData: Record<string, string> = {};
      const dataTransfer = {
        setData: (k: string, v: string) => { dragData[k] = v; },
        getData: (k: string) => dragData[k] || '',
        effectAllowed: 'move',
        dropEffect: 'move',
      };

      fireEvent.dragStart(itemA, { dataTransfer });
      fireEvent.dragOver(itemB, { dataTransfer });
      fireEvent.drop(itemB, { dataTransfer });
      flush();

      // 順序が image_b, image_a に入れ替わっていること
      const currentImages = appHook!.attachedImages();
      expect(currentImages[0].name).toBe('image_b.png');
      expect(currentImages[1].name).toBe('image_a.png');

      // サムネイル並べ替えによってフォーム全体にドラッグオーバー枠線（.is-dragging）が付着していないこと
      expect(document.querySelector('.mizuna-studio-composer.is-dragging')).not.toBeInTheDocument();

      // ドラッグ完了後のクールダウンを待機し、入れ替え後の1枚目（image_b）をクリックして拡大プレビューを開く
      await new Promise((r) => setTimeout(r, 200));
      const updatedThumbB = screen.getByAltText('image_b.png');
      fireEvent.click(updatedThumbB.closest('.mizuna-media-item')!);
      flush();
      expect(document.getElementById('imageModal')).toBeInTheDocument();
      expect(document.getElementById('modalImage')?.getAttribute('data-name')).toBe('image_b.png');

      // プレビューモーダル下部に並べ替えボタン（前へ/次へ）は存在しないこと
      expect(screen.queryByTitle('画像を左へ並べ替え')).not.toBeInTheDocument();
      expect(screen.queryByTitle('画像を右へ並べ替え')).not.toBeInTheDocument();

      // プレビューモーダル内の左右ナビゲーションボタンで次の画像へ切り替える
      const nextModalBtn = screen.getByTitle(/次の画像/i);
      expect(nextModalBtn).toBeInTheDocument();
      fireEvent.click(nextModalBtn);
      flush();

      // プレビュー表示が image_a.png に切り替わること
      expect(document.getElementById('modalImage')?.getAttribute('data-name')).toBe('image_a.png');

      // 前の画像ボタンで戻る
      const prevModalBtn = screen.getByTitle(/前の画像/i);
      expect(prevModalBtn).toBeInTheDocument();
      fireEvent.click(prevModalBtn);
      flush();
      expect(document.getElementById('modalImage')?.getAttribute('data-name')).toBe('image_b.png');

      // スワイプ操作によるダイレクト追従と画像切り替えの検証
      const lightboxModal = document.getElementById('imageModal')!;

      // 左へドラッグ（指の移動 dx = -80px）
      fireEvent.touchStart(lightboxModal, {
        touches: [{ clientX: 200, clientY: 100 }],
      });
      fireEvent.touchMove(lightboxModal, {
        touches: [{ clientX: 120, clientY: 100 }],
      });
      flush();

      // カルーセルトラックが指の移動にダイレクト追従して transform がリアルタイム更新されること
      const track = document.querySelector('.mizuna-lightbox-track') as HTMLElement;
      expect(track.style.transform).toMatch(/-\s*80px/);

      // 指を離すとスムーズに次の画像へ切り替わること
      fireEvent.touchEnd(lightboxModal);
      await vi.waitFor(() => {
        expect(document.getElementById('modalImage')?.getAttribute('data-name')).toBe('image_a.png');
      });
    });

    it('3.5.0未満の古いアカウントがアクティブな場合、画像選択ボタンが無効化 (disabled) されること', async () => {
      // 既存アカウント（3.10.0）をクリアして、3.4.0のアカウントを設定
      await db.account.clear();
      await db.account.add({
        id: 1,
        token: 'tok_old',
        name: '旧アカウント',
        username: 'old',
        address: 'misskey.io',
        avatarurl: '',
        add_mizuna_versinon: '3.4.0',
      });

      render(() => (
        <AppProvider>
          <NoteView />
        </AppProvider>
      ));

      const selectPicBtn = await screen.findByRole('button', { name: /(画像添付非対応|写真|画像)/i });
      expect(selectPicBtn).toBeDisabled();
      expect(selectPicBtn).toHaveClass('is-disabled');
    });

    it('MFMツールバーからタグを挿入でき、リアルタイムプレビューをトグルして入力しながら確認できること', async () => {
      render(() => (
        <AppProvider>
          <NoteView />
        </AppProvider>
      ));

      // MFM ツールバーが存在すること
      expect(screen.getByRole('toolbar', { name: 'MFM Insertion Toolbar' })).toBeInTheDocument();

      // 揺らすボタンをクリック
      const shakeBtn = screen.getByRole('button', { name: /(揺らす|Shake)/i });
      fireEvent.click(shakeBtn);
      flush();

      const textarea = screen.getByPlaceholderText(/(いまどうしてる？|What's happening)/i) as HTMLTextAreaElement;
      expect(textarea.value).toContain('$[shake text]');

      // プレビュートグルボタンをクリック
      const previewBtn = screen.getByRole('button', { name: /(プレビュー|Preview)/i });
      fireEvent.click(previewBtn);
      flush();

      // プレビューエリアが表示され、テキストエリアも同時に表示されていること（入力しながら確認可能）
      expect(document.querySelector('.mizuna-preview-area')).toBeInTheDocument();
      expect(document.querySelector('.mizuna-main-textarea')).toBeInTheDocument();
      expect(document.querySelector('.mfm-shake')).toBeInTheDocument();
      expect(document.querySelector('.mfm-shake')?.textContent).toBe('text');

      // プレビュー表示中に入力内容を変更すると、プレビューがリアルタイム更新されること
      fireEvent.input(textarea, { target: { value: '$[shake リアルタイム更新]' } });
      flush();
      expect(document.querySelector('.mfm-shake')?.textContent).toBe('リアルタイム更新');

      // from Mizuna トグルを有効にした場合、本文プレビュー要素内に (from Mizuna) が含まれること
      const endMizunaBtn = document.getElementById('note_end_mizuna_checkbox') as HTMLButtonElement;
      fireEvent.click(endMizunaBtn);
      flush();
      expect(document.querySelector('.mizuna-preview-content')?.textContent).toContain('(from Mizuna)');

      // トグルボタンを再度押すとプレビューエリアが非表示になること
      fireEvent.click(previewBtn);
      flush();
      expect(document.querySelector('.mizuna-preview-area')).not.toBeInTheDocument();
      expect(document.querySelector('.mizuna-main-textarea')).toBeInTheDocument();
    });

    it('テキストエリアで $[ と入力したときにMFM予測変換ポップアップが表示され、Enterまたはクリックで補完されること', async () => {
      render(() => (
        <AppProvider>
          <NoteView />
        </AppProvider>
      ));
      flush();

      const textarea = screen.getByPlaceholderText(/(いまどうしてる？|What's happening)/i) as HTMLTextAreaElement;

      // $[ と入力
      fireEvent.input(textarea, { target: { value: '$[' } });
      flush();

      // 予測変換ポップアップが表示されていること
      const popup = await screen.findByRole('listbox', { name: 'MFM Suggestions' });
      expect(popup).toBeInTheDocument();

      // shake 候補が存在すること
      expect(await screen.findByText('$[shake]')).toBeInTheDocument();

      // Enterキーで一番目の候補（shake）を選択確定
      fireEvent.keyDown(textarea, { key: 'Enter' });
      flush();

      // ポップアップが消え、テキストエリアに $[shake テキスト] が展開されること
      expect(document.querySelector('.mizuna-mfm-autocomplete-popup')).not.toBeInTheDocument();
      expect(textarea.value).toBe('$[shake テキスト]');
    });

    it('複数アカウントを選択して連合OFFで同時投稿でき、送信後に単一選択へ戻ること', async () => {
      await db.account.clear();
      const id1 = await db.account.add({
        token: 'token_1',
        name: 'User One',
        username: 'user1',
        address: 'misskey.test1',
        avatarurl: 'https://example.com/1.png',
        add_mizuna_versinon: '4.3.0',
      });
      await db.account.add({
        token: 'token_2',
        name: 'User Two',
        username: 'user2',
        address: 'misskey.test2',
        avatarurl: 'https://example.com/2.png',
        add_mizuna_versinon: '4.3.0',
      });
      await db.setting.update(1, { select_user: id1 as number });

      const postedRequests: Array<{ url: string; body: any }> = [];
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = String(input);
        const body = init?.body ? JSON.parse(String(init.body)) : null;
        if (url.includes('/api/notes/create')) {
          postedRequests.push({ url, body });
          return new Response(
            JSON.stringify({
              createdNote: {
                id: `note_${postedRequests.length}`,
                createdAt: new Date().toISOString(),
                text: body.text,
                cw: null,
                userId: 'u1',
                user: { id: 'u1', name: 'User', username: 'user', avatarUrl: '' },
                visibility: body.visibility,
                localOnly: body.localOnly,
              },
            }),
            { status: 200 }
          );
        }
        return new Response('{}', { status: 200 });
      });

      render(() => (
        <AppProvider>
          <NoteView />
        </AppProvider>
      ));

      // アカウントの読み込み完了を待つ
      await screen.findByText('User One');

      // アカウントピッカーを開く
      const authorChip = document.querySelector('.mizuna-author-chip') as HTMLButtonElement;
      fireEvent.click(authorChip);
      flush();

      // 初期状態ではチェックボックスは非表示、「同時送信」ボタンを押すと表示される
      expect(screen.queryByRole('checkbox')).toBeNull();
      const multiToggleBtn = await screen.findByRole('button', { name: /(同時送信|Multi-post)/i });
      fireEvent.click(multiToggleBtn);
      flush();
      expect(screen.getAllByRole('checkbox').length).toBeGreaterThanOrEqual(2);

      // 「すべて選択」をクリック
      const selectAllBtn = await screen.findByRole('button', { name: /すべて選択|Select all/i });
      fireEvent.click(selectAllBtn);
      flush();

      // 「確定」をクリック
      const confirmBtn = await screen.findByRole('button', { name: /(確定|Confirm)/i });
      fireEvent.click(confirmBtn);
      flush();

      // 複数アカウント選択状態になっていること
      expect(document.querySelector('.mizuna-author-chip.is-multi')).toBeInTheDocument();

      // 連合トグルをOFFにする
      const localOnlyBtn = document.getElementById('local_only_toggle') as HTMLButtonElement;
      expect(localOnlyBtn).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(localOnlyBtn);
      flush();
      expect(localOnlyBtn).toHaveAttribute('aria-pressed', 'false');

      // ノートを入力して送信
      const textarea = screen.getByPlaceholderText(/(いまどうしてる？|What's happening)/i) as HTMLTextAreaElement;
      fireEvent.input(textarea, { target: { value: '同時投稿テスト' } });
      flush();

      const submitBtn = document.querySelector('.note_submit') as HTMLButtonElement;
      fireEvent.click(submitBtn);

      await vi.waitFor(() => {
        expect(postedRequests).toHaveLength(2);
      });

      expect(postedRequests.map((r) => r.url).sort()).toEqual([
        'https://misskey.test1/api/notes/create',
        'https://misskey.test2/api/notes/create',
      ]);
      expect(postedRequests[0].body.localOnly).toBe(true);
      expect(postedRequests[1].body.localOnly).toBe(true);
      expect(postedRequests[0].body.text).toBe('同時投稿テスト');

      // 送信成功後に単一選択状態へ戻ること
      await vi.waitFor(() => {
        expect(document.querySelector('.mizuna-author-chip.is-multi')).not.toBeInTheDocument();
      });

      fetchSpy.mockRestore();
    });

    it('プレビュー内のリンクをクリックしたとき、直接遷移せず確認ダイアログが表示され「リンクを開く」で window.open が呼ばれること', async () => {
      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

      render(() => (
        <AppProvider>
          <NoteView />
          <DialogHost />
        </AppProvider>
      ));

      await new Promise((resolve) => setTimeout(resolve, 50));
      flush();

      const textarea = screen.getByPlaceholderText(/(いまどうしてる？|What's happening)/i) as HTMLTextAreaElement;
      fireEvent.input(textarea, { target: { value: 'https://example.com/test' } });
      flush();

      const previewBtn = screen.getByRole('button', { name: /(プレビュー|Preview)/i });
      fireEvent.click(previewBtn);
      flush();

      const link = await screen.findByRole('link', { name: 'https://example.com/test' });
      fireEvent.click(link);
      flush();

      // 直接 window.open が呼ばれていないこと
      expect(openSpy).not.toHaveBeenCalled();

      // 確認ダイアログが表示されていること
      expect(await screen.findByText(/(外部リンクを開きますか？|Open external link\?)/i)).toBeInTheDocument();

      const openLinkBtn = await screen.findByRole('button', { name: /(リンクを開く|Open Link)/i });
      fireEvent.click(openLinkBtn);

      await vi.waitFor(() => {
        expect(openSpy).toHaveBeenCalledWith(
          'https://example.com/test',
          '_blank',
          'noopener,noreferrer'
        );
      });

      openSpy.mockRestore();
    });

    it('プレビュー内のリンクをクリックして「キャンセル」を押したとき、フォームの入力内容がクリアされないこと', async () => {
      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

      render(() => (
        <AppProvider>
          <NoteView />
          <DialogHost />
        </AppProvider>
      ));

      await new Promise((resolve) => setTimeout(resolve, 50));
      flush();

      const textarea = screen.getByPlaceholderText(/(いまどうしてる？|What's happening)/i) as HTMLTextAreaElement;
      const sampleText = 'テスト投稿 https://example.com/keep';
      fireEvent.input(textarea, { target: { value: sampleText } });
      flush();

      const previewBtn = screen.getByRole('button', { name: /(プレビュー|Preview)/i });
      fireEvent.click(previewBtn);
      flush();

      const link = await screen.findByRole('link', { name: 'https://example.com/keep' });
      fireEvent.click(link);
      flush();

      const cancelBtn = await screen.findByRole('button', { name: /(キャンセル|Cancel)/i });
      fireEvent.click(cancelBtn);

      await vi.waitFor(() => {
        expect(screen.queryByText(/(外部リンクを開きますか？|Open external link\?)/i)).not.toBeInTheDocument();
      });

      expect(openSpy).not.toHaveBeenCalled();
      expect(textarea.value).toBe(sampleText);

      openSpy.mockRestore();
    });

    it('画像ボタンから「新しくアップロード」を押したとき accept 属性なしの fileInput.click が呼ばれること', async () => {
      await db.account.clear();
      const id1 = await db.account.add({
        token: 'token_img',
        name: 'Image User',
        username: 'imguser',
        address: 'misskey.test',
        avatarurl: 'https://example.com/1.png',
        add_mizuna_versinon: '4.3.0',
      });
      await db.setting.update(1, { select_user: id1 as number });

      render(() => (
        <AppProvider>
          <NoteView />
        </AppProvider>
      ));

      await screen.findByText('Image User');

      const picBtn = document.getElementById('select_picture_button') as HTMLButtonElement;
      fireEvent.click(picBtn);
      flush();

      const uploadChoice = await screen.findByText(/(新しくアップロード|Upload New Image)/i);
      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
      expect(fileInput.hasAttribute('accept')).toBe(false);

      const clickSpy = vi.spyOn(fileInput, 'click').mockImplementation(() => {});

      fireEvent.click(uploadChoice.closest('button')!);
      expect(clickSpy).toHaveBeenCalledTimes(1);

      clickSpy.mockRestore();
    });

    it('renders audio file preview card under note input when mp3 is selected', async () => {
      render(() => (
        <AppProvider>
          <NoteView />
        </AppProvider>
      ));

      await screen.findByText('テストユーザー');

      const fileInput = document.getElementById('fileInput') as HTMLInputElement;
      const mp3File = new File([new Uint8Array(1024)], 'sample.mp3', { type: 'audio/mpeg' });
      Object.defineProperty(fileInput, 'files', {
        value: [mp3File],
        configurable: true,
      });

      fireEvent.change(fileInput);

      await vi.waitFor(() => {
        const placeholder = document.querySelector('.mizuna-media-file-placeholder');
        expect(placeholder).toBeTruthy();
        expect(placeholder?.textContent).toContain('sample.mp3');
      });
    });
  });
});
