import { describe, expect, it } from 'vitest';
import {
  canStartSheetDrag,
  computeSheetDragOffset,
  decideSheetDragAxis,
  resolveSheetDragRelease,
} from '../src/ui/sheetDragGesture.ts';

describe('canStartSheetDrag', () => {
  it('allows drag for a primary pointer on a non-interactive target at scrollTop 0 when lightDismiss is enabled', () => {
    expect(
      canStartSheetDrag({
        lightDismiss: true,
        isPrimaryPointer: true,
        startedInHandle: false,
        scrollTop: 0,
        isInteractiveTarget: false,
      }),
    ).toBe(true);
  });

  it('blocks drag when lightDismiss is false, pointer is not primary, or target is interactive', () => {
    expect(
      canStartSheetDrag({
        lightDismiss: false,
        isPrimaryPointer: true,
        startedInHandle: true,
        scrollTop: 0,
        isInteractiveTarget: false,
      }),
    ).toBe(false);

    expect(
      canStartSheetDrag({
        lightDismiss: true,
        isPrimaryPointer: false,
        startedInHandle: true,
        scrollTop: 0,
        isInteractiveTarget: false,
      }),
    ).toBe(false);

    expect(
      canStartSheetDrag({
        lightDismiss: true,
        isPrimaryPointer: true,
        startedInHandle: true,
        scrollTop: 0,
        isInteractiveTarget: true,
      }),
    ).toBe(false);
  });

  it('blocks drag when scrolled down unless the gesture started in the handle', () => {
    expect(
      canStartSheetDrag({
        lightDismiss: true,
        isPrimaryPointer: true,
        startedInHandle: false,
        scrollTop: 24,
        isInteractiveTarget: false,
      }),
    ).toBe(false);

    expect(
      canStartSheetDrag({
        lightDismiss: true,
        isPrimaryPointer: true,
        startedInHandle: true,
        scrollTop: 24,
        isInteractiveTarget: false,
      }),
    ).toBe(true);
  });
});

describe('decideSheetDragAxis', () => {
  it('stays pending below the 6px touch slop', () => {
    expect(
      decideSheetDragAxis({
        deltaX: 3,
        deltaY: 4,
        startedInHandle: false,
        isScrollable: false,
        scrollTop: 0,
      }),
    ).toBe('pending');
  });

  it('yields to scroll on horizontal gestures', () => {
    expect(
      decideSheetDragAxis({
        deltaX: 12,
        deltaY: 6,
        startedInHandle: true,
        isScrollable: false,
        scrollTop: 0,
      }),
    ).toBe('scroll');
  });

  it('yields to scroll when swiping up at top of a scrollable sheet outside the handle, but drags from handle or downward', () => {
    expect(
      decideSheetDragAxis({
        deltaX: 0,
        deltaY: -10,
        startedInHandle: false,
        isScrollable: true,
        scrollTop: 0,
      }),
    ).toBe('scroll');

    expect(
      decideSheetDragAxis({
        deltaX: 0,
        deltaY: -10,
        startedInHandle: true,
        isScrollable: true,
        scrollTop: 0,
      }),
    ).toBe('drag');

    expect(
      decideSheetDragAxis({
        deltaX: 0,
        deltaY: 10,
        startedInHandle: false,
        isScrollable: true,
        scrollTop: 0,
      }),
    ).toBe('drag');

    expect(
      decideSheetDragAxis({
        deltaX: 0,
        deltaY: -10,
        startedInHandle: false,
        isScrollable: false,
        scrollTop: 0,
      }),
    ).toBe('drag');
  });
});

describe('computeSheetDragOffset', () => {
  it('tracks 1:1 when dragging downward or at zero', () => {
    expect(computeSheetDragOffset(0)).toBe(0);
    expect(computeSheetDragOffset(45)).toBe(45);
    expect(computeSheetDragOffset(180)).toBe(180);
  });

  it('applies smooth hyperbolic rubber-banding clamped within -24px when dragging upward', () => {
    const smallUp = computeSheetDragOffset(-18);
    const mediumUp = computeSheetDragOffset(-72);
    const hugeUp = computeSheetDragOffset(-10000);

    expect(smallUp).toBeLessThan(0);
    expect(mediumUp).toBeCloseTo(-12, 5);
    expect(hugeUp).toBeGreaterThan(-24);
    expect(hugeUp).toBeLessThan(mediumUp);
    expect(mediumUp).toBeLessThan(smallUp);
  });
});

describe('resolveSheetDragRelease', () => {
  it('snaps back when cancelled even past threshold or high velocity', () => {
    expect(
      resolveSheetDragRelease({
        offsetY: 200,
        velocityY: 2.0,
        sheetHeight: 360,
        cancelled: true,
      }),
    ).toBe('snap-back');
  });

  it('dismisses when offsetY reaches clamp(sheetHeight * 0.28, 80, 120)', () => {
    // 200 * 0.28 = 56 -> clamped to 80
    expect(
      resolveSheetDragRelease({
        offsetY: 79,
        velocityY: 0,
        sheetHeight: 200,
        cancelled: false,
      }),
    ).toBe('snap-back');
    expect(
      resolveSheetDragRelease({
        offsetY: 80,
        velocityY: 0,
        sheetHeight: 200,
        cancelled: false,
      }),
    ).toBe('dismiss');

    // 360 * 0.28 = 100.8
    expect(
      resolveSheetDragRelease({
        offsetY: 100,
        velocityY: 0,
        sheetHeight: 360,
        cancelled: false,
      }),
    ).toBe('snap-back');
    expect(
      resolveSheetDragRelease({
        offsetY: 101,
        velocityY: 0,
        sheetHeight: 360,
        cancelled: false,
      }),
    ).toBe('dismiss');

    // 600 * 0.28 = 168 -> clamped to 120
    expect(
      resolveSheetDragRelease({
        offsetY: 119,
        velocityY: 0,
        sheetHeight: 600,
        cancelled: false,
      }),
    ).toBe('snap-back');
    expect(
      resolveSheetDragRelease({
        offsetY: 120,
        velocityY: 0,
        sheetHeight: 600,
        cancelled: false,
      }),
    ).toBe('dismiss');
  });

  it('dismisses on downward flick when velocityY >= 0.55 px/ms and offsetY >= 24', () => {
    expect(
      resolveSheetDragRelease({
        offsetY: 23,
        velocityY: 0.8,
        sheetHeight: 400,
        cancelled: false,
      }),
    ).toBe('snap-back');

    expect(
      resolveSheetDragRelease({
        offsetY: 24,
        velocityY: 0.54,
        sheetHeight: 400,
        cancelled: false,
      }),
    ).toBe('snap-back');

    expect(
      resolveSheetDragRelease({
        offsetY: 24,
        velocityY: 0.55,
        sheetHeight: 400,
        cancelled: false,
      }),
    ).toBe('dismiss');
  });
});
