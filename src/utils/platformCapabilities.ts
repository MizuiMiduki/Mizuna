import {
  getAccountPlatform,
  isBlueskyAccount,
  isMastodonAccount,
  type AccountRecord,
} from '../db/database';
import { hasDrivePermission } from './version';

export interface PlatformCapabilities {
  maxChars: number;
  maxImages: number;
  supportsVisibility: boolean;
  supportsLocalOnly: boolean;
  supportsCw: boolean;
  supportsMfm: boolean;
  supportsCustomEmoji: boolean;
  supportsPoll: boolean;
  supportsImageAttachment: boolean;
  supportsVideoAttachment: boolean;
  supportsImageSensitive: boolean;
  supportsImageAlt: boolean;
  supportsSelfLabels: boolean;
  supportsDrive: boolean;
  supportsChannels: boolean;
  usesGraphemeCount: boolean;
  hasBlueskyTarget: boolean;
  hasMastodonTarget: boolean;
}

function getSingleAccountCapabilities(account: AccountRecord): Omit<
  PlatformCapabilities,
  'hasBlueskyTarget' | 'hasMastodonTarget'
> {
  const platform = getAccountPlatform(account);
  if (platform === 'bluesky') {
    return {
      maxChars: 300,
      maxImages: 4,
      supportsVisibility: false,
      supportsLocalOnly: false,
      supportsCw: false,
      supportsMfm: false,
      supportsCustomEmoji: false,
      supportsPoll: false,
      supportsImageAttachment: true,
      supportsVideoAttachment: false,
      supportsImageSensitive: false,
      supportsImageAlt: true,
      supportsSelfLabels: true,
      supportsDrive: false,
      supportsChannels: false,
      usesGraphemeCount: true,
    };
  }
  if (platform === 'mastodon') {
    return {
      maxChars: account.mastodonMaxChars && account.mastodonMaxChars > 0 ? account.mastodonMaxChars : 500,
      maxImages: account.mastodonMaxMedia && account.mastodonMaxMedia > 0 ? account.mastodonMaxMedia : 4,
      supportsVisibility: true,
      supportsLocalOnly: false,
      supportsCw: true,
      supportsMfm: false,
      supportsCustomEmoji: true,
      supportsPoll: true,
      supportsImageAttachment: true,
      supportsVideoAttachment: true,
      supportsImageSensitive: false,
      supportsImageAlt: true,
      supportsSelfLabels: false,
      supportsDrive: false,
      supportsChannels: false,
      usesGraphemeCount: false,
    };
  }
  const hasDrive = hasDrivePermission(account.add_mizuna_versinon);
  return {
    maxChars: 3000,
    maxImages: 16,
    supportsVisibility: true,
    supportsLocalOnly: true,
    supportsCw: true,
    supportsMfm: true,
    supportsCustomEmoji: true,
    supportsPoll: true,
    supportsImageAttachment: hasDrive,
    supportsVideoAttachment: hasDrive,
    supportsImageSensitive: hasDrive,
    supportsImageAlt: false,
    supportsSelfLabels: false,
    supportsDrive: hasDrive,
    supportsChannels: true,
    usesGraphemeCount: false,
  };
}

/**
 * 選択中ターゲットアカウント群に対する実効仕様を計算する
 * - 同一 SNS のみならその SNS の仕様に合わせる
 * - 異種 SNS の組み合わせなら最小制限・共通機能（最低限）に合わせる
 */
export function getEffectivePlatformCapabilities(accounts: AccountRecord[]): PlatformCapabilities {
  if (accounts.length === 0) {
    return {
      maxChars: 3000,
      maxImages: 16,
      supportsVisibility: true,
      supportsLocalOnly: true,
      supportsCw: true,
      supportsMfm: true,
      supportsCustomEmoji: true,
      supportsPoll: true,
      supportsImageAttachment: false,
      supportsVideoAttachment: false,
      supportsImageSensitive: true,
      supportsImageAlt: false,
      supportsSelfLabels: false,
      supportsDrive: false,
      supportsChannels: false,
      usesGraphemeCount: false,
      hasBlueskyTarget: false,
      hasMastodonTarget: false,
    };
  }

  const perAccount = accounts.map(getSingleAccountCapabilities);
  const firstPlatform = getAccountPlatform(accounts[0]);
  const firstAddress = accounts[0].address.trim().toLowerCase();
  const isSameServer = accounts.every(
    (acc) =>
      getAccountPlatform(acc) === firstPlatform &&
      acc.address.trim().toLowerCase() === firstAddress
  );

  return {
    maxChars: Math.min(...perAccount.map((c) => c.maxChars)),
    maxImages: Math.min(...perAccount.map((c) => c.maxImages)),
    supportsVisibility: perAccount.every((c) => c.supportsVisibility),
    supportsLocalOnly: perAccount.every((c) => c.supportsLocalOnly),
    supportsCw: perAccount.every((c) => c.supportsCw),
    supportsMfm: perAccount.every((c) => c.supportsMfm),
    supportsCustomEmoji: isSameServer && perAccount.every((c) => c.supportsCustomEmoji),
    supportsPoll: perAccount.every((c) => c.supportsPoll),
    supportsImageAttachment: perAccount.every((c) => c.supportsImageAttachment),
    supportsVideoAttachment: perAccount.every((c) => c.supportsVideoAttachment),
    supportsImageSensitive: perAccount.some((c) => c.supportsImageSensitive),
    supportsImageAlt: perAccount.some((c) => c.supportsImageAlt),
    supportsSelfLabels: perAccount.some((c) => c.supportsSelfLabels),
    supportsDrive: accounts.length === 1 && perAccount[0].supportsDrive,
    supportsChannels: accounts.length === 1 && perAccount[0].supportsChannels,
    usesGraphemeCount: perAccount.some((c) => c.usesGraphemeCount),
    hasBlueskyTarget: accounts.some((acc) => isBlueskyAccount(acc)),
    hasMastodonTarget: accounts.some((acc) => isMastodonAccount(acc)),
  };
}
