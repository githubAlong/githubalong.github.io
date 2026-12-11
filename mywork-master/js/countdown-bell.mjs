import { DEFAULT_COUNTDOWN_BELL, normalizeBellCount, normalizeBellId } from './exam-countdown-policy.mjs';

/* 12 种车站候车大厅 / 机场广播 / 高考标准化考点广播音
   采用 FM 钟琴金属击弦包络 + 1.55 秒候车厅混响脉冲（ConvolverNode）+ 广播喇叭频段柔化
   另加 1 种喜庆民乐风的「好运来」前奏（五声音阶上行动机，原创合成，非原曲录音） */
export const PA_BELL_SPECS = Object.freeze({
  hsr_dingdong: {
    kind: 'fm',
    notes: [
      { t: 0.00, f: 783.99, d: 1.25, modRatio: 2.0, modIdx: 1.15 },
      { t: 0.56, f: 659.25, d: 1.65, modRatio: 2.0, modIdx: 1.05 },
    ],
  },
  station_triad: {
    kind: 'fm',
    notes: [
      { t: 0.00, f: 523.25, d: 1.10, modRatio: 2.0, modIdx: 1.10 },
      { t: 0.42, f: 659.25, d: 1.15, modRatio: 2.0, modIdx: 1.10 },
      { t: 0.84, f: 783.99, d: 1.65, modRatio: 2.0, modIdx: 1.00 },
    ],
  },
  gaokao_chime4_up: {
    kind: 'fm',
    notes: [
      { t: 0.00, f: 523.25, d: 1.00, modRatio: 2.0, modIdx: 1.15 },
      { t: 0.36, f: 659.25, d: 1.00, modRatio: 2.0, modIdx: 1.15 },
      { t: 0.72, f: 783.99, d: 1.05, modRatio: 2.0, modIdx: 1.10 },
      { t: 1.08, f: 1046.50, d: 1.65, modRatio: 2.0, modIdx: 0.95 },
    ],
  },
  airport_pa4: {
    kind: 'fm',
    notes: [
      { t: 0.00, f: 392.00, d: 1.15, modRatio: 2.0, modIdx: 1.00 },
      { t: 0.40, f: 587.33, d: 1.15, modRatio: 2.0, modIdx: 1.00 },
      { t: 0.80, f: 659.25, d: 1.15, modRatio: 2.0, modIdx: 0.95 },
      { t: 1.20, f: 493.88, d: 1.70, modRatio: 2.0, modIdx: 0.90 },
    ],
  },
  crh_cabin: {
    kind: 'fm',
    notes: [
      { t: 0.00, f: 440.00, d: 0.95, modRatio: 2.0, modIdx: 0.85 },
      { t: 0.32, f: 554.37, d: 0.95, modRatio: 2.0, modIdx: 0.85 },
      { t: 0.64, f: 659.25, d: 1.00, modRatio: 2.0, modIdx: 0.85 },
      { t: 0.96, f: 880.00, d: 1.55, modRatio: 2.0, modIdx: 0.80 },
    ],
  },
  metro_platform: {
    kind: 'fm',
    notes: [
      { t: 0.00, f: 698.46, d: 1.05, modRatio: 3.0, modIdx: 0.95 },
      { t: 0.46, f: 523.25, d: 1.55, modRatio: 2.0, modIdx: 1.05 },
    ],
  },
  gaokao_chime4_down: {
    kind: 'fm',
    notes: [
      { t: 0.00, f: 1046.50, d: 0.95, modRatio: 2.0, modIdx: 0.95 },
      { t: 0.36, f: 783.99, d: 0.95, modRatio: 2.0, modIdx: 1.00 },
      { t: 0.72, f: 659.25, d: 1.00, modRatio: 2.0, modIdx: 1.05 },
      { t: 1.08, f: 523.25, d: 1.65, modRatio: 2.0, modIdx: 1.10 },
    ],
  },
  pa_westminster: {
    kind: 'fm',
    notes: [
      { t: 0.00, f: 415.30, d: 1.15, modRatio: 2.76, modIdx: 1.00 },
      { t: 0.50, f: 523.25, d: 1.15, modRatio: 2.76, modIdx: 0.95 },
      { t: 1.00, f: 466.16, d: 1.15, modRatio: 2.76, modIdx: 0.95 },
      { t: 1.50, f: 311.13, d: 1.75, modRatio: 2.76, modIdx: 1.10 },
    ],
  },
  gaokao_start_signal: {
    kind: 'signal',
    tones: [{ t: 0.00, f: 784.00, d: 2.20 }],
  },
  gaokao_warn_double: {
    kind: 'signal',
    tones: [
      { t: 0.00, f: 784.00, d: 0.75 },
      { t: 1.05, f: 784.00, d: 0.95 },
    ],
  },
  gaokao_end_signal: {
    kind: 'signal',
    tones: [
      { t: 0.00, f: 784.00, d: 0.42 },
      { t: 0.62, f: 784.00, d: 0.42 },
      { t: 1.24, f: 784.00, d: 1.65 },
    ],
  },
  cnr_time_pips: {
    kind: 'signal',
    tones: [
      { t: 0.00, f: 523.25, d: 0.16 },
      { t: 0.55, f: 523.25, d: 0.16 },
      { t: 1.10, f: 523.25, d: 0.16 },
      { t: 1.65, f: 1046.50, d: 0.85 },
    ],
  },
  /* 好运来：喜庆民乐风。五声音阶快速上行 → 回落 → 高八度长音收尾，
     用 FM 钟琴弹，明亮锣鼓气，适合开考/开场的喜气场合。
     说明：浏览器内置铃声是实时合成的，不放原曲录音；想要原曲请用「导入铃声」上传自己的音频。 */
  haoyunlai: {
    kind: 'fm',
    notes: [
      { t: 0.00, f: 587.33, d: 0.40, modRatio: 2.0, modIdx: 1.05 },
      { t: 0.38, f: 659.25, d: 0.40, modRatio: 2.0, modIdx: 1.05 },
      { t: 0.76, f: 783.99, d: 0.44, modRatio: 2.0, modIdx: 1.10 },
      { t: 1.14, f: 880.00, d: 0.42, modRatio: 2.0, modIdx: 1.10 },
      { t: 1.54, f: 783.99, d: 0.38, modRatio: 2.0, modIdx: 1.05 },
      { t: 1.90, f: 987.77, d: 0.44, modRatio: 2.0, modIdx: 1.15 },
      { t: 2.32, f: 1174.66, d: 1.55, modRatio: 2.0, modIdx: 1.00 },
    ],
  },
});

let context;
let dryBus;
let wetBus;
let playback = 0;
let sequenceTimer;
let customAudioElement = null;
const playing = new Set();

function buildHallImpulse(audioCtx) {
  const rate = audioCtx.sampleRate;
  const len = Math.floor(rate * 1.55);
  const buffer = audioCtx.createBuffer(2, len, rate);
  const preDelay = Math.floor(rate * 0.018);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = preDelay; i < len; i++) {
      const progress = (i - preDelay) / (len - preDelay);
      const env = Math.pow(1 - progress, 3.1);
      const white = (i * 9301 + 49297 + ch * 233) % 233280 / 116640 - 1;
      const jitter = Math.random() * 2 - 1;
      lp = lp * 0.72 + (white * 0.3 + jitter * 0.7) * 0.28;
      data[i] = lp * env * 0.55;
    }
  }
  return buffer;
}

function ensureAudioGraph() {
  if (!context || context.state === 'closed') {
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Audio) return false;
    context = new Audio();
    dryBus = null;
    wetBus = null;
  }
  if (!dryBus || !wetBus) {
    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -12;
    compressor.ratio.value = 3.5;

    const lowpass = context.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 4600;

    const highpass = context.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 150;

    dryBus = context.createGain();
    dryBus.gain.value = 0.82;

    const convolver = context.createConvolver();
    convolver.buffer = buildHallImpulse(context);
    wetBus = context.createGain();
    wetBus.gain.value = 0.36;

    dryBus.connect(highpass);
    wetBus.connect(convolver);
    convolver.connect(highpass);
    highpass.connect(lowpass);
    lowpass.connect(compressor);
    compressor.connect(context.destination);
  }
  return true;
}

export async function enableCountdownBell() {
  try {
    if (!ensureAudioGraph()) return false;
    if (context.state !== 'running') await context.resume();
    return context.state === 'running';
  } catch {
    return false;
  }
}

function stopTones() {
  clearTimeout(sequenceTimer);
  for (const node of playing) {
    try { node.stop(); } catch {}
  }
  playing.clear();
  if (customAudioElement) {
    try {
      customAudioElement.pause();
      customAudioElement.currentTime = 0;
    } catch {}
    customAudioElement = null;
  }
}

export function stopCountdownBell() {
  playback += 1;
  stopTones();
  try { globalThis.speechSynthesis?.cancel(); } catch {}
}

function scheduleFMNote(start, freq, dur, modRatio, modIdx) {
  const end = start + dur;
  const carrier = context.createOscillator();
  const octave = context.createOscillator();
  const mod = context.createOscillator();
  const modGain = context.createGain();
  const amp = context.createGain();
  const octaveGain = context.createGain();

  carrier.type = 'sine';
  carrier.frequency.setValueAtTime(freq, start);

  octave.type = 'sine';
  octave.frequency.setValueAtTime(freq * 2, start);
  octaveGain.gain.setValueAtTime(0.055, start);
  octaveGain.gain.exponentialRampToValueAtTime(0.0001, start + dur * 0.55);

  mod.type = 'sine';
  mod.frequency.setValueAtTime(freq * modRatio, start);
  modGain.gain.setValueAtTime(freq * modIdx, start);
  modGain.gain.exponentialRampToValueAtTime(Math.max(1, freq * 0.04), start + 0.18);

  amp.gain.setValueAtTime(0.0001, start);
  amp.gain.linearRampToValueAtTime(0.30, start + 0.008);
  amp.gain.setValueAtTime(0.27, start + 0.035);
  amp.gain.exponentialRampToValueAtTime(0.0001, end);

  mod.connect(modGain);
  modGain.connect(carrier.frequency);
  carrier.connect(amp);
  octave.connect(octaveGain);
  octaveGain.connect(amp);
  amp.connect(dryBus);
  amp.connect(wetBus);

  [carrier, octave, mod].forEach(node => {
    playing.add(node);
    node.onended = () => {
      playing.delete(node);
      try { node.disconnect(); } catch {}
    };
    node.start(start);
    node.stop(end + 0.03);
  });
}

function scheduleSignalTone(start, freq, dur) {
  const end = start + dur;
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(1750, start);
  filter.connect(dryBus);
  filter.connect(wetBus);

  [[1, 0.22], [2, 0.09], [3, 0.04]].forEach(([ratio, level]) => {
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * ratio, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(level, start + 0.025);
    gain.gain.setValueAtTime(level * 0.95, Math.max(start + 0.04, end - 0.06));
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.connect(gain);
    gain.connect(filter);
    playing.add(osc);
    osc.onended = () => {
      playing.delete(osc);
      try { osc.disconnect(); gain.disconnect(); } catch {}
    };
    osc.start(start);
    osc.stop(end + 0.03);
  });
}

async function playCustomAudioData(dataUrl, repeats, request) {
  if (typeof globalThis.Audio !== 'function' || !dataUrl) return false;
  let totalSeconds = 0;
  for (let i = 0; i < repeats; i++) {
    if (request !== playback) return totalSeconds;
    const duration = await new Promise(resolve => {
      try {
        const audio = new globalThis.Audio(dataUrl);
        customAudioElement = audio;
        const done = value => {
          if (customAudioElement === audio) customAudioElement = null;
          resolve(value);
        };
        audio.onended = () => done(Number.isFinite(audio.duration) ? audio.duration : 1);
        audio.onerror = () => done(false);
        const p = audio.play();
        if (p?.catch) p.catch(() => done(false));
      } catch {
        resolve(false);
      }
    });
    if (!duration) return false;
    totalSeconds += duration;
    if (i < repeats - 1 && request === playback) {
      await new Promise(r => { sequenceTimer = setTimeout(r, 320); });
    }
  }
  return totalSeconds;
}

export async function playCountdownBell(id, repeats = 1, customDataUrl = '') {
  const request = ++playback;
  stopTones();
  try { globalThis.speechSynthesis?.cancel(); } catch {}
  if (id === 'none') return 0;

  const count = normalizeBellCount(repeats);
  if (id === 'custom' && customDataUrl) {
    return playCustomAudioData(customDataUrl, count, request);
  }

  if (!await enableCountdownBell() || request !== playback) return false;
  const resolvedId = normalizeBellId(id, { fallback: DEFAULT_COUNTDOWN_BELL });
  const bell = PA_BELL_SPECS[resolvedId] || PA_BELL_SPECS[DEFAULT_COUNTDOWN_BELL];
  try {
    const now = context.currentTime + 0.02;
    const items = bell.kind === 'signal' ? bell.tones : bell.notes;
    const singleSpan = bell.kind === 'signal'
      ? Math.max(...items.map(x => x.t + x.d))
      : Math.max(...items.map(x => x.t)) + 0.88;
    const cycle = singleSpan + 0.42;

    for (let r = 0; r < count; r++) {
      const base = now + r * cycle;
      if (bell.kind === 'signal') {
        bell.tones.forEach(x => scheduleSignalTone(base + x.t, x.f, x.d));
      } else {
        bell.notes.forEach(x => scheduleFMNote(base + x.t, x.f, x.d, x.modRatio, x.modIdx));
      }
    }
    return singleSpan + (count - 1) * cycle;
  } catch {
    return false;
  }
}

export function listMandarinVoices() {
  const synth = globalThis.speechSynthesis;
  if (!synth || typeof synth.getVoices !== 'function') return [];
  const all = synth.getVoices() || [];
  const zh = all.filter(v => /zh|cmn|chinese/i.test(`${v.lang || ''} ${v.name || ''}`));
  const rank = v => (/Xiaoxiao|Yunxi|Natural|Online/i.test(v.name) ? 4
    : /Yaoyao|Huihui|Kangkang|Tingting|Mei-Jia/i.test(v.name) ? 2 : 0);
  return [...zh].sort((a, b) => rank(b) - rank(a));
}

/* 音色匹配三级降级：
   1) voiceURI / 名字完全一致 —— 同一台机器上最准；
   2) 名字去掉 Microsoft / Online / Natural 之类前后缀后近似 —— 换机器后
      「Microsoft Xiaoxiao」在别人的浏览器里可能叫「Xiaoxiao」，得能认出来；
   3) 都认不出来时按 lang 取第一个普通话语音，并明确告诉调用方「没用上老师选的音色」，
      让学生端能提示「本机缺该音色」，而不是静悄悄换成另一个声音。 */
function normalizeVoiceName(value) {
  return String(value || '')
    .replace(/microsoft|google|apple|online|natural|\(.*?\)|-|_/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function pickVoice({ voiceURI = '', voiceName = '' } = {}) {
  const voices = listMandarinVoices();
  if (!voices.length) return { voice: null, exact: false };
  const wanted = [voiceURI, voiceName].filter(Boolean);
  for (const key of wanted) {
    const hit = voices.find(v => v.voiceURI === key || v.name === key);
    if (hit) return { voice: hit, exact: true };
  }
  for (const key of wanted) {
    const norm = normalizeVoiceName(key);
    if (!norm) continue;
    const hit = voices.find(v => normalizeVoiceName(v.name).includes(norm) || norm.includes(normalizeVoiceName(v.name)));
    if (hit) return { voice: hit, exact: true };
  }
  /* 还认不出来时，如果老师选的名字里带明确性别/风格线索，就按线索挑一个 */
  const hint = normalizeVoiceName(wanted.join(' '));
  const gendered = /xiaoxiao|xiaoyi|xiaohan|huihui|yaoyao|tingting|female|女/.test(hint) ? 'female'
    : /yunxi|yunjian|kangkang|male|男/.test(hint) ? 'male' : '';
  if (gendered) {
    const pool = voices.filter(v => {
      const name = normalizeVoiceName(v.name);
      return gendered === 'female'
        ? /xiaoxiao|xiaoyi|xiaohan|huihui|yaoyao|tingting|female/.test(name)
        : /yunxi|yunjian|kangkang|male/.test(name);
    });
    if (pool.length) return { voice: pool[0], exact: false };
  }
  return { voice: voices[0], exact: false };
}

export function speakCountdownText(text, { voiceURI = '', voiceName = '', rate = 0.96 } = {}) {
  const clean = String(text || '').trim();
  const synth = globalThis.speechSynthesis;
  const Utter = globalThis.SpeechSynthesisUtterance;
  if (!clean || !synth || typeof Utter !== 'function') return Promise.resolve(false);

  return new Promise(resolve => {
    try {
      synth.cancel();
      const utter = new Utter(clean);
      utter.lang = 'zh-CN';
      utter.rate = Number.isFinite(rate) ? Math.min(1.3, Math.max(0.7, rate)) : 0.96;
      utter.pitch = 1.0;
      utter.volume = 1.0;
      const { voice } = pickVoice({ voiceURI, voiceName });
      if (voice) utter.voice = voice;
      let settled = false;
      const finish = ok => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };
      utter.onend = () => finish(true);
      utter.onerror = () => finish(false);
      synth.speak(utter);
      /* 防止个别浏览器后台标签页 onend 不回调导致试听按钮一直处于锁定态 */
      setTimeout(() => finish(true), Math.max(5000, clean.length * 420));
    } catch {
      resolve(false);
    }
  });
}

export async function playCountdownBroadcast({
  bell = DEFAULT_COUNTDOWN_BELL,
  count = 1,
  speak = true,
  text = '',
  sound = true,
  voiceURI = '',
  voiceName = '',
  voiceRate = 0.96,
  customBellData = '',
} = {}) {
  if (!sound) return false;
  const hasBell = bell && bell !== 'none';
  const cleanText = String(text || '').trim();
  const doSpeak = !!speak && !!cleanText;
  if (!hasBell && !doSpeak) return 0;

  /* 用户 12-11 裁决：「次数」不单算铃响，而是铃声 + 播报合起来算一次。
     选 2 次就是 铃 → 播报 → 铃 → 播报 走两轮；
     只有铃（没勾播报/没写提示语）或只有播报（铃选「不响铃」）时，各自循环这么多次。 */
  const rounds = normalizeBellCount(count);
  for (let round = 0; round < rounds; round++) {
    const startToken = playback;
    if (hasBell) {
      const result = await playCountdownBell(bell, 1, customBellData);
      /* 铃会自增 token；不是 +1 说明中途被停掉或又被别的播报接管，直接收手 */
      if (playback !== startToken + 1) return true;
      if (result === false) {
        if (!doSpeak) return false;
      } else {
        const bellSeconds = Number(result) || 0;
        if (bellSeconds > 0) {
          await new Promise(resolve => {
            sequenceTimer = setTimeout(resolve, Math.ceil((bellSeconds + 0.22) * 1000));
          });
        }
      }
    } else {
      stopCountdownBell();
    }
    if (doSpeak) {
      await speakCountdownText(cleanText, { voiceURI, voiceName, rate: voiceRate });
    }
    if (round < rounds - 1) {
      await new Promise(resolve => { sequenceTimer = setTimeout(resolve, 380); });
    }
  }
  return true;
}
