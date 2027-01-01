import { compressAndConvertToWebP, createThumbnailUrl } from '../utils/image';
import { compressVideo, resolveVideoCompressionOptions } from '../utils/video';
import { isImageMimeType, isVideoMimeType } from '../utils/fileType';
import { clearAppCacheAndReload, parsePwaShortcutParam } from '../utils/cacheClear';
import { editImageOptimized, type ImageEditState, type SignaturePosition } from '../utils/imageEditor';
import {
  createContext,
  createSignal,
  onSettled,
  useContext,
  type Accessor,
  type Setter,
} from 'solid-js';
import type { JSX } from '@solidjs/web';
import { MIZUNA_VERSION, mizuna_options } from '../config/mizunaOptions';
import {
  db,
  DEFAULT_MIZUNA_SIGNATURE,
  DEFAULT_USER_SETTINGS,
  loadOrCreateSettings,
  updateSettingDb,
  saveDraftDb,
  getAllDraftsDb,
  deleteDraftDb,
  clearAllDraftsDb,
  countDraftsDb,
  getAccountPlatform,
  isBlueskyAccount,
  isMastodonAccount,
  type AccountRecord,
  type BlueskySelfLabel,
  type SettingRecord,
  type DraftRecord,
  type DraftAttachedImage,
  type PollExpirationMode,
} from '../db/database';
import {
  deleteBlueskyPost,
  fetchBlueskyProfile,
} from '../services/blueskyApi';
import {
  completeBlueskyOAuthCallback,
  startBlueskyOAuthLogin,
} from '../services/blueskyOAuth';
import {
  buildMastodonAuthorizeUrl,
  deleteMastodonStatus,
  exchangeMastodonCode,
  fetchMastodonProfile,
  normalizeMastodonHost,
  registerMastodonApp,
} from '../services/mastodonApi';
import {
  checkMiAuthSession,
  checkServerExists,
  deleteMisskeyNote,
  fetchLatestAccountInfo,
  fetchLatestReleaseNote,
  MisskeyApiError,
  startMisskeyMiAuth,
  type MisskeyChannel,
  type MisskeyFile,
  type MisskeyNote,
} from '../services/misskeyApi';
import { applyThemeAndMode } from '../utils/theme';
import { applyCustomCss } from '../utils/customCss';
import { translate, type I18nKey } from '../i18n';
import { comparisonVersion } from '../utils/version';
import { safeLocalStorage, safeSessionStorage, generateSettingBackupFileName, generateAccountBackupFileName } from '../utils/storage';
import {
  captureWebShareTargetFromUrl,
  getWebShareTargetStorage,
  clearWebShareTargetStorage,
  consumePostShareTargetPayload,
  combineNoteWithShareData,
} from '../utils/webShare';

export type ViewType =
  | 'note'
  | 'dm'
  | 'accounts'
  | 'add_account'
  | 'settings'
  | 'shortcuts'
  | 'about'
  | 'announcements'
  | 'privacy'
  | 'history'
  | 'drive';
export type VisibilityType = 'public' | 'home' | 'followers';
export type ToastType = 'success' | 'info' | 'warning' | 'error';

export interface ThreadStepItem {
  id: string;
  text: string;
  cwEnabled: boolean;
  cwText: string;
  attachedImages: AttachedImageItem[];
  blueskyLabels: BlueskySelfLabel[];
  pollEnabled: boolean;
  pollChoices: string[];
  pollMultiple: boolean;
  pollExpiredAfter: number | null;
  pollExpirationMode: PollExpirationMode;
  pollCustomDays: number;
  pollCustomHours: number;
  pollCustomMinutes: number;
  pollExpiresAtLocal: string;
}

export const MAX_THREAD_STEPS = 15;

export interface ToastItem {
  id: string;
  type: ToastType;
  title?: string;
  message: string;
}

export interface DialogButton {
  label: string;
  variant?: 'fill' | 'border' | 'text' | 'error';
  onClick?: () => void | Promise<void>;
}

export interface DialogConfig {
  title: string;
  icon?: string;
  tone?: 'primary' | 'warning' | 'danger' | 'info';
  badgeText?: string;
  contentHtml?: string;
  contentText?: string;
  linkCard?: {
    label: string;
    title: string;
    url: string;
  };
  /** プライバシーポリシーへのリンクを表示するか */
  showPrivacyPolicy?: boolean;
  buttons: DialogButton[];
}

export interface AttachedImageItem {
  id: string;
  name: string;
  file: File;
  /** 初回アップロード時の未加工元画像ファイル（非破壊・何度でも再編集できるように保持） */
  rawFile: File;
  dataUrl: string;
  /** 一覧表示用の縮小サムネイル (ObjectURL)。生成前は undefined */
  thumbUrl?: string;
  compressedFile?: File;
  originalSize: number;
  compressedSize?: number;
  /** 編集モーダルで適用された加工ステート（再編集時に復元して継続編集が可能） */
  editState?: ImageEditState;
  /** BlossomsArchive Tools で編集・保存済みかどうか */
  isToolsEdited?: boolean;
  /** EXIF フレームが既に適用されているかどうか */
  hasExifFrame?: boolean;
  /** Misskeyドライブに既にアップロード済みのファイルID（設定時は再圧縮・再アップロード不要） */
  driveFileId?: string;
  /** Misskey向けの画像単位センシティブフラグ */
  isSensitive?: boolean;
  /** Misskeyドライブへのアップロード先フォルダID（null/undefined は最上位） */
  uploadFolderId?: string | null;
  /** Bluesky / Mastodon向けの画像代替テキスト (ALT) */
  alt?: string;
  /** ドライブ取得時の初期センシティブ状態（リセット時および更新判定用） */
  initialDriveSensitive?: boolean;
  /** 編集前のMisskeyドライブ情報（加工リセット時に元のドライブ画像へ戻すために保持） */
  originalDriveFile?: {
    id: string;
    url: string;
    thumbUrl: string;
    name: string;
    size: number;
  };
}

// 添付画像のサムネイル生成・事前圧縮を直列化するキュー
let attachProcessQueue: Promise<void> = Promise.resolve();

function revokeAttachedUrls(item: AttachedImageItem): void {
  if (item.dataUrl.startsWith('blob:')) URL.revokeObjectURL(item.dataUrl);
  if (item.thumbUrl && item.thumbUrl.startsWith('blob:')) URL.revokeObjectURL(item.thumbUrl);
}

export function visibilityNumToString(num: 1 | 2 | 3): VisibilityType {
  switch (num) {
    case 1:
      return 'public';
    case 2:
      return 'home';
    case 3:
      return 'followers';
    default:
      return 'public';
  }
}

interface AppContextValue {
  isInitializing: Accessor<boolean>;
  settings: Accessor<SettingRecord>;
  accounts: Accessor<AccountRecord[]>;
  currentUser: Accessor<AccountRecord | null>;
  currentView: Accessor<ViewType>;
  setCurrentView: (view: ViewType) => void;
  hasUnreadDm: Accessor<boolean>;
  setHasUnreadDm: (unread: boolean) => void;
  forceSetCurrentView: (view: ViewType) => void;

  // ノート下書き状態（画面切り替え時も保持）
  noteText: Accessor<string>;
  setNoteText: Setter<string>;
  cwText: Accessor<string>;
  setCwText: Setter<string>;
  cwEnabled: Accessor<boolean>;
  setCwEnabled: Setter<boolean>;
  pollEnabled: Accessor<boolean>;
  setPollEnabled: Setter<boolean>;
  pollChoices: Accessor<string[]>;
  setPollChoices: Setter<string[]>;
  pollMultiple: Accessor<boolean>;
  setPollMultiple: Setter<boolean>;
  pollExpiredAfter: Accessor<number | null>;
  setPollExpiredAfter: Setter<number | null>;
  pollExpirationMode: Accessor<PollExpirationMode>;
  setPollExpirationMode: Setter<PollExpirationMode>;
  pollCustomDays: Accessor<number>;
  setPollCustomDays: Setter<number>;
  pollCustomHours: Accessor<number>;
  setPollCustomHours: Setter<number>;
  pollCustomMinutes: Accessor<number>;
  setPollCustomMinutes: Setter<number>;
  pollExpiresAtLocal: Accessor<string>;
  setPollExpiresAtLocal: Setter<string>;
  resetPollState: () => void;
  visibility: Accessor<VisibilityType>;
  setVisibility: Setter<VisibilityType>;
  localOnly: Accessor<boolean>;
  setLocalOnly: Setter<boolean>;
  endMizuna: Accessor<boolean>;
  setEndMizuna: Setter<boolean>;
  selectedChannel: Accessor<MisskeyChannel | null>;
  setSelectedChannel: Setter<MisskeyChannel | null>;
  blueskyLabels: Accessor<BlueskySelfLabel[]>;
  setBlueskyLabels: Setter<BlueskySelfLabel[]>;
  attachedImages: Accessor<AttachedImageItem[]>;
  getCompressionProgress: (id: string) => number | undefined;
  addAttachedFiles: (fileList: FileList | File[]) => void;
  addAttachedDriveFiles: (driveFiles: MisskeyFile[]) => void;
  removeAttachedImage: (id: string) => void;
  setAttachedImageRawFile: (id: string, rawFile: File) => void;
  toggleAttachedImageSensitive: (id: string) => void;
  setAttachedImageUploadFolder: (id: string, folderId: string | null) => void;
  updateAttachedImageAlt: (id: string, alt: string) => void;
  updateAttachedImage: (
    id: string,
    file: File,
    editState?: ImageEditState,
    toolsMeta?: { appliedExifFrame?: boolean }
  ) => void;
  revertAttachedImage: (id: string) => void;
  reorderAttachedImages: (newOrderedIds: string[]) => void;
  moveAttachedImage: (id: string, direction: -1 | 1) => void;
  clearNoteForm: (showNotification?: boolean) => void;

  // スレッド投稿状態
  threadSteps: Accessor<ThreadStepItem[]>;
  activeThreadIndex: Accessor<number>;
  getAllThreadSteps: () => ThreadStepItem[];
  addThreadStep: () => void;
  switchThreadStep: (index: number) => void;
  removeThreadStep: (index: number) => void;
  moveThreadStep: (index: number, direction: -1 | 1) => void;
  consumeSentThreadPrefix: (sentCount: number) => void;

  // 下書き保存・復帰
  drafts: Accessor<DraftRecord[]>;
  draftCount: Accessor<number>;
  loadDrafts: () => Promise<void>;
  saveCurrentAsDraft: () => Promise<boolean>;
  restoreDraft: (draft: DraftRecord) => Promise<boolean>;
  deleteDraftById: (id: number) => Promise<void>;
  deleteAllDrafts: () => Promise<void>;
  pendingOpenDraftsModal: Accessor<boolean>;
  setPendingOpenDraftsModal: Setter<boolean>;

  // アカウント・設定操作
  startBlueskyOAuth: (identifierOrHost?: string) => Promise<void>;
  startMastodonOAuth: (instanceHost: string) => Promise<void>;
  reauthenticateAccount: (account: AccountRecord) => Promise<void>;
  isReauthenticating: Accessor<boolean>;
  switchAccount: (accountId: number, silent?: boolean) => Promise<void>;
  deleteSelectedAccounts: (accountIds: number[]) => Promise<void>;
  reorderAccounts: (newOrderedIds: number[]) => Promise<void>;
  updateSettings: (changes: Partial<SettingRecord>) => Promise<void>;
  updateAccountThemeColor: (accountId: number, themeColor?: string) => Promise<void>;
  isSyncingAccounts: Accessor<boolean>;
  syncAllAccounts: () => Promise<void>;
  syncCurrentAccount: () => Promise<void>;
  exportAccounts: () => Promise<void>;
  importAccountsFromFile: (file: File) => Promise<void>;
  exportSettings: () => Promise<void>;
  importSettingsFromFile: (file: File) => Promise<void>;
  reloadAccounts: () => Promise<AccountRecord[]>;

  // UI通知・ダイアログ
  toasts: Accessor<ToastItem[]>;
  showToast: (message: string, type?: ToastType, title?: string) => void;
  dismissToast: (id: string) => void;
  dialogConfig: Accessor<DialogConfig | null>;
  openDialog: (config: DialogConfig) => void;
  closeDialog: () => void;
  pushModalBackHandler: (handler: () => void) => () => void;

  // PWA アップデート制御
  hasPendingUpdate: Accessor<boolean>;
  availableUpdateVersion: Accessor<string | null>;
  isCheckingUpdate: Accessor<boolean>;
  updateCheckStatus: Accessor<'idle' | 'checking' | 'latest' | 'update_available' | 'error'>;
  resetUpdateCheckStatus: () => void;
  showUpdateBanner: Accessor<boolean>;
  dismissUpdateBanner: () => void;
  promptUpdateDialog: (worker?: ServiceWorker | null, forceDialog?: boolean) => void;
  applyPendingUpdate: () => void;
  checkForUpdate: () => Promise<void>;

  // リプライ制御
  replyTargetNote: Accessor<MisskeyNote | null>;
  setReplyTargetNote: Setter<MisskeyNote | null>;
  startReply: (note: MisskeyNote) => void;
  copyNoteToComposer: (
    note: MisskeyNote,
    options?: { deleteOriginalAfterPost?: boolean }
  ) => Promise<boolean>;
  cancelReply: () => void;
  repostDeleteTarget: Accessor<RepostDeleteTarget | null>;
  cancelRepostDelete: () => void;
  completeRepostDeleteIfNeeded: () => Promise<void>;

  // セッション内投稿失敗アカウント追跡
  failedPostAccountIds: Accessor<number[]>;
  setFailedPostAccountIds: Setter<number[]>;

  // 多言語対応 (i18n)
  t: (key: I18nKey, params?: Record<string, string | number>) => string;
}

export interface RepostDeleteTarget {
  noteId: string;
  accountId: number;
  summary: string;
}

const AppContext = createContext<AppContextValue>();

const VIEW_STORAGE_KEY = 'mizuna_current_view';
const VALID_VIEWS: ViewType[] = [
  'note',
  'dm',
  'accounts',
  'add_account',
  'settings',
  'shortcuts',
  'about',
  'announcements',
  'privacy',
  'history',
  'drive',
];

function getSavedView(): ViewType | null {
  const saved = safeSessionStorage.getItem(VIEW_STORAGE_KEY) as ViewType | null;
  if (saved && VALID_VIEWS.includes(saved)) {
    return saved;
  }
  return null;
}

function saveViewToSession(view: ViewType): void {
  safeSessionStorage.setItem(VIEW_STORAGE_KEY, view);
}

export function AppProvider(props: { children: JSX.Element }) {
  const [isInitializing, setIsInitializing] = createSignal(true);
  const [settings, setSettings] = createSignal<SettingRecord>({
    id: 1,
    ...DEFAULT_USER_SETTINGS,
  });
  const [accounts, setAccounts] = createSignal<AccountRecord[]>([]);
  const [currentUser, setCurrentUser] = createSignal<AccountRecord | null>(null);
  const [currentView, setCurrentViewSignal] = createSignal<ViewType>(getSavedView() ?? 'note');
  const [hasUnreadDm, setHasUnreadDm] = createSignal(false);

  const readDmUnreadFromStorage = (accountId?: number): boolean => {
    if (accountId === undefined) return false;
    try {
      const raw = safeLocalStorage.getItem(`mizuna_dm_convos_v1_${accountId}`);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) && parsed.some((c: any) => Boolean(c?.unread));
    } catch {
      return false;
    }
  };
  const [blueskyLabels, setBlueskyLabels] = createSignal<BlueskySelfLabel[]>([]);
  const [pendingOpenDraftsModal, setPendingOpenDraftsModal] = createSignal(false);

  const setCurrentViewInternal = (view: ViewType) => {
    setCurrentViewSignal(view);
    saveViewToSession(view);
  };

  // ノート入力状態
  const [noteText, setNoteText] = createSignal('');
  const [cwText, setCwText] = createSignal('');
  const [cwEnabled, setCwEnabled] = createSignal(false);
  const [pollEnabled, setPollEnabled] = createSignal(false);
  const [pollChoices, setPollChoices] = createSignal<string[]>(['', '']);
  const [pollMultiple, setPollMultiple] = createSignal(false);
  const [pollExpiredAfter, setPollExpiredAfter] = createSignal<number | null>(86400000);
  const [pollExpirationMode, setPollExpirationMode] = createSignal<PollExpirationMode>('preset');
  const [pollCustomDays, setPollCustomDays] = createSignal<number>(0);
  const [pollCustomHours, setPollCustomHours] = createSignal<number>(1);
  const [pollCustomMinutes, setPollCustomMinutes] = createSignal<number>(0);
  const [pollExpiresAtLocal, setPollExpiresAtLocal] = createSignal<string>('');

  const resetPollState = () => {
    setPollEnabled(false);
    setPollChoices(['', '']);
    setPollMultiple(false);
    setPollExpiredAfter(86400000);
    setPollExpirationMode('preset');
    setPollCustomDays(0);
    setPollCustomHours(1);
    setPollCustomMinutes(0);
    setPollExpiresAtLocal('');
  };
  const [visibility, setVisibility] = createSignal<VisibilityType>('public');
  const [localOnly, setLocalOnly] = createSignal(false);
  const [endMizuna, setEndMizuna] = createSignal(false);
  const [attachedImages, setAttachedImages] = createSignal<AttachedImageItem[]>([]);
  const [threadSteps, setThreadSteps] = createSignal<ThreadStepItem[]>([]);
  const [activeThreadIndex, setActiveThreadIndex] = createSignal(0);
  const [compressionProgressMap, setCompressionProgressMap] = createSignal<Record<string, number>>({});
  const getCompressionProgress = (id: string): number | undefined => compressionProgressMap()[id];
  const clearCompressionProgress = (id: string) => {
    setCompressionProgressMap((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  // 下書き状態
  const [drafts, setDrafts] = createSignal<DraftRecord[]>([]);
  const draftCount = () => drafts().length;

  // リプライ状態 (返信先ノート)
  const [replyTargetNote, setReplyTargetNote] = createSignal<MisskeyNote | null>(null);
  // 元投稿削除付き再投稿ターゲット
  const [repostDeleteTarget, setRepostDeleteTarget] = createSignal<RepostDeleteTarget | null>(null);
  // チャンネル投稿先 (Misskey)
  const [selectedChannel, setSelectedChannel] = createSignal<MisskeyChannel | null>(null);

  // トースト・ダイアログ状態
  const [toasts, setToasts] = createSignal<ToastItem[]>([]);
  const [dialogConfig, setDialogConfig] = createSignal<DialogConfig | null>(null);
  const [isSyncingAccounts, setIsSyncingAccounts] = createSignal(false);
  const [isReauthenticating, setIsReauthenticating] = createSignal(false);
  const [failedPostAccountIds, setFailedPostAccountIds] = createSignal<number[]>([]);

  const showToast = (message: string, type: ToastType = 'info', title?: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, type, title, message }]);
  };

  const dismissToast = (id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  };

  // ----------------------------------------------------
  // Android / ブラウザの戻るボタン (PopState) ハンドリング
  // ----------------------------------------------------
  const modalBackHandlers: Array<() => void> = [];
  let isPopStateActive = false;
  let ignorePopStateCount = 0;
  let isDialogPoppedByPopState = false;
  let lastBackPressTime = 0;

  const pushModalBackHandler = (handler: () => void): () => void => {
    if (typeof window === 'undefined') return () => {};

    let isPoppedByPopState = false;

    const wrappedHandler = () => {
      isPoppedByPopState = true;
      handler();
    };

    modalBackHandlers.push(wrappedHandler);
    try {
      window.history.pushState({ isModal: true }, '');
    } catch (e) {
      // ignore
    }

    let cleaned = false;
    return () => {
      if (cleaned) return;
      cleaned = true;
      const idx = modalBackHandlers.indexOf(wrappedHandler);
      if (idx !== -1) {
        modalBackHandlers.splice(idx, 1);
      }
      // Androidの戻るボタン(popstate)で既に閉じられた場合はブラウザ履歴が既に戻っているためback()不要
      // UIの閉じるボタンや背景タップで閉じられた場合のみ、pushされた履歴エントリを巻き戻す
      if (!isPoppedByPopState && typeof window !== 'undefined' && window.history.state?.isModal) {
        ignorePopStateCount += 1;
        window.history.back();
      }
    };
  };

  const openDialog = (config: DialogConfig) => {
    isDialogPoppedByPopState = false;
    setDialogConfig(config);
    if (typeof window !== 'undefined') {
      try {
        window.history.pushState({ isDialog: true }, '');
      } catch (e) {
        // ignore
      }
    }
  };

  const closeDialog = () => {
    // 既に閉じている場合は何もしない（二重呼び出しで history.back() が重複し、下層モーダルまで閉じるのを防ぐ）
    if (!dialogConfig()) return;
    setDialogConfig(null);
    if (!isDialogPoppedByPopState && typeof window !== 'undefined' && window.history.state?.isDialog) {
      ignorePopStateCount += 1;
      window.history.back();
    }
  };

  // 多言語翻訳ヘルパー（Solid.js のリアクティビティと連動し、言語切替時に最小コストで即座に反映）
  const t = (key: I18nKey, params?: Record<string, string | number>): string => {
    return translate(key, params, settings().language);
  };

  // PWA アップデート状態管理
  const [waitingWorker, setWaitingWorker] = createSignal<ServiceWorker | null>(null);
  const [hasPendingUpdate, setHasPendingUpdate] = createSignal(false);
  const [availableUpdateVersion, setAvailableUpdateVersion] = createSignal<string | null>(null);
  const [isCheckingUpdate, setIsCheckingUpdate] = createSignal(false);
  const [updateCheckStatus, setUpdateCheckStatus] = createSignal<'idle' | 'checking' | 'latest' | 'update_available' | 'error'>('idle');
  const [isApplyingUpdate, setIsApplyingUpdate] = createSignal(false);
  const [showUpdateBanner, setShowUpdateBanner] = createSignal(false);
  let activeSwRegistration: ServiceWorkerRegistration | null = null;
  let suppressNextControllerChange = false;

  /**
   * 待機中の Service Worker のバージョンを問い合わせる
   */
  const queryWorkerVersion = (worker: ServiceWorker): Promise<string | null> => {
    return new Promise((resolve) => {
      if (typeof MessageChannel === 'undefined') {
        resolve(null);
        return;
      }
      const channel = new MessageChannel();
      const timeout = setTimeout(() => {
        resolve(null);
      }, 1000);

      channel.port1.onmessage = (event) => {
        clearTimeout(timeout);
        resolve(event.data?.version || null);
      };

      try {
        worker.postMessage({ type: 'GET_VERSION' }, [channel.port2]);
      } catch {
        clearTimeout(timeout);
        resolve(null);
      }
    });
  };

  const dismissUpdateBanner = () => {
    setShowUpdateBanner(false);
  };

  /**
   * 軽量エンドポイント (/version.json) による最新バージョン自動確認
   * コアアセット等のダウンロードを行わず、わずか数十バイトで最新バージョンの有無のみを安全に確認
   */
  const checkVersionOnServer = async (silent = true): Promise<boolean> => {
    try {
      const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-cache' });
      if (!res.ok) {
        if (!silent) {
          setUpdateCheckStatus('error');
        }
        return false;
      }
      const data = await res.json();
      if (data && typeof data.version === 'string') {
        const isNewer = comparisonVersion(data.version, mizuna_options.mizuna_version) > 0;
        if (isNewer) {
          setAvailableUpdateVersion(data.version);
          setHasPendingUpdate(true);
          setShowUpdateBanner(true);
          if (!silent) {
            setUpdateCheckStatus('update_available');
            promptUpdateDialog(null, true);
          }
          return true;
        } else {
          setHasPendingUpdate(false);
          setShowUpdateBanner(false);
          if (!silent) {
            setUpdateCheckStatus('latest');
          }
          return false;
        }
      }
    } catch {
      if (!silent) {
        setUpdateCheckStatus('error');
      }
    }
    return false;
  };

  const MASTODON_OAUTH_PENDING_KEY = 'mizuna_mastodon_oauth_pending';

  const handleMastodonOAuthCallbackIfPresent = async (): Promise<boolean> => {
    if (typeof window === 'undefined') return false;
    const search = window.location.search;
    if (!search) return false;
    const rawPending = safeLocalStorage.getItem(MASTODON_OAUTH_PENDING_KEY);
    if (!rawPending) return false;

    const params = new URLSearchParams(search);
    const code = params.get('code');
    const state = params.get('state');
    if (!code || !state) return false;

    try {
      const pending = JSON.parse(rawPending) as {
        host: string;
        clientId: string;
        clientSecret: string;
        redirectUri: string;
        state: string;
      };
      if (pending.state !== state) {
        return false;
      }
      safeLocalStorage.removeItem(MASTODON_OAUTH_PENDING_KEY);

      const accessToken = await exchangeMastodonCode({
        host: pending.host,
        clientId: pending.clientId,
        clientSecret: pending.clientSecret,
        redirectUri: pending.redirectUri,
        code,
      });
      const profile = await fetchMastodonProfile(pending.host, accessToken);

      const existingAccounts = await db.account.toArray();
      const existing = existingAccounts.find(
        (acc) =>
          isMastodonAccount(acc) &&
          acc.address.toLowerCase() === pending.host.toLowerCase() &&
          ((profile.accountId && acc.mastodonAccountId === profile.accountId) ||
            acc.username.toLowerCase() === profile.username.toLowerCase())
      );

      let targetId: number;
      if (existing && typeof existing.id === 'number') {
        await db.account.update(existing.id, {
          platform: 'mastodon',
          token: accessToken,
          mastodonAccountId: profile.accountId,
          mastodonMaxChars: profile.maxChars,
          mastodonMaxMedia: profile.maxMedia,
          name: profile.name || profile.username,
          username: profile.username,
          address: pending.host,
          avatarurl: profile.avatarUrl || '/icon.png',
          add_mizuna_versinon: MIZUNA_VERSION,
        });
        targetId = existing.id;
      } else {
        targetId = (await db.account.add({
          platform: 'mastodon',
          token: accessToken,
          mastodonAccountId: profile.accountId,
          mastodonMaxChars: profile.maxChars,
          mastodonMaxMedia: profile.maxMedia,
          name: profile.name || profile.username,
          username: profile.username,
          address: pending.host,
          avatarurl: profile.avatarUrl || '/icon.png',
          add_mizuna_versinon: MIZUNA_VERSION,
        })) as number;
      }

      await updateSettingDb({ select_user: targetId });
      setSettings((prev) => ({ ...prev, select_user: targetId }));
      window.history.replaceState({}, document.title, '/');
      showToast(
        existing
          ? `@${profile.username}@${pending.host} (Mastodon) を更新しました！`
          : `@${profile.username}@${pending.host} (Mastodon) を追加しました！`,
        'success'
      );
      return true;
    } catch (err: any) {
      console.error('Mastodon OAuth callback error:', err);
      safeLocalStorage.removeItem(MASTODON_OAUTH_PENDING_KEY);
      window.history.replaceState({}, document.title, '/');
      showToast(err?.message || 'Mastodon 認証コールバックの処理に失敗しました', 'error');
      return false;
    }
  };

  const handleWaitingWorker = async (worker: ServiceWorker, forceDialog = false) => {
    const swVersion = await queryWorkerVersion(worker);

    // 待機中 SW のバージョンが現在実行中のアプリと同じ場合：
    // 画面は既に最新なのでアップデート通知は出さず、SW を静かにアクティブ化して待機状態を解消する
    if (swVersion && swVersion === mizuna_options.mizuna_version) {
      suppressNextControllerChange = true;
      try {
        worker.postMessage({ type: 'SKIP_WAITING' });
      } catch (e) {
        // ignore
      }
      setHasPendingUpdate(false);
      setWaitingWorker(null);
      return;
    }

    // 待機中 SW が現在アプリと異なる（新しい）場合：
    // ユーザーが更新を適用するまで待機させ、バナー／ダイアログを表示
    setWaitingWorker(worker);
    setHasPendingUpdate(true);
    promptUpdateDialog(worker, forceDialog);
  };

  const promptUpdateDialog = (worker?: ServiceWorker | null, forceDialog = false) => {
    // ヘッダー下の控えめバナーを表示
    setShowUpdateBanner(true);

    // 手動更新確認時や明示的ダイアログ要求時はモーダルダイアログを表示
    if (forceDialog) {
      openDialog({
        title: translate('update.found_title', undefined, settings().language as any),
        icon: 'system_update',
        tone: 'primary',
        badgeText: 'UPDATE',
        contentText: translate('update.found_desc', undefined, settings().language as any),
        buttons: [
          {
            label: translate('update.later', undefined, settings().language as any),
            variant: 'text',
            onClick: () => closeDialog(),
          },
          {
            label: translate('update.apply', undefined, settings().language as any),
            variant: 'fill',
            onClick: () => {
              closeDialog();
              applyPendingUpdate();
            },
          },
        ],
      });
    }
  };

  /**
   * ユーザー主導によるアップデート適用
   * ここで初めて最新版の Service Worker をダウンロード・更新し、適用リロードを行う
   */
  const applyPendingUpdate = async () => {
    if (isApplyingUpdate()) return;
    setIsApplyingUpdate(true);
    suppressNextControllerChange = false;

    // アップデート適用直後フラグを保存（リロード後にリリースノートを自動表示するため）
    safeLocalStorage.setItem('mizuna_show_release_notes_after_update', 'true');
    showToast('最新版を適用しています...', 'info');

    const doReload = () => {
      window.location.reload();
    };

    const worker = waitingWorker() || activeSwRegistration?.waiting;
    if (worker) {
      try {
        worker.postMessage({ type: 'SKIP_WAITING' });
      } catch (err) {
        console.error('SKIP_WAITING postMessage error:', err);
      }
      setTimeout(doReload, 600);
      return;
    }

    // 待機中ワーカーがまだダウンロードされていない場合、手動で Service Worker の更新を開始
    try {
      if ('serviceWorker' in navigator && navigator.serviceWorker) {
        let resolved = false;

        const handleInstalledWorker = (w: ServiceWorker) => {
          if (resolved) return;
          resolved = true;
          try {
            w.postMessage({ type: 'SKIP_WAITING' });
          } catch {}
          setTimeout(doReload, 500);
        };

        // updateViaCache: 'none' を指定してブラウザの HTTP キャッシュをバイパスし、確実に最新の sw.js を取得
        const reg =
          (await navigator.serviceWorker.register?.('/sw.js', { updateViaCache: 'none' })) ||
          activeSwRegistration ||
          (await navigator.serviceWorker.getRegistration?.());

        if (reg) {
          if (reg.waiting) {
            handleInstalledWorker(reg.waiting);
            return;
          }

          const onStateChange = (w: ServiceWorker) => {
            if (w.state === 'installed') {
              handleInstalledWorker(w);
            }
          };

          reg.addEventListener?.('updatefound', () => {
            const installing = reg.installing;
            if (installing) {
              installing.addEventListener('statechange', () => onStateChange(installing));
            }
          });

          if (reg.installing) {
            reg.installing.addEventListener?.('statechange', () => onStateChange(reg.installing!));
          }

          await reg.update?.();

          if (reg.waiting) {
            handleInstalledWorker(reg.waiting);
            return;
          }

          // 3秒経ってもイベントが完了しない場合のフォールバック（リロード）
          setTimeout(() => {
            if (!resolved) {
              doReload();
            }
          }, 3000);
          return;
        }
      }
    } catch (e) {
      console.error('applyPendingUpdate error:', e);
    }

    doReload();
  };

  /**
   * 「更新を確認」ボタン押下時の手動チェック
   */
  const checkForUpdate = async () => {
    if (isCheckingUpdate()) return;
    setIsCheckingUpdate(true);
    setUpdateCheckStatus('checking');

    try {
      await checkVersionOnServer(false);
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  const resetUpdateCheckStatus = () => {
    setUpdateCheckStatus('idle');
  };

  const setCurrentView = (view: ViewType) => {
    const target =
      accounts().length === 0 &&
      view !== 'add_account' &&
      view !== 'shortcuts' &&
      view !== 'about' &&
      view !== 'announcements' &&
      view !== 'privacy'
        ? 'add_account'
        : view;

    if (target === currentView()) return;

    if (typeof window !== 'undefined') {
      try {
        window.history.pushState({ view: target }, '');
      } catch (e) {
        // ignore
      }
    }
    setCurrentViewInternal(target);
  };

  /**
   * Web Share Target から渡された共有データをフォームに反映する
   */
  const applyWebShareTargetToForm = async () => {
    const data = getWebShareTargetStorage();
    if (data) {
      setNoteText(combineNoteWithShareData(noteText(), data));
    }
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        if (url.searchParams.get('share_target') === '1') {
          url.searchParams.delete('share_target');
          window.history.replaceState({}, '', url.toString());
          const payload = await consumePostShareTargetPayload();
          if (payload.data) {
            setNoteText(combineNoteWithShareData(noteText(), payload.data));
          }
          if (payload.files.length > 0) {
            addAttachedFiles(payload.files);
          }
        }
      } catch {
        // ignore
      }
    }
  };

  /**
   * アカウントの並び順 (account_order) に基づいてソート
   */
  const sortAccountsByOrder = (accountList: AccountRecord[], order: number[]): AccountRecord[] => {
    if (!order || order.length === 0) return accountList;
    const orderMap = new Map(order.map((id, index) => [id, index]));
    return [...accountList].sort((a, b) => {
      const orderA = a.id !== undefined && orderMap.has(a.id) ? orderMap.get(a.id)! : 999999;
      const orderB = b.id !== undefined && orderMap.has(b.id) ? orderMap.get(b.id)! : 999999;
      if (orderA !== orderB) return orderA - orderB;
      return (a.id ?? 0) - (b.id ?? 0);
    });
  };

  /**
   * アカウント一覧と選択中ユーザーをDBから再読み込み
   */
  const reloadAccounts = async () => {
    const allAccounts = await db.account.orderBy('id').toArray();
    const sortedAccounts = sortAccountsByOrder(allAccounts, settings().account_order ?? []);
    setAccounts(sortedAccounts);

    if (sortedAccounts.length === 0) {
      setCurrentUser(null);
      setHasUnreadDm(false);
      await applyThemeAndMode(settings(), undefined);
      return [];
    }

    const selectedId = settings().select_user;
    const matched = sortedAccounts.find((a) => a.id === selectedId);
    if (matched) {
      setCurrentUser(matched);
      setHasUnreadDm(readDmUnreadFromStorage(matched.id));
      await applyThemeAndMode(settings(), matched.avatarurl, matched.address, matched.themeColor);
    } else {
      const firstAccount = sortedAccounts[0];
      if (firstAccount && firstAccount.id !== undefined) {
        await updateSettingDb({ select_user: firstAccount.id });
        setSettings((prev) => ({ ...prev, select_user: firstAccount.id! }));
        setCurrentUser(firstAccount);
        setHasUnreadDm(readDmUnreadFromStorage(firstAccount.id));
        await applyThemeAndMode(
          { ...settings(), select_user: firstAccount.id },
          firstAccount.avatarurl,
          firstAccount.address,
          firstAccount.themeColor
        );
      }
    }
    return sortedAccounts;
  };

  /**
   * MiAuthコールバック (?session=...) の処理
   */
  const handleMiAuthCallbackIfPresent = async (): Promise<boolean> => {
    const search = typeof window !== 'undefined' ? window.location.search : '';
    if (!search || !search.includes('session=')) {
      return false;
    }

    const sessionId = new URLSearchParams(search).get('session');
    const address = safeLocalStorage.getItem('add_server_address');

    if (!sessionId || !address) {
      window.history.replaceState({}, document.title, '/');
      return false;
    }

    try {
      const data = await checkMiAuthSession(address, sessionId);
      const user = data.user;
      const token = data.token;
      if (!data.ok || !token || !user) {
        showToast('アカウント認証に失敗しました', 'error');
        window.history.replaceState({}, document.title, '/');
        return false;
      }

      const cleanAddress = address.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');

      // 既存アカウントの存在チェック (同一サーバー・同一ユーザー名)
      const existingAccounts = await db.account.toArray();
      const existingAccount = existingAccounts.find(
        (acc) =>
          acc.username.toLowerCase() === user.username.toLowerCase() &&
          acc.address.toLowerCase() === cleanAddress.toLowerCase()
      );

      let targetId: number | undefined;
      const isExisting = Boolean(existingAccount && existingAccount.id !== undefined);

      if (isExisting && existingAccount?.id !== undefined) {
        // 同一アカウントが存在する場合は、トークンや最新バージョン情報を上書き更新
        await db.account.update(existingAccount.id, {
          token,
          name: user.name || user.username,
          avatarurl: user.avatarUrl,
          add_mizuna_versinon: MIZUNA_VERSION,
        });
        targetId = existingAccount.id;
      } else {
        // 新規アカウントとして追加
        const newId = await db.account.add({
          token,
          name: user.name || user.username,
          username: user.username,
          address: cleanAddress,
          avatarurl: user.avatarUrl,
          add_mizuna_versinon: MIZUNA_VERSION,
        });
        if (typeof newId === 'number') {
          targetId = newId;
        }
      }

      // 追加・更新したアカウントをアクティブにする
      if (typeof targetId === 'number') {
        await updateSettingDb({ select_user: targetId });
        setSettings((prev) => ({ ...prev, select_user: targetId }));
      }

      safeLocalStorage.removeItem('add_server_address');
      window.history.replaceState({}, document.title, '/');
      showToast(
        isExisting ? 'アカウント情報を更新しました！' : 'アカウントを追加しました！',
        'success'
      );
      return true;
    } catch (err) {
      console.error('MiAuth check error:', err);
      showToast('アカウント情報の取得に失敗しました', 'error');
      window.history.replaceState({}, document.title, '/');
      return false;
    }
  };

  /**
   * Bluesky OAuth コールバック (?code=...&state=...) の処理
   */
  const handleBlueskyOAuthCallbackIfPresent = async (): Promise<boolean> => {
    const search = typeof window !== 'undefined' ? window.location.search : '';
    if (!search || (!search.includes('code=') && !search.includes('error='))) {
      return false;
    }
    const params = new URLSearchParams(search);
    if (!params.has('state')) {
      return false;
    }

    try {
      const result = await completeBlueskyOAuthCallback(search);
      const existingAccounts = await db.account.toArray();
      const existing = existingAccounts.find(
        (acc) =>
          isBlueskyAccount(acc) &&
          ((result.did && acc.did === result.did) ||
            (acc.username.toLowerCase() === result.handle.toLowerCase() &&
              acc.address.toLowerCase() === result.pdsHost.toLowerCase()))
      );

      let targetId: number;
      if (existing && typeof existing.id === 'number') {
        await db.account.update(existing.id, {
          platform: 'bluesky',
          authMethod: 'oauth',
          token: result.accessToken,
          refreshToken: result.refreshToken,
          did: result.did,
          dpopPublicJwk: result.dpopPublicJwk,
          dpopPrivateJwk: result.dpopPrivateJwk,
          oauthTokenEndpoint: result.tokenEndpoint,
          oauthIssuer: result.issuer,
          oauthClientId: result.clientId,
          dpopNonce: result.dpopNonce,
          name: result.displayName || result.handle,
          username: result.handle,
          address: result.pdsHost,
          avatarurl: result.avatarUrl || '/icon.png',
          add_mizuna_versinon: MIZUNA_VERSION,
        });
        targetId = existing.id;
      } else {
        targetId = (await db.account.add({
          platform: 'bluesky',
          authMethod: 'oauth',
          token: result.accessToken,
          refreshToken: result.refreshToken,
          did: result.did,
          dpopPublicJwk: result.dpopPublicJwk,
          dpopPrivateJwk: result.dpopPrivateJwk,
          oauthTokenEndpoint: result.tokenEndpoint,
          oauthIssuer: result.issuer,
          oauthClientId: result.clientId,
          dpopNonce: result.dpopNonce,
          name: result.displayName || result.handle,
          username: result.handle,
          address: result.pdsHost,
          avatarurl: result.avatarUrl || '/icon.png',
          add_mizuna_versinon: MIZUNA_VERSION,
        })) as number;
      }

      await updateSettingDb({ select_user: targetId });
      setSettings((prev) => ({ ...prev, select_user: targetId }));
      window.history.replaceState({}, document.title, '/');
      showToast(
        existing
          ? `@${result.handle} (Bluesky) を更新しました！`
          : `@${result.handle} (Bluesky) を追加しました！`,
        'success'
      );
      return true;
    } catch (err: any) {
      console.error('Bluesky OAuth callback error:', err);
      showToast(err?.message || 'Bluesky OAuth 認証に失敗しました', 'error');
      window.history.replaceState({}, document.title, '/');
      return false;
    }
  };

  /**
   * リリースノートの更新チェック
   */
  const checkNewReleaseNote = async (currentSettings: SettingRecord) => {
    let forceShowAfterUpdate = safeLocalStorage.getItem('mizuna_show_release_notes_after_update') === 'true';
    if (forceShowAfterUpdate) {
      safeLocalStorage.removeItem('mizuna_show_release_notes_after_update');
    }

    // 初回起動時のウェルカムポップアップ表示
    if (currentSettings.is_check_releasenote === null && !forceShowAfterUpdate) {
      openDialog({
        title: `${mizuna_options.app_name} へようこそ`,
        icon: 'celebration',
        tone: 'primary',
        badgeText: 'WELCOME',
        contentText:
          'Mizuna は投稿機能のみに特化し、通信量削減と快適な操作性に重点を置いた SNS クライアントです。',
        showPrivacyPolicy: true,
        buttons: [
          {
            label: 'はじめる',
            variant: 'fill',
            onClick: async () => {
              await updateSettingDb({ is_check_releasenote: mizuna_options.mizuna_version });
              setSettings((prev) => ({
                ...prev,
                is_check_releasenote: mizuna_options.mizuna_version,
              }));
              closeDialog();
            },
          },
        ],
      });
      return;
    }

    // アップデート適用直後（ユーザーが更新を適用してリロードされた後）にのみダイアログを表示
    if (forceShowAfterUpdate) {
      let latestPost: { title: string; link: string } | null = null;
      try {
        latestPost = await fetchLatestReleaseNote();
      } catch (err) {
        console.error('リリースノートの取得に失敗しました:', err);
      }

      openDialog({
        title: 'Mizuna がアップデートされました',
        icon: 'celebration',
        tone: 'primary',
        badgeText: `VERSION ${mizuna_options.mizuna_version}`,
        contentText: `いつもご利用ありがとうございます。Mizuna v${mizuna_options.mizuna_version} への更新が完了しました。新機能や改善点についてはリリースノートをご覧ください。`,
        linkCard: {
          label: 'RELEASE NOTE',
          title: latestPost?.title || `Mizuna v${mizuna_options.mizuna_version} リリースノート`,
          url: latestPost?.link || 'https://github.com/MizuiMiduki/Mizuna/releases',
        },
        buttons: [
          {
            label: '確認してはじめる',
            variant: 'fill',
            onClick: async () => {
              await updateSettingDb({ is_check_releasenote: mizuna_options.mizuna_version });
              setSettings((prev) => ({
                ...prev,
                is_check_releasenote: mizuna_options.mizuna_version,
              }));
            },
          },
        ],
      });
    }
  };

  // 初回マウント時の初期化フロー
  onSettled(() => {
    // オンライン・オフライン検知
    const handleOnline = () => {
      showToast('インターネット接続が回復しました', 'success');
    };
    const handleOffline = () => {
      showToast('ネットワークが切断されました（オフライン）', 'warning');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    // OSのカラースキーム変更を監視（端末設定モード時）
    const mediaQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;
    const handleSchemeChange = () => {
      if (settings().is_darkmode === 2) {
        applyThemeAndMode(
          settings(),
          currentUser()?.avatarurl,
          currentUser()?.address,
          currentUser()?.themeColor
        );
      }
    };
    mediaQuery?.addEventListener?.('change', handleSchemeChange);

    // Service Worker の登録とPWA更新待機監視
    let handleControllerChange: (() => void) | null = null;
    if (typeof window !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker) {
      let isRefreshing = false;
      handleControllerChange = () => {
        if (suppressNextControllerChange) {
          suppressNextControllerChange = false;
          return;
        }
        if (isRefreshing) return;
        isRefreshing = true;
        window.location.reload();
      };
      navigator.serviceWorker.addEventListener?.('controllerchange', handleControllerChange);

      const setupRegistration = (registration: ServiceWorkerRegistration) => {
        activeSwRegistration = registration;

        // 前回の起動などで既に待機状態のワーカーがいる場合
        if (registration.waiting && navigator.serviceWorker.controller) {
          handleWaitingWorker(registration.waiting);
        }

        // 新しいService Workerのインストールを検知
        registration.addEventListener?.('updatefound', () => {
          const installingWorker = registration.installing;
          if (!installingWorker) return;

          installingWorker.addEventListener?.('statechange', () => {
            if (
              installingWorker.state === 'installed' &&
              navigator.serviceWorker.controller
            ) {
              // 新しいバージョンがインストール完了＆待機状態（ユーザーの選択待ち）
              handleWaitingWorker(installingWorker);
            }
          });
        });
      };

      // 既存の登録を確認。すでに登録済みの場合は register を呼ばず、勝手なバックグラウンドダウンロード・更新を抑止する
      navigator.serviceWorker
        .getRegistration?.()
        .then((existingReg) => {
          if (existingReg) {
            setupRegistration(existingReg);
          } else {
            // 初回起動時のみ Service Worker を登録
            navigator.serviceWorker
              .register?.('/sw.js', { updateViaCache: 'all' })
              ?.then(setupRegistration)
              ?.catch((error) => {
                console.error('Service Worker registration error:', error);
              });
          }
        })
        .catch(() => {
          navigator.serviceWorker
            .register?.('/sw.js', { updateViaCache: 'all' })
            ?.then(setupRegistration)
            ?.catch((error) => {
              console.error('Service Worker registration error:', error);
            });
        });
    }

    // 起動時にサーバー上の最新バージョン情報を軽量チェック（アップデートの有無を自動検知）
    checkVersionOnServer(true);

    if (mizuna_options.maintenance) {
      window.location.replace(`${mizuna_options.mizuna_address}/maintenance.html`);
      return;
    }

    // キャッシュクリア等のリロードパラメータがあればURLをクリーンアップ
    if (typeof window !== 'undefined' && window.location.search.includes('reload=')) {
      const cleanUrl = window.location.pathname + window.location.hash;
      window.history.replaceState({}, document.title, cleanUrl || '/');
    }

    let handlePopState: ((e: PopStateEvent) => void) | null = null;
    // Android / ブラウザの戻る操作 (PopState) をハンドリング
    if (typeof window !== 'undefined') {
      try {
        window.history.replaceState({ view: currentView(), isRoot: true }, '');
      } catch (e) {
        // ignore
      }

      handlePopState = (e: PopStateEvent) => {
        // UI操作（閉じるボタンや背景タップ）によってプログラムで history.back() された時は何もしない
        if (ignorePopStateCount > 0) {
          ignorePopStateCount -= 1;
          return;
        }

        isPopStateActive = true;
        try {
          // 1. 最優先：ダイアログが開いている場合はダイアログを閉じる
          if (dialogConfig()) {
            isDialogPoppedByPopState = true;
            setDialogConfig(null);
            return;
          }

          // 2. モーダル（画像編集、画像プレビュー等）が開いている場合は最新のものを閉じる
          if (modalBackHandlers.length > 0) {
            const handler = modalBackHandlers.pop();
            if (handler) {
              handler();
              return;
            }
          }

          // 3. サブ画面（設定、アカウント、お知らせ等）にいる場合はホーム画面（アカウント未登録時はadd_account）に戻る
          const homeTarget: ViewType = accounts().length > 0 ? 'note' : 'add_account';
          if (currentView() !== homeTarget) {
            setCurrentViewInternal(homeTarget);
            return;
          }

          // 4. ホーム画面（note）にいる場合：誤終了防止（二度押しで終了）
          const now = Date.now();
          if (now - lastBackPressTime < 2000) {
            return;
          }

          lastBackPressTime = now;
          showToast(t('common.exit_confirm') || 'もう一度「戻る」を押すと終了します', 'info');
          try {
            window.history.pushState({ view: 'note', isRoot: true }, '');
          } catch (e) {
            // ignore
          }
        } finally {
          setTimeout(() => {
            isPopStateActive = false;
          }, 50);
        }
      };

      if ('scrollRestoration' in window.history) {
        window.history.scrollRestoration = 'manual';
      }
      window.addEventListener('popstate', handlePopState);
    }

    void (async () => {
      // Canary / 本番のタイトル・PWAマニフェスト同期
      document.title = `${mizuna_options.app_name} - 投稿専用SNSクライアント`;
      const appleMeta = document.querySelector('meta[name="apple-mobile-web-app-title"]');
      if (appleMeta) {
        appleMeta.setAttribute('content', mizuna_options.app_name);
      }
      const manifestLink = document.getElementById('mizuna-manifest-link');
      if (manifestLink) {
        manifestLink.setAttribute(
          'href',
          mizuna_options.is_canary ? '/manifest-canary.json' : '/manifest.json'
        );
      }

      const hasPostShareParam =
        typeof window !== 'undefined' &&
        new URLSearchParams(window.location.search).get('share_target') === '1';
      const hasShareParams = captureWebShareTargetFromUrl() || hasPostShareParam;
      const savedView = getSavedView();

      try {
        const loadedSettings = await loadOrCreateSettings();
        setSettings(loadedSettings);
        applyCustomCss(loadedSettings.custom_css ?? '');
        setVisibility(visibilityNumToString(loadedSettings.default_visibility));
        setLocalOnly(Boolean(loadedSettings.default_local_only));
        setEndMizuna(loadedSettings.is_note_end_mizuna);

        // MiAuth / Mastodon OAuth / Bluesky OAuth のコールバックがあれば処理
        const addedViaMiAuth = await handleMiAuthCallbackIfPresent();
        const addedViaMastodonOAuth = addedViaMiAuth
          ? false
          : await handleMastodonOAuthCallbackIfPresent();
        const addedViaBlueskyOAuth =
          addedViaMiAuth || addedViaMastodonOAuth
            ? false
            : await handleBlueskyOAuthCallbackIfPresent();

        const shortcutAction =
          typeof window !== 'undefined' ? parsePwaShortcutParam(window.location.search) : null;
        if (shortcutAction === 'clear_cache') {
          await clearAppCacheAndReload();
          return;
        }
        if (shortcutAction && typeof window !== 'undefined') {
          try {
            const cleanUrl = new URL(window.location.href);
            cleanUrl.searchParams.delete('shortcut');
            window.history.replaceState({}, '', cleanUrl.toString());
          } catch {
            // ignore
          }
        }

        // アカウント読み込み
        const loadedAccounts = await reloadAccounts();

        if (loadedAccounts && loadedAccounts.length > 0) {
          await applyWebShareTargetToForm();
          if (shortcutAction === 'history') {
            setCurrentViewInternal('history');
          } else if (shortcutAction === 'accounts') {
            setCurrentViewInternal('accounts');
          } else if (shortcutAction === 'drafts') {
            setCurrentViewInternal('note');
            setPendingOpenDraftsModal(true);
          } else if (addedViaMiAuth || addedViaMastodonOAuth || addedViaBlueskyOAuth || hasShareParams) {
            setCurrentViewInternal('note');
          } else if (savedView && savedView !== 'add_account') {
            setCurrentViewInternal(savedView);
          } else {
            setCurrentViewInternal('note');
          }
        } else {
          if (savedView === 'shortcuts' || savedView === 'about') {
            setCurrentViewInternal(savedView);
          } else {
            setCurrentViewInternal('add_account');
          }
        }

        // リリースノート確認
        await checkNewReleaseNote(loadedSettings);

        // 下書きのロード
        await loadDrafts();
      } catch (err) {
        console.error('Initialization failed:', err);
        showToast('データベースの読み込みに失敗しました', 'error');
      } finally {
        setIsInitializing(false);
      }
    })();

    return () => {
      try {
        mediaQuery?.removeEventListener?.('change', handleSchemeChange);
      } catch {
        // テスト環境等のティアダウン時は無視
      }
      if (typeof window !== 'undefined') {
        try {
          window.removeEventListener('online', handleOnline);
          window.removeEventListener('offline', handleOffline);
          if (
            'serviceWorker' in navigator &&
            navigator.serviceWorker?.removeEventListener &&
            handleControllerChange
          ) {
            navigator.serviceWorker.removeEventListener(
              'controllerchange',
              handleControllerChange
            );
          }
          if (handlePopState) {
            window.removeEventListener('popstate', handlePopState);
          }
        } catch {
          // 無視
        }
      }
    };
  });

  const createVideoThumbnailUrl = (objectUrl: string): Promise<string | undefined> => {
    if (typeof document === 'undefined') return Promise.resolve(undefined);
    return new Promise((resolve) => {
      const video = document.createElement('video');
      let settled = false;
      const finish = (result: string | undefined) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearTimeout(seekFallbackTimer);
        video.removeAttribute('src');
        video.load();
        resolve(result);
      };
      let seekFallbackTimer: ReturnType<typeof setTimeout> | undefined;
      const captureFrame = () => {
        clearTimeout(seekFallbackTimer);
        try {
          const w = video.videoWidth;
          const h = video.videoHeight;
          if (!w || !h) {
            finish(undefined);
            return;
          }
          const maxDim = 480;
          const scale = Math.min(1, maxDim / Math.max(w, h));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(w * scale));
          canvas.height = Math.max(1, Math.round(h * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            finish(undefined);
            return;
          }
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          canvas.toBlob(
            (blob) => {
              finish(blob ? URL.createObjectURL(blob) : undefined);
            },
            'image/webp',
            0.8
          );
        } catch {
          finish(undefined);
        }
      };
      const timer = setTimeout(() => {
        if (video.readyState >= 2 && video.videoWidth > 0) {
          captureFrame();
        } else {
          finish(undefined);
        }
      }, 6000);
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.onloadeddata = () => {
        try {
          if (video.duration && Number.isFinite(video.duration) && video.duration > 0.2) {
            video.currentTime = Math.min(0.1, video.duration / 2);
            seekFallbackTimer = setTimeout(() => captureFrame(), 1200);
            return;
          }
          captureFrame();
        } catch {
          captureFrame();
        }
      };
      video.onseeked = captureFrame;
      video.onerror = () => finish(undefined);
      video.src = objectUrl;
      video.load();
    });
  };

  const processThumbnailAndCompression = async (
    id: string,
    file: File,
    fallbackUrl: string
  ) => {
    if (isVideoMimeType(file.type, file.name)) {
      const compressionEnabled = settings().video_compression_enabled !== false;
      const videoRate = Math.min(90, Math.max(0, settings().video_compression_rate ?? 25));

      const updateAttachedItemEverywhere = (
        targetId: string,
        updater: (img: AttachedImageItem) => AttachedImageItem
      ) => {
        setAttachedImages((prev) => prev.map((img) => (img.id === targetId ? updater(img) : img)));
        setThreadSteps((prev) =>
          prev.length === 0
            ? prev
            : prev.map((step) => ({
                ...step,
                attachedImages: step.attachedImages.map((img) =>
                  img.id === targetId ? updater(img) : img
                ),
              }))
        );
      };

      const thumbTask = createVideoThumbnailUrl(fallbackUrl).then((videoThumb) => {
        let alive = false;
        updateAttachedItemEverywhere(id, (img) => {
          alive = true;
          return {
            ...img,
            thumbUrl: videoThumb,
          };
        });
        if (!alive && videoThumb) {
          URL.revokeObjectURL(videoThumb);
        }
        return alive;
      });

      if (!compressionEnabled) {
        await thumbTask;
        updateAttachedItemEverywhere(id, (img) => ({
          ...img,
          compressedFile: file,
          compressedSize: file.size,
        }));
        return;
      }

      let lastProgress = -1;
      const compressTask = compressVideo(file, {
        ...resolveVideoCompressionOptions(100 - videoRate),
        onProgress: (progress) => {
          if (progress === lastProgress) return;
          lastProgress = progress;
          setCompressionProgressMap((prev) =>
            prev[id] === progress ? prev : { ...prev, [id]: progress }
          );
        },
      }).then((compressedVideo) => {
        clearCompressionProgress(id);
        updateAttachedItemEverywhere(id, (img) => ({
          ...img,
          compressedFile: compressedVideo,
          compressedSize: compressedVideo.size,
        }));
      });

      await Promise.all([thumbTask, compressTask]);
      return;
    }

    // 画像・動画以外の一般ファイルはサムネイル生成・圧縮を行わずそのまま添付する
    if (!isImageMimeType(file.type, file.name)) {
      const targetUpdater = (img: AttachedImageItem): AttachedImageItem => ({
        ...img,
        compressedFile: file,
        compressedSize: file.size,
      });
      setAttachedImages((prev) => prev.map((img) => (img.id === id ? targetUpdater(img) : img)));
      setThreadSteps((prev) =>
        prev.length === 0
          ? prev
          : prev.map((step) => ({
              ...step,
              attachedImages: step.attachedImages.map((img) =>
                img.id === id ? targetUpdater(img) : img
              ),
            }))
      );
      return;
    }

    const thumbUrl = (await createThumbnailUrl(file)) ?? fallbackUrl;
    let alive = false;
    setAttachedImages((prev) =>
      prev.map((img) => {
        if (img.id !== id) return img;
        alive = true;
        return { ...img, thumbUrl };
      })
    );
    if (!alive) {
      setThreadSteps((prev) =>
        prev.length === 0
          ? prev
          : prev.map((step) => ({
              ...step,
              attachedImages: step.attachedImages.map((img) => {
                if (img.id !== id) return img;
                alive = true;
                return { ...img, thumbUrl };
              }),
            }))
      );
    }
    if (!alive) {
      if (thumbUrl !== fallbackUrl) URL.revokeObjectURL(thumbUrl);
      return;
    }

    if (settings().image_compression_enabled === false || file.type === 'image/webp') {
      const doneUpdater = (img: AttachedImageItem): AttachedImageItem => ({
        ...img,
        compressedFile: file,
        compressedSize: file.size,
      });
      setAttachedImages((prev) => prev.map((img) => (img.id === id ? doneUpdater(img) : img)));
      setThreadSteps((prev) =>
        prev.length === 0
          ? prev
          : prev.map((step) => ({
              ...step,
              attachedImages: step.attachedImages.map((img) =>
                img.id === id ? doneUpdater(img) : img
              ),
            }))
      );
      return;
    }

    try {
      const imageRate = Math.min(90, Math.max(0, settings().image_compression_rate ?? 25));
      const imageQuality = Math.min(1, Math.max(0.1, (100 - imageRate) / 100));
      const compressed = await compressAndConvertToWebP(file, imageQuality);
      const doneUpdater = (img: AttachedImageItem): AttachedImageItem => ({
        ...img,
        compressedFile: compressed,
        compressedSize: compressed.size,
      });
      setAttachedImages((prev) => prev.map((img) => (img.id === id ? doneUpdater(img) : img)));
      setThreadSteps((prev) =>
        prev.length === 0
          ? prev
          : prev.map((step) => ({
              ...step,
              attachedImages: step.attachedImages.map((img) =>
                img.id === id ? doneUpdater(img) : img
              ),
            }))
      );
    } catch (err) {
      console.warn('Pre-compression failed:', err);
    }
  };

  // 添付ファイル（画像・動画・一般ファイル）の追加（Base64変換ではなくゼロコピーの ObjectURL を使用してCPU・メモリ・バッテリー消費を削減）
  const addAttachedFiles = (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const current = attachedImages();
    if (current.length + incoming.length > 16) {
      showToast('ファイルは16個までです', 'error', 'ファイル選択エラー');
      return;
    }

    const newItems: AttachedImageItem[] = incoming.map((file) => ({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      name: file.name,
      file,
      rawFile: file,
      dataUrl: URL.createObjectURL(file),
      originalSize: file.size,
    }));

    // 自動署名・透かし付与の設定を確認
    const sigPos = settings().signature_position ?? settings().watermark_position;
    const shouldAutoSignature = sigPos && sigPos !== 'none';
    const user = currentUser();
    const defaultUserText = user ? `@${user.username}@${user.address}` : '';
    const signatureText = settings().signature_text?.trim() || settings().watermark_text?.trim() || defaultUserText;

    const shouldAutoWatermark = settings().watermark_enabled === true;
    const watermarkText = settings().watermark_text?.trim() || defaultUserText || '@username@instance';
    const watermarkPattern = settings().watermark_pattern ?? 'diagonal';

    // サムネイル生成とWebP事前圧縮は、原寸デコードのピークメモリを抑えるため1枚ずつ直列に処理する
    newItems.forEach((item) => {
      attachProcessQueue = attachProcessQueue.then(async () => {
        let activeFile = item.file;
        let activeDataUrl = item.dataUrl;

        // 設定で署名または透かし付与が有効化されている場合、画像のみ自動で合成
        const isImageFile = isImageMimeType(activeFile.type, activeFile.name);
        if (isImageFile && ((shouldAutoSignature && signatureText) || (shouldAutoWatermark && watermarkText))) {
          try {
            const processed = await editImageOptimized(activeFile, {
              signature: shouldAutoSignature && signatureText ? {
                text: signatureText,
                position: sigPos,
                opacity: 0.85,
              } : null,
              watermark: shouldAutoWatermark && watermarkText ? {
                text: watermarkText,
                pattern: watermarkPattern,
                opacity: (settings().watermark_opacity ?? 22) / 100,
              } : null,
            });
            const oldDataUrl = activeDataUrl;
            activeDataUrl = URL.createObjectURL(processed);
            activeFile = processed;

            setAttachedImages((prev) =>
              prev.map((img) =>
                img.id === item.id
                  ? {
                      ...img,
                      file: activeFile,
                      dataUrl: activeDataUrl,
                      originalSize: activeFile.size,
                      editState: {
                        rotation: 0,
                        flipX: false,
                        brightness: 100,
                        contrast: 100,
                        saturation: 100,
                        aspectRatio: 'free',
                        cropBox: null,
                        mosaics: [],
                        texts: [],
                        drawings: [],
                        watermarkEnabled: Boolean(shouldAutoWatermark && watermarkText),
                        watermarkText: watermarkText,
                        watermarkPattern: watermarkPattern,
                        watermarkOpacity: settings().watermark_opacity ?? 22,
                        watermarkScale: 100,
                        signatureEnabled: Boolean(shouldAutoSignature && signatureText),
                        signatureText: signatureText,
                        signaturePosition: (sigPos as SignaturePosition) || 'bottom-right',
                        signatureOpacity: 85,
                        signatureScale: 100,
                      },
                    }
                  : img
              )
            );
            if (oldDataUrl) URL.revokeObjectURL(oldDataUrl);
          } catch (wmErr) {
            console.warn('Auto watermark failed, proceeding with original file:', wmErr);
          }
        }

        await processThumbnailAndCompression(item.id, activeFile, activeDataUrl);
      });
    });

    setAttachedImages((prev) => {
      const combined = [...prev, ...newItems];
      if (combined.length > 16) {
        combined.slice(16).forEach(revokeAttachedUrls);
        return combined.slice(0, 16);
      }
      return combined;
    });
  };

  // Misskeyドライブの既存ファイルを添付画像として追加（再圧縮・再アップロード不要）
  const addAttachedDriveFiles = (driveFiles: MisskeyFile[]) => {
    if (!driveFiles || driveFiles.length === 0) return;

    const current = attachedImages();
    const existingDriveIds = new Set(
      current.map((item) => item.driveFileId).filter(Boolean) as string[]
    );
    const uniqueIncoming = driveFiles.filter(
      (f) => f && f.id && f.url && !existingDriveIds.has(f.id)
    );
    if (uniqueIncoming.length === 0) return;

    if (current.length + uniqueIncoming.length > 16) {
      showToast('ファイルは16個までです', 'error', 'ファイル選択エラー');
      return;
    }

    const newItems: AttachedImageItem[] = uniqueIncoming.map((df) => {
      const isVideo = Boolean(df.type?.startsWith('video/'));
      const isImage = Boolean(df.type?.startsWith('image/'));
      const fallbackName = isVideo ? 'drive_video.mp4' : isImage ? 'drive_image.webp' : 'drive_file';
      const placeholderFile = new File([], df.name || fallbackName, {
        type: df.type || 'application/octet-stream',
      });
      return {
        id: `drive_${df.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: df.name || fallbackName,
        file: placeholderFile,
        rawFile: placeholderFile,
        dataUrl: df.url,
        thumbUrl: isImage ? df.thumbnailUrl || df.url : df.thumbnailUrl || undefined,
        originalSize: df.size ?? 0,
        compressedSize: df.size ?? 0,
        driveFileId: df.id,
        isSensitive: Boolean(df.isSensitive),
        initialDriveSensitive: Boolean(df.isSensitive),
      };
    });

    setAttachedImages((prev) => [...prev, ...newItems].slice(0, 16));
  };

  const removeAttachedImage = (id: string) => {
    clearCompressionProgress(id);
    setAttachedImages((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) revokeAttachedUrls(target);
      return prev.filter((item) => item.id !== id);
    });
  };

  const setAttachedImageRawFile = (id: string, rawFile: File) => {
    setAttachedImages((prev) =>
      prev.map((item) => (item.id === id ? { ...item, rawFile } : item))
    );
  };

  const toggleAttachedImageSensitive = (id: string) => {
    setAttachedImages((prev) =>
      prev.map((item) => (item.id === id ? { ...item, isSensitive: !item.isSensitive } : item))
    );
  };

  const setAttachedImageUploadFolder = (id: string, folderId: string | null) => {
    setAttachedImages((prev) =>
      prev.map((item) => (item.id === id ? { ...item, uploadFolderId: folderId } : item))
    );
  };

  const updateAttachedImageAlt = (id: string, alt: string) => {
    setAttachedImages((prev) =>
      prev.map((item) => (item.id === id ? { ...item, alt } : item))
    );
  };

  const updateAttachedImage = (
    id: string,
    updatedFile: File,
    editState?: ImageEditState,
    toolsMeta?: { appliedExifFrame?: boolean }
  ) => {
    const current = attachedImages();
    const target = current.find((item) => item.id === id);
    if (!target) return;

    const originalDriveFile =
      target.originalDriveFile ??
      (target.driveFileId
        ? {
            id: target.driveFileId,
            url: target.dataUrl,
            thumbUrl: target.thumbUrl || target.dataUrl,
            name: target.name,
            size: target.originalSize,
          }
        : undefined);

    revokeAttachedUrls(target);

    const isVideo = updatedFile.type.startsWith('video/');
    const newDataUrl = URL.createObjectURL(updatedFile);
    const updatedItem: AttachedImageItem = {
      ...target,
      name: updatedFile.name,
      file: updatedFile,
      dataUrl: newDataUrl,
      thumbUrl: isVideo ? undefined : newDataUrl,
      originalSize: updatedFile.size,
      compressedFile: undefined,
      compressedSize: undefined,
      editState: editState ?? target.editState,
      isToolsEdited: editState === undefined ? true : target.isToolsEdited,
      hasExifFrame: toolsMeta?.appliedExifFrame ? true : target.hasExifFrame,
      // 編集した場合は既存ドライブIDを解除し、新規画像としてアップロードする
      driveFileId: undefined,
      originalDriveFile,
    };

    setAttachedImages((prev) =>
      prev.map((item) => (item.id === id ? updatedItem : item))
    );

    attachProcessQueue = attachProcessQueue.then(() =>
      processThumbnailAndCompression(id, updatedFile, newDataUrl)
    );
  };

  const revertAttachedImage = (id: string) => {
    const current = attachedImages();
    const target = current.find((item) => item.id === id);
    if (!target) return;

    revokeAttachedUrls(target);

    if (target.originalDriveFile) {
      const orig = target.originalDriveFile;
      const placeholderFile = new File([], orig.name, {
        type: target.rawFile.type || 'image/webp',
      });
      const revertedDriveItem: AttachedImageItem = {
        ...target,
        name: orig.name,
        file: placeholderFile,
        dataUrl: orig.url,
        thumbUrl: orig.thumbUrl,
        originalSize: orig.size,
        compressedFile: undefined,
        compressedSize: orig.size,
        editState: undefined,
        isToolsEdited: false,
        hasExifFrame: false,
        driveFileId: orig.id,
        originalDriveFile: undefined,
      };
      setAttachedImages((prev) =>
        prev.map((item) => (item.id === id ? revertedDriveItem : item))
      );
      return;
    }

    const newDataUrl = URL.createObjectURL(target.rawFile);
    const revertedItem: AttachedImageItem = {
      ...target,
      name: target.rawFile.name,
      file: target.rawFile,
      dataUrl: newDataUrl,
      thumbUrl: newDataUrl,
      originalSize: target.rawFile.size,
      compressedFile: undefined,
      compressedSize: undefined,
      editState: undefined,
      isToolsEdited: false,
      hasExifFrame: false,
    };

    setAttachedImages((prev) =>
      prev.map((item) => (item.id === id ? revertedItem : item))
    );

    attachProcessQueue = attachProcessQueue.then(() =>
      processThumbnailAndCompression(id, target.rawFile, newDataUrl)
    );
  };

  const reorderAttachedImages = (newOrderedIds: string[]) => {
    setAttachedImages((prev) => {
      const map = new Map(prev.map((item) => [item.id, item]));
      const next: AttachedImageItem[] = [];
      for (const id of newOrderedIds) {
        const item = map.get(id);
        if (item) next.push(item);
      }
      for (const item of prev) {
        if (!next.some((x) => x.id === item.id)) next.push(item);
      }
      return next;
    });
  };

  const moveAttachedImage = (id: string, direction: -1 | 1) => {
    setAttachedImages((prev) => {
      const index = prev.findIndex((item) => item.id === id);
      if (index === -1) return prev;
      const newIndex = index + direction;
      if (newIndex < 0 || newIndex >= prev.length) return prev;
      const next = [...prev];
      const [removed] = next.splice(index, 1);
      next.splice(newIndex, 0, removed);
      return next;
    });
  };

  const createEmptyThreadStep = (): ThreadStepItem => ({
    id: `thread-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    text: '',
    cwEnabled: false,
    cwText: '',
    attachedImages: [],
    blueskyLabels: [],
    pollEnabled: false,
    pollChoices: ['', ''],
    pollMultiple: false,
    pollExpiredAfter: 86400000,
    pollExpirationMode: 'preset',
    pollCustomDays: 0,
    pollCustomHours: 1,
    pollCustomMinutes: 0,
    pollExpiresAtLocal: '',
  });

  const captureCurrentThreadStep = (existingId?: string): ThreadStepItem => ({
    id: existingId || `thread-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    text: noteText(),
    cwEnabled: cwEnabled(),
    cwText: cwText(),
    attachedImages: attachedImages(),
    blueskyLabels: blueskyLabels(),
    pollEnabled: pollEnabled(),
    pollChoices: [...pollChoices()],
    pollMultiple: pollMultiple(),
    pollExpiredAfter: pollExpiredAfter(),
    pollExpirationMode: pollExpirationMode(),
    pollCustomDays: pollCustomDays(),
    pollCustomHours: pollCustomHours(),
    pollCustomMinutes: pollCustomMinutes(),
    pollExpiresAtLocal: pollExpiresAtLocal(),
  });

  const applyThreadStepToForm = (step: ThreadStepItem) => {
    setNoteText(step.text);
    setCwEnabled(step.cwEnabled);
    setCwText(step.cwText);
    setAttachedImages(step.attachedImages);
    setBlueskyLabels(step.blueskyLabels);
    setPollEnabled(step.pollEnabled);
    setPollChoices(step.pollChoices.length >= 2 ? [...step.pollChoices] : ['', '']);
    setPollMultiple(step.pollMultiple);
    setPollExpiredAfter(step.pollExpiredAfter);
    setPollExpirationMode(step.pollExpirationMode);
    setPollCustomDays(step.pollCustomDays);
    setPollCustomHours(step.pollCustomHours);
    setPollCustomMinutes(step.pollCustomMinutes);
    setPollExpiresAtLocal(step.pollExpiresAtLocal);
  };

  const getAllThreadSteps = (): ThreadStepItem[] => {
    const steps = threadSteps();
    if (steps.length === 0) {
      return [captureCurrentThreadStep()];
    }
    const idx = Math.min(Math.max(0, activeThreadIndex()), steps.length - 1);
    return steps.map((step, i) => (i === idx ? captureCurrentThreadStep(step.id) : step));
  };

  const addThreadStep = () => {
    const currentList = getAllThreadSteps();
    if (currentList.length >= MAX_THREAD_STEPS) {
      showToast(t('note.thread_limit_reached', { max: MAX_THREAD_STEPS }), 'warning');
      return;
    }
    const nextStep = createEmptyThreadStep();
    const updated = [...currentList, nextStep];
    setThreadSteps(updated);
    setActiveThreadIndex(updated.length - 1);
    applyThreadStepToForm(nextStep);
  };

  const switchThreadStep = (index: number) => {
    const currentList = getAllThreadSteps();
    if (index < 0 || index >= currentList.length || index === activeThreadIndex()) return;
    setThreadSteps(currentList);
    setActiveThreadIndex(index);
    applyThreadStepToForm(currentList[index]);
  };

  const removeThreadStep = (index: number) => {
    const currentList = getAllThreadSteps();
    if (currentList.length <= 1 || index < 0 || index >= currentList.length) return;
    currentList[index].attachedImages.forEach(revokeAttachedUrls);
    const remaining = currentList.filter((_, i) => i !== index);
    if (remaining.length === 1) {
      applyThreadStepToForm(remaining[0]);
      setThreadSteps([]);
      setActiveThreadIndex(0);
      return;
    }
    const nextIdx = Math.min(index, remaining.length - 1);
    setThreadSteps(remaining);
    setActiveThreadIndex(nextIdx);
    applyThreadStepToForm(remaining[nextIdx]);
  };

  const moveThreadStep = (index: number, direction: -1 | 1) => {
    const currentList = getAllThreadSteps();
    const target = index + direction;
    if (index < 0 || index >= currentList.length || target < 0 || target >= currentList.length) {
      return;
    }
    const nextList = [...currentList];
    const [moved] = nextList.splice(index, 1);
    nextList.splice(target, 0, moved);
    const currentActive = activeThreadIndex();
    if (currentActive === index) {
      setActiveThreadIndex(target);
    } else if (currentActive === target) {
      setActiveThreadIndex(index);
    }
    setThreadSteps(nextList);
  };

  const consumeSentThreadPrefix = (sentCount: number) => {
    if (sentCount <= 0) return;
    const currentList = getAllThreadSteps();
    if (sentCount >= currentList.length) {
      clearNoteForm(false);
      return;
    }
    for (let i = 0; i < sentCount; i++) {
      currentList[i].attachedImages.forEach(revokeAttachedUrls);
    }
    const remaining = currentList.slice(sentCount);
    if (remaining.length === 1) {
      applyThreadStepToForm(remaining[0]);
      setThreadSteps([]);
      setActiveThreadIndex(0);
    } else {
      setThreadSteps(remaining);
      setActiveThreadIndex(0);
      applyThreadStepToForm(remaining[0]);
    }
  };

  const clearNoteForm = (showNotification = true) => {
    clearWebShareTargetStorage();
    setCwText('');
    setNoteText('');
    setReplyTargetNote(null);
    setRepostDeleteTarget(null);
    setSelectedChannel(null);
    setBlueskyLabels([]);
    resetPollState();
    setThreadSteps((prev) => {
      prev.forEach((step) => step.attachedImages.forEach(revokeAttachedUrls));
      return [];
    });
    setActiveThreadIndex(0);
    setAttachedImages((prev) => {
      prev.forEach(revokeAttachedUrls);
      return [];
    });
    if (showNotification) {
      showToast('フォームクリア！', 'info');
    }
  };

  const cancelReply = () => {
    setReplyTargetNote(null);
  };

  const startReply = (note: MisskeyNote) => {
    setReplyTargetNote(note);
    setSelectedChannel(null);

    // 返信先の公開範囲を引き継ぐ
    if (note.visibility === 'followers' || note.visibility === 'home' || note.visibility === 'public') {
      setVisibility(note.visibility);
    }

    // 返信先にCWがあればCWモードを有効化
    if (note.cw) {
      setCwEnabled(true);
    }

    // 自分自身への返信以外なら @username を本文の先頭に自動入力
    const user = currentUser();
    const isSelf = user && (user.username === note.user.username);
    if (!isSelf && note.user.username) {
      const handle = `@${note.user.username} `;
      if (!noteText().includes(handle)) {
        setNoteText((prev) => (prev ? `${handle}${prev}` : handle));
      }
    }

    // ノート投稿画面へ遷移
    setCurrentViewInternal('note');
    showToast(`@${note.user.username} への返信`, 'info');
  };

  const cancelRepostDelete = () => {
    setRepostDeleteTarget(null);
  };

  const completeRepostDeleteIfNeeded = async (): Promise<void> => {
    const target = repostDeleteTarget();
    if (!target) return;
    setRepostDeleteTarget(null);
    const acc = accounts().find((a) => a.id === target.accountId);
    if (!acc) return;
    try {
      if (isBlueskyAccount(acc)) {
        await deleteBlueskyPost(acc, target.noteId);
      } else if (isMastodonAccount(acc)) {
        await deleteMastodonStatus(acc, target.noteId);
      } else {
        await deleteMisskeyNote(acc, target.noteId);
      }
      showToast('元の投稿を削除しました', 'info');
    } catch (err) {
      console.error('Failed to delete original note after repost:', err);
      showToast('再投稿は完了しましたが、元の投稿の削除に失敗しました', 'warning');
    }
  };

  const applyCopiedNoteToComposer = (
    note: MisskeyNote,
    options?: { deleteOriginalAfterPost?: boolean }
  ) => {
    clearNoteForm(false);
    setNoteText(note.text || '');
    if (note.cw) {
      setCwEnabled(true);
      setCwText(note.cw);
    } else {
      setCwEnabled(false);
      setCwText('');
    }
    if (
      note.visibility === 'followers' ||
      note.visibility === 'home' ||
      note.visibility === 'public'
    ) {
      setVisibility(note.visibility);
    }
    setLocalOnly(Boolean(note.localOnly));

    const user = currentUser();
    if (
      user &&
      !isBlueskyAccount(user) &&
      !isMastodonAccount(user) &&
      Array.isArray(note.files) &&
      note.files.length > 0
    ) {
      addAttachedDriveFiles(note.files);
    }

    if (options?.deleteOriginalAfterPost && user?.id !== undefined) {
      const summary = note.cw
        ? `[CW] ${note.cw}`
        : note.text || '（添付画像またはファイル）';
      setRepostDeleteTarget({
        noteId: note.id,
        accountId: user.id,
        summary,
      });
    } else {
      setRepostDeleteTarget(null);
    }

    setCurrentViewInternal('note');
    showToast(
      options?.deleteOriginalAfterPost
        ? '送信成功時に元の投稿を削除します'
        : '投稿内容をノート欄にコピーしました',
      options?.deleteOriginalAfterPost ? 'info' : 'success'
    );
  };

  const copyNoteToComposer = async (
    note: MisskeyNote,
    options?: { deleteOriginalAfterPost?: boolean }
  ): Promise<boolean> => {
    const hasCurrentContent =
      noteText().trim().length > 0 ||
      cwText().trim().length > 0 ||
      attachedImages().length > 0 ||
      threadSteps().some(
        (step) =>
          step.text.trim().length > 0 ||
          step.cwText.trim().length > 0 ||
          step.attachedImages.length > 0
      );

    if (hasCurrentContent) {
      return new Promise<boolean>((resolve) => {
        openDialog({
          title: '入力中の内容を上書きしますか？',
          icon: 'content_copy',
          tone: 'warning',
          contentText:
            '現在の入力内容は破棄され、選択した投稿の内容で上書きされます。',
          buttons: [
            {
              label: 'キャンセル',
              variant: 'text',
              onClick: () => {
                closeDialog();
                resolve(false);
              },
            },
            {
              label: '上書きしてコピー',
              variant: 'fill',
              onClick: () => {
                closeDialog();
                applyCopiedNoteToComposer(note, options);
                resolve(true);
              },
            },
          ],
        });
      });
    }

    applyCopiedNoteToComposer(note, options);
    return true;
  };

  // ----------------------------------------------------
  // 下書き保存・復帰操作
  // ----------------------------------------------------
  const loadDrafts = async () => {
    try {
      const list = await getAllDraftsDb();
      setDrafts(list);
    } catch (e) {
      console.error('Failed to load drafts:', e);
    }
  };

  const saveCurrentAsDraft = async (): Promise<boolean> => {
    const text = noteText().trim();
    const cw = cwText().trim();
    const images = attachedImages();
    const hasPollContent = pollEnabled() && pollChoices().some((c) => c.trim().length > 0);
    const hasContent = text.length > 0 || cw.length > 0 || images.length > 0 || hasPollContent;
    if (!hasContent) {
      showToast(t('draft.empty_cannot_save'), 'warning');
      return false;
    }

    const user = currentUser();
    if (!user || typeof user.id !== 'number') {
      showToast(t('note.no_account'), 'error');
      return false;
    }

    const draftImages: DraftAttachedImage[] = images.map((img) => ({
      name: img.name,
      type: img.file.type || 'image/png',
      blob: img.file,
      rawBlob: img.rawFile,
      originalSize: img.originalSize,
      compressedSize: img.compressedSize,
      editState: img.editState,
      driveFileId: img.driveFileId,
      remoteUrl: img.driveFileId ? img.dataUrl : undefined,
      remoteThumbUrl: img.driveFileId ? img.thumbUrl : undefined,
      isSensitive: img.isSensitive,
      alt: img.alt,
    }));

    try {
      await saveDraftDb({
        accountId: user.id,
        accountUsername: user.username,
        accountAddress: user.address,
        accountName: user.name,
        accountAvatarUrl: user.avatarurl,
        text: noteText(),
        cwText: cwText(),
        cwEnabled: cwEnabled(),
        visibility: visibility(),
        localOnly: localOnly(),
        endMizuna: endMizuna(),
        blueskyLabels: blueskyLabels(),
        images: draftImages,
        pollEnabled: pollEnabled(),
        poll: pollEnabled()
          ? {
              choices: [...pollChoices()],
              multiple: pollMultiple(),
              expiredAfter: pollExpiredAfter(),
              expirationMode: pollExpirationMode(),
              customDays: pollCustomDays(),
              customHours: pollCustomHours(),
              customMinutes: pollCustomMinutes(),
              expiresAtLocal: pollExpiresAtLocal(),
            }
          : undefined,
      });
      await loadDrafts();
      // 保存後はフォームをクリア（通知は「下書きを保存しました」のみ）
      clearNoteForm(false);
      showToast(t('draft.saved'), 'success');
      return true;
    } catch (err) {
      console.error('Failed to save draft:', err);
      showToast('下書きの保存に失敗しました', 'error');
      return false;
    }
  };

  const executeRestoreDraft = async (draft: DraftRecord): Promise<boolean> => {
    try {
      const allAccounts = accounts();
      const targetAccount = allAccounts.find((a) => a.id === draft.accountId);
      if (targetAccount && typeof targetAccount.id === 'number') {
        if (currentUser()?.id !== targetAccount.id) {
          await switchAccount(targetAccount.id, true);
        }
      }

      setNoteText(draft.text || '');
      setCwText(draft.cwText || '');
      setCwEnabled(Boolean(draft.cwEnabled));
      setVisibility(draft.visibility || 'public');
      setLocalOnly(Boolean(draft.localOnly));
      setEndMizuna(Boolean(draft.endMizuna));
      setBlueskyLabels(Array.isArray(draft.blueskyLabels) ? draft.blueskyLabels : []);

      if (draft.pollEnabled && draft.poll) {
        const restoredChoices =
          Array.isArray(draft.poll.choices) && draft.poll.choices.length >= 2
            ? [...draft.poll.choices]
            : ['', ''];
        setPollEnabled(true);
        setPollChoices(restoredChoices);
        setPollMultiple(Boolean(draft.poll.multiple));
        setPollExpiredAfter(
          draft.poll.expiredAfter === null || typeof draft.poll.expiredAfter === 'number'
            ? draft.poll.expiredAfter
            : 86400000
        );
        setPollExpirationMode(draft.poll.expirationMode || 'preset');
        setPollCustomDays(
          typeof draft.poll.customDays === 'number' && draft.poll.customDays >= 0
            ? draft.poll.customDays
            : draft.poll.customUnit === 'days' && typeof draft.poll.customValue === 'number'
            ? draft.poll.customValue
            : 0
        );
        setPollCustomHours(
          typeof draft.poll.customHours === 'number' && draft.poll.customHours >= 0
            ? draft.poll.customHours
            : draft.poll.customUnit === 'hours' && typeof draft.poll.customValue === 'number'
            ? draft.poll.customValue
            : 1
        );
        setPollCustomMinutes(
          typeof draft.poll.customMinutes === 'number' && draft.poll.customMinutes >= 0
            ? draft.poll.customMinutes
            : draft.poll.customUnit === 'minutes' && typeof draft.poll.customValue === 'number'
            ? draft.poll.customValue
            : 0
        );
        setPollExpiresAtLocal(draft.poll.expiresAtLocal || '');
      } else {
        resetPollState();
      }

      setAttachedImages((prev) => {
        prev.forEach(revokeAttachedUrls);
        return [];
      });

      if (draft.images && draft.images.length > 0) {
        const restoredItems: AttachedImageItem[] = draft.images.map((img) => {
          const restoredFile = new File([img.blob], img.name, { type: img.type || 'image/png' });
          const restoredRawFile = img.rawBlob
            ? new File([img.rawBlob], img.name, { type: img.type || 'image/png' })
            : restoredFile;
          const dataUrl = img.driveFileId && img.remoteUrl
            ? img.remoteUrl
            : URL.createObjectURL(restoredFile);
          return {
            id: `draft_img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            name: img.name,
            file: restoredFile,
            rawFile: restoredRawFile,
            dataUrl,
            thumbUrl: img.driveFileId ? (img.remoteThumbUrl || img.remoteUrl) : dataUrl,
            originalSize: img.originalSize ?? restoredFile.size,
            compressedSize: img.compressedSize,
            editState: img.editState,
            driveFileId: img.driveFileId,
            isSensitive: img.isSensitive,
            alt: img.alt,
          };
        });
        setAttachedImages(restoredItems);
        restoredItems.forEach((item) => {
          if (!item.driveFileId) {
            attachProcessQueue = attachProcessQueue.then(() =>
              processThumbnailAndCompression(item.id, item.file, item.dataUrl)
            );
          }
        });
      }

      showToast(t('draft.restored'), 'success');
      return true;
    } catch (err) {
      console.error('Failed to restore draft:', err);
      showToast('下書きの復元に失敗しました', 'error');
      return false;
    }
  };

  const restoreDraft = async (draft: DraftRecord): Promise<boolean> => {
    const hasCurrentContent =
      noteText().trim().length > 0 ||
      cwText().trim().length > 0 ||
      attachedImages().length > 0 ||
      threadSteps().some(
        (step) =>
          step.text.trim().length > 0 ||
          step.cwText.trim().length > 0 ||
          step.attachedImages.length > 0
      );

    if (hasCurrentContent) {
      return new Promise<boolean>((resolve) => {
        openDialog({
          title: t('draft.restore_confirm_title'),
          icon: 'history_edu',
          tone: 'warning',
          contentText: t('draft.restore_confirm_desc'),
          buttons: [
            {
              label: 'キャンセル',
              variant: 'text',
              onClick: () => {
                closeDialog();
                resolve(false);
              },
            },
            {
              label: t('draft.restore'),
              variant: 'fill',
              onClick: async () => {
                closeDialog();
                const success = await executeRestoreDraft(draft);
                resolve(success);
              },
            },
          ],
        });
      });
    }

    return executeRestoreDraft(draft);
  };

  const deleteDraftById = async (id: number): Promise<void> => {
    try {
      await deleteDraftDb(id);
      await loadDrafts();
      showToast(t('draft.deleted'), 'info');
    } catch (e) {
      console.error('Failed to delete draft:', e);
    }
  };

  const deleteAllDrafts = async (): Promise<void> => {
    try {
      await clearAllDraftsDb();
      await loadDrafts();
      showToast(t('draft.all_cleared'), 'info');
    } catch (e) {
      console.error('Failed to clear drafts:', e);
    }
  };

  const switchAccount = async (accountId: number, silent = false) => {
    await updateSettingDb({ select_user: accountId });
    const nextSettings = { ...settings(), select_user: accountId };
    setSettings(nextSettings);

    const target = accounts().find((a) => a.id === accountId) ?? null;
    setCurrentUser(target);
    setHasUnreadDm(readDmUnreadFromStorage(target?.id));
    setSelectedChannel(null);
    await applyThemeAndMode(nextSettings, target?.avatarurl, target?.address, target?.themeColor);
    if (!silent) {
      showToast('アカウントを切り替えました', 'success');
    }
  };

  const deleteSelectedAccounts = async (accountIds: number[]) => {
    if (accountIds.length === 0) return;
    await db.account.bulkDelete(accountIds);

    // 並び順設定からも削除対象アカウントを除外
    const currentOrder = settings().account_order ?? [];
    if (currentOrder.length > 0) {
      const nextOrder = currentOrder.filter((id) => !accountIds.includes(id));
      await updateSettingDb({ account_order: nextOrder });
      setSettings((prev) => ({ ...prev, account_order: nextOrder }));
    }

    await reloadAccounts();

    if (accounts().length === 0) {
      setCurrentViewInternal('add_account');
      showToast('すべてのアカウントを削除しました', 'info');
    } else {
      showToast(`${accountIds.length}件のアカウントを削除しました`, 'success');
    }
  };

  const reorderAccounts = async (newOrderedIds: number[]) => {
    await updateSettings({ account_order: newOrderedIds });
    setAccounts((prev) => sortAccountsByOrder(prev, newOrderedIds));
  };

  const updateSettings = async (changes: Partial<SettingRecord>) => {
    await updateSettingDb(changes);
    const updated: SettingRecord = { ...settings(), ...changes };
    setSettings(updated);

    // デフォルト投稿範囲や (from Mizuna) が変更された場合、現在のフォームにも反映
    if (changes.default_visibility !== undefined) {
      setVisibility(visibilityNumToString(changes.default_visibility));
    }
    if (changes.default_local_only !== undefined) {
      setLocalOnly(changes.default_local_only);
    }
    if (changes.is_note_end_mizuna !== undefined) {
      setEndMizuna(changes.is_note_end_mizuna);
    }

    // カスタムCSSが更新された場合は再適用
    if (changes.custom_css !== undefined) {
      applyCustomCss(changes.custom_css);
    }

    // テーマやアイコン表示に関する変更があれば再適用
    if (
      changes.is_darkmode !== undefined ||
      changes.is_pick_theme_color !== undefined ||
      changes.is_visible_icon !== undefined ||
      changes.color_vision_preset !== undefined ||
      changes.theme_color_scope !== undefined ||
      changes.custom_theme_color !== undefined
    ) {
      const latestColors = await applyThemeAndMode(
        updated,
        currentUser()?.avatarurl,
        currentUser()?.address,
        currentUser()?.themeColor
      );
      setSettings((prev) => ({ ...prev, latest_theme_color: latestColors }));
    }
  };

  const updateAccountThemeColor = async (accountId: number, themeColor?: string) => {
    const cleanColor = themeColor && /^#[0-9a-fA-F]{6}$/.test(themeColor) ? themeColor : '';
    await db.account.update(accountId, { themeColor: cleanColor });
    setAccounts((prev) =>
      prev.map((a) => (a.id === accountId ? { ...a, themeColor: cleanColor } : a))
    );
    if (currentUser()?.id === accountId) {
      const nextCurrent = currentUser() ? { ...currentUser()!, themeColor: cleanColor } : null;
      setCurrentUser(nextCurrent);
      await applyThemeAndMode(
        settings(),
        nextCurrent?.avatarurl,
        nextCurrent?.address,
        nextCurrent?.themeColor
      );
    }
  };

  const syncAllAccounts = async () => {
    if (isSyncingAccounts()) return;

    const list = accounts();
    if (list.length === 0) return;

    setIsSyncingAccounts(true);

    try {
      const results = await Promise.all(
        list.map(async (acc) => {
          try {
            if (isBlueskyAccount(acc)) {
              const data = await fetchBlueskyProfile(acc);
              return {
                account: acc,
                success: true,
                changes: {
                  name: data.name || data.username,
                  username: data.username,
                  avatarurl: data.avatarurl || '/icon.png',
                  did: data.did,
                  token: acc.token,
                  refreshToken: acc.refreshToken,
                },
              };
            }
            if (isMastodonAccount(acc)) {
              const data = await fetchMastodonProfile(acc);
              return {
                account: acc,
                success: true,
                changes: {
                  name: data.name || data.username,
                  username: data.username,
                  avatarurl: data.avatarUrl || '/icon.png',
                  mastodonAccountId: data.accountId,
                  mastodonMaxChars: data.maxChars,
                  mastodonMaxMedia: data.maxMedia,
                },
              };
            }
            const data = await fetchLatestAccountInfo(acc);
            return {
              account: acc,
              success: true,
              changes: {
                name: data.name || data.username,
                username: data.username,
                avatarurl: data.avatarUrl || '/icon.png',
              },
            };
          } catch (err: any) {
            return {
              account: acc,
              success: false,
              error: err,
            };
          }
        })
      );

      const successful = results.filter((r) => r.success && r.account.id !== undefined && r.changes);
      const failed = results.filter((r) => !r.success);

      if (successful.length > 0) {
        await db.account.bulkUpdate(
          successful.map((r) => ({
            key: r.account.id!,
            changes: r.changes!,
          }))
        );
        await reloadAccounts();

        // 選択中のアカウントが同期対象に含まれる場合は状態とテーマを即座に最新化
        const current = currentUser();
        if (current && current.id !== undefined) {
          const fresh = accounts().find((a) => a.id === current.id);
          if (fresh) {
            setCurrentUser(fresh);
            if (settings().is_pick_theme_color) {
              await applyThemeAndMode(settings(), fresh.avatarurl, fresh.address, fresh.themeColor);
            }
          }
        }

        // 成功した件数のみトースト通知（エラートーストは不要のため表示しない）
        showToast(
          list.length === successful.length
            ? `全 ${successful.length} 件のアカウント情報を同期しました`
            : `${successful.length} 件のアカウント情報を同期しました`,
          'success',
          'アカウント同期完了'
        );
      }

      if (failed.length > 0) {
        console.warn('[AccountSync] アカウント同期失敗ログ (エラートースト非表示):', failed);
      }
    } catch (unexpectedErr) {
      console.error('[AccountSync] 予期しない同期エラー (エラートースト非表示):', unexpectedErr);
    } finally {
      setIsSyncingAccounts(false);
    }
  };

  const startBlueskyOAuth = async (identifierOrHost?: string): Promise<void> => {
    if (isReauthenticating()) return;
    setIsReauthenticating(true);
    try {
      const authorizeUrl = await startBlueskyOAuthLogin(identifierOrHost);
      location.assign(authorizeUrl);
    } catch (err: any) {
      console.error('Bluesky OAuth start error:', err);
      showToast(err?.message || 'Bluesky OAuth の開始に失敗しました', 'error');
    } finally {
      setIsReauthenticating(false);
    }
  };

  const startMastodonOAuth = async (instanceHost: string): Promise<void> => {
    if (isReauthenticating()) return;
    const cleanHost = normalizeMastodonHost(instanceHost);
    if (!cleanHost || !cleanHost.includes('.')) {
      showToast('Mastodon サーバーアドレスを入力してください', 'warning');
      return;
    }

    setIsReauthenticating(true);
    try {
      const redirectUri = `${window.location.origin}/`;
      const reg = await registerMastodonApp(
        cleanHost,
        redirectUri,
        mizuna_options.app_name,
        window.location.origin
      );

      let state = '';
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        state = crypto.randomUUID();
      } else if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
        const bytes = new Uint8Array(16);
        crypto.getRandomValues(bytes);
        state = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      } else {
        throw new Error('安全な乱数生成器 (Web Crypto API) が利用できません');
      }

      safeLocalStorage.setItem(
        MASTODON_OAUTH_PENDING_KEY,
        JSON.stringify({
          host: cleanHost,
          clientId: reg.clientId,
          clientSecret: reg.clientSecret,
          redirectUri,
          state,
        })
      );

      const authorizeUrl = buildMastodonAuthorizeUrl({
        host: cleanHost,
        clientId: reg.clientId,
        redirectUri,
        state,
      });
      location.assign(authorizeUrl);
    } catch (err: any) {
      console.error('Mastodon OAuth start error:', err);
      showToast(err?.message || 'Mastodon 認証の開始に失敗しました', 'error');
    } finally {
      setIsReauthenticating(false);
    }
  };

  const reauthenticateAccount = async (account: AccountRecord): Promise<void> => {
    if (isReauthenticating()) return;
    if (isBlueskyAccount(account)) {
      await startBlueskyOAuth(account.username);
      return;
    }
    if (isMastodonAccount(account)) {
      await startMastodonOAuth(account.address);
      return;
    }

    const cleanAddress = account.address.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
    if (!cleanAddress || !cleanAddress.includes('.')) {
      showToast('サーバーアドレスが不正です', 'error');
      return;
    }

    setIsReauthenticating(true);
    try {
      const exists = await checkServerExists(cleanAddress);
      if (!exists) {
        showToast('サーバーへの接続確認に失敗しました', 'error');
        return;
      }
      startMisskeyMiAuth(cleanAddress);
    } catch (err) {
      console.error('Misskey re-auth redirect error:', err);
      showToast('再認証の開始中にエラーが発生しました', 'error');
    } finally {
      setIsReauthenticating(false);
    }
  };

  const syncCurrentAccount = async () => {
    // 既存の互換性のため残しつつ、全アカウント同期を実行
    await syncAllAccounts();
  };

  const readFileAsText = async (file: File): Promise<string> => {
    if (typeof file.text === 'function') {
      return file.text();
    }
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve((reader.result as string) || '');
      reader.onerror = () => reject(reader.error || new Error('Failed to read file'));
      reader.readAsText(file);
    });
  };

  const exportAccounts = async () => {
    const all = await db.account.toArray();
    const fileName = generateAccountBackupFileName();
    const blob = new Blob([JSON.stringify(all, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(a.href);
    showToast('アカウント情報をエクスポートしました', 'success');
  };

  const exportSettings = async () => {
    const current = settings();
    const exportData: Omit<SettingRecord, 'id'> = {
      select_user: current.select_user,
      default_visibility: current.default_visibility,
      default_local_only: current.default_local_only ?? false,
      is_note_end_mizuna: current.is_note_end_mizuna,
      note_end_mizuna_text: current.note_end_mizuna_text ?? DEFAULT_MIZUNA_SIGNATURE,
      is_visible_icon: current.is_visible_icon,
      ui_mode: current.ui_mode,
      is_darkmode: current.is_darkmode,
      is_pick_theme_color: current.is_pick_theme_color,
      color_vision_preset: current.color_vision_preset ?? 'none',
      latest_theme_color: current.latest_theme_color,
      is_check_releasenote: current.is_check_releasenote,
      language: current.language,
      account_order: current.account_order ?? [],
      custom_css: current.custom_css ?? '',
      watermark_text: current.watermark_text ?? '',
      watermark_position: current.watermark_position ?? 'none',
      watermark_enabled: current.watermark_enabled ?? false,
      watermark_pattern: current.watermark_pattern ?? 'diagonal',
      watermark_opacity: current.watermark_opacity ?? 22,
      signature_text: current.signature_text ?? '',
      signature_position: current.signature_position ?? 'none',
      is_enable_custom_emoji: current.is_enable_custom_emoji ?? false,
      is_enable_hashtag: current.is_enable_hashtag ?? false,
      is_enable_mention_autocomplete: current.is_enable_mention_autocomplete ?? false,
      image_compression_enabled: current.image_compression_enabled ?? true,
      video_compression_enabled: current.video_compression_enabled ?? true,
      image_compression_rate: current.image_compression_rate ?? 25,
      video_compression_rate: current.video_compression_rate ?? 25,
    };
    const fileName = generateSettingBackupFileName();
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(a.href);
    showToast('設定情報をエクスポートしました', 'success');
  };

  const importSettingsFromFile = async (file: File) => {
    openDialog({
      title: '設定データのインポート',
      icon: 'tune',
      tone: 'warning',
      badgeText: 'RESTORE SETTINGS',
      contentText:
        'エクスポートした設定ファイルから設定を復元します。現在の設定は上書きされますがよろしいですか？',
      buttons: [
        {
          label: 'キャンセル',
          variant: 'border',
        },
        {
          label: 'インポートを実行',
          variant: 'fill',
          onClick: async () => {
            try {
              const text = await readFileAsText(file);
              const parsed = JSON.parse(text);
              if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                throw new Error('Invalid JSON format: expected an object');
              }

              const changes: Partial<SettingRecord> = {};

              if (typeof parsed.default_visibility === 'number' && [1, 2, 3].includes(parsed.default_visibility)) {
                changes.default_visibility = parsed.default_visibility as 1 | 2 | 3;
              }
              if (typeof parsed.default_local_only === 'boolean') {
                changes.default_local_only = parsed.default_local_only;
              }
              if (typeof parsed.is_note_end_mizuna === 'boolean') {
                changes.is_note_end_mizuna = parsed.is_note_end_mizuna;
              }
              if (typeof parsed.note_end_mizuna_text === 'string') {
                changes.note_end_mizuna_text = parsed.note_end_mizuna_text;
              }
              if (typeof parsed.is_visible_icon === 'boolean') {
                changes.is_visible_icon = parsed.is_visible_icon;
              }
              if (typeof parsed.ui_mode === 'number' && [1, 2, 3, 4, 5].includes(parsed.ui_mode)) {
                changes.ui_mode = parsed.ui_mode as 1 | 2 | 3 | 4 | 5;
              }
              if (typeof parsed.is_darkmode === 'number' && [1, 2, 3].includes(parsed.is_darkmode)) {
                changes.is_darkmode = parsed.is_darkmode as 1 | 2 | 3;
              }
              if (typeof parsed.is_pick_theme_color === 'boolean') {
                changes.is_pick_theme_color = parsed.is_pick_theme_color;
              }
              if (
                typeof parsed.color_vision_preset === 'string' &&
                ['none', 'red_green', 'blue_yellow', 'high_contrast'].includes(
                  parsed.color_vision_preset
                )
              ) {
                changes.color_vision_preset = parsed.color_vision_preset as any;
              }
              if (Array.isArray(parsed.latest_theme_color) && parsed.latest_theme_color.length === 3) {
                changes.latest_theme_color = parsed.latest_theme_color;
              }
              if (typeof parsed.language === 'string' && parsed.language.trim()) {
                changes.language = parsed.language;
              }
              if (typeof parsed.custom_css === 'string') {
                changes.custom_css = parsed.custom_css;
              }
              if (typeof parsed.watermark_text === 'string') {
                changes.watermark_text = parsed.watermark_text;
              }
              if (
                typeof parsed.watermark_position === 'string' &&
                ['none', 'bottom-right', 'bottom-left', 'top-right', 'top-left'].includes(parsed.watermark_position)
              ) {
                changes.watermark_position = parsed.watermark_position;
              }
              if (typeof parsed.watermark_enabled === 'boolean') {
                changes.watermark_enabled = parsed.watermark_enabled;
              }
              if (
                typeof parsed.watermark_pattern === 'string' &&
                ['diagonal', 'grid', 'center-huge'].includes(parsed.watermark_pattern)
              ) {
                changes.watermark_pattern = parsed.watermark_pattern;
              }
              if (typeof parsed.image_compression_enabled === 'boolean') {
                changes.image_compression_enabled = parsed.image_compression_enabled;
              }
              if (typeof parsed.video_compression_enabled === 'boolean') {
                changes.video_compression_enabled = parsed.video_compression_enabled;
              }
              if (
                typeof parsed.image_compression_rate === 'number' &&
                Number.isFinite(parsed.image_compression_rate)
              ) {
                changes.image_compression_rate = Math.min(
                  90,
                  Math.max(0, Math.round(parsed.image_compression_rate))
                );
              }
              if (
                typeof parsed.video_compression_rate === 'number' &&
                Number.isFinite(parsed.video_compression_rate)
              ) {
                changes.video_compression_rate = Math.min(
                  90,
                  Math.max(0, Math.round(parsed.video_compression_rate))
                );
              }
              if (typeof parsed.watermark_opacity === 'number') {
                changes.watermark_opacity = Math.max(1, Math.min(100, Math.round(parsed.watermark_opacity)));
              }
              if (typeof parsed.signature_text === 'string') {
                changes.signature_text = parsed.signature_text;
              }
              if (
                typeof parsed.signature_position === 'string' &&
                ['none', 'bottom-right', 'bottom-left', 'top-right', 'top-left'].includes(parsed.signature_position)
              ) {
                changes.signature_position = parsed.signature_position;
              }
              if (typeof parsed.is_enable_custom_emoji === 'boolean') {
                changes.is_enable_custom_emoji = parsed.is_enable_custom_emoji;
              }
              if (typeof parsed.is_enable_hashtag === 'boolean') {
                changes.is_enable_hashtag = parsed.is_enable_hashtag;
              }
              if (typeof parsed.is_enable_mention_autocomplete === 'boolean') {
                changes.is_enable_mention_autocomplete = parsed.is_enable_mention_autocomplete;
              }

              // アカウント順序や選択ユーザーは、端末に存在するアカウントIDと照合して安全に復元
              if (Array.isArray(parsed.account_order)) {
                const currentAccountIds = new Set(
                  accounts()
                    .map((a) => a.id)
                    .filter((id): id is number => id !== undefined)
                );
                const validOrder = parsed.account_order.filter(
                  (id: any) => typeof id === 'number' && currentAccountIds.has(id)
                );
                for (const id of currentAccountIds) {
                  if (!validOrder.includes(id)) {
                    validOrder.push(id);
                  }
                }
                changes.account_order = validOrder;
              }

              if (typeof parsed.select_user === 'number') {
                const hasUser = accounts().some((a) => a.id === parsed.select_user);
                if (hasUser) {
                  changes.select_user = parsed.select_user;
                }
              }

              await updateSettings(changes);
              showToast('設定情報をインポートしました', 'success');
            } catch (err) {
              console.error('Settings import failed:', err);
              showToast('設定のインポートに失敗しました', 'error');
            }
          },
        },
      ],
    });
  };

  const importAccountsFromFile = async (file: File) => {
    openDialog({
      title: 'アカウントデータのインポート',
      icon: 'gpp_maybe',
      tone: 'warning',
      badgeText: 'SECURITY WARNING',
      contentHtml:
        'Mizunaからエクスポートした正規のバックアップファイル以外を読み込まないでください。<div class="mizuna-modal-AlertBox">悪意のあるファイルをインポートすると、アクセストークン等の情報が第三者に漏洩する危険性があります。</div>',
      buttons: [
        {
          label: 'キャンセル',
          variant: 'border',
        },
        {
          label: 'インポートを実行',
          variant: 'fill',
          onClick: async () => {
            try {
              const text = await readFileAsText(file);
              const parsed = JSON.parse(text);
              if (!Array.isArray(parsed)) {
                throw new Error('Invalid JSON format');
              }

              const sanitizeTrimmedString = (v: unknown): string | undefined =>
                typeof v === 'string' && v.trim() ? v.trim() : undefined;
              const sanitizeHttpUrl = (v: unknown): string | undefined => {
                const s = sanitizeTrimmedString(v);
                return s && /^https?:\/\//i.test(s) ? s : undefined;
              };
              const sanitizeJwk = (v: unknown): JsonWebKey | undefined =>
                v && typeof v === 'object' && !Array.isArray(v) && typeof (v as JsonWebKey).kty === 'string'
                  ? (v as JsonWebKey)
                  : undefined;

              const sanitized: AccountRecord[] = parsed
                .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
                .map((item) => {
                  const cleanAddr = String(item.address ?? '')
                    .trim()
                    .replace(/^https?:\/\//i, '')
                    .replace(/\/+$/, '');
                  const rawAvatar = String(item.avatarurl ?? '/icon.png').trim();
                  const safeAvatar =
                    /^https?:\/\//i.test(rawAvatar) || (rawAvatar.startsWith('/') && !rawAvatar.startsWith('//'))
                      ? rawAvatar
                      : '/icon.png';
                  const normalizedPlatform =
                    item.platform === 'bluesky'
                      ? 'bluesky'
                      : item.platform === 'mastodon'
                      ? 'mastodon'
                      : 'misskey';
                  return {
                    platform: normalizedPlatform,
                    authMethod: item.authMethod === 'oauth' ? 'oauth' : undefined,
                    token: String(item.token ?? '').trim(),
                    refreshToken: sanitizeTrimmedString(item.refreshToken),
                    did: sanitizeTrimmedString(item.did),
                    dpopPublicJwk: sanitizeJwk(item.dpopPublicJwk),
                    dpopPrivateJwk: sanitizeJwk(item.dpopPrivateJwk),
                    oauthTokenEndpoint: sanitizeHttpUrl(item.oauthTokenEndpoint),
                    oauthIssuer: sanitizeHttpUrl(item.oauthIssuer),
                    oauthClientId: sanitizeHttpUrl(item.oauthClientId),
                    dpopNonce: sanitizeTrimmedString(item.dpopNonce),
                    mastodonAccountId: sanitizeTrimmedString(item.mastodonAccountId),
                    mastodonMaxChars:
                      typeof item.mastodonMaxChars === 'number' && Number.isFinite(item.mastodonMaxChars)
                        ? item.mastodonMaxChars
                        : undefined,
                    mastodonMaxMedia:
                      typeof item.mastodonMaxMedia === 'number' && Number.isFinite(item.mastodonMaxMedia)
                        ? item.mastodonMaxMedia
                        : undefined,
                    name: String(item.name ?? item.username ?? ''),
                    username: String(item.username ?? '').trim(),
                    address: /[/?#\s]/.test(cleanAddr) ? '' : cleanAddr,
                    avatarurl: safeAvatar,
                    add_mizuna_versinon: String(item.add_mizuna_versinon ?? MIZUNA_VERSION),
                  };
                });

              const allExistingAccounts = await db.account.toArray();
              const recordsToInsert: AccountRecord[] = [];
              for (const record of sanitized) {
                if (!record.token || !record.username || !record.address) continue;
                const recordPlatform = getAccountPlatform(record);
                const existing = allExistingAccounts.find(
                  (acc) =>
                    getAccountPlatform(acc) === recordPlatform &&
                    acc.username.toLowerCase() === record.username.toLowerCase() &&
                    acc.address.toLowerCase() === record.address.toLowerCase()
                );
                if (existing && existing.id !== undefined) {
                  // 同一アカウントが存在する場合はトークンや最新情報を上書き
                  await db.account.update(existing.id, {
                    platform: recordPlatform,
                    authMethod: record.authMethod,
                    token: record.token,
                    refreshToken: record.refreshToken,
                    did: record.did,
                    dpopPublicJwk: record.dpopPublicJwk,
                    dpopPrivateJwk: record.dpopPrivateJwk,
                    oauthTokenEndpoint: record.oauthTokenEndpoint,
                    oauthIssuer: record.oauthIssuer,
                    oauthClientId: record.oauthClientId,
                    dpopNonce: record.dpopNonce,
                    mastodonAccountId: record.mastodonAccountId,
                    mastodonMaxChars: record.mastodonMaxChars,
                    mastodonMaxMedia: record.mastodonMaxMedia,
                    name: record.name,
                    avatarurl: record.avatarurl,
                    add_mizuna_versinon: record.add_mizuna_versinon,
                  });
                } else if (!existing) {
                  recordsToInsert.push(record);
                }
              }

              if (recordsToInsert.length > 0) {
                await db.account.bulkPut(recordsToInsert);
              }

              await reloadAccounts();
              if (accounts().length > 0) {
                setCurrentViewInternal('note');
              }
              showToast('アカウント情報をインポートしました', 'success');
            } catch (err) {
              console.error('Import failed:', err);
              showToast('インポートに失敗しました', 'error');
            }
          },
        },
      ],
    });
  };

  const contextValue: AppContextValue = {
    isInitializing,
    settings,
    accounts,
    currentUser,
    currentView,
    setCurrentView,
    hasUnreadDm,
    setHasUnreadDm,
    forceSetCurrentView: setCurrentViewInternal,
    noteText,
    setNoteText,
    cwText,
    setCwText,
    cwEnabled,
    setCwEnabled,
    pollEnabled,
    setPollEnabled,
    pollChoices,
    setPollChoices,
    pollMultiple,
    setPollMultiple,
    pollExpiredAfter,
    setPollExpiredAfter,
    pollExpirationMode,
    setPollExpirationMode,
    pollCustomDays,
    setPollCustomDays,
    pollCustomHours,
    setPollCustomHours,
    pollCustomMinutes,
    setPollCustomMinutes,
    pollExpiresAtLocal,
    setPollExpiresAtLocal,
    resetPollState,
    visibility,
    setVisibility,
    localOnly,
    setLocalOnly,
    endMizuna,
    setEndMizuna,
    selectedChannel,
    setSelectedChannel,
    blueskyLabels,
    setBlueskyLabels,
    attachedImages,
    getCompressionProgress,
    addAttachedFiles,
    addAttachedDriveFiles,
    removeAttachedImage,
    setAttachedImageRawFile,
    toggleAttachedImageSensitive,
    setAttachedImageUploadFolder,
    updateAttachedImageAlt,
    updateAttachedImage,
    revertAttachedImage,
    reorderAttachedImages,
    moveAttachedImage,
    clearNoteForm,
    threadSteps,
    activeThreadIndex,
    getAllThreadSteps,
    addThreadStep,
    switchThreadStep,
    removeThreadStep,
    moveThreadStep,
    consumeSentThreadPrefix,
    drafts,
    draftCount,
    loadDrafts,
    saveCurrentAsDraft,
    restoreDraft,
    deleteDraftById,
    pendingOpenDraftsModal,
    setPendingOpenDraftsModal,
    deleteAllDrafts,
    startBlueskyOAuth,
    startMastodonOAuth,
    reauthenticateAccount,
    isReauthenticating,
    switchAccount,
    deleteSelectedAccounts,
    reorderAccounts,
    updateSettings,
    updateAccountThemeColor,
    isSyncingAccounts,
    syncAllAccounts,
    syncCurrentAccount,
    exportAccounts,
    importAccountsFromFile,
    exportSettings,
    importSettingsFromFile,
    reloadAccounts,
    toasts,
    showToast,
    dismissToast,
    dialogConfig,
    openDialog,
    closeDialog,
    pushModalBackHandler,
    hasPendingUpdate,
    availableUpdateVersion,
    isCheckingUpdate,
    updateCheckStatus,
    resetUpdateCheckStatus,
    showUpdateBanner,
    dismissUpdateBanner,
    promptUpdateDialog,
    applyPendingUpdate,
    checkForUpdate,
    replyTargetNote,
    setReplyTargetNote,
    startReply,
    copyNoteToComposer,
    cancelReply,
    repostDeleteTarget,
    cancelRepostDelete,
    completeRepostDeleteIfNeeded,
    failedPostAccountIds,
    setFailedPostAccountIds,
    t,
  };

  return <AppContext value={contextValue}>{props.children}</AppContext>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return ctx;
}
