import { describe, expect, it } from 'vitest';
import {
  formatDateDisplay,
  formatDateIso,
  formatElapsed,
  formatShortDateDisplay,
  formatTime12h,
  formatTime24h,
  validateScheduledEndTime,
} from '../src/utils/time.ts';

describe('time formatting utilities', () => {
  it('formats 12-hour UI times, 24-hour CSV times, local ISO dates, and elapsed durations', () => {
    const morning = new Date(2026, 8, 1, 8, 4, 9);
    const midnight = new Date(2026, 8, 1, 0, 5, 0);
    const noon = new Date(2026, 8, 1, 12, 0, 30);
    const afternoon = new Date(2026, 8, 1, 15, 42, 7);

    expect(formatTime12h(morning)).toBe('8:04 AM');
    expect(formatTime12h(morning, true)).toBe('8:04:09 AM');
    expect(formatTime12h(midnight)).toBe('12:05 AM');
    expect(formatTime12h(noon, true)).toBe('12:00:30 PM');
    expect(formatTime12h(afternoon)).toBe('3:42 PM');

    expect(formatTime24h(morning)).toBe('08:04:09');
    expect(formatTime24h(midnight)).toBe('00:05:00');
    expect(formatTime24h(afternoon)).toBe('15:42:07');

    expect(formatDateIso(morning)).toBe('2026-09-01');

    expect(formatElapsed(-5)).toBe('00:00');
    expect(formatElapsed(65)).toBe('01:05');
    expect(formatElapsed(3661)).toBe('1:01:01');
  });

  it('formats YYYY-MM-DD strings as Month D, YYYY without UTC timezone shift', () => {
    expect(formatDateDisplay('2026-12-10')).toBe('December 10, 2026');
    expect(formatDateDisplay('2026-01-05')).toBe('January 5, 2026');
    expect(formatDateDisplay('2024-02-29')).toBe('February 29, 2024');
    expect(formatDateDisplay(' 2026-07-04 ')).toBe('July 4, 2026');

    expect(formatDateDisplay('')).toBe('');
    expect(formatDateDisplay('not-a-date')).toBe('not-a-date');
    expect(formatDateDisplay('2026-02-30')).toBe('2026-02-30');
    expect(formatDateDisplay('2026-13-01')).toBe('2026-13-01');

    expect(formatShortDateDisplay('2026-10-14')).toBe('Oct 14, 2026');
    expect(formatShortDateDisplay('2026-01-05')).toBe('Jan 5, 2026');
    expect(formatShortDateDisplay('2026-02-30')).toBe('2026-02-30');
  });

  it('validates optional Scheduled End against Scheduled Start and current time', () => {
    const now = new Date(2026, 8, 10, 8, 15, 0);

    expect(
      validateScheduledEndTime({
        date: '2026-09-10',
        scheduledStartTime: '08:00',
        scheduledEndTime: '   ',
        now,
      }),
    ).toEqual({ ok: true });

    expect(
      validateScheduledEndTime({
        date: '2026-09-10',
        scheduledStartTime: '08:00',
        scheduledEndTime: '24:00',
        now,
      }),
    ).toEqual({ ok: false, error: 'Scheduled End must be a valid HH:mm time.' });

    expect(
      validateScheduledEndTime({
        date: '2026-09-10',
        scheduledStartTime: '08:30',
        scheduledEndTime: '08:30',
        now,
      }),
    ).toEqual({ ok: false, error: 'Scheduled End must be after Scheduled Start.' });

    expect(
      validateScheduledEndTime({
        date: '2026-09-10',
        scheduledStartTime: '08:00',
        scheduledEndTime: '08:15',
        now,
      }),
    ).toEqual({ ok: false, error: 'Scheduled End must be in the future.' });

    expect(
      validateScheduledEndTime({
        date: '2026-09-10',
        scheduledStartTime: '08:00',
        scheduledEndTime: ' 09:30 ',
        now,
      }),
    ).toEqual({ ok: true, scheduledEndTime: '09:30' });
  });
});
