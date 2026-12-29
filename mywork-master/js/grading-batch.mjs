import { validateDraft, validateSuggestions } from './grading-api.mjs';
import { mountScan } from './grading-scan.js';
import {align,recordUsage,freshMeta,dashboard,commonEditor,focusList} from './grading-class.mjs';
import {openJournal} from './grading-journal.mjs';
import {coversPaper,teacherDecision,expectedNumbers,classWorkbook, examMismatch, finalCells} from './grading-store.mjs';

const MB = 1024 * 1024;
// Only local failures and explicit pre-inference rejections can enter bulk retry.
// Legacy failures, closed tabs and uncertain upstream results require individual consent.
const safeRetry = s => !s.draft && s.error && !s.inflight && s.retrySafe===true;
const unknown = phase => phase+'中断，结果未知';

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

export function mountBatch(root, {account,paperImage, enabled, markUnconfigured, showReview, template, requestGrading}) {
  const mode=new URLSearchParams(location.search).get('gradingPractice');
  const trial=['audit17','audit18','audit21','audit22','audit26','audit27','audit29','audit30'].includes(mode),detail=trial||mode==='detail',stress=detail||mode==='stress', exam=stress||mode==='exam20', large=mode==='60', practice=exam||large||mode==='1';
  let meta=freshMeta();
  root.innerHTML = `
    <div class="gr-stage"><h3>班级批量阅卷${trial?' · 合成卷对照组 '+mode.slice(5):detail?' · 手写与几何逐题复测':stress?' · 手写与几何合成练习':exam?' · 20 题合成考试':large?' · 60 人合成练习':practice?' · 独立练习批次':''}</h3><span>最多 60 人 · 同时只处理 1 人</span></div>
    <p class="gr-batch-warning">仅限合成试卷。锁定后，材料与成绩保存在此浏览器，每个账号在当前模式保留一批。请等显示已保存再离开。清理站点数据、无痕窗口关闭或浏览器回收空间会丢失进度，请及时导出。共用设备请在导出后清空本批。</p>
    ${practice?'':'<a target="_blank" rel="noopener" href="?gradingPractice=1#/grading">打开独立练习批次（不覆盖当前进度）</a>'}
    <p data-saved role="status">请先检查教师授权，载入同一账号的本机进度。</p>
    <fieldset data-import>
      ${stress?'<button type="button" data-demo>载入手写与几何合成卷</button> 3 份双页答题卡，每份 8 题。请核对涂改、辅助线和直角标记。载入免费，完整测试预计 7 次付费请求。':exam?'<button type="button" data-demo>载入 20 题合成考试</button> 3 份双页答题卡，选择、填空与解答题。载入免费，每次发送单独确认，完整测试预计 7 次付费请求。':large?'<button type="button" data-demo>生成 60 份双页合成 PDF</button> 仅供练习。载入免费，全部识别和评分需逐次确认，预计 121 次付费请求。':practice?'<button type="button" data-demo>载入合成 PDF 示例</button> 两份双页答题卡，含错题和部分得分。载入不调用模型，确认发送后会产生费用。':''}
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
      <div class="gr-grid gr-metrics">
        <div>实际 Token · 输入 / 输出<strong data-tokens></strong></div>
        <div>累计费用估算 · USD<strong data-cost></strong></div>
        <div>剩余模型等待<strong data-eta></strong></div>
      </div>
      <p class="gr-limits" data-note></p><p data-duration></p>
      <div class="gr-actions"><button class="btn primary" data-shared>识别共用试卷和参考答案</button><span data-shared-state></span>
      <button class="btn" data-change>修改共用标准</button></div>
      <fieldset data-common></fieldset>
      <fieldset data-trim-all>
        <label><input type="checkbox" data-use-crop> 统一裁剪全班答题卡（按各页百分比）</label>
        <div class="gr-actions" data-crop-values hidden>
          <label>上 % <input type="number" data-side="top" min="0" max="89" value="24"></label>
          <label>下 % <input type="number" data-side="bottom" min="0" max="89" value="20"></label>
          <label>左 % <input type="number" data-side="left" min="0" max="89" value="0"></label>
          <label>右 % <input type="number" data-side="right" min="0" max="89" value="0"></label>
          <label><input type="checkbox" data-zones> 按横向分隔线切题（单栏，最多 12 题）</label>
          <label><input type="checkbox" data-cross> 整页与分区交叉核对（同一次发送，含裁剪后整页、切图及笔迹位置提示，最多合计 12 图，增加用量）</label>
        </div>
        <small data-crop-info></small>
      </fieldset>
      <details data-focus><summary>重点复核 · <span data-focus-count></span></summary>
        <p>识别疑点来自模糊提示、缺漏与题号不符。错题与部分得分按 AI 建议筛选，仍须复核所有题目。</p>
        <select aria-label="重点复核类别" data-category><option>全部</option><option>识别疑点</option><option>错题</option><option>部分得分</option></select>
        <div data-focus-list></div>
      </details>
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
    if (!sameAccount() || closed || busy || queue.hidden || root.hidden || !root.isConnected) return;
    const confirmed = students.filter(finalCells);
    if (!confirmed.length || partial !== (confirmed.length < students.length)) return;
    const mismatch = examMismatch(confirmed);
    if (mismatch) { get('[data-mismatch]').textContent = mismatch; return; }
    const url=URL.createObjectURL(classWorkbook(students,partial));
    const a=document.createElement('a');
    a.href=url;
    a.download=stress&&!partial?'合成几何-G01-G03.xlsx':exam&&!partial?'合成考试-E01-E03.xlsx':large&&!partial?'合成练习-T01-T60.xlsx':partial ? '部分已确认成绩-' + confirmed.length + '人-共' + students.length + '人.xlsx' : '全班最终成绩.xlsx';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  get('[data-excel]').onclick=e=>{if(e?.isTrusted)exportScores(false);};
  get('[data-partial]').onclick=e=>{if(e?.isTrusted)exportScores(true);};
  let snapshot;
  let entries = [], students = [], busy = false, pause = false, closed = false, active, controller, previewId = 0;
  const saved=get('[data-saved]');
  let journal, owner, loading=false, broken=false, pendingWrites=0, savedBatch=false;
  const sameAccount=()=>!!owner && owner===account();
  function problem(error) {
    broken=true;pause=true;
    saved.textContent=error?.message==='conflict'
      ? '其他标签页已修改进度或账号已变更。已停止写入，请导出本页确认成绩后重新打开。'
      : '本机保存或读取失败。已暂停新请求，请勿刷新，先导出确认成绩，再检查浏览器存储空间。';
    refresh();
  }
  const common=get('[data-common]'),cropBox=get('[data-use-crop]'),zones=get('[data-zones]'),sides=[...root.querySelectorAll('[data-side]')];
  function validCrop(){
    const v=meta.crop;
    return !v || [v.top,v.bottom,v.left,v.right].every(x=>Number.isInteger(x)&&x>=0)&&
      v.top+v.bottom<90&&v.left+v.right<90&&v.top+v.bottom+v.left+v.right>0;
  }
  function cropChanged(){
    meta.crop=cropBox.checked?Object.fromEntries(sides.map(x=>[x.dataset.side,x.valueAsNumber])):null;
    refresh();save();
  }
  const cross=get('[data-cross]');
  cross.onchange=()=>{meta.cross=cross.checked;save();};
  zones.onchange=()=>{cross.disabled=!zones.checked;meta.zones=zones.checked;refresh();save();};
  cropBox.onchange=cropChanged;
  for(const side of sides)side.oninput=cropChanged;
  function renderCommon(){
    zones.checked=meta.zones===true;cross.checked=meta.cross===true;cross.disabled=!zones.checked;cropBox.checked=!!meta.crop;
    if(meta.crop)for(const side of sides)side.value=meta.crop[side.dataset.side]??'';
    commonEditor(common,meta,expectedNumbers(outline.value),()=>{refresh();save();});
  }
  function jump(s,i){
    select(s);
    const row=s.editor?.querySelectorAll(s.suggestions?'.gr-results > section':'[data-rows] > *')[i];
    if(!row)return;
    work.querySelector('.gr-flagged')?.classList.remove('gr-flagged');
    row.classList.add('gr-flagged');row.scrollIntoView({block:'center'});
  }
  get('[data-category]').onchange=refresh;
  function capture(s) {
    const {id,draft,questions,suggestions,progress,error,inflight}=s;
    const decision=finalCells(s)?{total:s.total,answers:s.answers}:null;
    return {id,draft,questions,suggestions,progress,error,inflight,decision,retrySafe:s.retrySafe===true};
  }
  const detached=new WeakSet();
  function packBatch(){
    return {outline:outline.value,paper:shared.paper,key:shared.key,
      entries:entries.map(({file,id,page,checked})=>({file,id,page,checked}))};
  }
  async function save(s,replace=false) {
    if(closed || broken || !journal)return false;
    if(!sameAccount()){accountChanged();return false;}
    pendingWrites++;
    saved.textContent='保存中，请暂勿离开…';
    try{
      const rows=s?[capture(s)]:replace?students.map(capture):[];
      await journal.write(rows,active?.id||s?.id,replace?packBatch():undefined,meta);
      savedBatch=true;
      if(!broken && pendingWrites===1)saved.textContent='已保存到本机 · '+students.filter(finalCells).length+' 人已确认';
      return !broken;
    }catch(error){problem(error);return false;}
    finally{pendingWrites--;}
  }
  function restore({pack,rows,active:last,meta:prior}){
    meta=prior||{...freshMeta(),legacy:true};
    if(meta.pending){meta.meter.missing++;meta.pending=null;}
    const expected=expectedNumbers(pack.outline);
    const {groups,ready}=inspectGroups(pack.entries);
    const files=[...pack.paper,...pack.key,...pack.entries.map(e=>e.file)];
    if(!expected || !ready || groups.size!==rows.length || pack.entries.length>240 ||
       ![pack.paper,pack.key].every(a=>a.length>0&&a.length<=12) ||
       !files.every(f=>f instanceof File && valid(f)) || files.reduce((n,f)=>n+f.size,0)>300*MB)throw Error();
    for(const f of files)detached.add(f);
    const restored=rows.map(r=>{
      const group=groups.get(r.id);
      if(!group)throw Error();
      groups.delete(r.id);
      const s={id:r.id,expected,files:group.map(e=>e.file),state:'待识别',error:r.error};
      if(r.draft){
        if(!Array.isArray(r.draft.rows)||r.draft.rows.length>50)throw Error();
        s.draft=r.draft;s.state='待核对';
      }
      if(r.suggestions){
        if(!s.draft || !coversPaper(r.questions,expected) || !r.questions.every(q=>
          Number.isFinite(q.maxScore)&&q.maxScore>0&&q.maxScore<=1000000 &&
          ['number','keyNo','sheetNo','question','reference','rubric','answer','maxScore'].every(k=>
            q[k]===s.draft.rows[q.id-1]?.[k])) || s.draft.rows.length!==r.questions.length)throw Error();
        s.questions=r.questions;
        s.suggestions=validateSuggestions(s.questions,{suggestions:r.suggestions});
        s.progress=r.progress;s.state='待逐题复核';
      }
      if(r.inflight){
        s.error=unknown(r.inflight);
        s.inflight=r.inflight;
      }
      s.retrySafe=r.retrySafe===true && !s.inflight;
      if(r.decision){
        if(!s.suggestions || s.error)throw Error();
        // Recheck the complete decision against this exact group and rubric.
        const answers=Object.freeze(r.decision.answers.map(a=>Object.freeze(a)));
        teacherDecision(s,r.decision.total,answers,()=>s.answers===answers);
        if(!finalCells(s))throw Error();
        s.progress=answers;
      }
      return s;
    });
    outline.value=pack.outline;shared.paper=pack.paper;shared.key=pack.key;
    entries=pack.entries;students=restored;
    mapFiles();
    for(const s of students){
      s.open=button('',()=>select(s));get('[data-roster]').append(s.open);
    }
    savedBatch=true;
    finishEditing();
    const target=students.find(s=>s.id===last);
    if(target)select(target);
    saved.textContent='已恢复本机进度 · '+students.filter(finalCells).length+' 人已确认。不会自动发送。';
    notice.textContent='中断或失败的请求可能已计费。请核实后单独重试；继续识别仅处理未开始的学生。';
  }
  async function connect(){
    if(root.hidden || !enabled() || journal || broken || loading || closed)return;
    loading=true;owner=account();
    saved.textContent='正在检查本机进度…';
    try{
      journal=await openJournal(trial?mode+':'+owner:detail?'detail:'+owner:stress?'stress:'+owner:exam?'exam20:'+owner:large?'practice60:'+owner:practice?'practice:'+owner:owner,sameAccount);
      const data=await journal.load();
      if(closed || !sameAccount()){journal.close();return;}
      if(data)restore(data);
      else saved.textContent='本机暂无进度。确认分组并锁定后开始自动保存。';
    }catch(error){problem(error);}
    finally{loading=false;refresh();}
  }

  const dirty = () => students.length || entries.length || shared.paper.length || shared.key.length;
  const warn = event => {
    if (dirty() && (!savedBatch || snapshot || broken || pendingWrites || busy)) { event.preventDefault(); event.returnValue = ''; }
  };
  window.addEventListener('beforeunload', warn);
  function guardNavigation(event) {
    if (!root.isConnected || !dirty() || !event.target.closest?.('[data-nav],[data-nav-toggle]')) return;
    if(savedBatch&&!broken&&!pendingWrites&&!snapshot&&!busy)return;
    const prompt = '离开后未保存的改动可能丢失，进行中的请求可能已计费。确定离开吗？';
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
  if(practice)get('[data-demo]').onclick=async()=>{
    if(closed || imports.disabled || busy || !sameAccount())return;
    if(snapshot || outline.value || entries.length || shared.paper.length || shared.key.length){
      notice.textContent='仅可在空白练习批次载入示例，已保留现有内容。';return;
    }
    busy=true;refresh();notice.textContent='正在载入合成示例…';
    try{
      const {expandFiles}=await import('./grading-pdf.mjs');
      const files=await Promise.all((stress?['paper','key','G01_p1','G02_p1','G03_p1']:exam?['paper','key','E01_p1','E02_p1','E03_p1']:large?['paper','key']:['paper','key','S01_p1','S02_p1']).map(async id=>{
        const name=id+'.pdf';
        const response=await fetch(new URL('../grading-samples/'+(stress?'stress/':exam?'exam20/':'')+name,import.meta.url),{credentials:'omit',redirect:'error'});
        if(!response.ok)throw Error();
        return new File([await response.blob()],name,{type:'application/pdf'});
      }));
      const expand=(items,limit)=>expandFiles(items,limit,msg=>{notice.textContent=msg;},48*MB);
      const count=exam?2:1, expectedPages=exam?6:large?120:4;
      const paper=await expand(files.slice(0,1),count),key=await expand(files.slice(1,2),count);
      const pdfs=large?(await import('./grading-fixtures.mjs')).classPdfs():files.slice(2);
      const sheets=await expand(pdfs,expectedPages);
      if(closed || !sameAccount())return;
      if(paper.length!==count || key.length!==count || sheets.length!==expectedPages || ![...paper,...key,...sheets].every(valid))throw Error();
      shared.paper=paper;shared.key=key;entries=sheets.map(suggestGroup);outline.value=stress?'1-8':exam?'1-20':'1-2';
      if(large||exam){
        const original=entries.slice();
        const verify=button(stress?'核对并确认内置样例 G01 至 G03 每人两页':exam?'核对并确认内置样例 E01 至 E03 每人两页':'核对并确认内置样例 T01 至 T60 每人两页',()=>{
          if(busy||imports.disabled||entries.length!==expectedPages||!entries.every((e,i)=>e===original[i]&&e.id===(stress?'G':exam?'E':'T')+String(1+Math.floor(i/2)).padStart(2,'0')&&e.page===1+i%2)){
            notice.textContent='样例分组已更改，请逐页确认。';return;
          }
          for(const e of entries)e.own.checked=e.checked=true;
          check();verify.remove();notice.textContent='已核对内置合成样例。';
          get('[data-lock]').scrollIntoView({block:'center'});
        });
        verify.dataset.verifyDemo='';get('[data-demo]').after(verify);
      }
      mapFiles();notice.textContent='示例已载入，请逐页确认归属。';
    }catch{notice.textContent='示例载入失败，请检查网络或手动选择 PDF。';}
    finally{busy=false;if(!closed){refresh();check();}}
  };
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
    if(closed)return;
    connect();
    const unavailable=broken || !journal || loading || !sameAccount();
    if(!imports.hidden)imports.disabled=unavailable || busy;
    if(snapshot && !broken)saved.textContent='修改分组中 · 重新锁定前仅保留上次锁定的进度。';
    queue.inert=!!owner&&!sameAccount();
    work.inert=queue.inert;
    const canRead=meta.locked && validCrop();
    if(!queue.hidden){
      dashboard(root,meta,students);
      const timing=meta.meter;
      get('[data-duration]').textContent=['共用识别','答题卡识别','评分'].map((label,i)=>{
        const t=timing[['shared','sheet','score'][i]];
        return label+' '+t.n+' 次 / '+(t.ms/1000).toFixed(2)+' 秒';
      }).join(' · ')+'（有耗时回传的成功请求）';
      const count=focusList(get('[data-focus-list]'),students,jump,busy,get('[data-category]').value);
      get('[data-focus-count]').textContent=count+' 项';
      get('[data-shared]').hidden=!!meta.common;
      get('[data-shared]').disabled=unavailable||busy||!enabled();
      get('[data-shared-state]').textContent=meta.locked?'共用材料已确认 · '+meta.common.rows.length+' 题':
        meta.common?'请核对共用内容':meta.uncertain?'共用识别已中断，重新请求可能计费':'仅识别一次，核对后再处理个人答题卡';
      common.hidden=!meta.common||meta.locked;common.disabled=unavailable||busy;
      get('[data-change]').hidden=!meta.locked;
      get('[data-change]').disabled=busy||unavailable;
      get('[data-trim-all]').disabled=unavailable||busy;
      get('[data-crop-values]').hidden=!meta.crop;
      get('[data-crop-info]').textContent=!validCrop()?'请输入非负整数，每个方向合计小于 90%，至少裁去一边。':
        meta.crop?'仅应用于之后的识别，逐页预览后发送。原图不变。':'关闭时逐页手动裁剪或遮盖。';
    }
    const confirmed = students.filter(finalCells);
    const mismatch = examMismatch(confirmed);
    get('[data-mismatch]').textContent = mismatch;
    get('[data-excel]').disabled=busy || queue.hidden || !students.length || confirmed.length !== students.length || !!mismatch;
    const partial = get('[data-partial]');
    partial.hidden = !confirmed.length || confirmed.length === students.length;
    partial.disabled = busy || !!mismatch;
    partial.textContent = '仅导出已确认的 ' + confirmed.length + ' 人（Excel）';
    const failed = students.filter(s=>s.error).length;
    const retryCount = students.filter(safeRetry).length;
    const remaining = students.filter(s=>!s.draft && !s.error && s.state !== '识别中').length;
    get('[data-retry-failed]').disabled = unavailable || busy || !enabled() || !canRead || !retryCount;
    get('[data-retry-failed]').textContent = '重试识别失败项（' + retryCount + '）';
    get('[data-unlock]').disabled = unavailable || busy;
    get('[data-run]').textContent = '逐生识别（待处理 ' + remaining + '）';
    get('[data-progress]').textContent = '已识别 ' + students.filter(s=>s.draft).length + '/' + students.length +
      ' · 失败 ' + failed + ' · 教师已确认 ' + confirmed.length + ' 人';
    get('[data-run]').disabled = unavailable || busy || !enabled() || !canRead || !students.some(s=>!s.draft && !s.error);
    get('[data-pause]').disabled = !busy || pause;
    get('[data-clear-batch]').disabled = unavailable || busy;
    const retry=work.querySelector('[data-retry]');
    if(retry)retry.disabled=busy || !enabled() || unavailable || !canRead;
    const score=work.querySelector('[data-score]');
    if(score){
      score.disabled=busy || !enabled() || unavailable || !!active?.suggestions ||
        !work.querySelector('[data-confirm]').checked;
      score.textContent=active?.suggestions?'已生成建议，无需重发':
        active?.error?'仅重试 '+active.id+' 的评分':'按核对后的内容生成建议';
    }
    for (const b of root.closest('.grading').querySelectorAll('.gr-modes button')) b.disabled = busy;
    for (const s of students) {
      s.open.textContent = s.id + ' · ' + s.files.length + ' 页 · ' + (confirmed.includes(s) ? '已确认 '+s.total+' 分' : s.error || s.state);
      s.open.disabled = busy;
      s.open.classList.toggle('primary',active===s);
    }
    if(active?.editor){
      const locked=confirmed.includes(active) && !active.editing;
      active.editor.disabled=busy || unavailable || locked;
      active.reopen.hidden=!locked;
      active.reopen.disabled=busy || unavailable;
    }
  }
  get('[data-unlock]').onclick = () => {
    if (busy || snapshot || broken || pendingWrites) return;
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
    renderCommon();
    notice.textContent = '识别时仅发送当前学生答题卡。评分时逐生发送已核对的题文及作答，每次单独确认。';
    refresh();
  }
  get('[data-undo]').onclick = () => {
    if (busy || closed || !snapshot || broken) return;
    outline.value=snapshot.outline;
    entries = snapshot.entries;
    shared.paper = snapshot.paper;
    shared.key = snapshot.key;
    mapFiles();
    finishEditing();
    saved.textContent='已恢复上次锁定的本机进度。';
  };
  get('[data-lock]').onclick = async () => {
    const {ready,groups} = inspectGroups(entries);
    const expected=expectedNumbers(outline.value);
    if (!expected || !ready || !shared.paper.length || !shared.key.length || busy || imports.disabled || closed) return;
    // Snapshot selected local files so later moves or edits cannot change a restored batch.
    const copies=new Map();
    const local=file=>copies.get(file)||file;
    busy=true;refresh();
    try{
      for(const f of [...shared.paper,...shared.key,...entries.map(e=>e.file)]){
        if(closed || !sameAccount())return;
        if(!detached.has(f) && !copies.has(f)){
          const clone=new File([await f.arrayBuffer()],f.name,{type:f.type});
          detached.add(clone);
          copies.set(f,clone);
        }
      }
    }catch{notice.textContent='读取原图失败，未锁定。请重新选择文件。';return;}
    finally{busy=false;refresh();}
    // Never transfer an old review by name alone. Match the exact ordered File objects.
    const keep = new Map();
    const unchanged = (a,b) => a.length === b.length && a.every((file,i)=>file === b[i]);
    const samePaper=snapshot && snapshot.outline===outline.value && unchanged(snapshot.paper,shared.paper) && unchanged(snapshot.key,shared.key);
    if (samePaper) {
      for (const s of students) {
        const next = groups.get(s.id);
        if (next?.length === s.files.length && s.files.every((file,i)=>next[i].file === file)) keep.set(s.id,s);
      }
    }
    const removed = students.filter(s=>(s.draft||s.error) && !keep.has(s.id));
    if (removed.length && !confirm('重新锁定会清除以下编号的识别、复核和成绩：' +
        removed.map(s=>s.id).join('、') + '。确定继续吗？')) return;
    if(!samePaper){
      meta.common=null;meta.locked=false;meta.uncertain=false;
    }
    shared.paper=shared.paper.map(local);
    shared.key=shared.key.map(local);
    for(const e of entries)e.file=local(e.file);
    mapFiles();
    students = [];
    get('[data-roster]').replaceChildren();
    for (const [id,group] of groups) {
      const s = keep.get(id) || {id,expected,files:group.map(e=>e.file),state:'待识别'};
      s.open = button('',()=>select(s));
      students.push(s);
      get('[data-roster]').append(s.open);
    }
    busy=true;pause=true;
    finishEditing();
    if(exam||large)queue.scrollIntoView({block:'start'});
    await save(null,true);
    busy=false;refresh();
  };
  get('[data-change]').onclick=e=>{
    if(!e.isTrusted||busy||broken||!meta.locked)return;
    if(students.some(s=>s.draft)){
      if(!confirm('修改共用标准须重新核对全部识别与评分，将清除本批逐生结果。请先导出成绩。确定继续？'))return;
      work.replaceChildren();active=null;
      students=students.map(({id,expected,files})=>{
        const s={id,expected,files,state:'待识别'};
        s.open=button('',()=>select(s));return s;
      });
      get('[data-roster]').replaceChildren(...students.map(s=>s.open));
    }
    meta.locked=false;renderCommon();refresh();save(null,true);
  };
  get('[data-shared]').onclick=async e=>{
    if(!e.isTrusted||closed||broken||busy||meta.common||!enabled()||!sameAccount())return;
    if(meta.uncertain&&!confirm('上次共用材料识别结果未知，重试可能再次计费。继续吗？'))return;
    busy=true;pause=false;refresh();
    const previous=meta.uncertain;
    try{
      const pages={phase:'shared',expected:expectedNumbers(outline.value),paper:await encode(shared.paper),key:await encode(shared.key)};
      if(pause || closed)return;
      meta.common=await ask(null,pages,'全班共用材料');
      meta.uncertain=false;renderCommon();notice.textContent='核对共用标准后再开始逐生识别。';
    }catch(error){
      if(error.name==='AbortError'&&!controllerAborted)meta.uncertain=previous;
      notice.textContent=meta.uncertain?'未获得有效共用内容。请检查服务，核实用量后再试。':'本次未发送。';
    }finally{if(!closed)await save();busy=false;refresh();}
  };
  let controllerAborted=false;
  async function ask(questions,pages,label,student) {
    controllerAborted=false;
    const phase=pages?.phase||'score';
    let counted=false, started=false;
    controller = new AbortController();
    try {
      // Only a confirmed request can become an uncertain charge on reload.
      const beforeSend=async()=>{
        if(closed || broken || !sameAccount() || (pages && pause))throw new DOMException('Cancelled','AbortError');
        meta.pending=phase;
        if(student)student.inflight=pages?'识别':'评分';
        else meta.uncertain=true;
        if(!await save(student) || closed || !sameAccount() || (pages && pause))throw new DOMException('Cancelled','AbortError');
        started=true;
      };
      // A cached older transport cannot signal the send boundary.
      if(!requestGrading.hasSendCheckpoint)await beforeSend();
      const response = await requestGrading(questions,controller.signal,pages,label,beforeSend);
      const data=await response.json().catch(()=>null);
      if(response.ok || data?.usage || response.status>=500 || response.status===429)recordUsage(meta,phase,data?.usage,response.ok);
      counted=true;
      if (!response.ok) {
        if (response.status === 404 || (response.status === 503 &&
            data?.code === 'GRADING_NOT_CONFIGURED')) {
          pause = true;
          markUnconfigured();
          notice.textContent = 'AI 阅卷未配置，已停止批量请求。请先保留已有成绩。';
        } else if (response.status === 401 || response.status === 403) {
          pause = true;
          notice.textContent = response.status === 401
            ? '登录失效，已暂停。请重新登录同一账号续阅。'
            : '已暂停，当前账号没有 AI 阅卷权限。';
        } else if ([429,503].includes(response.status)) {
          pause = true;
          notice.textContent = '服务未配置、无权限或暂不可用，已暂停。请检查服务后重试。';
        }
        const rejection=Error();
        rejection.metered=Number.isSafeInteger(data?.usage?.input)&&Number.isSafeInteger(data?.usage?.output);
        rejection.retrySafe=[400,401,403,404,413].includes(response.status);
        throw rejection;
      }

      if (closed || controller.signal.aborted || !sameAccount()) throw Error();
      return pages ? validateDraft(data) : validateSuggestions(questions,data);
    } catch(error){
      if(!started)throw new DOMException('Not sent','AbortError');
      if(!counted&&(error.name!=='AbortError'||controller.signal.aborted))meta.meter.missing++;
      throw error;
    } finally { meta.pending=null;controllerAborted=controller.signal.aborted; controller=null; }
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
    if (!sameAccount() || broken || closed || busy || !enabled() || !list.length) return;
    busy = true; pause = false; notice.textContent = ''; refresh();
    try {
      if(!meta.locked || !meta.common || !validCrop())return;
      let failures = 0;
      for (const s of list) {
        if (closed || pause || broken || !sameAccount()) break;
        if(s.draft || !students.includes(s))continue;
        const priorError=s.error, priorFlight=s.inflight, priorSafe=s.retrySafe;
        s.retrySafe=false;
        s.error = ''; s.state = '识别中'; refresh();
        try {
          const pages = {phase:'sheet',cross:meta.cross===true,zones:meta.zones===true,expected:s.expected,crop:meta.crop,sheet:await encode(s.files)};
          if (JSON.stringify({operation:'recognize',pages}).length>48*MB || closed) throw Error();
          if(pause){s.error=priorError;s.retrySafe=priorSafe;s.state='待识别';break;}
          s.draft = align(meta.common,await ask(null,pages,s.id,s));
          s.inflight=null;
          failures = 0;
          s.state = '待核对';
        } catch (error) {
          if(closed)break;
          if(error?.name==='AbortError' && !controllerAborted){
            s.inflight=priorFlight;s.error=priorError;s.retrySafe=priorSafe;s.state='待识别';pause=true;notice.textContent='本次未发送，队列已暂停。';
            await save(s);break;
          }
          s.retrySafe=(!s.inflight || error?.retrySafe===true) && (!priorError || priorSafe===true);
          if(s.retrySafe)s.inflight=null;
          s.error=s.retrySafe?'识别失败，点击重试':unknown('识别');
          if(!s.retrySafe){
            pause=true;
            notice.textContent='未能确认识别结果，队列已暂停。可能已经计费，请核实后单独重试。';
          }
          if (++failures >= 3) {
            pause = true;
            notice.textContent = '连续三份失败，已暂停。请检查服务及图片后再继续。';
          }
        }
        if(!await save(s))break;
        refresh();
      }
    } catch { notice.textContent = '共用材料读取失败或过大，请检查后重新导入。'; }
    finally { busy = false; refresh(); if (!closed && active && !active.editor) select(active); }
  }
  get('[data-run]').onclick = () => recognize(students.filter(s=>!s.draft && !s.error));
  get('[data-retry-failed]').onclick = () => {
    const failed=students.filter(safeRetry);
    if(failed.length && confirm('仅重试识别失败的 '+failed.length+' 人，可能重复计费。继续吗？'))recognize(failed);
  };
  get('[data-pause]').onclick = () => { pause = true; refresh(); };
  function editorFor(s) {
    const editor = document.createElement('fieldset');
    const scan = document.createElement('div'), message = document.createElement('p');
    const review = template.cloneNode(true);
    review.querySelector('h3').textContent = s.id + ' · 教师逐题复核';
    review.querySelector('[data-final]').textContent = '确认 ' + s.id + ' 的最终成绩';
    editor.append(scan,message,review);
    s.reopen=button('修改已确认成绩',()=>{
      if(busy || broken || active!==s || !finalCells(s))return;
      if(!confirm('修改分数或理由会撤销该生的确认，修改题文还会清除建议。继续吗？'))return;
      s.editing=true;refresh();
    });
    s.reopen.dataset.reopen='';
    function clearReview() {
      teacherDecision(s,null,null);
      s.questions=s.suggestions=s.progress=null;
      s.draft.rows=[...scan.querySelectorAll('[data-rows] > *')].map(row=>{
        const item={issue:row.dataset.issue||''};
        for(const field of row.querySelectorAll('[data-field]')){
          item[field.dataset.field]=field.type==='number' ? field.valueAsNumber : field.value;
        }
        return item;
      });
      s.total = null; s.state = '待核对';
      review.hidden = true;
      review.querySelector('.gr-results').replaceChildren();
      review.querySelector('.gr-total').textContent = '';
      review.querySelector('[data-final]').onclick = null;
      message.textContent=s.error?'上次评分未完成。仅重试当前学生可能再次计费。':'';
      refresh();save(s);
    }
    async function grade(questions) {
      if (closed || broken || !sameAccount() || busy || !enabled() || active !== s) return;
      if (!review.hidden) {message.textContent='已有建议，无需再次计费。请直接复核；如需更正，请编辑识别内容。';return;}
      if((s.error||s.inflight) && !confirm('仅重试 '+s.id+' 的评分，上次请求可能已计费。继续吗？'))return;
      s.draft.rows=questions.map((q,i)=>({...q,issue:s.draft.rows[i]?.issue||''}));
      const priorError=s.error, priorFlight=s.inflight;
      s.error='';message.textContent='正在核对并请求建议，请勿重复发送。';
      busy = pause = true; s.state = '评分中'; refresh();
      try {
        if(!await save(s)||closed||!sameAccount())return;
        const suggestions = await ask(questions,null,s.id,s);
        s.inflight=null;
        s.state = '待逐题复核';
        s.questions=questions;s.suggestions=suggestions;
        paintScores();
        if(large)review.scrollIntoView({block:'center'});
      } catch (error) {
        if(closed)return;
        if(error?.name==='AbortError' && !controllerAborted){s.inflight=priorFlight;s.error=priorError;s.state='待核对';message.textContent='已取消发送';return;}
        if(error?.retrySafe===true && !priorFlight)s.inflight=null;
        if(error?.metered)s.inflight=null;
        s.error=error?.metered?'评分无有效结果，本次用量已统计':s.inflight?unknown('评分'):'评分失败';
        message.textContent=s.error+'。请核实后再单独重试，可能重复计费。';
      } finally { if(!closed)await save(s);busy = false; refresh(); }
    }
    mountScan(scan,{paperImage,reset:clearReview,grade,status:message,enabled,initial:s.draft,expected:s.expected});
    function paintScores() {
      scan.querySelector('[data-confirm]').checked=true;
      scan.querySelector('[data-confirm]').disabled=true;
      scan.querySelector('[data-score]').disabled=true;
      showReview(s.questions,s.suggestions,review,message,(total,answers,stillReviewed,progress)=>{
        teacherDecision(s,total,answers,stillReviewed);
        s.progress=answers||progress;
        if(total!=null){
          s.editing=false;
          requestAnimationFrame(()=>{
            if(active===s && !closed && finalCells(s))work.querySelector('[data-next-answer]')?.scrollIntoView({block:'nearest'});
          });
        }
        s.state='待逐题复核';refresh();save(s);
      },s.progress?{progress:s.progress,total:s.total}:null);
    }
    if(s.suggestions)paintScores();
    else if(s.error)message.textContent=s.error+'。核对后仅重新生成本人的建议，可能重复计费。';
    return editor;
  }
  function select(s) {
    if (busy || closed || !sameAccount()) return;
    if(active)active.editing=false;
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
      work.append(s.reopen,s.editor);
    } else if (s.error) {
      const retry = button('仅重试 '+s.id,()=>{
        if(!s.draft && s.error && confirm('仅重试 '+s.id+'，上次请求可能已计费。继续吗？'))recognize([s]);
      });
      retry.dataset.retry = '';
      work.append(safeRetry(s)?'识别失败，请检查图片、8 MB 请求限制及服务状态。':
        '上次请求可能已计费，不会批量重发。请核实后再单独重试。',retry);
    }
    if(s.draft){
      const next=button('下一份待核对答卷',()=>{
        if(busy||closed||!sameAccount())return;
        const i=students.indexOf(s);
        const t=[...students.slice(i+1),...students.slice(0,i)].find(x=>x.draft&&!finalCells(x));
        if(!t){notice.textContent='没有其他待核对答卷。';return;}
        select(t);
        work.querySelector('[data-confirm]')?.scrollIntoView({block:'center'});
      });
      next.dataset.nextAnswer='';
      work.append(next);
    }
    refresh();
  }
  get('[data-clear-batch]').onclick = async () => {
    const message = '清除整批材料、分组和已确认成绩？此操作无法撤销。';
    if (busy || broken || pendingWrites || (dirty() && !confirm(message))) return;
    if(savedBatch){
      busy=true;refresh();
      try{await journal.write([],null,null);savedBatch=false;saved.textContent='本机记录已清空。';}
      catch(error){problem(error);return;}
      finally{busy=false;refresh();}
    }
    meta=freshMeta();zones.checked=false;cross.checked=false;cross.disabled=true;cropBox.checked=false;common.replaceChildren();
    get('[data-verify-demo]')?.remove();outline.value=''; entries = []; students = []; shared.paper = []; shared.key = []; active = null;
    snapshot = null;
    get('[data-undo]').hidden = true;
    work.replaceChildren(); get('[data-roster]').replaceChildren();
    queue.hidden = true; imports.disabled = imports.hidden = false;
    notice.textContent = '';
    mapFiles(); refresh();
  };
  mapFiles(); refresh();
  function accountChanged(){
    if(owner && !sameAccount()){
      dispose();root.replaceChildren('账号已变更，请刷新并重新检查教师授权。');
    }
  }
  window.addEventListener('storage',accountChanged);
  window.addEventListener('pageshow',accountChanged);
  function suspend(){pause=true;controller?.abort();}
  function dispose(){
    closed = true;
    journal?.close();
    window.removeEventListener('storage',accountChanged);
    window.removeEventListener('pageshow',accountChanged);
    controller?.abort();
    window.removeEventListener('beforeunload',warn);
    document.removeEventListener('click',guardNavigation,true);
    hideImage();
  }
  return {refresh,suspend,busy:()=>busy||loading,dispose};
}
