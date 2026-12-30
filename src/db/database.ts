import Dexie, { type Table } from 'dexie';
import { detectBrowserLanguage } from '../i18n';
import type { ImageEditState } from '../utils/imageEditor';

export type AccountPlatform = 'misskey' | 'bluesky' | 'mastodon';
export type BlueskyAuthMethod = 'oauth';

/**
 * アカウント情報レコード
 * ※過去バージョンとの互換性のため `add_mizuna_versinon` のスペルを維持しています
 */
export interface AccountRecord {
  id?: number;
  platform?: AccountPlatform;
  authMethod?: BlueskyAuthMethod;
  token: string;
  refreshToken?: string;
  did?: string;
  mastodonAccountId?: string;
  mastodonMaxChars?: number;
  mastodonMaxMedia?: number;
  dpopPublicJwk?: JsonWebKey;
  dpopPrivateJwk?: JsonWebKey;
  oauthTokenEndpoint?: string;
  oauthIssuer?: string;
  oauthClientId?: string;
  dpopNonce?: string;
  name: string;
  username: string;
  address: string;
  avatarurl: string;
  add_mizuna_versinon: string;
  /** アカウント個別の手動テーマカラー (#RRGGBB) */
  themeColor?: string;
}

export function getAccountPlatform(account?: Pick<AccountRecord, 'platform'> | null): AccountPlatform {
  if (account?.platform === 'bluesky') return 'bluesky';
  if (account?.platform === 'mastodon') return 'mastodon';
  return 'misskey';
}

export function isBlueskyAccount(account?: Pick<AccountRecord, 'platform'> | null): boolean {
  return getAccountPlatform(account) === 'bluesky';
}

export function isMastodonAccount(account?: Pick<AccountRecord, 'platform'> | null): boolean {
  return getAccountPlatform(account) === 'mastodon';
}

export type AutoWatermarkPosition = 'none' | 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';
export type ColorVisionPreset = 'none' | 'red_green' | 'blue_yellow' | 'high_contrast';

/**
 * 下書きに添付された画像データ
 */
export interface DraftAttachedImage {
  name: string;
  type: string;
  blob: Blob;
  rawBlob?: Blob;
  originalSize: number;
  compressedSize?: number;
  editState?: ImageEditState;
  driveFileId?: string;
  remoteUrl?: string;
  remoteThumbUrl?: string;
  isSensitive?: boolean;
  alt?: string;
}

/**
 * 下書きレコード
 */
export type PollExpirationMode = 'preset' | 'custom_duration' | 'datetime';
export type PollDurationUnit = 'minutes' | 'hours' | 'days';
export type BlueskySelfLabel = 'sexual' | 'nudity' | 'porn' | 'graphic-media';

export interface DraftPollData {
  choices: string[];
  multiple: boolean;
  expiredAfter: number | null;
  expirationMode?: PollExpirationMode;
  customDays?: number;
  customHours?: number;
  customMinutes?: number;
  customValue?: number;
  customUnit?: PollDurationUnit;
  expiresAtLocal?: string;
}

export interface DraftRecord {
  id?: number;
  /** 保存時のアカウントID */
  accountId: number;
  /** 保存時のアカウントユーザー名 */
  accountUsername: string;
  /** 保存時のアカウントホスト/アドレス */
  accountAddress: string;
  /** 保存時のアカウント表示名 */
  accountName?: string;
  /** 保存時のアカウントアバターURL */
  accountAvatarUrl?: string;
  /** ノート本文 */
  text: string;
  /** CWテキスト */
  cwText?: string;
  /** CW有効フラグ */
  cwEnabled: boolean;
  /** 公開範囲 (public | home | followers) */
  visibility: 'public' | 'home' | 'followers';
  /** ローカル限定 (連合なし) フラグ */
  localOnly?: boolean;
  /** 末尾に (from Mizuna) を付与するか */
  endMizuna: boolean;
  blueskyLabels?: BlueskySelfLabel[];
  /** 添付画像リスト */
  images?: DraftAttachedImage[];
  /** アンケート有効フラグ */
  pollEnabled?: boolean;
  /** アンケート設定 */
  poll?: DraftPollData;
  /** 作成日時 (UNIXミリ秒) */
  createdAt: number;
  /** 更新日時 (UNIXミリ秒) */
  updatedAt: number;
}

/**
 * ユーザー設定レコード
 * id: 1 のレコードが使用されます
 */
export interface SettingRecord {
  id?: number;
  /** 表示するユーザーのID (初期値: 1) */
  select_user: number;
  /** デフォルトの投稿範囲 (1: public, 2: home, 3: followers) */
  default_visibility: 1 | 2 | 3;
  /** デフォルトで連合なし (ローカルのみ) にするか */
  default_local_only?: boolean;
  /** ノートの最後に "from Mizuna" をデフォルトで付けるか */
  is_note_end_mizuna: boolean;
  /** 投稿末尾に付与する署名テキスト（未設定時は "(from Mizuna)"） */
  note_end_mizuna_text?: string;
  /** 自分のアイコンを表示するか */
  is_visible_icon: boolean;
  /** UIモード (1: 通常, 2: シンプル, 3: 大, 4: 中, 5: 小) */
  ui_mode: 1 | 2 | 3 | 4 | 5;
  /** ダークモード (1: 無効, 2: 端末設定, 3: 有効) */
  is_darkmode: 1 | 2 | 3;
  /** アイコンカラーを元にUIカラーを変更するか */
  is_pick_theme_color: boolean;
  /** 色覚多様性・視認性サポート表示プリセット */
  color_vision_preset?: ColorVisionPreset;
  /** テーマカラーの適用範囲 ('global': 全部共通, 'per_account': アカウントごと) */
  theme_color_scope?: 'global' | 'per_account';
  /** 手動で選択した全体共通テーマカラー (#RRGGBB) */
  custom_theme_color?: string;
  /** 最後に使用したテーマカラー [main_color, text_color, button_text_color] */
  latest_theme_color: [string | null, string | null, string | null];
  /** バージョンアップのチェック済みバージョン */
  is_check_releasenote: string | null;
  /** 言語設定 */
  language: string;
  /** アカウントの並び順 (アカウントID配列) */
  account_order?: number[];
  /** ユーザー定義のカスタムCSS */
  custom_css?: string;
  /** 画像編集用のカスタム透かしテキスト (盗作防止用) */
  watermark_text?: string;
  /** 画像添付時の自動透かし位置 (旧設定互換用) */
  watermark_position?: AutoWatermarkPosition;
  /** 盗作防止透かしの自動付与 (true / false) */
  watermark_enabled?: boolean;
  /** 盗作防止透かしのパターン ('diagonal' | 'grid' | 'center-huge') */
  watermark_pattern?: 'diagonal' | 'grid' | 'center-huge';
  /** 盗作防止透かしの不透明度 (1〜100) */
  watermark_opacity?: number;
  /** 画像署名のカスタムテキスト (未設定時は @username@address) */
  signature_text?: string;
  /** 画像署名の自動付与位置 ('none' | 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left') */
  signature_position?: AutoWatermarkPosition;
  /** カスタム絵文字の入力機能を有効にするか (通信量節約のためデフォルト無効) */
  is_enable_custom_emoji?: boolean;
  /** ハッシュタグ候補の表示を有効にするか (通信量節約のためデフォルト無効) */
  is_enable_hashtag?: boolean;
  /** @メンション候補の自動検索・表示を有効にするか (通信量節約のためデフォルト無効) */
  is_enable_mention_autocomplete?: boolean;
  /** 画像の自動圧縮 (WebP変換) を有効にするか (デフォルト: true) */
  image_compression_enabled?: boolean;
  /** 動画の自動圧縮を有効にするか (デフォルト: true) */
  video_compression_enabled?: boolean;
  /** 画像の圧縮率 (0〜90、デフォルト: 25 = 画質75%) */
  image_compression_rate?: number;
  /** 動画の圧縮率 (0〜90、デフォルト: 25 = 画質75%) */
  video_compression_rate?: number;
  /** 保存済みの投稿先アカウントグループ（プリセット） */
  account_groups?: AccountGroupPreset[];
}

export interface AccountGroupPreset {
  id: string;
  name: string;
  accountIds: number[];
}

export const DEFAULT_MIZUNA_SIGNATURE = '(from Mizuna)';

/**
 * 設定済みの投稿末尾署名テキストを解決する（空文字・未設定時はデフォルトへフォールバック）
 */
export function resolveMizunaSignature(text?: string | null): string {
  const trimmed = text?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : DEFAULT_MIZUNA_SIGNATURE;
}

export const DEFAULT_USER_SETTINGS: Omit<SettingRecord, 'id'> = {
  select_user: 1,
  default_visibility: 1,
  default_local_only: false,
  is_note_end_mizuna: false,
  note_end_mizuna_text: DEFAULT_MIZUNA_SIGNATURE,
  is_visible_icon: true,
  ui_mode: 1,
  is_darkmode: 1,
  is_pick_theme_color: false,
  color_vision_preset: 'none',
  theme_color_scope: 'global',
  custom_theme_color: '',
  latest_theme_color: [null, null, null],
  is_check_releasenote: null,
  get language() {
    return detectBrowserLanguage();
  },
  account_order: [],
  custom_css: '',
  watermark_text: '',
  watermark_position: 'none',
  watermark_enabled: false,
  watermark_pattern: 'diagonal',
  watermark_opacity: 22,
  signature_text: '',
  signature_position: 'none',
  is_enable_custom_emoji: false,
  is_enable_hashtag: false,
  is_enable_mention_autocomplete: false,
  image_compression_enabled: true,
  video_compression_enabled: true,
  image_compression_rate: 25,
  video_compression_rate: 25,
  account_groups: [],
};

export class MizunaDatabase extends Dexie {
  account!: Table<AccountRecord, number>;
  setting!: Table<SettingRecord, number>;
  draft!: Table<DraftRecord, number>;

  constructor() {
    super('MizunaDatabase');

    // v1 (旧バージョン互換)
    this.version(1).stores({
      account: '++id, token, name, username, address, avatarurl, add_mizuna_versinon',
      setting:
        '++id, select_user, default_visibility, is_note_end_mizuna, is_visible_icon, ui_mode, is_darkmode, is_pick_theme_color',
    });

    // v2 (旧バージョン互換)
    this.version(2).stores({
      setting:
        '++id, select_user, default_visibility, is_note_end_mizuna, is_visible_icon, ui_mode, is_darkmode, is_pick_theme_color, latest_theme_color, is_check_releasenote',
    });

    // v3 (旧バージョン互換)
    this.version(3).stores({
      setting:
        '++id, select_user, default_visibility, is_note_end_mizuna, is_visible_icon, ui_mode, is_darkmode, is_pick_theme_color, latest_theme_color, is_check_releasenote, language',
    });

    // v4 (下書き保存機能)
    this.version(4).stores({
      draft: '++id, accountId, createdAt, updatedAt',
    });
  }
}

export const db = new MizunaDatabase();

/**
 * ユーザー設定をDBから取得（存在しない場合は初期値で作成）
 */
export async function loadOrCreateSettings(): Promise<SettingRecord> {
  await db.open();
  const res = await db.setting.bulkGet([1]);
  const settingData = res[0] ?? null;

  if (settingData) {
    return {
      id: 1,
      select_user: settingData.select_user ?? DEFAULT_USER_SETTINGS.select_user,
      default_visibility: (settingData.default_visibility as 1 | 2 | 3) ?? DEFAULT_USER_SETTINGS.default_visibility,
      is_note_end_mizuna: settingData.is_note_end_mizuna ?? DEFAULT_USER_SETTINGS.is_note_end_mizuna,
      note_end_mizuna_text:
        typeof settingData.note_end_mizuna_text === 'string'
          ? settingData.note_end_mizuna_text
          : DEFAULT_USER_SETTINGS.note_end_mizuna_text,
      is_visible_icon: settingData.is_visible_icon ?? DEFAULT_USER_SETTINGS.is_visible_icon,
      ui_mode: (settingData.ui_mode as 1 | 2 | 3 | 4 | 5) ?? DEFAULT_USER_SETTINGS.ui_mode,
      is_darkmode: (settingData.is_darkmode as 1 | 2 | 3) ?? DEFAULT_USER_SETTINGS.is_darkmode,
      is_pick_theme_color: settingData.is_pick_theme_color ?? DEFAULT_USER_SETTINGS.is_pick_theme_color,
      latest_theme_color: settingData.latest_theme_color ?? DEFAULT_USER_SETTINGS.latest_theme_color,
      is_check_releasenote: settingData.is_check_releasenote ?? DEFAULT_USER_SETTINGS.is_check_releasenote,
      language: settingData.language ?? detectBrowserLanguage(),
      account_order: Array.isArray(settingData.account_order) ? settingData.account_order : [],
      custom_css: typeof settingData.custom_css === 'string' ? settingData.custom_css : DEFAULT_USER_SETTINGS.custom_css,
      watermark_text: typeof settingData.watermark_text === 'string' ? settingData.watermark_text : DEFAULT_USER_SETTINGS.watermark_text,
      watermark_position: (settingData.watermark_position as AutoWatermarkPosition) ?? DEFAULT_USER_SETTINGS.watermark_position,
      watermark_enabled: typeof settingData.watermark_enabled === 'boolean' ? settingData.watermark_enabled : DEFAULT_USER_SETTINGS.watermark_enabled,
      watermark_pattern: (settingData.watermark_pattern as 'diagonal' | 'grid' | 'center-huge') ?? DEFAULT_USER_SETTINGS.watermark_pattern,
      watermark_opacity: typeof settingData.watermark_opacity === 'number'
        ? Math.max(1, Math.min(100, Math.round(settingData.watermark_opacity)))
        : (DEFAULT_USER_SETTINGS.watermark_opacity ?? 22),
      signature_text: typeof settingData.signature_text === 'string' ? settingData.signature_text : (typeof settingData.watermark_text === 'string' ? settingData.watermark_text : DEFAULT_USER_SETTINGS.signature_text),
      signature_position: (settingData.signature_position as AutoWatermarkPosition) ?? (settingData.watermark_position as AutoWatermarkPosition) ?? DEFAULT_USER_SETTINGS.signature_position,
      is_enable_custom_emoji: typeof settingData.is_enable_custom_emoji === 'boolean' ? settingData.is_enable_custom_emoji : DEFAULT_USER_SETTINGS.is_enable_custom_emoji,
      is_enable_hashtag: typeof settingData.is_enable_hashtag === 'boolean' ? settingData.is_enable_hashtag : DEFAULT_USER_SETTINGS.is_enable_hashtag,
      is_enable_mention_autocomplete: typeof settingData.is_enable_mention_autocomplete === 'boolean' ? settingData.is_enable_mention_autocomplete : DEFAULT_USER_SETTINGS.is_enable_mention_autocomplete,
    };
  }

  // id: 1 として初期設定を作成（OS/ブラウザ言語から自動判定）
  const initialLanguage = detectBrowserLanguage();
  const initialSettings = {
    ...DEFAULT_USER_SETTINGS,
    language: initialLanguage,
  };

  await db.setting.put({
    id: 1,
    ...initialSettings,
  });

  return {
    id: 1,
    ...initialSettings,
  };
}

/**
 * ユーザー設定を更新する
 */
export async function updateSettingDb(changes: Partial<SettingRecord>): Promise<void> {
  await db.setting.bulkUpdate([
    {
      key: 1,
      changes,
    },
  ]);
}

/**
 * アカウント数をチェック (0: 未登録, 1: 登録済み)
 */
export async function checkAccountDbStatus(): Promise<0 | 1> {
  await db.open();
  const count = await db.account.count();
  return count === 0 ? 0 : 1;
}

/**
 * 下書きを保存または更新する
 */
export async function saveDraftDb(
  draft: Omit<DraftRecord, 'id' | 'createdAt' | 'updatedAt'>,
  id?: number
): Promise<number> {
  await db.open();
  const now = Date.now();
  if (typeof id === 'number') {
    const existing = await db.draft.get(id);
    const createdAt = existing?.createdAt ?? now;
    await db.draft.put({
      ...draft,
      id,
      createdAt,
      updatedAt: now,
    });
    return id;
  } else {
    const newId = await db.draft.add({
      ...draft,
      createdAt: now,
      updatedAt: now,
    });
    return newId;
  }
}

/**
 * すべての下書きを取得（更新日時の降順）
 */
export async function getAllDraftsDb(): Promise<DraftRecord[]> {
  await db.open();
  const list = await db.draft.toArray();
  return list.sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * 特定の下書きを取得
 */
export async function getDraftDb(id: number): Promise<DraftRecord | undefined> {
  await db.open();
  return db.draft.get(id);
}

/**
 * 特定の下書きを削除
 */
export async function deleteDraftDb(id: number): Promise<void> {
  await db.open();
  await db.draft.delete(id);
}

/**
 * すべての下書きを削除
 */
export async function clearAllDraftsDb(): Promise<void> {
  await db.open();
  await db.draft.clear();
}

/**
 * 下書きの総件数を取得
 */
export async function countDraftsDb(): Promise<number> {
  await db.open();
  return db.draft.count();
}
