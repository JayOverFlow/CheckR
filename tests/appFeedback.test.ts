import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HallPassStatus } from '../src/db/types.ts';
import type { HallPassView } from '../src/service/index.ts';
import {
  createOverTimeAlertState,
  createToastController,
  DEFAULT_TOAST_DURATION_MS,
  ERROR_TOAST_DURATION_MS,
  dismissOverTimePasses,
  evaluateOverTimeAlerts,
  formatOverTimeBannerText,
  syncToastPopover,
  triggerOverTimeBrowserNotification,
  type ToastMessage,
} from '../src/ui/appFeedback.ts';

function makePassView(
  id: string,
  studentName: [string, string],
  timeOutIso: string,
  options: {
    classSessionId?: string;
    status?: HallPassStatus;
    timeBack?: string;
  } = {},
): HallPassView {
  const [lastName, firstName] = studentName;
  const status = options.status ?? 'Active';
  return {
    hallPass: {
      id,
      classSessionId: options.classSessionId ?? 'ses-1',
      studentId: `stu-${id}`,
      reason: 'Restroom',
      timeOut: timeOutIso,
      ...(options.timeBack ? { timeBack: options.timeBack } : {}),
      status,
      entryMethod: 'qr',
      updatedAt: timeOutIso,
    },
    student: {
      id: `stu-${id}`,
      sectionId: 'sec-1',
      lastName,
      firstName,
      scanCode: `CHK:${id.toUpperCase()}`,
      retiredScanCodes: [],
      active: true,
      createdAt: timeOutIso,
      updatedAt: timeOutIso,
    },
    elapsedMs: 0,
    elapsedSeconds: 0,
    isOverTime: false,
  };
}

describe('createToastController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows a toast with unique id and auto-dismisses after 3000ms', () => {
    const snapshots: Array<ToastMessage | null> = [];
    const controller = createToastController((toast) => {
      snapshots.push(toast);
    });

    expect(DEFAULT_TOAST_DURATION_MS).toBe(3000);

    controller.show('  Created Section "Grade 10 - Rizal".  ');
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]?.message).toBe('Created Section "Grade 10 - Rizal".');
    expect(snapshots[0]?.tone).toBe('success');
    expect(typeof snapshots[0]?.id).toBe('number');

    vi.advanceTimersByTime(DEFAULT_TOAST_DURATION_MS - 1);
    expect(snapshots).toHaveLength(1);

    vi.advanceTimersByTime(1);
    expect(snapshots).toHaveLength(2);
    expect(snapshots[1]).toBeNull();
  });

  it('replaces an active toast, resets the timer, and ignores blank messages', () => {
    const snapshots: Array<ToastMessage | null> = [];
    const controller = createToastController((toast) => {
      snapshots.push(toast);
    });

    controller.show('   ');
    expect(snapshots).toHaveLength(0);

    controller.show('First');
    vi.advanceTimersByTime(2000);
    controller.show('Second');

    expect(snapshots).toHaveLength(2);
    expect(snapshots[1]?.id).not.toBe(snapshots[0]?.id);
    expect(snapshots[1]?.message).toBe('Second');

    // Original 3000ms mark passes, but Second must stay visible.
    vi.advanceTimersByTime(2999);
    expect(snapshots).toHaveLength(2);

    vi.advanceTimersByTime(1);
    expect(snapshots).toHaveLength(3);
    expect(snapshots[2]).toBeNull();
  });

  it('supports manual dismiss and clean dispose without firing stale timers', () => {
    const onChange = vi.fn();
    const controller = createToastController(onChange);

    // Dismiss when idle is a no-op.
    controller.dismiss();
    expect(onChange).not.toHaveBeenCalled();

    controller.show('Saved defaults.');
    controller.dismiss();
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenLastCalledWith(null);

    vi.advanceTimersByTime(DEFAULT_TOAST_DURATION_MS);
    expect(onChange).toHaveBeenCalledTimes(2);

    controller.show('Exported CSV.');
    expect(onChange).toHaveBeenCalledTimes(3);
    controller.dispose();

    vi.advanceTimersByTime(DEFAULT_TOAST_DURATION_MS * 2);
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it('supports info (3000ms) and error (5000ms) tones via object or argument forms and manual dismiss', () => {
    const snapshots: Array<ToastMessage | null> = [];
    const controller = createToastController((toast) => {
      snapshots.push(toast);
    });

    expect(ERROR_TOAST_DURATION_MS).toBe(5000);

    // Info tone via (message, tone) auto-dismisses at 3000ms.
    controller.show('Restored 3 sections.', 'info');
    expect(snapshots[0]).toMatchObject({
      message: 'Restored 3 sections.',
      tone: 'info',
    });
    vi.advanceTimersByTime(DEFAULT_TOAST_DURATION_MS - 1);
    expect(snapshots).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(snapshots).toHaveLength(2);
    expect(snapshots[1]).toBeNull();

    // Error tone via { message, tone } stays visible past 3000ms and auto-dismisses at 5000ms.
    controller.show({ message: 'Storage quota exceeded.', tone: 'error' });
    expect(snapshots[2]).toMatchObject({
      message: 'Storage quota exceeded.',
      tone: 'error',
    });
    vi.advanceTimersByTime(DEFAULT_TOAST_DURATION_MS);
    expect(snapshots).toHaveLength(3);
    vi.advanceTimersByTime(ERROR_TOAST_DURATION_MS - DEFAULT_TOAST_DURATION_MS - 1);
    expect(snapshots).toHaveLength(3);
    vi.advanceTimersByTime(1);
    expect(snapshots).toHaveLength(4);
    expect(snapshots[3]).toBeNull();

    // Blank object message is ignored without disturbing an active error toast,
    // and manual dismiss cancels the 5000ms timer immediately.
    controller.show('Could not export report.', 'error');
    controller.show({ message: '   ', tone: 'info' });
    expect(snapshots).toHaveLength(5);

    controller.dismiss();
    expect(snapshots).toHaveLength(6);
    expect(snapshots[5]).toBeNull();

    vi.advanceTimersByTime(ERROR_TOAST_DURATION_MS);
    expect(snapshots).toHaveLength(6);
  });
});

describe('syncToastPopover', () => {
  it('promotes to Top Layer via showPopover, re-stacks if already open, hides when closed, and falls back safely', () => {
    const calls: string[] = [];
    let isOpen = false;
    const host = {
      matches(selector: string) {
        return selector === ':popover-open' && isOpen;
      },
      showPopover() {
        calls.push('showPopover');
        isOpen = true;
      },
      hidePopover() {
        calls.push('hidePopover');
        isOpen = false;
      },
    };

    syncToastPopover(host, true);
    expect(calls).toEqual(['showPopover']);

    // Opening again while already :popover-open hides then shows to stay above newly opened dialogs.
    syncToastPopover(host, true);
    expect(calls).toEqual(['showPopover', 'hidePopover', 'showPopover']);

    syncToastPopover(host, false);
    expect(calls).toEqual([
      'showPopover',
      'hidePopover',
      'showPopover',
      'hidePopover',
    ]);

    // Closing when already closed is a no-op.
    syncToastPopover(host, false);
    expect(calls).toHaveLength(4);

    // Safe fallback when null, unsupported, or throwing.
    expect(() => syncToastPopover(null, true)).not.toThrow();
    expect(() => syncToastPopover({}, true)).not.toThrow();
    expect(() =>
      syncToastPopover(
        {
          showPopover() {
            throw new Error('Unsupported popover state');
          },
          hidePopover() {
            throw new Error('Unsupported popover state');
          },
        },
        true,
      ),
    ).not.toThrow();
  });
});

describe('Over Time alert tracker', () => {
  const baseOut = '2026-10-24T08:00:00.000Z';
  const baseOutMs = Date.parse(baseOut);

  it('alerts once when an Active Hall Pass crosses Time Limit and keeps it in bannerPasses without re-notifying', () => {
    const pass = makePassView('p1', ['Santos', 'Maria'], baseOut);
    let state = createOverTimeAlertState('ses-1');

    // At exactly 10m (limit = 10m), not Over Time yet.
    const atLimit = evaluateOverTimeAlerts(state, {
      activeClassSessionId: 'ses-1',
      passes: [pass],
      passTimeLimitMinutes: 10,
      nowMs: baseOutMs + 10 * 60_000,
    });
    expect(atLimit.newlyOverTimePasses).toHaveLength(0);
    expect(atLimit.bannerPasses).toHaveLength(0);
    state = atLimit.state;

    // 1 second past Time Limit -> alerts once and appears in bannerPasses.
    const crossed = evaluateOverTimeAlerts(state, {
      activeClassSessionId: 'ses-1',
      passes: [pass],
      passTimeLimitMinutes: 10,
      nowMs: baseOutMs + 10 * 60_000 + 1000,
    });
    expect(crossed.newlyOverTimePasses.map((p) => p.hallPass.id)).toEqual([
      'p1',
    ]);
    expect(crossed.bannerPasses.map((p) => p.hallPass.id)).toEqual(['p1']);
    state = crossed.state;

    // Subsequent tick -> still in bannerPasses, no duplicate notification, referentially stable state.
    const nextTick = evaluateOverTimeAlerts(state, {
      activeClassSessionId: 'ses-1',
      passes: [pass],
      passTimeLimitMinutes: 10,
      nowMs: baseOutMs + 11 * 60_000,
    });
    expect(nextTick.newlyOverTimePasses).toHaveLength(0);
    expect(nextTick.bannerPasses.map((p) => p.hallPass.id)).toEqual(['p1']);
    expect(nextTick.state).toBe(state);
  });

  it('hides dismissed passes from bannerPasses while still alerting when another Student crosses Time Limit', () => {
    const p1 = makePassView('p1', ['Santos', 'Maria'], baseOut);
    const p2TimeOut = new Date(baseOutMs + 5 * 60_000).toISOString();
    const p2 = makePassView('p2', ['Reyes', 'Gabriel'], p2TimeOut);

    let state = createOverTimeAlertState('ses-1');
    const first = evaluateOverTimeAlerts(state, {
      activeClassSessionId: 'ses-1',
      passes: [p1, p2],
      passTimeLimitMinutes: 10,
      nowMs: baseOutMs + 11 * 60_000,
    });
    expect(first.newlyOverTimePasses.map((p) => p.hallPass.id)).toEqual(['p1']);
    expect(first.bannerPasses.map((p) => p.hallPass.id)).toEqual(['p1']);
    state = dismissOverTimePasses(first.state, ['p1']);

    // p1 remains dismissed, no banner visible yet.
    const dismissedCheck = evaluateOverTimeAlerts(state, {
      activeClassSessionId: 'ses-1',
      passes: [p1, p2],
      passTimeLimitMinutes: 10,
      nowMs: baseOutMs + 12 * 60_000,
    });
    expect(dismissedCheck.newlyOverTimePasses).toHaveLength(0);
    expect(dismissedCheck.bannerPasses).toHaveLength(0);
    state = dismissedCheck.state;

    // 4 minutes later, p2 crosses 10m Time Limit -> p2 alerts & appears in bannerPasses, p1 stays hidden.
    const p2Crossed = evaluateOverTimeAlerts(state, {
      activeClassSessionId: 'ses-1',
      passes: [p1, p2],
      passTimeLimitMinutes: 10,
      nowMs: baseOutMs + 16 * 60_000,
    });
    expect(p2Crossed.newlyOverTimePasses.map((p) => p.hallPass.id)).toEqual([
      'p2',
    ]);
    expect(p2Crossed.bannerPasses.map((p) => p.hallPass.id)).toEqual(['p2']);
  });

  it('prunes returned/non-active passes and resets state when switching Class Sessions', () => {
    const p1 = makePassView('p1', ['Santos', 'Maria'], baseOut);
    let state = createOverTimeAlertState('ses-1');

    const crossed = evaluateOverTimeAlerts(state, {
      activeClassSessionId: 'ses-1',
      passes: [p1],
      passTimeLimitMinutes: 10,
      nowMs: baseOutMs + 11 * 60_000,
    });
    state = dismissOverTimePasses(crossed.state, ['p1']);
    expect(state.notifiedPassIds.has('p1')).toBe(true);
    expect(state.dismissedPassIds.has('p1')).toBe(true);

    // Returned pass is pruned from both sets.
    const returned = makePassView('p1', ['Santos', 'Maria'], baseOut, {
      status: 'Returned',
      timeBack: new Date(baseOutMs + 12 * 60_000).toISOString(),
    });
    const afterReturn = evaluateOverTimeAlerts(state, {
      activeClassSessionId: 'ses-1',
      passes: [returned],
      passTimeLimitMinutes: 10,
      nowMs: baseOutMs + 12 * 60_000,
    });
    expect(afterReturn.state.notifiedPassIds.size).toBe(0);
    expect(afterReturn.state.dismissedPassIds.size).toBe(0);
    expect(afterReturn.bannerPasses).toHaveLength(0);

    // Switching activeClassSessionId resets sets and ignores stale passes from previous session.
    const p2 = makePassView('p2', ['Dela Cruz', 'Mateo'], baseOut, {
      classSessionId: 'ses-1',
    });
    const sessionOneActive = evaluateOverTimeAlerts(
      createOverTimeAlertState('ses-1'),
      {
        activeClassSessionId: 'ses-1',
        passes: [p2],
        passTimeLimitMinutes: 10,
        nowMs: baseOutMs + 11 * 60_000,
      },
    );
    expect(sessionOneActive.state.notifiedPassIds.has('p2')).toBe(true);

    const switchedWithStalePasses = evaluateOverTimeAlerts(
      sessionOneActive.state,
      {
        activeClassSessionId: 'ses-2',
        passes: [p2],
        passTimeLimitMinutes: 10,
        nowMs: baseOutMs + 11 * 60_000,
      },
    );
    expect(switchedWithStalePasses.state.classSessionId).toBe('ses-2');
    expect(switchedWithStalePasses.state.notifiedPassIds.size).toBe(0);
    expect(switchedWithStalePasses.state.dismissedPassIds.size).toBe(0);
    expect(switchedWithStalePasses.newlyOverTimePasses).toHaveLength(0);
    expect(switchedWithStalePasses.bannerPasses).toHaveLength(0);
  });

  it('triggers foreground Notification only when permitted and swallows constructor errors', () => {
    const pass = makePassView('p1', ['Santos', 'Maria'], baseOut);
    const nowMs = baseOutMs + 11 * 60_000;
    const calls: Array<{ title: string; body?: string }> = [];

    class MockNotification {
      static permission: NotificationPermission = 'granted';
      constructor(title: string, options?: NotificationOptions) {
        calls.push({ title, body: options?.body });
      }
    }

    vi.stubGlobal('Notification', MockNotification);
    try {
      triggerOverTimeBrowserNotification([pass], 10, nowMs);
      expect(calls).toHaveLength(1);
      expect(calls[0].title).toContain('Santos, Maria');
      expect(calls[0].body).toContain('11:00');

      MockNotification.permission = 'denied';
      triggerOverTimeBrowserNotification([pass], 10, nowMs);
      expect(calls).toHaveLength(1);

      vi.stubGlobal('Notification', class {
        static permission: NotificationPermission = 'granted';
        constructor() {
          throw new Error('Blocked in iOS non-SW context');
        }
      });
      expect(() =>
        triggerOverTimeBrowserNotification([pass], 10, nowMs),
      ).not.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('formats Over Time banner text for empty, single, two, and three-plus passes', () => {
    const p1 = makePassView('p1', ['Santos', 'Maria'], baseOut);
    const p2 = makePassView(
      'p2',
      ['Reyes', 'Gabriel'],
      new Date(baseOutMs - 90_000).toISOString(),
    );
    const p3 = makePassView('p3', ['Luna', 'Clara'], baseOut);
    const nowMs = baseOutMs + 11 * 60_000;

    expect(formatOverTimeBannerText([], 10, nowMs)).toEqual({
      title: '',
      detail: '',
    });

    expect(formatOverTimeBannerText([p1], 10, nowMs)).toEqual({
      title: 'Over Time Hall Pass',
      detail: 'Santos, Maria · Restroom · 11:00',
    });

    expect(formatOverTimeBannerText([p1, p2], 10, nowMs)).toEqual({
      title: '2 Over Time Hall Passes',
      detail: 'Santos, Maria (11:00), Reyes, Gabriel (12:30)',
    });

    expect(formatOverTimeBannerText([p1, p2, p3], 10, nowMs)).toEqual({
      title: '3 Over Time Hall Passes',
      detail: 'Santos, Maria (11:00), Reyes, Gabriel (12:30) +1 more',
    });
  });
});
