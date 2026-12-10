/* ================= 自习（第 22 条） =================
   为什么要单独一页，而不是塞进「上课」：
     看自习是每周都会发生的事（晚自习、早读、周末自习），但它不是上课——
     没有备课、没有讲课、通常也不计课时费。记进「上课」会把课时费和统计口径弄脏：
     本月实际课时凭空变多，对账时又对不上钱。
     记进「考勤」也不对，考勤记的是「学生到没到」，这里要记的是「我看了哪一节、做了什么」。
   所以单独一张表、单独一页，口径各自独立，互不污染。 */
import {
  api, el, esc, toast, sheet, confirmDialog, ymd, fmtDateTime, studentUrl, shortPath,
  CLOCK24, validateClock24Inputs, normalizeClock24, WD_CN, parseDT,
} from './core.js';
import { registerView, icon, pageHead, state } from './ui.js';
import { NOTICE_FONTS, NOTICE_ALIGNMENTS, normalizeNoticeDisplay, noticeTextStyle, noticeTitleStyle } from './notice-display.mjs';
import { makeClsLabeler, clsShort } from './grade-class.mjs';
import { syncMaterialSharing } from './material-sharing.mjs';
import { STUDENT_TABS, studentTabModules, studentTabOrder } from './student-portal-settings.mjs';
import { load as loadLocalDB, save as saveLocalDB } from './localdb.js';

/* 单独占一个视图名还保留着，是为了 #/selfstudy 这种老链接能落到正确的地方；
   实际渲染走 render() 里的 translate，这里只做兜底。 */
registerView(async function selfstudy(main, ctx) {
  /* 页头由 renderSelfstudyBody 自己出（标题右边要挂发布按钮），这里不再套一层 */
  const box = el('<div id="ss-body"></div>');
  main.appendChild(box);
  return renderSelfstudyBody(box, ctx);
});

export async function renderSelfstudyBody(box, ctx = {}) {
  /* 通知管理页自己渲染页头（标题右侧要放「草稿状态 / 学生端预览 / 发布」），
     所以外层不能再套一次 pageHead，否则标题会出现两遍。
     签到管理和教师自习记录仍可从原路由打开。 */
  const mode = ctx.studentTab ? 'student' : (ctx.mode || 'manage');
  box.innerHTML = '';
  const pane = el('<div></div>');
  box.appendChild(pane);
  if (mode === 'student') return renderStudentSelfstudy(pane);
  if (mode === 'manage') return renderSelfstudyManage(pane);
  return renderMySelfstudy(pane);
}

/* ---------- ① 通知管理（教师端发布页） ----------
   一屏三件事：上面是学生端入口，中间左边写、右边就是学生真看到的那个网页，下面是历史通知。
   右侧不是示意图：标题 16px、正文按 noticeTextStyle(display)（默认 28px、黑体、居中、#172b4d）、
   署名靠右，学生打开 student.html 看到的就是这个样子。
   一条通知只对应一个班级；要发多个班就新建多条（班级从课表/名单里取，不提供手填）。 */
function ssClsLabel(grade, cls) {
  const g = String(grade || '').trim();
  const c = String(cls || '').trim();
  if (!g) return c;
  if (!c) return g;
  return c.startsWith(g) ? c : g + c;
}

/* 班级只从课表/名单里取，界面不提供手动新增入口（需求 4.3 第五条） */
function ssClassOptions(courses, rosters) {
  const seen = new Map();
  for (const r of [...rosters, ...courses]) {
    const scope = ssClsLabel(r?.grade, r?.class_name);
    if (!scope) continue;
    if (!seen.has(scope)) seen.set(scope, { scope, grade: r?.grade, class_name: r?.class_name });
  }
  const rows = [...seen.values()];
  const labeler = makeClsLabeler(rows);
  return rows
    .map((o) => ({ scope: o.scope, label: labeler(o.grade, o.class_name) || o.scope }))
    .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN', { numeric: true }));
}

function ssTaskStatus(task) {
  return task && task.status === 'published' ? 'published' : 'draft';
}

function ssStudentCard(notice, display) {
  const style = noticeTextStyle(display || loadLocalDB().meta?.studentTaskDisplay);
  const titleStyle = noticeTitleStyle(display || loadLocalDB().meta?.studentTaskDisplay);
  return `<article class="card card-pad">
    <h2 class="st-card-title" style="${titleStyle}">${esc(notice.title || '通知')}</h2>
    <div style="${style}">${esc(notice.content)}</div>
    <div class="tiny muted" style="margin-top:16px">${esc(notice.creator || '老师')} · ${esc(notice.date || '')}</div>
  </article>`;
}

const NC_LOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';

/* 排版面板：标题、正文各一组。data-t 指明改哪块，data-k 指明改哪个属性。 */
const NC_SWATCHES = ['#172b4d', '#000000', '#d92d20', '#0b7a4b', '#7a3cb8', '#946200'];
const NC_ALIGN_LABEL = { left: '靠左', center: '居中', right: '靠右' };
const NC_SIZE_RANGE = { title: [20, 48], body: [16, 40] };

function ncStyleBox(kind, label, block) {
  const [min, max] = NC_SIZE_RANGE[kind];
  return `<div class="nc-sbox">
    <h4>${label}</h4>
    <div class="nc-srow">
      <label class="nc-sf">字体<select data-t="${kind}" data-k="fontFamily">
        ${Object.entries(NOTICE_FONTS).map(([k, f]) => `<option value="${k}"${k === block.fontFamily ? ' selected' : ''}>${esc(f.label)}</option>`).join('')}
      </select></label>
      <label class="nc-sf">字号<input type="number" data-t="${kind}" data-k="fontSize" min="${min}" max="${max}" step="1" value="${block.fontSize}"></label>
    </div>
    <div class="nc-srow">
      <span class="nc-slab">颜色</span>
      <input type="color" class="nc-scp" data-t="${kind}" data-k="color" value="${esc(block.color)}" aria-label="${label}文字颜色">
      <div class="nc-swl">${NC_SWATCHES.map((c) => `<button type="button" class="nc-sw${c === block.color ? ' on' : ''}" data-t="${kind}" data-k="color" data-v="${c}" style="background:${c}" title="${c}"></button>`).join('')}</div>
    </div>
    <div class="nc-srow">
      <span class="nc-slab">对齐</span>
      <div class="nc-seg">${Object.entries(NC_ALIGN_LABEL).map(([k, text]) => `<button type="button" data-t="${kind}" data-k="align" data-v="${k}" class="${k === block.align ? 'on' : ''}">${text}</button>`).join('')}</div>
    </div>
  </div>`;
}

function ncWeekday(dateStr) {
  const d = parseDT(dateStr);
  return d && !isNaN(d) ? WD_CN[d.getDay()] : '';
}

async function renderSelfstudyManage(box) {
  box.innerHTML = pageHead(
    '通知管理',
    '左边改一个字，右边学生端跟着变；确认没问题，再发到学生手机上。',
    '<div class="nc-headact" id="nc-headact"></div>',
  );
  const root = el('<div class="nc" id="nc-root"></div>');
  box.appendChild(root);
  root.innerHTML = '<div class="nc-card"><div class="nc-state">加载中…</div></div>';

  let tasks = [];
  let classes = [];
  let link = null;
  let display = normalizeNoticeDisplay(loadLocalDB().meta?.studentTaskDisplay);
  let editingId = null;
  let errors = {};
  let busy = false;
  let savedAt = 0;
  let styleOpen = true;
  const today = ymd(new Date());
  const newNotice = () => ({ title: '班级通知', class_scope: 'all', class_label: '全部', date: today, content: '' });
  let form = newNotice();

  try {
    const [rows, courses, rosters, links] = await Promise.all([
      api.get('/selfstudy_tasks').catch(() => []),
      api.get('/courses').catch(() => []),
      api.get('/rosters').catch(() => []),
      api.get('/links'),
    ]);
    tasks = Array.isArray(rows) ? rows : [];
    classes = ssClassOptions(courses || [], rosters || []);
    link = (Array.isArray(links) ? links : []).find(item=>Number(item.enabled)===1) || null;
    /* 学生端排版以 link.display 为准（student.html 读的就是它），
       本机 meta 只是兜底：老师刚改完样式、云端还没同步时也能看到。 */
    display = normalizeNoticeDisplay(link?.display || loadLocalDB().meta?.studentTaskDisplay);
    /* 进来先打开最近一条通知：否则右边永远是空白的「班级通知」，
       老师看不出这条页面到底长什么样，也容易手一抖就新建一条重复的。 */
    const latest = tasks.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || (b.id - a.id))[0];
    if (latest) {
      editingId = latest.id;
      form = {
        title: latest.title || '', class_scope: latest.class_scope || 'all',
        class_label: latest.class_label || '全部', date: latest.date || today, content: latest.content || '',
      };
    }
  } catch (e) {
    root.innerHTML = `<div class="nc-card"><div class="nc-state"><b>加载失败</b>${esc(e.message || '请刷新页面重试')}
      <div><button class="nc-btn" id="nc-retry">重新加载</button></div></div></div>`;
    root.querySelector('#nc-retry').onclick = () => renderSelfstudyManage(box);
    return;
  }

  const current = () => tasks.find((t) => String(t.id) === String(editingId)) || null;
  const isPublished = () => ssTaskStatus(current()) === 'published';
  const creatorName = () => state.user?.nickname || '老师';
  const siteName = () => (form.class_label && form.class_label !== '全部' ? form.class_label + ' · ' : '') + (link?.title || '班级资料站');
  const urlPath = () => 'student.html?code=' + String(link?.code || '578fda0a').slice(0, 8);
  const classText = (t) => (t.class_label && t.class_label !== '全部' ? t.class_label : '全部');

  const resetEditor = () => {
    editingId = null;
    errors = {};
    savedAt = 0;
    form = newNotice();
  };

  const loadTask = (t) => {
    editingId = t.id;
    errors = {};
    savedAt = 0;
    form = {
      title: t.title || '', class_scope: t.class_scope || 'all', class_label: t.class_label || '全部',
      date: t.date || today, content: t.content || '',
    };
    paint();
  };

  const validate = () => {
    const e = {};
    const title = form.title.trim();
    if (!title) e.title = '请填写通知标题';
    else if (title.length > 20) e.title = '通知标题最多 20 字';
    if (!form.class_label) e.class = '请选择适用班级';
    if (!form.date) e.time = '请选择通知日期';
    if (!form.content.trim()) e.content = '请填写通知内容';
    else if (form.content.trim().length > 500) e.content = '通知内容最多 500 字';
    errors = e;
    paint();
    const first = root.querySelector('.is-err');
    first?.focus();
    return !Object.keys(e).length;
  };

  const payloadOf = (status) => ({
    title: form.title.trim(), class_scope: form.class_scope, class_label: form.class_label,
    date: form.date, content: form.content.trim(),
    status, creator: creatorName(),
  });

  const upsert = async (status) => {
    const body = payloadOf(status);
    if (editingId) await api.patch('/selfstudy_tasks/' + editingId, body);
    else {
      const created = await api.post('/selfstudy_tasks', body);
      editingId = created.id;
    }
    tasks = await api.get('/selfstudy_tasks');
    errors = {};
  };

  const flashSaved = () => {
    savedAt = Date.now();
    paint();
    setTimeout(() => { if (box.isConnected) paint(); }, 1500);
  };

  const doSave = async (status) => {
    if (busy || !validate()) return;
    busy = true;
    paint();
    try {
      await upsert(status);
      busy = false;
      flashSaved();
      if (status === 'published') toast('已发布到学生端');
      else if (status === 'draft' && current()) toast('已保存为草稿，学生端不再显示');
    } catch (e) {
      busy = false;
      toast(e.message || '保存失败', 'err');
      paint();
    }
  };

  const doDelete = async (task) => {
    if (busy || !task) return;
    busy = true;
    try {
      const confirmed = await confirmDialog(
        `删除「${task.title || '未命名通知'}」？删除后学生端将不再显示这条通知。`,
        { title: '删除通知', okText: '删除', danger: true },
      );
      if (!confirmed) return;
      await api.del('/selfstudy_tasks/' + encodeURIComponent(task.id));
      tasks = tasks.filter((t) => String(t.id) !== String(task.id));
      if (String(editingId) === String(task.id)) resetEditor();
      toast('已删除');
    } catch (e) {
      toast(e.message || '删除失败', 'err');
    } finally {
      busy = false;
      paint();
    }
  };

  /* 学生端预览（弹层）：按学生卡片的样子再给一遍，用来核对长文本换行 */
  const openPreview = () => sheet({
    title: '学生端通知预览',
    body: el(ssStudentCard({ ...form, creator: creatorName() }, display)),
    wide: true,
  });

  /* ---- 只刷新预览区：打字时整块重绘会把输入焦点弄丢 ---- */
  function syncPreview() {
    const t = root.querySelector('#nc-pv-title');
    const b = root.querySelector('#nc-pv-body');
    if (!t || !b) return;
    const title = form.title.trim();
    const content = form.content.trim();
    t.textContent = title || '未填写标题';
    b.textContent = content || '（正文为空）学生打开通知页看到的就是这块';
    t.style.cssText = noticeTitleStyle(display);
    b.style.cssText = noticeTextStyle(display);
    root.querySelector('#nc-pv-meta').textContent = `${creatorName()} · ${form.date || today}`;
    root.querySelector('#nc-pv-date').textContent = `${form.date || today} ${ncWeekday(form.date || today)}`;
    root.querySelector('#nc-pv-site').textContent = siteName();
    const tc = root.querySelector('#nc-t-count');
    if (tc) { tc.textContent = `${form.title.length}/20`; tc.classList.toggle('over', form.title.length > 20); }
    const cc = root.querySelector('#nc-c-count');
    if (cc) { cc.textContent = `${form.content.length}/500`; cc.classList.toggle('over', form.content.length > 500); }
  }

  function openPortalSettings() {
    const order = studentTabOrder(link.tab_order);
    const modules = studentTabModules(link.modules);
    const body = el('<form class="nc nc-portal-form"><div class="nc-portal-list"></div>'
      +'<div class="nc-portal-actions"><button type="button" class="nc-btn" data-portal-cancel>取消</button>'
      +'<button type="submit" class="nc-btn primary">保存设置</button></div></form>');
    const dialog = sheet({title:'学生端栏目设置',body});
    const list = body.querySelector('.nc-portal-list');
    const renderRows = () => {
      list.innerHTML = order.map((id,index)=>{
        const label = STUDENT_TABS[id];
        return '<div class="nc-portal-row"><label><input type="checkbox" role="switch" data-portal-tab="'+id+'"'
          +(modules[id]?' checked':'')+'> '+label+'</label><div>'
          +'<button type="button" class="nc-btn xs" data-portal-move="-1" data-id="'+id+'" aria-label="'+label+'上移"'
          +(index===0?' disabled':'')+'>上移</button>'
          +'<button type="button" class="nc-btn xs" data-portal-move="1" data-id="'+id+'" aria-label="'+label+'下移"'
          +(index===order.length-1?' disabled':'')+'>下移</button></div></div>';
      }).join('');
    };
    renderRows();
    list.onchange = event => {
      const id = event.target.dataset.portalTab;
      if (id) modules[id] = Number(event.target.checked);
    };
    list.onclick = event => {
      const button = event.target.closest('[data-portal-move]');
      if (!button) return;
      const index = order.indexOf(button.dataset.id);
      const next = index + Number(button.dataset.portalMove);
      [order[index],order[next]] = [order[next],order[index]];
      renderRows();
      const row = list.querySelector('[data-portal-tab="'+button.dataset.id+'"]').closest('.nc-portal-row');
      (row.querySelector('[data-portal-move="'+button.dataset.portalMove+'"]:not(:disabled)') || row.querySelector('input')).focus();
    };
    body.querySelector('[data-portal-cancel]').onclick = dialog.close;
    body.onsubmit = async event => {
      event.preventDefault();
      const submit = body.querySelector('[type="submit"]');
      if (submit.disabled) return;
      const fields = [...body.querySelectorAll('input,button')];
      const disabled = fields.map(field=>field.disabled);
      fields.forEach(field=>{field.disabled=true;});
      try {
        await api.patch('/links/' + link.id, { modules, tab_order:order });
        link = { ...link, modules:{...modules}, tab_order:[...order] };
        try {
          await syncMaterialSharing();
          toast(navigator.onLine===false ? '已保存，联网后同步到学生端' : '学生端栏目设置已保存');
          dialog.close();
          return;
        } catch(error) {
          toast('设置已保存，同步学生端失败。' + (error.message || '请稍后重试'), 'warn');
        }
      } catch(error) {
        toast(error.message || '保存失败，请重试', 'err');
      }
      fields.forEach((field,index)=>{field.disabled=disabled[index];});
      submit.focus();
    };
  }

  function paint() {
    if (!box.isConnected) return;
    const pub = isPublished();
    const saved = Date.now() - savedAt < 1500;
    const list = tasks.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || (b.id - a.id));
    const clsOptions = [{ label: '全部', scope: 'all', value: '全部' }, ...classes.map((c) => ({ ...c, value: c.scope }))];

    /* 页头右侧：状态 + 预览 + 发布 */
    const act = box.querySelector('#nc-headact');
    if (act) {
      act.innerHTML = `
        <span class="nc-pill ${pub ? 'ok' : 'draft'}"><i></i>${pub ? '已发布 · 学生可见' : '草稿 · 未发布'}</span>
        <button class="nc-btn" id="nc-head-preview" ${busy ? 'disabled' : ''}>学生端预览</button>
        <button class="nc-btn ${pub ? '' : 'primary'}" id="nc-head-pub" ${busy ? 'disabled' : ''}>${pub ? '关闭学生端显示' : '发布到学生端'}</button>`;
      act.querySelector('#nc-head-preview').onclick = () => { if (validate()) openPreview(); };
      act.querySelector('#nc-head-pub').onclick = async () => {
        if (busy) return;
        if (pub) {
          busy = true;
          try {
            await upsert('closed');
            toast('已关闭，学生端不再显示');
          } catch (e) { toast(e.message || '操作失败', 'err'); }
          busy = false;
          paint();
          return;
        }
        await doSave('published');
      };
    }

    const rows = list.map((t) => {
      const st = ssTaskStatus(t);
      return `<tr data-task="${esc(t.id)}" class="${String(t.id) === String(editingId) ? 'on' : ''}">
        <td class="t">${esc(t.title || '未命名通知')}</td>
        <td>${esc(classText(t))}</td>
        <td>${esc(t.date || '')}</td>
        <td><span class="nc-dot ${st === 'published' ? 'ok' : ''}"></span>${st === 'published' ? '已发布' : '草稿'}</td>
        <td><div class="nc-row-acts">
          <button type="button" class="nc-btn xs" data-act="edit" ${busy ? 'disabled' : ''}>编辑</button>
          <button type="button" class="nc-btn xs danger" data-act="del" ${busy ? 'disabled' : ''}>删除</button>
        </div></td>
      </tr>`;
    }).join('');

    root.innerHTML = `
      <div class="nc-entry">
        <div class="nc-entry-l">
          <div class="nc-entry-ico">${icon('link', 15)}</div>
          <div style="min-width:0">
            <b>学生端入口</b>
            ${link ? `<input class="nc-entry-url" readonly aria-label="学生端入口地址" value="${esc(studentUrl(link.code))}">`
              : '<span>还没有生成学生链接</span>'}
          </div>
        </div>
        <div class="nc-entry-r">
          ${link
        ? `<button class="nc-btn" id="nc-copy">${icon('copy', 13)} 复制链接</button>
               <a class="nc-btn" href="${esc(studentUrl(link.code))}" target="_blank" rel="noopener">打开看看</a>
               <button class="nc-btn" id="nc-portal-settings" type="button">栏目设置</button>`
        : '<button class="nc-btn primary" id="nc-mklink">生成入口地址</button>'}
        </div>
      </div>

      <div class="nc-grid">
        <section class="nc-card nc-editor">
          <header>
            <h2>编辑通知</h2>
            <span class="nc-pill ${pub ? 'ok' : 'draft'}"><i></i>${pub ? '已发布' : '草稿'}</span>
            <span class="nc-saved">${saved ? '刚刚保存' : ''}</span>
          </header>
          <div class="nc-body">
            <div class="nc-field">
              <span>通知标题<em>*</em><span class="nc-count ${form.title.length > 20 ? 'over' : ''}" id="nc-t-count">${form.title.length}/20</span></span>
              <div class="nc-ctl"><input id="nc-title" maxlength="20" value="${esc(form.title)}" placeholder="如：周三晚自习调整" class="${errors.title ? 'is-err' : ''}"></div>
              ${errors.title ? `<div class="nc-err">${esc(errors.title)}</div>` : ''}
            </div>

            <div class="nc-two">
              <div class="nc-field">
                <span>适用班级<em>*</em></span>
                <div class="nc-ctl"><select id="nc-class" class="${errors.class ? 'is-err' : ''}">
                  ${clsOptions.map((o) => `<option value="${esc(o.value)}" ${form.class_label === o.value || (form.class_label === '全部' && o.value === '全部') ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
                </select></div>
                ${errors.class ? `<div class="nc-err">${esc(errors.class)}</div>` : ''}
              </div>
              <div class="nc-field">
                <span>通知日期<em>*</em></span>
                <div class="nc-ctl"><input id="nc-date" type="date" value="${esc(form.date)}" class="${errors.time ? 'is-err' : ''}"></div>
                ${errors.time ? `<div class="nc-err">${esc(errors.time)}</div>` : ''}
              </div>
            </div>

            <div class="nc-field grow">
              <span>通知内容<em>*</em><span class="nc-count ${form.content.length > 500 ? 'over' : ''}" id="nc-c-count">${form.content.length}/500</span></span>
              <div class="nc-ctl"><textarea id="nc-content" maxlength="500" class="${errors.content ? 'is-err' : ''}"
                placeholder="学生打开通知页看到的就是这段文字">${esc(form.content)}</textarea></div>
              ${errors.content ? `<div class="nc-err">${esc(errors.content)}</div>` : ''}
            </div>
          </div>
          <footer>
            ${editingId ? `<button type="button" class="nc-btn danger" id="nc-del" ${busy ? 'disabled' : ''}>删除</button>` : ''}
            <span class="sp"></span>
            <button class="nc-btn" id="nc-save" ${busy ? 'disabled' : ''}>${saved ? '已保存' : '保存草稿'}</button>
            <button class="nc-btn primary" id="nc-publish" ${busy ? 'disabled' : ''}>保存并发布</button>
          </footer>
        </section>

        <section class="nc-card nc-prev">
          <header>
            <h2>学生端预览</h2>
            <span class="nc-live"><i></i>电脑网页 · 实时</span>
            <span class="sp"></span>
            <button class="nc-btn xs" id="nc-style-btn" style="height:26px;padding:0 10px;border:1px solid var(--line);border-radius:6px;color:var(--text-2);background:var(--card)">${styleOpen ? '收起排版' : '排版设置'}</button>
          </header>
          <div class="nc-browser">
            <div class="nc-bbar">
              <div class="nc-dots"><i></i><i></i><i></i></div>
              <div class="nc-url">${NC_LOCK}<span>${esc(urlPath())}</span></div>
            </div>
            <div class="nc-page">
              <div class="nc-site">
                <b id="nc-pv-site">${esc(siteName())}</b>
                <nav><span class="on">通知</span><span>教材</span><span>点名</span></nav>
              </div>
              <div class="nc-dhead"><h3>通知</h3><span id="nc-pv-date">${esc(form.date || today)} ${esc(ncWeekday(form.date || today))}</span></div>
              <article class="nc-doc">
                <h2 id="nc-pv-title" style="${noticeTitleStyle(display)}">${esc(form.title.trim() || '未填写标题')}</h2>
                <div class="nc-txt" id="nc-pv-body" style="${noticeTextStyle(display)}">${esc(form.content.trim() || '（正文为空）学生打开通知页看到的就是这块')}</div>
                <div class="nc-meta" id="nc-pv-meta">${esc(creatorName())} · ${esc(form.date || today)}</div>
              </article>
            </div>
          </div>
          <div class="nc-style ${styleOpen ? 'open' : ''}" id="nc-style">
            <div class="nc-shead">
              <b>排版设置</b>
              <span>标题、正文分开调，右边预览即时生效</span>
              <span class="sp"></span>
              <button class="nc-btn xs" id="nc-style-save">保存样式</button>
            </div>
            <div class="nc-sgrid">
              ${ncStyleBox('title', '通知标题', display.title)}
              ${ncStyleBox('body', '通知正文', display)}
            </div>
          </div>
        </section>
      </div>

      <section class="nc-card nc-hist">
        <header>
          <h2>历史通知</h2><span class="nc-sum">共 ${list.length} 条</span>
          <span class="sp"></span>
          <button class="nc-btn" id="nc-new" ${busy ? 'disabled' : ''}>＋ 新建通知</button>
        </header>
        <div class="nc-twrap">
          ${list.length ? `<table>
            <colgroup><col style="width:44%"><col style="width:20%"><col style="width:15%"><col style="width:12%"><col style="width:9%"></colgroup>
            <thead><tr><th>标题</th><th>适用班级</th><th>日期</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>` : `<div class="nc-state"><b>还没有通知</b>写好左边内容，点「保存并发布」，学生打开通知页就能看到</div>`}
        </div>
      </section>`;

    /* ---- 绑定 ---- */
    const q = (s) => root.querySelector(s);
    q('#nc-title').oninput = (e) => { form.title = e.target.value; syncPreview(); };
    q('#nc-content').oninput = (e) => { form.content = e.target.value; syncPreview(); };
    q('#nc-date').onchange = (e) => { form.date = e.target.value; syncPreview(); };
    q('#nc-class').onchange = (e) => {
      const v = e.target.value;
      form.class_scope = v;
      form.class_label = v === 'all' ? '全部' : v;
      syncPreview();
    };

    q('#nc-save').onclick = () => doSave(isPublished() ? 'published' : 'draft');
    q('#nc-publish').onclick = () => doSave('published');
    q('#nc-del')?.addEventListener('click', () => doDelete(current()));
    q('#nc-new').onclick = () => {
      if (busy) return;
      resetEditor();
      paint();
      root.querySelector('#nc-title')?.focus();
    };

    q('#nc-style-btn').onclick = () => { styleOpen = !styleOpen; paint(); };

    /* 排版：改哪个控件就只更新对应的那块（标题 / 正文），不整块重绘，输入框不失焦 */
    const styleBoxEl = q('#nc-style');
    const setBlock = (kind, key, value) => {
      if (kind === 'title') {
        display = normalizeNoticeDisplay({ ...display, title: { ...display.title, [key]: value } });
      } else {
        display = normalizeNoticeDisplay({ ...display, [key]: value });
      }
    };
    const refreshStyleState = () => {
      styleBoxEl?.querySelectorAll('.nc-seg [data-v]').forEach((btn) => {
        const cur = btn.dataset.t === 'title' ? display.title.align : display.align;
        btn.classList.toggle('on', btn.dataset.v === cur);
      });
      styleBoxEl?.querySelectorAll('.nc-sw').forEach((btn) => {
        const cur = btn.dataset.t === 'title' ? display.title.color : display.color;
        btn.classList.toggle('on', btn.dataset.v === cur);
      });
      styleBoxEl?.querySelectorAll('input[type="color"]').forEach((inp) => {
        inp.value = inp.dataset.t === 'title' ? display.title.color : display.color;
      });
    };
    styleBoxEl?.addEventListener('input', (e) => {
      const el = e.target;
      const kind = el.dataset?.t;
      const key = el.dataset?.k;
      if (!kind || !key) return;
      if (key === 'fontSize') {
        const [min, max] = NC_SIZE_RANGE[kind];
        const n = Number(el.value);
        /* 手输过程中会短暂出现 4、44 这种中间值：只有落进范围才应用，避免被回落成默认值 */
        if (!Number.isFinite(n) || n < min || n > max) return;
      }
      setBlock(kind, key, key === 'fontSize' ? Number(el.value) : el.value);
      refreshStyleState();
      syncPreview();
    });
    styleBoxEl?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-v]');
      if (!btn) return;
      setBlock(btn.dataset.t, btn.dataset.k, btn.dataset.v);
      refreshStyleState();
      syncPreview();
    });
    q('#nc-style-save')?.addEventListener('click', async () => {
      const db = loadLocalDB();
      if (!db.meta || typeof db.meta !== 'object') db.meta = {};
      db.meta.studentTaskDisplay = { ...display, updatedAt: new Date().toISOString() };
      if (!saveLocalDB()) { toast('保存失败，请检查本机存储空间', 'err'); return; }
      try {
        await syncMaterialSharing();
        toast('已保存，学生端会自动更新');
      } catch (error) {
        toast('已保存到本机，学生端同步失败。' + (error.message || '请稍后重试'), 'err');
      }
    });

    q('#nc-copy')?.addEventListener('click', async () => {
      const url = studentUrl(link.code);
      try { await navigator.clipboard.writeText(url); toast('已复制入口地址'); } catch { prompt('复制入口地址', url); }
    });
    q('#nc-mklink')?.addEventListener('click', async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        link = await api.post('/links', { title: '班级资料站' });
        paint();
        try { await syncMaterialSharing(); }
        catch (error) { toast('入口已生成，同步学生端失败。' + (error.message || '请稍后重试'), 'warn'); }
      } catch (error) {
        button.disabled = false;
        toast(error.message || '生成失败', 'err');
      }
    });
    q('#nc-portal-settings')?.addEventListener('click', openPortalSettings);

    root.querySelectorAll('[data-task]').forEach((tr) => {
      tr.onclick = (e) => {
        if (busy) return;
        const t = tasks.find((x) => String(x.id) === String(tr.dataset.task));
        if (!t) return;
        const act2 = e.target.closest('[data-act]')?.dataset.act;
        if (act2 === 'del') { e.stopPropagation(); return doDelete(t); }
        if (String(t.id) !== String(editingId)) loadTask(t);
        if (act2 === 'edit') root.querySelector('#nc-title')?.focus();
      };
    });
  }

  paint();
}

/* ---------- ② 学生页面里的自习模块 ----------
   学生打开短链后，如果老师开了自习签到，顶部会出现「签到」页，点「我到了」。
   老师这边能做的只有三件事：开一场、看谁到了、结束。
   配置项（是否需要学生填姓名、是否允许迟到）存在 link.settings 上。 */
async function renderStudentSelfstudy(box, entryOnly = false) {
  const links = await api.get('/links').catch(() => []);
  const [sessions, rosters] = entryOnly ? [[], []] : await Promise.all([
    api.get('/roll/sessions').catch(() => []),
    api.get('/rosters').catch(() => []),
  ]);
  const link = links[0];
  let visible = link?.modules?.selfstudy !== 0;
  const display = normalizeNoticeDisplay(loadLocalDB().meta?.studentTaskDisplay);
  const open = sessions.filter((s) => s.status === 'open');
  const today = sessions.filter((s) => String(s.date || '') === ymd(new Date()));
  box.innerHTML = `
    <div class="card card-pad" style="margin-bottom:14px">
      <div class="card-title">${icon('route', 16)} 学生看到的入口</div>
      ${link
      ? `<div class="row wrap" style="gap:10px;margin-top:8px">
             <code class="mono link-short" id="ss-link">${esc(shortPath(link.code))}</code>
             <button class="btn ghost sm" id="ss-copy">${icon('copy', 14)} 复制链接</button>
             <a class="btn ghost sm" href="${esc(studentUrl(link.code, 'tab=selfstudy'))}" target="_blank" rel="noopener">打开看看</a>
           </div>
           <div class="field-hint" style="margin-top:8px">开启后，学生端会显示「通知」页签。通知发布后，学生可在该页查看。</div>`
      : `<div class="empty" style="padding:18px">还没有生成学生链接。<button class="btn primary sm" id="ss-mklink">生成一条</button></div>`}
    </div>
    ${entryOnly && link ? `<div class="card card-pad" style="margin-bottom:14px">
      <div class="ssm-card-title">是否在学生端显示</div>
      <div class="ssm-pc-row">
        <button type="button" class="ssm-switch ${visible ? 'on' : ''}" id="ss-visible"
                role="switch" aria-label="在学生端显示通知" aria-checked="${visible}"></button>
        <span class="ssm-pc-text ${visible ? 'on' : ''}" id="ss-visible-text">${visible ? '开启' : '关闭'}</span>
      </div>
      <div class="ssm-pc-note">关闭后隐藏学生端的「通知」页签。重新开启会恢复已发布的通知。</div>
    </div>` : ''}
    ${entryOnly ? `<div class="card card-pad" style="margin-bottom:14px">
      <div class="ssm-card-title">学生端通知展示</div>
      <div class="row wrap" style="gap:14px;align-items:end;margin-top:12px">
        <label>字体 <select class="ssm-input" id="ss-notice-family">
          ${Object.entries(NOTICE_FONTS).map(([key, font]) => `<option value="${key}" ${key === display.fontFamily ? 'selected' : ''}>${font.label}</option>`).join('')}
        </select></label>
        <label>字号（px） <input class="ssm-input" type="number" id="ss-notice-size" min="18" max="72" value="${display.fontSize}"></label>
        <label>文字颜色 <input type="color" id="ss-notice-color" value="${display.color}"></label>
        <label>对齐 <select class="ssm-input" id="ss-notice-align">
          ${Object.entries(NOTICE_ALIGNMENTS).map(([key, label]) => `<option value="${key}" ${key === display.align ? 'selected' : ''}>${label}</option>`).join('')}
        </select></label>
        <button type="button" class="btn primary sm" id="ss-notice-save">保存样式</button>
      </div>
      <div class="card-pad" style="margin-top:12px" id="ss-notice-sample">通知样式预览</div>
    </div>` : ''}
    ${entryOnly ? '' : `
    <div class="ss-stats mod-stats">
      <div class="card card-pad ss-stat"><div class="ss-k">进行中</div>
        <div class="ss-v" style="color:${open.length ? 'var(--green)' : 'var(--text)'}">${open.length}<span class="ss-u">场</span></div>
        <div class="tiny muted">${open.length ? '学生正在点「我到了」' : '点下面开始一场'}</div></div>
      <div class="card card-pad ss-stat"><div class="ss-k">今天开了</div>
        <div class="ss-v">${today.length}<span class="ss-u">场</span></div>
        <div class="tiny muted">含已结束的</div></div>
      <div class="card card-pad ss-stat"><div class="ss-k">名单</div>
        <div class="ss-v">${rosters.length}<span class="ss-u">个班</span></div>
        <div class="tiny muted">${rosters.slice(0, 2).map((r) => esc(clsShort(r.grade, r.class_name))).join('、') || '还没有班级名单'}</div></div>
    </div>

    <div class="row wrap" style="gap:8px;margin:16px 0 10px">
      <button class="btn primary sm" id="ss-open">${icon('play', 15)} 开始自习签到</button>
      <span style="flex:1"></span>
      <span class="tiny muted">学生端每 3 秒刷新一次人数</span>
    </div>

    <div class="card" id="ss-sess">${open.length || today.length ? '' : '<div class="empty">今天还没有自习签到</div>'}</div>`}
  `;

  box.querySelector('#ss-copy')?.addEventListener('click', async () => {
    const url = studentUrl(link.code, 'tab=selfstudy');
    try { await navigator.clipboard.writeText(url); toast('已复制，发到班级群就行'); } catch { prompt('复制下面的链接', url); }
  });
  box.querySelector('#ss-mklink')?.addEventListener('click', async () => {
    await api.post('/links', { title: '班级资料站' }).catch(() => { });
    renderStudentSelfstudy(box, entryOnly);
  });
  if (entryOnly) {
    const btn = box.querySelector('#ss-visible');
    btn?.addEventListener('click', async () => {
      const next = !visible;
      const label = box.querySelector('#ss-visible-text');
      btn.disabled = true;
      try {
        await api.patch('/links/' + link.id, { modules: { selfstudy: next ? 1 : 0 } });
        visible = next;
        btn.setAttribute('aria-checked', String(next));
        btn.classList.toggle('on', next);
        label.classList.toggle('on', next);
        label.textContent = next ? '开启' : '关闭';
        try {
          await syncMaterialSharing();
          if (navigator.onLine === false) toast('已保存到本机，联网后同步到学生端', 'warn');
        } catch (error) {
          toast('已保存到本机，学生端同步失败。' + (error.message || '请稍后重试'), 'err');
        }
      } catch (error) {
        toast(error.message || '保存失败，请重试', 'err');
      } finally {
        btn.disabled = false;
      }
    });

    const sample = box.querySelector('#ss-notice-sample');
    const readDisplay = () => normalizeNoticeDisplay({
      fontSize: box.querySelector('#ss-notice-size').value,
      fontFamily: box.querySelector('#ss-notice-family').value,
      color: box.querySelector('#ss-notice-color').value,
      align: box.querySelector('#ss-notice-align').value,
    });
    const paintSample = () => { if (sample) sample.style.cssText = 'margin-top:12px;' + noticeTextStyle(readDisplay()); };
    for (const id of ['size', 'family', 'color', 'align']) {
      box.querySelector('#ss-notice-' + id)?.addEventListener('input', paintSample);
    }
    paintSample();
    box.querySelector('#ss-notice-save')?.addEventListener('click', async () => {
      const db = loadLocalDB();
      if (!db.meta || typeof db.meta !== 'object') db.meta = {};
      db.meta.studentTaskDisplay = { ...readDisplay(), updatedAt: new Date().toISOString() };
      if (!saveLocalDB()) { toast('保存失败，请检查本机存储空间', 'err'); return; }
      try {
        await syncMaterialSharing();
        toast('已保存，学生端会自动更新', 'ok');
      } catch (error) {
        toast('已保存到本机，学生端同步失败。' + (error.message || '请稍后重试'), 'err');
      }
    });
    return;
  }
  box.querySelector('#ss-open')?.addEventListener('click', () => openRollDialog(rosters, () => renderStudentSelfstudy(box)));

  /* 场次列表 */
  const list = (open.length ? open : today).slice(0, 6);
  const wrapBox = box.querySelector('#ss-sess');
  wrapBox.innerHTML = list.map((s) => {
    const st = s.stats || {};
    const came = (st.present || 0) + (st.late || 0);
    return `<div class="list-item">
      <div class="doc-ico">${icon('clock', 17)}</div>
      <div style="flex:1;min-width:0">
        <div class="row wrap" style="gap:8px"><span class="bold">${esc(s.class_name || s.grade || '未填班级')}</span>
          ${s.status === 'open' ? '<span class="chip green">进行中</span>' : '<span class="chip">已结束</span>'}
          ${s.period_no ? `<span class="chip blue">第 ${s.period_no} 节</span>` : ''}</div>
        <div class="tiny muted">${esc(String(s.date || ''))} · 应到 ${s.expect || '-'} · 已到 ${came}</div>
      </div>
      <button class="btn ghost sm" data-detail="${s.id}">看名单</button>
      ${s.status === 'open' ? `<button class="btn ghost sm" data-close="${s.id}">结束</button>` : ''}
    </div>`;
  }).join('') || '<div class="empty">今天还没有自习签到</div>';

  wrapBox.querySelectorAll('[data-detail]').forEach((b) => {
    b.onclick = () => rollDetail(Number(b.dataset.detail), () => renderStudentSelfstudy(box));
  });
  wrapBox.querySelectorAll('[data-close]').forEach((b) => {
    b.onclick = async () => {
      if (!(await confirmDialog('结束这场自习签到？结束后学生就点不了了，记录会保留。'))) return;
      await api.patch('/roll/sessions/' + b.dataset.close, { status: 'closed' });
      toast('已结束');
      renderStudentSelfstudy(box);
    };
  });
}

/* ---------- ② 我自己看的自习（原来的记录页） ---------- */
async function renderMySelfstudy(box) {
  let rows = [];
  let month = ymd(new Date()).slice(0, 7);

  const load = async () => {
    box.innerHTML = `<div class="empty">加载中…</div>`;
    try {
      rows = await api.get('/selfstudy');
    } catch (e) {
      box.innerHTML = `<div class="empty">${esc(e.message || '加载失败')}<br>
        <span class="tiny muted">如果是登录过期，刷新页面重新登录即可</span></div>`;
      return;
    }
    paint();
  };

  const inMonth = () => rows.filter((r) => String(r.date || '').startsWith(month));

  const paint = () => {
    const list = inMonth();
    const totalMin = list.reduce((s, r) => s + (Number(r.minutes) || 0), 0);
    const classes = new Set(list.map((r) => `${r.grade || ''}${r.class_name || ''}`).filter(Boolean));
    const billMin = list.filter((r) => Number(r.billable)).reduce((s, r) => s + (Number(r.minutes) || 0), 0);
    const hours = (m) => (Math.round((m / 60) * 10) / 10).toLocaleString('zh-CN');

    box.innerHTML = `
      <div class="ss-stats">
        <div class="card card-pad ss-stat"><div class="ss-k">本月自习</div>
          <div class="ss-v">${list.length}<span class="ss-u">次</span></div>
          <div class="tiny muted">${hours(totalMin)} 小时</div></div>
        <div class="card card-pad ss-stat"><div class="ss-k">覆盖班级</div>
          <div class="ss-v">${classes.size}<span class="ss-u">个</span></div>
          <div class="tiny muted">${classes.size ? [...classes].slice(0, 3).join('、') : '还没有记录'}</div></div>
        <div class="card card-pad ss-stat"><div class="ss-k">计课时部分</div>
          <div class="ss-v">${hours(billMin)}<span class="ss-u">小时</span></div>
          <div class="tiny muted">默认不计，需要时手动打勾</div></div>
      </div>

      <div class="row wrap" style="gap:8px;margin:14px 0 10px">
        <input class="input" type="month" id="ss-month" value="${month}" style="max-width:160px;height:34px">
        <span style="flex:1"></span>
        <span class="tiny muted">共 ${list.length} 条</span>
      </div>

      <div class="card" style="overflow:hidden">
        ${list.length ? `<div class="ss-list">${list.map(rowHTML).join('')}</div>` : `
          <div class="empty" style="padding:36px 20px">
            <div class="em">${icon('clock', 32)}</div>
            这个月还没有自习记录
            <div class="tiny muted" style="margin-top:6px">点右上角「记一次自习」，半分钟就填完</div>
          </div>`}
      </div>`;

    const mi = box.querySelector('#ss-month');
    if (mi) mi.onchange = () => { month = mi.value || month; paint(); };
    box.querySelectorAll('[data-ss-edit]').forEach((b) => {
      b.onclick = () => editor(rows.find((x) => String(x.id) === b.dataset.ssEdit));
    });
    box.querySelectorAll('[data-ss-del]').forEach((b) => {
      b.onclick = async () => {
        const r = rows.find((x) => String(x.id) === b.dataset.ssDel);
        if (!await confirmDialog(`删除 ${r.date} ${clsOf(r)} 这条自习记录？删除后可以在回收站找回。`)) return;
        try { await api.del('/selfstudy/' + r.id); toast('已删除'); load(); }
        catch (e) { toast(e.message || '删除失败', 'err'); }
      };
    });
  };

  const clsOf = (r) => {
    const g = String(r.grade || '').trim();
    const c = String(r.class_name || '').trim();
    if (!g) return c || '未填班级';
    if (!c) return g;
    return c.startsWith(g) ? c : g + ' ' + c;
  };

  const rowHTML = (r) => `<div class="ss-row">
    <div class="ss-no">${esc(r.seq || '—')}</div>
    <div class="ss-main">
      <div class="ss-t">
        <b>${esc(clsOf(r))}</b>
        ${r.period_no ? `<span class="chip blue">第${esc(r.period_no)}节</span>` : ''}
        ${r.subject ? `<span class="chip grey">${esc(r.subject)}</span>` : ''}
        ${Number(r.billable) ? '<span class="chip green">计课时</span>' : ''}
      </div>
      <div class="ss-sub">
        <span class="mono">${esc(r.date || '')}</span>
        ${r.start_time || r.end_time ? `<span>· ${esc(r.start_time || '')}${r.end_time ? '–' + esc(r.end_time) : ''}</span>` : ''}
        ${Number(r.minutes) ? `<span>· ${esc(r.minutes)} 分钟</span>` : ''}
      </div>
      ${r.content ? `<div class="ss-content">${esc(r.content)}</div>` : ''}
      ${r.absent ? `<div class="tiny" style="color:var(--amber);margin-top:4px">缺勤：${esc(r.absent)}</div>` : ''}
      ${r.remark ? `<div class="lc-remark">${icon('edit', 12)} ${esc(r.remark)}</div>` : ''}
    </div>
    <div class="ss-ops">
      <button class="icon-btn sm" data-ss-edit="${r.id}" title="修改">${icon('edit', 15)}</button>
      <button class="icon-btn sm danger" data-ss-del="${r.id}" title="删除">${icon('trash', 15)}</button>
    </div>
  </div>`;

  async function editor(row) {
    const isNew = !row;
    const today = ymd(new Date());
    const body = document.createElement('div');
    body.className = 'sheet-body';
    body.innerHTML = `
      <div class="form-grid">
        <div class="field"><label class="field-label">日期</label>
          <input class="input" id="d" type="date" value="${esc(row?.date || today)}"></div>
        <div class="field"><label class="field-label">第几节 <span class="tiny muted">（选填）</span></label>
          <input class="input" id="p" type="number" min="1" max="12" value="${esc(row?.period_no ?? '')}" placeholder="如 8"></div>
      </div>
      <div class="form-grid">
        <div class="field"><label class="field-label">年级</label>
          <input class="input" id="g" value="${esc(row?.grade || '')}" placeholder="如 高二"></div>
        <div class="field"><label class="field-label">班级</label>
          <input class="input" id="c" value="${esc(row?.class_name || '')}" placeholder="如 (3)班"></div>
      </div>
      <div class="form-grid">
        <div class="field"><label class="field-label">开始</label>
          <input class="input" id="st" ${CLOCK24} value="${esc(row?.start_time || '')}"></div>
        <div class="field"><label class="field-label">结束</label>
          <input class="input" id="et" ${CLOCK24} value="${esc(row?.end_time || '')}"></div>
        <div class="field"><label class="field-label">时长（分钟）</label>
          <input class="input" id="m" type="number" min="0" max="600" value="${esc(row?.minutes || '')}" placeholder="自动算"></div>
      </div>
      <div class="field"><label class="field-label">看哪科 <span class="tiny muted">（选填）</span></label>
        <input class="input" id="s" value="${esc(row?.subject || '')}" placeholder="如 数学 / 综合"></div>
      <div class="field"><label class="field-label">做了什么</label>
        <textarea class="input" id="ct" rows="2" placeholder="如：做卷子，讲了几道题，整体比较安静">${esc(row?.content || '')}</textarea></div>
      <div class="field"><label class="field-label">缺勤的人 <span class="tiny muted">（选填）</span></label>
        <input class="input" id="ab" value="${esc(row?.absent || '')}" placeholder="如：小明、小红请假"></div>
      <div class="field"><label class="field-label">备注</label>
        <input class="input" id="rm" value="${esc(row?.remark || '')}" placeholder="有什么要补充的？直接在这里写"></div>
      <label class="ss-bill"><input type="checkbox" id="bl" ${Number(row?.billable) ? 'checked' : ''}>
        <span>这次自习计入课时费 <span class="tiny muted">（默认不计；学校单独算自习费时才勾）</span></span></label>
      <div class="confirm-actions">
        ${row ? '<button class="btn ghost" id="del" style="color:var(--red);margin-right:auto">删除</button>' : ''}
        <button class="btn ghost" id="cancel">取消</button>
        <button class="btn primary" id="ok">保存</button>
      </div>`;
    const s = sheet({ title: isNew ? '记一次自习' : '修改自习记录', body, wide: true });
    const $ = (id) => body.querySelector('#' + id);

    // 填了起止时间就自动算时长，省掉一次心算
    const autoMin = () => {
      const a = normalizeClock24($('st').value); const b = normalizeClock24($('et').value);
      if (!a || !b) return;
      const [h1, m1] = a.split(':').map(Number);
      const [h2, m2] = b.split(':').map(Number);
      let diff = (h2 * 60 + m2) - (h1 * 60 + m1);
      if (diff < 0) diff += 24 * 60;
      if (diff > 0) $('m').value = diff;
    };
    $('st').oninput = autoMin; $('et').oninput = autoMin;

    $('cancel').onclick = s.close;
    $('del')?.addEventListener('click', async () => {
      if (await confirmDialog('删除这条自习记录？')) {
        try { await api.del('/selfstudy/' + row.id); s.close(); toast('已删除'); load(); }
        catch (e) { toast(e.message, 'err'); }
      }
    });
    $('ok').onclick = async () => {
      if (!validateClock24Inputs(body)) return;
      const payload = {
        date: $('d').value || today,
        period_no: Number($('p').value) || null,
        grade: $('g').value.trim(),
        class_name: $('c').value.trim(),
        start_time: $('st').value,
        end_time: $('et').value,
        minutes: Number($('m').value) || 0,
        subject: $('s').value.trim(),
        content: $('ct').value.trim(),
        absent: $('ab').value.trim(),
        billable: $('bl').checked ? 1 : 0,
        remark: $('rm').value.trim(),
      };
      if (!payload.grade && !payload.class_name) return toast('至少填一下班级', 'warn');
      const btn = $('ok'); btn.disabled = true; btn.textContent = '保存中…';
      try {
        if (isNew) await api.post('/selfstudy', payload);
        else await api.patch('/selfstudy/' + row.id, payload);
        s.close(); toast('已保存'); load();
      } catch (e) {
        btn.disabled = false; btn.textContent = '保存';
        toast(e.message || '保存失败', 'err');
      }
    };
  }

  /* 「记一次自习」按钮原来挂在页头上，现在页头由 work.js 统一画，
     按钮挪到正文里，靠 id 绑定。 */
  const newBtn = el(`<div class="row wrap" style="gap:8px;margin:0 0 12px">
    <button class="btn primary sm" id="ss-new">${icon('plus', 15)} 记一次自习</button>
    <span class="tiny muted">只记「我看了哪个班的自习」，和上面那个学生签到不是一回事</span>
  </div>`);
  box.insertBefore(newBtn, box.firstChild);
  newBtn.querySelector('#ss-new').onclick = () => editor(null);
  await load();
}
