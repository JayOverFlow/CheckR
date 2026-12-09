import { useEffect, useState } from 'react';
import { RefreshCw, WifiOff, X } from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { applySafePwaUpdate, reloadIfOnline } from './pwaUpdateGuard.ts';

export function PwaUpdateBanner() {
  const [offlineNotice, setOfflineNotice] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onNeedReload() {
      reloadIfOnline(navigator.onLine !== false, () =>
        window.location.reload(),
      );
    },
  });

  useEffect(() => {
    function handleOnline() {
      setOfflineNotice(false);
    }
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, []);

  if (!needRefresh) {
    return null;
  }

  async function handleUpdateTap() {
    const isOnline = navigator.onLine !== false;
    if (!isOnline) {
      setOfflineNotice(true);
      return;
    }
    setOfflineNotice(false);
    setIsUpdating(true);
    try {
      const outcome = await applySafePwaUpdate(isOnline, updateServiceWorker);
      if (outcome === 'offline') {
        setOfflineNotice(true);
        setIsUpdating(false);
      }
    } catch {
      setIsUpdating(false);
    }
  }

  return (
    <div
      role="status"
      className="ios-reveal ios-card mx-4 mt-3 flex items-center justify-between gap-2.5 p-3 text-xs text-[var(--ink)]"
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <span
          aria-hidden="true"
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
            offlineNotice
              ? 'bg-[var(--hallpass-soft)] text-[var(--hallpass-ink)]'
              : 'bg-[var(--attendance-soft)] text-[var(--attendance)]'
          }`}
        >
          {offlineNotice ? (
            <WifiOff className="h-4 w-4" />
          ) : (
            <RefreshCw className="h-4 w-4" />
          )}
        </span>
        <div className="min-w-0">
          <p className="font-semibold text-[var(--ink)]">
            Update ready — tap when online
          </p>
          {offlineNotice && (
            <p className="ios-reveal mt-0.5 text-[var(--hallpass-ink)]">
              Currently offline. Reconnect to Wi-Fi or cellular, then tap Update.
            </p>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={() => {
            void handleUpdateTap();
          }}
          disabled={isUpdating}
          className="ios-btn-primary px-3 text-xs"
        >
          {isUpdating ? 'Updating…' : 'Update'}
        </button>
        <button
          type="button"
          onClick={() => {
            setOfflineNotice(false);
            setNeedRefresh(false);
          }}
          aria-label="Dismiss update banner"
          className="inline-flex shrink-0 items-center justify-center rounded-lg px-2 text-[var(--ink-muted)] hover:bg-[var(--surface-low)]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
