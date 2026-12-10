import { useCallback, useEffect, useRef, useState } from 'react';
import type { HallPassView } from '../service/index.ts';
import { evaluateHallPassTiming } from '../utils/hallPass.ts';
import { formatElapsed } from '../utils/time.ts';

export const DEFAULT_TOAST_DURATION_MS = 3000;

export interface ToastMessage {
  readonly id: number;
  readonly message: string;
}

export interface ToastController {
  show: (message: string) => void;
  dismiss: () => void;
  dispose: () => void;
}

export function createToastController(
  onChange: (toast: ToastMessage | null) => void,
  durationMs = DEFAULT_TOAST_DURATION_MS,
): ToastController {
  let nextId = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  return {
    show(rawMessage: string) {
      const message = rawMessage.trim();
      if (!message) return;

      clearTimer();
      const id = ++nextId;
      timer = setTimeout(() => {
        timer = null;
        onChange(null);
      }, durationMs);
      onChange({ id, message });
    },
    dismiss() {
      if (timer === null) return;
      clearTimer();
      onChange(null);
    },
    dispose() {
      clearTimer();
    },
  };
}

export interface OverTimeAlertState {
  readonly classSessionId: string | null;
  readonly notifiedPassIds: ReadonlySet<string>;
  readonly dismissedPassIds: ReadonlySet<string>;
}

export interface OverTimeAlertInput {
  activeClassSessionId: string | null;
  passes: readonly HallPassView[];
  passTimeLimitMinutes: number;
  nowMs: number;
}

export interface OverTimeAlertEvaluation {
  readonly state: OverTimeAlertState;
  readonly newlyOverTimePasses: HallPassView[];
  readonly bannerPasses: HallPassView[];
}

export function createOverTimeAlertState(
  classSessionId: string | null = null,
): OverTimeAlertState {
  return {
    classSessionId,
    notifiedPassIds: new Set(),
    dismissedPassIds: new Set(),
  };
}

function setsEqual(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

export function evaluateOverTimeAlerts(
  state: OverTimeAlertState,
  input: OverTimeAlertInput,
): OverTimeAlertEvaluation {
  const sessionChanged = state.classSessionId !== input.activeClassSessionId;
  const prevNotified = sessionChanged
    ? new Set<string>()
    : state.notifiedPassIds;
  const prevDismissed = sessionChanged
    ? new Set<string>()
    : state.dismissedPassIds;

  const overTimePasses =
    input.activeClassSessionId === null
      ? []
      : input.passes.filter(
          (item) =>
            item.hallPass.status === 'Active' &&
            item.hallPass.classSessionId === input.activeClassSessionId &&
            evaluateHallPassTiming(
              item.hallPass,
              input.passTimeLimitMinutes,
              input.nowMs,
            ).isOverTime,
        );

  const overTimeIds = new Set(overTimePasses.map((item) => item.hallPass.id));
  const newlyOverTimePasses: HallPassView[] = [];
  const bannerPasses: HallPassView[] = [];
  const nextNotified = new Set<string>();
  const nextDismissed = new Set<string>();

  for (const id of prevNotified) {
    if (overTimeIds.has(id)) {
      nextNotified.add(id);
    }
  }
  for (const id of prevDismissed) {
    if (overTimeIds.has(id)) {
      nextDismissed.add(id);
    }
  }

  for (const item of overTimePasses) {
    const id = item.hallPass.id;
    if (!nextNotified.has(id)) {
      nextNotified.add(id);
      newlyOverTimePasses.push(item);
    }
    if (!nextDismissed.has(id)) {
      bannerPasses.push(item);
    }
  }

  const unchanged =
    !sessionChanged &&
    setsEqual(state.notifiedPassIds, nextNotified) &&
    setsEqual(state.dismissedPassIds, nextDismissed);

  return {
    state: unchanged
      ? state
      : {
          classSessionId: input.activeClassSessionId,
          notifiedPassIds: nextNotified,
          dismissedPassIds: nextDismissed,
        },
    newlyOverTimePasses,
    bannerPasses,
  };
}

export function dismissOverTimePasses(
  state: OverTimeAlertState,
  passIds: readonly string[],
): OverTimeAlertState {
  if (passIds.length === 0) return state;

  let changed = false;
  const nextDismissed = new Set(state.dismissedPassIds);
  for (const id of passIds) {
    if (!nextDismissed.has(id)) {
      nextDismissed.add(id);
      changed = true;
    }
  }
  return changed ? { ...state, dismissedPassIds: nextDismissed } : state;
}

export interface OverTimeBannerText {
  readonly title: string;
  readonly detail: string;
}

function formatStudentName(item: HallPassView): string {
  return `${item.student.lastName}, ${item.student.firstName}`;
}

function formatPassElapsed(
  item: HallPassView,
  passTimeLimitMinutes: number,
  nowMs: number,
): string {
  const { elapsedSeconds } = evaluateHallPassTiming(
    item.hallPass,
    passTimeLimitMinutes,
    nowMs,
  );
  return formatElapsed(elapsedSeconds);
}

export function formatOverTimeBannerText(
  passes: readonly HallPassView[],
  passTimeLimitMinutes: number,
  nowMs: number,
): OverTimeBannerText {
  if (passes.length === 0) {
    return { title: '', detail: '' };
  }
  if (passes.length === 1) {
    const item = passes[0];
    return {
      title: 'Over Time Hall Pass',
      detail: `${formatStudentName(item)} · ${item.hallPass.reason} · ${formatPassElapsed(item, passTimeLimitMinutes, nowMs)}`,
    };
  }
  const preview = passes
    .slice(0, 2)
    .map(
      (item) =>
        `${formatStudentName(item)} (${formatPassElapsed(item, passTimeLimitMinutes, nowMs)})`,
    )
    .join(', ');
  return {
    title: `${passes.length} Over Time Hall Passes`,
    detail:
      passes.length > 2 ? `${preview} +${passes.length - 2} more` : preview,
  };
}

export function triggerOverTimeBrowserNotification(
  newlyOverTimePasses: readonly HallPassView[],
  passTimeLimitMinutes: number,
  nowMs: number,
): void {
  if (newlyOverTimePasses.length === 0) return;
  if (
    typeof Notification === 'undefined' ||
    Notification.permission !== 'granted'
  ) {
    return;
  }

  try {
    const title =
      newlyOverTimePasses.length === 1
        ? `Over Time Hall Pass: ${formatStudentName(newlyOverTimePasses[0])}`
        : `${newlyOverTimePasses.length} Over Time Hall Passes`;
    const body = newlyOverTimePasses
      .map(
        (item) =>
          `${formatStudentName(item)} (${item.hallPass.reason} · ${formatPassElapsed(item, passTimeLimitMinutes, nowMs)})`,
      )
      .join(', ');
    new Notification(title, {
      body,
      tag: 'checkr-over-time-alert',
    });
  } catch {
    // Best-effort local foreground notification only.
  }
}

export function useAppToast(durationMs = DEFAULT_TOAST_DURATION_MS): {
  toast: ToastMessage | null;
  showToast: (message: string) => void;
} {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const controllerRef = useRef<ToastController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = createToastController(setToast, durationMs);
  }

  useEffect(() => {
    const controller = controllerRef.current;
    return () => {
      controller?.dispose();
    };
  }, []);

  const showToast = useCallback((message: string) => {
    controllerRef.current?.show(message);
  }, []);

  return { toast, showToast };
}
