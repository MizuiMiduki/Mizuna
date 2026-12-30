import { isBlueskyAccount, isMastodonAccount, type AccountRecord } from '../db/database';
import { fetchBlueskyWithAuth } from './blueskyApi';
import { buildMastodonServiceUrl } from './mastodonApi';

export interface DmRecipient {
  id: string;
  username: string;
  acct: string;
  name: string;
  avatarUrl?: string;
}

/**
 * 選択中アカウントのプラットフォームに応じて DM 宛先ユーザーを検索する
 */
export async function searchDmRecipients(
  account: AccountRecord,
  query: string,
  limit = 10
): Promise<DmRecipient[]> {
  const trimmed = query.trim().replace(/^@/, '');
  if (!trimmed) return [];

  if (isBlueskyAccount(account)) {
    const path = `/xrpc/app.bsky.actor.searchActors?q=${encodeURIComponent(trimmed)}&limit=${limit}`;
    const res = await fetchBlueskyWithAuth(account, path, { method: 'GET' });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      actors?: Array<{
        did?: string;
        handle?: string;
        displayName?: string;
        avatar?: string;
      }>;
    };
    return (data.actors ?? [])
      .filter((a) => Boolean(a.did && a.handle))
      .map((a) => ({
        id: a.did!,
        username: a.handle!,
        acct: `@${a.handle!}`,
        name: a.displayName || a.handle!,
        avatarUrl: a.avatar,
      }));
  }

  if (isMastodonAccount(account)) {
    const serviceUrl = buildMastodonServiceUrl(account.address);
    const res = await fetch(
      `${serviceUrl}/api/v1/accounts/search?q=${encodeURIComponent(trimmed)}&limit=${limit}&resolve=true`,
      {
        headers: {
          Authorization: `Bearer ${account.token}`,
        },
      }
    );
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const list = (await res.json()) as Array<{
      id?: string;
      username?: string;
      acct?: string;
      display_name?: string;
      avatar?: string;
    }>;
    return (Array.isArray(list) ? list : [])
      .filter((u) => Boolean(u.acct || u.username))
      .map((u) => {
        const acctVal = u.acct || u.username!;
        return {
          id: acctVal,
          username: u.username || acctVal,
          acct: acctVal.startsWith('@') ? acctVal : `@${acctVal}`,
          name: u.display_name || u.username || acctVal,
          avatarUrl: u.avatar,
        };
      });
  }

  // Misskey
  const cleanAddress = account.address.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const res = await fetch(`https://${cleanAddress}/api/users/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      i: account.token,
      query: trimmed,
      limit,
      detail: false,
    }),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const users = (await res.json()) as Array<{
    id?: string;
    username?: string;
    host?: string | null;
    name?: string | null;
    avatarUrl?: string;
  }>;
  return (Array.isArray(users) ? users : [])
    .filter((u) => Boolean(u.id && u.username))
    .map((u) => {
      const fullAcct = u.host ? `@${u.username}@${u.host}` : `@${u.username}`;
      return {
        id: u.id!,
        username: u.username!,
        acct: fullAcct,
        name: u.name || u.username!,
        avatarUrl: u.avatarUrl,
      };
    });
}
