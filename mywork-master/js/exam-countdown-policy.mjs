export const DEFAULT_PRESETS = [5, 10, 40, 75, 120, 155];

export const COUNTDOWN_BELL_NAMES = Object.freeze({
  hsr_dingdong: '高铁站经典叮咚',
  station_triad: '火车站广播三音',
  gaokao_chime4_up: '高考广播四音前奏',
  airport_pa4: '机场大厅广播四音',
  crh_cabin: '动车车厢柔和四音',
  metro_platform: '地铁站台双音提示',
  gaokao_chime4_down: '考点下行广播四音',
  pa_westminster: '广播站大钟四音',
  gaokao_start_signal: '高考开考标准长哨铃',
  gaokao_warn_double: '高考剩15分双长信号',
  gaokao_end_signal: '高考交卷两短一长铃',
  cnr_time_pips: '央广整点报时信号',
  haoyunlai: '好运来·喜庆前奏',
});

export const COUNTDOWN_BELL_TAGS = Object.freeze({
  hsr_dingdong: '车站首选',
  station_triad: '候车大厅',
  gaokao_chime4_up: '高考涂卡',
  airport_pa4: '柔和广播',
  crh_cabin: '温和清晰',
  metro_platform: '醒目叮咚',
  gaokao_chime4_down: '结束预告',
  pa_westminster: '传统广播',
  gaokao_start_signal: '正式开考',
  gaokao_warn_double: '考点信号',
  gaokao_end_signal: '终考交卷',
  cnr_time_pips: '精准到点',
  haoyunlai: '喜庆开场',
});

export const LEGACY_BELL_MAP = Object.freeze({
  clear: 'gaokao_chime4_up',
  chime: 'crh_cabin',
  double: 'hsr_dingdong',
  class: 'gaokao_start_signal',
});

export const DEFAULT_COUNTDOWN_BELL = 'hsr_dingdong';
export const MAX_BELL_REPEATS = 5;
export const MAX_MID_RULES = 12;
export const MAX_CUSTOM_BELL_LENGTH = 560000;

export const DEFAULT_RULE_TEXTS = Object.freeze({
  start: '考试开始，请开始答题',
  mid15: '各位考生请注意，距离考试结束还有 15 分钟，请注意检查并填涂答题卡',
  end: '考试结束，请全体考生立即停止作答',
});

export function defaultMidRuleText(mode, minutes) {
  const n = Number(minutes) || 15;
  if (mode === 'elapsed') {
    return `各位考生请注意，考试已进行 ${n} 分钟，请合理把握答题进度`;
  }
  if (n === 15) return DEFAULT_RULE_TEXTS.mid15;
  return `各位考生请注意，距离考试结束还有 ${n} 分钟，请把握答题时间`;
}

export function normalizeBellId(value, { allowNone = false, allowCustom = false, fallback = DEFAULT_COUNTDOWN_BELL } = {}) {
  if (allowNone && value === 'none') return 'none';
  if (allowCustom && value === 'custom') return 'custom';
  if (typeof value === 'string') {
    if (Object.hasOwn(COUNTDOWN_BELL_NAMES, value)) return value;
    if (Object.hasOwn(LEGACY_BELL_MAP, value)) return LEGACY_BELL_MAP[value];
  }
  return fallback;
}

export function normalizeBellCount(value) {
  return Number.isInteger(value) && value >= 1 && value <= MAX_BELL_REPEATS ? value : 1;
}

function minutesList(values, maximum) {
  return Array.isArray(values)
    ? [...new Set(values.filter(value => Number.isInteger(value) && value >= 1 && value <= maximum))].slice(0, MAX_MID_RULES)
    : [];
}

function normalizeCustomBell(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const dataUrl = typeof raw.dataUrl === 'string' ? raw.dataUrl.trim() : '';
  if (!/^data:audio\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+$/i.test(dataUrl)) return null;
  if (dataUrl.length > MAX_CUSTOM_BELL_LENGTH) return null;
  const name = typeof raw.name === 'string' && raw.name.trim()
    ? raw.name.trim().slice(0, 32)
    : '自定义铃声';
  return { name, dataUrl };
}

function normalizeRule(raw, kind, hasCustom) {
  const item = raw && typeof raw === 'object' ? raw : {};
  const fallbackBell = kind === 'start'
    ? 'gaokao_start_signal'
    : kind === 'end'
      ? 'gaokao_end_signal'
      : 'hsr_dingdong';
  const mode = kind === 'start'
    ? 'start'
    : kind === 'end'
      ? 'end'
      : item.mode === 'elapsed' ? 'elapsed' : 'remain';
  const minutes = kind === 'mid'
    ? (Number.isInteger(item.minutes) && item.minutes >= 1 && item.minutes <= 5999 ? item.minutes : 15)
    : 0;
  const defaultText = kind === 'start'
    ? DEFAULT_RULE_TEXTS.start
    : kind === 'end'
      ? DEFAULT_RULE_TEXTS.end
      : defaultMidRuleText(mode, minutes);
  const text = typeof item.text === 'string'
    ? item.text.trim().slice(0, 120)
    : defaultText;
  return {
    kind,
    enabled: item.enabled !== false,
    mode,
    minutes,
    bell: normalizeBellId(item.bell, { allowNone: true, allowCustom: hasCustom, fallback: fallbackBell }),
    count: normalizeBellCount(item.count),
    speak: item.speak !== false,
    text,
  };
}

function buildRulesFromLegacy(policy, hasCustom) {
  const legacyBell = normalizeBellId(policy.bell, { allowCustom: hasCustom, fallback: 'hsr_dingdong' });
  const legacyCount = normalizeBellCount(policy.bellCount);
  const startText = typeof policy.startText === 'string' && policy.startText.trim()
    ? policy.startText.trim().slice(0, 120)
    : DEFAULT_RULE_TEXTS.start;
  const endText = typeof policy.endText === 'string' && policy.endText.trim()
    ? policy.endText.trim().slice(0, 120)
    : DEFAULT_RULE_TEXTS.end;
  const midCustomText = typeof policy.reminderText === 'string' ? policy.reminderText.trim().slice(0, 120) : '';

  const startBell = policy.bell ? legacyBell : 'gaokao_start_signal';
  const endBell = policy.bell ? legacyBell : 'gaokao_end_signal';
  const midBell = policy.bell ? legacyBell : 'hsr_dingdong';

  const mids = [];
  const otherMinutes = minutesList(policy.reminders, 5999).filter(v => v !== 15);
  const allMidMinutes = [...otherMinutes, ...(policy.exam15 !== false ? [15] : [])]
    .sort((a, b) => b - a)
    .slice(0, MAX_MID_RULES);

  for (const min of allMidMinutes) {
    mids.push({
      kind: 'mid',
      enabled: true,
      mode: 'remain',
      minutes: min,
      bell: midBell,
      count: legacyCount,
      speak: true,
      text: midCustomText || defaultMidRuleText('remain', min),
    });
  }

  return [
    { kind: 'start', enabled: true, mode: 'start', minutes: 0, bell: startBell, count: legacyCount, speak: true, text: startText },
    ...mids,
    { kind: 'end', enabled: true, mode: 'end', minutes: 0, bell: endBell, count: legacyCount, speak: true, text: endText },
  ];
}

export function normalizeCountdownPolicy(value) {
  const policy = value ?? {};
  const subjectNames = Array.isArray(policy.subjects) ? policy.subjects : [policy.subject];
  const subjects = [...new Set(subjectNames.filter(name => typeof name === 'string')
    .map(name => name.trim().slice(0, 16)).filter(Boolean))];
  const durations = policy.subjectDurations ?? {};
  const subjectDurations = Object.fromEntries(subjects
    .filter(name => Object.hasOwn(durations, name) && Number.isInteger(durations[name])
      && durations[name] >= 1 && durations[name] <= 5999)
    .map(name => [name, durations[name]]));
  const legacyPresets = Array.isArray(policy.presetMinutes) && policy.presetMinutes.length === 6
    && policy.presetMinutes.every(v => Number.isInteger(v) && v >= 1 && v <= 5999)
    ? policy.presetMinutes : undefined;
  const presets = minutesList(policy.presets, 5999);
  const customBell = normalizeCustomBell(policy.customBell);
  const hasCustom = Boolean(customBell);

  let rules;
  if (Array.isArray(policy.rules) && policy.rules.length) {
    const rawStart = policy.rules.find(r => r?.kind === 'start');
    const rawEnd = policy.rules.find(r => r?.kind === 'end');
    const rawMids = policy.rules.filter(r => r?.kind === 'mid').slice(0, MAX_MID_RULES);
    const seenMidKeys = new Set();
    const cleanMids = [];
    for (const raw of rawMids) {
      const normalized = normalizeRule(raw, 'mid', hasCustom);
      const key = `${normalized.mode}:${normalized.minutes}`;
      if (!seenMidKeys.has(key)) {
        seenMidKeys.add(key);
        cleanMids.push(normalized);
      }
    }
    rules = [
      normalizeRule(rawStart, 'start', hasCustom),
      ...cleanMids,
      normalizeRule(rawEnd, 'end', hasCustom),
    ];
  } else {
    rules = buildRulesFromLegacy(policy, hasCustom);
  }

  const startRule = rules.find(r => r.kind === 'start');
  const endRule = rules.find(r => r.kind === 'end');
  const midRules = rules.filter(r => r.kind === 'mid');
  const activeRemainMids = midRules.filter(r => r.enabled && r.mode === 'remain');
  const has15 = activeRemainMids.some(r => r.minutes === 15);
  const remainOthers = activeRemainMids.map(r => r.minutes).filter(m => m !== 15);
  const primaryBellRule = midRules[0] || startRule || endRule;

  return {
    presets: presets.length ? presets : [...(legacyPresets || DEFAULT_PRESETS)],
    ...(legacyPresets && !presets.length ? { presetMinutes: [...legacyPresets] } : {}),
    subjects,
    subjectDurations,
    slogan: typeof policy.slogan === 'string' ? policy.slogan.trim().slice(0, 32) : '',
    sound: policy.sound !== false,
    bell: normalizeBellId(primaryBellRule?.bell, { fallback: DEFAULT_COUNTDOWN_BELL }),
    bellCount: normalizeBellCount(primaryBellRule?.count),
    startText: (startRule?.text || '').slice(0, 100),
    reminderText: (midRules.find(r => r.minutes === 15)?.text || midRules[0]?.text || '').slice(0, 100),
    endText: (endRule?.text || '').slice(0, 100),
    autoFull: policy.autoFull === true,
    exam15: has15,
    reminders: remainOthers,
    rules,
    voiceURI: typeof policy.voiceURI === 'string' ? policy.voiceURI.trim().slice(0, 120) : '',
    /* 音色只存 voiceURI 是不够的：voiceURI 是「教师那台电脑」给这个语音起的标识，
       换一台机器（教室大屏、学生平板）大概率对不上，只能退回浏览器默认音色，
       听感就和老师试听时不是一个人。所以同时存一份可读的名字，
       课堂端按 name 再匹配一次，命中的概率高得多。 */
    voiceName: typeof policy.voiceName === 'string' ? policy.voiceName.trim().slice(0, 120) : '',
    voiceRate: Number.isFinite(policy.voiceRate)
      ? Math.min(1.3, Math.max(0.7, Number(Number(policy.voiceRate).toFixed(2))))
      : 0.96,
    ...(customBell ? { customBell } : {}),
    colorId: typeof policy.colorId === 'string' && /^[a-z]{1,12}$/.test(policy.colorId)
      ? policy.colorId : 'mono',
  };
}
