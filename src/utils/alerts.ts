import type { SignalAlertEvent } from '../types.ts';

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume();
  }
  return audioCtx;
}

/**
 * Plays a distinct, subtle non-intrusive Web Audio chime for operational signals.
 */
export function playSignalSound(kind: 'opportunity' | 'entry_call' | 'entry_put' | 'exit'): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const playTone = (freq: number, startOffset: number, duration: number, gainPeak = 0.08) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now + startOffset);
    gain.gain.setValueAtTime(0.0001, now + startOffset);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + startOffset + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + startOffset);
    osc.stop(now + startOffset + duration + 0.02);
  };

  if (kind === 'entry_call') {
    playTone(523.25, 0, 0.16, 0.09); // C5
    playTone(659.25, 0.12, 0.22, 0.1); // E5
  } else if (kind === 'entry_put') {
    playTone(523.25, 0, 0.16, 0.09); // C5
    playTone(392.0, 0.12, 0.24, 0.1); // G4
  } else if (kind === 'opportunity') {
    playTone(440.0, 0, 0.14, 0.06); // A4
  } else {
    playTone(587.33, 0, 0.12, 0.06); // D5
    playTone(440.0, 0.1, 0.18, 0.06); // A4
  }
}

export function isBrowserNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isBrowserNotificationSupported()) return 'unsupported';
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!isBrowserNotificationSupported()) return 'unsupported';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function showBrowserSignalNotification(event: SignalAlertEvent): void {
  if (!isBrowserNotificationSupported() || Notification.permission !== 'granted') return;

  const s = event.signal;
  let title = '';
  let body = '';

  if (event.kind === 'opportunity') {
    title = `Oportunidade em breve · ${s.assetSymbol}`;
    body = `${s.direction} (${s.direction === 'CALL' ? 'COMPRA' : 'VENDA'}) às ${s.entryTime} · Padrão histórico 3/3`;
  } else if (event.kind === 'entry') {
    title = `ENTRADA ${s.direction} · ${s.assetSymbol}`;
    body = `${s.direction === 'CALL' ? 'COMPRA' : 'VENDA'} · Entrada ${s.entryTime} / Saída ${s.exitTime} (3/3 semanas)`;
  } else if (event.kind === 'exit') {
    title = `SAÍDA · ${s.assetSymbol}`;
    body = `Encerrar operação ${s.direction} · Entrada ${s.entryTime} → Saída ${s.exitTime}`;
  } else {
    return;
  }

  try {
    new Notification(title, {
      body,
      tag: `${event.kind}-${s.id}`,
      silent: true, // Sound is handled separately by user toggle
    });
  } catch {
    // Ignore notification restrictions in embedded iframes
  }
}
