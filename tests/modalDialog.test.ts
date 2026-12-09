import { describe, expect, it, vi } from 'vitest';
import {
  syncDialogOpenState,
  type ModalDialogLike,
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
