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
      className="no-print mx-4 mt-3 flex items-center justify-between gap-2.5 rounded-xl border border-[var(--attendance)]/35 bg-[var(--attendance-soft)] px-3.5 py-2.5 text-xs text-[var(--ink)]"
    >
      <div className="flex min-w-0 items-start gap-2">
        {offlineNotice ? (
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-[var(--hallpass-ink)]" />
        ) : (
          <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 text-[var(--attendance)]" />
        )}
        <div className="min-w-0">
          <p className="font-semibold text-[var(--attendance-strong)]">
            Update ready — tap when online
          </p>
          {offlineNotice && (
            <p className="text-[var(--hallpass-ink)]">
              Currently offline. Reconnect to Wi-Fi or cellular, then tap Update.
            </p>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            void handleUpdateTap();
          }}
          disabled={isUpdating}
          className="inline-flex items-center gap-1 rounded-lg bg-[var(--attendance)] px-3 text-xs font-semibold text-white hover:bg-[var(--attendance-strong)] disabled:opacity-60"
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
          className="inline-flex shrink-0 items-center justify-center rounded-lg px-2 text-[var(--ink-muted)] hover:bg-black/5"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
