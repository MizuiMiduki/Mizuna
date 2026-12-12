import { For, Show } from 'solid-js';
import {
  FANBOX_URL,
  PROMO_BANNER_ASPECT,
  PROMO_BANNERS,
  RELATED_LINKS,
  type PromoLink,
} from '../config/promoLinks';

function PromoCard(props: { link: PromoLink }) {
  return (
    <a
      class="mizuna-promo-card"
      href={props.link.url}
      target="_blank"
      rel="noopener noreferrer"
      data-promo-id={props.link.id}
    >
      <i class="mizuna-promo-icon">{props.link.icon}</i>
      <span class="mizuna-promo-text">
        <span class="mizuna-promo-title">{props.link.title}</span>
        <span class="mizuna-promo-desc">{props.link.description}</span>
      </span>
      <i class="mizuna-promo-arrow">open_in_new</i>
    </a>
  );
}

/** サークルHP / Tools バナー（画像領域は比率固定で確保。画像未設定時はプレースホルダー表示） */
function PromoBanner(props: { link: PromoLink }) {
  return (
    <a
      class="mizuna-promo-banner"
      href={props.link.url}
      target="_blank"
      rel="noopener noreferrer"
      data-promo-id={props.link.id}
    >
      <span class="mizuna-promo-banner-media" style={{ 'aspect-ratio': PROMO_BANNER_ASPECT }}>
        <Show
          when={props.link.image}
          fallback={<i class="mizuna-promo-banner-placeholder">{props.link.icon}</i>}
        >
          <img
            src={props.link.image}
            alt={props.link.title}
            loading="lazy"
            decoding="async"
          />
        </Show>
      </span>
      <span class="mizuna-promo-banner-caption">
        <span class="mizuna-promo-title">{props.link.title}</span>
        <span class="mizuna-promo-desc">{props.link.description}</span>
      </span>
    </a>
  );
}

export function AboutPromoBanners() {
  return (
    <div class="mizuna-promo-banners">
      <For each={PROMO_BANNERS}>{(link) => <PromoBanner link={link} />}</For>
    </div>
  );
}

/** 支援導線（FANBOX 月額100円の固定プラン） */
export function AboutSupportCard() {
  return (
    <a
      class="mizuna-support-card"
      href={FANBOX_URL}
      target="_blank"
      rel="noopener noreferrer"
      data-promo-id="fanbox"
    >
      <i class="mizuna-promo-icon">favorite</i>
      <span class="mizuna-promo-text">
        <span class="mizuna-promo-title">Mizuna を支援する</span>
        <span class="mizuna-promo-desc">
          月額100円のFANBOX支援で、サーバー・ドメイン費用を支えられます
        </span>
      </span>
      <span class="mizuna-support-price">¥100/月</span>
    </a>
  );
}

/** 関連サービス・グッズの静的案内枠 */
export function AboutRelatedLinks() {
  return (
    <>
      <div class="mizuna-group-label">Related</div>
      <div class="mizuna-promo-list">
        <For each={RELATED_LINKS}>{(link) => <PromoCard link={link} />}</For>
      </div>
    </>
  );
}
