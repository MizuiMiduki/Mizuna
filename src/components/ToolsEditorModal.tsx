import { createEffect, createSignal, For, onCleanup, Show } from 'solid-js';
import { Portal } from '@solidjs/web';
import {
  BLOSSOMS_TOOLS_ORIGIN,
  BLOSSOMS_TOOLS_PRESETS,
  buildBlossomsToolsUrl,
  createToolsEditSession,
  requestHandoffFromToolsWindow,
  requestResultFromToolsWindow,
  sendImageToToolsWindow,
  type ToolsEditorPresets,
} from '../utils/toolsBridge';
import { useApp } from '../store/appStore';

export interface ToolsEditorModalProps {
  file: File;
  initialPath?: string;
  presets?: ToolsEditorPresets;
  onSave: (editedFile: File) => void;
  onClose: () => void;
}

export function ToolsEditorModal(props: ToolsEditorModalProps) {
  const { showToast } = useApp();
  const [toolsReady, setToolsReady] = createSignal(false);
  const [isApplying, setIsApplying] = createSignal(false);
  const [workingFile, setWorkingFile] = createSignal<File>(props.file);
  const [pendingTargetPath, setPendingTargetPath] = createSignal<string | null>(null);
  const [selectedToolsPath, setSelectedToolsPath] = createSignal(
    props.initialPath ?? BLOSSOMS_TOOLS_PRESETS[0].path
  );
  let toolsIframeRef: HTMLIFrameElement | undefined;
  let toolsPopupRef: Window | null = null;
  let applyTimeoutId: number | undefined;
  let handoffTimeoutId: number | undefined;

  const currentToolsUrl = () => buildBlossomsToolsUrl(selectedToolsPath());
  const getTargetWindow = () =>
    toolsPopupRef && !toolsPopupRef.closed
      ? toolsPopupRef
      : (toolsIframeRef?.contentWindow ?? null);

  const clearApplyTimeout = () => {
    if (applyTimeoutId !== undefined) {
      window.clearTimeout(applyTimeoutId);
      applyTimeoutId = undefined;
    }
  };

  const clearHandoffTimeout = () => {
    if (handoffTimeoutId !== undefined) {
      window.clearTimeout(handoffTimeoutId);
      handoffTimeoutId = undefined;
    }
  };

  const commitTabSwitch = (nextPath: string, nextFile?: File) => {
    clearHandoffTimeout();
    setPendingTargetPath(null);
    if (nextFile) {
      setWorkingFile(nextFile);
    }
    setToolsReady(false);
    setSelectedToolsPath(nextPath);
  };

  createEffect(
    () => props.file,
    (file) => {
      setWorkingFile(file);
      const cleanup = createToolsEditSession({
        file: () => workingFile(),
        presets: props.presets,
        getTargetWindow,
        onReady: () => {
          setToolsReady(true);
        },
        onResult: (editedFile) => {
          clearApplyTimeout();
          setIsApplying(false);
          if (toolsPopupRef && !toolsPopupRef.closed) {
            toolsPopupRef.close();
          }
          toolsPopupRef = null;
          props.onSave(editedFile);
        },
        onHandoffResult: (handoffFile) => {
          const nextPath = pendingTargetPath();
          if (nextPath) {
            commitTabSwitch(nextPath, handoffFile);
          }
        },
        onHandoffError: () => {
          const nextPath = pendingTargetPath();
          if (nextPath) {
            commitTabSwitch(nextPath);
          }
        },
        onExportError: (message) => {
          clearApplyTimeout();
          setIsApplying(false);
          showToast(message, 'warning');
        },
        onCancel: () => {
          clearApplyTimeout();
          clearHandoffTimeout();
          setIsApplying(false);
          setPendingTargetPath(null);
          props.onClose();
        },
      });

      onCleanup(() => {
        clearApplyTimeout();
        clearHandoffTimeout();
        cleanup();
        if (toolsPopupRef && !toolsPopupRef.closed) {
          toolsPopupRef.close();
        }
        toolsPopupRef = null;
      });
    }
  );

  const handleSelectPresetTab = (nextPath: string) => {
    if (selectedToolsPath() === nextPath || isApplying() || pendingTargetPath()) return;
    if (!toolsReady()) {
      setToolsReady(false);
      setSelectedToolsPath(nextPath);
      return;
    }
    const sent = requestHandoffFromToolsWindow(getTargetWindow());
    if (!sent) {
      setToolsReady(false);
      setSelectedToolsPath(nextPath);
      return;
    }
    setPendingTargetPath(nextPath);
    clearHandoffTimeout();
    handoffTimeoutId = window.setTimeout(() => {
      const pending = pendingTargetPath();
      if (pending) {
        commitTabSwitch(pending);
      }
    }, 1500);
  };

  const handleApply = () => {
    if (!toolsReady() || isApplying()) return;
    const sent = requestResultFromToolsWindow(getTargetWindow());
    if (!sent) {
      showToast('Tools への送信に失敗しました', 'error');
      return;
    }
    setIsApplying(true);
    clearApplyTimeout();
    applyTimeoutId = window.setTimeout(() => {
      setIsApplying(false);
    }, 8000);
  };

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
            disabled={isApplying()}
          >
            <i>arrow_back</i>
            <span>戻る</span>
          </button>
          <div class="mizuna-editor-actions">
            <button
              type="button"
              class="mizuna-btn mizuna-btn-ghost"
              onClick={handleOpenToolsPopup}
              disabled={isApplying()}
              title="別タブで BlossomsArchive Tools を開く"
            >
              <i>open_in_new</i>
              <span>別タブ</span>
            </button>
            <button
              type="button"
              class="mizuna-btn mizuna-btn-primary"
              onClick={handleApply}
              disabled={!toolsReady() || isApplying()}
            >
              <i>{isApplying() ? 'hourglass_top' : 'check'}</i>
              <span>{isApplying() ? '処理中...' : '適用'}</span>
            </button>
          </div>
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
                      workingFile(),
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
                onClick={() => handleSelectPresetTab(preset.path)}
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
