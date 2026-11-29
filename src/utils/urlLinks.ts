export interface DetectedUrlMatch {
  /** テキスト内の実際の文字列（例: "example.com/foo" や "https://example.com"） */
  text: string;
  /** リンク先の正規化済み URI（スキーム無しなら "https://" を補完） */
  uri: string;
  /** 入力文字列内の開始文字インデックス */
  start: number;
  /** 入力文字列内の終了文字インデックス */
  end: number;
  /** 元々スキーム (http:// または https://) を持っていたか */
  hasScheme: boolean;
}

const BOUNDARY_BEFORE_RE = /[\s\u3000<>()[\]{}"'「」『』（）,、。!！?？]/;
const TRAILING_PUNCTUATION_RE = /[.,!?;:、。！？]+$/;

// スキーム無しのドメイン誤爆（画像ファイル名やソースコード名など）を防ぐための除外拡張子
const EXCLUDED_FILE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'bmp',
  'ico',
  'avif',
  'mp3',
  'mp4',
  'wav',
  'ogg',
  'webm',
  'mov',
  'avi',
  'mkv',
  'pdf',
  'txt',
  'md',
  'csv',
  'json',
  'xml',
  'yaml',
  'yml',
  'toml',
  'ini',
  'log',
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'css',
  'scss',
  'sass',
  'less',
  'html',
  'htm',
  'py',
  'rb',
  'go',
  'rs',
  'java',
  'kt',
  'swift',
  'cpp',
  'hpp',
  'cs',
  'php',
  'sh',
  'zsh',
  'bash',
  'bat',
  'ps1',
  'sql',
  'zip',
  'tar',
  'gz',
  'rar',
  '7z',
  'exe',
  'dmg',
  'pkg',
  'deb',
  'rpm',
  'apk',
  'ipa',
  'iso',
  'dll',
  'dylib',
  'wasm',
  'lock',
  'env',
  'bak',
  'tmp',
  'vue',
  'svelte',
  'astro',
]);

const URL_SCAN_RE =
  /(https?:\/\/[^\s\u3000<>()[\]{}"'「」『』（）]+)|((?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,24}(?::\d{1,5})?(?:[/?#][^\s\u3000<>()[\]{}"'「」『』（）]*)?)/g;

const PROTECTED_SEGMENT_RE = /(```[\s\S]*?```|`[^`\n]+`|\[[^\]]*\]\([^)]*\))/g;

function extractHostFromSchemeless(candidate: string): string {
  const pathIdx = candidate.search(/[/?#:]/);
  return pathIdx === -1 ? candidate : candidate.slice(0, pathIdx);
}

function isValidSchemelessCandidate(candidate: string, fullText: string, start: number): boolean {
  if (start > 0 && !BOUNDARY_BEFORE_RE.test(fullText[start - 1])) {
    return false;
  }

  const host = extractHostFromSchemeless(candidate);
  const lastDot = host.lastIndexOf('.');
  if (lastDot === -1) return false;

  const tld = host.slice(lastDot + 1).toLowerCase();
  if (!/^[a-z]{2,24}$/.test(tld)) return false;

  const hasPathOrPort = candidate.length > host.length;
  if (!hasPathOrPort && EXCLUDED_FILE_EXTENSIONS.has(tld)) {
    return false;
  }

  return true;
}

/**
 * テキスト内の URL（http(s):// 付き、および Bluesky 互換のスキーム無しドメイン URL）を検出する
 */
export function detectUrlsInText(text: string): DetectedUrlMatch[] {
  if (!text) return [];

  const matches: DetectedUrlMatch[] = [];
  URL_SCAN_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = URL_SCAN_RE.exec(text)) !== null) {
    const hasScheme = Boolean(match[1]);
    let raw = match[0].replace(TRAILING_PUNCTUATION_RE, '');
    if (!raw) continue;

    const start = match.index;
    if (!hasScheme && !isValidSchemelessCandidate(raw, text, start)) {
      continue;
    }

    matches.push({
      text: raw,
      uri: hasScheme ? raw : `https://${raw}`,
      start,
      end: start + raw.length,
      hasScheme,
    });
  }

  return matches;
}

function replaceSchemelessUrlsInPlainSegment(segment: string): string {
  const matches = detectUrlsInText(segment).filter((m) => !m.hasScheme);
  if (matches.length === 0) return segment;

  let result = '';
  let cursor = 0;
  for (const m of matches) {
    result += segment.slice(cursor, m.start);
    result += m.uri;
    cursor = m.end;
  }
  result += segment.slice(cursor);
  return result;
}

/**
 * テキスト内のスキーム無し URL に `https://` を補完する（コードブロックや MFM リンク記法内は除外）
 */
export function prependHttpsToSchemelessUrls(text: string): string {
  if (!text) return text;

  let result = '';
  let lastIndex = 0;
  PROTECTED_SEGMENT_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = PROTECTED_SEGMENT_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      result += replaceSchemelessUrlsInPlainSegment(text.slice(lastIndex, match.index));
    }
    result += match[0];
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    result += replaceSchemelessUrlsInPlainSegment(text.slice(lastIndex));
  }

  return result;
}
