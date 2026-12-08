import { describe, expect, it } from 'vitest';
import {
  formatDateIso,
  formatElapsed,
  formatTime12h,
  formatTime24h,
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
});
