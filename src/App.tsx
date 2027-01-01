import { createEffect, Match, onSettled, Show, Switch } from 'solid-js';
import { DialogHost } from './components/DialogHost';
import { FooterNav } from './components/FooterNav';
import { ScrollToTopButton } from './components/ScrollToTopButton';
import { Header } from './components/Header';
import { NoteView } from './components/NoteView';
import { SnackbarHost } from './components/SnackbarHost';
import { AppProvider, useApp, type ViewType } from './store/appStore';
import { initAnalytics, trackPageView } from './utils/analytics';
import { installGlobalButtonClickGuard } from './utils/clickGuard';
import { lazyView } from './utils/lazyView';

import { EASING, safeAnimate } from './utils/animation';
import { applyColorVisionPresetClass } from './utils/theme';

const AboutView = lazyView(() => import('./components/AboutView'), 'AboutView');
const AccountView = lazyView(() => import('./components/AccountView'), 'AccountView');
const AddAccountView = lazyView(() => import('./components/AddAccountView'), 'AddAccountView');
const AnnouncementsView = lazyView(
  () => import('./components/AnnouncementsView'),
  'AnnouncementsView'
);
const DebugMenu = lazyView(() => import('./components/DebugMenu'), 'DebugMenu');
const HistoryView = lazyView(() => import('./components/HistoryView'), 'HistoryView');
const DmView = lazyView(() => import('./components/DmView'), 'DmView');
const DriveView = lazyView(() => import('./components/DriveView'), 'DriveView');
const PrivacyPolicyView = lazyView(
  () => import('./components/PrivacyPolicyView'),
  'PrivacyPolicyView'
);
const SettingsView = lazyView(() => import('./components/SettingsView'), 'SettingsView');
const ShortcutsView = lazyView(() => import('./components/ShortcutsView'), 'ShortcutsView');

const DOCK_VIEWS: ViewType[] = ['accounts', 'drive', 'note', 'history', 'dm'];

const renderDevDebugMenu = () => (import.meta.env.DEV ? <DebugMenu /> : null);

const ViewLoadingFallback = () => (
  <div class="mizuna-loading-center center-align middle-align">
    <div class="mizuna-spinner large" />
  </div>
);

function MainContent() {
  const { isInitializing, currentView, settings } = useApp();
  let mainContainerRef: HTMLElement | undefined;
  let prevView: ViewType = currentView();

  onSettled(() => {
    initAnalytics();

    const isButtonElement = (target: EventTarget | null): boolean => {
      if (!(target instanceof Element)) return false;
      if (target.closest('input, textarea, [contenteditable="true"]')) return false;
      return Boolean(
        target.closest(
          'button, [role="button"], .button, .chip, summary, .mizuna-btn, .mizuna-tip-anchor'
        )
      );
    };

    const handlePreventButtonSelection = (e: Event) => {
      if (isButtonElement(e.target)) {
        e.preventDefault();
      }
    };

    const cleanupClickGuard = installGlobalButtonClickGuard(document);
    document.addEventListener('selectstart', handlePreventButtonSelection);
    document.addEventListener('contextmenu', handlePreventButtonSelection);

    return () => {
      cleanupClickGuard();
      document.removeEventListener('selectstart', handlePreventButtonSelection);
      document.removeEventListener('contextmenu', handlePreventButtonSelection);
    };
  });

  // ページ遷移（currentView の切り替え）時のPV計測・スクロールリセット・スライド演出を1つのeffectに統合
  createEffect(
    () => currentView(),
    (nextView) => {
      trackPageView(nextView);

      if (typeof window !== 'undefined') {
        window.scrollTo(0, 0);
        if (document.documentElement) document.documentElement.scrollTop = 0;
        if (document.body) document.body.scrollTop = 0;

        requestAnimationFrame(() => {
          window.scrollTo(0, 0);
          if (document.documentElement) document.documentElement.scrollTop = 0;
          if (document.body) document.body.scrollTop = 0;
        });
      }

      const prev = prevView;
      prevView = nextView;

      const prevIdx = DOCK_VIEWS.indexOf(prev);
      const nextIdx = DOCK_VIEWS.indexOf(nextView);

      if (prevIdx !== -1 && nextIdx !== -1 && prevIdx !== nextIdx && mainContainerRef) {
        const direction = nextIdx > prevIdx ? 1 : -1;
        const prefersReduced =
          typeof window !== 'undefined' &&
          window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

        if (!prefersReduced) {
          if (typeof mainContainerRef.getAnimations === 'function') {
            mainContainerRef.getAnimations().forEach((a) => a.cancel());
          }
          safeAnimate(
            mainContainerRef,
            [
              { opacity: 0.65, transform: `translateX(${direction * 24}px)` },
              { opacity: 1, transform: 'translateX(0)' },
            ],
            {
              duration: 220,
              easing: EASING.outQuad,
            }
          );
        }
      }
    }
  );

  createEffect(
    () => settings().ui_mode,
    (mode) => {
      if (typeof document !== 'undefined') {
        const root = document.documentElement;
        root.classList.toggle('is-simple-mode', mode === 2);
        root.classList.toggle('ui-size-large', mode === 3);
        root.classList.toggle('ui-size-medium', mode === 4);
        root.classList.toggle('ui-size-small', mode === 5);

        document.body.classList.toggle('is-simple-mode', mode === 2);
        document.body.classList.toggle('ui-size-large', mode === 3);
        document.body.classList.toggle('ui-size-medium', mode === 4);
        document.body.classList.toggle('ui-size-small', mode === 5);
      }
    }
  );

  createEffect(
    () => settings().color_vision_preset,
    (preset) => {
      applyColorVisionPresetClass(preset);
    }
  );

  createEffect(
    () => settings().language,
    (lang) => {
      if (typeof document !== 'undefined') {
        const langMap: Record<string, string> = {
          ja_jp: 'ja',
          en_us: 'en',
          ru_ru: 'ru',
          ko_kr: 'ko',
          zh_cn: 'zh-CN',
          zh_tw: 'zh-TW',
          de_de: 'de',
          fr_fr: 'fr',
          es_es: 'es',
          pt_br: 'pt-BR',
        };
        document.documentElement.lang = (lang && langMap[lang]) || 'ja';
      }
    }
  );

  const appShellClasses = () => {
    const mode = settings().ui_mode;
    const classes = ['mizuna-app-shell'];
    if (mode === 2) classes.push('is-simple-mode');
    if (mode === 3) classes.push('ui-size-large');
    if (mode === 4) classes.push('ui-size-medium');
    if (mode === 5) classes.push('ui-size-small');
    return classes.join(' ');
  };

  return (
    <div class={appShellClasses()}>
      <Show when={!isInitializing()}>
        <Header />
      </Show>

      <main ref={mainContainerRef} class="main_column mizuna-main-container">
        <Show
          when={!isInitializing()}
          fallback={
            <div class="mizuna-loading-center center-align middle-align">
              <div class="mizuna-spinner large" />
            </div>
          }
        >
          <Switch fallback={<NoteView />}>
            <Match when={currentView() === 'note'}>
              <NoteView />
            </Match>
            <Match when={currentView() === 'dm'}>
              <DmView fallback={<ViewLoadingFallback />} />
            </Match>
            <Match when={currentView() === 'history'}>
              <HistoryView fallback={<ViewLoadingFallback />} />
            </Match>
            <Match when={currentView() === 'accounts'}>
              <AccountView fallback={<ViewLoadingFallback />} />
            </Match>
            <Match when={currentView() === 'add_account'}>
              <AddAccountView fallback={<ViewLoadingFallback />} />
            </Match>
            <Match when={currentView() === 'settings'}>
              <SettingsView fallback={<ViewLoadingFallback />} />
            </Match>
            <Match when={currentView() === 'shortcuts'}>
              <ShortcutsView fallback={<ViewLoadingFallback />} />
            </Match>
            <Match when={currentView() === 'about'}>
              <AboutView fallback={<ViewLoadingFallback />} />
            </Match>
            <Match when={currentView() === 'announcements'}>
              <AnnouncementsView fallback={<ViewLoadingFallback />} />
            </Match>
            <Match when={currentView() === 'privacy'}>
              <PrivacyPolicyView fallback={<ViewLoadingFallback />} />
            </Match>
            <Match when={currentView() === 'drive'}>
              <DriveView fallback={<ViewLoadingFallback />} />
            </Match>
          </Switch>
        </Show>
      </main>

      <FooterNav />
      <ScrollToTopButton />
      <SnackbarHost />
      <DialogHost />
      {renderDevDebugMenu()}
    </div>
  );
}

export function App() {
  return (
    <AppProvider>
      <MainContent />
    </AppProvider>
  );
}

export default App;
