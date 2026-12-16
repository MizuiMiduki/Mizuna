import { For, Show } from 'solid-js';
import {
  FANBOX_URL,
  PROMO_BANNER_HEIGHT,
  PROMO_BANNER_WIDTH,
  PROMO_BANNERS,
  RELATED_LINKS,
  type PromoLink,
} from '../config/promoLinks';

function PromoCard(props: { link: PromoLink }) {
  return (
    <div class="mizuna-promo-card" data-promo-id={props.link.id}>
      <i class="mizuna-promo-icon">{props.link.icon}</i>
      <span class="mizuna-promo-text">
        <span class="mizuna-promo-title">{props.link.title}</span>
        <span class="mizuna-promo-desc">{props.link.description}</span>
      </span>
      <a
        class="mizuna-btn mizuna-btn-outline mizuna-btn-sm mizuna-promo-action-btn"
        href={props.link.url}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`${props.link.title}を開く`}
      >
        <span>開く</span>
        <i>open_in_new</i>
      </a>
    </div>
  );
}

/** サークルHP / Tools バナー（画像のみの 200×40 固定サイズ。画像未設定時は同サイズのプレースホルダー） */
function PromoBanner(props: { link: PromoLink }) {
  return (
    <a
      class="mizuna-promo-banner"
      href={props.link.url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={props.link.title}
      title={props.link.title}
      data-promo-id={props.link.id}
      style={{
        width: `${PROMO_BANNER_WIDTH}px`,
        height: `${PROMO_BANNER_HEIGHT}px`,
      }}
    >
      <Show
        when={props.link.image}
        fallback={<span class="mizuna-promo-banner-placeholder">{props.link.title}</span>}
      >
        <img
          src={props.link.image}
          alt={props.link.title}
          width={PROMO_BANNER_WIDTH}
          height={PROMO_BANNER_HEIGHT}
          loading="lazy"
          decoding="async"
        />
      </Show>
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
    <div class="mizuna-support-card" data-promo-id="fanbox">
      <i class="mizuna-promo-icon">favorite</i>
      <span class="mizuna-promo-text">
        <span class="mizuna-promo-title-row">
          <span class="mizuna-promo-title">Mizuna を支援する</span>
          <span class="mizuna-support-price">¥100/月</span>
        </span>
        <span class="mizuna-promo-desc">
          月額100円のFANBOX支援で、サーバー・ドメイン費用を支えられます
        </span>
      </span>
      <a
        class="mizuna-btn mizuna-btn-primary mizuna-btn-sm mizuna-promo-action-btn"
        href={FANBOX_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="FANBOXでMizunaを支援する"
      >
        <span>支援する</span>
        <i>open_in_new</i>
      </a>
    </div>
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
