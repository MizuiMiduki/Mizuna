import { createEffect, createSignal, onSettled, Show } from 'solid-js';
import { useApp, type ViewType } from '../store/appStore';
import { prefersReducedMotion } from '../utils/animation';

const SCROLLABLE_VIEWS: readonly ViewType[] = ['drive', 'history', 'note'];
const SHOW_THRESHOLD_PX = 240;

export function ScrollToTopButton() {
  const { currentView } = useApp();
  const [isVisible, setIsVisible] = createSignal(false);

  const updateVisibility = (view: ViewType = currentView()) => {
    if (typeof window === 'undefined') return;
    const scrollY = window.scrollY ?? document.documentElement?.scrollTop ?? 0;
    setIsVisible(SCROLLABLE_VIEWS.includes(view) && scrollY > SHOW_THRESHOLD_PX);
  };

  const handleScroll = () => updateVisibility();

  onSettled(() => {
    updateVisibility();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
    };
  });

  createEffect(
    () => currentView(),
    (view) => {
      updateVisibility(view);
    }
  );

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
        class={`mizuna-scroll-top-btn ${currentView() === 'drive' ? 'is-above-fab' : ''}`}
        onClick={handleScrollToTop}
        aria-label="一番上に戻る"
        title="一番上に戻る"
      >
        <i>arrow_upward</i>
      </button>
    </Show>
  );
}
