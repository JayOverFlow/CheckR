import { useCallback, useEffect, useRef, useState } from 'react';

export const DEFAULT_FEEDBACK_DURATION_MS = 1500;

export interface TransientFeedbackController {
  trigger: (key: string) => void;
  isConfirmed: (key: string) => boolean;
  clear: (key: string) => void;
  dispose: () => void;
}

export interface TransientFeedback {
  trigger: (key: string) => void;
  isConfirmed: (key: string) => boolean;
  clear: (key: string) => void;
}

export function createTransientFeedbackController(
  onChange: (activeKeys: ReadonlySet<string>) => void,
  durationMs = DEFAULT_FEEDBACK_DURATION_MS,
): TransientFeedbackController {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  const notify = () => {
    onChange(new Set(timers.keys()));
  };

  return {
    trigger(key: string) {
      const existing = timers.get(key);
      if (existing !== undefined) {
        clearTimeout(existing);
      }
      const timer = setTimeout(() => {
        timers.delete(key);
        notify();
      }, durationMs);
      timers.set(key, timer);
      notify();
    },
    isConfirmed(key: string) {
      return timers.has(key);
    },
    clear(key: string) {
      const existing = timers.get(key);
      if (existing === undefined) return;
      clearTimeout(existing);
      timers.delete(key);
      notify();
    },
    dispose() {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    },
  };
}

/**
 * Tracks brief (~1.5s) keyed inline confirmation states and cleans up timers on unmount.
 */
export function useTransientFeedback(
  durationMs = DEFAULT_FEEDBACK_DURATION_MS,
): TransientFeedback {
  const [confirmedKeys, setConfirmedKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const controllerRef = useRef<TransientFeedbackController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = createTransientFeedbackController(
      setConfirmedKeys,
      durationMs,
    );
  }

  useEffect(() => {
    const controller = controllerRef.current;
    return () => {
      controller?.dispose();
    };
  }, []);

  const trigger = useCallback((key: string) => {
    controllerRef.current?.trigger(key);
  }, []);

  const clear = useCallback((key: string) => {
    controllerRef.current?.clear(key);
  }, []);

  const isConfirmed = useCallback(
    (key: string) => confirmedKeys.has(key),
    [confirmedKeys],
  );

  return { trigger, isConfirmed, clear };
}
