import {
  BarcodeDetector,
  prepareZXingModule,
} from 'barcode-detector/ponyfill';
import type { PreferredCamera } from '../db/types.ts';

const DECODE_INTERVAL_MS = 120;
const RECOVERY_REATTACH_DELAY_MS = 100;

let zxingPrepared = false;
let detectorInstance: BarcodeDetector | null = null;

/**
 * Configure zxing-wasm/reader to load its .wasm binary strictly from local
 * `/wasm/zxing_reader.wasm` (zero CDN requests) and return a QR detector.
 */
export function getQrBarcodeDetector(): BarcodeDetector {
  if (!zxingPrepared) {
    prepareZXingModule({
      overrides: {
        locateFile: (path: string, prefix: string) =>
          path.endsWith('.wasm') ? `/wasm/${path}` : prefix + path,
      },
    });
    zxingPrepared = true;
  }
  if (!detectorInstance) {
    detectorInstance = new BarcodeDetector({ formats: ['qr_code'] });
  }
  return detectorInstance;
}

export interface CameraStreamOptions {
  videoEl: HTMLVideoElement;
  facingMode: PreferredCamera;
  onQrDetected: (rawValue: string) => void;
  onCameraError?: (message: string) => void;
  onCameraPaused?: (reason: 'hidden' | 'ended') => void;
}

export interface CameraController {
  start: (facingMode?: PreferredCamera) => Promise<boolean>;
  pause: () => void;
  dispose: () => void;
  isLive: () => boolean;
}

function getCameraErrorMessage(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
      return 'Camera permission was denied. In iOS Settings → Safari → Camera, set Camera to Allow and tap Resume Camera.';
    }
    if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') {
      return 'No camera was found on this device. Use Manual entry below.';
    }
    if (error.name === 'NotReadableError' || error.name === 'TrackStartError') {
      return 'Camera is currently in use by another app. Close it and tap Resume Camera.';
    }
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return 'Unable to access the camera. Tap Resume Camera or use Manual entry.';
}

export function createCameraController(
  options: CameraStreamOptions,
): CameraController {
  let activeFacingMode: PreferredCamera = options.facingMode;
  let stream: MediaStream | null = null;
  let wakeLock: WakeLockSentinel | null = null;
  let rafId: number | null = null;
  let lastDecodeMs = 0;
  let decoding = false;
  let recovering = false;
  let paused = true;
  let disposed = false;
  let offscreenCanvas: HTMLCanvasElement | null = null;
  let activeTrackCleanup: (() => void) | null = null;

  async function acquireWakeLock() {
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    if (wakeLock && !wakeLock.released) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
    } catch {
      // Wake Lock may be unavailable in Low Power Mode or unsupported browsers.
    }
  }

  async function releaseWakeLock() {
    if (!wakeLock) return;
    const current = wakeLock;
    wakeLock = null;
    try {
      await current.release();
    } catch {
      // Ignore already-released sentinel errors.
    }
  }

  function stopDecodeLoop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function stopStream() {
    if (activeTrackCleanup) {
      activeTrackCleanup();
      activeTrackCleanup = null;
    }
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
      stream = null;
    }
    options.videoEl.srcObject = null;
  }

  async function detectFrame(): Promise<void> {
    const video = options.videoEl;
    if (
      paused ||
      disposed ||
      recovering ||
      video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
      video.videoWidth === 0 ||
      video.videoHeight === 0
    ) {
      return;
    }

    const detector = getQrBarcodeDetector();
    let barcodes: Array<{ rawValue: string }> = [];

    try {
      barcodes = await detector.detect(video);
    } catch {
      // Fallback via unmirrored offscreen canvas if direct video detection fails.
      if (!offscreenCanvas) {
        offscreenCanvas = document.createElement('canvas');
      }
      offscreenCanvas.width = video.videoWidth;
      offscreenCanvas.height = video.videoHeight;
      const ctx = offscreenCanvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(video, 0, 0, video.videoWidth, video.videoHeight);
        barcodes = await detector.detect(offscreenCanvas);
      }
    }

    if (paused || disposed) return;
    for (const code of barcodes) {
      if (code.rawValue) {
        options.onQrDetected(code.rawValue);
        break;
      }
    }
  }

  function scheduleDecodeLoop() {
    stopDecodeLoop();
    const tick = (now: number) => {
      if (paused || disposed) return;
      if (!decoding && now - lastDecodeMs >= DECODE_INTERVAL_MS) {
        lastDecodeMs = now;
        decoding = true;
        void detectFrame()
          .catch(() => {
            // Swallow transient per-frame decode errors so the loop continues.
          })
          .finally(() => {
            decoding = false;
          });
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  async function recoverStream() {
    if (disposed || paused || recovering) return;
    recovering = true;
    try {
      if (!stream) {
        await start(activeFacingMode);
        return;
      }
      const [track] = stream.getVideoTracks();
      if (!track || track.readyState === 'ended') {
        await start(activeFacingMode);
        return;
      }
      // iOS Safari black/frozen frame recovery after lock/app switch.
      options.videoEl.srcObject = null;
      await new Promise((resolve) =>
        window.setTimeout(resolve, RECOVERY_REATTACH_DELAY_MS),
      );
      if (disposed || paused) return;
      options.videoEl.srcObject = stream;
      await options.videoEl.play().catch(() => {});
      await acquireWakeLock();
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        scheduleDecodeLoop();
      }
    } finally {
      recovering = false;
    }
  }

  function bindTrackListeners(currentStream: MediaStream) {
    if (activeTrackCleanup) {
      activeTrackCleanup();
      activeTrackCleanup = null;
    }
    const [track] = currentStream.getVideoTracks();
    if (!track) return;

    const handleUnmute = () => {
      if (!paused && !disposed) {
        void recoverStream();
      }
    };
    const handleEnded = () => {
      if (!paused && !disposed) {
        pause();
        options.onCameraPaused?.('ended');
      }
    };

    track.addEventListener('unmute', handleUnmute);
    track.addEventListener('ended', handleEnded);
    activeTrackCleanup = () => {
      track.removeEventListener('unmute', handleUnmute);
      track.removeEventListener('ended', handleEnded);
    };
  }

  const handleVisibilityChange = () => {
    if (disposed) return;
    if (document.visibilityState === 'hidden') {
      stopDecodeLoop();
      void releaseWakeLock();
      return;
    }
    if (document.visibilityState === 'visible' && !paused) {
      void recoverStream();
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  async function start(facingMode?: PreferredCamera): Promise<boolean> {
    if (disposed) return false;
    if (facingMode) {
      activeFacingMode = facingMode;
    }

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      paused = true;
      options.onCameraError?.(
        'Camera capture requires HTTPS and a supported browser. Use Manual entry below.',
      );
      return false;
    }

    // Pre-configure local WASM path before first frame decode.
    getQrBarcodeDetector();
    stopDecodeLoop();
    stopStream();

    try {
      const acquired = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: activeFacingMode,
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      });

      if (disposed) {
        for (const track of acquired.getTracks()) track.stop();
        return false;
      }

      stream = acquired;
      paused = false;
      bindTrackListeners(acquired);

      options.videoEl.srcObject = acquired;
      await options.videoEl.play().catch(() => {});
      await acquireWakeLock();
      scheduleDecodeLoop();
      return true;
    } catch (error) {
      paused = true;
      stopStream();
      await releaseWakeLock();
      options.onCameraError?.(getCameraErrorMessage(error));
      return false;
    }
  }

  function pause() {
    paused = true;
    stopDecodeLoop();
    stopStream();
    void releaseWakeLock();
  }

  function dispose() {
    disposed = true;
    pause();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  }

  return {
    start,
    pause,
    dispose,
    isLive: () => !paused && stream !== null,
  };
}
