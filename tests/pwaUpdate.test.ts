import { describe, expect, it, vi } from 'vitest';
import {
  applySafePwaUpdate,
  reloadIfOnline,
} from '../src/ui/pwaUpdateGuard.ts';

describe('PWA safe update guard', () => {
  it('blocks service worker activation and reload when offline', async () => {
    const updateServiceWorker = vi.fn().mockResolvedValue(undefined);
    const reload = vi.fn();

    const result = await applySafePwaUpdate(false, updateServiceWorker);

    expect(result).toBe('offline');
    expect(updateServiceWorker).not.toHaveBeenCalled();

    expect(reloadIfOnline(false, reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('triggers service worker update and allows reload when online', async () => {
    const updateServiceWorker = vi.fn().mockResolvedValue(undefined);
    const reload = vi.fn();

    const result = await applySafePwaUpdate(true, updateServiceWorker);

    expect(result).toBe('updating');
    expect(updateServiceWorker).toHaveBeenCalledWith(true);

    expect(reloadIfOnline(true, reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
