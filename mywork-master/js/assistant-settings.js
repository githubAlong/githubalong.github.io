/* 小助手 → 设置（2026-12-12）
   原来学生端的三个总控散在每个模块页首：入口链接、是否显示、栏目顺序。
   用户要求「以后学生端的设置都在这里设置」，于是集中成一页。
   数据没有搬库：仍然读写 links 上的 code / modules / tab_order，
   学生端读的就是这几个字段，所以学生端一行不用改。 */
import { api, esc, toast, studentUrl } from './core.js';
import { icon } from './ui.js';
import { STUDENT_TABS, studentTabModules } from './student-portal-settings.mjs';
import { syncMaterialSharing } from './material-sharing.mjs';

/* 设置页列出的七个栏目，顺序 = 没配置过时的默认顺序。
   checkin（旧签到）不在这里出现：它平时跟着点名/自习走，
   保存时也不碰它的原值，免得把老链接的签到开关顺手改掉。 */
const ITEMS = [
  { id: 'selfstudy', name: '通知', iconName: 'clock', desc: '老师发的通知，学生照着看' },
  { id: 'material', name: '教材', iconName: 'book', desc: '标了「学生可见」的资料' },
  { id: 'roll', name: '点名', iconName: 'dice', desc: '按号码或按名单随机点名' },
  { id: 'punish', name: '盲盒', iconName: 'gift', desc: '抽一个课堂小任务' },
  { id: 'misconduct', name: '违纪', iconName: 'alert', desc: '学生提交的违纪情况' },
  { id: 'bulletin', name: '留言板', iconName: 'chat', desc: '学生留言，老师在这里看' },
  { id: 'countdown', name: '倒计时', iconName: 'clock', desc: '考试倒计时大屏，点开始自动全屏' },
];
const ITEM_OF = Object.fromEntries(ITEMS.map(item => [item.id, item]));
const DEFAULT_ORDER = ITEMS.map(item => item.id);
const META = Object.fromEntries(ITEMS.map(item => [item.id, STUDENT_TABS[item.id] || item.name]));
/* 七个栏目是不是都亮着。全亮时总开关显示「全部显示」，点一下变全部隐藏，反之亦然。 */
function ALL_ON(mods) { return DEFAULT_ORDER.every(id => mods[id]); }

export async function renderAssistantSettings(box) {
  const links = await api.get('/links').catch(() => []);
  let link = links[0] || null;
  let modules = studentTabModules(link?.modules);
  let order = normalizeOrder(link?.tab_order);
  let busy = false;

  function normalizeOrder(raw) {
    const configured = Array.isArray(raw) ? raw.filter(id => DEFAULT_ORDER.includes(id)) : [];
    const seen = new Set();
    const out = [];
    for (const id of [...configured, ...DEFAULT_ORDER]) {
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  }

  async function persist(patch, failText) {
    if (!link) return false;
    try {
      const saved = await api.patch('/links/' + link.id, patch);
      if (saved) link = { ...link, ...saved };
      try {
        await syncMaterialSharing();
      } catch {
        toast('已保存到本机，联网后同步到学生端', 'warn');
        return true;
      }
      return true;
    } catch (error) {
      toast(error.message || failText || '保存失败，请重试', 'err');
      return false;
    }
  }

  function paint() {
    if (!link) {
      box.innerHTML = `
        <div class="card card-pad as-empty">
          <div class="as-empty-title">还没有学生端链接</div>
          <p class="muted small">学生端要先有一条链接，学生打开它才能看到内容。生成之后，入口地址、栏目开关和顺序都在这一页管。</p>
          <button class="btn primary sm" id="as-mklink">生成学生链接</button>
        </div>`;
      box.querySelector('#as-mklink')?.addEventListener('click', async event => {
        const btn = event.currentTarget;
        btn.disabled = true;
        try {
          await api.post('/links', { title: '班级资料站' });
          try { await syncMaterialSharing(); } catch { /* 未登录云端时只存本机 */ }
          const next = await api.get('/links').catch(() => []);
          link = next[0] || null;
          modules = studentTabModules(link?.modules);
          order = normalizeOrder(link?.tab_order);
          paint();
        } catch (error) {
          toast(error.message || '生成失败，请重试', 'err');
          btn.disabled = false;
        }
      });
      return;
    }

    /* 第一次打开（链接上还没有 tab_order）时把页面上的顺序写回去，
       否则老师看到的是这一页的顺序，学生端却还按老顺序排，两边对不上。
       先改本地再落库，避免每次 paint 都重复写一遍。 */
    if (!Array.isArray(link.tab_order)) {
      link = { ...link, tab_order: [...order] };
      persist({ tab_order: [...order] }, '顺序初始化失败，请手动拖动一次');
    }

    const url = studentUrl(link.code);
    box.innerHTML = `
      <div class="as-entry">
        <span class="as-entry-ico">${icon('link', 16)}</span>
        <div class="as-entry-text">
          <div class="as-entry-title">学生端入口</div>
          <div class="as-entry-note">学生打开这个地址就是学生端，不用登录，也不用装 App。</div>
        </div>
        <input class="as-url" id="as-url" readonly aria-label="学生端入口地址" value="${esc(url)}">
        <button class="btn ghost sm" id="as-copy">${icon('copy', 14)} 复制链接</button>
        <button class="btn primary sm" id="as-open">打开学生端</button>
      </div>

      <div class="card as-preview">
        <div class="as-preview-left">
          <div class="as-preview-title">学生端预览 <span class="as-live">实时</span></div>
          <div class="as-preview-sub">下面是学生打开看到的页签</div>
        </div>
        <div class="as-chips" id="as-chips"></div>
        <div class="as-preview-note" id="as-preview-note"></div>
      </div>

      <div class="card as-card">
        <div class="as-head">
          <div>
            <div class="as-title">学生端栏目</div>
            <div class="as-sub">拖动左侧把手调顺序，开关决定学生端出不出现。改完即时生效。</div>
          </div>
          <div class="as-tools">
            <span class="as-allwrap">
              <button type="button" class="ssm-switch${ALL_ON(modules) ? ' on' : ''}" id="as-all"
                      role="switch" aria-checked="${ALL_ON(modules)}" aria-label="全部栏目一起显示或隐藏"></button>
              <span class="as-all-txt" id="as-all-txt">${ALL_ON(modules) ? '全部显示' : '全部隐藏'}</span>
            </span>
            <button class="btn ghost sm" id="as-reset">恢复默认</button>
          </div>
        </div>
        <div class="as-list" id="as-list">
          ${order.map(id => rowHTML(id)).join('')}
        </div>
      </div>
      <p class="tiny muted" style="margin-top:12px">原来各模块页顶的「学生端入口」已收起来，只在这一页出现；模块里的业务设置不动。</p>`;

    paintPreview();
    bindRows();
    bindEntry();
  }

  function rowHTML(id) {
    const item = ITEM_OF[id];
    const on = Boolean(modules[id]);
    return `<div class="as-row${on ? '' : ' off'}" data-id="${id}" draggable="true">
      <span class="as-grip" role="button" tabindex="0" aria-label="拖动排序，或按上下方向键移动">⠿</span>
      <span class="as-ico">${icon(item.iconName, 16)}</span>
      <div class="as-main">
        <div class="as-name">${esc(META[id])}</div>
        <div class="as-desc">${esc(item.desc)}</div>
      </div>
      <button class="ssm-switch${on ? ' on' : ''}" role="switch" aria-checked="${on}"
              aria-label="在学生端显示${esc(META[id])}"></button>
      <span class="as-state${on ? ' on' : ''}">${on ? '显示' : '隐藏'}</span>
    </div>`;
  }

  function paintPreview() {
    const chips = box.querySelector('#as-chips');
    const note = box.querySelector('#as-preview-note');
    if (!chips || !note) return;
    const shown = order.filter(id => modules[id]);
    chips.innerHTML = shown.length
      ? shown.map((id, index) => `<span class="as-chip${index === 0 ? ' first' : ''}">${icon(ITEM_OF[id].iconName, 13)} ${esc(META[id])}</span>`).join('')
      : '<span class="as-chip-empty">全部关掉了，学生打开只看到一句「老师还没开放内容」</span>';
    const hidden = order.filter(id => !modules[id]).map(id => META[id]);
    /* 全关时左边已经说了「全部关掉了…」，右边就不再重复列一遍七个名字。 */
    note.textContent = shown.length && hidden.length ? `已关掉：${hidden.join('、')}，学生端不出现` : '';
  }

  /* 总开关的状态要跟着单个开关一起变：七项全亮才是「全部显示」，
     否则显示「全部隐藏」（点一下把剩下的也一次关掉）。 */
  function paintAllSwitch() {
    const btn = box.querySelector('#as-all');
    const txt = box.querySelector('#as-all-txt');
    if (!btn || !txt) return;
    const all = ALL_ON(modules);
    btn.classList.toggle('on', all);
    btn.setAttribute('aria-checked', String(all));
    txt.textContent = all ? '全部显示' : '全部隐藏';
  }

  function bindEntry() {
    box.querySelector('#as-copy')?.addEventListener('click', async () => {
      const url = studentUrl(link.code);
      try {
        await syncMaterialSharing();
      } catch (error) {
        toast(error.message || '链接尚未同步，请稍后重试', 'err');
        return;
      }
      try { await navigator.clipboard.writeText(url); toast('已复制，发到班级群就行'); }
      catch { window.prompt('复制下面的链接', url); }
    });
    box.querySelector('#as-open')?.addEventListener('click', async () => {
      const opened = window.open('about:blank', '_blank');
      if (opened) opened.opener = null;
      try {
        await syncMaterialSharing();
        const url = studentUrl(link.code);
        if (opened) opened.location.replace(url); else location.href = url;
      } catch (error) {
        opened?.close();
        toast(error.message || '链接尚未同步，请稍后重试', 'err');
      }
    });
    /* 总开关：现在是全亮就一键全关，否则一键全开。只写这七项，不动 checkin。 */
    box.querySelector('#as-all')?.addEventListener('click', async () => {
      if (busy) return;
      const target = ALL_ON(modules) ? 0 : 1;
      busy = true;
      modules = { ...modules, ...Object.fromEntries(DEFAULT_ORDER.map(id => [id, target])) };
      const ok = await persist({ modules: Object.fromEntries(DEFAULT_ORDER.map(id => [id, target])) }, '保存失败，请重试');
      busy = false;
      if (!ok) modules = studentTabModules(link?.modules);
      paint();
      if (ok) toast(target ? '全部栏目已显示在学生端' : '全部栏目已隐藏，学生端只剩一句提示');
      else toast('保存失败，请重试', 'err');
    });
    box.querySelector('#as-reset')?.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      order = [...DEFAULT_ORDER];
      await persist({ tab_order: [...order] }, '排序保存失败，请重试');
      busy = false;
      paint();
    });
  }

  function bindRows() {
    const list = box.querySelector('#as-list');
    if (!list) return;
    list.querySelectorAll('.as-row').forEach(row => {
      const id = row.dataset.id;
      row.querySelector('.ssm-switch')?.addEventListener('click', async event => {
        if (busy) return;
        const btn = event.currentTarget;
        const next = modules[id] ? 0 : 1;
        busy = true;
        btn.disabled = true;
        modules = { ...modules, [id]: next };
        const ok = await persist({ modules: { [id]: next } }, '保存失败，请重试');
        if (!ok) modules = { ...modules, [id]: next ? 0 : 1 };
        btn.disabled = false;
        busy = false;
        const on = Boolean(modules[id]);
        row.classList.toggle('off', !on);
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-checked', String(on));
        const state = row.querySelector('.as-state');
        state.textContent = on ? '显示' : '隐藏';
        state.classList.toggle('on', on);
        paintPreview();
        paintAllSwitch();
        if (ok) toast(on ? `学生端已显示「${META[id]}」` : `已关闭「${META[id]}」，学生端不再显示`);
      });

      row.addEventListener('dragstart', event => {
        dragId = id;
        row.classList.add('dragging');
        try { event.dataTransfer.setData('text/plain', id); } catch { /* Firefox 需要 setData，缺了会拖不动 */ }
        event.dataTransfer.effectAllowed = 'move';
      });
      row.addEventListener('dragend', () => {
        dragId = null;
        row.classList.remove('dragging');
        clearMarks(list);
      });
      row.addEventListener('dragover', event => {
        if (!dragId || dragId === id) return;
        event.preventDefault();
        const rect = row.getBoundingClientRect();
        const after = event.clientY > rect.top + rect.height / 2;
        clearMarks(list);
        row.classList.add(after ? 'drop-after' : 'drop-before');
      });
      row.addEventListener('drop', async event => {
        if (!dragId || dragId === id) return;
        event.preventDefault();
        const after = row.classList.contains('drop-after');
        moveTo(dragId, id, after);
        clearMarks(list);
        const ok = await persist({ tab_order: [...order] }, '排序保存失败，请重试');
        if (!ok) order = normalizeOrder(link?.tab_order);
        paint();
      });

      const grip = row.querySelector('.as-grip');
      grip?.addEventListener('keydown', async event => {
        const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
        if (!step) return;
        event.preventDefault();
        const from = order.indexOf(id);
        const to = from + step;
        if (to < 0 || to >= order.length) return;
        order.splice(from, 1);
        order.splice(to, 0, id);
        const ok = await persist({ tab_order: [...order] }, '排序保存失败，请重试');
        if (!ok) order = normalizeOrder(link?.tab_order);
        paint();
        box.querySelector(`.as-row[data-id="${id}"] .as-grip`)?.focus();
      });
    });
  }

  function moveTo(fromId, toId, after) {
    const from = order.indexOf(fromId);
    if (from < 0) return;
    order.splice(from, 1);
    let target = order.indexOf(toId);
    if (target < 0) target = order.length;
    order.splice(after ? target + 1 : target, 0, fromId);
  }

  let dragId = null;
  function clearMarks(list) {
    list.querySelectorAll('.as-row').forEach(row => row.classList.remove('drop-before', 'drop-after'));
  }

  paint();
  return () => { dragId = null; };
}
