/* 教材 / 资料预览：老师点开一份资料，直接在里面看文件。
   能在线看的：PDF（pdf.js 单页翻页 + 缩放）、图片、纯文本、音视频；
   浏览器渲染不了的（doc/xls/ppt/wps/压缩包）不装死，给下载和复制链接。
   文件来自 GET /attachments?owner_type=material&owner_id=…，material 的主体会带回 url。 */
import { api, el, esc, toast, sheet, download, saveBlob, clsShort, ymd } from './core.js';
import { icon } from './ui.js';

const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
let pdfjsLoad = null;

function loadPdfjs() {
  if (window.pdfjsLib?.getDocument) return Promise.resolve(window.pdfjsLib);
  /* 跟 timetable.js 共用同一个全局 promise，避免两边各插一次 script */
  if (window.__wbPdfJsPromise) return window.__wbPdfJsPromise;
  if (!pdfjsLoad) {
    pdfjsLoad = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = PDFJS + 'pdf.min.js';
      s.onload = () => {
        if (!window.pdfjsLib) return reject(new Error('PDF 组件没有加载出来'));
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js';
        resolve(window.pdfjsLib);
      };
      s.onerror = () => reject(new Error('PDF 组件加载失败'));
      document.head.appendChild(s);
    });
    window.__wbPdfJsPromise = pdfjsLoad;
    /* 加载失败不缓存坏状态，下次点开还能重试 */
    pdfjsLoad.catch(() => { pdfjsLoad = null; window.__wbPdfJsPromise = null; });
  }
  return pdfjsLoad;
}

export function extOf(name) {
  const m = /\.([a-z0-9]+)$/i.exec(String(name || '').trim());
  return m ? m[1].toLowerCase() : '';
}

export function kindOf(f) {
  const mime = String(f?.mime || '').toLowerCase();
  const ext = extOf(f?.name);
  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (mime.startsWith('image/') || /^(png|jpe?g|gif|webp|bmp|svg|avif|heic)$/.test(ext)) return 'img';
  if (mime.startsWith('audio/') || /^(mp3|wav|m4a|aac|ogg|oga|flac|amr)$/.test(ext)) return 'audio';
  if (mime.startsWith('video/') || /^(mp4|webm|mov|m4v|ogv|mkv|avi)$/.test(ext)) return 'video';
  if (/^text\//.test(mime) || /^(txt|md|markdown|json|log|csv|tsv|ini|yml|yaml|html?|css|js)$/.test(ext)) return 'text';
  if (/^(doc|docx|xls|xlsx|ppt|pptx|wps|wpt|et|ett|dps|dpt|odt|ods|odp|rtf)$/.test(ext)) return 'office';
  if (/^(zip|rar|7z|tar|gz|bz2|xz)$/.test(ext)) return 'zip';
  return 'other';
}

export function fmtSize(n) {
  const b = Number(n) || 0;
  if (!b) return '';
  if (b < 1024) return b + ' B';
  if (b < 1048576) return (b / 1024).toFixed(b < 10240 ? 1 : 0) + ' KB';
  if (b < 1073741824) return (b / 1048576).toFixed(1) + ' MB';
  return (b / 1073741824).toFixed(2) + ' GB';
}

/* 列表左侧的类型块：色 + 两个字的格式名 */
export function tileOf(f) {
  if (!f) return { cls: 'none', text: '—', kind: 'none' };
  const kind = kindOf(f);
  const ext = extOf(f.name).toUpperCase();
  if (kind === 'pdf') return { cls: 'pdf', text: 'PDF', kind };
  if (kind === 'img') return { cls: 'img', text: '图片', kind };
  if (kind === 'office') return { cls: 'office', text: (ext || 'OFFICE').slice(0, 4), kind };
  if (kind === 'zip') return { cls: 'office', text: 'ZIP', kind };
  if (kind === 'text') return { cls: 'text', text: '文本', kind };
  if (kind === 'audio') return { cls: 'media', text: '音频', kind };
  if (kind === 'video') return { cls: 'media', text: '视频', kind };
  return { cls: 'none', text: (ext || '文件').slice(0, 4), kind };
}

function isData(u) { return /^data:/i.test(String(u || '')); }

/* 拿到这个附件真正能用的地址。
   新版上传的附件正文在 IndexedDB，列表里 url 是空的，要按 id 单取一次；
   取到的可能是 dataURL（本地）或云端地址。拿到就缓存在 f 上，切文件不重复取。 */
async function urlOf(f) {
  if (!f) return '';
  if (f.url) return f.url;
  if (!f.id) return '';
  try {
    const r = await api.get('/attachments/' + encodeURIComponent(f.id) + '/file');
    const u = String(r?.url || '');
    if (u) f.url = u;
    return u;
  } catch {
    return '';
  }
}

/* 下载一个文件。
   【为什么不直接把 url 塞进 <a download>】
   dataURL 一旦超过浏览器 2MB 的 URL 上限（1.5MB 的文件 base64 后就有 2MB），
   点下去浏览器什么都不做，也不报错 —— 用户看到的就是「点了没反应」。
   所以先 fetch 成 Blob，再用 objectURL 下载，多大都不受这个限制。 */
async function saveOne(f) {
  const name = f?.name || 'file';
  const url = await urlOf(f);
  if (!url) {
    toast('这个文件只有名字、没有正文（上传时本机空间不足），需要重新上传一次', 'err');
    return;
  }
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const blob = await r.blob();
    if (!blob.size) throw new Error('读出来是空文件');
    saveBlob(blob, name);
    toast('开始下载：' + name, 'ok');
    return;
  } catch (e) {
    /* 远端地址取不到字节（跨域、链接过期）时，退一步让浏览器自己打开，
       至少给个去处；本地 dataURL 取不到就没有别的办法了，如实说。 */
    if (/^https?:/i.test(url)) {
      window.open(url, '_blank', 'noopener');
      toast('下载没走通，已在新窗口打开，可以右键另存为', 'warn');
      return;
    }
    toast('下载失败：' + (e?.message || e), 'err');
  }
}

async function copyLink(url) {
  if (!url) { toast('这个文件没有可复制的链接', 'err'); return; }
  /* 本机文件的 dataURL 动辄几 MB，粘到别处也打不开，不如直接说清楚 */
  if (isData(url)) { toast('这个文件存在本机，没有对外链接，直接下载就行', 'warn'); return; }
  try {
    await navigator.clipboard.writeText(url);
    toast('下载链接已复制', 'ok');
  } catch {
    toast('浏览器没给剪贴板权限，可以右键「复制链接」', 'err');
  }
}

/* st: { view, bar, token, dead(), pdf, page, zoom } */
async function drawPdf(st) {
  if (!st.pdf) return;
  const view = st.view;
  const total = st.pdf.numPages;
  st.page = Math.max(1, Math.min(total, st.page));
  const page = await st.pdf.getPage(st.page);
  if (st.dead()) return;
  const base = page.getViewport({ scale: 1 });
  /* 书页要整页看得见：宽和高都得装下，取更小的那个比例 */
  const availW = Math.max(200, (view.clientWidth || 640) - 44);
  const availH = Math.max(200, (view.clientHeight || 640) - 44);
  const fit = Math.min(availW / base.width, availH / base.height);
  const scale = Math.max(0.1, Math.min(4, fit * st.zoom));
  const vp = page.getViewport({ scale });
  const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));

  let paper = view.querySelector('.mtv-paper');
  if (!paper) {
    view.innerHTML = '';
    paper = document.createElement('div');
    paper.className = 'mtv-paper';
    view.appendChild(paper);
  }
  let canvas = paper.querySelector('canvas');
  if (!canvas) { canvas = document.createElement('canvas'); paper.appendChild(canvas); }
  canvas.width = Math.round(vp.width * dpr);
  canvas.height = Math.round(vp.height * dpr);
  canvas.style.width = Math.round(vp.width) + 'px';
  canvas.style.height = Math.round(vp.height) + 'px';

  const task = page.render({
    canvasContext: canvas.getContext('2d'),
    viewport: vp,
    transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
  });
  await task.promise;

  const pn = st.bar.querySelector('[data-pgnum]');
  if (pn) pn.textContent = st.page + ' / ' + total;
  const prev = st.bar.querySelector('[data-prev]');
  const next = st.bar.querySelector('[data-next]');
  if (prev) prev.disabled = st.page <= 1;
  if (next) next.disabled = st.page >= total;
  const zl = st.bar.querySelector('[data-zoom]');
  if (zl) zl.textContent = Math.round(st.zoom * 100) + '%';
}

export async function openMaterialPreview(m, opts = {}) {
  let files = opts.files;
  if (!Array.isArray(files)) {
    files = await api.get('/attachments', { owner_type: 'material', owner_id: m.id }).catch(() => []);
  }
  files = (Array.isArray(files) ? files : []).filter((f) => f && (f.url || f.name));

  const head = tileOf(files[0]);
  const pub = Number(m.public) !== 0;
  const sub = [clsShort(m.grade, m.class_name), files.length ? files.length + ' 个文件' : '还没上传文件']
    .filter(Boolean).join(' · ');
  const statLine = [
    (Number(m.views) || Number(m.downloads)) ? `浏览 ${Number(m.views) || 0} · 下载 ${Number(m.downloads) || 0}` : '',
    m.created_at ? '上传于 ' + ymd(new Date(m.created_at)) : '',
  ].filter(Boolean).join(' · ');

  const body = el(`<div class="mtv">
    <div class="mtv-head">
      <span class="tx-tile ${head.cls}"><i>${esc(head.text)}</i></span>
      <div class="mtv-ht"><b>${esc(m.title || '未命名资料')}</b><span>${esc(sub)}</span></div>
      <span class="chip ${pub ? 'green' : ''}">${pub ? '学生可见' : '仅自己'}</span>
    </div>
    <div class="mtv-main">
      <div class="mtv-files" data-files></div>
      <div class="mtv-stage">
        <div class="mtv-bar" data-bar></div>
        <div class="mtv-view" data-view></div>
      </div>
    </div>
  </div>`);

  const foot = el(`<div class="mtv-foot">
    <span class="mtv-stat">${esc(statLine)}</span>
    <span class="sp"></span>
    <button class="btn ghost sm" data-edit>${icon('edit', 14)} 编辑资料</button>
    <button class="btn primary sm" data-dl>${icon('download', 14)} 下载原文件</button>
  </div>`);

  const view = body.querySelector('[data-view]');
  const bar = body.querySelector('[data-bar]');
  const listEl = body.querySelector('[data-files]');
  let cur = 0;
  let token = 0;
  let pdfSt = null;

  const dialog = sheet({
    title: '',
    body,
    footer: foot,
    wide: true,
    cls: 'mtv-sheet',
    onClose: () => { token += 1; window.removeEventListener('resize', onResize); },
  });

  function commission() {
    const my = token;
    return {
      view, bar, token: my,
      dead: () => my !== token,
      pdf: null, page: 1, zoom: 1,
    };
  }

  function hint({ cls = 'office', text = 'WPS', title, desc, f, copy = true }) {
    view.className = 'mtv-view center';
    view.innerHTML = `<div class="mtv-hint">
      <div class="hi tx-tile ${cls}"><i>${esc(text)}</i></div>
      <h4>${esc(title)}</h4>
      <p>${desc}</p>
      <div class="ha">
        ${f?.url ? `<button class="btn primary sm" data-save>${icon('download', 14)} 下载原文件</button>` : ''}
        ${copy && f?.url && !isData(f.url) ? `<button class="btn ghost sm" data-copy>${icon('copy', 14)} 复制下载链接</button>` : ''}
      </div>
    </div>`;
  }

  function paintFiles() {
    if (!files.length) { listEl.style.display = 'none'; return; }
    listEl.style.display = '';
    listEl.innerHTML = `<div class="mtv-files-cap">共 ${files.length} 个文件</div>` + files.map((f, i) => {
      const t = tileOf(f);
      return `<div class="mtv-file${i === cur ? ' on' : ''}" data-i="${i}">
        <span class="fi tx-tile ${t.cls}"><i>${esc(t.text)}</i></span>
        <span class="fn"><b>${esc(f.name || '未命名文件')}</b><span>${esc(fmtSize(f.size) || '大小未知')}</span></span>
      </div>`;
    }).join('');
    listEl.querySelectorAll('.mtv-file').forEach((node) => {
      node.onclick = () => {
        const i = Number(node.dataset.i);
        if (i === cur) return;
        cur = i;
        paintFiles();
        paintStage();
      };
    });
  }

  async function paintStage() {
    token += 1;
    const st = commission();
    pdfSt = st;
    const f = files[cur];
    /* 正文在 IndexedDB 的附件，列表里 url 是空的：这里补一次。
       PDF 要 url 才能 fetch、图片要 url 才能 src，不补就只能显示「打不开」。 */
    if (f && !f.url) {
      await urlOf(f);
      if (st.dead()) return;
    }
    bar.innerHTML = '';
    view.className = 'mtv-view';
    view.innerHTML = '';
    const dlBtn = foot.querySelector('[data-dl]');
    /* 【不要再按「有没有 url」把按钮禁用】
       禁用之后用户点不动，也不知道为什么 —— 那正是「点了没反应」的来源。
       正文缺失时让它照样能点，点下去明确告诉他这个文件要重传。 */
    if (dlBtn) dlBtn.disabled = !f;

    if (!f) {
      view.className = 'mtv-view center';
      view.innerHTML = `<div class="mtv-hint">
        <div class="hi tx-tile none"><i>—</i></div>
        <h4>这份资料还没有文件</h4>
        <p>把教材传上来，学生打开短链就能看到。</p>
        <div class="ha"><button class="btn primary sm" data-edit>${icon('upload', 14)} 去上传文件</button></div>
      </div>`;
      return;
    }

    const kind = kindOf(f);
    const name = `<span class="mtv-fname">${esc(f.name || '未命名文件')}</span>`;

    try {
      if (kind === 'pdf') {
        if (!f.url) throw new Error('文件地址缺失');
        bar.innerHTML = `${name}
          <button class="mtv-mini" data-prev>上一页</button>
          <span class="mtv-pgnum" data-pgnum>…</span>
          <button class="mtv-mini" data-next>下一页</button>
          <span style="width:6px"></span>
          <button class="mtv-mini" data-zo title="缩小">－</button>
          <span class="mtv-zoom" data-zoom>100%</span>
          <button class="mtv-mini" data-zi title="放大">＋</button>
          <button class="mtv-mini" data-max>全屏</button>`;
        view.innerHTML = `<div class="mtv-loading">正在打开 PDF…</div>`;
        const lib = await loadPdfjs();
        if (st.dead()) return;
        const res = await fetch(f.url);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const buf = await res.arrayBuffer();
        if (st.dead()) return;
        st.pdf = await lib.getDocument({ data: buf, isEvalSupported: false }).promise;
        if (st.dead()) return;
        await drawPdf(st);
        return;
      }

      if (kind === 'img') {
        bar.innerHTML = `${name}<button class="mtv-mini" data-save>下载</button><button class="mtv-mini" data-max>全屏</button>`;
        view.className = 'mtv-view center';
        const img = document.createElement('img');
        img.className = 'mtv-img';
        img.alt = f.name || '';
        img.onerror = () => {
          if (st.dead()) return;
          hint({
            cls: 'img', text: '图片', title: '这张图没能显示出来',
            desc: '图片链接可能已经失效，或者文件在云端被移动了。可以下载下来看看。', f,
          });
        };
        img.src = f.url || '';
        view.appendChild(img);
        return;
      }

      if (kind === 'text') {
        bar.innerHTML = `${name}<button class="mtv-mini" data-save>下载</button>`;
        view.innerHTML = `<div class="mtv-loading">正在读取…</div>`;
        const res = await fetch(f.url);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const text = await res.text();
        if (st.dead()) return;
        const cut = text.length > 200000;
        const pre = document.createElement('pre');
        pre.className = 'mtv-pre';
        pre.textContent = cut ? text.slice(0, 200000) + '\n\n……文件太长，只显示前 20 万字符，完整内容请下载。' : text;
        view.innerHTML = '';
        view.appendChild(pre);
        return;
      }

      if (kind === 'audio' || kind === 'video') {
        bar.innerHTML = `${name}<button class="mtv-mini" data-save>下载</button>`;
        view.className = 'mtv-view center';
        const media = document.createElement(kind);
        media.src = f.url || '';
        media.controls = true;
        if (kind === 'video') media.className = 'mtv-img';
        else media.style.width = 'min(560px, 100%)';
        view.appendChild(media);
        return;
      }

      if (kind === 'office') {
        bar.innerHTML = `${name}<button class="mtv-mini" data-save>下载</button>`;
        hint({
          cls: 'office', text: tileOf(f).text, title: '浏览器里打不开 WPS 文档',
          desc: '浏览器只能直接显示 PDF 和图片。点下面下载，用 WPS 或 Office 打开就行。', f,
        });
        return;
      }

      if (kind === 'zip') {
        bar.innerHTML = `${name}<button class="mtv-mini" data-save>下载</button>`;
        hint({
          cls: 'office', text: 'ZIP', title: '压缩包不能在线预览',
          desc: '下载后解压，里面有课件、图片或试卷。', f,
        });
        return;
      }

      bar.innerHTML = `${name}<button class="mtv-mini" data-save>下载</button>`;
      hint({
        cls: 'none', text: tileOf(f).text,
        title: f.url ? '这个格式不能在页面里看' : '这个文件没有正文',
        desc: f.url
          ? '下载后用对应软件打开。'
          : '列表里只剩名字和大小，正文当年没存进本机（本机空间不够）。重新上传这次文件就好。', f,
      });
    } catch (e) {
      if (st.dead()) return;
      if (kind === 'pdf') {
        hint({
          cls: 'pdf', text: 'PDF', title: 'PDF 没能在页面里打开',
          desc: '网络受限、文件太大或链接过期都可能导致打不开。下载后用系统阅读器看即可。', f,
        });
      } else {
        hint({
          cls: 'none', text: '文件', title: '这个文件没能读出来',
          desc: esc(e?.message || '未知错误') + '。可以下载下来看看。', f,
        });
      }
    }
  }

  function onResize() {
    if (pdfSt?.pdf) drawPdf(pdfSt);
  }

  async function act(node) {
    if (node.matches('[data-save]')) { await saveOne(files[cur]); return; }
    if (node.matches('[data-copy]')) { await copyLink(await urlOf(files[cur])); return; }
    if (node.matches('[data-max]')) {
      dialog.wrap.querySelector('.mtv-sheet')?.classList.toggle('is-max');
      setTimeout(() => { if (pdfSt?.pdf) drawPdf(pdfSt); }, 80);
      return;
    }
    if (node.matches('[data-prev]') && pdfSt?.pdf) { pdfSt.page -= 1; drawPdf(pdfSt); return; }
    if (node.matches('[data-next]') && pdfSt?.pdf) { pdfSt.page += 1; drawPdf(pdfSt); return; }
    if (node.matches('[data-zi]') && pdfSt?.pdf) { pdfSt.zoom = Math.min(2.6, pdfSt.zoom + 0.2); drawPdf(pdfSt); return; }
    if (node.matches('[data-zo]') && pdfSt?.pdf) { pdfSt.zoom = Math.max(0.5, pdfSt.zoom - 0.2); drawPdf(pdfSt); return; }
  }

  body.addEventListener('click', (ev) => {
    const node = ev.target.closest('[data-edit],[data-save],[data-copy],[data-max],[data-prev],[data-next],[data-zi],[data-zo]');
    if (!node) return;
    ev.stopPropagation();
    if (node.matches('[data-edit]')) { dialog.close(); opts.onEdit?.(); return; }
    act(node);
  });

  foot.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-edit]')) {
      ev.preventDefault();
      dialog.close();
      opts.onEdit?.();
      return;
    }
    if (ev.target.closest('[data-dl]')) {
      ev.preventDefault();
      saveOne(files[cur]);
    }
  });

  window.addEventListener('resize', onResize);
  paintFiles();
  paintStage();
  return dialog;
}
