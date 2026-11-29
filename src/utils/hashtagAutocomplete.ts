import type { HashtagItem } from '../services/misskeyApi';

export interface HashtagTriggerInfo {
  active: boolean;
  query: string;
  startPos: number;
}

export interface HashtagSuggestion {
  tag: string;
  usersCount?: number;
  isRecent?: boolean;
}

/**
 * カーソル位置直前のテキストからハッシュタグトリガー (#) とクエリを検出する
 * URL内のフラグメント (https://example.com#id) や英数字直後の # には反応しない
 */
export function getHashtagTriggerInfo(
  text: string,
  cursorPosition: number
): HashtagTriggerInfo {
  if (cursorPosition < 0 || cursorPosition > text.length) {
    return { active: false, query: '', startPos: -1 };
  }

  const textBefore = text.slice(0, cursorPosition);
  const match = textBefore.match(/(?:^|[\s\u3000(（[「『])#([^\s\u3000#]*)$/);
  if (!match) {
    return { active: false, query: '', startPos: -1 };
  }

  const query = match[1];
  const startPos = cursorPosition - query.length - 1;
  return {
    active: true,
    query,
    startPos,
  };
}

/**
 * クエリに基づいて最近使ったタグとサーバーのハッシュタグを絞り込む
 * 前方一致を優先し、最大 limit 件を返す
 */
export function filterHashtagSuggestions(
  serverItems: HashtagItem[],
  recentTags: string[],
  query: string,
  limit = 12
): HashtagSuggestion[] {
  const clean = query.replace(/^#+/, '').trim().toLowerCase();

  const merged: HashtagSuggestion[] = [];
  const seen = new Set<string>();

  for (const tag of recentTags) {
    const lower = tag.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      merged.push({ tag, isRecent: true });
    }
  }

  for (const item of serverItems) {
    const lower = item.tag.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      merged.push({ tag: item.tag, usersCount: item.usersCount });
    }
  }

  if (!clean) {
    return merged.slice(0, limit);
  }

  const prefixMatches: HashtagSuggestion[] = [];
  const partialMatches: HashtagSuggestion[] = [];

  for (const item of merged) {
    const lower = item.tag.toLowerCase();
    if (lower.startsWith(clean)) {
      prefixMatches.push(item);
    } else if (lower.includes(clean)) {
      partialMatches.push(item);
    }
  }

  return [...prefixMatches, ...partialMatches].slice(0, limit);
}

/**
 * 選択したハッシュタグ候補を本文に置換挿入する
 */
export function applyHashtagSuggestion(
  text: string,
  startPos: number,
  cursorPosition: number,
  tag: string
): {
  newText: string;
  newCursorPos: number;
} {
  const cleanTag = tag.replace(/^#+/, '').trim();
  const before = text.slice(0, startPos);
  const after = text.slice(cursorPosition);
  const inserted = `#${cleanTag} `;
  const newText = before + inserted + after;
  const newCursorPos = before.length + inserted.length;
  return {
    newText,
    newCursorPos,
  };
}

/**
 * テキスト内からハッシュタグ名を抽出する（送信時の履歴保存用）
 */
export function extractHashtagsFromText(text: string): string[] {
  if (!text) return [];
  const matches = text.matchAll(/(?:^|[\s\u3000(（[「『])#([^\s\u3000#.,!?;:()（）[\]「」『』]+)/g);
  const result: string[] = [];
  const seen = new Set<string>();
  for (const m of matches) {
    const tag = m[1]?.trim();
    if (tag && !seen.has(tag.toLowerCase())) {
      seen.add(tag.toLowerCase());
      result.push(tag);
    }
  }
  return result;
}
