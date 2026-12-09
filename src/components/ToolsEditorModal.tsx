import { createEffect, createSignal, For, Show } from 'solid-js';
import { Portal } from '@solidjs/web';
import {
  BLOSSOMS_TOOLS_ORIGIN,
  BLOSSOMS_TOOLS_PRESETS,
  buildBlossomsToolsUrl,
  createToolsEditSession,
  filterToolsPresetsForFile,
  navigateToolsWindow,
  requestHandoffFromToolsWindow,
  requestResultFromToolsWindow,
  resolveInitialToolsPath,
  sendImageToToolsWindow,
  type BlossomsToolPreset,
  type ToolsEditorPresets,
} from '../utils/toolsBridge';
import { useApp } from '../store/appStore';

export interface ToolsEditorModalProps {
  file: File;
  unframedFile?: File;
  exifSourceFile?: File;
  initialPath?: string;
  presets?: ToolsEditorPresets;
  onSave: (editedFile: File, meta?: { appliedExifFrame?: boolean }) => void;
  onClose: () => void;
}

export function ToolsEditorModal(props: ToolsEditorModalProps) {
  const { showToast } = useApp();
  const initialTabPath = props.initialPath ?? resolveInitialToolsPath(props.file, BLOSSOMS_TOOLS_PRESETS);

  const [toolPresets, setToolPresets] = createSignal<BlossomsToolPreset[]>(
    filterToolsPresetsForFile(props.file, BLOSSOMS_TOOLS_PRESETS)
  );
  const [selectedToolsPath, setSelectedToolsPath] = createSignal(initialTabPath);
  const [isToolsReady, setIsToolsReady] = createSignal(false);
  const [isApplying, setIsApplying] = createSignal(false);
  const [exportProgress, setExportProgress] = createSignal<number | null>(null);
  const [workingFile, setWorkingFile] = createSignal<File>(props.file);
  const [hasHandedOff, setHasHandedOff] = createSignal(false);
  const [pendingTargetPath, setPendingTargetPath] = createSignal<string | null>(null);

  let iframeRef: HTMLIFrameElement | undefined;
  let applyTimeoutId: number | undefined;
  let handoffTimeoutId: number | undefined;

  const isCurrentToolReady = () => isToolsReady();
  const getTargetWindow = () => iframeRef?.contentWindow ?? null;
  const isWrapperPath = (path: string) => {
    const preset = toolPresets().find((p) => p.path === path);
    return preset ? preset.role === 'wrapper' : path === '/exif-frame';
  };

  const clearApplyTimeout = () => {
    if (applyTimeoutId !== undefined) {
      window.clearTimeout(applyTimeoutId);
      applyTimeoutId = undefined;
    }
  };

  const scheduleApplyTimeout = (timeoutMs: number) => {
    clearApplyTimeout();
    applyTimeoutId = window.setTimeout(() => {
      setIsApplying(false);
      setExportProgress(null);
      showToast('書き出しがタイムアウトしました。もう一度お試しください。', 'warning');
    }, timeoutMs);
  };

  const clearHandoffTimeout = () => {
    if (handoffTimeoutId !== undefined) {
      window.clearTimeout(handoffTimeoutId);
      handoffTimeoutId = undefined;
    }
  };

  const resolvedPresets = (forPath: string = selectedToolsPath()): ToolsEditorPresets | undefined => {
    const base = props.presets;
    if (!base) return undefined;
    if (!hasHandedOff() && !isWrapperPath(forPath)) return base;
    return {
      ...(base.watermark ? { watermark: { ...base.watermark, enabled: false } } : {}),
      ...(base.signature ? { signature: { ...base.signature, enabled: false } } : {}),
    };
  };

  const getFileForPath = (path: string): File => {
    if (isWrapperPath(path) && props.unframedFile && !hasHandedOff()) {
      return props.unframedFile;
    }
    return workingFile();
  };

  const commitTabSwitch = (nextPath: string, nextFile?: File) => {
    const prevPath = selectedToolsPath();
    clearHandoffTimeout();
    setPendingTargetPath(null);
    if (nextFile) {
      setWorkingFile(nextFile);
      setHasHandedOff(true);
    }

    const targetWin = getTargetWindow();
    if (isToolsReady() && targetWin) {
      navigateToolsWindow(targetWin, nextPath);
      const shouldResendFromWrapper =
        !nextFile &&
        isWrapperPath(prevPath) &&
        !isWrapperPath(nextPath) &&
        Boolean(props.unframedFile) &&
        !hasHandedOff();
      if (nextFile || shouldResendFromWrapper) {
        sendImageToToolsWindow(
          targetWin,
          nextFile ?? getFileForPath(nextPath),
          BLOSSOMS_TOOLS_ORIGIN,
          resolvedPresets(nextPath),
          props.exifSourceFile ?? props.file
        );
      }
    }

    setSelectedToolsPath(nextPath);
  };

  createEffect(
    () => [props.file, props.unframedFile, props.exifSourceFile] as const,
    ([file, _unframed, exifSrc]) => {
      setWorkingFile(file);
      setHasHandedOff(false);
      setIsToolsReady(false);
      const cleanup = createToolsEditSession({
        file: () => getFileForPath(selectedToolsPath()),
        exifSourceFile: exifSrc ?? file,
        presets: () => resolvedPresets(selectedToolsPath()),
        getTargetWindow,
        onReady: (sourceWin, dynamicTools) => {
          if (dynamicTools && dynamicTools.length > 0) {
            const scoped = filterToolsPresetsForFile(props.file, dynamicTools);
            setToolPresets(scoped);
            if (!scoped.some((p) => p.path === selectedToolsPath())) {
              const fallbackPath = resolveInitialToolsPath(props.file, scoped);
              setSelectedToolsPath(fallbackPath);
              if (sourceWin) {
                navigateToolsWindow(sourceWin, fallbackPath);
              }
            }
          }
          setIsToolsReady(true);
        },
        onResult: (editedFile) => {
          clearApplyTimeout();
          setIsApplying(false);
          setExportProgress(null);
          props.onSave(editedFile, {
            appliedExifFrame: isWrapperPath(selectedToolsPath()),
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
        onExportProgress: (progress) => {
          if (!isApplying()) return;
          setExportProgress(progress);
          scheduleApplyTimeout(APPLY_PROGRESS_HEARTBEAT_MS);
        },
        onExportError: (message) => {
          clearApplyTimeout();
          setIsApplying(false);
          setExportProgress(null);
          showToast(message, 'warning');
        },
        onCancel: () => {
          clearApplyTimeout();
          clearHandoffTimeout();
          setIsApplying(false);
          setExportProgress(null);
          setPendingTargetPath(null);
          props.onClose();
        },
      });

      return () => {
        clearApplyTimeout();
        clearHandoffTimeout();
        cleanup();
      };
    }
  );

  const handleSelectPresetTab = (nextPath: string) => {
    const prevPath = selectedToolsPath();
    if (prevPath === nextPath || isApplying() || pendingTargetPath()) return;

    // wrapper ロールのツール（EXIFフレーム等）は外枠ラッパーとして扱い、他タブへ戻すときに逆流・焼き込みしない
    if (isWrapperPath(prevPath)) {
      commitTabSwitch(nextPath);
      return;
    }

    if (!isToolsReady()) {
      commitTabSwitch(nextPath);
      return;
    }

    const sent = requestHandoffFromToolsWindow(getTargetWindow());
    if (!sent) {
      commitTabSwitch(nextPath);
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

  const APPLY_TIMEOUT_IMAGE_MS = 30_000;
  const APPLY_TIMEOUT_VIDEO_MS = 60_000;
  const APPLY_PROGRESS_HEARTBEAT_MS = 20_000;

  const handleApply = () => {
    if (!isCurrentToolReady() || isApplying()) return;
    const sent = requestResultFromToolsWindow(getTargetWindow());
    if (!sent) {
      showToast('Tools への送信に失敗しました', 'error');
      return;
    }
    setIsApplying(true);
    setExportProgress(null);
    const timeoutMs = workingFile().type.startsWith('video/')
      ? APPLY_TIMEOUT_VIDEO_MS
      : APPLY_TIMEOUT_IMAGE_MS;
    scheduleApplyTimeout(timeoutMs);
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
              disabled={!isCurrentToolReady() || isApplying()}
            >
              <i>{isApplying() ? 'hourglass_top' : 'check'}</i>
              <span>
                {isApplying()
                  ? exportProgress() !== null
                    ? `書き出し中 ${exportProgress()}%`
                    : '処理中...'
                  : '適用'}
              </span>
            </button>
          </div>
        </div>

        <div class="mizuna-tools-frame-wrap">
          <Show when={!isCurrentToolReady()}>
            <div class="mizuna-tools-loading">
              <span>BlossomsArchive Tools を読み込み中...</span>
            </div>
          </Show>
          <iframe
            ref={(el) => {
              iframeRef = el;
            }}
            src={buildBlossomsToolsUrl(initialTabPath)}
            class="mizuna-tools-iframe"
            title="BlossomsArchive Tools"
            allow="clipboard-read; clipboard-write"
            onLoad={() => {
              if (!isToolsReady() && iframeRef?.contentWindow) {
                setTimeout(() => {
                  if (!isToolsReady()) {
                    sendImageToToolsWindow(
                      iframeRef?.contentWindow,
                      getFileForPath(selectedToolsPath()),
                      BLOSSOMS_TOOLS_ORIGIN,
                      resolvedPresets(selectedToolsPath()),
                      props.exifSourceFile ?? props.file
                    );
                  }
                }, 150);
              }
            }}
          />
        </div>

        <div class="mizuna-tools-preset-bar" role="tablist" aria-label="高度な編集ツール">
          <For each={toolPresets()}>
            {(preset) => {
              const isSelected = () => (pendingTargetPath() ?? selectedToolsPath()) === preset.path;
              return (
                <button
                  type="button"
                  role="tab"
                  aria-selected={isSelected() ? 'true' : 'false'}
                  class={`mizuna-tools-preset-btn ${isSelected() ? 'is-active' : ''}`}
                  onClick={() => handleSelectPresetTab(preset.path)}
                >
                  <i>{preset.icon}</i>
                  <span>{preset.label}</span>
                </button>
              );
            }}
          </For>
        </div>
      </div>
    </Portal>
  );
}
