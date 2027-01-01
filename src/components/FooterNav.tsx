import { createEffect, createMemo, createSignal, onSettled, Show } from 'solid-js';
import { useApp, type ViewType } from '../store/appStore';
import { isBlueskyAccount, isMastodonAccount } from '../db/database';
import { getDisplayAvatarUrl } from '../utils/image';
import { HoldHoverTip } from './HoldHoverTip';

const BASE_DOCK_VIEWS: ViewType[] = ['accounts', 'note', 'history', 'dm'];
const MISSKEY_DOCK_VIEWS: ViewType[] = ['accounts', 'drive', 'note', 'history', 'dm'];

function FooterNavContent() {
  const { accounts, currentUser, settings, currentView, setCurrentView, hasUnreadDm, t } = useApp();

  let dockRef: HTMLDivElement | undefined;
  let avatarBtnRef: HTMLButtonElement | undefined;
  let noteBtnRef: HTMLButtonElement | undefined;
  let dmBtnRef: HTMLButtonElement | undefined;
  let historyBtnRef: HTMLButtonElement | undefined;
  let driveBtnRef: HTMLButtonElement | undefined;

  const isMisskeyUser = createMemo(() => {
    const user = currentUser();
    return Boolean(user && !isBlueskyAccount(user) && !isMastodonAccount(user));
  });
  const dockViews = createMemo(() => (isMisskeyUser() ? MISSKEY_DOCK_VIEWS : BASE_DOCK_VIEWS));

  const [isDragging, setIsDragging] = createSignal(false);
  const [isSwiping, setIsSwiping] = createSignal(false);
  const [dragOffset, setDragOffset] = createSignal(0);

  let isDraggingLocal = false;
  let startX = 0;
  let startY = 0;
  let startTime = 0;
  let lastMoveX = 0;
  let lastMoveTime = 0;
  let currentVelocityX = 0;
  let dragDeltaX = 0;
  let hasSwiped = false;

  const [pillStyle, setPillStyle] = createSignal<{
    x: number;
    y: number;
    width: number;
    height: number;
    opacity: number;
    animated: boolean;
  }>({
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    opacity: 0,
    animated: false,
  });

  const getTabBoundaries = () => {
    const viewCount = dockViews().length;
    const rightMostBtn = dmBtnRef ?? historyBtnRef;
    if (!dockRef || !avatarBtnRef || !rightMostBtn) {
      const step = 64;
      return { minX: 0, maxX: step * (viewCount - 1), step };
    }
    const dockRect = dockRef.getBoundingClientRect();
    const minX = avatarBtnRef.getBoundingClientRect().left - dockRect.left;
    const maxX = rightMostBtn.getBoundingClientRect().left - dockRect.left;
    if (maxX <= minX + 20) {
      const step = 64;
      return { minX: 0, maxX: step * (viewCount - 1), step };
    }
    const step = (maxX - minX) / Math.max(1, viewCount - 1);
    return { minX, maxX, step };
  };

  const currentPillWidth = () => {
    if (!isDragging()) return pillStyle().width;
    const { minX, maxX } = getTabBoundaries();
    const currentTabX = pillStyle().x;
    const currentX = currentTabX + dragOffset();
    const wAvatar = (avatarBtnRef?.getBoundingClientRect().width || 0) > 0
      ? avatarBtnRef!.getBoundingClientRect().width
      : 48;
    const wNav = (noteBtnRef?.getBoundingClientRect().width || 0) > 0
      ? noteBtnRef!.getBoundingClientRect().width
      : 64;

    if (maxX <= minX) return pillStyle().width;
    const progress = Math.max(0, Math.min(1, (currentX - minX) / (maxX - minX)));
    if (progress <= 0) return wAvatar;
    if (progress >= 0.5) return wNav;
    const t = progress / 0.5;
    return Math.round(wAvatar + (wNav - wAvatar) * t);
  };

  const handleNavClick = (targetView: ViewType) => {
    if (hasSwiped || isSwiping()) return;
    setCurrentView(targetView);
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  };

  // メニューバーのスワイプ・ドラッグ操作処理（指に1:1でダイレクト追従し、左右の並びに合わせて遷移）
  const handleStart = (clientX: number, clientY: number) => {
    startX = clientX;
    startY = clientY;
    startTime = Date.now();
    lastMoveX = clientX;
    lastMoveTime = startTime;
    currentVelocityX = 0;
    dragDeltaX = 0;
    isDraggingLocal = false;
    setIsDragging(false);
  };

  const handleMove = (clientX: number, clientY: number): boolean => {
    if (startTime === 0) return false;
    const dx = clientX - startX;
    const dy = clientY - startY;

    if (!isDraggingLocal) {
      // 5px以上動き、かつ水平方向の移動が優位な場合にドラッグ開始
      if (Math.abs(dx) > 5 && Math.abs(dx) > Math.abs(dy)) {
        isDraggingLocal = true;
        setIsDragging(true);
      }
    }

    if (isDraggingLocal) {
      dragDeltaX = dx;
      const now = Date.now();
      const dt = now - lastMoveTime;
      if (dt > 8) {
        currentVelocityX = (clientX - lastMoveX) / dt;
        lastMoveX = clientX;
        lastMoveTime = now;
      }

      const { minX, maxX } = getTabBoundaries();
      const currentTabX = pillStyle().x;
      const virtualX = currentTabX + dx;

      let effectiveDx = dx;
      // どのタブにいても、左端（accounts）よりさらに外側へ引っ張ったときのラバーバンド弾性抵抗
      if (virtualX < minX) {
        const overflow = minX - virtualX;
        const boundedX = minX - overflow * 0.28;
        effectiveDx = boundedX - currentTabX;
      }
      // どのタブにいても、右端（settings）よりさらに外側へ引っ張ったときのラバーバンド弾性抵抗
      else if (virtualX > maxX) {
        const overflow = virtualX - maxX;
        const boundedX = maxX + overflow * 0.28;
        effectiveDx = boundedX - currentTabX;
      }

      // 指に1:1でダイレクト追従
      setDragOffset(effectiveDx);
      return true;
    }
    return false;
  };

  const handleEnd = () => {
    if (startTime === 0) return;

    if (isDraggingLocal || isDragging()) {
      isDraggingLocal = false;
      const totalElapsed = Date.now() - startTime;
      let vx = currentVelocityX;
      // 指を止めてから離した場合、またはテスト等の極小時間（< 40ms）は速度ゼロ
      if (Date.now() - lastMoveTime > 80 || totalElapsed < 40) {
        vx = 0;
      } else if (Math.abs(vx) < 0.01 && totalElapsed >= 40) {
        vx = dragDeltaX / totalElapsed;
      }
      // 速度を常識的な範囲（±2.5 px/ms）にクランプ
      vx = Math.max(-2.5, Math.min(2.5, vx));

      const views = dockViews();
      const currentIndex = views.indexOf(currentView());
      const { step } = getTabBoundaries();
      const stepDistance = step;

      // フリック速度による慣性距離はドラッグ方向と同じ向きの場合のみ加算し、
      // 端で外側に引っ張った後の指の戻りブレで逆隣のタブへ誤遷移するのを防ぐ
      const sameDirection = dragDeltaX === 0 || vx * dragDeltaX > 0;
      const momentum = sameDirection && Math.abs(vx) > 0.18 ? vx * 120 : 0;
      const projectedDelta = dragDeltaX + momentum;

      const swipeThreshold = 22; // 1画面遷移に必要な最小移動量 (px)
      const absProjected = Math.abs(projectedDelta);
      const sign = projectedDelta >= 0 ? 1 : -1;

      let stepChange = 0;
      if (absProjected >= stepDistance * 2.35) {
        stepChange = sign * Math.min(views.length - 1, Math.round(absProjected / stepDistance));
      } else if (absProjected >= stepDistance * 1.35) {
        stepChange = sign * 2;
      } else if (absProjected >= swipeThreshold) {
        stepChange = sign * 1;
      }

      if (currentIndex === 0 && dragDeltaX <= 0) {
        stepChange = 0;
      } else if (currentIndex === views.length - 1 && dragDeltaX >= 0) {
        stepChange = 0;
      }

      const targetIndex = Math.max(0, Math.min(views.length - 1, currentIndex + stepChange));

      if (Math.abs(dragDeltaX) > 6) {
        hasSwiped = true;
        setIsSwiping(true);
        setTimeout(() => {
          hasSwiped = false;
          setIsSwiping(false);
        }, 300);
      }

      if (targetIndex !== currentIndex && targetIndex >= 0) {
        setCurrentView(views[targetIndex]);
      }

      // スワイプによるページ遷移後、前のボタンにフォーカスや擬似ホバーが残らないよう解除
      avatarBtnRef?.blur();
      noteBtnRef?.blur();
      historyBtnRef?.blur();
      if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    }

    startTime = 0;
    setIsDragging(false);
    dragDeltaX = 0;
    setDragOffset(0);
    updatePill(true);
    requestAnimationFrame(() => updatePill(true));
  };

  // タッチ操作（iOS / Android）
  const onTouchStart = (e: TouchEvent) => {
    if (e.touches.length !== 1) return;
    handleStart(e.touches[0].clientX, e.touches[0].clientY);
  };

  const onTouchMove = (e: TouchEvent) => {
    if (e.touches.length !== 1) return;
    const handled = handleMove(e.touches[0].clientX, e.touches[0].clientY);
    if (handled && e.cancelable) {
      e.preventDefault();
    }
  };

  const onTouchEnd = () => {
    handleEnd();
  };

  // ポインタ操作（マウス / ペン / テスト環境）
  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.button !== undefined) return;
    const clientX = e.clientX ?? (e as any).pageX ?? 0;
    const clientY = e.clientY ?? (e as any).pageY ?? 0;
    handleStart(clientX, clientY);
    try {
      dockRef?.setPointerCapture?.(e.pointerId);
    } catch {}
  };

  const onPointerMove = (e: PointerEvent) => {
    const clientX = e.clientX ?? (e as any).pageX ?? startX;
    const clientY = e.clientY ?? (e as any).pageY ?? startY;
    handleMove(clientX, clientY);
  };

  const onPointerUp = (e: PointerEvent) => {
    try {
      dockRef?.releasePointerCapture?.(e.pointerId);
    } catch {}
    handleEnd();
  };

  const updatePill = (enableAnimation = true) => {
    if (typeof window === 'undefined') return;
    const view = currentView();
    let targetEl: HTMLElement | undefined;
    if (view === 'accounts') {
      targetEl = avatarBtnRef;
    } else if (view === 'note') {
      targetEl = noteBtnRef;
    } else if (view === 'dm') {
      targetEl = dmBtnRef;
    } else if (view === 'history') {
      targetEl = historyBtnRef;
    } else if (view === 'drive') {
      targetEl = driveBtnRef;
    }

    if (!targetEl || !dockRef) {
      setPillStyle((prev) => ({ ...prev, opacity: 0 }));
      return;
    }

    const dockRect = dockRef.getBoundingClientRect();
    const targetRect = targetEl.getBoundingClientRect();

    if (targetRect.width === 0 || targetRect.height === 0) {
      return;
    }

    const x = targetRect.left - dockRect.left;
    const rawY = targetRect.top - dockRect.top;
    const y = Number.isFinite(rawY) ? Math.max(0, rawY) : 6;
    const width = targetRect.width;
    const height = targetRect.height;

    setPillStyle((prev) => ({
      x,
      y,
      width,
      height,
      opacity: 1,
      animated: enableAnimation && prev.animated,
    }));
  };

  onSettled(() => {
    // マウント直後に即時位置合わせを試みる
    updatePill(false);

    // 次フレームでも確実に再計算し、その後にアニメーションを有効化
    requestAnimationFrame(() => {
      updatePill(false);
      requestAnimationFrame(() => {
        setPillStyle((prev) => ({ ...prev, animated: true }));
      });
    });

    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined' && dockRef) {
      ro = new ResizeObserver(() => {
        updatePill(false);
      });
      ro.observe(dockRef);
      if (avatarBtnRef) ro.observe(avatarBtnRef);
      if (noteBtnRef) ro.observe(noteBtnRef);
      if (dmBtnRef) ro.observe(dmBtnRef);
      if (historyBtnRef) ro.observe(historyBtnRef);
      if (driveBtnRef) ro.observe(driveBtnRef);
    }

    const handleResize = () => updatePill(false);
    window.addEventListener('resize', handleResize);

    if (typeof document !== 'undefined' && 'fonts' in document) {
      document.fonts.ready.then(() => {
        updatePill(false);
      });
    }

    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', handleResize);
    };
  });

  createEffect(
    () => currentView(),
    () => {
      // ビュー変更時にピルを滑らかに移動
      requestAnimationFrame(() => {
        updatePill(true);
      });
    }
  );

  createEffect(
    () => [settings().ui_mode, isMisskeyUser()] as const,
    () => {
      // 表示サイズやアカウント種別切り替え時にもピルサイズと位置を即座に追従
      requestAnimationFrame(() => {
        updatePill(false);
      });
    }
  );

  const avatarSrc = () =>
    getDisplayAvatarUrl(currentUser()?.avatarurl, settings().is_visible_icon);

  return (
    <div class="mizuna-dock-wrapper">
      <div
        ref={dockRef}
        class={`mizuna-floating-dock ${isDragging() ? 'is-dragging' : ''} ${
          isSwiping() ? 'is-swiping' : ''
        }`}
        role="toolbar"
        aria-label="Main Navigation"
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {/* 滑らかにスライド移動する選択ハイライトインジケーター（ピル） */}
        <div
          class={`mizuna-dock-active-pill ${pillStyle().animated && !isDragging() ? 'is-animated' : ''}`}
          style={{
            transform: `translate3d(${pillStyle().x + dragOffset()}px, ${pillStyle().y}px, 0)`,
            width: `${currentPillWidth()}px`,
            height: `${pillStyle().height}px`,
            opacity: pillStyle().opacity,
          }}
          aria-hidden="true"
        />

        {/* 左側：アカウントアイコンのみのボタン（長押し・長時間ホバーでTIPS表示） */}
        <HoldHoverTip
          label={currentUser()?.name ?? t('dock.accounts')}
          sublabel={`@${currentUser()?.username ?? 'id'}@${currentUser()?.address ?? 'address'}`}
          placement="top"
        >
          <button
            ref={avatarBtnRef}
            type="button"
            id="menu_icon_button"
            class={`mizuna-dock-avatar-btn ${
              currentView() === 'accounts' || currentView() === 'add_account' ? 'is-active' : ''
            }`}
            onClick={() => handleNavClick('accounts')}
            aria-label={t('dock.accounts')}
          >
            <img
              id="menu_icon"
              class="mizuna-dock-avatar"
              src={avatarSrc()}
              alt="user avatar"
              decoding="async"
              onError={(e) => {
                e.currentTarget.onerror = null;
                e.currentTarget.src = '/icon.png';
              }}
            />
          </button>
        </HoldHoverTip>

        <div class="mizuna-dock-divider" />

        {/* 右側：Material 3 Expressive ナビゲーションアイテム（アイコン＋下部テキスト） */}
        <div class="mizuna-dock-nav" role="navigation">
          <Show when={isMisskeyUser()}>
            <HoldHoverTip label="ドライブ" sublabel="Misskey ドライブ管理" placement="top">
              <button
                ref={driveBtnRef}
                type="button"
                id="drive_icon"
                class={`mizuna-m3e-item ${currentView() === 'drive' ? 'is-active' : ''}`}
                onClick={() => handleNavClick('drive')}
              >
                <span class="mizuna-m3e-indicator">
                  <i>cloud</i>
                </span>
                <span class="mizuna-m3e-label">{t('dock.drive')}</span>
              </button>
            </HoldHoverTip>
          </Show>

          <HoldHoverTip label={t('dock.note')} sublabel={t('dock.note_sub')} placement="top">
            <button
              ref={noteBtnRef}
              type="button"
              class={`mizuna-m3e-item ${currentView() === 'note' ? 'is-active' : ''}`}
              onClick={() => handleNavClick('note')}
            >
              <span class="mizuna-m3e-indicator">
                <i>edit_square</i>
              </span>
              <span class="mizuna-m3e-label">{t('dock.note')}</span>
            </button>
          </HoldHoverTip>

          <HoldHoverTip label={t('dock.history')} sublabel={t('dock.history_sub')} placement="top">
            <button
              ref={historyBtnRef}
              type="button"
              id="history_icon"
              class={`mizuna-m3e-item ${currentView() === 'history' ? 'is-active' : ''}`}
              onClick={() => handleNavClick('history')}
            >
              <span class="mizuna-m3e-indicator">
                <i>history</i>
              </span>
              <span class="mizuna-m3e-label">{t('dock.history')}</span>
            </button>
          </HoldHoverTip>

          <HoldHoverTip label="DM" sublabel="ダイレクトメッセージ送信" placement="top">
            <button
              ref={dmBtnRef}
              type="button"
              id="dm_icon"
              class={`mizuna-m3e-item ${currentView() === 'dm' ? 'is-active' : ''}`}
              onClick={() => handleNavClick('dm')}
            >
              <span class="mizuna-m3e-indicator">
                <i>mail</i>
                <Show when={hasUnreadDm()}>
                  <span class="mizuna-dock-unread-badge" aria-label="未読の DM あり" />
                </Show>
              </span>
              <span class="mizuna-m3e-label">DM</span>
            </button>
          </HoldHoverTip>
        </div>
      </div>
    </div>
  );
}

const MENU_BAR_VIEWS: ViewType[] = ['note', 'dm', 'accounts', 'history', 'settings', 'drive'];

export function FooterNav() {
  const { accounts, currentView } = useApp();

  return (
    <Show when={accounts().length > 0 && MENU_BAR_VIEWS.includes(currentView())}>
      <FooterNavContent />
    </Show>
  );
}
