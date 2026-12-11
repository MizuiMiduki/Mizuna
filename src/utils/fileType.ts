const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'ogg', 'opus', 'flac', 'm4a', 'aac', 'wma']);
const VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'webm', 'm4v', 'avi', 'mkv']);
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'heic', 'heif', 'bmp', 'svg']);

function getExt(fileName?: string): string {
  return (fileName?.split('.').pop() || '').toLowerCase();
}

export function isImageMimeType(mimeType?: string | null, fileName?: string): boolean {
  if (mimeType?.startsWith('image/')) return true;
  return !mimeType && IMAGE_EXTENSIONS.has(getExt(fileName));
}

export function isVideoMimeType(mimeType?: string | null, fileName?: string): boolean {
  if (mimeType?.startsWith('video/')) return true;
  return !mimeType && VIDEO_EXTENSIONS.has(getExt(fileName));
}

export function isAudioMimeType(mimeType?: string | null, fileName?: string): boolean {
  if (mimeType?.startsWith('audio/')) return true;
  return !mimeType && AUDIO_EXTENSIONS.has(getExt(fileName));
}

/**
 * MIME タイプとファイル名から Material Symbols アイコン名を返す
 */
export function getFileCategoryIcon(mimeType?: string | null, fileName?: string): string {
  const mime = (mimeType || '').toLowerCase();
  const ext = (fileName?.split('.').pop() || '').toLowerCase();

  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'movie';
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac'].includes(ext)) {
    return 'audio_file';
  }
  if (
    mime.includes('pdf') ||
    mime.startsWith('text/') ||
    ['pdf', 'txt', 'md', 'csv', 'json', 'doc', 'docx'].includes(ext)
  ) {
    return 'description';
  }
  if (
    mime.includes('zip') ||
    mime.includes('archive') ||
    mime.includes('compressed') ||
    ['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)
  ) {
    return 'folder_zip';
  }
  return 'insert_drive_file';
}

export function formatFileSizeShort(bytes?: number): string {
  const size = bytes ?? 0;
  if (size < 1024 * 1024) {
    return `${(size / 1024).toFixed(1)} KB`;
  }
  return `${(size / (1024 * 1024)).toFixed(2)} MB`;
}
