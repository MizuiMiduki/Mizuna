import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_CLICK_COOLDOWN_MS,
  installGlobalButtonClickGuard,
  shouldBlockRapidClick,
} from '../src/utils/clickGuard';

describe('clickGuard', () => {
  it('同一ボタンへのクールダウン時間内の連続クリックをブロックすること', () => {
    const map = new WeakMap<Element, number>();
    const btn = document.createElement('button');

    expect(shouldBlockRapidClick(btn, 1000, map, DEFAULT_CLICK_COOLDOWN_MS)).toBe(false);
    expect(shouldBlockRapidClick(btn, 1100, map, DEFAULT_CLICK_COOLDOWN_MS)).toBe(true);
    expect(shouldBlockRapidClick(btn, 1349, map, DEFAULT_CLICK_COOLDOWN_MS)).toBe(true);
    expect(shouldBlockRapidClick(btn, 1350, map, DEFAULT_CLICK_COOLDOWN_MS)).toBe(false);
  });

  it('異なるボタンであれば連続クリックでもブロックしないこと', () => {
    const map = new WeakMap<Element, number>();
    const btn1 = document.createElement('button');
    const btn2 = document.createElement('button');

    expect(shouldBlockRapidClick(btn1, 1000, map, 350)).toBe(false);
    expect(shouldBlockRapidClick(btn2, 1050, map, 350)).toBe(false);
  });

  it('installGlobalButtonClickGuard が連続クリックを抑止し cleanup で解除されること', () => {
    const btn = document.createElement('button');
    document.body.appendChild(btn);

    const onClick = vi.fn();
    btn.addEventListener('click', onClick);

    const cleanup = installGlobalButtonClickGuard(document, {
      cooldownMs: 350,
      requireTrusted: false,
    });

    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(onClick).toHaveBeenCalledTimes(1);

    cleanup();
    btn.remove();
  });

  it('data-allow-repeat="true" が付いたボタンは連打を許可すること', () => {
    const btn = document.createElement('button');
    btn.setAttribute('data-allow-repeat', 'true');
    document.body.appendChild(btn);

    const onClick = vi.fn();
    btn.addEventListener('click', onClick);

    const cleanup = installGlobalButtonClickGuard(document, {
      cooldownMs: 350,
      requireTrusted: false,
    });

    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(onClick).toHaveBeenCalledTimes(2);

    cleanup();
    btn.remove();
  });
});
