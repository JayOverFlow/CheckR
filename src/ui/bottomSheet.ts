import type { PointerEvent, RefObject } from 'react';

function isOutsideDialogRect(
  dialog: HTMLDialogElement,
  clientX: number,
  clientY: number,
): boolean {
  const rect = dialog.getBoundingClientRect();
  return (
    clientX < rect.left ||
    clientX > rect.right ||
    clientY < rect.top ||
    clientY > rect.bottom
  );
}

/**
 * Returns `<dialog>` props for `closedby="any"` plus a Safari outside-rect
 * pointerdown/pointerup fallback when `HTMLDialogElement.prototype.closedBy`
 * is unsupported.
 */
export function getBottomSheetProps(
  dialogRef: RefObject<HTMLDialogElement | null>,
  pointerDownOutsideRef: RefObject<boolean>,
  onClose: () => void,
) {
  const supportsClosedBy =
    typeof HTMLDialogElement !== 'undefined' &&
    'closedBy' in HTMLDialogElement.prototype;

  return {
    closedby: 'any' as const,
    onClose,
    onCancel: (e: { preventDefault: () => void }) => {
      e.preventDefault();
      onClose();
    },
    onPointerDown: (e: PointerEvent<HTMLDialogElement>) => {
      const dialog = dialogRef.current;
      if (dialog && !supportsClosedBy && e.target === dialog) {
        pointerDownOutsideRef.current = isOutsideDialogRect(
          dialog,
          e.clientX,
          e.clientY,
        );
      } else {
        pointerDownOutsideRef.current = false;
      }
    },
    onPointerUp: (e: PointerEvent<HTMLDialogElement>) => {
      const dialog = dialogRef.current;
      if (
        dialog &&
        !supportsClosedBy &&
        pointerDownOutsideRef.current &&
        e.target === dialog &&
        isOutsideDialogRect(dialog, e.clientX, e.clientY)
      ) {
        onClose();
      }
      pointerDownOutsideRef.current = false;
    },
  };
}
