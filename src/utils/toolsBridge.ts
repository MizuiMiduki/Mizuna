export const BLOSSOMS_TOOLS_ORIGIN = 'https://tools.blossomsarchive.com';
export const BLOSSOMS_TOOLS_URL = `${BLOSSOMS_TOOLS_ORIGIN}/?from=mizuna`;
export const DEFAULT_VIDEO_TOOL_PATH = '/video-editor';
/** 動画編集導線（tools.blossomsarchive.com/video-editor）を有効化 */
export const ENABLE_TOOLS_VIDEO_EDIT = true;

export type ToolsMediaType = 'image' | 'video';

export interface BlossomsToolPreset {
  id: string;
  label: string;
  path: string;
  icon: string;
  role?: 'editor' | 'wrapper';
  mediaTypes?: ToolsMediaType[];
}

export const BLOSSOMS_TOOLS_PRESETS: readonly BlossomsToolPreset[] = [
  { id: 'image-editor', label: '画像編集', path: '/image-editor', icon: 'tune', mediaTypes: ['image'] },
  {
    id: 'exif-frame',
    label: 'EXIFフレーム',
    path: '/exif-frame',
    icon: 'photo_frame',
    role: 'wrapper',
    mediaTypes: ['image'],
  },
  { id: 'photo-composite', label: '立ち絵合成', path: '/photo-composite', icon: 'layers', mediaTypes: ['image'] },
  { id: 'mosaic-art', label: 'モザイクアート', path: '/mosaic-art', icon: 'grid_on', mediaTypes: ['image'] },
  { id: 'video-editor', label: '動画編集', path: '/video-editor', icon: 'movie', mediaTypes: ['video'] },
];

export function normalizeToolsPresetList(raw: unknown): BlossomsToolPreset[] | null {
  if (!Array.isArray(raw)) return null;
  const list: BlossomsToolPreset[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim() : '';
    const label = typeof obj.label === 'string' ? obj.label.trim() : '';
    const rawPath = typeof obj.path === 'string' ? obj.path.trim() : '';
    const icon = typeof obj.icon === 'string' && obj.icon.trim() ? obj.icon.trim() : 'tune';
    if (!id || !label || !rawPath) continue;
    const path = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
    const role = obj.role === 'wrapper' || obj.role === 'editor' ? obj.role : undefined;
    const mediaTypes = Array.isArray(obj.mediaTypes)
      ? obj.mediaTypes.filter((m): m is ToolsMediaType => m === 'image' || m === 'video')
      : undefined;
    list.push({
      id,
      label,
      path,
      icon,
      ...(role ? { role } : {}),
      ...(mediaTypes && mediaTypes.length > 0 ? { mediaTypes } : {}),
    });
  }
  return list.length > 0 ? list : null;
}

export function filterToolsPresetsForFile(
  file: Pick<File, 'type'>,
  presets: readonly BlossomsToolPreset[]
): BlossomsToolPreset[] {
  const mediaKind: ToolsMediaType = file.type.startsWith('video/') ? 'video' : 'image';
  const filtered = presets.filter(
    (preset) => !preset.mediaTypes || preset.mediaTypes.includes(mediaKind)
  );
  return filtered.length > 0 ? filtered : [...presets];
}

export function resolveInitialToolsPath(
  file: Pick<File, 'type'>,
  presets: readonly BlossomsToolPreset[] = BLOSSOMS_TOOLS_PRESETS
): string {
  if (file.type.startsWith('video/')) {
    const videoPreset = presets.find((p) => p.mediaTypes?.includes('video'));
    return videoPreset?.path ?? DEFAULT_VIDEO_TOOL_PATH;
  }
  const imagePreset = presets.find((p) => !p.mediaTypes || p.mediaTypes.includes('image'));
  return imagePreset?.path ?? presets[0]?.path ?? '/image-editor';
}

export function buildBlossomsToolsUrl(path: string = BLOSSOMS_TOOLS_PRESETS[0].path): string {
  const withLeading = path.startsWith('/') ? path : `/${path}`;
  const withTrailing = withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
  return `${BLOSSOMS_TOOLS_ORIGIN}${withTrailing}?from=mizuna`;
}

export const TOOLS_MSG_READY = 'mizuna:tools-ready';
export const TOOLS_MSG_EDIT_IMAGE = 'mizuna:edit-image';
export const TOOLS_MSG_REQUEST_RESULT = 'mizuna:request-result';
export const TOOLS_MSG_IMAGE_RESULT = 'mizuna:image-result';
export const TOOLS_MSG_VIDEO_RESULT = 'mizuna:video-result';
export const TOOLS_MSG_EXPORT_PROGRESS = 'mizuna:export-progress';
export const TOOLS_MSG_EXPORT_ERROR = 'mizuna:export-error';
export const TOOLS_MSG_REQUEST_HANDOFF = 'mizuna:request-handoff';
export const TOOLS_MSG_HANDOFF_RESULT = 'mizuna:handoff-result';
export const TOOLS_MSG_HANDOFF_ERROR = 'mizuna:handoff-error';
export const TOOLS_MSG_NAVIGATE = 'mizuna:navigate';
export const TOOLS_MSG_CANCEL = 'mizuna:tools-cancel';

export interface ToolsImageResultPayload {
  type: typeof TOOLS_MSG_IMAGE_RESULT | typeof TOOLS_MSG_VIDEO_RESULT | typeof TOOLS_MSG_HANDOFF_RESULT;
  file?: Blob;
  name?: string;
  mimeType?: string;
}

export interface ToolsEditorPresets {
  watermark?: {
    enabled?: boolean;
    text?: string;
    pattern?: 'diagonal' | 'grid' | 'center-huge';
    opacity?: number;
  };
  signature?: {
    enabled?: boolean;
    text?: string;
    position?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center';
    opacity?: number;
  };
}

export interface ToolsBridgeSessionOptions {
  file: File | (() => File);
  exifSourceFile?: File;
  presets?: ToolsEditorPresets | (() => ToolsEditorPresets | undefined);
  getTargetWindow: () => Window | null;
  onResult: (editedFile: File) => void;
  onHandoffResult?: (handoffFile: File) => void;
  onHandoffError?: () => void;
  onExportProgress?: (progress: number, stage?: string) => void;
  onExportError?: (message: string) => void;
  onCancel?: () => void;
  onReady?: (sourceWindow: Window | null, tools?: BlossomsToolPreset[]) => void;
  targetOrigin?: string;
}

/**
 * postMessage で受け取った結果ペイロードから File オブジェクトを取り出す
 */
export function extractEditedFileFromToolsMessage(
  data: unknown,
  fallbackName: string
): File | null {
  if (!data || typeof data !== 'object') return null;
  const payload = data as Partial<ToolsImageResultPayload>;
  if (
    payload.type !== TOOLS_MSG_IMAGE_RESULT &&
    payload.type !== TOOLS_MSG_VIDEO_RESULT &&
    payload.type !== TOOLS_MSG_HANDOFF_RESULT
  ) {
    return null;
  }

  const isVideoResult = payload.type === TOOLS_MSG_VIDEO_RESULT;
  const raw = payload.file;
  if (!raw || !(raw instanceof Blob) || raw.size === 0) {
    return null;
  }

  const resolvedName =
    typeof payload.name === 'string' && payload.name.trim().length > 0
      ? payload.name.trim()
      : raw instanceof File && raw.name
        ? raw.name
        : fallbackName || (isVideoResult ? 'edited.webm' : 'edited.png');

  const resolvedType =
    typeof payload.mimeType === 'string' && payload.mimeType.trim().length > 0
      ? payload.mimeType.trim()
      : raw.type || (isVideoResult ? 'video/webm' : 'image/png');

  if (raw instanceof File && raw.name === resolvedName && raw.type === resolvedType) {
    return raw;
  }

  return new File([raw], resolvedName, { type: resolvedType });
}

/**
 * 指定ウィンドウへ編集対象画像を送信する
 */
export function sendImageToToolsWindow(
  targetWindow: Window | null | undefined,
  file: File,
  targetOrigin: string = BLOSSOMS_TOOLS_ORIGIN,
  presets?: ToolsEditorPresets,
  exifSourceFile?: File
): boolean {
  if (!targetWindow || typeof targetWindow.postMessage !== 'function') {
    return false;
  }
  targetWindow.postMessage(
    {
      type: TOOLS_MSG_EDIT_IMAGE,
      file,
      name: file.name,
      mimeType: file.type,
      ...(exifSourceFile ? { exifSourceFile } : {}),
      ...(presets ? { presets } : {}),
    },
    targetOrigin
  );
  return true;
}

/**
 * 指定ウィンドウへ編集結果の書き出しを要求する
 */
export function requestResultFromToolsWindow(
  targetWindow: Window | null | undefined,
  targetOrigin: string = BLOSSOMS_TOOLS_ORIGIN
): boolean {
  if (!targetWindow || typeof targetWindow.postMessage !== 'function') {
    return false;
  }
  targetWindow.postMessage({ type: TOOLS_MSG_REQUEST_RESULT }, targetOrigin);
  return true;
}

/**
 * 指定ウィンドウへツール切り替え前の中間画像書き出しを要求する
 */
export function requestHandoffFromToolsWindow(
  targetWindow: Window | null | undefined,
  targetOrigin: string = BLOSSOMS_TOOLS_ORIGIN
): boolean {
  if (!targetWindow || typeof targetWindow.postMessage !== 'function') {
    return false;
  }
  targetWindow.postMessage({ type: TOOLS_MSG_REQUEST_HANDOFF }, targetOrigin);
  return true;
}

/**
 * 単一 iframe 内の BlossomsArchive Tools に SPA ルート遷移を指示する
 */
export function navigateToolsWindow(
  targetWindow: Window | null | undefined,
  path: string,
  targetOrigin: string = BLOSSOMS_TOOLS_ORIGIN
): boolean {
  if (!targetWindow || typeof targetWindow.postMessage !== 'function') {
    return false;
  }
  targetWindow.postMessage({ type: TOOLS_MSG_NAVIGATE, path }, targetOrigin);
  return true;
}

/**
 * BlossomsArchive Tools との postMessage 双方向連携セッションを開始する
 */
export function createToolsEditSession(options: ToolsBridgeSessionOptions): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  const targetOrigin = options.targetOrigin ?? BLOSSOMS_TOOLS_ORIGIN;
  const resolveFile = (): File =>
    typeof options.file === 'function' ? options.file() : options.file;
  const resolvePresets = (): ToolsEditorPresets | undefined =>
    typeof options.presets === 'function' ? options.presets() : options.presets;

  const handleMessage = (event: MessageEvent) => {
    if (event.origin !== targetOrigin) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;

    const msgType = (data as { type?: unknown }).type;
    const currentFile = resolveFile();

    if (msgType === TOOLS_MSG_READY) {
      const sourceWin =
        event.source && typeof (event.source as Window).postMessage === 'function'
          ? (event.source as Window)
          : null;
      const targetWin = sourceWin ?? options.getTargetWindow();
      const dynamicTools = normalizeToolsPresetList((data as { tools?: unknown }).tools);
      sendImageToToolsWindow(
        targetWin,
        currentFile,
        targetOrigin,
        resolvePresets(),
        options.exifSourceFile
      );
      options.onReady?.(sourceWin, dynamicTools ?? undefined);
      return;
    }

    if (msgType === TOOLS_MSG_IMAGE_RESULT || msgType === TOOLS_MSG_VIDEO_RESULT) {
      const editedFile = extractEditedFileFromToolsMessage(data, currentFile.name);
      if (editedFile) {
        options.onResult(editedFile);
      }
      return;
    }

    if (msgType === TOOLS_MSG_HANDOFF_RESULT) {
      const handoffFile = extractEditedFileFromToolsMessage(data, currentFile.name);
      if (handoffFile) {
        options.onHandoffResult?.(handoffFile);
      } else {
        options.onHandoffError?.();
      }
      return;
    }

    if (msgType === TOOLS_MSG_HANDOFF_ERROR) {
      options.onHandoffError?.();
      return;
    }

    if (msgType === TOOLS_MSG_EXPORT_PROGRESS) {
      const rawProgress = (data as { progress?: unknown }).progress;
      if (typeof rawProgress === 'number' && Number.isFinite(rawProgress)) {
        const clamped = Math.max(0, Math.min(100, Math.round(rawProgress)));
        const rawStage = (data as { stage?: unknown }).stage;
        const stage =
          typeof rawStage === 'string' && rawStage.trim().length > 0 ? rawStage.trim() : undefined;
        options.onExportProgress?.(clamped, stage);
      }
      return;
    }

    if (msgType === TOOLS_MSG_EXPORT_ERROR) {
      const rawMsg = (data as { message?: unknown }).message;
      const msg =
        typeof rawMsg === 'string' && rawMsg.trim().length > 0
          ? rawMsg.trim()
          : '画像を書き出せませんでした';
      options.onExportError?.(msg);
      return;
    }

    if (msgType === TOOLS_MSG_CANCEL) {
      options.onCancel?.();
    }
  };

  window.addEventListener('message', handleMessage);
  return () => {
    window.removeEventListener('message', handleMessage);
  };
}

/**
 * 設定とアカウント情報から ToolsEditorModal 用の透かし・署名プリセットを生成する
 */
export function buildToolsEditorPresets(
  settings: {
    watermark_enabled?: boolean;
    watermark_text?: string;
    watermark_pattern?: 'diagonal' | 'grid' | 'center-huge';
    watermark_opacity?: number;
    watermark_position?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center' | 'none';
    signature_text?: string;
    signature_position?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center' | 'none';
  },
  account?: { username: string; address: string } | null,
  options?: { alreadyEdited?: boolean }
): ToolsEditorPresets {
  const defaultUserText = account ? `@${account.username}@${account.address}` : '';
  const signatureText =
    settings.signature_text?.trim() || settings.watermark_text?.trim() || defaultUserText;
  const watermarkText =
    settings.watermark_text?.trim() || defaultUserText || '@username@instance';
  const sigPos = settings.signature_position ?? settings.watermark_position;
  const hasSigPos = Boolean(sigPos && sigPos !== 'none');
  const resolvedSigPos = sigPos && sigPos !== 'none' ? sigPos : 'bottom-right';
  const alreadyEdited = Boolean(options?.alreadyEdited);

  return {
    watermark: {
      enabled: !alreadyEdited && Boolean(settings.watermark_enabled && watermarkText),
      text: watermarkText,
      pattern: settings.watermark_pattern || 'diagonal',
      opacity: (settings.watermark_opacity ?? 22) / 100,
    },
    signature: {
      enabled: !alreadyEdited && Boolean(hasSigPos && signatureText),
      text: signatureText,
      position: resolvedSigPos,
      opacity: 0.85,
    },
  };
}
