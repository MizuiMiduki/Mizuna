export function isImageMimeType(mimeType?: string | null): boolean {
  return Boolean(mimeType?.startsWith('image/'));
}

export function isVideoMimeType(mimeType?: string | null): boolean {
  return Boolean(mimeType?.startsWith('video/'));
}

export function isAudioMimeType(mimeType?: string | null): boolean {
  return Boolean(mimeType?.startsWith('audio/'));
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
