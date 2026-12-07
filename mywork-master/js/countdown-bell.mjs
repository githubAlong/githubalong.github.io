import { DEFAULT_COUNTDOWN_BELL, normalizeBellCount } from './exam-countdown-policy.mjs';

const BELLS = {
  clear: { notes: [659.25, 880, 659.25], type: 'sine', spacing: 0.22, length: 0.42, volume: 0.23 },
  chime: { notes: [523.25, 659.25, 783.99, 1046.5], type: 'sine', spacing: 0.27, length: 0.58, volume: 0.14 },
  double: { notes: [784, 784], type: 'triangle', spacing: 0.32, length: 0.21, volume: 0.17 },
  class: { notes: [587.33, 698.46, 587.33, 698.46, 587.33], type: 'triangle', spacing: 0.15, length: 0.25, volume: 0.16 },
};

let context;
let playback = 0;
const playing = new Set();

export async function enableCountdownBell() {
  try {
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Audio) return false;
    if (!context || context.state === 'closed') context = new Audio();
    if (context.state !== 'running') await context.resume();
    return context.state === 'running';
  } catch {
    return false;
  }
}

function stopTones() {
  for (const oscillator of playing) {
    try { oscillator.stop(); } catch {}
  }
  playing.clear();
}

export function stopCountdownBell() {
  playback += 1;
  stopTones();
}

export async function playCountdownBell(id, repeats = 1) {
  const request = ++playback;
  if (!await enableCountdownBell() || request !== playback) return false;
  const bell = Object.hasOwn(BELLS, id) ? BELLS[id] : BELLS[DEFAULT_COUNTDOWN_BELL];
  try {
    const now = context.currentTime;
    stopTones();
    const count = normalizeBellCount(repeats);
    const length = (bell.notes.length - 1) * bell.spacing + bell.length;
    const interval = length + 0.38;
    const notes = Array.from({ length: count }, (_, repeat) => bell.notes.map((frequency, index) =>
      ({ frequency, start: now + repeat * interval + index * bell.spacing }))).flat();
    notes.forEach(({ frequency, start }) => {
      const end = start + bell.length;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = bell.type;
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(bell.volume, start + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.001, end);
      oscillator.connect(gain);
      gain.connect(context.destination);
      playing.add(oscillator);
      oscillator.onended = () => {
        playing.delete(oscillator);
        oscillator.disconnect();
        gain.disconnect();
      };
      oscillator.start(start);
      oscillator.stop(end);
    });
    return length + (count - 1) * interval;
  } catch {
    return false;
  }
}
