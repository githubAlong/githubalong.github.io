import { sources } from './grading-api.mjs';

import {expectedNumbers,coversPaper} from './grading-store.mjs';

function documentIcon(key) {
  const marks = {
    paper: '<path d="M27 22h15M27 29h24M27 36h18M27 43h23M27 50h12"/>',
    key: '<path d="m26 24 3 3 5-6m-8 16 3 3 5-6m-8 16 3 3 5-6M39 25h12M39 38h12M39 51h12"/>',
    sheet: [24,37,50].map((y,i) => [28,39,50].map((x,j) =>
      `<circle cx="${x}" cy="${y}" r="3" fill="${j === [1,0,2][i] ? 'currentColor' : 'none'}"/>`).join('')).join(''),
  };
  return `<svg aria-hidden="true" viewBox="0 0 80 76" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
    <rect x="22" y="10" width="43" height="56" rx="6" transform="rotate(10 44 38)" fill="currentColor" opacity=".14"/>
    <rect x="17" y="8" width="44" height="56" rx="6" fill="var(--card)"/>${marks[key]}
    <circle cx="59" cy="58" r="11" fill="currentColor"/><path d="M54 58h10m-5-5v10" stroke="white"/></svg>`;
}

export function mountScan(root, { paperImage, reset, recognize, grade, status, enabled, initial, expected }) {
  root.innerHTML = `
    <div class="gr-stage"><h3>导入阅卷材料</h3><span>每次导入一位学生的答卷</span></div>
    <div class="gr-sources"></div>
    <div class="gr-summary">
      <div><b data-count>已导入 0 / 3 组</b><span class="gr-meter" aria-hidden="true"><i></i><i></i><i></i></span></div>
      <button type="button" class="btn" data-sample>载入合成 PDF 样例</button>
      <button class="btn primary" data-read>识别并对齐题目</button>
    </div>
    <p class="gr-limits">支持多页 PDF（每份 ≤ 30 MB）、JPG / PNG（每张 ≤ 5 MB）。PDF 在本机逐页转图，每组最多 12 页，编码后合计不超过 8 MB。</p>
    <div data-draft hidden>
      <h3>核对原图与识别内容</h3>
      <p data-warning></p>
      <p>逐题检查三组题号和内容。可与上一行交换错配内容、直接修改文字、补录漏题或删除重复行。确认空白卷时请填“未作答”。最多 50 行。</p>
      <label>按原卷填写全部应评题号（例如 1-10,11a,11b）<input data-expected autocomplete="off" maxlength="1250"></label>
      <p data-coverage role="status"></p>
      <div data-rows></div>
      <button class="btn" data-extra>＋ 补录漏题</button>
      <p><label><input type="checkbox" data-confirm> 已核对页数、题目匹配、作答、满分和评分标准，并处理所有疑点</label></p>
      <button class="btn primary" data-score>按核对后的内容生成建议</button>
    </div>`;
  const find = s => root.querySelector(s);
  const pages = { paper: [], key: [], sheet: [] };
  const read = find('[data-read]');
  const draft = find('[data-draft]');
  const rows = find('[data-rows]');
  const confirmDraft = find('[data-confirm]');
  const score = find('[data-score]');
  const outline=find('[data-expected]');
  if(expected){outline.value=expected.join(',');outline.readOnly=true;}
  outline.oninput=edited;
  const sample=find('[data-sample]');
  const redraw = {};
  const empty=()=>Object.values(pages).every(group=>!group.length);
  let loading = 0;
  sample.onclick = async () => {
    if (loading || initial || !empty() || !draft.hidden) return;
    loading++;
    refresh();
    status.textContent='正在加载三份合成 PDF，尚未调用模型…';
    try {
      const {expandFiles}=await import('./grading-pdf.mjs');
      const hashes={
        "paper": "1384977bda215a18c88484c65c2ac5d0b7fb0f7aa9cbacf3ebbb4e44d4b39e0a",
        "key": "fcd26e7e04d682d0c1436f6f6ac243baee92c3782524b981aafdc57055adca17",
        "sheet": "4158066165a4ef57b01bc8850e316b28920cbfc6eec3f97f06a8fa89dca4a296"
      };
      const images={};
      for(const [key,expectedHash] of Object.entries(hashes)){
        const url=new URL('../grading-demo/'+key+'.pdf',import.meta.url);
        const response=await fetch(url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(20000)});
        if (!response.ok) throw Error();
        const bytes=await response.arrayBuffer();
        const digest=await crypto.subtle.digest('SHA-256',bytes);
        const hex=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
        if (hex!==expectedHash) throw Error();
        const file=new File([bytes],key+'.pdf',{type:'application/pdf'});
        const [page]=await expandFiles([file],1,msg=>{status.textContent=msg});
        images[key]=await paperImage(page);
      }
      if (!root.isConnected || !empty() || !draft.hidden) return;
      reset();
      for(const [key,image] of Object.entries(images)){
        pages[key].push(image);
        redraw[key]();
      }
      status.textContent='已载入合成 PDF 样例 · 2 题。尚未发送。可逐页选择裁去页眉页脚，核对后再发送。';
    } catch {
      status.textContent='合成样例加载或校验失败，未导入。请检查网络或手动选择 PDF。';
    } finally {
      loading--;
      refresh();
    }
  };
  function refresh() {
    sample.disabled = loading>0 || !empty() || !draft.hidden;
    read.disabled = !enabled() || loading > 0;
    const ids=expected || expectedNumbers(outline.value);
    const current=[...rows.children].map((row,i)=>{
      const value=k=>row.querySelector('[data-field='+k+']').value.trim();
      return {id:i+1,number:value('number'),keyNo:value('keyNo'),sheetNo:value('sheetNo')};
    });
    const missing=ids?.filter(id=>!current.some(q=>q.number===id));
    const ok=coversPaper(current,ids);
    find('[data-coverage]').textContent=!ids?'请独立核对原卷并填写 1 至 50 个不重复题号。':
      ok?'题号已覆盖 '+ids.length+' 题，请核对内容和满分。':
      (missing.length?'缺题：'+missing.join('、')+'。':'')+'请补齐漏题、去重并统一三方题号。';
    confirmDraft.disabled=!ok;
    if(!ok)confirmDraft.checked=false;
    score.disabled = loading > 0 || !enabled() || !confirmDraft.checked || !ok;
    find('[data-extra]').disabled = rows.children.length >= 50;
  }
  function edited() {
    reset();
    confirmDraft.checked = false;
    refresh();
  }
  function discard() {
    if (!draft.hidden && !confirm('更改图片会清除识别内容和复核记录，继续吗？')) return false;
    draft.hidden = true;
    rows.replaceChildren();
    edited();
    return true;
  }
  for (const [key, label] of Object.entries(sources)) {
    const box = document.createElement('section');
    box.dataset.source = key;
    box.tabIndex = 0;
    box.innerHTML = `<header><strong>${label}</strong><span>0 页</span></header>
      <label class="gr-upload">${documentIcon(key)}<b>选择图片或 PDF</b>
        <input aria-label="${label}，选择图片或 PDF" type="file" multiple accept="image/png,image/jpeg,application/pdf,.pdf"></label>
      <small>选中本组后按 Ctrl + V 粘贴截图</small><div></div>`;
    const input = box.querySelector('input');
    const gallery = box.querySelector('div');
    const group = pages[key];
    redraw[key]=draw;
    function draw() {
      sample.disabled = loading>0 || !empty() || !draft.hidden;
      box.querySelector('header span').textContent = group.length + ' 页';
      box.classList.toggle('gr-filled', !!group.length);
      if (!group.length) box.classList.remove('gr-expanded');
      box.querySelector('.gr-upload b').textContent = group.length ? '继续添加' : '选择图片或 PDF';
      const count = Object.values(pages).filter(items => items.length).length;
      find('[data-count]').textContent = '已导入 ' + count + ' / 3 组';
      root.querySelectorAll('.gr-meter i').forEach((bar, i) => bar.classList.toggle('on', i < count));
      gallery.replaceChildren();
      group.forEach((url, i) => {
        const page = document.createElement('div');
        page.innerHTML = `<img alt="${label} 第${i+1}页"><div class="gr-actions">第 ${i+1} 页
          <button class="btn sm" data-up>前移</button><button class="btn sm" data-remove>移除</button></div>`;
        const img = page.querySelector('img');
        img.src = url;
        img.onclick = () => box.classList.toggle('gr-expanded');
        const up = page.querySelector('[data-up]');
        up.disabled = !i;
        up.onclick = () => {
          if (loading || !discard()) return;
          [group[i-1], group[i]] = [group[i], group[i-1]];
          draw();
        };
        page.querySelector('[data-remove]').onclick = () => {
          if (loading || !discard()) return;
          group.splice(i, 1);
          draw();
        };
        gallery.append(page);
      });
    }
    async function append(files) {
      if (!files.length) return;
      if (loading) { status.textContent = '请等待图片处理完成后再添加。'; return; }
      if (group.length + files.length > 12) { status.textContent = '每组最多 12 页。'; return; }
      loading++;
      refresh();
      status.textContent = '正在本地处理图片…';
      try {
        const added = [];
        if (files.some(f=>f.type==='application/pdf' || /\.pdf$/i.test(f.name))) {
          const {expandFiles} = await import('./grading-pdf.mjs');
          files = await expandFiles(files,12-group.length,msg=>{status.textContent=msg});
        }
        let bytes = Object.values(pages).flat().reduce((n,url)=>n+url.length,0);
        for (const file of files) {
          const url = await paperImage(file);
          if ((bytes += url.length) > 48*1024*1024) throw Error('本地展开图超过 48 MB，请拆分或压缩。');
          added.push(url);
        }
        if (!discard()) return;
        group.push(...added);
        draw();
        status.textContent = label + '已载入 ' + group.length + ' 页，尚未发送。';
      } catch (error) {
        status.textContent = /^(PDF|转图|图片须|文件数|本地展开)/.test(error.message) ? error.message : '本批读取失败，请检查 PDF、JPG 或 PNG 格式和大小。';
      } finally { loading--; refresh(); }
    }
    input.onchange = () => { const files = [...input.files]; input.value = ''; append(files); };
    box.onpaste = event => {
      event.preventDefault();
      append([...event.clipboardData.files]);
    };
    find('.gr-sources').append(box);
  }

  const fields = { number:'试卷题号', keyNo:'答案题号', sheetNo:'答题卡题号', question:'题目',
    reference:'参考答案', rubric:'评分标准', answer:'学生答案', maxScore:'满分' };
  function addRow(data = {}) {
    const row = document.createElement('section');
    row.dataset.issue=data.issue || '';
    row.innerHTML = `<p class="gr-issue"></p><div class="gr-grid"></div>
      <div class="gr-actions"><button class="btn sm">删除此行</button>
      <button class="btn sm" data-swap="key">与上行交换答案及标准</button>
      <button class="btn sm" data-swap="sheet">与上行交换学生作答</button></div>`;
    const grid = row.querySelector('div');
    for (const [name,label] of Object.entries(fields)) {
      const el = document.createElement('label');
      const control = ['question','reference','rubric','answer'].includes(name) ? '<textarea></textarea>'
        : name === 'maxScore' ? '<input type="number" min="0.01" max="1000000" step="0.01">' : '<input type="text">';
      el.innerHTML = label + control;
      const field = el.firstElementChild;
      field.dataset.field = name;
      field.required = true;
      field.value = data[name] ?? '';
      grid.append(el);
    }
    const issues = () => {
      const warnings = data.issue ? ['识别提示：' + data.issue] : [];
      for (const field of grid.querySelectorAll('[data-field]')) {
        if (!field.value.trim() || !field.validity.valid) warnings.push('请核对' + fields[field.dataset.field]);
      }
      if (new Set([...grid.querySelectorAll('[type=text]')].map(f => f.value.trim())).size > 1)
        warnings.push('三方题号不同，请检查匹配关系');
      row.querySelector('p').textContent = warnings.join(' · ');
    };
    grid.oninput = () => { edited(); issues(); };
    row.querySelector('button').onclick = () => { row.remove(); edited(); };
    for (const button of row.querySelectorAll('[data-swap]')) {
      button.onclick = () => {
        const previous = row.previousElementSibling;
        if (!previous) return;
        const names = button.dataset.swap === 'key' ? ['keyNo','reference','rubric','maxScore'] : ['sheetNo','answer'];
        for (const name of names) {
          const selector = '[data-field=' + name + ']';
          const a = previous.querySelector(selector);
          const b = grid.querySelector(selector);
          [a.value, b.value] = [b.value, a.value];
        }
        previous.querySelector('.gr-grid').dispatchEvent(new Event('input'));
        issues();
      };
    }
    rows.append(row);
    issues();
    refresh();
  }
  find('[data-extra]').onclick = () => { addRow(); edited(); };
  read.onclick = async () => {
    if (Object.values(pages).some(group => !group.length)) {
      status.textContent = '请分别导入试卷、参考答案及评分标准、学生答题卡。';
      return;
    }
    if (JSON.stringify(pages).length + 64 > 48 * 1024 * 1024) {
      status.textContent = '本地展开图合计超过 48 MiB，请裁剪、压缩或分批导入。';
      return;
    }
    if (loading || !discard()) return;
    outline.value='';
    read.disabled = true;
    const result = await recognize(pages);
    refresh();
    if (!result) return;
    const { warning, rows: items } = result;
    find('[data-warning]').textContent = warning;
    items.forEach(addRow);
    draft.hidden = false;
    status.textContent = '识别到 ' + items.length + ' 行，请对照原图核实，特别注意漏题。';
    draft.scrollIntoView({ block: 'start' });
  };
  confirmDraft.onchange = () => { reset(); refresh(); };
  score.onclick = () => {
    const questions = [];
    const used = new Set();
    for (const row of rows.children) {
      const q = { id: questions.length + 1 };
      for (const field of row.querySelectorAll('[data-field]')) {
        const name = field.dataset.field;
        const value = field.value.trim();
        if (!value || !field.reportValidity()) {
          status.textContent = '请补全或修正识别内容后重新核对。';
          field.focus();
          return;
        }
        if (field.type === 'text') {
          const key = name + ':' + value;
          if (used.has(key)) {
            status.textContent = '题号重复，请核对匹配并注明小题号。';
            field.focus();
            return;
          }
          used.add(key);
        }
        q[name] = field.type === 'number' ? field.valueAsNumber : value;
      }
      questions.push(q);
    }
    if (confirmDraft.checked && coversPaper(questions,expected || expectedNumbers(outline.value))) grade(questions);
  };
  if (initial) {
    while (root.firstElementChild !== draft) root.firstElementChild.remove();
    find('[data-warning]').textContent = initial.warning;
    initial.rows.forEach(addRow);
    draft.hidden = false;
  }
  refresh();
  return refresh;
}
