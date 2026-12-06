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
  unframedFile?: File;
  initialPath?: string;
  presets?: ToolsEditorPresets;
  onSave: (editedFile: File, meta?: { appliedExifFrame?: boolean }) => void;
  onClose: () => void;
}

export function ToolsEditorModal(props: ToolsEditorModalProps) {
  const { showToast } = useApp();
  const [toolsReady, setToolsReady] = createSignal(false);
  const [isApplying, setIsApplying] = createSignal(false);
  const [workingFile, setWorkingFile] = createSignal<File>(props.file);
  const [preExifFile, setPreExifFile] = createSignal<File | null>(props.unframedFile ?? null);
  const [hasAppliedExifFrame, setHasAppliedExifFrame] = createSignal(false);
  const [hasHandedOff, setHasHandedOff] = createSignal(false);
  const [pendingTargetPath, setPendingTargetPath] = createSignal<string | null>(null);
  const [selectedToolsPath, setSelectedToolsPath] = createSignal(
    props.initialPath ?? BLOSSOMS_TOOLS_PRESETS[0].path
  );
  let toolsIframeRef: HTMLIFrameElement | undefined;
  let applyTimeoutId: number | undefined;
  let handoffTimeoutId: number | undefined;

  const currentToolsUrl = () => buildBlossomsToolsUrl(selectedToolsPath());
  const getTargetWindow = () => toolsIframeRef?.contentWindow ?? null;
  const getFileForCurrentTool = () =>
    selectedToolsPath() === '/exif-frame' && preExifFile() ? preExifFile()! : workingFile();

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

  const resolvedPresets = (): ToolsEditorPresets | undefined => {
    const base = props.presets;
    if (!base || !hasHandedOff()) return base;
    return {
      ...(base.watermark ? { watermark: { ...base.watermark, enabled: false } } : {}),
      ...(base.signature ? { signature: { ...base.signature, enabled: false } } : {}),
    };
  };

  const commitTabSwitch = (nextPath: string, nextFile?: File) => {
    clearHandoffTimeout();
    setPendingTargetPath(null);
    const prevPath = selectedToolsPath();
    if (nextFile) {
      if (prevPath === '/exif-frame') {
        setHasAppliedExifFrame(true);
      }
      setWorkingFile(nextFile);
      setHasHandedOff(true);
    }
    if (nextPath === '/exif-frame' && !preExifFile()) {
      setPreExifFile(nextFile ?? workingFile());
    }
    setToolsReady(false);
    setSelectedToolsPath(nextPath);
  };

  createEffect(
    () => [props.file, props.unframedFile] as const,
    ([file, unframed]) => {
      setWorkingFile(file);
      setPreExifFile(unframed ?? null);
      setHasAppliedExifFrame(Boolean(unframed));
      setHasHandedOff(false);
      const cleanup = createToolsEditSession({
        file: () => getFileForCurrentTool(),
        presets: () => resolvedPresets(),
        getTargetWindow,
        onReady: () => {
          setToolsReady(true);
        },
        onResult: (editedFile) => {
          clearApplyTimeout();
          setIsApplying(false);
          props.onSave(editedFile, {
            appliedExifFrame: hasAppliedExifFrame() || selectedToolsPath() === '/exif-frame',
          });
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
                      getFileForCurrentTool(),
                      BLOSSOMS_TOOLS_ORIGIN,
                      resolvedPresets()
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
