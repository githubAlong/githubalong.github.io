import { RELEASE_OPEN } from './grading-privacy.mjs';
import * as gradingUI from './ui.js';
const { registerView, onViewLeave, pageHead } = gradingUI;
import { MODEL, validateSuggestions, validScore, validateDraft } from './grading-api.mjs';
import { mountScan } from './grading-scan.js';
import { mountBatch } from './grading-batch.mjs';
import { checkGradingAccess, cloudUid } from './cloud.js';
import { requestGrading } from './cloud.js';

// Re-encode locally to omit filenames and camera metadata.
async function paperImage(file) {
  if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 5 * 1024 * 1024) throw new Error();
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally { bitmap.close(); }
}

registerView(function grading(main) {
  let enabled = false;
  main.innerHTML = pageHead('AI 阅卷', '逐题复核后确认成绩。班级批量锁定后可在本机续阅，单份和手动模式离开即清空。') + `
    <link rel="stylesheet" href="css/grading.css">
    <section class="grading" spellcheck="false" translate="no">
      <div class="gr-toolbar">
      <div class="gr-actions gr-modes">
        <button class="btn primary" data-scan-mode aria-pressed="true">整卷导入（图片 / PDF）</button>
        <button class="btn" data-batch-mode aria-pressed="false">班级批量</button>
        <button class="btn" data-entry-mode aria-pressed="false">手动逐题录入</button>
      </div>
      <span class="gr-model">${enabled ? '模型由阅卷后端指定' : '默认目标 · ' + MODEL.split('/').pop()}</span>
      </div>
      <div class="gr-info"><b></b><span></span></div>
      <button class="btn" type="button" data-access>检查教师授权（不发送试卷）</button>
      <div data-scan></div>
      <div data-batch hidden></div>
      <form autocomplete="off" hidden>
        <label>原卷应评题数（含小题，按顺序录入）<input data-required-count required type="number" min="1" max="50" step="1"></label>
        <div class="gr-list"></div>
        <div class="gr-actions">
          <button type="button" class="btn" data-add>＋ 添加题目</button>
          <button type="submit" class="btn primary">生成 AI 建议</button>
          <button type="button" class="btn" data-manual>手动评分</button>
        </div>
      </form>
      <p role="status"></p>
      <div class="gr-review" hidden>
        <h3>教师逐题复核</h3>
        <p>请逐题对照评分标准，独立填写教师分数并勾选复核。可逐题采用或修改建议。修改分数或理由后需重新复核。</p>
        <div class="gr-results"></div>
        <button class="btn primary" data-final disabled>确认最终成绩</button>
        <p class="gr-total" aria-live="polite"></p>
      </div>
    </section>`;
  const find = selector => main.querySelector(selector);
  const form = find('form');
  const list = find('.gr-list');
  const review = find('.gr-review');
  const results = find('.gr-results');
  const status = find('[role=status]');
  const final = find('[data-final]');
  const generate = find('[type=submit]');
  const total = find('.gr-total');
  function describe() {
    find('.gr-info b').textContent = enabled ? '试用期间仅限合成试卷' : (RELEASE_OPEN ? '请先检查教师授权' : 'AI 发送入口关闭 · 仅本地准备');
    find('.gr-info span').textContent = enabled
      ? '请遮挡姓名、学号和条码。识别时将三组图片经 Supabase 发送至 DeepInfra，评分时发送题目、参考答案、评分标准、满分、作答及逐题所选图片。建议仅供参考。'
      : '仅使用合成数据。启用后题文和处理图将经 Supabase 发往 DeepInfra，逐次确认才发送。重编码不能匿名化。';
  }
  describe();
  let pending;

  function reset() {
    pending?.abort();
    pending = null;
    generate.disabled = !enabled;
    review.hidden = true;
    results.replaceChildren();
    final.onclick = null;
    final.disabled = true;
    total.textContent = status.textContent = '';
  }
  form.oninput = reset;

  function renumber() {
    reset();
    find('[data-add]').disabled = list.children.length >= 50;
    Array.from(list.children).forEach((card, i) => {
      card.querySelector('strong').textContent = '第 ' + (i + 1) + ' 题';
      card.querySelector('button').disabled = list.children.length === 1;
    });
  }
  function add() {
    const card = document.createElement('section');
    card.innerHTML = `
      <div class="gr-actions"><strong></strong><button type="button" class="btn sm">删除本题</button></div>
      <div class="gr-grid">
        <label>题目<textarea name="question" required></textarea></label>
        <label>参考答案<textarea name="reference" required></textarea></label>
        <label>评分标准<textarea name="rubric" placeholder="列出各得分点及分值" required></textarea></label>
        <label>学生答案<textarea name="answer" placeholder="输入文字或选择下方试卷图片"></textarea></label>
      </div>
      <label>满分 <input name="maxScore" type="number" min="0.01" max="1000000" step="0.01" required></label>
      <label>本题附件（选填，单页 PDF ≤ 30 MB 或 JPG / PNG ≤ 5 MB）<input type="file" accept="image/png,image/jpeg,application/pdf,.pdf"></label>
      <img hidden alt="本题试卷预览"><button type="button" class="btn sm" hidden data-clear>移除图片</button>`;
    const file = card.querySelector('[type=file]');
    const preview = card.querySelector('img');
    const clear = card.querySelector('[data-clear]');
    clear.onclick = () => {
      reset();
      file.value = '';
      preview.removeAttribute('src');
      preview.hidden = clear.hidden = true;
    };
    file.onchange = async () => {
      reset();
      preview.removeAttribute('src');
      preview.hidden = clear.hidden = true;
      const selected = file.files[0];
      if (!selected) return;
      try {
        let image = selected;
        if (selected.type==='application/pdf' || /\.pdf$/i.test(selected.name)) {
          const {expandFiles} = await import('./grading-pdf.mjs');
          [image] = await expandFiles([selected],1,msg=>{status.textContent=msg});
        }
        const data = await paperImage(image);
        if (file.files[0] !== selected) return;
        status.textContent = '';
        preview.src = data;
        preview.hidden = clear.hidden = false;
      } catch (error) {
        if (file.files[0] !== selected) return;
        clear.click();
        status.textContent = /^PDF/.test(error.message) ? error.message : '附件读取失败，请选择单页 PDF 或 JPG / PNG。';
      }
    };
    card.querySelector('button').onclick = () => { card.remove(); renumber(); };
    list.append(card);
    renumber();
  }
  find('[data-add]').onclick = add;
  add();

  const scan = find('[data-scan]');
  const refreshScan = mountScan(scan, {
    paperImage, reset, status, enabled: () => enabled,
    recognize: pages => run(null, pages), grade: questions => run(questions),
  });
  const batchRoot = find('[data-batch]');
  function markUnconfigured() {
    enabled = false;
    access.hidden = !RELEASE_OPEN;
    generate.disabled = true;
    describe();
    find('.gr-info b').textContent = 'AI 阅卷未配置';
    refreshScan();
    batch.refresh();
  }
  const batch = mountBatch(batchRoot, { paperImage, enabled: () => enabled, markUnconfigured, showReview,
    account:cloudUid, template: review.cloneNode(true), requestGrading });
  const access = find('[data-access]');
  const lifetime = new AbortController();
  access.hidden = !RELEASE_OPEN;
  access.onclick = async () => {
    if (!RELEASE_OPEN || access.disabled || enabled) return;
    access.disabled = true;
    find('.gr-info b').textContent = '正在检查教师授权…';
    const checking=cloudUid();
    const code = await checkGradingAccess(lifetime.signal).catch(()=>0);
    if (lifetime.signal.aborted) return;
    enabled = code === 200 && !!checking && checking===cloudUid();
    access.disabled = false;
    access.hidden = enabled;
    if (enabled) {
      describe();
      generate.disabled = false;
      refreshScan();
      batch.refresh();
    } else {
      find('.gr-info b').textContent = ({401:'请重新登录工作台',403:'此账号未获 AI 阅卷授权',404:'AI 阅卷未配置',503:'AI 阅卷未配置或授权服务暂不可用'})[code] || '无法核实教师授权，请稍后重试';
    }
  };
  function leavePage(){
    reset();
    batch.suspend();
  }
  window.addEventListener('pagehide',leavePage);
  onViewLeave(() => {
    window.removeEventListener('pagehide',leavePage);
    lifetime.abort();pending?.abort();batch.dispose();
  });
  function switchMode(mode) {
    if (batch.busy()) return;
    if (find('[data-' + mode + '-mode]').getAttribute('aria-pressed') === 'true') return;
    if (!review.hidden && !confirm('切换流程会清除当前成绩和复核记录，继续吗？')) return;
    reset();
    form.hidden = mode !== 'entry';
    scan.hidden = mode !== 'scan';
    batchRoot.hidden = mode !== 'batch';
    batch.refresh();
    for (const button of main.querySelectorAll('.gr-modes button')) {
      const active = button.hasAttribute('data-' + mode + '-mode');
      button.classList.toggle('primary', active);
      button.setAttribute('aria-pressed', String(active));
    }
    refreshScan();
  }
  for (const mode of ['scan','entry','batch']) find('[data-' + mode + '-mode]').onclick = () => switchMode(mode);

  function showReview(questions, suggestions, panel = review, message = status, changed = () => {}, resume) {
    const results = panel.querySelector('.gr-results');
    const total = panel.querySelector('.gr-total');
    const final = panel.querySelector('[data-final]');
    results.replaceChildren();
    final.disabled = true;
    total.textContent = '';
    panel.hidden = false;
    const sum = (items, key) => items.reduce((n, item) => n + Math.round(item[key] * 100), 0) / 100;
    const summary = suggestions
      ? 'AI 建议总分：' + sum(suggestions, 'score') + ' / ' + sum(questions, 'maxScore') + ' 分'
      : '手动评分 · 未使用 AI';
    const reviewStatus = state => { message.textContent = summary + ' · ' + state; };
    reviewStatus('等待教师逐题复核');
    const rows = questions.map(({ id, number, question, maxScore }, i) => {
      const row = document.createElement('section');
      row.innerHTML = `
        <strong></strong>
        <label>评分理由（可修改）<textarea autocomplete="off" rows="2"></textarea></label>
        <button type="button" class="btn sm" data-adopt></button>
        <div class="gr-actions">
          <label>教师分数 <input type="number" required min="0" step="0.01"> / ${maxScore}</label>
          <label><input type="checkbox" disabled> 已复核本题</label>
        </div>`;
      row.querySelector('strong').textContent = '第 ' + (number || id) + ' 题 · ' + question;
      const suggestion = suggestions?.[i];
      const reason=row.querySelector('textarea'),adopt=row.querySelector('[data-adopt]');
      reason.value=suggestion?.reason || '';
      if(suggestion)reason.parentElement.firstChild.textContent='AI 建议理由（请核对，可修改）';
      reason.required=!!suggestion;
      reason.placeholder='教师评语（手动评分时选填）';
      adopt.hidden=!suggestion;
      if(suggestion)adopt.textContent='采用 AI 建议分 '+suggestion.score+' / '+maxScore;
      const score = row.querySelector('[type=number]');
      const check = row.querySelector('[type=checkbox]');
      score.max = maxScore;
      let reviewed=null;
      const valid = () => score.validity.valid && validScore(score.valueAsNumber,maxScore) &&
        (!suggestion || !!reason.value.trim());
      const matches=()=>valid() && check.checked && reviewed?.value===score.value &&
        reviewed.reason===reason.value;
      function invalidate(){
        reviewed=null;
        check.checked=false;
        check.disabled=!valid();
        update();
      }
      score.oninput=reason.oninput=invalidate;
      adopt.onclick=()=>{if(suggestion){score.value=suggestion.score;invalidate();}};
      check.autocomplete=score.autocomplete='off';
      // Synthetic click() may cause a browser-generated change event.
      check.onclick=e=>{if(!e.isTrusted)e.preventDefault();};
      check.onchange=e=>{
        if(!e.isTrusted || !valid())check.checked=false;
        reviewed=check.checked?{value:score.value,reason:reason.value}:null;
        update();
      };
      const prior=resume?.progress?.[i];
      if(prior && prior.number===number && typeof prior.value==='string' && typeof prior.reason==='string'){
        score.value=prior.value; reason.value=prior.reason;
        check.disabled=!valid();
        if(prior.checked===true && valid()){
          check.checked=true;reviewed={value:score.value,reason:reason.value};
        }
      }
      results.append(row);
      return {score,check,reason,number,matches};
    });
    function ready() {
      return !panel.hidden && rows.length>0 && rows.length===questions.length &&
        rows.every(r=>results.contains(r.check)&&r.matches());
    }
    function update() {
      changed(null,null,null,rows.map(({score,reason,number,matches})=>
        ({number,value:score.value,reason:reason.value,checked:matches()})));
      total.textContent = '';
      final.disabled = !ready();
      reviewStatus(final.disabled ? '等待教师逐题复核' : '已逐题复核，待确认最终成绩');
    }
    final.onclick = event => {
      if (!event.isTrusted || !ready()) return;
      const sum = rows.reduce((n,r)=>n+Math.round(r.score.valueAsNumber*100),0);
      const answers=rows.map(({score,check,reason,number})=>
        Object.freeze({number,value:score.value,checked:check.checked,reason:reason.value}));
      changed(sum/100,Object.freeze(answers),ready);
      reviewStatus('教师已确认最终成绩');
      total.textContent = '教师确认的最终成绩：' + sum / 100 + ' 分';
      final.disabled = true;
    };
    if(resume && ready()){
      if(resume.total!=null){
        total.textContent='教师确认的最终成绩：' + resume.total + ' 分';
        reviewStatus('教师已确认最终成绩');
      }else{
        final.disabled=false;
        reviewStatus('已逐题复核，待确认最终成绩');
      }
    }
    if(!resume)panel.scrollIntoView({ block: 'nearest' });
  }

  async function start(useAI) {
    if (!form.reportValidity() || (useAI && !enabled)) return;
    if(find('[data-required-count]').valueAsNumber!==list.children.length){
      status.textContent='录入题数与原卷应评题数不符，请补齐或删除重复题。';return;
    }
    const questions = [];
    for (const card of list.children) {
      const item = { id: questions.length + 1 };
      const image = card.querySelector('img').getAttribute('src');
      if (card.querySelector('[type=file]').files.length && !image) {
        status.textContent = '正在处理图片，请稍后再试。';
        return;
      }
      if (image) item.image = image;
      for (const field of card.querySelectorAll('[name]')) {
        if (field.name === 'answer' && image) {
          item.answer = field.value.trim();
          continue;
        }
        if (!field.value.trim()) {
          status.textContent = '请填写完整，不能只输入空格。';
          field.focus();
          return;
        }
        item[field.name] = field.type === 'number' ? field.valueAsNumber : field.value.trim();
      }
      questions.push(item);
    }
    return run(questions, null, useAI);
  }

  async function run(questions, pages, useAI = true) {
    if (useAI && !enabled) return;
    if (!review.hidden && !confirm('重新评分会清除本次复核和成绩，继续吗？')) return;
    reset();
    if (!useAI) return showReview(questions);
    const request = pending = new AbortController();
    generate.disabled = true;
    status.textContent = pages ? '请先核对图片，确认后才开始识别。' : '请先核对图文，确认后才生成建议。';
    try {
      const response = await requestGrading(questions, request.signal, pages);
      if (pending !== request || !main.isConnected) return;
      if (response.status === 401 || response.status === 403) {
        status.textContent = response.status === 401 ? '请重新登录教师账号后重试。' : '当前账号没有 AI 阅卷权限。';
        return;
      }
      if (response.status === 404 || (response.status === 503 && (await response.json().catch(()=>null))?.code === 'GRADING_NOT_CONFIGURED')) {
        markUnconfigured();
        status.textContent = 'AI 阅卷未配置，请使用手动评分。';
        return;
      }
      if (response.status === 413) {
        status.textContent = '答卷过大，请裁剪图片或分批处理（总请求上限 8 MB）。';
        return;
      }
      if (response.status === 429 || response.status === 503) {
        status.textContent = response.status === 429
          ? '服务请求过于频繁，请稍后再试。'
          : '模型服务暂不可用，请检查服务权限和额度。';
        return;
      }
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (pending !== request || !main.isConnected || request.signal.aborted) return;
      if (pages) return validateDraft(data);
      const suggestions = validateSuggestions(questions, data);
      if (pending === request && main.isConnected) showReview(questions, suggestions);
    } catch (error) {
      if (error?.name==='AbortError') { if (pending===request) status.textContent='已取消本次发送'; return; }
      if (pending === request) status.textContent = pages
        ? '未获得有效识别结果，请检查图片清晰度、页序和服务配置，或改用手动逐题录入。'
        : '未获得有效的逐题建议，请核对评分标准和作答，重试或手动评分。';
    } finally {

      if (pending === request) {
        pending = null;
        generate.disabled = !enabled;
      }
    }
  }
  form.onsubmit = event => { event.preventDefault(); start(true); };
  find('[data-manual]').onclick = () => start(false);
});
