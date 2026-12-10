import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent, screen, waitFor } from '@solidjs/testing-library';
import { ToolsEditorModal } from '../src/components/ToolsEditorModal';
import { AppProvider } from '../src/store/appStore';
import { createSignal, Show } from 'solid-js';
import {
  BLOSSOMS_TOOLS_ORIGIN,
  TOOLS_MSG_EDIT_IMAGE,
  TOOLS_MSG_IMAGE_RESULT,
  TOOLS_MSG_NAVIGATE,
  TOOLS_MSG_READY,
} from '../src/utils/toolsBridge';

describe('ToolsEditorModal multi-image switching', () => {
  it('sends the newly selected file when closed and reopened for a second image', async () => {
    const file1 = new File(['img1'], 'first.png', { type: 'image/png' });
    const file2 = new File(['img2'], 'second.png', { type: 'image/png' });

    function Harness() {
      const [editing, setEditing] = createSignal<File | null>(null);
      return (
        <AppProvider>
          <button data-testid="open-1" onClick={() => setEditing(file1)}>
            open1
          </button>
          <button data-testid="open-2" onClick={() => setEditing(file2)}>
            open2
          </button>
          <Show when={editing()} keyed>
            {(f) => (
              <ToolsEditorModal
                file={f}
                onSave={() => setEditing(null)}
                onClose={() => setEditing(null)}
              />
            )}
          </Show>
        </AppProvider>
      );
    }

    render(() => <Harness />);

    // Open image 1
    fireEvent.click(screen.getByTestId('open-1'));
    const iframe1 = await waitFor(() => {
      const el = document.querySelector('iframe.mizuna-tools-iframe') as HTMLIFrameElement | null;
      expect(el).toBeTruthy();
      return el!;
    });
    const post1 = vi.fn();
    Object.defineProperty(iframe1, 'contentWindow', {
      value: { postMessage: post1 },
      configurable: true,
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        origin: BLOSSOMS_TOOLS_ORIGIN,
        data: { type: TOOLS_MSG_READY },
      })
    );
    expect(post1).toHaveBeenCalledWith(
      expect.objectContaining({ type: TOOLS_MSG_EDIT_IMAGE, name: 'first.png' }),
      BLOSSOMS_TOOLS_ORIGIN
    );

    // Save image 1 -> closes modal
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: BLOSSOMS_TOOLS_ORIGIN,
        data: {
          type: TOOLS_MSG_IMAGE_RESULT,
          file: new Blob(['done1'], { type: 'image/png' }),
          name: 'done1.png',
        },
      })
    );
    await waitFor(() => {
      expect(document.querySelector('iframe.mizuna-tools-iframe')).toBeNull();
    });

    // Open image 2
    fireEvent.click(screen.getByTestId('open-2'));
    const iframe2 = await waitFor(() => {
      const el = document.querySelector('iframe.mizuna-tools-iframe') as HTMLIFrameElement | null;
      expect(el).toBeTruthy();
      return el!;
    });
    const post2 = vi.fn();
    Object.defineProperty(iframe2, 'contentWindow', {
      value: { postMessage: post2 },
      configurable: true,
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        origin: BLOSSOMS_TOOLS_ORIGIN,
        source: iframe2.contentWindow as Window,
        data: { type: TOOLS_MSG_READY },
      })
    );
    expect(post2).toHaveBeenCalledTimes(1);
    expect(post2).toHaveBeenCalledWith(
      expect.objectContaining({ type: TOOLS_MSG_EDIT_IMAGE, name: 'second.png' }),
      BLOSSOMS_TOOLS_ORIGIN
    );
  });

  it('switches tabs via mizuna:navigate inside a single persistent iframe', async () => {
    const file = new File(['img'], 'photo.png', { type: 'image/png' });
    render(() => (
      <AppProvider>
        <ToolsEditorModal file={file} onSave={vi.fn()} onClose={vi.fn()} />
      </AppProvider>
    ));

    const iframe = await waitFor(() => {
      const el = document.querySelector('iframe.mizuna-tools-iframe') as HTMLIFrameElement | null;
      expect(el).toBeTruthy();
      return el!;
    });
    const post = vi.fn();
    Object.defineProperty(iframe, 'contentWindow', {
      value: { postMessage: post },
      configurable: true,
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        origin: BLOSSOMS_TOOLS_ORIGIN,
        data: { type: TOOLS_MSG_READY },
      })
    );

    await waitFor(() => {
      expect(screen.queryByText('BlossomsArchive Tools を読み込み中...')).toBeNull();
    });

    const exifTab = screen.getByRole('tab', { name: /EXIFフレーム/ });
    fireEvent.click(exifTab);

    await waitFor(() => {
      expect(post).toHaveBeenCalledWith(
        { type: 'mizuna:request-handoff' },
        BLOSSOMS_TOOLS_ORIGIN
      );
    });

    // handoff request sent first; simulate handoff result
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: BLOSSOMS_TOOLS_ORIGIN,
        data: {
          type: 'mizuna:handoff-result',
          file: new Blob(['handoff'], { type: 'image/png' }),
          name: 'photo.png',
        },
      })
    );

    expect(document.querySelectorAll('iframe.mizuna-tools-iframe')).toHaveLength(1);
    await waitFor(() => {
      expect(post).toHaveBeenCalledWith(
        { type: TOOLS_MSG_NAVIGATE, path: '/exif-frame' },
        BLOSSOMS_TOOLS_ORIGIN
      );
    });
  });

  it('keeps video apply button disabled beyond 8 seconds until mizuna:video-result arrives', async () => {
    const videoFile = new File(['vid'], 'clip.mp4', { type: 'video/mp4' });
    const onSave = vi.fn();

    render(() => (
      <AppProvider>
        <ToolsEditorModal file={videoFile} onSave={onSave} onClose={vi.fn()} />
      </AppProvider>
    ));

    const iframe = await waitFor(() => {
      const el = document.querySelector('iframe.mizuna-tools-iframe') as HTMLIFrameElement | null;
      expect(el).toBeTruthy();
      return el!;
    });
    const post = vi.fn();
    Object.defineProperty(iframe, 'contentWindow', {
      value: { postMessage: post },
      configurable: true,
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        origin: BLOSSOMS_TOOLS_ORIGIN,
        data: { type: TOOLS_MSG_READY },
      })
    );

    const applyBtn = await waitFor(() => screen.getByRole('button', { name: /適用/ }));
    expect((applyBtn as HTMLButtonElement).disabled).toBe(false);

    vi.useFakeTimers();
    try {
      fireEvent.click(applyBtn);
      await Promise.resolve();

      const processingBtn = screen.getByRole('button', { name: /処理中/ }) as HTMLButtonElement;
      expect(processingBtn.disabled).toBe(true);

      // 進捗通知が来ている間はハートビートでタイマーが延長され、ボタンに割合が表示される
      vi.advanceTimersByTime(15_000);
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: BLOSSOMS_TOOLS_ORIGIN,
          data: { type: 'mizuna:export-progress', progress: 35 },
        })
      );
      await Promise.resolve();
      expect(screen.getByRole('button', { name: /書き出し中 35%/ })).toBeTruthy();

      vi.advanceTimersByTime(15_000);
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: BLOSSOMS_TOOLS_ORIGIN,
          data: { type: 'mizuna:export-progress', progress: 80 },
        })
      );
      await Promise.resolve();
      const progressBtn = screen.getByRole('button', { name: /書き出し中 80%/ }) as HTMLButtonElement;
      expect(progressBtn.disabled).toBe(true);

      // さらに15秒（合計45秒、最後の進捗から15秒）経っても無効のまま
      vi.advanceTimersByTime(15_000);
      await Promise.resolve();
      expect((screen.getByRole('button', { name: /書き出し中 80%/ }) as HTMLButtonElement).disabled).toBe(true);

      window.dispatchEvent(
        new MessageEvent('message', {
          origin: BLOSSOMS_TOOLS_ORIGIN,
          data: {
            type: 'mizuna:video-result',
            file: new Blob(['edited'], { type: 'video/webm' }),
            name: 'clip-edited.webm',
            mimeType: 'video/webm',
          },
        })
      );
      await Promise.resolve();

      expect(onSave).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
