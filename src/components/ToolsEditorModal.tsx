import { createEffect, createSignal, For, onCleanup, Show } from 'solid-js';
import { Portal } from '@solidjs/web';
import {
  BLOSSOMS_TOOLS_ORIGIN,
  BLOSSOMS_TOOLS_PRESETS,
  buildBlossomsToolsUrl,
  createToolsEditSession,
  sendImageToToolsWindow,
  type ToolsEditorPresets,
} from '../utils/toolsBridge';

export interface ToolsEditorModalProps {
  file: File;
  initialPath?: string;
  presets?: ToolsEditorPresets;
  onSave: (editedFile: File) => void;
  onClose: () => void;
}

export function ToolsEditorModal(props: ToolsEditorModalProps) {
  const [toolsReady, setToolsReady] = createSignal(false);
  const [selectedToolsPath, setSelectedToolsPath] = createSignal(
    props.initialPath ?? BLOSSOMS_TOOLS_PRESETS[0].path
  );
  let toolsIframeRef: HTMLIFrameElement | undefined;
  let toolsPopupRef: Window | null = null;

  const currentToolsUrl = () => buildBlossomsToolsUrl(selectedToolsPath());

  createEffect(
    () => props.file,
    (file) => {
      const cleanup = createToolsEditSession({
        file,
        presets: props.presets,
        getTargetWindow: () =>
          toolsPopupRef && !toolsPopupRef.closed
            ? toolsPopupRef
            : (toolsIframeRef?.contentWindow ?? null),
        onReady: () => {
          setToolsReady(true);
        },
        onResult: (editedFile) => {
          if (toolsPopupRef && !toolsPopupRef.closed) {
            toolsPopupRef.close();
          }
          toolsPopupRef = null;
          props.onSave(editedFile);
        },
        onCancel: () => {
          props.onClose();
        },
      });

      onCleanup(() => {
        cleanup();
        if (toolsPopupRef && !toolsPopupRef.closed) {
          toolsPopupRef.close();
        }
        toolsPopupRef = null;
      });
    }
  );

  const handleOpenToolsPopup = () => {
    setToolsReady(false);
    toolsPopupRef = window.open(currentToolsUrl(), '_blank');
  };

  return (
    <Portal>
      <div
        class="mizuna-tools-overlay"
        role="dialog"
        aria-modal="true"
        aria-label="BlossomsArchive Tools"
      >
        <div class="mizuna-editor-topbar">
          <button
            type="button"
            class="mizuna-btn mizuna-btn-ghost"
            onClick={() => props.onClose()}
          >
            <i>arrow_back</i>
            <span>戻る</span>
          </button>
          <button
            type="button"
            class="mizuna-btn mizuna-btn-ghost"
            onClick={handleOpenToolsPopup}
            title="別タブで BlossomsArchive Tools を開く"
          >
            <i>open_in_new</i>
            <span>別タブ</span>
          </button>
        </div>

        <div class="mizuna-tools-frame-wrap">
          <Show when={!toolsReady()}>
            <div class="mizuna-tools-loading">
              <span>BlossomsArchive Tools を読み込み中...</span>
            </div>
          </Show>
          <iframe
            ref={toolsIframeRef}
            src={currentToolsUrl()}
            class="mizuna-tools-iframe"
            title="BlossomsArchive Tools"
            allow="clipboard-read; clipboard-write"
            onLoad={() => {
              if (!toolsReady() && toolsIframeRef?.contentWindow) {
                setTimeout(() => {
                  if (!toolsReady()) {
                    sendImageToToolsWindow(
                      toolsIframeRef?.contentWindow,
                      props.file,
                      BLOSSOMS_TOOLS_ORIGIN,
                      props.presets
                    );
                  }
                }, 150);
              }
            }}
          />
        </div>

        <div class="mizuna-tools-preset-bar" role="tablist" aria-label="高度な編集ツール">
          <For each={BLOSSOMS_TOOLS_PRESETS}>
            {(preset) => (
              <button
                type="button"
                role="tab"
                aria-selected={selectedToolsPath() === preset.path ? 'true' : 'false'}
                class={`mizuna-tools-preset-btn ${selectedToolsPath() === preset.path ? 'is-active' : ''}`}
                onClick={() => {
                  if (selectedToolsPath() !== preset.path) {
                    setToolsReady(false);
                    setSelectedToolsPath(preset.path);
                  }
                }}
              >
                <i>{preset.icon}</i>
                <span>{preset.label}</span>
              </button>
            )}
          </For>
        </div>
      </div>
    </Portal>
  );
}
