/* @refresh reload */
import { render } from '@solidjs/web';
import App from './App';
import './styles/app.css';
import { clearAppCacheAndReload, parsePwaShortcutParam } from './utils/cacheClear';

const root = document.getElementById('root');

if (!root) {
  throw new Error('Root element #root not found');
}

// タッチ端末でタップ後にボタンのフォーカスやホバー擬似クラスが残留するのを防止
if (typeof window !== 'undefined') {
  window.addEventListener(
    'touchend',
    (e) => {
      const target = (e.target as HTMLElement | null)?.closest?.(
        'button, [role="button"], .button, .mizuna-btn, .mizuna-tool-chip, .mizuna-tool-icon-btn, .mizuna-media-edit, .mizuna-media-remove, .mizuna-floating-back-btn'
      );
      if (target && target instanceof HTMLElement) {
        setTimeout(() => {
          target.blur();
        }, 50);
      }
    },
    { passive: true }
  );
}

// 初回ペイント前に html のテーマクラスを body へ同期し、起動直後のちらつきを防止
if (typeof document !== 'undefined') {
  if (document.documentElement.classList.contains('dark')) {
    document.body.classList.remove('light');
    document.body.classList.add('dark');
  }
  for (const cls of ['mizuna-newyear', 'cv-preset-red-green', 'cv-preset-blue-yellow', 'cv-preset-high-contrast']) {
    if (document.documentElement.classList.contains(cls)) {
      document.body.classList.add(cls);
    }
  }
}

const initialShortcut =
  typeof window !== 'undefined' ? parsePwaShortcutParam(window.location.search) : null;

if (initialShortcut === 'clear_cache') {
  // キャッシュクリア起動時はヘッダーやフッターを一瞬描画して点滅させず、最小限の待機表示のまま即時リロードへ進む
  render(
    () => (
      <div class="mizuna-app-shell">
        <div class="mizuna-loading-center center-align middle-align">
          <div class="mizuna-spinner large" />
        </div>
      </div>
    ),
    root
  );
  void clearAppCacheAndReload();
} else {
  render(() => <App />, root);
}
