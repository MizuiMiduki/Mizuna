export interface MentionTriggerInfo {
  active: boolean;
  query: string;
  startPos: number;
}

/**
 * カーソル直前に `@query` 形式のメンション入力があるか判定する。
 * 単語途中（メールアドレスや @user@host のドメイン側など）では誤爆させない。
 */
export function getMentionTriggerInfo(text: string, cursorPos: number): MentionTriggerInfo {
  const before = text.slice(0, cursorPos);
  const match = before.match(/(?:^|[\s(「『【（])(@([a-zA-Z0-9._-]{1,64}))$/);
  if (!match) {
    return { active: false, query: '', startPos: -1 };
  }
  const fullToken = match[1];
  const query = match[2];
  const startPos = cursorPos - fullToken.length;
  return { active: true, query, startPos };
}

/**
 * `@query` を選択された `@acct ` に置換し、次のカーソル位置を返す。
 */
export function applyMentionSuggestion(
  text: string,
  startPos: number,
  cursorPos: number,
  acct: string
): { newText: string; newCursorPos: number } {
  const normalized = acct.startsWith('@') ? acct : `@${acct}`;
  const inserted = `${normalized} `;
  const before = text.slice(0, startPos);
  const after = text.slice(cursorPos);
  const newText = `${before}${inserted}${after}`;
  return {
    newText,
    newCursorPos: before.length + inserted.length,
  };
}
