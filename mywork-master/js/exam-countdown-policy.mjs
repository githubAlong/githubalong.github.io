export const DEFAULT_PRESETS = [5, 10, 40, 75, 120, 155];
export const COUNTDOWN_BELL_NAMES = Object.freeze({
  clear: '清脆三声',
  chime: '柔和风铃',
  double: '双声短铃',
  class: '课堂铃',
});
export const DEFAULT_COUNTDOWN_BELL = 'clear';
export const MAX_BELL_REPEATS = 5;

export function normalizeBellCount(value) {
  return Number.isInteger(value) && value >= 1 && value <= MAX_BELL_REPEATS ? value : 1;
}

function minutesList(values, maximum) {
  return Array.isArray(values)
    ? [...new Set(values.filter(value => Number.isInteger(value) && value >= 1 && value <= maximum))].slice(0, 12)
    : [];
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
    && policy.presetMinutes.every(value => Number.isInteger(value) && value >= 1 && value <= 5999)
    ? policy.presetMinutes : undefined;
  const presets = minutesList(policy.presets, 5999);
  return {
    presets: presets.length ? presets : [...(legacyPresets || DEFAULT_PRESETS)],
    ...(legacyPresets && !presets.length ? { presetMinutes: [...legacyPresets] } : {}),
    subjects,
    subjectDurations,
    slogan: typeof policy.slogan === 'string' ? policy.slogan.trim().slice(0, 32) : '',
    sound: policy.sound !== false,
    bell: typeof policy.bell === 'string' && Object.hasOwn(COUNTDOWN_BELL_NAMES, policy.bell)
      ? policy.bell : DEFAULT_COUNTDOWN_BELL,
    bellCount: normalizeBellCount(policy.bellCount),
    startText: typeof policy.startText === 'string' ? policy.startText.trim().slice(0, 100) : '',
    reminderText: typeof policy.reminderText === 'string' ? policy.reminderText.trim().slice(0, 100) : '',
    endText: typeof policy.endText === 'string' ? policy.endText.trim().slice(0, 100) : '',
    autoFull: policy.autoFull === true,
    exam15: policy.exam15 !== false,
    reminders: minutesList(policy.reminders, 5999).filter(value => value !== 15),
    colorId: typeof policy.colorId === 'string' && /^[a-z]{1,12}$/.test(policy.colorId)
      ? policy.colorId : 'mono',
  };
}
