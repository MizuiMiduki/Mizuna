import materialDynamicColors from 'material-dynamic-colors';
import { type ColorVisionPreset, type SettingRecord, updateSettingDb } from '../db/database';
import { normalizeMisskeyAvatarUrl } from './image';
import { safeLocalStorage } from './storage';
import { setBoundedMapEntry } from './cache';

const DEFAULT_MIZUNA_HEX = '#2b8cbe';
export const NEW_YEAR_MIZUNA_HEX = '#c9171e';
const PALETTE_CACHE_STORAGE_KEY = 'mizuna_avatar_palette_cache_v1';
const THEME_TOKENS_CACHE_KEY = 'mizuna_theme_tokens_v1';
const COLOR_VISION_CACHE_KEY = 'mizuna_cv_preset_v1';

/**
 * 日本時間（Asia/Tokyo）で三が日（1月1日〜1月3日）かどうかを判定する
 */
export function isNewYearSanganichiJst(now: Date = new Date()): boolean {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Tokyo',
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(now);
    const month = Number(parts.find((p) => p.type === 'month')?.value);
    const day = Number(parts.find((p) => p.type === 'day')?.value);
    return month === 1 && day >= 1 && day <= 3;
  } catch {
    const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
    return jst.getUTCMonth() === 0 && jst.getUTCDate() >= 1 && jst.getUTCDate() <= 3;
  }
}

interface ExtractedPalette {
  hex: string;
  lightRgb: string;
  darkRgb: string;
}

// アバターURLごとの抽出済みカラーパレットキャッシュ（通信・Canvas演算の節約）
const memoryPaletteCache = new Map<string, ExtractedPalette>();
// テーマHEXごとの Material Dynamic Colors 演算結果キャッシュ
const dynamicThemeCache = new Map<string, any>();
// camelCase -> kebab-case トークン名変換キャッシュ
const kebabKeyCache = new Map<string, string>();
let lastAppliedThemeMode: 'light' | 'dark' | null = null;
let lastAppliedThemeHex: string | null = null;
let currentDynamicTheme: any = null;

function applyDynamicColorTokens(tokens: Record<string, any>): void {
  if (typeof document === 'undefined') return;
  const target = document.documentElement;
  const cachedTokens: Record<string, string> = {};
  for (const [key, value] of Object.entries(tokens)) {
    if (typeof value === 'string') {
      let kebab = kebabKeyCache.get(key);
      if (!kebab) {
        kebab = key.replace(/([a-z0-9]|(?=[A-Z]))([A-Z])/g, '$1-$2').toLowerCase();
        setBoundedMapEntry(kebabKeyCache, key, kebab, 128);
      }
      const cssVar = `--${kebab}`;
      target.style.setProperty(cssVar, value);
      cachedTokens[cssVar] = value;
    }
  }
  try {
    safeLocalStorage.setItem(THEME_TOKENS_CACHE_KEY, JSON.stringify(cachedTokens));
  } catch {
    // ignore storage errors
  }
}

function getCachedPalette(avatarUrl: string): ExtractedPalette | null {
  const inMem = memoryPaletteCache.get(avatarUrl);
  if (inMem) return inMem;

  try {
    const raw = safeLocalStorage.getItem(PALETTE_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, ExtractedPalette>;
    const hit = parsed[avatarUrl];
    if (hit && hit.hex && hit.lightRgb && hit.darkRgb) {
      setBoundedMapEntry(memoryPaletteCache, avatarUrl, hit, 24);
      return hit;
    }
  } catch {
    // ストレージ読み込み失敗時は無視
  }
  return null;
}

function setCachedPalette(avatarUrl: string, palette: ExtractedPalette): void {
  setBoundedMapEntry(memoryPaletteCache, avatarUrl, palette, 24);
  try {
    const raw = safeLocalStorage.getItem(PALETTE_CACHE_STORAGE_KEY);
    const parsed: Record<string, ExtractedPalette> = raw ? JSON.parse(raw) : {};
    // 最大30件まで保持して肥大化を防止
    const keys = Object.keys(parsed);
    if (keys.length >= 30) {
      delete parsed[keys[0]];
    }
    parsed[avatarUrl] = palette;
    safeLocalStorage.setItem(PALETTE_CACHE_STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // ストレージ書き込み失敗時は無視
  }
}

function rgbToHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [r, g, b]
      .map((x) => {
        const hex = Math.max(0, Math.min(255, Math.round(x))).toString(16);
        return hex.length === 1 ? '0' + hex : hex;
      })
      .join('')
  );
}

function hexToRgbTuple(hex: string): [number, number, number] | null {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  if (clean.length === 6) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return null;
}

function buildPaletteFromRgb(
  r: number,
  g: number,
  b: number
): { hex: string; lightRgb: string; darkRgb: string } {
  const hex = rgbToHex(r, g, b);
  const lightR = Math.min(255, Math.round(r + (255 - r) * 0.45));
  const lightG = Math.min(255, Math.round(g + (255 - g) * 0.45));
  const lightB = Math.min(255, Math.round(b + (255 - b) * 0.45));

  const darkR = Math.max(0, Math.round(r * 0.45));
  const darkG = Math.max(0, Math.round(g * 0.45));
  const darkB = Math.max(0, Math.round(b * 0.45));

  return {
    hex,
    lightRgb: `rgb(${lightR}, ${lightG}, ${lightB})`,
    darkRgb: `rgb(${darkR}, ${darkG}, ${darkB})`,
  };
}

function parseColorToHex(color: string | null | undefined): string {
  if (!color || color === 'lightblue' || color === 'darkblue') {
    return DEFAULT_MIZUNA_HEX;
  }
  if (color.startsWith('#')) {
    return color;
  }
  const match = color.match(/rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/i);
  if (match) {
    return rgbToHex(Number(match[1]), Number(match[2]), Number(match[3]));
  }
  return DEFAULT_MIZUNA_HEX;
}

/**
 * <img> または Blob から Canvas を使って鮮やかな色を抽出する（CPU読み取り最適化・即時解放）
 */
function extractVibrantFromDrawable(drawable: CanvasImageSource): ExtractedPalette {
  const canvas = document.createElement('canvas');
  const size = 48;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('No 2d context');
  }
  ctx.drawImage(drawable, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;
  canvas.width = 0;
  canvas.height = 0;

  let bestScore = -1;
  let bestR = 43;
  let bestG = 140;
  let bestB = 190;

  for (let i = 0; i < data.length; i += 16) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const a = data[i + 3];
    if (a < 128) continue;

    const max = Math.max(r, g, b) / 255;
    const min = Math.min(r, g, b) / 255;
    const l = (max + min) / 2;
    const d = max - min;
    const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));

    const lightnessPenalty = 1 - Math.abs(l - 0.55) * 1.4;
    const score = s * 2.0 + Math.max(0, lightnessPenalty);

    if (score > bestScore && l > 0.12 && l < 0.92) {
      bestScore = score;
      bestR = r;
      bestG = g;
      bestB = b;
    }
  }

  return buildPaletteFromRgb(bestR, bestG, bestB);
}

/**
 * PHPプロキシを使わず、ブラウザのみでアイコン画像からキーカラーを抽出する
 * 0. 抽出済みキャッシュがあれば通信・Canvas処理を一切行わず即座に返却（省バッテリー）
 * 1. fetch(mode: 'cors') でBlob取得 -> Canvas解析
 * 2. URLエンコード補正版やサーバー内蔵プロキシURLを試行
 * 3. メディアサーバーがCORSヘッダーを返さない設定の場合はサーバーの /api/meta の themeColor にフォールバック
 */
async function extractPaletteClientOnly(
  avatarUrl: string,
  serverAddress?: string
): Promise<ExtractedPalette | null> {
  const cached = getCachedPalette(avatarUrl);
  if (cached) {
    return cached;
  }

  const normalizedUrl = normalizeMisskeyAvatarUrl(avatarUrl);
  const candidateUrls: string[] = [avatarUrl];

  if (normalizedUrl !== avatarUrl) {
    candidateUrls.push(normalizedUrl);
  }
  if (serverAddress) {
    candidateUrls.push(
      `https://${serverAddress}/proxy/avatar.webp?url=${encodeURIComponent(avatarUrl)}&avatar=1`
    );
  }

  // 1. fetch + createImageBitmap でピクセル取得（標準キャッシュを優先し、失敗時のみreloadを試行）
  for (const candidate of candidateUrls) {
    for (const cacheMode of ['default', 'reload'] as RequestCache[]) {
      try {
        const res = await fetch(candidate, {
          mode: 'cors',
          credentials: 'omit',
          cache: cacheMode,
        });
        if (!res.ok) continue;
        const blob = await res.blob();
        let palette: ExtractedPalette;
        if (typeof createImageBitmap === 'function') {
          const bitmap = await createImageBitmap(blob);
          try {
            palette = extractVibrantFromDrawable(bitmap);
          } finally {
            bitmap.close();
          }
        } else {
          const objectUrl = URL.createObjectURL(blob);
          try {
            palette = await new Promise<ExtractedPalette>((resolve, reject) => {
              const img = new Image();
              img.decoding = 'async';
              img.onload = () => {
                try {
                  resolve(extractVibrantFromDrawable(img));
                } catch (e) {
                  reject(e);
                }
              };
              img.onerror = reject;
              img.src = objectUrl;
            });
          } finally {
            URL.revokeObjectURL(objectUrl);
          }
        }
        setCachedPalette(avatarUrl, palette);
        return palette;
      } catch {
        // 次のキャッシュモードまたは次の候補URLを試行
      }
    }
  }

  // 2. フォールバック: Misskeyサーバー自身の /api/meta から themeColor を取得
  if (serverAddress) {
    try {
      const metaRes = await fetch(`https://${serverAddress}/api/meta`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ detail: false }),
      });
      if (metaRes.ok) {
        const meta = await metaRes.json();
        if (typeof meta?.themeColor === 'string') {
          const rgb = hexToRgbTuple(meta.themeColor);
          if (rgb) {
            const palette = buildPaletteFromRgb(rgb[0], rgb[1], rgb[2]);
            setCachedPalette(avatarUrl, palette);
            return palette;
          }
        }
      }
    } catch {
      // 無視してnullを返す
    }
  }

  return null;
}

const COLOR_VISION_CLASSES = [
  'cv-preset-red-green',
  'cv-preset-blue-yellow',
  'cv-preset-high-contrast',
] as const;

/**
 * 色覚サポート・視認性プリセットのクラスを DOM (html / body) へ適用する
 */
export function applyColorVisionPresetClass(preset?: ColorVisionPreset): void {
  if (typeof document === 'undefined') return;
  const normalized = preset ?? 'none';
  safeLocalStorage.setItem(COLOR_VISION_CACHE_KEY, normalized);
  const targets = [document.documentElement, document.body];
  for (const el of targets) {
    el.classList.remove(...COLOR_VISION_CLASSES);
    if (normalized === 'red_green') el.classList.add('cv-preset-red-green');
    else if (normalized === 'blue_yellow') el.classList.add('cv-preset-blue-yellow');
    else if (normalized === 'high_contrast') el.classList.add('cv-preset-high-contrast');
  }
}

/**
 * 設定と現在のアカウントアイコンに基づいてライト/ダークモードおよびMaterial 3テーマカラーCSS変数を適用する
 */
export async function applyThemeAndMode(
  settings: SettingRecord,
  avatarUrl?: string,
  serverAddress?: string,
  accountThemeColor?: string
): Promise<[string | null, string | null, string | null]> {
  applyColorVisionPresetClass(settings.color_vision_preset);
  // 1. ダークモード判定 (1: 無効(light), 2: 端末設定(auto), 3: 有効(dark))
  const prefersDark =
    typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;

  const isDark =
    settings.is_darkmode === 3 || (settings.is_darkmode === 2 && prefersDark);

  const activeMode: 'light' | 'dark' = isDark ? 'dark' : 'light';
  safeLocalStorage.setItem('mizuna_theme_mode_v1', activeMode);

  const isNewYear = isNewYearSanganichiJst();
  const defaultThemeHex = isNewYear ? NEW_YEAR_MIZUNA_HEX : DEFAULT_MIZUNA_HEX;

  if (typeof document !== 'undefined') {
    document.body.classList.remove('light', 'dark');
    document.body.classList.add(activeMode);
    document.documentElement.classList.remove('light', 'dark');
    document.documentElement.classList.add(activeMode);
    document.body.classList.toggle('mizuna-newyear', isNewYear);
    document.documentElement.classList.toggle('mizuna-newyear', isNewYear);
  }

  // 2. テーマカラーの適用
  const rawManualColor =
    settings.theme_color_scope === 'per_account'
      ? (accountThemeColor?.trim() || settings.custom_theme_color?.trim() || '')
      : (settings.custom_theme_color?.trim() || '');
  const manualHex = /^#[0-9a-fA-F]{6}$/.test(rawManualColor) ? rawManualColor : '';

  let themeHex = manualHex || defaultThemeHex;
  let updatedLatestColors: [string | null, string | null, string | null] =
    settings.latest_theme_color ?? ['lightblue', 'black', 'black'];

  if (!settings.is_pick_theme_color || !settings.is_visible_icon) {
    themeHex = manualHex || defaultThemeHex;
    if (typeof document !== 'undefined') {
      document.documentElement.style.setProperty(
        '--main_color',
        manualHex || (isDark ? 'darkblue' : 'lightblue')
      );
      document.documentElement.style.setProperty('--background_color', isDark ? '#101418' : '#f8fafe');
      document.documentElement.style.setProperty('--text_color', isDark ? '#e0e3e8' : '#181c20');
      document.documentElement.style.setProperty('--button_text_color', isDark ? '#ffffff' : '#181c20');
    }

    if (!settings.is_visible_icon && !manualHex) {
      updatedLatestColors = ['lightblue', 'black', 'black'];
      await updateSettingDb({ latest_theme_color: updatedLatestColors });
    }
  } else {
    // キャッシュ済みの色をまず即座に適用
    if (settings.latest_theme_color?.[0] && typeof document !== 'undefined') {
      themeHex = parseColorToHex(settings.latest_theme_color[0]);
      document.documentElement.style.setProperty('--main_color', settings.latest_theme_color[0]);
      document.documentElement.style.setProperty('--text_color', settings.latest_theme_color[1] ?? 'black');
      document.documentElement.style.setProperty(
        '--button_text_color',
        isDark ? 'white' : (settings.latest_theme_color[2] ?? 'black')
      );
    }

    // アイコン画像からカラー抽出（キャッシュヒット時は通信・Canvas処理ゼロ）
    if (avatarUrl && !avatarUrl.endsWith('/icon.png')) {
      const extracted = await extractPaletteClientOnly(avatarUrl, serverAddress);
      if (extracted) {
        themeHex = extracted.hex;
        const nextColors: [string, string, string] = [
          extracted.lightRgb,
          extracted.darkRgb,
          extracted.darkRgb,
        ];
        if (typeof document !== 'undefined') {
          document.documentElement.style.setProperty('--main_color', extracted.lightRgb);
          document.documentElement.style.setProperty('--text_color', extracted.darkRgb);
          document.documentElement.style.setProperty(
            '--button_text_color',
            isDark ? 'white' : extracted.darkRgb
          );
        }
        if (
          settings.latest_theme_color?.[0] !== nextColors[0] ||
          settings.latest_theme_color?.[1] !== nextColors[1]
        ) {
          updatedLatestColors = nextColors;
          await updateSettingDb({ latest_theme_color: updatedLatestColors });
        } else {
          updatedLatestColors = nextColors;
        }
      }
    }
  }

  // テーマカラーまたはモード変更時に Material Dynamic Colors のトークンを直接DOMへ適用
  if (lastAppliedThemeHex !== themeHex || lastAppliedThemeMode !== activeMode || !currentDynamicTheme) {
    try {
      if (typeof materialDynamicColors === 'function') {
        let theme = dynamicThemeCache.get(themeHex);
        if (!theme) {
          theme = await materialDynamicColors(themeHex);
          if (theme) {
            setBoundedMapEntry(dynamicThemeCache, themeHex, theme, 24);
          }
        }
        if (theme && theme[activeMode]) {
          currentDynamicTheme = theme;
          applyDynamicColorTokens(theme[activeMode]);
        }
      }
      lastAppliedThemeHex = themeHex;
      lastAppliedThemeMode = activeMode;
    } catch (e) {
      console.warn('Material dynamic colors update skipped:', e);
    }
  }

  return updatedLatestColors;
}

/**
 * デバッグ用またはカスタム指定されたテーマカラーを直接適用する
 */
export async function applyCustomThemeColor(hex: string, isDark?: boolean): Promise<void> {
  const mode = (isDark !== undefined ? isDark : document.body.classList.contains('dark')) ? 'dark' : 'light';
  try {
    if (typeof materialDynamicColors === 'function') {
      const theme = await (materialDynamicColors as any)(hex);
      if (theme && theme[mode]) {
        applyDynamicColorTokens(theme[mode]);
      }
    }
    lastAppliedThemeHex = hex;
  } catch (e) {
    console.warn('Custom theme color update skipped:', e);
  }
}
