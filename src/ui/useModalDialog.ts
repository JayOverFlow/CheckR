import { useEffect, useRef, type RefObject } from 'react';

export interface ModalDialogLike {
  open: boolean;
  showModal(): void;
  close(): void;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  hasAttribute(name: string): boolean;
  style: {
    removeProperty(name: string): string;
  };
  getAnimations?(options?: { subtree?: boolean }): Array<{ finished: Promise<unknown> }>;
}

let cachedTopLayerExitSupport: boolean | null = null;

function canTransitionDisplay(): boolean {
  if (typeof document === 'undefined') return false;
  const root = document.body ?? document.documentElement;
  if (!root) return false;

  const probe = document.createElement('div');
  probe.style.position = 'fixed';
  probe.style.visibility = 'hidden';
  probe.style.pointerEvents = 'none';
  probe.style.display = 'block';
  probe.style.transitionProperty = 'display';
  probe.style.transitionDuration = '100ms';
  probe.style.transitionBehavior = 'allow-discrete';
  root.appendChild(probe);

  try {
    void getComputedStyle(probe).display;
    probe.style.display = 'none';
    return getComputedStyle(probe).display === 'block';
  } finally {
    probe.remove();
  }
}

export function supportsTopLayerExit(): boolean {
  if (cachedTopLayerExitSupport !== null) {
    return cachedTopLayerExitSupport;
  }
  if (typeof window === 'undefined') {
    cachedTopLayerExitSupport = false;
    return false;
  }
  cachedTopLayerExitSupport =
    Boolean(window.CSS?.supports?.('overlay', 'auto')) &&
    canTransitionDisplay();
  return cachedTopLayerExitSupport;
}

export function syncDialogOpenState(
  dialog: ModalDialogLike,
  open: boolean,
  closeTokenRef: { current: number },
  checkTopLayerExit: () => boolean = supportsTopLayerExit,
): void {
  if (open) {
    closeTokenRef.current += 1;
    dialog.removeAttribute('data-closing');
    dialog.style.removeProperty('--sheet-drag-y');
    if (!dialog.open) {
      dialog.showModal();
    }
    return;
  }

  if (!dialog.open) return;

  if (checkTopLayerExit()) {
    dialog.close();
    return;
  }

  closeTokenRef.current += 1;
  const token = closeTokenRef.current;
  dialog.setAttribute('data-closing', '');

  const animations = dialog.getAnimations?.({ subtree: true }) ?? [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, 320);
  });

  void Promise.race([
    Promise.allSettled(animations.map((a) => a.finished)),
    timeoutPromise,
  ]).then(() => {
    if (timer !== undefined) clearTimeout(timer);
    if (closeTokenRef.current !== token || !dialog.hasAttribute('data-closing')) {
      return;
    }
    dialog.removeAttribute('data-closing');
    dialog.style.removeProperty('--sheet-drag-y');
    if (dialog.open) {
      dialog.close();
    }
  });
}

export function useModalDialog(
  dialogRef: RefObject<HTMLDialogElement | null>,
  open: boolean,
  onClose: () => void,
  lightDismiss = true,
) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const closeTokenRef = useRef(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    syncDialogOpenState(dialog, open, closeTokenRef);
  }, [dialogRef, open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !lightDismiss || 'closedBy' in HTMLDialogElement.prototype) {
      return;
    }

    const isOutside = (e: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      if (dialog.hasAttribute('data-closing')) {
        pressedOutside = false;
        return;
      }
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (dialog.hasAttribute('data-closing')) {
        pressedOutside = false;
        return;
      }
      if (pressedOutside && isOutside(e)) {
        onCloseRef.current();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, [dialogRef, lightDismiss]);
}
