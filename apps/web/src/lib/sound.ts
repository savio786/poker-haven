/**
 * Table sounds made with Web Audio: no audio files to download or license.
 * Browsers only allow sound after the first click/tap, so the context starts lazily.
 */
export type SoundName = 'deal' | 'chip' | 'check' | 'fold' | 'flip' | 'turn' | 'win';

let ctx: AudioContext | null = null;
let enabled = (() => {
  try {
    return localStorage.getItem('ph_sound') !== 'off';
  } catch {
    return true;
  }
})();

export const soundEnabled = () => enabled;
export function setSoundEnabled(on: boolean) {
  enabled = on;
  try {
    localStorage.setItem('ph_sound', on ? 'on' : 'off');
  } catch {
    /* ignore */
  }
  if (on) audio();
}

function audio(): AudioContext | null {
  if (typeof window === 'undefined' || !('AudioContext' in window)) return null;
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

function tone(a: AudioContext, freq: number, start: number, dur: number, type: OscillatorType, gain: number) {
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, start);
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(gain, start + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  o.connect(g).connect(a.destination);
  o.start(start);
  o.stop(start + dur + 0.02);
}

function noise(a: AudioContext, start: number, dur: number, freq: number, gain: number) {
  const len = Math.floor(a.sampleRate * dur);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = a.createBufferSource();
  src.buffer = buf;
  const f = a.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = freq;
  const g = a.createGain();
  g.gain.value = gain;
  src.connect(f).connect(g).connect(a.destination);
  src.start(start);
}

export function play(name: SoundName) {
  if (!enabled) return;
  const a = audio();
  if (!a || a.state !== 'running') return;
  const t = a.currentTime;
  switch (name) {
    case 'deal':
      noise(a, t, 0.08, 3200, 0.35);
      break;
    case 'flip':
      noise(a, t, 0.06, 2400, 0.3);
      noise(a, t + 0.07, 0.06, 2600, 0.25);
      break;
    case 'chip':
      tone(a, 2400, t, 0.05, 'triangle', 0.12);
      tone(a, 3100, t + 0.045, 0.06, 'triangle', 0.1);
      break;
    case 'check':
      tone(a, 180, t, 0.09, 'sine', 0.35);
      tone(a, 170, t + 0.11, 0.09, 'sine', 0.3);
      break;
    case 'fold':
      noise(a, t, 0.18, 900, 0.18);
      break;
    case 'turn':
      tone(a, 880, t, 0.18, 'sine', 0.18);
      tone(a, 1320, t + 0.16, 0.25, 'sine', 0.16);
      break;
    case 'win':
      [523, 659, 784, 1047].forEach((f, i) => tone(a, f, t + i * 0.09, 0.25, 'triangle', 0.14));
      break;
  }
}

/** Call from any click handler so later sounds are allowed to play. */
export function unlockAudio() {
  if (enabled) audio();
}
