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
      const media = a.querySelector<HTMLElement>('.mizuna-promo-banner-media');
      expect(media?.style.aspectRatio.replace(/\s/g, '')).toBe('3/1');
      expect(media?.querySelector('.mizuna-promo-banner-placeholder')).toBeTruthy();
    });
  });

  it('FANBOX 支援カードに月100円の表記とリンクがある', () => {
    const { container } = render(() => <AboutSupportCard />);
    const a = container.querySelector<HTMLAnchorElement>('a.mizuna-support-card');
    expect(a?.href).toBe(FANBOX_URL);
    expect(container.textContent).toContain('¥100/月');
  });

  it('関連リンクの静的枠が設定どおり描画される', () => {
    const { container } = render(() => <AboutRelatedLinks />);
    expect(container.querySelectorAll('a.mizuna-promo-card')).toHaveLength(RELATED_LINKS.length);
  });
});
