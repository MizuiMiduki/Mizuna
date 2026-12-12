/**
 * 「Mizunaについて」画面に表示する静的な案内枠（外部広告スクリプトは使用しない）。
 * 追加・変更はこのファイルだけで完結する。
 */
export interface PromoLink {
  id: string;
  title: string;
  description: string;
  icon: string;
  url: string;
  /** バナー画像のパス（public 配下。未設定の間は固定サイズのプレースホルダーを表示） */
  image?: string;
}

export const CIRCLE_SITE_URL = 'https://blossomsarchive.com/';
export const TOOLS_SITE_URL = 'https://tools.blossomsarchive.com/';
export const FANBOX_URL = 'https://mizui-miduki.fanbox.cc/';

/** バナー画像の推奨サイズ（横:縦 = 3:1、例: 960x320）。表示領域は CSS でこの比率に固定される */
export const PROMO_BANNER_ASPECT = '3 / 1';

/** 画面上部に並べるバナー（サークルHP / Tools） */
export const PROMO_BANNERS: readonly PromoLink[] = [
  {
    id: 'circle',
    title: 'BlossomsArchive',
    description: 'サークルのホームページ',
    icon: 'local_florist',
    url: CIRCLE_SITE_URL,
    // image: '/banners/circle.webp',
  },
  {
    id: 'tools',
    title: 'BlossomsArchive Tools',
    description: '画像・動画の編集など便利ツール集',
    icon: 'construction',
    url: TOOLS_SITE_URL,
    // image: '/banners/tools.webp',
  },
];

/** 関連サービス・グッズなどの静的な案内（URL を追加するだけで枠が増える） */
export const RELATED_LINKS: readonly PromoLink[] = [
  {
    id: 'booth',
    title: 'BOOTH ショップ',
    description: 'BlossomsArchive のグッズ・作品',
    icon: 'storefront',
    url: 'https://blossomsarchive.booth.pm/',
  },
  {
    id: 'blog',
    title: 'サークルブログ',
    description: 'Mizuna の更新情報や制作記録',
    icon: 'article',
    url: `${CIRCLE_SITE_URL}blog/`,
  },
  {
    id: 'author',
    title: '作者サイト',
    description: 'Mizui Miduki のポートフォリオ',
    icon: 'person',
    url: 'https://mizuimiduki.site/',
  },
];
