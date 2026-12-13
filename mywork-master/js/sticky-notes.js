import { api, esc, toast, confirmDialog } from './core.js';
import { onViewLeave, refreshUnread } from './ui.js';
import { NOTE_STATES, noteStatus, searchNotes, quickNote } from './sticky-notes-domain.mjs';

/* 便签 v2：捕捉优先（一行快速记录）+ 三列看板 / 按日清单双视图，详情就地编辑。 */

const LABEL = Object.fromEntries(NOTE_STATES.map(state => [state.value, state.label]));
const NEXT_STATE = { todo: 'doing', doing: 'done', done: 'todo' };
const ICON_SEARCH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.6-3.6"/></svg>';
const ICON_CLOSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';

const EMPTY_TEXT = {
  todo: '想到什么，在上面记一句',
  doing: '开始处理的便签，拖到这里',
  done: '完成的小事，会收在这里',
};

export async function renderStickyNotes(root) {
  let rows = [], query = '', filter = 'all', view = 'board', sort = 'new', mobileState = 'todo';
  let editingId = '', draggedId = '', pendingState = 'todo';
  const busy = new Set();

  root.innerHTML = `<section class="sk-page">
    <header class="sk-head">
      <div class="sk-head-l"><h1 class="sk-h1">便签</h1><p class="sk-sub" id="sk-sub">正在加载…</p></div>
      <div class="sk-head-r">
        <span class="sk-sync" id="sk-sync" role="status">已就绪</span>
        <button class="sk-icon" id="sk-search-btn" type="button" aria-label="搜索便签" aria-expanded="false">${ICON_SEARCH}</button>
      </div>
    </header>

    <div class="sk-searchbar" id="sk-searchbar" hidden>
      <div class="sk-search-in">
        ${ICON_SEARCH}
        <input id="sk-query" type="search" placeholder="搜索便签的标题和内容…" autocomplete="off">
        <button class="sk-search-x" id="sk-search-x" type="button" aria-label="关闭搜索">${ICON_CLOSE}</button>
      </div>
    </div>

    <form class="sk-composer" id="sk-composer">
      <span class="sk-plus" aria-hidden="true">+</span>
      <textarea id="sk-input" rows="1" placeholder="想到什么，先记下来……" aria-label="便签内容"></textarea>
      <button class="sk-primary" id="sk-create" type="submit">记下来 <kbd>Enter</kbd></button>
    </form>
    <p class="sk-hint"><b>回车</b> 保存 · <b>Shift + 回车</b> 换行 · 默认归入待完成，之后可拖到进行中</p>

    <div class="sk-toolbar">
      <div class="sk-seg" id="sk-filter" role="tablist" aria-label="按状态筛选"></div>
      <div class="sk-tools">
        <div class="sk-seg sm" id="sk-view" role="tablist" aria-label="视图">
          <button type="button" data-view="board" class="on">看板</button>
          <button type="button" data-view="list">列表</button>
        </div>
        <button class="sk-ghost" id="sk-sort" type="button">最新在前</button>
        <button class="sk-ghost" id="sk-clean" type="button">清理已完成</button>
      </div>
    </div>

    <div class="sk-mobile-tabs" id="sk-mobile-tabs" role="tablist" aria-label="便签状态"></div>
    <div class="sk-board" id="sk-board"></div>
    <div class="sk-list" id="sk-list" hidden></div>

    <div class="sk-foot"><span>点击左边的圆圈可以直接切换状态，卡片也可以拖动换列</span><span>删除的便签在回收站</span></div>
  </section>`;

  const page = root.querySelector('.sk-page');
  const board = page.querySelector('#sk-board');
  const list = page.querySelector('#sk-list');
  const composer = page.querySelector('#sk-composer');
  const input = page.querySelector('#sk-input');
  const create = page.querySelector('#sk-create');
  const searchbar = page.querySelector('#sk-searchbar');
  const queryInput = page.querySelector('#sk-query');
  const syncBadge = page.querySelector('#sk-sync');
  const subLine = page.querySelector('#sk-sub');

  const setStatus = (text, type = '') => {
    syncBadge.textContent = text;
    syncBadge.dataset.state = type;
  };
  const onSync = event => {
    const states = { saving: ['同步中', 'saving'], saved: ['已保存', ''], error: ['待同步', 'error'], conflict: ['同步暂停', 'error'] };
    const next = states[event.detail?.status];
    if (next) setStatus(...next);
  };
  window.addEventListener('wb:sync-status', onSync);
  onViewLeave(() => window.removeEventListener('wb:sync-status', onSync));

  /* ---------- 时间 ---------- */
  const parse = value => {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date : null;
  };
  const pad = n => String(n).padStart(2, '0');
  const dayKey = date => date ? `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` : '';
  const todayKey = dayKey(new Date());
  const yesterdayKey = (() => { const d = new Date(); d.setDate(d.getDate() - 1); return dayKey(d); })();
  const dayLabel = date => {
    const key = dayKey(date);
    if (key === todayKey) return '今天';
    if (key === yesterdayKey) return '昨天';
    return date ? `${pad(date.getMonth() + 1)}-${pad(date.getDate())}` : '';
  };
  const clockText = value => {
    const date = parse(value);
    return date ? `${pad(date.getHours())}:${pad(date.getMinutes())}` : '';
  };
  const stampText = value => {
    const date = parse(value);
    if (!date) return '';
    const key = dayKey(date);
    const time = clockText(value);
    if (key === todayKey || key === yesterdayKey) return `${dayLabel(date)} ${time}`;
    const prefix = date.getFullYear() === new Date().getFullYear()
      ? `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
      : `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    return `${prefix} ${time}`;
  };

  /* ---------- 搜索高亮 ---------- */
  function mark(text) {
    const value = String(text || '');
    if (!query) return esc(value);
    const lower = value.toLocaleLowerCase(), keyword = query.toLocaleLowerCase();
    let cursor = 0, html = '', index;
    while ((index = lower.indexOf(keyword, cursor)) !== -1) {
      html += esc(value.slice(cursor, index)) + '<mark>' + esc(value.slice(index, index + query.length)) + '</mark>';
      cursor = index + query.length;
    }
    return html + esc(value.slice(cursor));
  }

  /* ---------- 排序 ---------- */
  function ordered(notes) {
    const sign = sort === 'old' ? 1 : -1;
    return notes.slice().sort((first, second) => {
      const pin = Number(second.pin || 0) - Number(first.pin || 0);
      if (pin) return pin;
      const a = parse(first.created_at)?.getTime() || 0;
      const b = parse(second.created_at)?.getTime() || 0;
      return sign * (a - b);
    });
  }

  /* ---------- 卡片 ---------- */
  function cardHtml(note) {
    const state = noteStatus(note);
    const id = esc(note.id);
    const disabled = busy.has(String(note.id));
    if (editingId && String(note.id) === editingId) return editorHtml(note, state, id);

    if (state === 'done') {
      return `<article class="sk-card done-card compact" data-note-id="${id}" draggable="${!disabled}">
        <button class="sk-ring done" type="button" data-ring="${id}" aria-label="已完成，点击退回待完成"></button>
        <div class="sk-body compact">
          <p class="sk-title">${mark(note.title)}</p>
          <time datetime="${esc(note.created_at || '')}">${esc(clockText(note.created_at))}</time>
          <span class="sk-acts"><button type="button" data-undo="${id}">撤销</button><button type="button" data-del="${id}">删除</button></span>
        </div>
      </article>`;
    }
    return `<article class="sk-card ${state}" data-note-id="${id}" draggable="${!disabled}">
      <button class="sk-ring ${state}" type="button" data-ring="${id}" aria-label="${state === 'todo' ? '开始处理' : '标记完成'}"></button>
      <div class="sk-body">
        <p class="sk-title">${mark(note.title)}</p>
        ${note.content ? `<p class="sk-desc">${mark(note.content)}</p>` : ''}
        <div class="sk-meta">
          <time datetime="${esc(note.created_at || '')}">${esc(stampText(note.created_at))}</time>
          ${state === 'doing' ? '<span class="sk-tag doing">进行中</span>' : ''}
          <span class="sk-acts"><button type="button" data-edit="${id}">编辑</button><button type="button" data-del="${id}">删除</button></span>
        </div>
      </div>
    </article>`;
  }

  function editorHtml(note, state, id) {
    return `<article class="sk-card editing ${state}" data-note-id="${id}">
      <button class="sk-ring ${state}" type="button" data-ring="${id}" aria-label="切换状态"></button>
      <div class="sk-body">
        <textarea class="sk-edit-title" data-edit-title rows="1" aria-label="便签标题">${esc(note.title)}</textarea>
        <textarea class="sk-edit-desc" data-edit-desc rows="1" placeholder="补充说明（可选）" aria-label="补充说明">${esc(note.content || '')}</textarea>
        <div class="sk-edit-foot"><span>Enter 保存 · Esc 取消</span>
          <div class="sk-edit-btns"><button class="sk-mini" type="button" data-cancel="${id}">取消</button><button class="sk-mini primary" type="button" data-save="${id}">保存</button></div>
        </div>
      </div>
    </article>`;
  }

  /* ---------- 渲染 ---------- */
  function paint() {
    const found = searchNotes(rows, query);
    const counts = { all: found.length, todo: 0, doing: 0, done: 0 };
    found.forEach(note => { counts[noteStatus(note)] += 1; });
    const unfinished = rows.filter(note => noteStatus(note) !== 'done').length;

    subLine.textContent = '';
    subLine.innerHTML = `共 <b>${rows.length}</b> 条 · <b>${unfinished}</b> 条未完成`;

    page.querySelector('#sk-filter').innerHTML = [['all', '全部'], ...NOTE_STATES.map(state => [state.value, state.label])]
      .map(([value, label]) => `<button type="button" role="tab" data-filter="${value}" class="${filter === value ? 'on' : ''}" aria-selected="${filter === value}">${label} <b>${counts[value]}</b></button>`)
      .join('');

    page.querySelector('#sk-mobile-tabs').innerHTML = NOTE_STATES
      .map(state => `<button type="button" role="tab" data-tab="${state.value}" class="${mobileState === state.value ? 'on' : ''}" aria-selected="${mobileState === state.value}">${state.label} <b>${counts[state.value]}</b></button>`)
      .join('');

    const sortBtn = page.querySelector('#sk-sort');
    sortBtn.textContent = sort === 'new' ? '最新在前' : '最早在前';
    const cleanBtn = page.querySelector('#sk-clean');
    cleanBtn.disabled = !counts.done;
    cleanBtn.textContent = counts.done ? `清理已完成 ${counts.done}` : '清理已完成';

    const shown = filter === 'all' ? NOTE_STATES : NOTE_STATES.filter(state => state.value === filter);

    if (view === 'board') {
      list.innerHTML = '';
      board.hidden = false; list.hidden = true;
      board.className = 'sk-board cols-' + shown.length;
      board.innerHTML = shown.map(state => {
        const notes = ordered(found.filter(note => noteStatus(note) === state.value));
        return `<section class="sk-col ${state.value}${mobileState === state.value ? ' mobile-on' : ''}" data-col="${state.value}">
          <div class="sk-col-head"><i class="sk-dot"></i><h2>${state.label}</h2><span class="sk-n">${notes.length}</span>
            <button class="sk-add" type="button" data-add="${state.value}" aria-label="在${state.label}里记一条">+</button></div>
          <div class="sk-cards">${notes.length ? notes.map(cardHtml).join('') : `<p class="sk-empty">${EMPTY_TEXT[state.value]}</p>`}</div>
        </section>`;
      }).join('');
    } else {
      board.innerHTML = '';
      board.hidden = true; list.hidden = false;
      const notes = ordered(found);
      const groups = new Map();
      notes.forEach(note => {
        const key = dayKey(parse(note.created_at)) || 'unknown';
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(note);
      });
      const keys = [...groups.keys()].sort((a, b) => sort === 'old' ? a.localeCompare(b) : b.localeCompare(a));
      list.innerHTML = keys.length ? keys.map(key => {
        const items = groups.get(key);
        const head = key === 'unknown' ? '未记录时间' : (key === todayKey ? `今天 · ${new Date().getMonth() + 1}月${new Date().getDate()}日` : key === yesterdayKey ? '昨天' : key.slice(5).replace('-', '-'));
        return `<section class="sk-group">
          <div class="sk-group-head"><b>${head}</b><span>${items.length} 条</span><i></i></div>
          <div class="sk-rows">${items.map(rowHtml).join('')}</div>
        </section>`;
      }).join('') : `<p class="sk-empty wide">${query ? '没有匹配的便签' : '还没有便签，在上面记一句'}</p>`;
    }
    bind();
  }

  function rowHtml(note) {
    const state = noteStatus(note);
    const id = esc(note.id);
    const busyNow = busy.has(String(note.id));
    if (editingId && String(note.id) === editingId) {
      /* 列表视图里的编辑也复用卡片编辑器，放宽到整行 */
      return `<div class="sk-row editing">${editorHtml(note, state, id)}</div>`;
    }
    return `<div class="sk-row ${state === 'done' ? 'is-done' : ''}" data-note-id="${id}">
      <button class="sk-ring ${state}" type="button" data-ring="${id}" aria-label="${state === 'todo' ? '开始处理' : state === 'doing' ? '标记完成' : '退回待完成'}" ${busyNow ? 'disabled' : ''}></button>
      <span class="sk-row-title">${mark(note.title)}</span>
      ${note.content ? `<span class="sk-row-sub">${mark(note.content)}</span>` : ''}
      <span class="sk-tag ${state}">${LABEL[state]}</span>
      <time datetime="${esc(note.created_at || '')}">${esc(clockText(note.created_at))}</time>
      <span class="sk-acts">${state === 'done'
        ? `<button type="button" data-undo="${id}">撤销</button>`
        : `<button type="button" data-edit="${id}">编辑</button>`}<button type="button" data-del="${id}">删除</button></span>
    </div>`;
  }

  /* ---------- 事件绑定 ---------- */
  function bind() {
    page.querySelectorAll('[data-filter]').forEach(button => {
      button.onclick = () => { filter = button.dataset.filter; paint(); };
    });
    page.querySelectorAll('[data-tab]').forEach(button => {
      button.onclick = () => { mobileState = button.dataset.tab; paint(); };
    });
    page.querySelectorAll('#sk-view [data-view]').forEach(button => {
      button.onclick = () => {
        view = button.dataset.view;
        page.querySelectorAll('#sk-view [data-view]').forEach(item => item.classList.toggle('on', item === button));
        paint();
      };
    });
    page.querySelectorAll('[data-ring]').forEach(button => {
      button.onclick = () => {
        const note = rows.find(item => String(item.id) === button.dataset.ring);
        if (note) changeState(note.id, NEXT_STATE[noteStatus(note)]);
      };
    });
    page.querySelectorAll('[data-undo]').forEach(button => {
      button.onclick = () => {
        const note = rows.find(item => String(item.id) === button.dataset.undo);
        if (note) changeState(note.id, 'todo');
      };
    });
    page.querySelectorAll('[data-edit]').forEach(button => {
      button.onclick = () => { editingId = button.dataset.edit; paint(); focusEditor(); };
    });
    page.querySelectorAll('.sk-title, .sk-row-title').forEach(title => {
      title.onclick = () => {
        const host = title.closest('[data-note-id]');
        if (!host) return;
        editingId = host.dataset.noteId;
        paint();
        focusEditor();
      };
    });
    page.querySelectorAll('[data-del]').forEach(button => {
      button.onclick = () => removeNote(button.dataset.del);
    });
    page.querySelectorAll('[data-add]').forEach(button => {
      button.onclick = () => {
        input.focus();
        const state = button.dataset.add;
        if (state === 'todo') return;
        /* 快速记一条并直接放进对应列 */
        pendingState = state;
        input.placeholder = `记一条「${LABEL[state]}」的便签，回车保存……`;
      };
    });
    page.querySelectorAll('[data-save]').forEach(button => { button.onclick = () => saveEditor(button.dataset.save); });
    page.querySelectorAll('[data-cancel]').forEach(button => { button.onclick = () => { editingId = ''; paint(); }; });
    page.querySelectorAll('[data-edit-title],[data-edit-desc]').forEach(area => {
      grow(area);
      area.oninput = () => grow(area);
      area.onkeydown = event => {
        if (event.isComposing) return;
        if (event.key === 'Escape') { event.preventDefault(); editingId = ''; paint(); return; }
        const plainEnter = event.key === 'Enter' && !event.shiftKey && !event.altKey;
        const cmdEnter = event.key === 'Enter' && (event.ctrlKey || event.metaKey);
        if (area.matches('[data-edit-title]') ? plainEnter : cmdEnter) {
          event.preventDefault();
          saveEditor(area.closest('[data-note-id]').dataset.noteId);
        }
      };
    });
  }

  function focusEditor() {
    const area = page.querySelector('[data-edit-title]');
    if (!area) return;
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
    grow(area);
    page.querySelectorAll('[data-edit-desc]').forEach(grow);
  }

  function grow(area) {
    area.style.height = 'auto';
    area.style.height = Math.min(area.scrollHeight, 160) + 'px';
  }

  /* ---------- 数据动作 ---------- */
  async function load() {
    const data = await api.get('/todos');
    if (!page.isConnected) return;
    rows = Array.isArray(data) ? data : [];
    paint();
    await refreshUnread();
  }

  async function changeState(id, value) {
    const key = String(id);
    const note = rows.find(item => String(item.id) === key);
    if (!note || !value || busy.has(key) || noteStatus(note) === value) return;
    busy.add(key);
    paint();
    try {
      await api.patch('/todos/' + key, { status: value });
      setStatus('已保存');
      await load();
    } catch (error) {
      toast(error.message || '状态保存失败', 'err');
    } finally {
      busy.delete(key);
      if (page.isConnected) paint();
    }
  }

  async function removeNote(id) {
    if (!(await confirmDialog('删除这条便签？删除后可在回收站找回。', { title: '删除便签', danger: true }))) return;
    try {
      await api.del('/todos/' + id);
      setStatus('已保存');
      await load();
    } catch (error) {
      toast(error.message || '删除失败', 'err');
    }
  }

  async function saveEditor(id) {
    const host = view === 'board' ? board : list;
    const card = host.querySelector(`[data-note-id="${id}"]`);
    if (!card) return;
    const note = rows.find(item => String(item.id) === id);
    if (!note) return;
    const title = card.querySelector('[data-edit-title]').value.trim();
    const content = card.querySelector('[data-edit-desc]').value;
    if (!title) { toast('便签内容不能为空', 'err'); return; }
    const changed = {};
    if (title !== (note.title || '')) changed.title = title;
    if (content !== (note.content || '')) changed.content = content;
    editingId = '';
    if (!Object.keys(changed).length) { paint(); return; }
    try {
      await api.patch('/todos/' + id, changed);
      setStatus('已保存');
      await load();
    } catch (error) {
      toast(error.message || '保存失败，请重试', 'err');
      paint();
    }
  }

  /* ---------- 快速记录 ---------- */
  const syncCreate = () => { create.disabled = !input.value.trim(); grow(input); };
  input.oninput = syncCreate;
  input.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); addNote(); }
  };
  composer.onsubmit = event => { event.preventDefault(); addNote(); };

  async function addNote() {
    const payload = quickNote(input.value);
    if (!payload.title) return;
    if (pendingState !== 'todo') payload.status = pendingState;
    create.disabled = true;
    try {
      await api.post('/todos', payload);
      input.value = '';
      input.placeholder = '想到什么，先记下来……';
      pendingState = 'todo';
      mobileState = 'todo';
      setStatus('已保存');
      await load();
      toast('已记下来');
      input.focus();
    } catch (error) {
      toast(error.message || '保存失败，请重试', 'err');
    } finally {
      create.disabled = !input.value.trim();
      grow(input);
    }
  }

  /* ---------- 搜索 ---------- */
  const toggleSearch = open => {
    const show = typeof open === 'boolean' ? open : searchbar.hidden;
    searchbar.hidden = !show;
    page.querySelector('#sk-search-btn').setAttribute('aria-expanded', String(show));
    if (show) queryInput.focus();
    else if (query) { query = ''; queryInput.value = ''; paint(); }
  };
  page.querySelector('#sk-search-btn').onclick = () => toggleSearch();
  page.querySelector('#sk-search-x').onclick = () => toggleSearch(false);
  queryInput.oninput = () => { query = queryInput.value.trim(); paint(); };
  queryInput.onkeydown = event => { if (event.key === 'Escape') { event.preventDefault(); toggleSearch(false); } };

  /* ---------- 排序 / 清理 ---------- */
  page.querySelector('#sk-sort').onclick = () => { sort = sort === 'new' ? 'old' : 'new'; paint(); };
  page.querySelector('#sk-clean').onclick = async () => {
    const doneNotes = rows.filter(note => noteStatus(note) === 'done');
    if (!doneNotes.length) return;
    if (!(await confirmDialog(`清理 ${doneNotes.length} 条已完成的便签？删除后可在回收站找回。`, { title: '清理已完成', danger: true }))) return;
    try {
      for (const note of doneNotes) await api.del('/todos/' + note.id);
      setStatus('已保存');
      await load();
      toast(`已清理 ${doneNotes.length} 条`);
    } catch (error) {
      toast(error.message || '清理失败，请重试', 'err');
    }
  };

  /* ---------- 拖拽 ---------- */
  function clearDrag() {
    draggedId = '';
    board.querySelector('.sk-dragging')?.classList.remove('sk-dragging');
    board.querySelector('.sk-drop')?.classList.remove('sk-drop');
  }
  board.ondragstart = event => {
    const card = event.target.closest('[data-note-id]');
    if (!card || !card.draggable || !event.dataTransfer) return;
    draggedId = card.dataset.noteId;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', draggedId);
    card.classList.add('sk-dragging');
  };
  board.ondragover = event => {
    if (!draggedId) return;
    const column = event.target.closest('[data-col]');
    const note = rows.find(item => String(item.id) === draggedId);
    const target = column && note && column.dataset.col !== noteStatus(note) ? column : null;
    const previous = board.querySelector('.sk-drop');
    if (previous !== target) {
      previous?.classList.remove('sk-drop');
      target?.classList.add('sk-drop');
    }
    if (!target) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  };
  board.ondragleave = event => {
    const column = event.target.closest('.sk-drop');
    if (column && !column.contains(event.relatedTarget)) column.classList.remove('sk-drop');
  };
  board.ondrop = event => {
    const column = event.target.closest('[data-col]');
    if (!column || !draggedId) return;
    event.preventDefault();
    const id = draggedId;
    clearDrag();
    changeState(id, column.dataset.col);
  };
  board.ondragend = clearDrag;

  /* ---------- 启动 ---------- */
  try {
    await load();
    syncCreate();
  } catch (error) {
    board.innerHTML = `<div class="sk-error" role="alert">${esc(error.message || '便签加载失败')}<button class="sk-ghost" type="button" id="sk-retry">重试</button></div>`;
    page.querySelector('#sk-retry').onclick = async () => { try { await load(); } catch (failure) { toast(failure.message || '加载失败', 'err'); } };
  }
}
