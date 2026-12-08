export interface StorageStatus {
  supported: boolean;
  persisted: boolean;
  estimate: StorageEstimate | null;
}

interface StandaloneNavigator extends Navigator {
  standalone?: boolean;
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) {
    return false;
  }
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function getStorageStatus(): Promise<StorageStatus> {
  if (typeof navigator === 'undefined' || !navigator.storage) {
    return { supported: false, persisted: false, estimate: null };
  }

  const persisted =
    typeof navigator.storage.persisted === 'function'
      ? await navigator.storage.persisted().catch(() => false)
      : false;
  const estimate =
    typeof navigator.storage.estimate === 'function'
      ? await navigator.storage.estimate().catch(() => null)
      : null;

  return {
    supported: true,
    persisted,
    estimate,
  };
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  const standaloneMedia =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const safariStandalone =
    (window.navigator as StandaloneNavigator).standalone === true;
  return standaloneMedia || safariStandalone;
}
