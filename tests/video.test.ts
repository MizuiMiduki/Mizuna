import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  computeScaledVideoDimensions,
  selectSupportedVideoMimeType,
  compressVideo,
  resolveVideoCompressionOptions,
} from '../src/utils/video';

describe('Video Compression Utilities', () => {
  const originalMediaRecorder = globalThis.MediaRecorder;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalMediaRecorder) {
      globalThis.MediaRecorder = originalMediaRecorder;
    } else {
      delete (globalThis as { MediaRecorder?: typeof MediaRecorder }).MediaRecorder;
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
});
