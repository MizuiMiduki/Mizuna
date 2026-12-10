import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  BLOSSOMS_TOOLS_ORIGIN,
  BLOSSOMS_TOOLS_PRESETS,
  ENABLE_TOOLS_VIDEO_EDIT,
  TOOLS_MSG_CANCEL,
  TOOLS_MSG_EDIT_IMAGE,
  TOOLS_MSG_EXPORT_ERROR,
  TOOLS_MSG_EXPORT_PROGRESS,
  TOOLS_MSG_HANDOFF_RESULT,
  TOOLS_MSG_IMAGE_RESULT,
  TOOLS_MSG_READY,
  TOOLS_MSG_REQUEST_HANDOFF,
  TOOLS_MSG_REQUEST_RESULT,
  TOOLS_MSG_VIDEO_RESULT,
  buildBlossomsToolsUrl,
  createToolsEditSession,
  extractEditedFileFromToolsMessage,
  filterToolsPresetsForFile,
  normalizeToolsPresetList,
  requestHandoffFromToolsWindow,
  requestResultFromToolsWindow,
  resolveInitialToolsPath,
} from '../src/utils/toolsBridge';

describe('toolsBridge', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('buildBlossomsToolsUrl', () => {
    it('always includes trailing slash before query string to avoid http 301 redirect', () => {
      expect(buildBlossomsToolsUrl('/image-editor')).toBe(
        'https://tools.blossomsarchive.com/image-editor/?from=mizuna'
      );
      expect(buildBlossomsToolsUrl('exif-frame/')).toBe(
        'https://tools.blossomsarchive.com/exif-frame/?from=mizuna'
      );
    });
  });

  describe('extractEditedFileFromToolsMessage', () => {
    it('returns File directly when payload contains a matching File', () => {
      const file = new File(['abc'], 'photo.png', { type: 'image/png' });
      const result = extractEditedFileFromToolsMessage(
        { type: TOOLS_MSG_IMAGE_RESULT, file },
        'fallback.png'
      );
      expect(result).toBe(file);
    });

    it('converts a Blob payload into a File using fallback name and type', () => {
      const blob = new Blob(['image-data'], { type: 'image/webp' });
      const result = extractEditedFileFromToolsMessage(
        { type: TOOLS_MSG_IMAGE_RESULT, file: blob, name: 'edited.webp' },
        'fallback.png'
      );
      expect(result).toBeInstanceOf(File);
      expect(result?.name).toBe('edited.webp');
      expect(result?.type).toBe('image/webp');
      expect(result?.size).toBe(blob.size);
    });

    it('returns null for empty blob or unrelated message type', () => {
      expect(
        extractEditedFileFromToolsMessage(
          { type: TOOLS_MSG_IMAGE_RESULT, file: new Blob([]) },
          'fallback.png'
        )
      ).toBeNull();
      expect(
        extractEditedFileFromToolsMessage(
          { type: 'other', file: new Blob(['abc'], { type: 'image/png' }) },
          'fallback.png'
        )
      ).toBeNull();
    });
  });

  describe('createToolsEditSession', () => {
    it('sends image on tools-ready and handles image-result and cancel only from trusted origin', () => {
      const sourceFile = new File(['original'], 'source.png', { type: 'image/png' });
      const postMessageMock = vi.fn();
      const targetWindow = { postMessage: postMessageMock } as unknown as Window;
      const onReady = vi.fn();
      const onResult = vi.fn();
      const onCancel = vi.fn();

      const cleanup = createToolsEditSession({
        file: sourceFile,
        getTargetWindow: () => targetWindow,
        onReady,
        onResult,
        onCancel,
      });

      // Untrusted origin should be ignored
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: 'https://evil.example',
          data: { type: TOOLS_MSG_READY },
        })
      );
      expect(postMessageMock).not.toHaveBeenCalled();
      expect(onReady).not.toHaveBeenCalled();

      // Trusted ready -> sends mizuna:edit-image and passes dynamic tools list to onReady
      const dynamicTools = [
        { id: 'custom-tool', label: '新ツール', path: 'custom-tool', icon: 'star' },
      ];
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: BLOSSOMS_TOOLS_ORIGIN,
          data: { type: TOOLS_MSG_READY, tools: dynamicTools },
        })
      );
      expect(onReady).toHaveBeenCalledTimes(1);
      expect(onReady).toHaveBeenCalledWith(null, [
        { id: 'custom-tool', label: '新ツール', path: '/custom-tool', icon: 'star' },
      ]);
      expect(postMessageMock).toHaveBeenCalledWith(
        {
          type: TOOLS_MSG_EDIT_IMAGE,
          file: sourceFile,
          name: 'source.png',
          mimeType: 'image/png',
        },
        BLOSSOMS_TOOLS_ORIGIN
      );

      // Trusted result -> invokes onResult with File
      const editedBlob = new Blob(['edited'], { type: 'image/jpeg' });
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: BLOSSOMS_TOOLS_ORIGIN,
          data: { type: TOOLS_MSG_IMAGE_RESULT, file: editedBlob, name: 'out.jpg', mimeType: 'image/jpeg' },
        })
      );
      expect(onResult).toHaveBeenCalledTimes(1);
      const savedFile = onResult.mock.calls[0][0] as File;
      expect(savedFile).toBeInstanceOf(File);
      expect(savedFile.name).toBe('out.jpg');
      expect(savedFile.type).toBe('image/jpeg');

      // Trusted cancel -> invokes onCancel
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: BLOSSOMS_TOOLS_ORIGIN,
          data: { type: TOOLS_MSG_CANCEL },
        })
      );
      expect(onCancel).toHaveBeenCalledTimes(1);

      // requestResultFromToolsWindow -> sends mizuna:request-result
      expect(requestResultFromToolsWindow(targetWindow)).toBe(true);
      expect(postMessageMock).toHaveBeenLastCalledWith(
        { type: TOOLS_MSG_REQUEST_RESULT },
        BLOSSOMS_TOOLS_ORIGIN
      );

      // After cleanup, further messages are ignored
      cleanup();
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: BLOSSOMS_TOOLS_ORIGIN,
          data: { type: TOOLS_MSG_CANCEL },
        })
      );
      expect(onCancel).toHaveBeenCalledTimes(1);
    });

    it('invokes onExportError when mizuna:export-error arrives from trusted origin', () => {
      const sourceFile = new File(['original'], 'source.png', { type: 'image/png' });
      const onExportError = vi.fn();

      const cleanup = createToolsEditSession({
        file: sourceFile,
        getTargetWindow: () => null,
        onResult: vi.fn(),
        onExportError,
      });

      window.dispatchEvent(
        new MessageEvent('message', {
          origin: BLOSSOMS_TOOLS_ORIGIN,
          data: { type: TOOLS_MSG_EXPORT_ERROR, message: '画像がありません' },
        })
      );
      expect(onExportError).toHaveBeenCalledWith('画像がありません');
      cleanup();
    });

    it('supports cross-tool handoff via mizuna:request-handoff and dynamic file getter', () => {
      let currentFile = new File(['step1'], 'step1.png', { type: 'image/png' });
      const postMessageMock = vi.fn();
      const targetWindow = { postMessage: postMessageMock } as unknown as Window;
      const onHandoffResult = vi.fn();

      const cleanup = createToolsEditSession({
        file: () => currentFile,
        getTargetWindow: () => targetWindow,
        onResult: vi.fn(),
        onHandoffResult,
      });

      expect(requestHandoffFromToolsWindow(targetWindow)).toBe(true);
      expect(postMessageMock).toHaveBeenCalledWith(
        { type: TOOLS_MSG_REQUEST_HANDOFF },
        BLOSSOMS_TOOLS_ORIGIN
      );

      const handoffBlob = new Blob(['step2'], { type: 'image/png' });
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: BLOSSOMS_TOOLS_ORIGIN,
          data: { type: TOOLS_MSG_HANDOFF_RESULT, file: handoffBlob, name: 'step2.png' },
        })
      );
      expect(onHandoffResult).toHaveBeenCalledTimes(1);
      currentFile = onHandoffResult.mock.calls[0][0] as File;
      expect(currentFile.name).toBe('step2.png');

      window.dispatchEvent(
        new MessageEvent('message', {
          origin: BLOSSOMS_TOOLS_ORIGIN,
          data: { type: TOOLS_MSG_READY },
        })
      );
      expect(postMessageMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          type: TOOLS_MSG_EDIT_IMAGE,
          file: currentFile,
          name: 'step2.png',
        }),
        BLOSSOMS_TOOLS_ORIGIN
      );

      cleanup();
    });

    it('normalizes mediaTypes and resolves initial path / filtered presets for video files', () => {
      const normalized = normalizeToolsPresetList([
        { id: 'img', label: '画像編集', path: '/image-editor', icon: 'tune', mediaTypes: ['image'] },
        { id: 'vid', label: '動画編集', path: '/video-editor', icon: 'movie', mediaTypes: ['video'] },
      ]);
      expect(normalized).toHaveLength(2);
      expect(normalized![1].mediaTypes).toEqual(['video']);

      const videoFile = new File(['v'], 'clip.mp4', { type: 'video/mp4' });
      const imageFile = new File(['i'], 'photo.png', { type: 'image/png' });

      expect(filterToolsPresetsForFile(videoFile, normalized!).map((p) => p.id)).toEqual(['vid']);
      expect(filterToolsPresetsForFile(imageFile, normalized!).map((p) => p.id)).toEqual(['img']);
      expect(resolveInitialToolsPath(videoFile, normalized!)).toBe('/video-editor');
      expect(resolveInitialToolsPath(imageFile, normalized!)).toBe('/image-editor');
    });

    it('handles mizuna:video-result while keeping video edit entry hidden', () => {
      expect(ENABLE_TOOLS_VIDEO_EDIT).toBe(false);
      const videoFile = new File(['v'], 'clip.mp4', { type: 'video/mp4' });
      expect(filterToolsPresetsForFile(videoFile, BLOSSOMS_TOOLS_PRESETS).map((p) => p.id)).toEqual([
        'video-editor',
      ]);
      expect(resolveInitialToolsPath(videoFile, BLOSSOMS_TOOLS_PRESETS)).toBe('/video-editor');

      const videoBlob = new Blob(['edited-video'], { type: 'video/webm' });
      const extracted = extractEditedFileFromToolsMessage(
        {
          type: TOOLS_MSG_VIDEO_RESULT,
          file: videoBlob,
          name: 'clip-edited.webm',
          mimeType: 'video/webm',
        },
        'clip.mp4'
      );
      expect(extracted).toBeInstanceOf(File);
      expect(extracted?.name).toBe('clip-edited.webm');
      expect(extracted?.type).toBe('video/webm');

      const onResult = vi.fn();
      const cleanup = createToolsEditSession({
        file: videoFile,
        getTargetWindow: () => null,
        onResult,
      });

      window.dispatchEvent(
        new MessageEvent('message', {
          origin: BLOSSOMS_TOOLS_ORIGIN,
          data: {
            type: TOOLS_MSG_VIDEO_RESULT,
            file: videoBlob,
            name: 'clip-edited.webm',
            mimeType: 'video/webm',
          },
        })
      );

      expect(onResult).toHaveBeenCalledTimes(1);
      expect((onResult.mock.calls[0][0] as File).name).toBe('clip-edited.webm');
      cleanup();
    });

    it('delivers clamped mizuna:export-progress events', () => {
      const videoFile = new File(['v'], 'clip.mp4', { type: 'video/mp4' });
      const onExportProgress = vi.fn();
      const cleanup = createToolsEditSession({
        file: videoFile,
        getTargetWindow: () => null,
        onResult: vi.fn(),
        onExportProgress,
      });

      window.dispatchEvent(
        new MessageEvent('message', {
          origin: BLOSSOMS_TOOLS_ORIGIN,
          data: { type: TOOLS_MSG_EXPORT_PROGRESS, progress: 42.6, stage: 'encoding' },
        })
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: BLOSSOMS_TOOLS_ORIGIN,
          data: { type: TOOLS_MSG_EXPORT_PROGRESS, progress: 150 },
        })
      );

      expect(onExportProgress).toHaveBeenNthCalledWith(1, 43, 'encoding');
      expect(onExportProgress).toHaveBeenNthCalledWith(2, 100, undefined);
      cleanup();
    });
  });
});
