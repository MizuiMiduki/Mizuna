import { compressVideoWithWebCodecs } from '../utils/video';

export interface VideoWorkerRequest {
  id: number;
  file: File;
  options: {
    maxDimension: number;
    videoBitsPerSecond: number;
    audioBitsPerSecond: number;
    maxDurationSeconds: number;
  };
}

export type VideoWorkerResponse =
  | { id: number; type: 'progress'; progress: number }
  | { id: number; type: 'result'; status: 'done' | 'skip' | 'fallback'; file?: File };

self.onmessage = async (event: MessageEvent<VideoWorkerRequest>) => {
  const { id, file, options } = event.data;
  try {
    const outcome = await compressVideoWithWebCodecs(file, {
      ...options,
      onProgress: (progress) => {
        self.postMessage({ id, type: 'progress', progress } satisfies VideoWorkerResponse);
      },
    });
    if (outcome.status === 'done') {
      self.postMessage({
        id,
        type: 'result',
        status: 'done',
        file: outcome.file,
      } satisfies VideoWorkerResponse);
    } else {
      self.postMessage({
        id,
        type: 'result',
        status: outcome.status,
      } satisfies VideoWorkerResponse);
    }
  } catch {
    self.postMessage({
      id,
      type: 'result',
      status: 'fallback',
    } satisfies VideoWorkerResponse);
  }
};
