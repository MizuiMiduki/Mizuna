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
  /** 圧縮進捗コールバック（0〜100%） */
  onProgress?: (progress: number) => void;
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

export function isWebCodecsVideoCompressionSupported(): boolean {
  return (
    typeof globalThis !== 'undefined' &&
    typeof VideoEncoder !== 'undefined' &&
    typeof VideoDecoder !== 'undefined'
  );
}

let preloadedMediabunnyPromise: Promise<unknown> | null = null;

/**
 * 動画圧縮エンジン（mediabunny）をバックグラウンドで事前読み込みし、初回圧縮の待ち時間をなくす
 */
export function preloadVideoCompressor(): void {
  if (!isWebCodecsVideoCompressionSupported()) return;
  if (!preloadedMediabunnyPromise) {
    preloadedMediabunnyPromise = import('mediabunny').catch(() => {
      preloadedMediabunnyPromise = null;
    });
  }
}

export type WebCodecsCompressOutcome =
  | { status: 'done'; file: File }
  | { status: 'skip' }
  | { status: 'fallback' };

/**
 * WebCodecs (mediabunny) を用いて非リアルタイム・ハードウェア支援で高速圧縮する
 */
export async function compressVideoWithWebCodecs(
  file: File,
  options: {
    maxDimension: number;
    videoBitsPerSecond: number;
    audioBitsPerSecond: number;
    maxDurationSeconds: number;
    onProgress?: (progress: number) => void;
  }
): Promise<WebCodecsCompressOutcome> {
  if (!isWebCodecsVideoCompressionSupported()) {
    return { status: 'fallback' };
  }

  let input: import('mediabunny').Input | null = null;
  try {
    const {
      ALL_FORMATS,
      BlobSource,
      BufferTarget,
      Conversion,
      Input,
      Mp4OutputFormat,
      Output,
      WebMOutputFormat,
    } = await import('mediabunny');

    input = new Input({
      formats: ALL_FORMATS,
      source: new BlobSource(file),
    });

    const duration = await input.computeDuration();
    if (
      !Number.isFinite(duration) ||
      duration <= 0 ||
      duration > options.maxDurationSeconds
    ) {
      return { status: 'skip' };
    }

    const primaryVideo = await input.getPrimaryVideoTrack();
    if (
      !primaryVideo ||
      primaryVideo.displayWidth <= 0 ||
      primaryVideo.displayHeight <= 0
    ) {
      return { status: 'skip' };
    }

    const longestSide = Math.max(primaryVideo.displayWidth, primaryVideo.displayHeight);
    const needsResize = longestSide > options.maxDimension;
    let targetFrameRate: number | undefined;
    let sourceBitrate: number | undefined;

    if (typeof primaryVideo.computePacketStats === 'function') {
      try {
        const stats = await primaryVideo.computePacketStats(120);
        if (Number.isFinite(stats.averagePacketRate) && stats.averagePacketRate > 62) {
          targetFrameRate = 60;
        }
        if (Number.isFinite(stats.averageBitrate) && stats.averageBitrate > 0) {
          sourceBitrate = stats.averageBitrate;
        }
      } catch {
        // パケット統計取得に失敗しても変換自体は続行する
      }
    }

    // すでに十分小さくフレームレートも上限内（60fps以下）の動画は再エンコードを省略して即完了させる
    if (
      !needsResize &&
      targetFrameRate === undefined &&
      sourceBitrate !== undefined &&
      sourceBitrate <= options.videoBitsPerSecond * 1.1
    ) {
      return { status: 'skip' };
    }

    const { width, height } = computeScaledVideoDimensions(
      primaryVideo.displayWidth,
      primaryVideo.displayHeight,
      options.maxDimension
    );

    const targets: Array<{
      createFormat: () => import('mediabunny').OutputFormat;
      ext: 'mp4' | 'webm';
      mimeType: string;
      codec?: 'avc';
      hardwareAcceleration: 'prefer-hardware' | 'no-preference';
    }> = [
      {
        createFormat: () => new Mp4OutputFormat(),
        ext: 'mp4',
        mimeType: 'video/mp4',
        codec: 'avc',
        hardwareAcceleration: 'prefer-hardware',
      },
      {
        createFormat: () => new Mp4OutputFormat(),
        ext: 'mp4',
        mimeType: 'video/mp4',
        hardwareAcceleration: 'no-preference',
      },
      {
        createFormat: () => new WebMOutputFormat(),
        ext: 'webm',
        mimeType: 'video/webm',
        hardwareAcceleration: 'prefer-hardware',
      },
    ];

    for (const candidate of targets) {
      const target = new BufferTarget();
      const output = new Output({
        format: candidate.createFormat(),
        target,
      });

      const conversion = await Conversion.init({
        input,
        output,
        tracks: 'primary',
        showWarnings: false,
        video: {
          ...(candidate.codec ? { codec: candidate.codec } : {}),
          ...(needsResize ? { width, height, fit: 'contain' as const } : {}),
          ...(targetFrameRate !== undefined ? { frameRate: targetFrameRate } : {}),
          bitrate: options.videoBitsPerSecond,
          hardwareAcceleration: candidate.hardwareAcceleration,
          forceTranscode: true,
        },
        audio: {
          bitrate: options.audioBitsPerSecond,
        },
      });

      if (!conversion.isValid) {
        continue;
      }

      let lastReportedProgress = -1;
      const reportProgress = (pct: number) => {
        const clamped = Math.max(0, Math.min(100, Math.round(pct)));
        if (clamped !== lastReportedProgress) {
          lastReportedProgress = clamped;
          options.onProgress?.(clamped);
        }
      };
      reportProgress(0);
      conversion.onProgress = (progress) => {
        reportProgress(progress * 100);
      };

      try {
        await conversion.execute();
      } catch {
        continue;
      }
      reportProgress(100);
      const buffer = target.buffer;
      if (!buffer || buffer.byteLength <= 0 || buffer.byteLength >= file.size) {
        return { status: 'skip' };
      }

      return {
        status: 'done',
        file: new File([buffer], buildCompressedVideoFileName(file.name, candidate.ext), {
          type: candidate.mimeType,
          lastModified: Date.now(),
        }),
      };
    }

    return { status: 'fallback' };
  } catch (err) {
    console.warn('WebCodecs video compression fallback to MediaRecorder:', err);
    return { status: 'fallback' };
  } finally {
    input?.dispose();
  }
}

/**
 * MediaRecorder を使ったフォールバック動画圧縮（WebCodecs 非対応環境向け）
 */
async function compressVideoWithMediaRecorder(
  file: File,
  options: {
    maxDimension: number;
    videoBitsPerSecond: number;
    audioBitsPerSecond: number;
    maxDurationSeconds: number;
    onProgress?: (progress: number) => void;
  }
): Promise<File> {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    typeof MediaRecorder === 'undefined'
  ) {
    return file;
  }

  const supported = selectSupportedVideoMimeType();
  if (!supported) {
    return file;
  }

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.playsInline = true;
  video.preload = 'auto';
  video.src = objectUrl;

  let audioCtx: AudioContext | null = null;
  let combinedStream: MediaStream | null = null;
  let rafId = 0;
  let rvfcId = 0;
  const videoWithRvfc = video as HTMLVideoElement & {
    requestVideoFrameCallback?: (cb: () => void) => number;
    cancelVideoFrameCallback?: (id: number) => void;
  };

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
      video.duration > options.maxDurationSeconds ||
      video.videoWidth <= 0 ||
      video.videoHeight <= 0
    ) {
      return file;
    }

    const { width, height } = computeScaledVideoDimensions(
      video.videoWidth,
      video.videoHeight,
      options.maxDimension
    );

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof canvas.captureStream !== 'function') {
      return file;
    }

    const canvasStream = canvas.captureStream(60);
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
      videoBitsPerSecond: options.videoBitsPerSecond,
      audioBitsPerSecond: options.audioBitsPerSecond,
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

      let lastReportedProgress = -1;
      const reportProgress = (pct: number) => {
        const clamped = Math.max(0, Math.min(100, Math.round(pct)));
        if (clamped !== lastReportedProgress) {
          lastReportedProgress = clamped;
          options.onProgress?.(clamped);
        }
      };

      const drawFrame = () => {
        if (video.paused || video.ended) return;
        ctx.drawImage(video, 0, 0, width, height);
        if (video.duration > 0) {
          reportProgress((video.currentTime / video.duration) * 100);
        }
        if (typeof videoWithRvfc.requestVideoFrameCallback === 'function') {
          rvfcId = videoWithRvfc.requestVideoFrameCallback(drawFrame);
        } else {
          rafId = window.requestAnimationFrame(drawFrame);
        }
      };

      video.onended = () => {
        ctx.drawImage(video, 0, 0, width, height);
        reportProgress(100);
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      };

      reportProgress(0);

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
    if (rvfcId && typeof videoWithRvfc.cancelVideoFrameCallback === 'function') {
      videoWithRvfc.cancelVideoFrameCallback(rvfcId);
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

let nextWorkerRequestId = 1;

async function compressVideoInWorker(
  file: File,
  options: {
    maxDimension: number;
    videoBitsPerSecond: number;
    audioBitsPerSecond: number;
    maxDurationSeconds: number;
    onProgress?: (progress: number) => void;
  }
): Promise<WebCodecsCompressOutcome | null> {
  if (typeof Worker === 'undefined') {
    return null;
  }

  return new Promise((resolve) => {
    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL('../workers/videoCompressionWorker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      resolve(null);
      return;
    }

    const requestId = nextWorkerRequestId++;
    const cleanup = () => {
      if (worker) {
        worker.terminate();
        worker = null;
      }
    };

    worker.onmessage = (
      event: MessageEvent<import('../workers/videoCompressionWorker').VideoWorkerResponse>
    ) => {
      const msg = event.data;
      if (!msg || msg.id !== requestId) return;
      if (msg.type === 'progress') {
        options.onProgress?.(msg.progress);
        return;
      }
      cleanup();
      if (msg.status === 'done' && msg.file) {
        resolve({ status: 'done', file: msg.file });
      } else if (msg.status === 'skip') {
        resolve({ status: 'skip' });
      } else {
        resolve({ status: 'fallback' });
      }
    };

    worker.onerror = () => {
      cleanup();
      resolve(null);
    };

    worker.postMessage({
      id: requestId,
      file,
      options: {
        maxDimension: options.maxDimension,
        videoBitsPerSecond: options.videoBitsPerSecond,
        audioBitsPerSecond: options.audioBitsPerSecond,
        maxDurationSeconds: options.maxDurationSeconds,
      },
    });
  });
}

/**
 * ブラウザ上で動画を再エンコードして軽量化する。
 * WebCodecs 対応環境では Web Worker 上で非リアルタイム高速処理し、非対応時は MediaRecorder にフォールバックする。
 * 長時間動画・元より小さくならない場合は元ファイルをそのまま返す。
 */
export async function compressVideo(
  file: File,
  options: VideoCompressionOptions = {}
): Promise<File> {
  if (typeof window === 'undefined') {
    return file;
  }

  const minSizeBytes = options.minSizeBytes ?? DEFAULT_MIN_SIZE_BYTES;
  if (file.size < minSizeBytes) {
    return file;
  }

  const resolvedOptions = {
    maxDimension: options.maxDimension ?? DEFAULT_MAX_DIMENSION,
    videoBitsPerSecond: options.videoBitsPerSecond ?? DEFAULT_VIDEO_BPS,
    audioBitsPerSecond: options.audioBitsPerSecond ?? DEFAULT_AUDIO_BPS,
    maxDurationSeconds: options.maxDurationSeconds ?? DEFAULT_MAX_DURATION_SEC,
    onProgress: options.onProgress,
  };

  if (isWebCodecsVideoCompressionSupported()) {
    const workerOutcome = await compressVideoInWorker(file, resolvedOptions);
    const outcome = workerOutcome ?? (await compressVideoWithWebCodecs(file, resolvedOptions));
    if (outcome.status === 'done') {
      return outcome.file;
    }
    if (outcome.status === 'skip') {
      return file;
    }
  }

  return compressVideoWithMediaRecorder(file, resolvedOptions);
}
