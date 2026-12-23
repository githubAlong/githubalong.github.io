import { validateDraft, validateSuggestions } from './grading-api.mjs';
import { mountScan } from './grading-scan.js';
import {teacherDecision,expectedNumbers,classWorkbook, examMismatch, finalCells} from './grading-store.mjs';

const MB = 1024 * 1024;
export function suggestGroup(file) {
  const match = /^([a-z0-9-]{1,24})_p(\d{1,2})\.(?:png|jpe?g)$/i.exec(file.name);
  return { file, id: match?.[1] || '', page: match ? +match[2] : '', checked: false };
}

// A suggestion never authorizes a request. Every file must be checked by the teacher.
export function inspectGroups(entries) {
  const groups = new Map();
  const names = new Map();
  const issues = new Map(entries.map(e => [e, []]));
  for (const e of entries) {
    const key = e.file.name.toLowerCase();
    names.set(key, (names.get(key) || 0) + 1);
    if (!/^[a-zA-Z0-9-]{1,24}$/.test(e.id)) issues.get(e).push('归属不明，请填匿名编号');
    if (!Number.isInteger(e.page) || e.page < 1 || e.page > 12) issues.get(e).push('页码须为 1–12');
    if (!issues.get(e).length) {
      if (!groups.has(e.id)) groups.set(e.id, []);
      groups.get(e.id).push(e);
    }
  }
  for (const group of groups.values()) {
    group.sort((a,b) => a.page - b.page);
    const pages = new Set(group.map(e => e.page));
    for (const e of group) {
      if (group.filter(x => x.page === e.page).length > 1) issues.get(e).push('同一编号页码重复');
      if (pages.size !== group.at(-1).page) issues.get(e).push('缺页，请从第 1 页连续编号');
    }
  }
  for (const e of entries) {
    if (names.get(e.file.name.toLowerCase()) > 1 && !e.checked) issues.get(e).push('文件重名，请看图确认');
  }
  const ready = entries.length > 0 && groups.size <= 60 && entries.every(e => e.checked && !issues.get(e).length);
  return { groups, issues, ready };
}

export function mountBatch(root, {paperImage, enabled, markUnconfigured, showReview, template, requestGrading}) {
  root.innerHTML = `
    <div class="gr-stage"><h3>班级批量阅卷</h3><span>最多 60 人 · 同时只处理 1 人</span></div>
    <p class="gr-batch-warning">材料和复核结果仅在内存中，刷新或退出即丢失。每人每次单独核对和确认发送，取消将暂停队列。</p>
    <fieldset data-import>
      <label>全班共用应评题号（按原卷填写，例如 1-10,11a,11b）<input data-outline autocomplete="off" maxlength="1250"></label>
      <p data-outline-info></p>
      <div class="gr-grid">
        <label>共用试卷<input type="file" multiple data-files="paper" accept="image/png,image/jpeg,application/pdf,.pdf"></label>
        <label>共用参考答案及评分标准<input type="file" multiple data-files="key" accept="image/png,image/jpeg,application/pdf,.pdf"></label>
        <label>全班答题卡（可追加）<input type="file" multiple data-files="sheet" accept="image/png,image/jpeg,application/pdf,.pdf"></label>
      </div>
      <p class="gr-limits">PDF 每份 ≤ 30 MB，本机逐页转图。S01_p1.pdf 从第 1 页起建议归到 S01，合班扫描件请用不带 _p 的文件名，并逐页指定归属。JPG / PNG 每张 ≤ 5 MB，共用材料各 ≤ 12 页，每人 ≤ 12 页、50 题，最多 240 页答题卡，转图后合计 ≤ 300 MB。每次本地展开图合计 ≤ 48 MiB，处理后请求 ≤ 8 MiB。</p>
      <p>例如 S01_p1.png 和 S01_p2.png。文件名只作建议，编号区分大小写。请逐页看图核对编号和页码，检查漏页、重名及重复扫描；同一编号合为一份。调整后需重新勾选。</p>
      <div data-mapping></div>
      <p data-counts></p>
      <details><summary>按学生核对归组与页序（仅列出编号、页码有效的文件）</summary><div data-group-list></div></details>
      <button type="button" class="btn primary" data-lock>确认分组并锁定材料</button>
      <button type="button" class="btn" data-undo hidden>取消修改，恢复上次分组</button>
    </fieldset>
    <div data-queue hidden>
      <div class="gr-actions"><button class="btn primary" data-run>逐生识别</button>
      <button class="btn" data-pause>本份完成后暂停</button>
      <button class="btn" data-retry-failed>重试识别失败项</button>
      <button class="btn" data-unlock>返回修改分组</button></div>
      <p data-progress aria-live="polite"></p>
      <div class="gr-actions">
        <button class="btn" data-excel disabled>导出全班最终成绩（Excel）</button>
        <button class="btn" data-partial hidden>仅导出已确认学生</button>
      </div>
      <p role="alert" data-mismatch></p>
      <div data-roster></div>
    </div>
    <p data-notice aria-live="polite"></p>
    <button class="btn" data-clear-batch>清空本批</button>
    <dialog data-preview aria-label="核对图片"></dialog><div data-work></div>`;
  const get = s => root.querySelector(s);
  const imports = get('[data-import]'), queue = get('[data-queue]');
  const notice = get('[data-notice]'), work = get('[data-work]'), preview = get('[data-preview]');
  const outline=get('[data-outline]');
  outline.oninput=check;
  const shared = {paper:[],key:[]};
  function exportScores(partial) {
    if (closed || busy || queue.hidden || root.hidden || !root.isConnected) return;
    const confirmed = students.filter(finalCells);
    if (!confirmed.length || partial !== (confirmed.length < students.length)) return;
    const mismatch = examMismatch(confirmed);
    if (mismatch) { get('[data-mismatch]').textContent = mismatch; return; }
    const url=URL.createObjectURL(classWorkbook(students,partial));
    const a=document.createElement('a');
    a.href=url;
    a.download=partial ? '部分已确认成绩-' + confirmed.length + '人-共' + students.length + '人.xlsx' : '全班最终成绩.xlsx';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  get('[data-excel]').onclick=e=>{if(e?.isTrusted)exportScores(false);};
  get('[data-partial]').onclick=e=>{if(e?.isTrusted)exportScores(true);};
  let snapshot;
  let entries = [], students = [], busy = false, pause = false, closed = false, active, controller, previewId = 0;
  const dirty = () => students.length || entries.length || shared.paper.length || shared.key.length;
  const warn = event => {
    if (dirty()) { event.preventDefault(); event.returnValue = ''; }
  };
  window.addEventListener('beforeunload', warn);
  function guardNavigation(event) {
    if (!root.isConnected || !dirty() || !event.target.closest?.('[data-nav],[data-nav-toggle]')) return;
    const prompt = '离开阅卷页会清空本批材料、复核进度和成绩，确定离开吗？';
    if (!confirm(prompt)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }
  document.addEventListener('click', guardNavigation, true);
  function button(label, click) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn sm'; b.textContent = label; b.onclick = click;
    return b;
  }
  function hideImage() { previewId++; preview.close(); preview.replaceChildren(); }
  preview.oncancel = hideImage;
  async function view(file, label, entry) {
    hideImage();
    const token = previewId;
    try {
      const url = await paperImage(file);
      if (closed || token !== previewId) return;
      const img = document.createElement('img');
      img.src = url; img.alt = label;
      preview.append(label, button('关闭图片', hideImage), img);
      if (entry) {
        const next = entries[entries.indexOf(entry)+1];
        const confirmPage = button(next ? '确认并看下一页' : '确认本页', () => {
          entry.checked = entry.own.checked = true;
          check();
          if (next) next.show.click();
          else hideImage();
        });
        confirmPage.disabled = !entry.id || !Number.isInteger(entry.page) || entry.page<1 || entry.page>12;
        preview.append('编号 ' + (entry.id || '待填写') + ' · 第 ' + (entry.page || '—') + ' 页 ',confirmPage);
      }
      preview.showModal();
    } catch { if (token === previewId) notice.textContent = '图片无法读取，请检查文件。'; }
  }
  function check() {
    const {groups, issues, ready} = inspectGroups(entries);
    for (const e of entries) {
      e.note.textContent = issues.get(e).join(' · ') || (e.checked ? '已核对' : '待确认归属');
    }
    get('[data-counts]').textContent = groups.size + ' 人 · ' + entries.length + ' 页 · 已确认 ' +
      entries.filter(e=>e.checked).length + ' 页' + (groups.size>60 ? ' · 超过 60 人，请拆批' : '');
    const summary = get('[data-group-list]');
    summary.replaceChildren();
    for (const [id, group] of groups) {
      const line = document.createElement('p');
      line.textContent = id + ' · ' + group.map(e => '第' + e.page + '页 ← ' + e.show.textContent).join('　');
      summary.append(line);
    }
    const expected=expectedNumbers(outline.value);
    get('[data-outline-info]').textContent=expected?'应评 '+expected.length+' 题。修改题号将清除已有结果。':'请先核对原卷并填写 1 至 50 个不重复题号。';
    get('[data-lock]').disabled = !expected || !ready || !shared.paper.length || !shared.key.length;
  }
  function mapFiles() {
    const mapping = get('[data-mapping]');
    mapping.replaceChildren();
    hideImage();
    for (const [key,files] of Object.entries(shared)) {
      files.forEach((file,i) => {
        const label = (key==='paper'?'试卷':'答案') + (i+1) + ' · ' + file.name;
        const row = document.createElement('div');
        row.className = 'gr-actions';
        row.append(button(label, () => view(file,label)));
        if (i) row.append(button('前移', () => {
          const next = files.slice();
          [next[i-1],next[i]] = [next[i],next[i-1]];
          shared[key] = next;
          mapFiles();
        }));
        row.append(button('移除', () => {
          shared[key] = files.filter((_,index)=>index!==i);
          mapFiles();
        }));
        mapping.append(row);
      });
    }
    entries.forEach((e,index) => {
      const row = document.createElement('div');
      row.className = 'gr-file-row';
      row.innerHTML = '<label>编号 <input data-id maxlength="24"></label><label>页 <input data-page type="number" min="1" max="12"></label><label><input type="checkbox" data-own> 确认归属</label><small></small>';
      const id = row.querySelector('[data-id]'), page = row.querySelector('[data-page]'), own = row.querySelector('[data-own]');
      id.value = e.id; page.value = e.page; own.checked = e.checked;
      e.note = row.querySelector('small');
      const label = (index+1) + ' · ' + e.file.name;
      e.own = own;
      e.show = button(label, () => view(e.file,label,e));
      row.prepend(e.show);
      row.append(button('移除',()=>{ entries.splice(index,1); mapFiles(); }));
      id.oninput = page.oninput = () => {
        e.id = id.value.trim(); e.page = page.valueAsNumber;
        own.checked = e.checked = false;
        check();
      };
      own.onchange = () => { e.checked = own.checked; check(); };
      mapping.append(row);
    });
    check();
  }
  const valid = f => ['image/jpeg','image/png'].includes(f.type) && f.size > 0 && f.size <= 5*MB;
  for (const input of root.querySelectorAll('[data-files]')) input.onchange = async () => {
    let files = [...input.files];
    const key = input.dataset.files;
    input.value = '';
    if (!files.length || imports.disabled) return;
    if (files.some(f=>f.type==='application/pdf'||/\.pdf$/i.test(f.name))) {
      if (busy) return;
      const keep = [...entries.map(e=>e.file), ...Object.entries(shared).flatMap(([k,v])=>k===key?[]:v)];
      busy = true;
      imports.disabled = true;
      refresh();
      try {
        const {expandFiles} = await import('./grading-pdf.mjs');
        files = await expandFiles(files,key==='sheet'?240-entries.length:12,
          msg=>{ notice.textContent=msg; },300*MB-keep.reduce((n,f)=>n+f.size,0));
        if (closed) return;
      } catch (error) {
        notice.textContent = /^(PDF|转图|图片须|文件数)/.test(error.message) ? error.message : 'PDF 导入失败，本次选择未添加。';
        return;
      } finally {
        busy = false;
        imports.disabled = false;
        if (!closed) refresh();
      }
    }
    const all = [...entries.map(e=>e.file), ...Object.entries(shared).flatMap(([k,v])=>k===key?[]:v), ...files];
    if (!files.every(valid) || (key==='sheet' ? entries.length+files.length>240 : files.length>12)
        || all.reduce((n,f)=>n+f.size,0)>300*MB) {
      notice.textContent = '本次选择未导入，请检查图片类型、大小和页数。'; return;
    }
    if (key==='sheet') {
      const names = new Set(files.map(f=>f.name.toLowerCase()));
      for (const e of entries) if (names.has(e.file.name.toLowerCase())) e.checked = false;
      entries.push(...files.map(suggestGroup));
    } else shared[key] = files;
    notice.textContent = '';
    mapFiles();
  };
  function refresh() {
    const confirmed = students.filter(finalCells);
    const mismatch = examMismatch(confirmed);
    get('[data-mismatch]').textContent = mismatch;
    get('[data-excel]').disabled=busy || queue.hidden || !students.length || confirmed.length !== students.length || !!mismatch;
    const partial = get('[data-partial]');
    partial.hidden = !confirmed.length || confirmed.length === students.length;
    partial.disabled = busy || !!mismatch;
    partial.textContent = '仅导出已确认的 ' + confirmed.length + ' 人（Excel）';
    const failed = students.filter(s=>s.error).length;
    const retryCount = students.filter(s=>s.error && !s.draft).length;
    const remaining = students.filter(s=>!s.draft && !s.error && s.state !== '识别中').length;
    get('[data-retry-failed]').disabled = busy || !enabled() || !retryCount;
    get('[data-retry-failed]').textContent = '重试识别失败项（' + retryCount + '）';
    get('[data-unlock]').disabled = busy;
    get('[data-run]').textContent = '逐生识别（待处理 ' + remaining + '）';
    get('[data-progress]').textContent = '已识别 ' + students.filter(s=>s.draft).length + '/' + students.length +
      ' · 失败 ' + failed + ' · 教师已确认 ' + confirmed.length + ' 人';
    get('[data-run]').disabled = busy || !enabled() || !students.some(s=>!s.draft && !s.error);
    get('[data-pause]').disabled = !busy || pause;
    get('[data-clear-batch]').disabled = busy;
    for (const action of work.querySelectorAll('[data-retry],[data-score]')) {
      if (!enabled()) action.disabled = true;
    }
    for (const b of root.closest('.grading').querySelectorAll('.gr-modes button')) b.disabled = busy;
    for (const s of students) {
      s.open.textContent = s.id + ' · ' + s.files.length + ' 页 · ' + (confirmed.includes(s) ? '已确认 '+s.total+' 分' : s.error || s.state);
      s.open.disabled = busy;
      s.open.classList.toggle('primary',active===s);
    }
    if (active?.editor) active.editor.disabled = busy;
  }
  get('[data-unlock]').onclick = () => {
    if (busy || snapshot) return;
    snapshot = { ...shared, outline:outline.value, entries: entries.map(({file,id,page,checked})=>({file,id,page,checked})) };
    hideImage();
    work.replaceChildren();
    active = null;
    queue.hidden = true;
    imports.disabled = imports.hidden = false;
    get('[data-undo]').hidden = false;
    notice.textContent = '更改编号、答题卡或页序后，对应学生需重新识别。替换共用材料会使全班结果失效。';
    check();
  };
  function finishEditing() {
    snapshot = null;
    imports.disabled = imports.hidden = true;
    get('[data-undo]').hidden = true;
    hideImage();
    queue.hidden = false;
    notice.textContent = '逐生识别会为每人重复发送共用材料和该生答题卡，可能逐次计费。核对后再分别生成建议。';
    refresh();
  }
  get('[data-undo]').onclick = () => {
    if (busy || closed || !snapshot) return;
    outline.value=snapshot.outline;
    entries = snapshot.entries;
    shared.paper = snapshot.paper;
    shared.key = snapshot.key;
    mapFiles();
    finishEditing();
  };
  get('[data-lock]').onclick = () => {
    const {ready,groups} = inspectGroups(entries);
    const expected=expectedNumbers(outline.value);
    if (!expected || !ready || !shared.paper.length || !shared.key.length || busy || imports.disabled) return;
    // Never transfer an old review by name alone. Match the exact ordered File objects.
    const keep = new Map();
    const unchanged = (a,b) => a.length === b.length && a.every((file,i)=>file === b[i]);
    if (snapshot && snapshot.outline===outline.value && unchanged(snapshot.paper,shared.paper) && unchanged(snapshot.key,shared.key)) {
      for (const s of students) {
        const next = groups.get(s.id);
        if (next?.length === s.files.length && s.files.every((file,i)=>next[i].file === file)) keep.set(s.id,s);
      }
    }
    const removed = students.filter(s=>s.draft && !keep.has(s.id));
    if (removed.length && !confirm('重新锁定会清除以下编号的识别、复核和成绩：' +
        removed.map(s=>s.id).join('、') + '。确定继续吗？')) return;
    students = [];
    get('[data-roster]').replaceChildren();
    for (const [id,group] of groups) {
      const s = keep.get(id) || {id,expected,files:group.map(e=>e.file),state:'待识别'};
      s.open = button('',()=>select(s));
      students.push(s);
      get('[data-roster]').append(s.open);
    }
    finishEditing();
  };
  async function ask(questions,pages,label) {
    controller = new AbortController();
    try {
      const response = await requestGrading(questions,controller.signal,pages,label);
      if (!response.ok) {
        if (response.status === 404 || (response.status === 503 &&
            (await response.json().catch(()=>null))?.code === 'GRADING_NOT_CONFIGURED')) {
          pause = true;
          markUnconfigured();
          notice.textContent = 'AI 阅卷未配置，已停止批量请求。请先保留已有成绩。';
        } else if (response.status === 401 || response.status === 403) {
          pause = true;
          notice.textContent = response.status === 401
            ? '登录失效，已暂停。离开会丢失进度，请先导出已确认成绩。'
            : '已暂停，当前账号没有 AI 阅卷权限。';
        } else if ([429,503].includes(response.status)) {
          pause = true;
          notice.textContent = '服务未配置、无权限或暂不可用，已暂停。请检查服务后重试。';
        }
        throw Error();
      }
      const data = await response.json();
      if (closed || controller.signal.aborted) throw Error();
      return pages ? validateDraft(data) : validateSuggestions(questions,data);
    } finally { controller=null; }
  }
  async function encode(files) {
    const images = [];
    for (const file of files) {
      if (closed) throw Error();
      images.push(await paperImage(file));
      if (images.reduce((n,s)=>n+s.length,0)>48*MB) throw Error();
    }
    return images;
  }
  async function recognize(list) {
    if (closed || busy || !enabled() || !list.length) return;
    busy = true; pause = false; notice.textContent = ''; refresh();
    try {
      const paper = await encode(shared.paper), key = await encode(shared.key);
      if (JSON.stringify({paper,key}).length>=48*MB) throw Error();
      let failures = 0;
      for (const s of list) {
        if (closed || pause) break;
        s.error = ''; s.state = '识别中'; refresh();
        try {
          const pages = {paper,key,sheet:await encode(s.files)};
          if (JSON.stringify({operation:'recognize',pages}).length>48*MB || closed) throw Error();
          s.draft = await ask(null,pages,s.id);
          failures = 0;
          s.state = '待核对';
        } catch (error) {
          if(error?.name==='AbortError'){s.state='待识别';pause=true;notice.textContent='本次未发送，队列已暂停。';break;}
          s.error = '识别失败，点击重试';
          if (++failures >= 3) {
            pause = true;
            notice.textContent = '连续三份失败，已暂停。请检查服务及图片后再继续。';
          }
        }
        refresh();
      }
    } catch { notice.textContent = '共用材料读取失败或过大，请检查后重新导入。'; }
    finally { busy = false; refresh(); if (!closed && active && !active.editor) select(active); }
  }
  get('[data-run]').onclick = () => recognize(students.filter(s=>!s.draft && !s.error));
  get('[data-retry-failed]').onclick = () => recognize(students.filter(s=>!s.draft && s.error));
  get('[data-pause]').onclick = () => { pause = true; refresh(); };
  function editorFor(s) {
    const editor = document.createElement('fieldset');
    const scan = document.createElement('div'), message = document.createElement('p');
    const review = template.cloneNode(true);
    review.querySelector('h3').textContent = s.id + ' · 教师逐题复核';
    review.querySelector('[data-final]').textContent = '确认 ' + s.id + ' 的最终成绩';
    editor.append(scan,message,review);
    function clearReview() {
      teacherDecision(s,null,null);
      s.questions=s.suggestions=null;
      s.error = ''; s.total = null; s.state = '待核对';
      review.hidden = true;
      review.querySelector('.gr-results').replaceChildren();
      review.querySelector('.gr-total').textContent = '';
      review.querySelector('[data-final]').onclick = null;
      message.textContent = '';
      refresh();
    }
    async function grade(questions) {
      if (closed || busy || !enabled() || active !== s) return;
      if (!review.hidden && !confirm('将清除本人的复核和成绩，继续吗？')) return;
      clearReview();
      busy = pause = true; s.state = '评分中'; refresh();
      try {
        const suggestions = await ask(questions,null,s.id);
        s.state = '待逐题复核';
        s.questions=questions;s.suggestions=suggestions;
        paintScores();
      } catch (error) {
        if(error?.name==='AbortError'){s.state='待核对';message.textContent='已取消发送';return;}
        s.error = '评分失败';
        message.textContent = '未获得有效建议，请核对内容后再次点击生成建议重试。';
      } finally { busy = false; refresh(); }
    }
    s.invalidateReview=()=>{
      if(s.questions || s.answers || s.total!=null)clearReview();
    };
    mountScan(scan,{paperImage,reset:clearReview,grade,status:message,enabled,initial:s.draft,expected:s.expected});
    function paintScores() {
      showReview(s.questions,s.suggestions,review,message,(total,answers,stillReviewed)=>{
        teacherDecision(s,total,answers,stillReviewed);
        s.state='待逐题复核';refresh();
      });
    }
    return editor;
  }
  function select(s) {
    if (busy) return;
    hideImage(); active = s;
    const title = document.createElement('h3');
    title.textContent = '当前答卷 · ' + s.id;
    const links = document.createElement('div');
    links.className = 'gr-actions';
    for (const [label,files] of [['试卷',shared.paper],['参考答案',shared.key],[s.id,s.files]]) {
      files.forEach((file,i)=>{
        const name = label + ' 第' + (i+1) + '页';
        links.append(button(name,()=>view(file,name)));
      });
    }
    work.replaceChildren(title,links);
    if (s.draft) {
      s.editor ??= editorFor(s);
      work.append(s.editor);
    } else if (s.error) {
      const retry = button('仅重试 '+s.id,()=>recognize([s]));
      retry.dataset.retry = '';
      work.append('识别失败，请检查图片、8 MB 请求限制及服务状态。', retry);
    }
    refresh();
  }
  get('[data-clear-batch]').onclick = () => {
    const message = '清除整批材料、分组和已确认成绩？此操作无法撤销。';
    if (busy || (dirty() && !confirm(message))) return;
    outline.value=''; entries = []; students = []; shared.paper = []; shared.key = []; active = null;
    snapshot = null;
    get('[data-undo]').hidden = true;
    work.replaceChildren(); get('[data-roster]').replaceChildren();
    queue.hidden = true; imports.disabled = imports.hidden = false;
    notice.textContent = '';
    mapFiles(); refresh();
  };
  mapFiles(); refresh();
  function invalidateReviews(){
    controller?.abort();
    pause=true;
    for(const s of students) s.invalidateReview?.();
    refresh();
  }
  return {refresh,invalidateReviews,busy:()=>busy,dispose(){
    closed = true;
    controller?.abort();
    window.removeEventListener('beforeunload',warn);
    document.removeEventListener('click',guardNavigation,true);
    hideImage();
  }};
}
