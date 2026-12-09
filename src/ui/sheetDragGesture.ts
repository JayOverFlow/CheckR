export interface SheetDragStartInput {
  lightDismiss: boolean;
  isPrimaryPointer: boolean;
  startedInHandle: boolean;
  scrollTop: number;
  isInteractiveTarget: boolean;
}

export function canStartSheetDrag({
  lightDismiss,
  isPrimaryPointer,
  startedInHandle,
  scrollTop,
  isInteractiveTarget,
}: SheetDragStartInput): boolean {
  if (!lightDismiss || !isPrimaryPointer || isInteractiveTarget) {
    return false;
  }
  if (scrollTop > 0 && !startedInHandle) {
    return false;
  }
  return true;
}

export interface SheetDragAxisInput {
  deltaX: number;
  deltaY: number;
  startedInHandle: boolean;
  isScrollable: boolean;
  scrollTop: number;
}

export type SheetDragAxis = 'pending' | 'drag' | 'scroll';

const TOUCH_SLOP_PX = 6;

export function decideSheetDragAxis({
  deltaX,
  deltaY,
  startedInHandle,
  isScrollable,
  scrollTop,
}: SheetDragAxisInput): SheetDragAxis {
  if (Math.hypot(deltaX, deltaY) < TOUCH_SLOP_PX) {
    return 'pending';
  }
  if (Math.abs(deltaX) > Math.abs(deltaY)) {
    return 'scroll';
  }
  if (!startedInHandle && isScrollable && scrollTop <= 0 && deltaY < 0) {
    return 'scroll';
  }
  return 'drag';
}

const RUBBER_BAND_LIMIT_PX = 24;
const RUBBER_BAND_RESISTANCE_PX = 72;

export function computeSheetDragOffset(deltaY: number): number {
  if (deltaY >= 0) {
    return deltaY;
  }
  const upward = -deltaY;
  return -RUBBER_BAND_LIMIT_PX * (upward / (upward + RUBBER_BAND_RESISTANCE_PX));
}

export interface SheetDragReleaseInput {
  offsetY: number;
  velocityY: number;
  sheetHeight: number;
  cancelled: boolean;
}

export type SheetDragRelease = 'dismiss' | 'snap-back';

const DISMISS_MIN_PX = 80;
const DISMISS_MAX_PX = 120;
const DISMISS_RATIO = 0.28;
const FLICK_VELOCITY_PX_PER_MS = 0.55;
const FLICK_MIN_OFFSET_PX = 24;

export function resolveSheetDragRelease({
  offsetY,
  velocityY,
  sheetHeight,
  cancelled,
}: SheetDragReleaseInput): SheetDragRelease {
  if (cancelled) {
    return 'snap-back';
  }
  const distanceThreshold = Math.min(
    DISMISS_MAX_PX,
    Math.max(DISMISS_MIN_PX, sheetHeight * DISMISS_RATIO),
  );
  if (
    offsetY >= distanceThreshold ||
    (velocityY >= FLICK_VELOCITY_PX_PER_MS && offsetY >= FLICK_MIN_OFFSET_PX)
  ) {
    return 'dismiss';
  }
  return 'snap-back';
}
