export const DEFAULT_CLICK_COOLDOWN_MS = 350;

const BUTTON_SELECTOR = 'button, [role="button"], .mizuna-btn';

/**
 * 同一ボタンへの短時間連続クリック（連打）を抑止すべきか判定する。
 */
export function shouldBlockRapidClick(
  element: Element,
  now: number,
  lastClickMap: WeakMap<Element, number>,
  cooldownMs: number = DEFAULT_CLICK_COOLDOWN_MS
): boolean {
  const prev = lastClickMap.get(element);
  if (prev !== undefined && now - prev < cooldownMs) {
    return true;
  }
  lastClickMap.set(element, now);
  return false;
}

export interface ClickGuardOptions {
  cooldownMs?: number;
  requireTrusted?: boolean;
}

/**
 * ドキュメント全体のボタン要素に対してキャプチャフェーズで連打防止ガードを登録する。
 * `data-allow-repeat="true"` が付与された要素やテストの合成イベント (`!isTrusted`) は除外する。
 */
export function installGlobalButtonClickGuard(
  root: Document = document,
  options: number | ClickGuardOptions = DEFAULT_CLICK_COOLDOWN_MS
): () => void {
  const cooldownMs =
    typeof options === 'number' ? options : (options.cooldownMs ?? DEFAULT_CLICK_COOLDOWN_MS);
  const requireTrusted =
    typeof options === 'number' ? true : (options.requireTrusted ?? true);
  const lastClickMap = new WeakMap<Element, number>();

  const handleClickCapture = (e: Event) => {
    if (requireTrusted && !e.isTrusted) return;
    if (!(e.target instanceof Element)) return;

    const buttonEl = e.target.closest(BUTTON_SELECTOR);
    if (!buttonEl) return;
    if (buttonEl.closest('[data-allow-repeat="true"]')) return;
    if (
      (buttonEl instanceof HTMLButtonElement && buttonEl.disabled) ||
      buttonEl.getAttribute('aria-disabled') === 'true'
    ) {
      return;
    }

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (shouldBlockRapidClick(buttonEl, now, lastClickMap, cooldownMs)) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  };

  root.addEventListener('click', handleClickCapture, true);
  return () => {
    root.removeEventListener('click', handleClickCapture, true);
  };
}
