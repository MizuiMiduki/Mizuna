import { describe, it, expect } from 'vitest';
import { render } from '@solidjs/testing-library';
import {
  AboutPromoBanners,
  AboutRelatedLinks,
  AboutSupportCard,
} from '../src/components/AboutPromo';
import { FANBOX_URL, PROMO_BANNERS, RELATED_LINKS } from '../src/config/promoLinks';

describe('AboutPromo 静的案内枠', () => {
  it('サークルHPとToolsのバナーが外部リンクとして描画され、画像未設定でも領域が確保される', () => {
    const { container } = render(() => <AboutPromoBanners />);
    const links = container.querySelectorAll<HTMLAnchorElement>('a.mizuna-promo-banner');
    expect(links).toHaveLength(PROMO_BANNERS.length);
    expect(Array.from(links).map((a) => a.dataset.promoId)).toEqual(['circle', 'tools']);
    links.forEach((a) => {
      expect(a.target).toBe('_blank');
      expect(a.rel).toContain('noopener');
      expect(a.style.width).toBe('200px');
      expect(a.style.height).toBe('40px');
      expect(a.querySelector('.mizuna-promo-banner-placeholder')).toBeTruthy();
      expect(a.querySelector('.mizuna-promo-desc')).toBeNull();
    });
  });

  it('FANBOX 支援カードに月100円の表記と独立した遷移ボタンがある', () => {
    const { container } = render(() => <AboutSupportCard />);
    const card = container.querySelector<HTMLDivElement>('div.mizuna-support-card');
    expect(card).toBeTruthy();
    const btn = container.querySelector<HTMLAnchorElement>('a.mizuna-promo-action-btn');
    expect(btn?.href).toBe(FANBOX_URL);
    expect(btn?.target).toBe('_blank');
    expect(container.textContent).toContain('¥100/月');
  });

  it('関連リンクの静的枠が設定どおり描画され、遷移ボタンのみリンクになっている', () => {
    const { container } = render(() => <AboutRelatedLinks />);
    expect(container.querySelectorAll('div.mizuna-promo-card')).toHaveLength(RELATED_LINKS.length);
    const links = container.querySelectorAll<HTMLAnchorElement>('a.mizuna-promo-action-btn');
    expect(links).toHaveLength(RELATED_LINKS.length);
    links.forEach((a) => {
      expect(a.target).toBe('_blank');
      expect(a.rel).toContain('noopener');
    });
  });
});
