export interface VideoCompressionOptions {
  /** 長辺の最大ピクセル数（デフォルト: 1280） */
  maxDimension?: number;
  /** 映像ビットレート bps（デフォルト: 1,500,000） */
  videoBitsPerSecond?: number;
  /** 音声ビットレート bps（デフォルト: 128,000） */
  audioBitsPerSecond?: number;
  /** 圧縮を試みる最大再生時間（秒、デフォルト: 60） */
  maxDurationSeconds?: number;
  /** このバイト数未満の動画はすでに十分小さいためスキップ（デフォルト: 2MB） */
  minSizeBytes?: number;
}

export interface SupportedVideoFormat {
  mimeType: string;
  ext: 'mp4' | 'webm';
}

const DEFAULT_MAX_DIMENSION = 1280;
const DEFAULT_VIDEO_BPS = 1_500_000;
const DEFAULT_AUDIO_BPS = 128_000;
const DEFAULT_MAX_DURATION_SEC = 60;
const DEFAULT_MIN_SIZE_BYTES = 2 * 1024 * 1024;

/**
 * 画質設定値 (10〜100、標準: 75) からビットレートと最大解像度を算出する
 */
export function resolveVideoCompressionOptions(
  qualityPercent = 75
): Pick<VideoCompressionOptions, 'maxDimension' | 'videoBitsPerSecond'> {
  const q = Math.min(100, Math.max(10, Math.round(qualityPercent)));
  let videoBitsPerSecond: number;
  if (q <= 75) {
    // 10% -> 350kbps, 75% -> 1.5Mbps
    const ratio = (q - 10) / 65;
    videoBitsPerSecond = Math.round(350_000 + ratio * (DEFAULT_VIDEO_BPS - 350_000));
  } else {
    // 75% -> 1.5Mbps, 100% -> 3.5Mbps
    const ratio = (q - 75) / 25;
    videoBitsPerSecond = Math.round(DEFAULT_VIDEO_BPS + ratio * 2_000_000);
  }
  const maxDimension = q >= 85 ? 1920 : DEFAULT_MAX_DIMENSION;
  return { maxDimension, videoBitsPerSecond };
}

/**
 * ブラウザの MediaRecorder がサポートしている動画形式を優先順に選択する
 */
export function selectSupportedVideoMimeType(): SupportedVideoFormat | null {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return null;
  }

  const candidates: SupportedVideoFormat[] = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', ext: 'webm' },
    { mimeType: 'video/webm', ext: 'webm' },
  ];

  for (const candidate of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(candidate.mimeType)) {
        return candidate;
      }
    } catch {
      // ignore unsupported query error
    }
  }
  return null;
}

/**
 * 動画エンコーダ要件（偶数サイズ）を満たしつつ長辺を maxDimension 以下へ縮小する
 */
export function computeScaledVideoDimensions(
  width: number,
  height: number,
  maxDimension = DEFAULT_MAX_DIMENSION
): { width: number; height: number } {
  if (width <= 0 || height <= 0) {
    return { width: 2, height: 2 };
  }

  const longest = Math.max(width, height);
  const scale = longest > maxDimension ? maxDimension / longest : 1;
  const toEven = (n: number) => Math.max(2, Math.floor((n * scale) / 2) * 2);
  return {
    width: toEven(width),
    height: toEven(height),
  };
}

function buildCompressedVideoFileName(originalName: string, ext: 'mp4' | 'webm'): string {
  const base = originalName.replace(/\.[^/.]+$/, '') || 'video';
  return `${base}_compressed.${ext}`;
}

/**
 * ブラウザ上で動画を再エンコードして軽量化する。
 * 非対応環境・長時間動画・元より小さくならない場合は元ファイルをそのまま返す。
 */
export async function compressVideo(
  file: File,
  options: VideoCompressionOptions = {}
): Promise<File> {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    typeof MediaRecorder === 'undefined'
  ) {
    return file;
  }

  const minSizeBytes = options.minSizeBytes ?? DEFAULT_MIN_SIZE_BYTES;
  if (file.size < minSizeBytes) {
    return file;
  }

  const supported = selectSupportedVideoMimeType();
  if (!supported) {
    return file;
  }

  const maxDimension = options.maxDimension ?? DEFAULT_MAX_DIMENSION;
  const videoBitsPerSecond = options.videoBitsPerSecond ?? DEFAULT_VIDEO_BPS;
  const audioBitsPerSecond = options.audioBitsPerSecond ?? DEFAULT_AUDIO_BPS;
  const maxDurationSeconds = options.maxDurationSeconds ?? DEFAULT_MAX_DURATION_SEC;

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.playsInline = true;
  video.preload = 'auto';
  video.src = objectUrl;

  let audioCtx: AudioContext | null = null;
  let combinedStream: MediaStream | null = null;
  let rafId = 0;

  try {
    await new Promise<void>((resolve, reject) => {
      const timeoutId = window.setTimeout(() => reject(new Error('Video metadata timeout')), 10_000);
      video.onloadedmetadata = () => {
        window.clearTimeout(timeoutId);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timeoutId);
        reject(new Error('Failed to load video metadata'));
      };
    });

    if (
      !Number.isFinite(video.duration) ||
      video.duration <= 0 ||
      video.duration > maxDurationSeconds ||
      video.videoWidth <= 0 ||
      video.videoHeight <= 0
    ) {
      return file;
    }

    const { width, height } = computeScaledVideoDimensions(
      video.videoWidth,
      video.videoHeight,
      maxDimension
    );

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof canvas.captureStream !== 'function') {
      return file;
    }

    const canvasStream = canvas.captureStream(30);
    const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

    // スピーカー出力せずに音声トラックを MediaRecorder へ渡す
    const AudioContextCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioContextCtor) {
      try {
        audioCtx = new AudioContextCtor();
        const source = audioCtx.createMediaElementSource(video);
        const dest = audioCtx.createMediaStreamDestination();
        source.connect(dest);
        for (const audioTrack of dest.stream.getAudioTracks()) {
          tracks.push(audioTrack);
        }
      } catch {
        // 音声ルート取得に失敗した場合は無音で続行せず元ファイルへフォールバックできるよう tracks のみ維持
      }
    }

    combinedStream = new MediaStream(tracks);
    const chunks: BlobPart[] = [];
    const recorder = new MediaRecorder(combinedStream, {
      mimeType: supported.mimeType,
      videoBitsPerSecond,
      audioBitsPerSecond,
    });

    const recordedBlob = await new Promise<Blob>((resolve, reject) => {
      const maxWaitMs = Math.ceil((video.duration + 12) * 1000);
      const safetyTimer = window.setTimeout(() => {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      }, maxWaitMs);

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          chunks.push(e.data);
        }
      };

      recorder.onerror = () => {
        window.clearTimeout(safetyTimer);
        reject(new Error('MediaRecorder error'));
      };

      recorder.onstop = () => {
        window.clearTimeout(safetyTimer);
        resolve(new Blob(chunks, { type: supported.mimeType.split(';')[0] }));
      };

      const drawFrame = () => {
        if (video.paused || video.ended) return;
        ctx.drawImage(video, 0, 0, width, height);
        rafId = window.requestAnimationFrame(drawFrame);
      };

      video.onended = () => {
        ctx.drawImage(video, 0, 0, width, height);
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      };

      recorder.start(250);
      video.play().then(drawFrame).catch((err) => {
        window.clearTimeout(safetyTimer);
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
        reject(err);
      });
    });

    if (recordedBlob.size <= 0 || recordedBlob.size >= file.size) {
      return file;
    }

    const baseType = supported.mimeType.split(';')[0];
    return new File([recordedBlob], buildCompressedVideoFileName(file.name, supported.ext), {
      type: baseType,
      lastModified: Date.now(),
    });
  } catch (err) {
    console.warn('Video compression skipped:', err);
    return file;
  } finally {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
    }
    if (combinedStream) {
      combinedStream.getTracks().forEach((t) => t.stop());
    }
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
    if (audioCtx && audioCtx.state !== 'closed') {
      void audioCtx.close().catch(() => {});
    }
  }
}
