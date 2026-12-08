export type ScanToneKind = 'logged' | 'warning' | 'error';

let sharedAudioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
    sharedAudioContext = new AudioCtx();
  }
  return sharedAudioContext;
}

/** Unlock / resume Web Audio inside a user gesture handler on iOS Safari. */
export function unlockScanAudio(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
}

function scheduleBeep(
  ctx: AudioContext,
  startOffsetSec: number,
  durationSec: number,
  frequencyHz: number,
  type: OscillatorType,
  peakGain: number,
): void {
  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(frequencyHz, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(peakGain, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationSec + 0.02);
}

/** Play a synthesized chime or buzz for scan feedback unless muted. */
export function playScanTone(kind: ScanToneKind, muted: boolean): void {
  if (muted) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }

  if (kind === 'logged') {
    scheduleBeep(ctx, 0, 0.09, 880, 'sine', 0.14);
    scheduleBeep(ctx, 0.075, 0.13, 1174.66, 'sine', 0.15);
    return;
  }

  if (kind === 'warning') {
    scheduleBeep(ctx, 0, 0.09, 587.33, 'triangle', 0.12);
    scheduleBeep(ctx, 0.095, 0.11, 493.88, 'triangle', 0.11);
    return;
  }

  scheduleBeep(ctx, 0, 0.1, 220, 'sawtooth', 0.07);
  scheduleBeep(ctx, 0.11, 0.12, 185, 'sawtooth', 0.07);
}
