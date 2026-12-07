import { COUNTDOWN_BELL_NAMES, MAX_BELL_REPEATS, normalizeCountdownPolicy } from './exam-countdown-policy.mjs';
import { playCountdownBell, stopCountdownBell } from './countdown-bell.mjs';

const MAX_PRESETS = 12;
const FIELD_IDS = {
  slogan: 'slogan', sound: 'sound', bell: 'bell', bellCount: 'bell-count',
  startText: 'start-message', reminderText: 'reminder-message', endText: 'end-message',
  exam15: 'exam15', autoFull: 'auto-full', reminders: 'reminders',
};

function editorValues(policy) {
  return {
    ...policy,
    presets: [...policy.presets],
    subjects: policy.subjects.map(name => [name, Object.hasOwn(policy.subjectDurations, name) ? policy.subjectDurations[name] : null]),
    reminders: policy.reminders.join(', '),
  };
}

export function renderCountdownSettings(container, { policy, savePolicy }) {
  let saved = editorValues(normalizeCountdownPolicy(policy));
  let draft = structuredClone(saved);
  let selected = 0;
  let saving = false;
  let previewing = false;
  container.innerHTML = `
    <form class="cda-admin" novalidate>
      <div class="cda-toolbar">
        <span id="cd-status" role="status"></span>
        <button type="button" class="btn ghost sm" id="cd-undo">撤销未保存修改</button>
        <button type="submit" class="btn primary sm" id="cd-save">保存设置</button>
      </div>
      <div class="cda-viewport" tabindex="0" role="region" aria-label="倒计时设置内容">
      <div class="cda-admin-layout">

 <div class="cda-config-stack cda-subject-stack">
  <section class="cda-card" aria-labelledby="cd-slogan-title">
   <div class="cda-card-head"><h2 id="cd-slogan-title"><label for="cd-slogan">全屏顶部标语</label></h2></div>
   <div class="cda-pad"><input id="cd-slogan" maxlength="32" placeholder="留空时课堂端可自行填写"><div class="cda-screen-preview" id="cd-slogan-preview" aria-label="投屏顶部标语预览"></div></div>
  </section>
  <section class="cda-card" aria-labelledby="cd-subjects-title">
   <div class="cda-card-head"><div><h2 id="cd-subjects-title">考试科目</h2><p>用于课堂端的「默认时长」。</p></div><button type="button" class="btn primary sm" id="cd-subject-add">＋ 新增科目</button></div>
   <table class="cda-subjects"><thead><tr><th scope="col">考试科目</th><th scope="col">默认时长（分钟）</th><th scope="col">操作</th></tr></thead><tbody id="cd-subjects"></tbody></table>
   <div class="cda-subject-footer" id="cd-subject-count"></div>
  </section>
 </div>
 <div class="cda-config-stack cda-settings-stack">
  <section class="cda-card" aria-labelledby="cd-quick-title">
   <div class="cda-card-head"><div><h2 id="cd-quick-title">快捷时长</h2><p>按课堂端的显示顺序排列，第一项为默认。</p></div><button type="button" class="btn ghost sm" id="cd-preset-add">＋ 新增</button></div>
   <div class="cda-pad">
    <div class="cda-quick-grid" id="cd-presets" role="group" aria-label="快捷时长"></div>
    <div class="cda-quick-edit"><input id="cd-preset-value" type="number" min="1" max="5999" step="1" aria-label="所选快捷时长（分钟）"><span class="cda-subtle cda-hint" id="cd-quick-hint"></span><button type="button" class="btn ghost sm" id="cd-move-up">上移</button><button type="button" class="btn ghost sm" id="cd-move-down">下移</button><button type="button" class="btn ghost sm" id="cd-preset-sort">按时长升序</button><button type="button" class="btn ghost sm cda-danger" id="cd-delete-quick">删除</button></div>
   </div>
  </section>
  <section class="cda-card" aria-labelledby="cd-bell-title">
   <div class="cda-card-head">
    <h2 id="cd-bell-title">铃声设置</h2>
    <label class="cda-inline cda-subtle"><input type="checkbox" id="cd-sound">播放铃声</label>
   </div>
   <div class="cda-pad">
    <div class="cda-bell-grid">
     <label class="cda-label">选择铃声
      <select id="cd-bell">${Object.entries(COUNTDOWN_BELL_NAMES).map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select>
     </label>
     <label class="cda-label">播放次数
      <select id="cd-bell-count">${Array.from({ length: MAX_BELL_REPEATS }, (_, index) => `<option value="${index + 1}">${index + 1} 次</option>`).join('')}</select>
     </label>
     <button type="button" class="btn ghost sm" id="cd-preview-bell">试听</button>
    </div>
   </div>
  </section>
  <section class="cda-card" aria-labelledby="cd-reminder-text-title">
   <div class="cda-card-head"><h2 id="cd-reminder-text-title">提示文字</h2></div>
   <div class="cda-pad cda-message-grid">
    <label class="cda-label cda-message-field">考试开始<input id="cd-start-message" maxlength="100" placeholder="考试开始，请开始答题"></label>
    <label class="cda-label cda-message-field">计时中提醒<input id="cd-reminder-message" maxlength="100" placeholder="留空时显示剩余分钟数"></label>
    <label class="cda-label cda-message-field">考试结束<input id="cd-end-message" maxlength="100" placeholder="考试结束，请停止作答"></label>
   </div>
  </section>
  <section class="cda-card" aria-labelledby="cd-timing-title">
   <div class="cda-card-head"><h2 id="cd-timing-title">提醒时机</h2></div>
   <div class="cda-pad">
    <label class="cda-label cda-message-field">其他提醒（剩余分钟）<input id="cd-reminders" placeholder="例如：30, 10, 5"></label>
    <div class="cda-toggles"><label class="cda-inline"><input type="checkbox" id="cd-exam15">剩余 15 分钟提醒</label><label class="cda-inline"><input type="checkbox" id="cd-auto-full">到点进入全屏</label></div>
   </div>
  </section>
 </div>
      </div>
      </div>
      <p id="cd-feedback" class="cda-feedback" role="alert"></p>
    </form>`;
  const form = container.querySelector('form');
  const field = id => form.querySelector('#cd-' + id);
  const subjects = field('subjects');
  const presets = field('presets');
  const presetValue = field('preset-value');
  const feedback = field('feedback');
  const status = field('status');
  const preview = field('preview-bell');
  const addSubject = field('subject-add');

  function statusText(message) {
    const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
    status.dataset.dirty = dirty;
    status.textContent = message || (dirty ? '有未保存的修改' : '');
    field('undo').disabled = saving || !dirty;
  }

  function change() {
    feedback.textContent = '';
    statusText();
  }

  function renderSubjects() {
    const rows = draft.subjects.map(([name, minutes], index) => {
      const row = document.createElement('tr');
      const nameInput = document.createElement('input');
      nameInput.maxLength = 16;
      nameInput.placeholder = '输入科目名称';
      nameInput.value = name;
      nameInput.setAttribute('aria-label', `第 ${index + 1} 项科目`);
      nameInput.oninput = () => { draft.subjects[index][0] = nameInput.value; change(); };
      row.insertCell().append(nameInput);

      const duration = document.createElement('input');
      duration.type = 'number';
      duration.min = '1';
      duration.max = '5999';
      duration.step = '1';
      duration.value = Number.isFinite(minutes) ? String(minutes) : '';
      duration.setAttribute('aria-label', `第 ${index + 1} 项科目时长（分钟）`);
      duration.oninput = () => {
        draft.subjects[index][1] = !duration.value && !duration.validity.badInput ? null : (duration.valueAsNumber || 0);
        change();
      };
      row.insertCell().append(duration);

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn ghost sm cda-danger';
      del.textContent = '删除';
      del.setAttribute('aria-label', `删除第 ${index + 1} 项科目`);
      del.onclick = () => {
        draft.subjects.splice(index, 1);
        renderSubjects();
        const next = subjects.children[index] || subjects.lastElementChild;
        (next?.querySelector('input') || addSubject).focus();
        change();
      };
      row.insertCell().append(del);
      return row;
    });
    subjects.replaceChildren(...rows);
    if (!rows.length) {
      const cell = subjects.insertRow().insertCell();
      cell.colSpan = 3;
      cell.className = 'cd-empty';
      cell.textContent = '暂无科目，可点击「新增科目」添加。';
    }
    field('subject-count').textContent = `共 ${rows.length} 门科目。时长可留空，课堂端可用手动输入。`;
  }

  function renderQuick(updateInput = true) {
    presets.replaceChildren(...draft.presets.map((minutes, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = Number.isFinite(minutes) ? `${minutes} 分钟` : '待填写';
      button.setAttribute('aria-pressed', index === selected);
      button.onclick = () => { selected = index; renderQuick(); presets.children[index].focus(); };
      return button;
    }));
    if (updateInput) presetValue.value = Number.isFinite(draft.presets[selected]) ? String(draft.presets[selected]) : '';
    field('quick-hint').textContent = selected === 0 ? '默认时长' : '分钟';
    field('move-up').disabled = selected === 0;
    field('move-down').disabled = selected === draft.presets.length - 1;
    field('delete-quick').disabled = draft.presets.length === 1;
    field('preset-add').disabled = draft.presets.length >= MAX_PRESETS;
    field('preset-sort').disabled = draft.presets.length === 1;
  }

  function updateSlogan() {
    const output = field('slogan-preview');
    output.textContent = draft.slogan.trim();
    output.hidden = !output.textContent;
  }

  function render() {
    renderSubjects();
    renderQuick();
    for (const [name, id] of Object.entries(FIELD_IDS)) {
      const input = field(id);
      if (input.type === 'checkbox') input.checked = draft[name];
      else input.value = draft[name];
    }
    updateSlogan();
  }

  for (const [name, id] of Object.entries(FIELD_IDS)) {
    const input = field(id);
    input.oninput = () => {
      draft[name] = input.type === 'checkbox' ? input.checked : name === 'bellCount' ? Number(input.value) : input.value;
      if (name === 'slogan') updateSlogan();
      change();
    };
  }
  addSubject.onclick = () => {
    draft.subjects.push(['', null]);
    renderSubjects();
    subjects.lastElementChild.querySelector('input').focus();
    change();
  };
  field('preset-add').onclick = () => {
    draft.presets.push(null);
    selected = draft.presets.length - 1;
    renderQuick();
    presetValue.focus();
    change();
  };
  presetValue.oninput = () => {
    draft.presets[selected] = Number.isNaN(presetValue.valueAsNumber) ? null : presetValue.valueAsNumber;
    renderQuick(false);
    change();
  };
  function move(step) {
    const next = selected + step;
    [draft.presets[selected], draft.presets[next]] = [draft.presets[next], draft.presets[selected]];
    selected = next;
    renderQuick();
    change();
    const button = field(step < 0 ? 'move-up' : 'move-down');
    (button.disabled ? presetValue : button).focus();
  }
  field('move-up').onclick = () => move(-1);
  field('move-down').onclick = () => move(1);
  field('preset-sort').onclick = () => {
    const value = draft.presets[selected];
    draft.presets.sort((a, b) => (a ?? Infinity) - (b ?? Infinity));
    selected = draft.presets.indexOf(value);
    renderQuick();
    change();
  };
  field('delete-quick').onclick = () => {
    draft.presets.splice(selected, 1);
    selected = Math.min(selected, draft.presets.length - 1);
    renderQuick();
    presetValue.focus();
    change();
  };
  field('undo').onclick = () => {
    draft = structuredClone(saved);
    selected = 0;
    render();
    feedback.textContent = '';
    statusText('已撤销修改');
  };

  preview.onclick = async () => {
    previewing = true;
    preview.disabled = true;
    preview.textContent = '试听中';
    const duration = await playCountdownBell(draft.bell, draft.bellCount);
    if (duration) await new Promise(resolve => setTimeout(resolve, Math.ceil(duration * 1000)));
    else feedback.textContent = '当前浏览器无法试听铃声。';
    previewing = false;
    preview.disabled = saving;
    preview.textContent = '试听';
  };

  const validMinutes = value => Number.isInteger(value) && value >= 1 && value <= 5999;
  form.onsubmit = async event => {
    event.preventDefault();
    if (saving) return;
    feedback.textContent = '';
    const subjectNames = draft.subjects.map(([name]) => name.trim());
    const times = draft.reminders.trim().split(/[,，、\s]+/).filter(Boolean);
    const invalidPreset = draft.presets.findIndex(minutes => !validMinutes(minutes));
    if (invalidPreset >= 0) {
      feedback.textContent = '快捷时长请填写 1 至 5999 的整数分钟。';
      selected = invalidPreset;
      renderQuick();
      presetValue.focus();
      return;
    }
    if (new Set(draft.presets).size !== draft.presets.length) {
      feedback.textContent = '快捷时长有重复，请调整后保存。';
      return;
    }
    const invalidSubject = subjectNames.findIndex((name, index) => !name || subjectNames.indexOf(name) !== index);
    if (invalidSubject >= 0) {
      feedback.textContent = '请填写科目名称，并确保每个科目只出现一次。';
      subjects.children[invalidSubject].querySelector('input').focus();
      return;
    }
    const invalidDuration = draft.subjects.findIndex(([, time]) => time !== null && !validMinutes(time));
    if (invalidDuration >= 0) {
      feedback.textContent = '科目时长请填写 1 至 5999 的整数分钟，或留空。';
      subjects.children[invalidDuration].querySelector('input[type="number"]').focus();
      return;
    }
    if (times.some(time => !/^\d+$/.test(time) || !validMinutes(Number(time)) || Number(time) === 15)
      || new Set(times.map(Number)).size > 12) {
      feedback.textContent = '其他提醒请填写最多 12 个整数分钟，15 分钟请用开关设置。';
      field('reminders').focus();
      return;
    }

    const next = normalizeCountdownPolicy({
      ...draft,
      subjects: subjectNames,
      subjectDurations: Object.fromEntries(draft.subjects.flatMap(([, minutes], index) =>
        minutes === null ? [] : [[subjectNames[index], minutes]])),
      reminders: times.map(Number),
    });
    const controls = Array.from(form.elements).filter(control => !control.disabled && control !== preview);
    controls.forEach(control => { control.disabled = true; });
    saving = true;
    preview.disabled = true;
    statusText('正在保存…');
    let message = '';
    try {
      const synced = await savePolicy(next);
      saved = editorValues(next);
      draft = structuredClone(saved);
      render();
      message = synced ? '已保存到云端' : '已保存在本机';
    } catch (error) {
      feedback.textContent = error.message || '保存失败，请重试。';
    } finally {
      saving = false;
      controls.forEach(control => { control.disabled = false; });
      preview.disabled = previewing;
      statusText(message);
    }
  };

  render();
  statusText();
  return stopCountdownBell;
}
