export type ExportDeliveryOutcome = 'shared' | 'downloaded' | 'cancelled';

export async function shareOrDownloadFile(
  filename: string,
  content: string | Blob,
  mimeType: string,
): Promise<ExportDeliveryOutcome> {
  const blob =
    content instanceof Blob ? content : new Blob([content], { type: mimeType });

  if (
    typeof File !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function'
  ) {
    const file = new File([blob], filename, { type: mimeType });
    const shareData: ShareData = { files: [file], title: filename };
    const canShare =
      typeof navigator.canShare === 'function'
        ? navigator.canShare(shareData)
        : false;

    if (canShare) {
      try {
        await navigator.share(shareData);
        return 'shared';
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return 'cancelled';
        }
        // Fall through to <a download> on non-user-cancel share errors.
      }
    }
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded';
}
