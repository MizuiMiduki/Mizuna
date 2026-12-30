import type { AccountGroupPreset, AccountRecord } from '../db/database';

/**
 * 登録済みアカウント一覧に存在する ID のみを重複なく抽出する
 */
export function filterValidGroupAccountIds(
  accountIds: number[],
  accounts: AccountRecord[]
): number[] {
  const validSet = new Set(
    accounts.map((acc) => acc.id).filter((id): id is number => id !== undefined)
  );
  return Array.from(new Set(accountIds)).filter((id) => validSet.has(id));
}

/**
 * 新しいアカウントグループプリセットを生成する
 */
export function createAccountGroupPreset(
  name: string,
  accountIds: number[],
  accounts: AccountRecord[]
): AccountGroupPreset {
  return {
    id: `grp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim(),
    accountIds: filterValidGroupAccountIds(accountIds, accounts),
  };
}

/**
 * グループ一覧に新規追加または既存グループの更新を反映する
 */
export function upsertAccountGroup(
  groups: AccountGroupPreset[],
  nextGroup: AccountGroupPreset
): AccountGroupPreset[] {
  const exists = groups.some((g) => g.id === nextGroup.id);
  if (exists) {
    return groups.map((g) => (g.id === nextGroup.id ? nextGroup : g));
  }
  return [...groups, nextGroup];
}

/**
 * グループ一覧から指定 ID のグループを除外する
 */
export function removeAccountGroup(
  groups: AccountGroupPreset[],
  groupId: string
): AccountGroupPreset[] {
  return groups.filter((g) => g.id !== groupId);
}
