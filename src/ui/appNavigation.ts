export type AppView =
  | 'sections'
  | 'printableCards'
  | 'sessionScanner'
  | 'sessionRoster'
  | 'sessionPasses'
  | 'analytics'
  | 'settings'
  | 'userManual';

export interface NavigationState {
  readonly current: AppView;
  readonly history: readonly AppView[];
}

export function createNavigationState(
  initialView: AppView = 'sections',
): NavigationState {
  return { current: initialView, history: [] };
}

export function canNavigateBack(state: NavigationState): boolean {
  return state.history.length > 0;
}

export const MAX_NAVIGATION_HISTORY = 24;

export function navigateToView(
  state: NavigationState,
  nextView: AppView,
): NavigationState {
  if (nextView === state.current) {
    return state;
  }
  const history =
    state.history[state.history.length - 1] === state.current
      ? state.history
      : [...state.history, state.current].slice(-MAX_NAVIGATION_HISTORY);
  return {
    current: nextView,
    history,
  };
}

export function navigateBack(state: NavigationState): NavigationState {
  if (state.history.length === 0) {
    return state;
  }
  return {
    current: state.history[state.history.length - 1],
    history: state.history.slice(0, -1),
  };
}

export const EDGE_SWIPE_ZONE_PX = 28;
export const EDGE_SWIPE_SLOP_PX = 8;
export const EDGE_SWIPE_COMMIT_PX = 64;
export const EDGE_SWIPE_FLICK_MIN_PX = 28;
export const EDGE_SWIPE_FLICK_VELOCITY_PX_PER_MS = 0.45;

export interface EdgeSwipeStartInput {
  clientX: number;
  clientY: number;
  timestampMs: number;
  canGoBack: boolean;
  hasOpenModal: boolean;
  isPrimaryPointer?: boolean;
}

export interface EdgeSwipeMoveInput {
  clientX: number;
  clientY: number;
  timestampMs: number;
}

export interface EdgeSwipeEndInput {
  cancelled?: boolean;
  clientX?: number;
  timestampMs?: number;
}

export type EdgeSwipeOutcome = 'back' | 'cancel';

export interface EdgeSwipeState {
  readonly phase: 'pending' | 'dragging' | 'cancelled';
  readonly startX: number;
  readonly startY: number;
  readonly currentX: number;
  readonly currentY: number;
  readonly lastX: number;
  readonly lastTimeMs: number;
  readonly velocityX: number;
}

export function startEdgeSwipe({
  clientX,
  clientY,
  timestampMs,
  canGoBack,
  hasOpenModal,
  isPrimaryPointer = true,
}: EdgeSwipeStartInput): EdgeSwipeState | null {
  if (
    !isPrimaryPointer ||
    !canGoBack ||
    hasOpenModal ||
    clientX < 0 ||
    clientX > EDGE_SWIPE_ZONE_PX
  ) {
    return null;
  }
  return {
    phase: 'pending',
    startX: clientX,
    startY: clientY,
    currentX: clientX,
    currentY: clientY,
    lastX: clientX,
    lastTimeMs: timestampMs,
    velocityX: 0,
  };
}

export function updateEdgeSwipe(
  state: EdgeSwipeState | null,
  { clientX, clientY, timestampMs }: EdgeSwipeMoveInput,
): EdgeSwipeState | null {
  if (!state || state.phase === 'cancelled') {
    return state;
  }

  const dx = clientX - state.startX;
  const dy = clientY - state.startY;
  const dt = timestampMs - state.lastTimeMs;
  const velocityX =
    dt > 0 ? (clientX - state.lastX) / dt : state.velocityX;

  let nextPhase: EdgeSwipeState['phase'] = state.phase;
  if (state.phase === 'pending' && Math.hypot(dx, dy) >= EDGE_SWIPE_SLOP_PX) {
    nextPhase =
      Math.abs(dy) > Math.abs(dx) || dx <= 0 ? 'cancelled' : 'dragging';
  }

  return {
    ...state,
    phase: nextPhase,
    currentX: clientX,
    currentY: clientY,
    lastX: clientX,
    lastTimeMs: timestampMs > state.lastTimeMs ? timestampMs : state.lastTimeMs,
    velocityX,
  };
}

export function finishEdgeSwipe(
  state: EdgeSwipeState | null,
  input: EdgeSwipeEndInput = {},
): EdgeSwipeOutcome {
  if (!state || state.phase !== 'dragging' || input.cancelled) {
    return 'cancel';
  }
  const endX = input.clientX ?? state.currentX;
  const dx = endX - state.startX;
  const velocityX =
    input.clientX !== undefined &&
    input.timestampMs !== undefined &&
    input.timestampMs > state.lastTimeMs
      ? (input.clientX - state.lastX) / (input.timestampMs - state.lastTimeMs)
      : state.velocityX;

  if (
    dx >= EDGE_SWIPE_COMMIT_PX ||
    (dx >= EDGE_SWIPE_FLICK_MIN_PX &&
      velocityX >= EDGE_SWIPE_FLICK_VELOCITY_PX_PER_MS)
  ) {
    return 'back';
  }
  return 'cancel';
}
