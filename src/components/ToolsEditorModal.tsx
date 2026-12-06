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
  const initialTabPath = props.initialPath ?? BLOSSOMS_TOOLS_PRESETS[0].path;

  const [toolPresets, setToolPresets] = createSignal<BlossomsToolPreset[]>([...BLOSSOMS_TOOLS_PRESETS]);
  const [selectedToolsPath, setSelectedToolsPath] = createSignal(initialTabPath);
  const [mountedPaths, setMountedPaths] = createSignal<string[]>([initialTabPath]);
  const [readyPaths, setReadyPaths] = createSignal<Record<string, boolean>>({});
  const [isApplying, setIsApplying] = createSignal(false);
  const [workingFile, setWorkingFile] = createSignal<File>(props.file);
  const [hasHandedOff, setHasHandedOff] = createSignal(false);
  const [pendingTargetPath, setPendingTargetPath] = createSignal<string | null>(null);

  const iframeRefs: Record<string, HTMLIFrameElement | undefined> = {};
  let applyTimeoutId: number | undefined;
  let handoffTimeoutId: number | undefined;

  const isCurrentToolReady = () => Boolean(readyPaths()[selectedToolsPath()]);
  const getWindowForPath = (path: string) => iframeRefs[path]?.contentWindow ?? null;
  const getTargetWindow = () => getWindowForPath(selectedToolsPath());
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

  const findPathBySourceWindow = (sourceWin: Window | null): string | null => {
    if (!sourceWin) return null;
    for (const [path, frame] of Object.entries(iframeRefs)) {
      if (frame?.contentWindow === sourceWin) {
        return path;
      }
    }
    return null;
  };

  const commitTabSwitch = (nextPath: string, nextFile?: File) => {
    clearHandoffTimeout();
    setPendingTargetPath(null);
    if (nextFile) {
      setWorkingFile(nextFile);
      setHasHandedOff(true);
    }

    const alreadyMounted = mountedPaths().includes(nextPath);
    if (!alreadyMounted) {
      setMountedPaths((prev) => [...prev, nextPath]);
    } else if (nextFile && readyPaths()[nextPath]) {
      // 既に開いていたタブへ最新の編集画像を渡す（タブ内のフレーム色やスライダー設定は保持）
      sendImageToToolsWindow(
        getWindowForPath(nextPath),
        nextFile,
        BLOSSOMS_TOOLS_ORIGIN,
        resolvedPresets(nextPath),
        props.exifSourceFile ?? props.file
      );
    }

    setSelectedToolsPath(nextPath);
  };

  createEffect(
    () => [props.file, props.unframedFile, props.exifSourceFile] as const,
    ([file, _unframed, exifSrc]) => {
      setWorkingFile(file);
      setHasHandedOff(false);
      setReadyPaths({});
      const cleanup = createToolsEditSession({
        file: () => getFileForPath(selectedToolsPath()),
        exifSourceFile: exifSrc ?? file,
        presets: () => resolvedPresets(selectedToolsPath()),
        getTargetWindow,
        onReady: (sourceWin, dynamicTools) => {
          if (dynamicTools && dynamicTools.length > 0) {
            setToolPresets(dynamicTools);
          }
          const readyPath = findPathBySourceWindow(sourceWin) ?? selectedToolsPath();
          setReadyPaths((prev) => ({ ...prev, [readyPath]: true }));
        },
        onResult: (editedFile) => {
          clearApplyTimeout();
          setIsApplying(false);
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
    const prevPath = selectedToolsPath();
    if (prevPath === nextPath || isApplying() || pendingTargetPath()) return;

    // wrapper ロールのツール（EXIFフレーム等）は外枠ラッパーとして扱い、他タブへ戻すときに逆流・焼き込みしない
    if (isWrapperPath(prevPath)) {
      commitTabSwitch(nextPath);
      return;
    }

    if (!readyPaths()[prevPath]) {
      commitTabSwitch(nextPath);
      return;
    }

    const sent = requestHandoffFromToolsWindow(getWindowForPath(prevPath));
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

  const handleApply = () => {
    if (!isCurrentToolReady() || isApplying()) return;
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
              disabled={!isCurrentToolReady() || isApplying()}
            >
              <i>{isApplying() ? 'hourglass_top' : 'check'}</i>
              <span>{isApplying() ? '処理中...' : '適用'}</span>
            </button>
          </div>
        </div>

        <div class="mizuna-tools-frame-wrap">
          <Show when={!isCurrentToolReady()}>
            <div class="mizuna-tools-loading">
              <span>BlossomsArchive Tools を読み込み中...</span>
            </div>
          </Show>
          <For each={mountedPaths()}>
            {(path) => (
              <iframe
                ref={(el) => {
                  iframeRefs[path] = el;
                }}
                src={buildBlossomsToolsUrl(path)}
                class="mizuna-tools-iframe"
                style={{
                  display: selectedToolsPath() === path ? 'block' : 'none',
                }}
                title={`BlossomsArchive Tools (${path})`}
                allow="clipboard-read; clipboard-write"
                onLoad={() => {
                  if (!readyPaths()[path] && iframeRefs[path]?.contentWindow) {
                    setTimeout(() => {
                      if (!readyPaths()[path]) {
                        sendImageToToolsWindow(
                          iframeRefs[path]?.contentWindow,
                          getFileForPath(path),
                          BLOSSOMS_TOOLS_ORIGIN,
                          resolvedPresets(path),
                          props.exifSourceFile ?? props.file
                        );
                      }
                    }, 150);
                  }
                }}
              />
            )}
          </For>
        </div>

        <div class="mizuna-tools-preset-bar" role="tablist" aria-label="高度な編集ツール">
          <For each={toolPresets()}>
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
