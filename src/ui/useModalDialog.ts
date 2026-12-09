import { useEffect, useRef, type RefObject } from 'react';
import {
  canStartSheetDrag,
  computeSheetDragOffset,
  decideSheetDragAxis,
  resolveSheetDragRelease,
  type SheetDragAxis,
} from './sheetDragGesture.ts';

export interface ModalDialogLike {
  open: boolean;
  showModal(): void;
  close(): void;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  hasAttribute(name: string): boolean;
  style: {
    setProperty?(name: string, value: string): void;
    removeProperty(name: string): string;
  };
  getAnimations?(options?: { subtree?: boolean }): Array<{ finished: Promise<unknown> }>;
}

export interface SheetDragDialogLike {
  open: boolean;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  hasAttribute(name: string): boolean;
  getBoundingClientRect(): { left: number; right: number; top: number; bottom: number; height: number };
  style: {
    setProperty(name: string, value: string): void;
    removeProperty(name: string): string;
  };
  addEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions): void;
  setPointerCapture?(pointerId: number): void;
  hasPointerCapture?(pointerId: number): boolean;
  releasePointerCapture?(pointerId: number): void;
}

let cachedTopLayerExitSupport: boolean | null = null;

function canTransitionDisplay(): boolean {
  if (typeof document === 'undefined') return false;
  const root = document.body ?? document.documentElement;
  if (!root) return false;

  const probe = document.createElement('div');
  probe.style.position = 'fixed';
  probe.style.visibility = 'hidden';
  probe.style.pointerEvents = 'none';
  probe.style.display = 'block';
  probe.style.transitionProperty = 'display';
  probe.style.transitionDuration = '100ms';
  probe.style.transitionBehavior = 'allow-discrete';
  root.appendChild(probe);

  try {
    void getComputedStyle(probe).display;
    probe.style.display = 'none';
    return getComputedStyle(probe).display === 'block';
  } finally {
    probe.remove();
  }
}

export function supportsTopLayerExit(): boolean {
  if (cachedTopLayerExitSupport !== null) {
    return cachedTopLayerExitSupport;
  }
  if (typeof window === 'undefined') {
    cachedTopLayerExitSupport = false;
    return false;
  }
  cachedTopLayerExitSupport =
    Boolean(window.CSS?.supports?.('overlay', 'auto')) &&
    canTransitionDisplay();
  return cachedTopLayerExitSupport;
}

export function syncDialogOpenState(
  dialog: ModalDialogLike,
  open: boolean,
  closeTokenRef: { current: number },
  checkTopLayerExit: () => boolean = supportsTopLayerExit,
): void {
  if (open) {
    closeTokenRef.current += 1;
    dialog.removeAttribute('data-closing');
    dialog.style.removeProperty('--sheet-drag-y');
    if (!dialog.open) {
      dialog.showModal();
    }
    return;
  }

  if (!dialog.open) return;

  if (checkTopLayerExit()) {
    dialog.close();
    return;
  }

  closeTokenRef.current += 1;
  const token = closeTokenRef.current;
  dialog.setAttribute('data-closing', '');

  const animations = dialog.getAnimations?.({ subtree: true }) ?? [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, 320);
  });

  void Promise.race([
    Promise.allSettled(animations.map((a) => a.finished)),
    timeoutPromise,
  ]).then(() => {
    if (timer !== undefined) clearTimeout(timer);
    if (closeTokenRef.current !== token || !dialog.hasAttribute('data-closing')) {
      return;
    }
    dialog.removeAttribute('data-closing');
    dialog.style.removeProperty('--sheet-drag-y');
    if (dialog.open) {
      dialog.close();
    }
  });
}

export function attachSheetDragHandlers(
  dialog: SheetDragDialogLike,
  onClose: () => void,
): () => void {
  const INTERACTIVE_SELECTOR =
    'input, textarea, select, option, button, a, [contenteditable]:not([contenteditable="false"])';
  const HEADER_HANDLE_HEIGHT_PX = 48;

  let activePointerId: number | null = null;
  let axis: SheetDragAxis = 'pending';
  let startX = 0;
  let startY = 0;
  let currentOffsetY = 0;
  let startedInHandle = false;
  let isScrollable = false;
  let scrollTop = 0;
  let samples: Array<{ y: number; t: number }> = [];

  const asElement = (target: EventTarget | null): Element | null =>
    target && typeof (target as Element).closest === 'function'
      ? (target as Element)
      : null;

  const findScrollableContainer = (
    target: EventTarget | null,
  ): { scrollTop: number } | null => {
    let el = (asElement(target) ?? dialog) as {
      scrollHeight?: number;
      clientHeight?: number;
      scrollTop?: number;
      parentElement?: unknown;
    } | null;
    while (el) {
      if (
        typeof el.scrollHeight === 'number' &&
        typeof el.clientHeight === 'number' &&
        el.scrollHeight > el.clientHeight + 1
      ) {
        const overflowY =
          typeof getComputedStyle === 'function' &&
          typeof Element !== 'undefined' &&
          el instanceof Element
            ? getComputedStyle(el).overflowY
            : 'auto';
        if (overflowY === 'auto' || overflowY === 'scroll') {
          return { scrollTop: el.scrollTop ?? 0 };
        }
      }
      if (el === (dialog as unknown)) break;
      el = (el.parentElement as typeof el) ?? null;
    }
    return null;
  };

  const recordSample = (y: number, now: number) => {
    samples.push({ y, t: now });
    const cutoff = now - 100;
    while (samples.length > 2 && samples[0].t < cutoff) {
      samples.shift();
    }
  };

  const computeVelocityY = (now: number): number => {
    const cutoff = now - 100;
    while (samples.length > 1 && samples[0].t < cutoff) {
      samples.shift();
    }
    if (samples.length < 2) return 0;
    const first = samples[0];
    const last = samples[samples.length - 1];
    if (now - last.t > 60) return 0;
    const dt = now - first.t;
    return dt > 0 ? (last.y - first.y) / dt : 0;
  };

  const lockDragAxis = () => {
    axis = 'drag';
    dialog.setAttribute('data-dragging', '');
    if (activePointerId !== null) {
      try {
        dialog.setPointerCapture?.(activePointerId);
      } catch {
        // Ignore when pointer capture is unavailable (e.g. synthetic events).
      }
    }
  };

  const resetTracking = () => {
    if (activePointerId !== null) {
      try {
        if (dialog.hasPointerCapture?.(activePointerId)) {
          dialog.releasePointerCapture?.(activePointerId);
        }
      } catch {
        // Ignore pointer capture release errors.
      }
    }
    activePointerId = null;
    axis = 'pending';
    currentOffsetY = 0;
    samples = [];
  };

  const onPointerDown = (e: PointerEvent) => {
    if (activePointerId !== null || dialog.hasAttribute('data-closing')) {
      return;
    }
    const rect = dialog.getBoundingClientRect();
    const inBounds =
      e.clientX >= rect.left &&
      e.clientX <= rect.right &&
      e.clientY >= rect.top &&
      e.clientY <= rect.bottom;
    if (!inBounds) return;

    const targetEl = asElement(e.target);
    const isInteractiveTarget = Boolean(targetEl?.closest(INTERACTIVE_SELECTOR));
    const inGrabber = Boolean(targetEl?.closest('.sheet-grabber'));
    const inHeaderTop =
      dialog.scrollTop <= 0 && e.clientY - rect.top <= HEADER_HANDLE_HEIGHT_PX;
    const handle = inGrabber || inHeaderTop;

    const scrollContainer = findScrollableContainer(e.target);
    const containerScrollTop = scrollContainer ? scrollContainer.scrollTop : 0;

    if (
      !canStartSheetDrag({
        lightDismiss: true,
        isPrimaryPointer:
          e.isPrimary && (e.pointerType !== 'mouse' || e.button === 0),
        startedInHandle: handle,
        scrollTop: containerScrollTop,
        isInteractiveTarget,
      })
    ) {
      return;
    }

    activePointerId = e.pointerId;
    axis = 'pending';
    startX = e.clientX;
    startY = e.clientY;
    currentOffsetY = 0;
    startedInHandle = handle;
    isScrollable = scrollContainer !== null;
    scrollTop = containerScrollTop;
    samples = [{ y: 0, t: performance.now() }];
  };

  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerId !== activePointerId || axis === 'scroll') {
      return;
    }
    const deltaX = e.clientX - startX;
    const deltaY = e.clientY - startY;

    if (axis === 'pending') {
      const nextAxis = decideSheetDragAxis({
        deltaX,
        deltaY,
        startedInHandle,
        isScrollable,
        scrollTop,
      });
      if (nextAxis === 'pending') return;
      if (nextAxis === 'scroll') {
        resetTracking();
        return;
      }
      lockDragAxis();
    }

    currentOffsetY = computeSheetDragOffset(deltaY);
    dialog.style.setProperty('--sheet-drag-y', `${currentOffsetY}px`);
    recordSample(currentOffsetY, performance.now());
  };

  const onTouchMove = (e: TouchEvent) => {
    if (activePointerId === null || axis === 'scroll') {
      return;
    }
    if (e.touches.length !== 1) {
      if (axis === 'drag') {
        dialog.removeAttribute('data-dragging');
        dialog.style.removeProperty('--sheet-drag-y');
      }
      resetTracking();
      return;
    }

    const touch = e.touches[0];
    const deltaX = touch.clientX - startX;
    const deltaY = touch.clientY - startY;

    if (axis === 'pending') {
      const nextAxis = decideSheetDragAxis({
        deltaX,
        deltaY,
        startedInHandle,
        isScrollable,
        scrollTop,
      });
      if (nextAxis === 'scroll') {
        resetTracking();
        return;
      }
      if (nextAxis === 'drag') {
        lockDragAxis();
      }
    }

    if (axis === 'drag' && e.cancelable) {
      e.preventDefault();
    }
  };

  const finishDrag = (e: PointerEvent, cancelled: boolean) => {
    if (e.pointerId !== activePointerId) {
      return;
    }
    const wasDragging = axis === 'drag';
    const offsetY = currentOffsetY;
    const velocityY = wasDragging ? computeVelocityY(performance.now()) : 0;
    resetTracking();

    if (!wasDragging) {
      return;
    }

    dialog.removeAttribute('data-dragging');

    if (!dialog.open || dialog.hasAttribute('data-closing')) {
      dialog.style.removeProperty('--sheet-drag-y');
      return;
    }

    const resolution = resolveSheetDragRelease({
      offsetY,
      velocityY,
      sheetHeight: dialog.getBoundingClientRect().height,
      cancelled,
    });

    if (resolution === 'dismiss') {
      onClose();
    } else {
      dialog.style.removeProperty('--sheet-drag-y');
    }
  };

  const onPointerUp = (e: PointerEvent) => finishDrag(e, false);
  const onPointerCancel = (e: PointerEvent) => finishDrag(e, true);

  dialog.addEventListener('pointerdown', onPointerDown as EventListener);
  dialog.addEventListener('pointermove', onPointerMove as EventListener);
  dialog.addEventListener('pointerup', onPointerUp as EventListener);
  dialog.addEventListener('pointercancel', onPointerCancel as EventListener);
  dialog.addEventListener('touchmove', onTouchMove as EventListener, {
    passive: false,
  });

  return () => {
    dialog.removeEventListener('pointerdown', onPointerDown as EventListener);
    dialog.removeEventListener('pointermove', onPointerMove as EventListener);
    dialog.removeEventListener('pointerup', onPointerUp as EventListener);
    dialog.removeEventListener(
      'pointercancel',
      onPointerCancel as EventListener,
    );
    dialog.removeEventListener('touchmove', onTouchMove as EventListener);
    dialog.removeAttribute('data-dragging');
    if (activePointerId !== null) {
      dialog.style.removeProperty('--sheet-drag-y');
    }
    resetTracking();
  };
}

export function useModalDialog(
  dialogRef: RefObject<HTMLDialogElement | null>,
  open: boolean,
  onClose: () => void,
  lightDismiss = true,
) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const closeTokenRef = useRef(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    syncDialogOpenState(dialog, open, closeTokenRef);
  }, [dialogRef, open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !lightDismiss || 'closedBy' in HTMLDialogElement.prototype) {
      return;
    }

    const isOutside = (e: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      if (dialog.hasAttribute('data-closing')) {
        pressedOutside = false;
        return;
      }
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (dialog.hasAttribute('data-closing')) {
        pressedOutside = false;
        return;
      }
      if (pressedOutside && isOutside(e)) {
        onCloseRef.current();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, [dialogRef, lightDismiss]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !open || !lightDismiss) {
      return;
    }
    return attachSheetDragHandlers(dialog, () => onCloseRef.current());
  }, [dialogRef, open, lightDismiss]);
}
