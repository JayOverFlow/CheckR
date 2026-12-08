/**
 * Guard Service Worker activation and page reload so standalone iOS Safari
 * never calls window.location.reload() while offline (prevents blank-screen freeze).
 */
export async function applySafePwaUpdate(
  isOnline: boolean,
  updateServiceWorker: (reloadPage?: boolean) => Promise<void>,
): Promise<'offline' | 'updating'> {
  if (!isOnline) {
    return 'offline';
  }
  await updateServiceWorker(true);
  return 'updating';
}

export function reloadIfOnline(isOnline: boolean, reload: () => void): boolean {
  if (!isOnline) {
    return false;
  }
  reload();
  return true;
}
