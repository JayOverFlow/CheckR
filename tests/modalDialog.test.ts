import { describe, expect, it, vi } from 'vitest';
import {
  attachSheetDragHandlers,
  syncDialogOpenState,
  type ModalDialogLike,
  type SheetDragDialogLike,
} from '../src/ui/useModalDialog.ts';

function createFakeDialog(initialOpen = false) {
  const attrs = new Map<string, string>();
  const styleProps = new Map<string, string>();
  const calls: string[] = [];

  const dialog: ModalDialogLike & {
    attrs: Map<string, string>;
    styleProps: Map<string, string>;
    calls: string[];
  } = {
    open: initialOpen,
    attrs,
    styleProps,
    calls,
    showModal() {
      calls.push('showModal');
      dialog.open = true;
    },
    close() {
      calls.push('close');
      dialog.open = false;
    },
    setAttribute(name: string, value: string) {
      attrs.set(name, value);
    },
    removeAttribute(name: string) {
      attrs.delete(name);
    },
    hasAttribute(name: string) {
      return attrs.has(name);
    },
    style: {
      removeProperty(name: string) {
        styleProps.delete(name);
        return '';
      },
    },
    getAnimations: () => [],
  };

  return dialog;
}

describe('syncDialogOpenState', () => {
  it('opens a closed dialog, clears closing state and drag offset, and increments generation token', () => {
    const dialog = createFakeDialog(false);
    dialog.setAttribute('data-closing', '');
    dialog.styleProps.set('--sheet-drag-y', '48px');
    const tokenRef = { current: 0 };

    syncDialogOpenState(dialog, true, tokenRef, () => false);

    expect(tokenRef.current).toBe(1);
    expect(dialog.open).toBe(true);
    expect(dialog.hasAttribute('data-closing')).toBe(false);
    expect(dialog.styleProps.has('--sheet-drag-y')).toBe(false);
    expect(dialog.calls).toEqual(['showModal']);

    // Calling again while already open still increments token and clears drag state without re-calling showModal.
    dialog.styleProps.set('--sheet-drag-y', '12px');
    syncDialogOpenState(dialog, true, tokenRef, () => false);
    expect(tokenRef.current).toBe(2);
    expect(dialog.styleProps.has('--sheet-drag-y')).toBe(false);
    expect(dialog.calls).toEqual(['showModal']);
  });

  it('closes immediately when top-layer exit transitions are supported', () => {
    const dialog = createFakeDialog(true);
    const tokenRef = { current: 1 };

    syncDialogOpenState(dialog, false, tokenRef, () => true);

    expect(dialog.hasAttribute('data-closing')).toBe(false);
    expect(dialog.open).toBe(false);
    expect(dialog.calls).toEqual(['close']);
  });

  it('sets data-closing and waits for subtree animations before closing when top-layer exit is unsupported', async () => {
    const dialog = createFakeDialog(true);
    dialog.styleProps.set('--sheet-drag-y', '96px');
    let resolveAnim!: () => void;
    const animFinished = new Promise<void>((r) => {
      resolveAnim = r;
    });
    dialog.getAnimations = vi.fn(() => [{ finished: animFinished }]);
    const tokenRef = { current: 1 };

    syncDialogOpenState(dialog, false, tokenRef, () => false);

    expect(dialog.hasAttribute('data-closing')).toBe(true);
    expect(dialog.open).toBe(true);
    expect(dialog.calls).toEqual([]);
    expect(dialog.getAnimations).toHaveBeenCalledWith({ subtree: true });

    resolveAnim();
    await animFinished;
    await Promise.resolve();
    await Promise.resolve();

    expect(dialog.hasAttribute('data-closing')).toBe(false);
    expect(dialog.styleProps.has('--sheet-drag-y')).toBe(false);
    expect(dialog.open).toBe(false);
    expect(dialog.calls).toEqual(['close']);
  });

  it('aborts pending fallback close if reopened before animations finish', async () => {
    const dialog = createFakeDialog(true);
    let resolveAnim!: () => void;
    const animFinished = new Promise<void>((r) => {
      resolveAnim = r;
    });
    dialog.getAnimations = () => [{ finished: animFinished }];
    const tokenRef = { current: 1 };

    syncDialogOpenState(dialog, false, tokenRef, () => false);
    expect(dialog.hasAttribute('data-closing')).toBe(true);

    // Reopen before the exit animation finishes.
    syncDialogOpenState(dialog, true, tokenRef, () => false);
    expect(dialog.hasAttribute('data-closing')).toBe(false);
    expect(dialog.open).toBe(true);

    resolveAnim();
    await animFinished;
    await Promise.resolve();
    await Promise.resolve();

    expect(dialog.open).toBe(true);
    expect(dialog.calls).toEqual([]);
  });

  it('closes via 320ms timeout safety net if animations never settle', async () => {
    vi.useFakeTimers();
    try {
      const dialog = createFakeDialog(true);
      dialog.getAnimations = () => [{ finished: new Promise<void>(() => {}) }];
      const tokenRef = { current: 1 };

      syncDialogOpenState(dialog, false, tokenRef, () => false);
      expect(dialog.hasAttribute('data-closing')).toBe(true);
      expect(dialog.open).toBe(true);

      await vi.advanceTimersByTimeAsync(320);

      expect(dialog.hasAttribute('data-closing')).toBe(false);
      expect(dialog.open).toBe(false);
      expect(dialog.calls).toEqual(['close']);
    } finally {
      vi.useRealTimers();
    }
  });
});

function createFakeDragDialog(height = 360) {
  const attrs = new Map<string, string>();
  const styleProps = new Map<string, string>();
  const listeners = new Map<string, Array<(e: unknown) => void>>();

  const dialog: SheetDragDialogLike & {
    attrs: Map<string, string>;
    styleProps: Map<string, string>;
    emit(type: string, event: unknown): void;
  } = {
    open: true,
    scrollTop: 0,
    scrollHeight: height,
    clientHeight: height,
    attrs,
    styleProps,
    setAttribute(name, value) {
      attrs.set(name, value);
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    hasAttribute(name) {
      return attrs.has(name);
    },
    getBoundingClientRect() {
      return { left: 0, right: 400, top: 200, bottom: 200 + height, height };
    },
    style: {
      setProperty(name, value) {
        styleProps.set(name, value);
      },
      removeProperty(name) {
        styleProps.delete(name);
        return '';
      },
    },
    addEventListener(type, listener) {
      const list = listeners.get(type) ?? [];
      list.push(listener as (e: unknown) => void);
      listeners.set(type, list);
    },
    removeEventListener(type, listener) {
      const list = listeners.get(type) ?? [];
      listeners.set(
        type,
        list.filter((l) => l !== listener),
      );
    },
    emit(type, event) {
      for (const listener of listeners.get(type) ?? []) {
        listener(event);
      }
    },
  };

  return dialog;
}

describe('attachSheetDragHandlers', () => {
  it('tracks drag offset, keeps --sheet-drag-y on dismiss, and removes data-dragging', () => {
    const dialog = createFakeDragDialog(360);
    const onClose = vi.fn();
    const cleanup = attachSheetDragHandlers(dialog, onClose);

    dialog.emit('pointerdown', {
      pointerId: 1,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      clientX: 120,
      clientY: 220,
      target: { closest: () => null },
    });

    dialog.emit('pointermove', { pointerId: 1, clientX: 120, clientY: 330 });
    expect(dialog.hasAttribute('data-dragging')).toBe(true);
    expect(dialog.styleProps.get('--sheet-drag-y')).toBe('110px');

    dialog.emit('pointerup', { pointerId: 1, clientX: 120, clientY: 330 });
    expect(dialog.hasAttribute('data-dragging')).toBe(false);
    expect(dialog.styleProps.get('--sheet-drag-y')).toBe('110px');
    expect(onClose).toHaveBeenCalledTimes(1);

    cleanup();
  });

  it('snaps back and clears --sheet-drag-y when below threshold or cancelled', () => {
    const dialog = createFakeDragDialog(360);
    const onClose = vi.fn();
    const cleanup = attachSheetDragHandlers(dialog, onClose);

    // Hold still below threshold
    dialog.emit('pointerdown', {
      pointerId: 1,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      clientX: 120,
      clientY: 220,
      target: { closest: () => null },
    });
    dialog.emit('pointermove', { pointerId: 1, clientX: 120, clientY: 240 });
    // Wait > 60ms conceptually by advancing Date/perf or testing pointercancel
    dialog.emit('pointercancel', { pointerId: 1, clientX: 120, clientY: 240 });

    expect(dialog.hasAttribute('data-dragging')).toBe(false);
    expect(dialog.styleProps.has('--sheet-drag-y')).toBe(false);
    expect(onClose).not.toHaveBeenCalled();

    cleanup();
  });

  it('calls touchmove.preventDefault only after axis locks to drag', () => {
    const dialog = createFakeDragDialog(360);
    const onClose = vi.fn();
    const cleanup = attachSheetDragHandlers(dialog, onClose);

    dialog.emit('pointerdown', {
      pointerId: 2,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      clientX: 120,
      clientY: 220,
      target: { closest: () => null },
    });

    // Within 6px slop -> pending, should NOT preventDefault
    const pendingPrevent = vi.fn();
    dialog.emit('touchmove', {
      touches: [{ clientX: 120, clientY: 223 }],
      cancelable: true,
      preventDefault: pendingPrevent,
    });
    expect(pendingPrevent).not.toHaveBeenCalled();

    // Past 6px slop -> drag, SHOULD preventDefault
    const dragPrevent = vi.fn();
    dialog.emit('touchmove', {
      touches: [{ clientX: 120, clientY: 240 }],
      cancelable: true,
      preventDefault: dragPrevent,
    });
    expect(dragPrevent).toHaveBeenCalledTimes(1);

    cleanup();
  });

  it('ignores interactive targets and backdrop presses outside dialog bounds', () => {
    const dialog = createFakeDragDialog(360);
    const onClose = vi.fn();
    const cleanup = attachSheetDragHandlers(dialog, onClose);

    // Interactive button target
    dialog.emit('pointerdown', {
      pointerId: 3,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      clientX: 120,
      clientY: 220,
      target: { closest: (sel: string) => (sel.includes('button') ? {} : null) },
    });
    dialog.emit('pointermove', { pointerId: 3, clientX: 120, clientY: 360 });
    expect(dialog.hasAttribute('data-dragging')).toBe(false);

    // Outside dialog bounds (backdrop)
    dialog.emit('pointerdown', {
      pointerId: 4,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      clientX: 120,
      clientY: 100,
      target: { closest: () => null },
    });
    dialog.emit('pointermove', { pointerId: 4, clientX: 120, clientY: 360 });
    expect(dialog.hasAttribute('data-dragging')).toBe(false);

    cleanup();
  });
});
