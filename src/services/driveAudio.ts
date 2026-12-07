/**
 * Sound + platform glue for Drive Mode: earcons, wake lock, MediaSession and the
 * optional Android bridge (foreground service, audio focus, Bluetooth noisy).
 */

export type DriveEarcon = 'prompt' | 'ok' | 'retry' | 'miss';

let audioContext: AudioContext | null = null;
let wakeLock: any = null;

function context(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioContext) audioContext = new Ctor();
  return audioContext;
}

/** Distinct tones so the driver knows the result without looking at the screen. */
export function playDriveEarcon(kind: DriveEarcon): void {
  const ctx = context();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.type = 'sine';
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.18, now + 0.02);

  if (kind === 'prompt') {
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.setValueAtTime(880, now + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
    osc.stop(now + 0.14);
  } else if (kind === 'ok') {
    osc.frequency.setValueAtTime(523.25, now);
    osc.frequency.setValueAtTime(783.99, now + 0.09);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    osc.stop(now + 0.2);
  } else if (kind === 'retry') {
    osc.frequency.setValueAtTime(440, now);
    osc.frequency.setValueAtTime(330, now + 0.1);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
    osc.stop(now + 0.22);
  } else {
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.setValueAtTime(196, now + 0.13);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
    osc.stop(now + 0.28);
  }
  osc.start(now);
}

export async function acquireWakeLock(): Promise<void> {
  try {
    const api = (navigator as any).wakeLock;
    if (!api?.request || wakeLock) return;
    wakeLock = await api.request('screen');
    wakeLock.addEventListener?.('release', () => {
      wakeLock = null;
    });
  } catch {
    wakeLock = null;
  }
}

export function releaseWakeLock(): void {
  try {
    wakeLock?.release?.();
  } catch {}
  wakeLock = null;
}

export function setMediaSession(state: { title: string; artist?: string; position?: number; duration?: number }): void {
  try {
    const session = (navigator as any).mediaSession;
    if (!session || typeof MediaMetadata === 'undefined') return;
    session.metadata = new MediaMetadata({
      title: state.title,
      artist: state.artist || 'SpeakFlow',
      album: 'Tryb Samochodowy'
    });
  } catch {}
}

export type DriveMediaAction = 'next' | 'previous' | 'pause' | 'play';

export function registerMediaHandlers(handlers: Partial<Record<DriveMediaAction, () => void>>): () => void {
  const session = (navigator as any).mediaSession;
  if (!session?.setActionHandler) return () => {};
  const map: Record<DriveMediaAction, string> = {
    next: 'nexttrack',
    previous: 'previoustrack',
    pause: 'pause',
    play: 'play'
  };
  const cleanups: Array<() => void> = [];
  (Object.keys(map) as DriveMediaAction[]).forEach(action => {
    const handler = handlers[action];
    if (!handler) return;
    try {
      session.setActionHandler(map[action], handler);
      cleanups.push(() => session.setActionHandler(map[action], null));
    } catch {}
  });
  return () => cleanups.forEach(fn => fn());
}

interface AndroidDriveBridge {
  startForeground?: () => void;
  stopForeground?: () => void;
  requestDuck?: (duck: boolean) => void;
}

function bridge(): AndroidDriveBridge | undefined {
  return typeof window !== 'undefined' ? (window as any).SpeakFlowDrive : undefined;
}

export function startDriveForeground(): void {
  try {
    bridge()?.startForeground?.();
  } catch {}
}

export function stopDriveForeground(): void {
  try {
    bridge()?.stopForeground?.();
  } catch {}
}

/** Called once; the native side pushes `{type:'pause'|'resume'|'noisy'}` events. */
export function initDriveAndroidBridge(handlers: {
  onPause: (reason: 'call' | 'noisy') => void;
  onResume: () => void;
}): () => void {
  if (typeof window === 'undefined') return () => {};
  (window as any).__onSpeakFlowDriveEvent = (payload: string) => {
    try {
      const event = JSON.parse(payload);
      if (event?.type === 'pause') handlers.onPause(event.reason === 'noisy' ? 'noisy' : 'call');
      if (event?.type === 'resume') handlers.onResume();
    } catch {}
  };
  return () => {
    delete (window as any).__onSpeakFlowDriveEvent;
  };
}
