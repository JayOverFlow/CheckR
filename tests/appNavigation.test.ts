import { describe, expect, it } from 'vitest';
import {
  canNavigateBack,
  createNavigationState,
  finishEdgeSwipe,
  navigateBack,
  navigateToView,
  startEdgeSwipe,
  updateEdgeSwipe,
} from '../src/ui/appNavigation.ts';

describe('appNavigation history stack', () => {
  it('starts at initial view with no back history and pops through tabs and secondary views', () => {
    let state = createNavigationState('sections');
    expect(state.current).toBe('sections');
    expect(canNavigateBack(state)).toBe(false);

    state = navigateToView(state, 'settings');
    state = navigateToView(state, 'userManual');
    state = navigateToView(state, 'analytics');
    state = navigateToView(state, 'printableCards');

    expect(state.current).toBe('printableCards');
    expect(canNavigateBack(state)).toBe(true);

    state = navigateBack(state);
    expect(state.current).toBe('analytics');
    state = navigateBack(state);
    expect(state.current).toBe('userManual');
    state = navigateBack(state);
    expect(state.current).toBe('settings');
    state = navigateBack(state);
    expect(state.current).toBe('sections');
    expect(canNavigateBack(state)).toBe(false);

    // Back on empty history is a no-op
    expect(navigateBack(state)).toBe(state);
  });

  it('suppresses consecutive duplicate entries and caps history to a bounded depth', () => {
    let state = createNavigationState('sections');
    expect(navigateToView(state, 'sections')).toBe(state);

    const views = [
      'sessionRoster',
      'sessionScanner',
      'sessionPasses',
      'settings',
      'analytics',
    ] as const;
    for (let i = 0; i < 40; i += 1) {
      state = navigateToView(state, views[i % views.length]);
    }

    expect(state.history.length).toBeLessThanOrEqual(24);
    expect(state.history.length).toBe(24);

    // Every adjacent pair in [...history, current] is distinct
    const fullTrail = [...state.history, state.current];
    for (let i = 1; i < fullTrail.length; i += 1) {
      expect(fullTrail[i]).not.toBe(fullTrail[i - 1]);
    }
  });
});

describe('appNavigation edge-swipe resolver', () => {
  it('activates only within the left-edge zone (startX <= 28) when back navigation is available and no modal is open', () => {
    expect(
      startEdgeSwipe({
        clientX: 28,
        clientY: 240,
        timestampMs: 100,
        canGoBack: true,
        hasOpenModal: false,
      }),
    ).not.toBeNull();

    expect(
      startEdgeSwipe({
        clientX: 29,
        clientY: 240,
        timestampMs: 100,
        canGoBack: true,
        hasOpenModal: false,
      }),
    ).toBeNull();

    expect(
      startEdgeSwipe({
        clientX: -1,
        clientY: 240,
        timestampMs: 100,
        canGoBack: true,
        hasOpenModal: false,
      }),
    ).toBeNull();

    expect(
      startEdgeSwipe({
        clientX: 10,
        clientY: 240,
        timestampMs: 100,
        canGoBack: false,
        hasOpenModal: false,
      }),
    ).toBeNull();

    expect(
      startEdgeSwipe({
        clientX: 10,
        clientY: 240,
        timestampMs: 100,
        canGoBack: true,
        hasOpenModal: true,
      }),
    ).toBeNull();

    expect(
      startEdgeSwipe({
        clientX: 10,
        clientY: 240,
        timestampMs: 100,
        canGoBack: true,
        hasOpenModal: false,
        isPrimaryPointer: false,
      }),
    ).toBeNull();
  });

  it('stays pending within slop, cancels on vertical scroll or leftward drag, and locks dragging on rightward drag', () => {
    const start = startEdgeSwipe({
      clientX: 12,
      clientY: 200,
      timestampMs: 100,
      canGoBack: true,
      hasOpenModal: false,
    });
    expect(start).not.toBeNull();

    // Within 8px slop
    const pending = updateEdgeSwipe(start, {
      clientX: 16,
      clientY: 202,
      timestampMs: 116,
    });
    expect(pending?.phase).toBe('pending');

    // Vertical scroll dominates past slop -> cancelled and stays cancelled
    const vertical = updateEdgeSwipe(pending, {
      clientX: 18,
      clientY: 224,
      timestampMs: 132,
    });
    expect(vertical?.phase).toBe('cancelled');
    const afterCancel = updateEdgeSwipe(vertical, {
      clientX: 110,
      clientY: 224,
      timestampMs: 180,
    });
    expect(afterCancel?.phase).toBe('cancelled');

    // Leftward drag past slop -> cancelled
    const leftward = updateEdgeSwipe(start, {
      clientX: 2,
      clientY: 201,
      timestampMs: 132,
    });
    expect(leftward?.phase).toBe('cancelled');

    // Rightward horizontal drag past slop -> dragging
    const dragging = updateEdgeSwipe(pending, {
      clientX: 30,
      clientY: 205,
      timestampMs: 140,
    });
    expect(dragging?.phase).toBe('dragging');

    // Null input passes through cleanly
    expect(
      updateEdgeSwipe(null, { clientX: 50, clientY: 200, timestampMs: 150 }),
    ).toBeNull();
  });

  it('commits back navigation at >= 64px distance or strong rightward flick, and cancels otherwise', () => {
    const start = startEdgeSwipe({
      clientX: 10,
      clientY: 200,
      timestampMs: 100,
      canGoBack: true,
      hasOpenModal: false,
    });

    // Null or pending state cancels
    expect(finishEdgeSwipe(null)).toBe('cancel');
    expect(finishEdgeSwipe(start)).toBe('cancel');

    // Slow drag reaching 64px commits
    const slowLong = updateEdgeSwipe(start, {
      clientX: 74,
      clientY: 206,
      timestampMs: 500,
    });
    expect(finishEdgeSwipe(slowLong)).toBe('back');

    // Cancelled flag overrides even past threshold
    expect(finishEdgeSwipe(slowLong, { cancelled: true })).toBe('cancel');

    // Slow drag under 64px cancels
    const slowShort = updateEdgeSwipe(start, {
      clientX: 73,
      clientY: 204,
      timestampMs: 500,
    });
    expect(finishEdgeSwipe(slowShort)).toBe('cancel');

    // Fast rightward flick >= 28px commits
    const fastFlick = updateEdgeSwipe(start, {
      clientX: 40,
      clientY: 202,
      timestampMs: 140,
    });
    expect(finishEdgeSwipe(fastFlick)).toBe('back');

    // Fast flick shorter than 28px cancels
    const tinyFlick = updateEdgeSwipe(start, {
      clientX: 25,
      clientY: 201,
      timestampMs: 110,
    });
    expect(finishEdgeSwipe(tinyFlick)).toBe('cancel');
  });
});
