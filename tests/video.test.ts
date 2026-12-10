import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  computeScaledVideoDimensions,
  selectSupportedVideoMimeType,
  compressVideo,
  resolveVideoCompressionOptions,
  isWebCodecsVideoCompressionSupported,
} from '../src/utils/video';

const mediabunnyMocks = vi.hoisted(() => ({
  computeDuration: vi.fn(),
  getPrimaryVideoTrack: vi.fn(),
  dispose: vi.fn(),
  init: vi.fn(),
  execute: vi.fn(),
  bufferValue: null as ArrayBuffer | null,
}));

vi.mock('mediabunny', () => ({
  ALL_FORMATS: [],
  BlobSource: class {},
  Input: class {
    computeDuration = mediabunnyMocks.computeDuration;
    getPrimaryVideoTrack = mediabunnyMocks.getPrimaryVideoTrack;
    dispose = mediabunnyMocks.dispose;
  },
  BufferTarget: class {
    get buffer() {
      return mediabunnyMocks.bufferValue;
    }
  },
  Output: class {},
  Mp4OutputFormat: class {},
  WebMOutputFormat: class {},
  Conversion: {
    init: mediabunnyMocks.init,
  },
}));

describe('Video Compression Utilities', () => {
  const originalMediaRecorder = globalThis.MediaRecorder;
  const originalVideoEncoder = (globalThis as { VideoEncoder?: unknown }).VideoEncoder;
  const originalVideoDecoder = (globalThis as { VideoDecoder?: unknown }).VideoDecoder;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalMediaRecorder) {
      globalThis.MediaRecorder = originalMediaRecorder;
    } else {
      delete (globalThis as { MediaRecorder?: typeof MediaRecorder }).MediaRecorder;
    }
    if (originalVideoEncoder !== undefined) {
      (globalThis as { VideoEncoder?: unknown }).VideoEncoder = originalVideoEncoder;
    } else {
      delete (globalThis as { VideoEncoder?: unknown }).VideoEncoder;
    }
    if (originalVideoDecoder !== undefined) {
      (globalThis as { VideoDecoder?: unknown }).VideoDecoder = originalVideoDecoder;
    } else {
      delete (globalThis as { VideoDecoder?: unknown }).VideoDecoder;
    }
  });

  it('computeScaledVideoDimensions keeps even dimensions and scales down above maxDimension', () => {
    expect(computeScaledVideoDimensions(1920, 1080, 1280)).toEqual({
      width: 1280,
      height: 720,
    });
    expect(computeScaledVideoDimensions(1080, 1920, 1280)).toEqual({
      width: 720,
      height: 1280,
    });
    expect(computeScaledVideoDimensions(641, 361, 1280)).toEqual({
      width: 640,
      height: 360,
    });
    expect(computeScaledVideoDimensions(0, 0, 1280)).toEqual({
      width: 2,
      height: 2,
    });
  });

  it('selectSupportedVideoMimeType prefers mp4 then webm', () => {
    const isTypeSupported = vi.fn((type: string) => type === 'video/webm;codecs=vp9,opus');
    globalThis.MediaRecorder = { isTypeSupported } as unknown as typeof MediaRecorder;

    expect(selectSupportedVideoMimeType()).toEqual({
      mimeType: 'video/webm;codecs=vp9,opus',
      ext: 'webm',
    });

    isTypeSupported.mockImplementation((type: string) => type === 'video/mp4');
    expect(selectSupportedVideoMimeType()).toEqual({
      mimeType: 'video/mp4',
      ext: 'mp4',
    });
  });

  it('compressVideo returns original file when MediaRecorder is unavailable or file is below minSizeBytes', async () => {
    delete (globalThis as { MediaRecorder?: typeof MediaRecorder }).MediaRecorder;
    const smallFile = new File([new Uint8Array(1024)], 'clip.mp4', { type: 'video/mp4' });
    expect(await compressVideo(smallFile)).toBe(smallFile);

    globalThis.MediaRecorder = {
      isTypeSupported: () => true,
    } as unknown as typeof MediaRecorder;
    expect(await compressVideo(smallFile)).toBe(smallFile);
  });

  it('resolveVideoCompressionOptions maps quality percent to bitrate and maxDimension', () => {
    expect(resolveVideoCompressionOptions(75)).toEqual({
      maxDimension: 1280,
      videoBitsPerSecond: 1_500_000,
    });
    expect(resolveVideoCompressionOptions(10)).toEqual({
      maxDimension: 1280,
      videoBitsPerSecond: 350_000,
    });
    expect(resolveVideoCompressionOptions(100)).toEqual({
      maxDimension: 1920,
      videoBitsPerSecond: 3_500_000,
    });
  });

  it('compressVideo uses WebCodecs/mediabunny when available and returns compressed mp4', async () => {
    (globalThis as { VideoEncoder?: unknown }).VideoEncoder = class {};
    (globalThis as { VideoDecoder?: unknown }).VideoDecoder = class {};
    expect(isWebCodecsVideoCompressionSupported()).toBe(true);

    const largeInput = new File([new Uint8Array(3 * 1024 * 1024)], 'movie.mov', {
      type: 'video/quicktime',
    });

    mediabunnyMocks.computeDuration.mockResolvedValue(12);
    mediabunnyMocks.getPrimaryVideoTrack.mockResolvedValue({
      displayWidth: 1920,
      displayHeight: 1080,
    });
    mediabunnyMocks.bufferValue = new Uint8Array(512 * 1024).buffer;
    const conversionMock: {
      isValid: boolean;
      onProgress?: (progress: number, processedTime: number) => void;
      execute: () => Promise<void>;
    } = {
      isValid: true,
      execute: vi.fn(async () => {
        conversionMock.onProgress?.(0.45, 5.4);
        conversionMock.onProgress?.(0.9, 10.8);
      }),
    };
    mediabunnyMocks.init.mockResolvedValue(conversionMock);

    const progressValues: number[] = [];
    const result = await compressVideo(largeInput, {
      onProgress: (p) => progressValues.push(p),
    });
    expect(result).not.toBe(largeInput);
    expect(result.name).toBe('movie_compressed.mp4');
    expect(result.type).toBe('video/mp4');
    expect(result.size).toBe(512 * 1024);
    expect(progressValues).toEqual([0, 45, 90, 100]);
    expect(mediabunnyMocks.init).toHaveBeenCalledWith(
      expect.objectContaining({
        tracks: 'primary',
        video: expect.objectContaining({
          width: 1280,
          height: 720,
          hardwareAcceleration: 'prefer-hardware',
          forceTranscode: true,
        }),
      })
    );
    expect(mediabunnyMocks.dispose).toHaveBeenCalledTimes(1);
  });

  it('compressVideo caps >60fps videos to 60fps and skips already-compact 60fps videos', async () => {
    (globalThis as { VideoEncoder?: unknown }).VideoEncoder = class {};
    (globalThis as { VideoDecoder?: unknown }).VideoDecoder = class {};
    mediabunnyMocks.init.mockClear();
    mediabunnyMocks.execute.mockClear();

    const input120fps = new File([new Uint8Array(4 * 1024 * 1024)], 'smooth.mp4', {
      type: 'video/mp4',
    });
    mediabunnyMocks.computeDuration.mockResolvedValue(10);
    mediabunnyMocks.getPrimaryVideoTrack.mockResolvedValue({
      displayWidth: 1280,
      displayHeight: 720,
      computePacketStats: vi.fn().mockResolvedValue({
        packetCount: 120,
        averagePacketRate: 120,
        averageBitrate: 4_000_000,
      }),
    });
    mediabunnyMocks.bufferValue = new Uint8Array(1024 * 1024).buffer;
    mediabunnyMocks.execute.mockResolvedValue(undefined);
    mediabunnyMocks.init.mockResolvedValue({
      isValid: true,
      execute: mediabunnyMocks.execute,
    });

    const out = await compressVideo(input120fps, { maxDimension: 1280, videoBitsPerSecond: 1_500_000 });
    expect(out.size).toBe(1024 * 1024);
    expect(mediabunnyMocks.init).toHaveBeenCalledWith(
      expect.objectContaining({
        video: expect.objectContaining({
          frameRate: 60,
          hardwareAcceleration: 'prefer-hardware',
        }),
      })
    );

    // すでに十分小さい解像度・60fps以下・ビットレートの動画は再エンコードをスキップする
    mediabunnyMocks.init.mockClear();
    mediabunnyMocks.getPrimaryVideoTrack.mockResolvedValue({
      displayWidth: 1280,
      displayHeight: 720,
      computePacketStats: vi.fn().mockResolvedValue({
        packetCount: 120,
        averagePacketRate: 60,
        averageBitrate: 1_200_000,
      }),
    });

    const compactInput = new File([new Uint8Array(3 * 1024 * 1024)], 'compact.mp4', {
      type: 'video/mp4',
    });
    const skipped = await compressVideo(compactInput, {
      maxDimension: 1280,
      videoBitsPerSecond: 1_500_000,
    });
    expect(skipped).toBe(compactInput);
    expect(mediabunnyMocks.init).not.toHaveBeenCalled();
  });

  it('compressVideo skips fallback when video exceeds maxDurationSeconds', async () => {
    (globalThis as { VideoEncoder?: unknown }).VideoEncoder = class {};
    (globalThis as { VideoDecoder?: unknown }).VideoDecoder = class {};
    const createElementSpy = vi.spyOn(document, 'createElement');

    const largeInput = new File([new Uint8Array(3 * 1024 * 1024)], 'long.mp4', {
      type: 'video/mp4',
    });
    mediabunnyMocks.computeDuration.mockResolvedValue(120);

    const result = await compressVideo(largeInput, { maxDurationSeconds: 60 });
    expect(result).toBe(largeInput);
    expect(createElementSpy).not.toHaveBeenCalled();
    expect(mediabunnyMocks.dispose).toHaveBeenCalledTimes(1);
  });
});
