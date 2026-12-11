import {
  COUNTDOWN_BELL_NAMES, COUNTDOWN_BELL_TAGS, MAX_BELL_REPEATS, MAX_CUSTOM_BELL_LENGTH,
  MAX_MID_RULES, defaultMidRuleText, normalizeCountdownPolicy,
} from './exam-countdown-policy.mjs';
import {
  listMandarinVoices, playCountdownBell, playCountdownBroadcast, stopCountdownBell,
} from './countdown-bell.mjs';

const MAX_PRESETS = 12;

function editorValues(policy) {
  return {
    ...policy,
    presets: [...policy.presets],
    subjects: policy.subjects.map(name => [
      name,
      Object.hasOwn(policy.subjectDurations, name) ? policy.subjectDurations[name] : null,
    ]),
    rules: policy.rules.map(rule => ({ ...rule })),
    customBell: policy.customBell ? { ...policy.customBell } : null,
  };
}

export function renderCountdownSettings(container, { policy, savePolicy }) {
  let saved = editorValues(normalizeCountdownPolicy(policy));
  let draft = structuredClone(saved);
  let selected = 0;
  let saving = false;
  let playingTimer;

  const bellEntries = Object.entries(COUNTDOWN_BELL_NAMES);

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
              <div class="cda-pad">
                <input id="cd-slogan" maxlength="32" placeholder="留空时课堂端可自行填写">
                <div class="cda-screen-preview" id="cd-slogan-preview" aria-label="投屏顶部标语预览"></div>
              </div>
            </section>
            <section class="cda-card" aria-labelledby="cd-subjects-title">
              <div class="cda-card-head">
                <div><h2 id="cd-subjects-title">考试科目</h2><p>用于课堂端的「默认时长」。</p></div>
                <button type="button" class="btn primary sm" id="cd-subject-add">＋ 新增科目</button>
              </div>
              <table class="cda-subjects">
                <thead><tr><th scope="col">考试科目</th><th scope="col">默认时长（分钟）</th><th scope="col">操作</th></tr></thead>
                <tbody id="cd-subjects"></tbody>
              </table>
              <div class="cda-subject-footer" id="cd-subject-count"></div>
            </section>
          </div>

          <div class="cda-config-stack cda-settings-stack">
            <section class="cda-card" aria-labelledby="cd-quick-title">
              <div class="cda-card-head">
                <div><h2 id="cd-quick-title">快捷时长</h2><p>按课堂端的显示顺序排列，第一项为默认。</p></div>
                <button type="button" class="btn ghost sm" id="cd-preset-add">＋ 新增</button>
              </div>
              <div class="cda-pad">
                <div class="cda-quick-grid" id="cd-presets" role="group" aria-label="快捷时长"></div>
                <div class="cda-quick-edit">
                  <input id="cd-preset-value" type="number" min="1" max="5999" step="1" aria-label="所选快捷时长（分钟）">
                  <span class="cda-subtle cda-hint" id="cd-quick-hint"></span>
                  <button type="button" class="btn ghost sm" id="cd-move-up">上移</button>
                  <button type="button" class="btn ghost sm" id="cd-move-down">下移</button>
                  <button type="button" class="btn ghost sm" id="cd-preset-sort">按时长升序</button>
                  <button type="button" class="btn ghost sm cda-danger" id="cd-delete-quick">删除</button>
                </div>
              </div>
            </section>

            <section class="cda-card cda-broadcast-card" aria-labelledby="cd-broadcast-title">
              <div class="cda-card-head">
                <div>
                  <h2 id="cd-broadcast-title">考试提醒与铃声</h2>
                  <p>按高考考场与车站广播模式，为开考、考中提醒、交卷分别设置前奏铃声并朗读提示语。</p>
                </div>
                <div class="cda-head-actions">
                  <label class="cda-inline cda-subtle"><input type="checkbox" id="cd-sound">开启声音播报</label>
                  <button type="button" class="btn ghost sm" id="cd-stop-audio">停止试听</button>
                  <button type="button" class="btn primary sm" id="cd-rule-add">＋ 新增考中提醒</button>
                </div>
              </div>
              <div class="cda-pad cda-broadcast-pad">
                <div class="cda-pa-bar">
                  <label class="cda-label">播音员音色
                    <select id="cd-voice"></select>
                  </label>
                  <label class="cda-label">播报语速
                    <select id="cd-voice-rate">
                      <option value="0.88">沉稳慢速</option>
                      <option value="0.96">考场标准</option>
                      <option value="1.05">自然稍快</option>
                    </select>
                  </label>
                  <div class="cda-custom-bell-box">
                    <span class="cda-label-text">自定义音频</span>
                    <div class="cda-custom-bell-btns">
                      <input type="file" id="cd-bell-file" accept="audio/*" hidden>
                      <button type="button" class="btn ghost sm" id="cd-upload-bell">导入铃声</button>
                      <button type="button" class="btn ghost sm cda-danger" id="cd-clear-bell" hidden>移除</button>
                    </div>
                  </div>
                </div>

                <details class="cda-audition-drawer" open>
                  <summary>
                    <span>12 种高考考点 / 车站广播音试听台（点击即听铃声）</span>
                    <span id="cd-playing-status" class="cda-playing-status" role="status"></span>
                  </summary>
                  <div class="cda-bell-pad" id="cd-bell-pad" role="group" aria-label="12种内置广播铃声试听"></div>
                </details>

                <div class="cda-rules-list" id="cd-rules-list" aria-label="考试提醒节点规则"></div>

                <div class="cda-rules-foot">
                  <label class="cda-inline" title="勾选后，老师点「开始」计时就自动铺满全屏"><input type="checkbox" id="cd-auto-full">考试开始后自动进入全屏</label>
                  <span class="cda-subtle">勾选「读提示语」后，铃响完会自动用普通话朗读；右上角次数指铃声 + 播报合计遍数，选 2 次即「铃→播报」走两遍。</span>
                </div>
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
  const rulesHost = field('rules-list');
  const bellPad = field('bell-pad');
  const voiceSelect = field('voice');
  const voiceRateSelect = field('voice-rate');
  const bellFileInput = field('bell-file');
  const uploadBellBtn = field('upload-bell');
  const clearBellBtn = field('clear-bell');
  const playingStatus = field('playing-status');
  const feedback = field('feedback');
  const status = field('status');
  const addSubject = field('subject-add');
  const addRuleBtn = field('rule-add');

  function setPlayingHint(text, durationMs = 0) {
    clearTimeout(playingTimer);
    playingStatus.textContent = text;
    if (durationMs > 0) {
      playingTimer = setTimeout(() => { playingStatus.textContent = ''; }, durationMs);
    }
  }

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

  function populateVoices() {
    const voices = listMandarinVoices();
    const current = draft.voiceURI || '';
    const options = [new Option('系统默认普通话播音', '')];
    for (const v of voices) {
      const label = String(v.name || v.voiceURI).replace(/Microsoft |Google |Online \(Natural\) - /g, '');
      options.push(new Option(label, v.voiceURI || v.name));
    }
    if (current && !options.some(opt => opt.value === current)) {
      options.push(new Option(`${draft.voiceName || current}（本机未安装）`, current));
    }
    voiceSelect.replaceChildren(...options);
    voiceSelect.value = current;
  }

  function renderBellPad() {
    bellPad.replaceChildren(...bellEntries.map(([id, name], idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cda-bell-chip';
      const title = document.createElement('span');
      title.className = 'cda-bell-chip-name';
      title.textContent = `${idx + 1}. ${name}`;
      const tag = document.createElement('small');
      tag.textContent = COUNTDOWN_BELL_TAGS[id] || '';
      btn.append(title, tag);
      btn.onclick = async () => {
        setPlayingHint(`正在试听：${name}`);
        const seconds = await playCountdownBell(id, 1);
        if (seconds === false) {
          feedback.textContent = '当前浏览器无法试听铃声。';
          setPlayingHint('');
        } else {
          setPlayingHint(`正在试听：${name}`, Math.ceil((Number(seconds) + 0.3) * 1000));
        }
      };
      return btn;
    }));
  }

  function bellSelectOptionsHtml() {
    const builtIn = bellEntries.map(([id, label], idx) => `<option value="${id}">${idx + 1}. ${label}</option>`).join('');
    const custom = draft.customBell
      ? `<option value="custom">自定义：${draft.customBell.name.replace(/[<>&"]/g, '')}</option>`
      : '';
    return `${builtIn}${custom}<option value="none">不响前奏铃（仅播报/文字）</option>`;
  }

  function renderCustomBellControls() {
    if (draft.customBell) {
      uploadBellBtn.textContent = `已导入：${draft.customBell.name}`;
      clearBellBtn.hidden = false;
    } else {
      uploadBellBtn.textContent = '导入铃声';
      clearBellBtn.hidden = true;
    }
  }

  function renderRules() {
    const midCount = draft.rules.filter(r => r.kind === 'mid').length;
    addRuleBtn.disabled = saving || midCount >= MAX_MID_RULES;
    const bellOptions = bellSelectOptionsHtml();

    const cards = draft.rules.map((rule, index) => {
      const card = document.createElement('div');
      card.className = 'cda-rule-card' + (rule.enabled ? '' : ' is-disabled');

      const top = document.createElement('div');
      top.className = 'cda-rule-top';

      const left = document.createElement('div');
      left.className = 'cda-rule-when';

      const enableChk = document.createElement('input');
      enableChk.type = 'checkbox';
      enableChk.checked = rule.enabled;
      enableChk.setAttribute('aria-label', `启用第 ${index + 1} 条提醒规则`);
      enableChk.onchange = () => {
        rule.enabled = enableChk.checked;
        card.classList.toggle('is-disabled', !rule.enabled);
        change();
      };
      left.append(enableChk);

      if (rule.kind === 'start' || rule.kind === 'end') {
        const badge = document.createElement('span');
        badge.className = 'cda-stage-badge' + (rule.kind === 'start' ? ' is-start' : ' is-end');
        badge.textContent = rule.kind === 'start' ? '刚开始考试时' : '考试结束交卷时';
        left.append(badge);
      } else {
        const modeSelect = document.createElement('select');
        modeSelect.className = 'cda-rule-mode';
        modeSelect.setAttribute('aria-label', '考中提醒计时方式');
        modeSelect.innerHTML = '<option value="remain">距结束剩余</option><option value="elapsed">开考后经过</option>';
        modeSelect.value = rule.mode;

        const minInput = document.createElement('input');
        minInput.type = 'number';
        minInput.min = '1';
        minInput.max = '5999';
        minInput.step = '1';
        minInput.className = 'cda-rule-minutes';
        minInput.value = Number.isFinite(rule.minutes) ? String(rule.minutes) : '';
        minInput.setAttribute('aria-label', '提醒分钟数');

        const unit = document.createElement('span');
        unit.className = 'cda-subtle';
        unit.textContent = '分钟';

        const syncAutoText = (prevMode, prevMin, nextMode, nextMin, msgInput) => {
          const oldAuto = defaultMidRuleText(prevMode, prevMin);
          if (!rule.text.trim() || rule.text.trim() === oldAuto) {
            rule.text = defaultMidRuleText(nextMode, nextMin);
            msgInput.value = rule.text;
          }
        };

        modeSelect.onchange = () => {
          const prevMode = rule.mode;
          rule.mode = modeSelect.value;
          const msgInput = card.querySelector('.cda-rule-text');
          if (msgInput && Number.isInteger(rule.minutes)) {
            syncAutoText(prevMode, rule.minutes, rule.mode, rule.minutes, msgInput);
          }
          change();
        };

        minInput.oninput = () => {
          const prevMin = rule.minutes;
          const nextMin = Number.isNaN(minInput.valueAsNumber) ? null : Math.trunc(minInput.valueAsNumber);
          rule.minutes = nextMin;
          const msgInput = card.querySelector('.cda-rule-text');
          if (msgInput && Number.isInteger(nextMin) && nextMin >= 1) {
            syncAutoText(rule.mode, prevMin, rule.mode, nextMin, msgInput);
          }
          change();
        };

        left.append(modeSelect, minInput, unit);
      }

      const right = document.createElement('div');
      right.className = 'cda-rule-controls';

      const bellSelect = document.createElement('select');
      bellSelect.className = 'cda-rule-bell';
      bellSelect.setAttribute('aria-label', '选择广播铃声');
      bellSelect.innerHTML = bellOptions;
      bellSelect.value = rule.bell === 'custom' && !draft.customBell ? 'hsr_dingdong' : rule.bell;
      rule.bell = bellSelect.value;

      const countSelect = document.createElement('select');
      countSelect.className = 'cda-rule-count';
      /* 用户 12-11 裁决：这里的次数是「铃声 + 播报」合起来的轮数，不是单算铃响。 */
      countSelect.setAttribute('aria-label', '铃声 + 播报的播放次数');
      countSelect.title = '铃声 + 播报各算一遍为一次，选 2 次就是 铃→播报→铃→播报';
      countSelect.innerHTML = Array.from({ length: MAX_BELL_REPEATS }, (_, i) => `<option value="${i + 1}">共${i + 1}次</option>`).join('');
      countSelect.value = String(rule.count || 1);
      countSelect.disabled = rule.bell === 'none';

      bellSelect.onchange = () => {
        rule.bell = bellSelect.value;
        countSelect.disabled = rule.bell === 'none';
        change();
      };
      countSelect.onchange = () => {
        rule.count = Number(countSelect.value) || 1;
        change();
      };

      const speakLabel = document.createElement('label');
      speakLabel.className = 'cda-inline cda-speak-toggle';
      const speakChk = document.createElement('input');
      speakChk.type = 'checkbox';
      speakChk.checked = rule.speak !== false;
      speakChk.onchange = () => {
        rule.speak = speakChk.checked;
        change();
      };
      speakLabel.append(speakChk, document.createTextNode('读提示语'));

      const testBtn = document.createElement('button');
      testBtn.type = 'button';
      testBtn.className = 'btn ghost sm';
      testBtn.textContent = '试听整套';
      testBtn.onclick = async () => {
        const bellLabel = rule.bell === 'none'
          ? '不响铃'
          : rule.bell === 'custom'
            ? (draft.customBell?.name || '自定义铃声')
            : (COUNTDOWN_BELL_NAMES[rule.bell] || '广播铃');
        setPlayingHint(`正在试听：${bellLabel}${rule.speak && rule.text.trim() ? ' + 语音播报' : ''}`);
        await playCountdownBroadcast({
          bell: rule.bell,
          count: rule.count,
          speak: rule.speak,
          text: rule.text,
          sound: true,
          voiceURI: draft.voiceURI,
          voiceRate: draft.voiceRate,
          customBellData: draft.customBell?.dataUrl || '',
        });
        setPlayingHint('');
      };

      right.append(bellSelect, countSelect, speakLabel, testBtn);

      if (rule.kind === 'mid') {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn ghost sm cda-danger';
        delBtn.textContent = '删除';
        delBtn.onclick = () => {
          draft.rules.splice(index, 1);
          renderRules();
          change();
        };
        right.append(delBtn);
      }

      top.append(left, right);

      const msgRow = document.createElement('label');
      msgRow.className = 'cda-rule-msg';
      const msgTitle = document.createElement('span');
      msgTitle.textContent = '播报词';
      const msgInput = document.createElement('input');
      msgInput.type = 'text';
      msgInput.maxLength = 120;
      msgInput.className = 'cda-rule-text';
      msgInput.value = rule.text;
      msgInput.placeholder = rule.kind === 'start'
        ? '考试开始，请开始答题'
        : rule.kind === 'end'
          ? '考试结束，请全体考生立即停止作答'
          : '留空时按分钟数自动生成提示语';
      msgInput.oninput = () => {
        rule.text = msgInput.value;
        change();
      };
      msgRow.append(msgTitle, msgInput);

      card.append(top, msgRow);
      return card;
    });

    rulesHost.replaceChildren(...cards);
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
      cell.className = 'cda-empty';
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
    populateVoices();
    renderCustomBellControls();
    renderBellPad();
    renderRules();
    field('slogan').value = draft.slogan;
    field('sound').checked = draft.sound;
    field('auto-full').checked = draft.autoFull;
    const rateStr = String(draft.voiceRate || 0.96);
    voiceRateSelect.value = Array.from(voiceRateSelect.options).some(o => o.value === rateStr) ? rateStr : '0.96';
    updateSlogan();
  }

  field('slogan').oninput = e => { draft.slogan = e.target.value; updateSlogan(); change(); };
  field('sound').onchange = e => { draft.sound = e.target.checked; change(); };
  field('auto-full').onchange = e => { draft.autoFull = e.target.checked; change(); };
  voiceSelect.onchange = () => {
    draft.voiceURI = voiceSelect.value;
    /* 同时记下可读名字：课堂端换一台电脑后 voiceURI 对不上，
       还能靠名字（如 Xiaoxiao / Yunxi）认出同一个音色。 */
    const option = voiceSelect.selectedOptions?.[0];
    draft.voiceName = voiceSelect.value ? String(option?.textContent || '').trim() : '';
    change();
  };
  voiceRateSelect.onchange = () => { draft.voiceRate = Number(voiceRateSelect.value) || 0.96; change(); };
  field('stop-audio').onclick = () => { stopCountdownBell(); setPlayingHint(''); };

  if (globalThis.speechSynthesis) {
    globalThis.speechSynthesis.addEventListener?.('voiceschanged', populateVoices);
  }

  uploadBellBtn.onclick = () => bellFileInput.click();
  bellFileInput.onchange = () => {
    const file = bellFileInput.files?.[0];
    bellFileInput.value = '';
    if (!file) return;
    if (file.size > 400 * 1024) {
      feedback.textContent = '自定义铃声音频请控制在 400KB 以内（建议 3～15 秒短音频），以便同步到各班课堂大屏。';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (dataUrl.length > MAX_CUSTOM_BELL_LENGTH) {
        feedback.textContent = '音频编码后体积过大，请换用更短的音频文件。';
        return;
      }
      const baseName = file.name.replace(/\.[^.]+$/, '').trim().slice(0, 24) || '自定义铃声';
      draft.customBell = { name: baseName, dataUrl };
      renderCustomBellControls();
      renderRules();
      change();
    };
    reader.onerror = () => { feedback.textContent = '读取音频文件失败，请重试。'; };
    reader.readAsDataURL(file);
  };

  clearBellBtn.onclick = () => {
    draft.customBell = null;
    for (const rule of draft.rules) {
      if (rule.bell === 'custom') rule.bell = 'hsr_dingdong';
    }
    renderCustomBellControls();
    renderRules();
    change();
  };

  addRuleBtn.onclick = () => {
    const usedRemain = new Set(draft.rules.filter(r => r.kind === 'mid' && r.mode === 'remain').map(r => r.minutes));
    const candidates = [15, 30, 10, 5, 45, 60, 20, 3, 1];
    const nextMin = candidates.find(m => !usedRemain.has(m)) || 25;
    const endIdx = draft.rules.findIndex(r => r.kind === 'end');
    const insertAt = endIdx >= 0 ? endIdx : draft.rules.length;
    draft.rules.splice(insertAt, 0, {
      kind: 'mid',
      enabled: true,
      mode: 'remain',
      minutes: nextMin,
      bell: 'hsr_dingdong',
      count: 1,
      speak: true,
      text: defaultMidRuleText('remain', nextMin),
    });
    renderRules();
    const cards = rulesHost.querySelectorAll('.cda-rule-card');
    cards[insertAt]?.querySelector('.cda-rule-minutes')?.focus();
    change();
  };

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
    stopCountdownBell();
    setPlayingHint('');
    draft = structuredClone(saved);
    selected = 0;
    render();
    feedback.textContent = '';
    statusText('已撤销修改');
  };

  const validMinutes = value => Number.isInteger(value) && value >= 1 && value <= 5999;
  form.onsubmit = async event => {
    event.preventDefault();
    if (saving) return;
    feedback.textContent = '';
    const subjectNames = draft.subjects.map(([name]) => name.trim());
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

    const seenRuleKeys = new Set();
    for (let i = 0; i < draft.rules.length; i++) {
      const rule = draft.rules[i];
      if (rule.kind !== 'mid') continue;
      if (!validMinutes(rule.minutes)) {
        feedback.textContent = '考中提醒时间请填写 1 至 5999 的整数分钟。';
        rulesHost.children[i]?.querySelector('.cda-rule-minutes')?.focus();
        return;
      }
      const key = `${rule.mode}:${rule.minutes}`;
      if (seenRuleKeys.has(key)) {
        feedback.textContent = '存在重复的考中提醒时间，请合并或修改分钟数后保存。';
        rulesHost.children[i]?.querySelector('.cda-rule-minutes')?.focus();
        return;
      }
      seenRuleKeys.add(key);
    }

    const next = normalizeCountdownPolicy({
      ...draft,
      subjects: subjectNames,
      subjectDurations: Object.fromEntries(draft.subjects.flatMap(([, minutes], index) =>
        minutes === null ? [] : [[subjectNames[index], minutes]])),
      rules: draft.rules.map(r => ({
        ...r,
        text: r.kind === 'mid' && !r.text.trim() ? defaultMidRuleText(r.mode, r.minutes) : r.text,
      })),
    });

    const controls = Array.from(form.elements).filter(control => !control.disabled);
    controls.forEach(control => { control.disabled = true; });
    saving = true;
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
      renderQuick(false);
      renderRules();
      statusText(message);
    }
  };

  render();
  statusText();
  return () => {
    clearTimeout(playingTimer);
    if (globalThis.speechSynthesis) {
      globalThis.speechSynthesis.removeEventListener?.('voiceschanged', populateVoices);
    }
    stopCountdownBell();
  };
}
