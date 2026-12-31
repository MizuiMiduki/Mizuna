import { createEffect, createSignal, onSettled, Show } from 'solid-js';
import { useApp, type ViewType } from '../store/appStore';
import { prefersReducedMotion } from '../utils/animation';

const DOCK_VISIBLE_VIEWS: readonly ViewType[] = ['note', 'dm', 'accounts', 'history', 'settings', 'drive'];
const SHOW_THRESHOLD_PX = 240;

export function ScrollToTopButton() {
  const { accounts, currentView } = useApp();
  const [isVisible, setIsVisible] = createSignal(false);

  const updateVisibility = () => {
    if (typeof window === 'undefined') return;
    const scrollY = window.scrollY ?? document.documentElement?.scrollTop ?? 0;
    setIsVisible(scrollY > SHOW_THRESHOLD_PX);
  };

  onSettled(() => {
    updateVisibility();
    window.addEventListener('scroll', updateVisibility, { passive: true });
    return () => {
      window.removeEventListener('scroll', updateVisibility);
    };
  });

  createEffect(
    () => currentView(),
    () => {
      updateVisibility();
    }
  );

  const positionClass = () => {
    const view = currentView();
    if (view === 'drive') return 'is-above-fab';
    if (accounts().length > 0 && DOCK_VISIBLE_VIEWS.includes(view)) return '';
    return 'is-no-dock';
  };

  const handleScrollToTop = (e: MouseEvent & { currentTarget: HTMLButtonElement }) => {
    e.currentTarget.blur();
    window.scrollTo({
      top: 0,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  };

  return (
    <Show when={isVisible()}>
      <button
        type="button"
        class={`mizuna-scroll-top-btn ${positionClass()}`}
        onClick={handleScrollToTop}
        aria-label="一番上に戻る"
        title="一番上に戻る"
      >
        <i>arrow_upward</i>
      </button>
    </Show>
  );
}
