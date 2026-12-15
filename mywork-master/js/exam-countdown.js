import { COUNTDOWN_BELL_NAMES, MAX_BELL_REPEATS, defaultMidRuleText, normalizeCountdownPolicy } from './exam-countdown-policy.mjs';
import { enableCountdownBell, pickVoice, playCountdownBroadcast, stopCountdownBell } from './countdown-bell.mjs';

const STORAGE_KEY = 'wb_exam_countdown_v1';
/* 课堂端「本机试听」覆盖原来是写进 localStorage 的，一旦点过试听，
   下一场考试、第二天再打开仍然生效，教师端改了铃声/次数/提示语也压不过它，
   表现就是用户说的「铃声播报没有从后台获取」。
   现在改成只活在当前标签页的 sessionStorage：关了页面就自动回到教师端配置。 */
const LOCAL_BELL_KEY = 'wb_exam_countdown_bell_session';
const DEFAULT_SLOGAN = '沉着应考，全力以赴！';
const DEFAULT_START_TEXT = '考试开始，请开始答题';
const DEFAULT_END_TEXT = '考试结束，请停止作答';
const COLORS = [
  { id: 'rainbow', name: '彩虹', grad: 'linear-gradient(90deg,#ff375f,#ff9f0a,#34c759,#007aff,#af52de,#ff375f)' },
  { id: 'ocean', name: '海洋', grad: 'linear-gradient(90deg,#007aff,#00c7be,#34c759,#007aff)' },
  { id: 'sunset', name: '晚霞', grad: 'linear-gradient(90deg,#ff9f0a,#ff375f,#af52de,#ff9f0a)' },
  { id: 'neon', name: '霓虹', grad: 'linear-gradient(90deg,#00c7d6,#7d5fff,#ff2d95,#00c7d6)' },
  { id: 'mono', name: '经典蓝紫', grad: 'linear-gradient(90deg,#007aff,#af52de,#007aff)' },
  { id: 'forest', name: '森林绿', grad: 'linear-gradient(90deg,#34c759,#00c7be,#a8e063,#34c759)' },
  { id: 'gold', name: '黄金', grad: 'linear-gradient(90deg,#ff9f0a,#ffd60a,#ff9500,#ff9f0a)' },
  { id: 'rose', name: '玫瑰红', grad: 'linear-gradient(90deg,#ff2d55,#ff6482,#ff8fa3,#ff2d55)' },
  { id: 'ice', name: '冰蓝', grad: 'linear-gradient(90deg,#5ac8fa,#007aff,#5856d6,#5ac8fa)' },
  { id: 'magma', name: '熔岩', grad: 'linear-gradient(90deg,#ff3b30,#ff9f0a,#ff2d55,#ff3b30)' },
  { id: 'white', name: '白色', value: '#ffffff' },
  { id: 'lavender', name: '薰衣草紫', value: '#d4b4ff' },
  { id: 'blue', name: '天空蓝', value: '#a9d7ff' },
  { id: 'mint', name: '薄荷绿', value: '#98efcb' },
  { id: 'amber', name: '暖金色', value: '#ffda89' },
  { id: 'pink', name: '玫瑰粉', value: '#ffc0d8' },
];
const DEFAULT_COLOR_ID = 'mono';

/* 手动输入模式的时间选择器：24 小时制「小时 : 分钟」两栏下拉，分钟精确到 1 */
const CLOCK_HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const CLOCK_MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));

function clockText(minutes) {
  const total = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/* 没存过时间时给个顺手的起点：当前时间向上取整到 5 分钟，结束 +90 分钟 */
function defaultStartClock() {
  const now = new Date();
  return Math.ceil((now.getHours() * 60 + now.getMinutes()) / 5) * 5;
}

function format(seconds) {
  const time = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return time.map(value => String(value).padStart(2, '0')).join(':');
}

function timeInMinutes(text) {
  const match = /^(\d{1,2}):?(\d{2})$/.exec(text.trim());
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function loadPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {};
    /* 一次性清掉老版本遗留在 localStorage 里的 bellLocal，
       否则升级后它还会继续压着教师端下发的那一套。 */
    if (raw.bellLocal) {
      delete raw.bellLocal;
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(raw)); } catch {}
    }
    return raw;
  } catch { return {}; }
}

function loadSessionBell() {
  try {
    const raw = JSON.parse(sessionStorage.getItem(LOCAL_BELL_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch { return {}; }
}

function saveSessionBell(value) {
  try {
    if (value && Object.keys(value).length) sessionStorage.setItem(LOCAL_BELL_KEY, JSON.stringify(value));
    else sessionStorage.removeItem(LOCAL_BELL_KEY);
  } catch {}
}

function savePrefs(patch) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...loadPrefs(), ...patch })); }
  catch {}
}

export function mountExamCountdown(container, { policy } = {}) {
  const saved = loadPrefs();
  let activePolicy = normalizeCountdownPolicy(policy);
  let localSlogan = saved.slogan ?? DEFAULT_SLOGAN;
  let localColor = COLORS.find(color => color.id === saved.digitColor)?.id;
  /* 课堂端本机铃声覆盖：{} 表示全按教师端下发；只写在 sessionStorage，关页即失效 */
  let localBell = loadSessionBell();
  let quickMinutes = activePolicy.presets[0];
  let mode = 'quick';
  let reminderSeconds = [];
  let reminderTimeout;
  let interval;
  let countdown = null;
  let confirmed = null;
  const originalTitle = document.title;

  container.innerHTML = `
    <div class="ecd-root">
      <div class="ecd-topbar">
        <div class="ecd-brand">
          <div class="ecd-logo" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 1.5M9 2h6M12 2v3"/>
            </svg>
          </div>
          <div>
            <h2 class="ecd-title">考试倒计时</h2>
          </div>
        </div>
      </div>

      <div class="ecd-layout">
        <section class="ecd-card" id="ecd-card" aria-label="倒计时显示">
          <div class="ecd-status-row">
            <span class="ecd-status" id="ecd-status" role="status">准备就绪</span>
          </div>
          <div class="ecd-display">
            <div class="ecd-display-label" id="ecd-dial-label">剩余时间</div>
            <div class="ecd-time" id="ecd-time" role="timer"></div>
          </div>
          <div>
            <div class="ecd-done-banner" id="ecd-done-banner" role="status" hidden></div>
            <div class="ecd-progress" aria-hidden="true"><div id="ecd-bar"></div></div>
            <div class="ecd-controls">
              <button type="button" class="ecd-btn" id="ecd-start">开始</button>
              <button type="button" class="ecd-btn" id="ecd-main-btn" disabled>暂停</button>
              <button type="button" class="ecd-btn" id="ecd-reset-btn" disabled>重置</button>
              <button type="button" class="ecd-btn" id="ecd-fs-btn">全屏</button>
            </div>
          </div>
        </section>

        <section class="ecd-setup" aria-label="倒计时设置">
          <label class="ecd-field ecd-slogan-field">
            <span>全屏标语 <small id="ecd-slogan-managed" hidden>教师统一设置</small></span>
            <input class="ecd-input" id="ecd-slogan" maxlength="48" placeholder="输入投屏顶部显示的文字">
          </label>
          <h3>时长设置</h3>
          <div class="ecd-tabs" role="tablist" aria-label="时长设置方式">
            <button type="button" data-mode="quick" id="ecd-quick-tab" role="tab" aria-controls="ecd-quick-panel" aria-selected="true">快捷设置</button>
            <button type="button" data-mode="default" id="ecd-default-tab" role="tab" aria-controls="ecd-default-panel" aria-selected="false" tabindex="-1">默认时长</button>
            <button type="button" data-mode="manual" id="ecd-manual-tab" role="tab" aria-controls="ecd-manual-panel" aria-selected="false" tabindex="-1">手动输入</button>
          </div>

          <div class="ecd-panels">
            <div class="ecd-panel" id="ecd-quick-panel" role="tabpanel" aria-labelledby="ecd-quick-tab">
              <h4>快捷时长</h4>
              <div class="ecd-presets" id="ecd-presets"></div>
            </div>
            <div class="ecd-panel" id="ecd-default-panel" role="tabpanel" aria-labelledby="ecd-default-tab" hidden inert>
              <div class="ecd-fields">
                <label class="ecd-field">考试科目
                  <select class="ecd-input" id="ecd-preset-subject"></select>
                </label>
                <div class="ecd-field">
                  <label for="ecd-preset-duration">考试时长</label>
                  <output class="ecd-readout" id="ecd-preset-duration"></output>
                </div>
              </div>
            </div>
            <div class="ecd-panel" id="ecd-manual-panel" role="tabpanel" aria-labelledby="ecd-manual-tab" hidden inert>
              <div class="ecd-fields">
                <label class="ecd-field ecd-wide">考试科目
                  <input class="ecd-input" id="ecd-manual-subject" maxlength="16" list="ecd-subject-options" autocomplete="off" placeholder="输入或点右侧箭头选科目，例如 数学">
                </label>
                <div class="ecd-field">开始时间
                  <div class="ecd-time-picker">
                    <select class="ecd-input" id="ecd-exam-start-hour" aria-label="开始时间 小时"></select>
                    <span class="ecd-time-sep" aria-hidden="true">:</span>
                    <select class="ecd-input" id="ecd-exam-start-minute" aria-label="开始时间 分钟"></select>
                  </div>
                </div>
                <div class="ecd-field">结束时间
                  <div class="ecd-time-picker">
                    <select class="ecd-input" id="ecd-exam-end-hour" aria-label="结束时间 小时"></select>
                    <span class="ecd-time-sep" aria-hidden="true">:</span>
                    <select class="ecd-input" id="ecd-exam-end-minute" aria-label="结束时间 分钟"></select>
                  </div>
                </div>
                <p class="ecd-clock-format ecd-wide" id="ecd-clock-format">科目可从下拉里挑，也能直接打字；时间按 24 小时制选「小时 : 分钟」，分钟可选 00–59，精确到 1 分钟。结束时间必须晚于开始时间。</p>
              </div>
              <datalist id="ecd-subject-options"></datalist>
            </div>
          </div>
          <section class="ecd-color-settings" aria-labelledby="ecd-color-title">
            <h4 id="ecd-color-title">数字颜色</h4>
            <div class="ecd-palette" role="group" aria-label="倒计时数字颜色">
              ${COLORS.map(color => `<button type="button" data-color="${color.id}" aria-label="${color.name}" title="${color.name}" aria-pressed="false"><span style="--swatch:${color.grad || color.value}"></span></button>`).join('')}
            </div>
          </section>
          <section class="ecd-bell-settings" aria-labelledby="ecd-bell-title">
            <div class="ecd-bell-head">
              <h4 id="ecd-bell-title">铃声播报</h4>
              <span class="ecd-bell-badge" id="ecd-bell-badge">跟随教师端</span>
              <button type="button" class="ecd-bell-reset" id="ecd-bell-reset">恢复教师端</button>
            </div>
            <div class="ecd-bell-row">
              <label class="ecd-inline"><input type="checkbox" id="ecd-bell-sound">开启声音播报</label>
              <button type="button" class="ecd-btn ecd-bell-test" id="ecd-bell-test">试听整套</button>
            </div>
            <div class="ecd-bell-fields">
              <label class="ecd-field">铃声
                <select class="ecd-input" id="ecd-bell-select"></select>
              </label>
              <label class="ecd-field">次数（铃 + 播报）
                <select class="ecd-input" id="ecd-bell-count"></select>
              </label>
              <label class="ecd-field ecd-bell-text-field">提示语
                <select class="ecd-input" id="ecd-bell-text"></select>
              </label>
            </div>
            <p class="ecd-bell-hint" id="ecd-bell-hint">默认完全跟随教师端下发的铃声、次数和提示语。这里改动只影响本机、且只在当前页面有效，关掉页面自动回到教师端配置；想立刻恢复，点右上角「恢复教师端」。</p>
            <p class="ecd-bell-hint" id="ecd-bell-voicefit" hidden></p>
          </section>
          <p class="ecd-feedback" id="ecd-feedback" role="alert"></p>
          <div class="ecd-exam-foot"><button type="button" class="ecd-apply-btn" id="ecd-confirm-btn">确定</button></div>
        </section>
      </div>
    </div>
  `;

  /* 【右栏结构】PC 上要让「确定」常驻卡片底部、中间设置区自己滚。
     sticky 的按钮会压在铃音那一行上（看着像被遮住的 bug），
     所以这里把除「确定」以外的内容包进 .ecd-setup-body，做成
     「头尾固定、中间滚动」。手机上这层只是个普通 div，不影响原来的整页滚动。 */
  const setupEl = container.querySelector('.ecd-setup');
  if (setupEl && !setupEl.querySelector('.ecd-setup-body')) {
    const footEl = setupEl.querySelector('.ecd-exam-foot');
    const bodyEl = document.createElement('div');
    bodyEl.className = 'ecd-setup-body';
    [...setupEl.children].forEach((el) => { if (el !== footEl) bodyEl.appendChild(el); });
    setupEl.insertBefore(bodyEl, footEl || null);
  }

  const toast = document.createElement('div');
  toast.className = 'ecd-exam-toast';
  toast.id = 'ecd-exam-toast';
  toast.setAttribute('role', 'status');
  const toastText = document.createElement('span');
  const toastClose = document.createElement('button');
  toastClose.type = 'button';
  toastClose.className = 'ecd-toast-close';
  toastClose.setAttribute('aria-label', '关闭提醒');
  toastClose.textContent = '×';
  toast.append(toastText, toastClose);
  document.body.appendChild(toast);

  const fsOverlay = document.createElement('div');
  fsOverlay.className = 'ecd-fs-overlay';
  fsOverlay.id = 'ecd-fs-overlay';
  fsOverlay.innerHTML = `
    <div class="ecd-fs-top">
      <span class="ecd-status" id="ecd-fs-status" role="status">准备就绪</span>
    </div>
    <p class="ecd-fs-slogan" id="ecd-fs-slogan"></p>
    <div class="ecd-display">
      <div class="ecd-display-label" id="ecd-fs-subject">剩余时间</div>
      <div class="ecd-fs-time" id="ecd-fs-time" role="timer"></div>
      <div class="ecd-fs-actions">
        <button type="button" class="ecd-btn" id="ecd-fs-start">开始</button>
        <button type="button" class="ecd-btn" id="ecd-fs-toggle" disabled>暂停</button>
        <button type="button" class="ecd-btn" id="ecd-fs-reset" disabled>重置</button>
      </div>
    </div>
    <div>
      <div class="ecd-progress" aria-hidden="true"><div id="ecd-fs-bar"></div></div>
      <div class="ecd-controls">
        <button type="button" class="ecd-btn" id="ecd-fs-exit">退出全屏</button>
      </div>
    </div>
  `;
  document.body.appendChild(fsOverlay);

  const $ = selector => container.querySelector(selector);
  const fs = selector => fsOverlay.querySelector(selector);
  const card = $('#ecd-card');
  const tabs = Array.from(container.querySelectorAll('[role="tab"]'));
  const presets = $('#ecd-presets');
  const presetSubject = $('#ecd-preset-subject');
  const presetDuration = $('#ecd-preset-duration');
  const manualSubject = $('#ecd-manual-subject');
  const startHour = $('#ecd-exam-start-hour');
  const startMinute = $('#ecd-exam-start-minute');
  const endHour = $('#ecd-exam-end-hour');
  const endMinute = $('#ecd-exam-end-minute');
  const slogan = $('#ecd-slogan');
  const feedback = $('#ecd-feedback');
  const colors = Array.from(container.querySelectorAll('[data-color]'));
  const pauseButtons = [$('#ecd-main-btn'), fs('#ecd-fs-toggle')];
  const resetButtons = [$('#ecd-reset-btn'), fs('#ecd-fs-reset')];
  const timeDisplays = [$('#ecd-time'), fs('#ecd-fs-time')];
  const subjectDisplays = [$('#ecd-dial-label'), fs('#ecd-fs-subject')];
  const bars = [$('#ecd-bar'), fs('#ecd-fs-bar')];
  const status = $('#ecd-status');
  const fsStatus = fs('#ecd-fs-status');
  const fsSlogan = fs('#ecd-fs-slogan');
  const doneBanner = $('#ecd-done-banner');
  const bellSound = $('#ecd-bell-sound');
  const bellSelect = $('#ecd-bell-select');
  const bellCount = $('#ecd-bell-count');
  const bellSpeak = $('#ecd-bell-text');
  const bellBadge = $('#ecd-bell-badge');
  const bellTest = $('#ecd-bell-test');
  const bellResetBtn = $('#ecd-bell-reset');
  const subjectDatalist = $('#ecd-subject-options');

  manualSubject.value = saved.manualSubject ?? saved.subject ?? '';

  /* 时间选择器：小时 / 分钟两栏，24 小时制 */
  for (const select of [startHour, endHour]) {
    select.replaceChildren(...CLOCK_HOURS.map(hour => new Option(hour, hour)));
  }
  for (const select of [startMinute, endMinute]) {
    select.replaceChildren(...CLOCK_MINUTES.map(minute => new Option(minute, minute)));
  }

  function setClock(hourSelect, minuteSelect, text) {
    const match = /^(\d{1,2}):(\d{2})$/.exec(String(text || '').trim());
    if (!match) return false;
    const hour = String(Number(match[1]) % 24).padStart(2, '0');
    if (!CLOCK_HOURS.includes(hour) || !CLOCK_MINUTES.includes(match[2])) return false;
    hourSelect.value = hour;
    minuteSelect.value = match[2];
    return true;
  }

  function clockOf(hourSelect, minuteSelect) {
    return `${hourSelect.value}:${minuteSelect.value}`;
  }

  if (!setClock(startHour, startMinute, saved.startTime)) {
    const fallback = defaultStartClock();
    startHour.value = clockText(fallback).slice(0, 2);
    startMinute.value = clockText(fallback).slice(3, 5);
  }
  if (!setClock(endHour, endMinute, saved.endTime)) {
    const fallback = Math.min((timeInMinutes(clockOf(startHour, startMinute)) ?? 9 * 60) + 90, 23 * 60 + 59);
    endHour.value = clockText(fallback).slice(0, 2);
    endMinute.value = clockText(fallback).slice(3, 5);
  }

  /* 结束时间必须晚于开始时间：把选不到的小时/分钟直接置灰 */
  let lastDuration = 90;
  function syncEndLimits(source = '') {
    const startTotal = timeInMinutes(clockOf(startHour, startMinute));
    const endHourValue = Number(endHour.value);
    const paint = () => {
      for (const option of endHour.options) {
        option.disabled = startTotal !== null && Number(option.value) * 60 + 59 < startTotal;
      }
      for (const option of endMinute.options) {
        option.disabled = startTotal !== null
          && Number(endHour.value) * 60 + Number(option.value) <= startTotal;
      }
    };
    paint();
    /* 当前结束时间已经不合规时，自动拨到最近可用的位置：改开始时间按原时长顺延，改结束时间取下 1 分钟 */
    if (startTotal !== null && endHourValue * 60 + Number(endMinute.value) <= startTotal) {
      const keep = source === 'start' ? Math.max(lastDuration, 1) : 1;
      const shifted = Math.min(startTotal + keep, 23 * 60 + 59);
      endHour.value = clockText(shifted).slice(0, 2);
      endMinute.value = clockText(shifted).slice(3, 5);
      paint();
    }
    const endTotal = timeInMinutes(clockOf(endHour, endMinute));
    if (startTotal !== null && endTotal !== null && endTotal > startTotal) lastDuration = endTotal - startTotal;
  }
  syncEndLimits();

  bellSelect.append(new Option('跟随教师端', ''));
  for (const [id, name] of Object.entries(COUNTDOWN_BELL_NAMES)) bellSelect.append(new Option(name, id));
  bellSelect.append(new Option('不响铃（只播报/文字）', 'none'));
  bellCount.append(new Option('跟随教师端', ''));
  for (let i = 1; i <= MAX_BELL_REPEATS; i++) bellCount.append(new Option(`共${i}次`, String(i)));

  function draft() {
    if (mode === 'quick') return { subject: '', seconds: quickMinutes * 60 };
    if (mode === 'default') {
      const subject = presetSubject.value;
      const minutes = activePolicy.subjectDurations[subject];
      return Number.isInteger(minutes)
        ? { subject, seconds: minutes * 60 }
        : { subject, error: '当前科目没有后台时长，请使用手动输入。' };
    }

    const subject = manualSubject.value.trim();
    const start = timeInMinutes(clockOf(startHour, startMinute));
    const end = timeInMinutes(clockOf(endHour, endMinute));
    if (!subject) return { subject, error: '请输入或选择考试科目。', field: manualSubject };
    if (start === null) return { subject, error: '请选择开始时间。', field: startHour };
    if (end === null || end <= start) {
      return { subject, error: '结束时间必须晚于开始时间，请重新选择。', field: endHour };
    }
    return { subject, seconds: (end - start) * 60 };
  }

  function render() {
    const current = countdown || confirmed || draft();
    const remaining = countdown ? countdown.remaining : current.seconds;
    const time = remaining === undefined ? '' : format(remaining);
    const subject = current.subject || '剩余时间';
    const state = countdown?.state || 'ready';
    const statusText = { ready: '准备就绪', running: '倒计时中', paused: '已暂停', done: '考试结束' }[state];
    const endText = activePolicy.endText || DEFAULT_END_TEXT;

    for (const display of timeDisplays) display.textContent = time;
    for (const display of subjectDisplays) display.textContent = subject;
    const ratio = countdown ? countdown.remaining / countdown.seconds : 1;
    for (const bar of bars) bar.style.width = `${Math.max(0, ratio) * 100}%`;
    status.dataset.state = state;
    status.textContent = statusText;
    fsStatus.dataset.state = state;
    fsStatus.textContent = state === 'done' ? endText : statusText;
    doneBanner.hidden = state !== 'done';
    if (!doneBanner.hidden && doneBanner.textContent !== endText) doneBanner.textContent = endText;
    const active = state === 'running' || state === 'paused';
    $('#ecd-start').disabled = active;
    fs('#ecd-fs-start').disabled = active;
    $('#ecd-confirm-btn').disabled = active;
    for (const button of pauseButtons) {
      button.disabled = state !== 'running' && state !== 'paused';
      button.textContent = state === 'paused' ? '继续' : '暂停';
    }
    for (const button of resetButtons) button.disabled = !countdown;
    document.title = state === 'running' ? `${time} · ${subject} · 考试倒计时` : originalTitle;
  }

  function renderDraft(clearError = true) {
    feedback.style.color = "";
    if (clearError) {
      const next = draft();
      feedback.textContent = next.error ? next.error
        : confirmed && (next.seconds !== confirmed.seconds || next.subject !== confirmed.subject)
          ? '时长或科目已修改，请点击“确定”应用。' : '';
    }
    const duration = activePolicy.subjectDurations[presetSubject.value];
    const label = !presetSubject.value ? '暂无后台科目' : Number.isInteger(duration) ? `${duration} 分钟` : '未设置时长';
    if (presetDuration.value !== label) presetDuration.value = label;
    for (const button of presets.children) button.setAttribute('aria-pressed', Number(button.dataset.minutes) === quickMinutes);
    render();
  }

  function applyColor() {
    const id = localColor || activePolicy.colorId;
    const color = COLORS.find(option => option.id === id) || COLORS.find(option => option.id === DEFAULT_COLOR_ID);
    for (const display of [card, fsOverlay]) {
      display.style.setProperty('--ecd-digit-color', color.value || '#fff');
      display.style.setProperty('--ecd-digit-gradient', color.grad || '');
      display.classList.toggle('ecd-gradient-digits', Boolean(color.grad));
    }
    for (const button of colors) button.setAttribute('aria-pressed', button.dataset.color === color.id);
  }

  function startRuleOf() {
    return (activePolicy.rules || []).find(rule => rule.kind === 'start') || null;
  }

  function soundEnabled() {
    return localBell.sound === undefined ? activePolicy.sound !== false : localBell.sound !== false;
  }

  /* 选了某句提示语试听时，铃声和次数默认跟着那个节点走，试听才是完整一套 */
  function previewRule() {
    if (!localBell.text) return null;
    return textRules().find(rule => rule.text === localBell.text) || null;
  }

  function effectiveBell() {
    const rule = previewRule() || startRuleOf();
    return localBell.bell || rule?.bell || activePolicy.bell;
  }

  function effectiveCount() {
    const rule = previewRule() || startRuleOf();
    return Number(localBell.count) || rule?.count || activePolicy.bellCount || 1;
  }

  function speakFor(rule) {
    if (localBell.speak === 'off') return false;
    if (localBell.speak === 'on') return true;
    return rule?.speak !== false;
  }

  /* 试听时：选了具体提示语就一定朗读；否则按「只响铃 / 跟随」 */
  function effectiveSpeak() {
    if (localBell.text) return true;
    return speakFor(startRuleOf());
  }

  /* 教师端配了话的所有节点，按顺序列给课堂端挑，方便逐句试听 */
  function textRules() {
    return (activePolicy.rules || []).filter(rule => rule.enabled !== false && String(rule.text || '').trim());
  }

  function ruleStageLabel(rule) {
    if (rule.kind === 'start') return '开考';
    if (rule.kind === 'end') return '交卷';
    if (!Number.isInteger(rule.minutes)) return '提醒';
    return rule.mode === 'elapsed' ? `开考后${rule.minutes}分钟` : `剩余${rule.minutes}分钟`;
  }

  function bellTextValue() {
    if (localBell.text) {
      const index = textRules().findIndex(rule => rule.text === localBell.text);
      return index >= 0 ? `text:${index}` : 'custom';
    }
    return localBell.speak === 'off' ? 'off' : '';
  }

  function bellSummary() {
    if (!soundEnabled()) return '已关闭';
    const id = effectiveBell();
    const name = id === 'none' ? '不响铃' : (COUNTDOWN_BELL_NAMES[id] || '自定义铃声');
    const touched = Object.keys(localBell).length > 0;
    return `${touched ? '本机试听 · ' : ''}${name} · 共${effectiveCount()}次`;
  }

  function syncBellPanel() {
    const on = soundEnabled();
    bellSound.checked = on;
    bellSelect.value = localBell.bell || '';
    bellCount.value = localBell.count ? String(localBell.count) : '';

    const rows = textRules();
    const options = [new Option('跟随教师端（按节点朗读）', ''), new Option('只响铃，不朗读', 'off')];
    if (localBell.text && !rows.some(rule => rule.text === localBell.text)) {
      options.push(new Option(`本机自定义 · ${localBell.text}`, 'custom'));
    }
    if (rows.length) {
      const group = document.createElement('optgroup');
      group.label = '教师端提示语（选一条即试听这一句）';
      rows.forEach((rule, index) => {
        const text = rule.text.trim();
        const short = text.length > 24 ? `${text.slice(0, 24)}…` : text;
        const option = new Option(`${ruleStageLabel(rule)} · ${short}`, `text:${index}`);
        option.title = text;
        group.append(option);
      });
      options.push(group);
    }
    bellSpeak.replaceChildren(...options);
    bellSpeak.value = bellTextValue();
    if (!bellSpeak.value) bellSpeak.value = '';
    bellSpeak.title = localBell.text || '选一条提示语，配合「试听整套」逐句试听';

    for (const field of [bellSelect, bellCount, bellSpeak]) field.disabled = !on;
    bellTest.disabled = false;
    bellBadge.textContent = bellSummary();
    bellBadge.dataset.state = on ? 'on' : 'off';
    if (bellResetBtn) bellResetBtn.hidden = Object.keys(localBell).length === 0;

    /* 教师端选的音色是那台电脑上的语音标识，教室大屏/学生平板未必装着同一个。
       这里提前算一次匹配结果，说不通就明说，免得老师以为「又没读后台」。 */
    const wanted = activePolicy.voiceURI || activePolicy.voiceName;
    const picked = wanted ? pickVoice({ voiceURI: activePolicy.voiceURI, voiceName: activePolicy.voiceName }) : { exact: true };
    const voiceFit = $('#ecd-bell-voicefit');
    if (voiceFit) {
      const missing = Boolean(wanted) && Boolean(picked.voice) && !picked.exact;
      voiceFit.hidden = !missing;
      voiceFit.textContent = missing
        ? `本机没有安装教师端选的那个播音员音色，播报已自动匹配最接近的普通话播音（提示语内容不受影响）。`
        : '';
    }
  }

  function updateSlogan() {
    const managed = activePolicy.slogan;
    if (managed || slogan.readOnly || document.activeElement !== slogan) slogan.value = managed || localSlogan;
    slogan.readOnly = Boolean(managed);
    $('#ecd-slogan-managed').hidden = !managed;
    fsSlogan.textContent = managed || localSlogan;
  }

  function buildMidTriggers(totalSeconds) {
    const mids = (activePolicy.rules || []).filter(r => r.kind === 'mid' && r.enabled);
    return mids.map((rule, idx) => {
      const threshold = rule.mode === 'elapsed'
        ? totalSeconds - rule.minutes * 60
        : rule.minutes * 60;
      return { id: `${rule.mode}:${rule.minutes}:${idx}`, threshold, rule };
    }).filter(item => item.threshold > 0 && item.threshold < totalSeconds)
      .sort((a, b) => b.threshold - a.threshold);
  }

  function broadcastRule(rule, fallbackText) {
    const message = (rule?.text || fallbackText || '').trim();
    if (message) showReminder(message);
    if (!soundEnabled() || !rule) return;
    void playCountdownBroadcast({
      bell: localBell.bell || rule.bell,
      count: Number(localBell.count) || rule.count,
      speak: speakFor(rule),
      text: message,
      sound: true,
      voiceURI: activePolicy.voiceURI,
      voiceName: activePolicy.voiceName,
      voiceRate: activePolicy.voiceRate,
      customBellData: activePolicy.customBell?.dataUrl || '',
    });
  }

  function updatePolicy(next) {
    activePolicy = normalizeCountdownPolicy(next);
    reminderSeconds = [...activePolicy.reminders, ...(activePolicy.exam15 ? [15] : [])]
      .map(minutes => minutes * 60).sort((a, b) => a - b);
    if (countdown) countdown.triggers = buildMidTriggers(countdown.seconds);

    const available = activePolicy.presets;
    if (!available.includes(quickMinutes)) quickMinutes = available[0];
    if (presets.children.length !== available.length || available.some((minutes, index) =>
      Number(presets.children[index].dataset.minutes) !== minutes)) {
      presets.replaceChildren(...available.map(minutes => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.minutes = minutes;
        button.textContent = `${minutes} 分钟`;
        return button;
      }));
    }
    const names = activePolicy.subjects;
    if (presetSubject.options.length !== names.length || names.some((name, index) =>
      presetSubject.options[index].value !== name)) {
      const selection = presetSubject.value || saved.presetSubject || saved.subject;
      presetSubject.replaceChildren(...names.map(name => new Option(name)));
      presetSubject.value = names.includes(selection) ? selection
        : names.find(name => Number.isInteger(activePolicy.subjectDurations[name])) || names[0] || '';
    }
    presetSubject.disabled = !names.length;
    if (subjectDatalist.children.length !== names.length
      || names.some((name, index) => subjectDatalist.children[index].value !== name)) {
      subjectDatalist.replaceChildren(...names.map(name => new Option(name)));
    }
    updateSlogan();
    applyColor();
    syncBellPanel();
    renderDraft(false);
  }

  function activate(tab) {
    mode = tab.dataset.mode;
    for (const candidate of tabs) {
      const selected = candidate === tab;
      candidate.setAttribute('aria-selected', selected);
      candidate.tabIndex = selected ? 0 : -1;
      const panel = $(`#${candidate.getAttribute('aria-controls')}`);
      panel.hidden = !selected;
      panel.inert = !selected;
    }
    renderDraft();
  }

  function openFullscreen() {
    fsOverlay.classList.add('show');
    try { document.documentElement.requestFullscreen?.().catch(() => {}); } catch {}
  }

  function closeFullscreen() {
    fsOverlay.classList.remove('show');
    try { if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}); } catch {}
  }

  function onFullscreenChange() {
    if (!document.fullscreenElement) fsOverlay.classList.remove('show');
  }

  function clearReminder() {
    clearTimeout(reminderTimeout);
    toast.classList.remove('show');
  }
  toastClose.onclick = clearReminder;

  function showReminder(message) {
    clearTimeout(reminderTimeout);
    toastText.textContent = message;
    toast.classList.add('show');
    reminderTimeout = setTimeout(clearReminder, 15000);
  }

  function tick() {
    if (countdown?.state !== 'running') return;
    const remaining = Math.max(0, Math.ceil((countdown.endAt - Date.now()) / 1000));
    if (!remaining) {
      countdown.state = 'done';
      clearInterval(interval);
      const endRule = (activePolicy.rules || []).find(r => r.kind === 'end');
      if (!endRule || endRule.enabled) {
        broadcastRule(endRule, activePolicy.endText || DEFAULT_END_TEXT);
      } else {
        clearReminder();
      }
      /* 用户 12-11 裁决：自动全屏挪到「点开始」那一刻（resume 里），到点不再强制全屏 */
    } else {
      const triggers = countdown.triggers || (countdown.triggers = buildMidTriggers(countdown.seconds));
      const fired = countdown.fired || (countdown.fired = new Set());
      const hit = triggers.find(item => !fired.has(item.id) && countdown.remaining > item.threshold && remaining <= item.threshold);
      if (hit) {
        fired.add(hit.id);
        broadcastRule(hit.rule, defaultMidRuleText(hit.rule.mode, hit.rule.minutes));
      }
    }
    countdown.remaining = remaining;
    render();
  }

  function resume() {
    if (activePolicy.sound) void enableCountdownBell();
    countdown.state = 'running';
    countdown.endAt = Date.now() + countdown.remaining * 1000;
    clearInterval(interval);
    interval = setInterval(tick, 250);
    /* 勾了「考试开始后自动进入全屏」：点「开始」这一下就铺满全屏（借用户手势才允许 requestFullscreen） */
    if (activePolicy.autoFull && !fsOverlay.classList.contains('show')) openFullscreen();
    render();
  }

  function validateSettings() {
    const selection = draft();
    if (selection.error) {
      if (fsOverlay.classList.contains('show')) closeFullscreen();
      feedback.textContent = selection.error;
      selection.field?.focus();
      return;
    }
    feedback.textContent = '';
    if (mode === 'manual') savePrefs({ manualSubject: selection.subject, startTime: clockOf(startHour, startMinute), endTime: clockOf(endHour, endMinute) });
    return selection;
  }

  function confirmSettings() {
    const selection = validateSettings();
    if (!selection) return;
    confirmed = selection;
    reset();
    feedback.textContent = '设置已确认，请点击“开始”。';
    feedback.style.color = 'var(--ecd-accent)';
  }

  function start() {
    const next = draft();
    if (confirmed && (next.seconds !== confirmed.seconds || next.subject !== confirmed.subject)) {
      if (fsOverlay.classList.contains('show')) closeFullscreen();
      feedback.textContent = '请先点击“确定”应用新的时长或科目。';
      return;
    }
    const selection = validateSettings();
    if (!selection) return;
    confirmed = selection;
    clearReminder();
    stopCountdownBell();
    countdown = {
      subject: selection.subject,
      seconds: selection.seconds,
      remaining: selection.seconds,
      triggers: buildMidTriggers(selection.seconds),
      fired: new Set(),
    };
    resume();
    const startRule = (activePolicy.rules || []).find(r => r.kind === 'start');
    if (!startRule || startRule.enabled) {
      broadcastRule(startRule, activePolicy.startText || DEFAULT_START_TEXT);
    }
  }

  function pauseOrResume() {
    if (countdown?.state === 'paused') resume();
    else if (countdown?.state === 'running') {
      stopCountdownBell();
      tick();
      if (countdown.state === 'running') countdown.state = 'paused';
      clearInterval(interval);
      render();
    }
  }

  function reset() {
    stopCountdownBell();
    clearInterval(interval);
    clearReminder();
    countdown = null;
    renderDraft();
  }

  tabs.forEach((tab, index) => {
    tab.onclick = () => activate(tab);
    tab.onkeydown = event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
        : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
      event.preventDefault();
      tabs[next].focus();
      activate(tabs[next]);
    };
  });
  presets.onclick = event => {
    const button = event.target.closest('[data-minutes]');
    if (!button) return;
    quickMinutes = Number(button.dataset.minutes);
    renderDraft();
  };
  presetSubject.onchange = () => { savePrefs({ presetSubject: presetSubject.value }); renderDraft(); };
  manualSubject.oninput = renderDraft;
  for (const select of [startHour, startMinute]) {
    select.onchange = () => { syncEndLimits('start'); renderDraft(); };
  }
  for (const select of [endHour, endMinute]) {
    select.onchange = () => { syncEndLimits('end'); renderDraft(); };
  }
  slogan.oninput = () => {
    if (slogan.readOnly) return;
    localSlogan = slogan.value.trim();
    fsSlogan.textContent = localSlogan;
    savePrefs({ slogan: localSlogan });
  };
  for (const button of colors) button.onclick = () => {
    localColor = button.dataset.color;
    savePrefs({ digitColor: localColor });
    applyColor();
  };

  /* 课堂端铃声播报：本机试听设置只写 sessionStorage，不改教师端下发策略 */
  const persistBell = () => { saveSessionBell(localBell); syncBellPanel(); };
  const clearLocalBell = () => {
    localBell = {};
    persistBell();
    showReminder('已恢复为教师端下发的铃声与播报设置');
  };
  if (bellResetBtn) bellResetBtn.onclick = clearLocalBell;
  bellSound.onchange = () => {
    if (bellSound.checked) localBell.sound = true;
    else { localBell.sound = false; stopCountdownBell(); }
    persistBell();
  };
  bellSelect.onchange = () => {
    if (bellSelect.value) localBell.bell = bellSelect.value;
    else delete localBell.bell;
    persistBell();
  };
  bellCount.onchange = () => {
    if (bellCount.value) localBell.count = Number(bellCount.value);
    else delete localBell.count;
    persistBell();
  };
  bellSpeak.onchange = () => {
    const value = bellSpeak.value;
    if (value === 'off') {
      localBell.speak = 'off';
      delete localBell.text;
    } else if (value.startsWith('text:')) {
      const rule = textRules()[Number(value.slice(5))];
      /* 选某句提示语只用来试听，不接管正式播报，免得考场上串词 */
      if (rule) localBell.text = rule.text;
      delete localBell.speak;
    } else if (value === 'custom') {
      /* 保留已有自定义文本 */
    } else {
      delete localBell.speak;
      delete localBell.text;
    }
    persistBell();
  };
  bellTest.onclick = async () => {
    void enableCountdownBell();
    if (bellTest.disabled) return;
    bellTest.disabled = true;
    const label = bellTest.textContent;
    bellTest.textContent = '试听中…';
    try {
      const rule = startRuleOf();
      const text = (localBell.text || rule?.text || activePolicy.startText || DEFAULT_START_TEXT).trim();
      await playCountdownBroadcast({
        bell: effectiveBell(),
        count: effectiveCount(),
        speak: effectiveSpeak(),
        text,
        sound: true,
        voiceURI: activePolicy.voiceURI,
        voiceName: activePolicy.voiceName,
        voiceRate: activePolicy.voiceRate,
        customBellData: activePolicy.customBell?.dataUrl || '',
      });
    } finally {
      bellTest.textContent = label;
      bellTest.disabled = false;
    }
  };
  $('#ecd-confirm-btn').onclick = confirmSettings;
  $('#ecd-start').onclick = start;
  fs('#ecd-fs-start').onclick = start;
  $('#ecd-fs-btn').onclick = openFullscreen;
  fs('#ecd-fs-exit').onclick = closeFullscreen;
  for (const button of pauseButtons) button.onclick = pauseOrResume;
  for (const button of resetButtons) button.onclick = reset;

  const onKeyDown = event => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey
      || event.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    const key = event.key.toLowerCase();
    if (event.code === 'Space') {
      if (event.target?.closest?.('button, a, summary')) return;
      event.preventDefault();
      pauseOrResume();
    } else if (key === 'r') reset();
    else if (key === 'f') fsOverlay.classList.contains('show') ? closeFullscreen() : openFullscreen();
    else if (key === 'escape' && fsOverlay.classList.contains('show')) closeFullscreen();
  };
  window.addEventListener('keydown', onKeyDown);
  document.addEventListener('fullscreenchange', onFullscreenChange);

  updatePolicy(policy);

  /* 【PC 一屏装完】桌面显示器（1366/1536/1920 这类）上，设置面板比一屏高 200~400px，
     「确定」要往下滚才看得见，左侧大屏也被右栏内容拉得很长。
     这里把整块的高度锁到「视口剩余高度」，右栏自己滚、底部按钮常驻；
     手机（<1024）保持原来的整页滚动，什么都不改。 */
  const rootEl = container.querySelector('.ecd-root');
  const lockHeight = () => {
    if (!rootEl || !rootEl.isConnected) return;
    if (window.innerWidth < 1024) { rootEl.style.height = ''; return; }
    /* 这里用相对视口的 top 估算剩余空间：页面顶部若已滚走，rect.top 会变小，
       所以按「文档中的位置」算，保证不随滚动抖动。 */
    const top = rootEl.getBoundingClientRect().top + window.scrollY;
    /* 18 不够：页面底部还有 s-wrap 的 padding-bottom，留 42 才不会多出 20 来 px 的整页滚动 */
    const avail = Math.round(window.innerHeight - top - 42);
    rootEl.style.height = Math.max(420, avail) + 'px';
  };
  lockHeight();
  window.addEventListener('resize', lockHeight);
  /* 字体/数据都加载完后高度还会变一次（比如铃音下拉填值） */
  setTimeout(lockHeight, 220);

  const unmount = () => {
    stopCountdownBell();
    clearInterval(interval);
    clearReminder();
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('resize', lockHeight);
    document.removeEventListener('fullscreenchange', onFullscreenChange);
    if (fsOverlay.classList.contains('show')) closeFullscreen();
    document.title = originalTitle;
    toast.remove();
    fsOverlay.remove();
  };
  return { unmount, updatePolicy };
}
