export const BLOSSOMS_TOOLS_ORIGIN = 'https://tools.blossomsarchive.com';
export const BLOSSOMS_TOOLS_URL = `${BLOSSOMS_TOOLS_ORIGIN}/?from=mizuna`;

export interface BlossomsToolPreset {
  id: string;
  label: string;
  path: string;
  icon: string;
}

export const BLOSSOMS_TOOLS_PRESETS: readonly BlossomsToolPreset[] = [
  { id: 'image-editor', label: '画像編集', path: '/image-editor', icon: 'tune' },
  { id: 'exif-frame', label: 'EXIFフレーム', path: '/exif-frame', icon: 'photo_frame' },
  { id: 'image-conversion', label: '画像変換', path: '/image_conversion', icon: 'transform' },
  { id: 'photo-composite', label: '合成・切り抜き', path: '/photo-composite', icon: 'layers' },
  { id: 'sns-avatar-checker', label: 'SNS比率確認', path: '/sns-avatar-checker', icon: 'account_circle' },
];

export function buildBlossomsToolsUrl(path: string = BLOSSOMS_TOOLS_PRESETS[0].path): string {
  const withLeading = path.startsWith('/') ? path : `/${path}`;
  const withTrailing = withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
  return `${BLOSSOMS_TOOLS_ORIGIN}${withTrailing}?from=mizuna`;
}

export const TOOLS_MSG_READY = 'mizuna:tools-ready';
export const TOOLS_MSG_EDIT_IMAGE = 'mizuna:edit-image';
export const TOOLS_MSG_IMAGE_RESULT = 'mizuna:image-result';
export const TOOLS_MSG_CANCEL = 'mizuna:tools-cancel';

export interface ToolsImageResultPayload {
  type: typeof TOOLS_MSG_IMAGE_RESULT;
  file?: Blob;
  name?: string;
  mimeType?: string;
}

export interface ToolsBridgeSessionOptions {
  file: File;
  getTargetWindow: () => Window | null;
  onResult: (editedFile: File) => void;
  onCancel?: () => void;
  onReady?: () => void;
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
  if (payload.type !== TOOLS_MSG_IMAGE_RESULT) return null;

  const raw = payload.file;
  if (!raw || !(raw instanceof Blob) || raw.size === 0) {
    return null;
  }

  const resolvedName =
    typeof payload.name === 'string' && payload.name.trim().length > 0
      ? payload.name.trim()
      : raw instanceof File && raw.name
        ? raw.name
        : fallbackName || 'edited.png';

  const resolvedType =
    typeof payload.mimeType === 'string' && payload.mimeType.trim().length > 0
      ? payload.mimeType.trim()
      : raw.type || 'image/png';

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
  targetOrigin: string = BLOSSOMS_TOOLS_ORIGIN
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
    },
    targetOrigin
  );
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

  const handleMessage = (event: MessageEvent) => {
    if (event.origin !== targetOrigin) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;

    const msgType = (data as { type?: unknown }).type;

    if (msgType === TOOLS_MSG_READY) {
      const targetWin =
        options.getTargetWindow() ??
        (event.source && typeof (event.source as Window).postMessage === 'function'
          ? (event.source as Window)
          : null);
      sendImageToToolsWindow(targetWin, options.file, targetOrigin);
      options.onReady?.();
      return;
    }

    if (msgType === TOOLS_MSG_IMAGE_RESULT) {
      const editedFile = extractEditedFileFromToolsMessage(data, options.file.name);
      if (editedFile) {
        options.onResult(editedFile);
      }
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
