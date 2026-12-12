import { createMemo, createSignal, untrack, type Component, type ComponentProps } from 'solid-js';
import type { JSX } from '@solidjs/web';
import { clearAppCacheAndReload } from './cacheClear';

/**
 * 動的インポート失敗時に無限スピナーへ陥らず、自動リトライ・再試行できる遅延読み込みラッパー。
 * `@solidjs/web` の `clientOnly` は `.catch()` を持たず失敗時に永久に fallback のままになるため代替として使用する。
 */
export function lazyView<M extends Record<string, any>, K extends keyof M & string>(
  loader: () => Promise<M>,
  exportName: K
): Component<
  ComponentProps<M[K]> & {
    fallback?: JSX.Element;
  }
> {
  const [loadedComp, setLoadedComp] = createSignal<Component<any> | null>(null);
  const [loadFailed, setLoadFailed] = createSignal(false);
  let inFlight: Promise<void> | null = null;

  const startLoad = (isUserRetry = false) => {
    if (untrack(loadedComp) || inFlight) return;
    setLoadFailed(false);
    inFlight = loader()
      .then((mod) => {
        const comp = mod[exportName] as Component<any> | undefined;
        if (!comp) {
          throw new Error(`Export "${exportName}" not found in lazy module`);
        }
        setLoadedComp(() => comp);
      })
      .catch((err) => {
        console.warn(`Lazy view load failed (${exportName}):`, err);
        if (isUserRetry && typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
          // ES Module の失敗キャッシュやチャンクハッシュ不整合を解消するためキャッシュを消して再読み込み
          void clearAppCacheAndReload();
          return;
        }
        setLoadFailed(true);
      })
      .finally(() => {
        inFlight = null;
      });
  };

  return (props) => {
    if (!untrack(loadedComp) && !inFlight) {
      queueMicrotask(() => startLoad());
    }

    return createMemo(() => {
      const Comp = loadedComp();
      if (Comp) {
        return untrack(() => Comp(props));
      }
      if (loadFailed()) {
        return untrack(() => (
          <div
            class="mizuna-loading-center center-align middle-align"
            style={{ 'flex-direction': 'column', gap: '12px', padding: '24px' }}
          >
            <p style={{ margin: 0, 'font-size': '0.9rem', opacity: 0.85 }}>
              画面の読み込みに失敗しました
            </p>
            <div
              style={{
                display: 'flex',
                gap: '8px',
                'flex-wrap': 'wrap',
                'justify-content': 'center',
              }}
            >
              <button
                type="button"
                class="mizuna-btn mizuna-btn-primary mizuna-btn-sm"
                onClick={() => startLoad(true)}
              >
                再試行
              </button>
            </div>
          </div>
        ));
      }
      return props.fallback ?? null;
    }) as unknown as JSX.Element;
  };
}
