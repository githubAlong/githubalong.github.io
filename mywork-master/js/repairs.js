/* ================= 维修（第 23 条） =================
   报修这件事以前全靠群里喊一句，事后没人记得「修没修、谁修的、花了多少钱」。
   这一页只干三件事：记下坏了什么、看清楚哪些还没修、修完留个底。
   状态只有四种，够用且不会让用户选半天：
     pending 待修复 → doing 修复中 → done 已修复（canceled 已取消）

   列表默认把全部月份的记录都摊开（10 / 20 / 50 条一页，默认 20），
   右上角另有「导出 / 导入」：导出成 xlsx 当台账留底，改完还能重新导回来。 */
import {
  api, esc, toast, sheet, confirmDialog, ymd, saveBlob,
} from './core.js';
import { registerView, icon, pageHead } from './ui.js';
import { makeXlsx } from './attendance.js';
import { readXlsx, readDelimited } from './xlsx-lite.js';
import { summarizeRepairs, isRepairTracked, isRepairFixed, repairStatusView } from './repairs-domain.mjs';

/* 维修状态使用自由文本输入，保留旧状态兼容。 */
const URG = {
  low: { label: '不急', chip: 'grey' },
  normal: { label: '一般', chip: 'blue' },
  high: { label: '急', chip: 'red' },
};

/* 存量记录的状态文案统一走 repairStatusView（待修复 / 修复中 / 已修复，自由文本原样）；
   列表徽标和编辑弹窗都用这一份，避免「里面写修复中、外面显示未修好」。 */
function repairStatusDisplay(row) {
  return repairStatusView(row?.status).label;
}

/* 表格与导出共用同一个顺序：维修日期倒序，同一天再按 id 倒序。 */
const byDateDesc = (a, b) => String(b.date || '').localeCompare(String(a.date || '')) || Number(b.id) - Number(a.id);

/* ---------------- 导入用的小工具 ---------------- */
const pad2 = (n) => String(n).padStart(2, '0');

/* 单元格里的日期：2026-12-1 / 2026/12/1 / 2026.12.1 / 2026年12月1日 都认；
   认不出来返回空串（调用方用今天兜底），不当成错误。 */
function normDate(value) {
  const s = String(value ?? '').trim();
  if (!s) return '';
  const m = /^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/.exec(s);
  if (m) {
    const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return `${y}-${pad2(mo)}-${pad2(d)}`;
  }
  return '';
}

/* 状态：认「已修复 / 修复中 / 待修复 / 已取消」的常见写法，其余自由文本原样保留 */
function normStatus(value) {
  const s = String(value ?? '').trim();
  if (!s) return '待修复';
  if (/^(done|fixed|已修复|已修好|修好|已完成|完成|已处理|正常)$/i.test(s)) return '已修复';
  if (/^(doing|repairing|修复中|维修中|处理中|在修)$/i.test(s)) return '修复中';
  if (/^(pending|待修复|待处理|未修复|未修|报修|待维修)$/i.test(s)) return '待修复';
  if (/^(canceled|cancelled|已取消|取消)$/i.test(s)) return '已取消';
  return s;
}

const normFollow = (value) => /^(是|需要|要|需要跟踪|跟踪|1|true|yes|y|√|✓)$/i.test(String(value ?? '').trim());

/* 从表头里认列：先精确匹配，再退一步「包含」。
   老师自己做的台账常写成「设备名称」「报修日期（2026）」这种，两种都要接得住。 */
function pickColumn(header, names) {
  const clean = (v) => String(v ?? '').replace(/\s+/g, '').replace(/[（(].*?[)）]/g, '');
  const cells = header.map(clean);
  for (const name of names) {
    const i = cells.findIndex((c) => c === name);
    if (i >= 0) return i;
  }
  for (const name of names) {
    const i = cells.findIndex((c) => c && c.includes(name));
    if (i >= 0) return i;
  }
  return -1;
}

const IMPORT_FIELDS = {
  date: ['维修日期', '报修日期', '日期', '发现日期'],
  item: ['设备名称', '设备', '物品', '名称', '维修物品'],
  place: ['位置', '地点', '教室', '地点位置', '所在位置'],
  fault: ['维修记录', '故障描述', '故障', '问题', '维修内容', '情况'],
  reporter: ['报修人', '报修', '发现人'],
  handler: ['维修人', '处理人', '维修人员', '处理'],
  status: ['修复状态', '状态', '进度', '处理状态'],
  follow: ['是否跟踪', '跟踪', '需跟踪'],
  remark: ['备注', '说明'],
  fixed: ['修复日期', '修好日期', '完成日期'],
};

/* 把表格二维数组变成待导入的记录；认不出表头的返回 null */
function parseImportedRows(grid) {
  if (!Array.isArray(grid) || !grid.length) return null;
  let headerIndex = -1;
  let columns = null;
  for (let i = 0; i < Math.min(grid.length, 15); i++) {
    const row = grid[i] || [];
    const date = pickColumn(row, IMPORT_FIELDS.date);
    const fault = pickColumn(row, IMPORT_FIELDS.fault);
    const item = pickColumn(row, IMPORT_FIELDS.item);
    /* 至少要认出「日期」加上「故障 / 设备」之一，才算表头行 */
    if (date >= 0 && (fault >= 0 || item >= 0)) {
      headerIndex = i;
      columns = {
        date, fault, item,
        place: pickColumn(row, IMPORT_FIELDS.place),
        reporter: pickColumn(row, IMPORT_FIELDS.reporter),
        handler: pickColumn(row, IMPORT_FIELDS.handler),
        status: pickColumn(row, IMPORT_FIELDS.status),
        follow: pickColumn(row, IMPORT_FIELDS.follow),
        remark: pickColumn(row, IMPORT_FIELDS.remark),
        fixed: pickColumn(row, IMPORT_FIELDS.fixed),
      };
      break;
    }
  }
  if (headerIndex < 0) return null;

  const today = ymd(new Date());
  const records = [];
  const skipped = [];
  const cell = (row, i) => (i >= 0 ? String(row[i] ?? '').trim() : '');

  for (let i = headerIndex + 1; i < grid.length; i++) {
    const row = grid[i] || [];
    if (!row.some((v) => String(v ?? '').trim())) continue;          // 空行
    const firstCell = cell(row, 0);
    if (/^(合计|小计|总计|统计|备注[:：])/.test(firstCell)) continue; // 表格自带的合计行

    const fault = cell(row, columns.fault);
    const item = cell(row, columns.item);
    const rawDate = cell(row, columns.date);
    const date = normDate(rawDate);
    const status = normStatus(cell(row, columns.status));

    if (!fault && !item) { skipped.push({ line: i + 1, reason: '没写设备也没写故障' }); continue; }
    if (rawDate && !date) { skipped.push({ line: i + 1, reason: `日期「${rawDate}」看不懂` }); continue; }

    records.push({
      date: date || today,
      item,
      place: cell(row, columns.place),
      fault,
      urgency: 'normal',
      status,
      reporter: cell(row, columns.reporter),
      handler: cell(row, columns.handler),
      cost: 0,
      follow_up: normFollow(cell(row, columns.follow)),
      remark: cell(row, columns.remark),
      fixed_at: normDate(cell(row, columns.fixed)) || (isRepairFixed({ status }) ? (date || today) : ''),
    });
  }
  return { records, skipped, headerIndex };
}

/* 老链接 #/repairs 兜底（render() 里会先 translate 成 work/repairs） */
registerView(async function repairs(main) {
  main.innerHTML = pageHead('维修记录表', '查看全部维修记录、处理状态与待跟踪事项，可导出 Excel 备份');
  const box = document.createElement('div');
  main.appendChild(box);
  return renderRepairsBody(box);
});

/* 二级导航「工作 → 维修」直接调这里，正文挂到传入的容器上 */
export async function renderRepairsBody(box) {
  let rows = [];
  /* 分页：10 / 20 / 50 条一页，默认 20；选择记在本机 */
  const PAGE_SIZES = [10, 20, 50];
  const readPageSize = () => {
    const n = Number(localStorage.getItem('wb_rp_page_size'));
    return PAGE_SIZES.includes(n) ? n : 20;
  };
  let pageSize = readPageSize();
  let page = 1;

  /* quiet=true：编辑/删除后原地静默刷新，不再闪一下「正在加载」，
     统计卡和列表行跟数据同一帧更新，避免出现「列表变了、上面的数字还是旧的」。 */
  const load = async (quiet = false) => {
    if (!quiet) box.innerHTML = '<div class="empty">正在加载维修记录…</div>';
    try {
      /* 不带 month = 后端返回全部未删除记录，这是「全部展示」的唯一来源 */
      rows = await api.get('/repairs', {});
      if (!Array.isArray(rows)) rows = [];
    } catch (e) {
      if (quiet) { toast(e.message || '刷新失败，请稍后重试', 'err'); return; }
      box.innerHTML = `<div class="empty">${esc(e.message || '维修记录加载失败')}
        <div style="margin-top:10px"><button class="btn ghost sm" id="rp-retry">重新加载</button></div></div>`;
      box.querySelector('#rp-retry')?.addEventListener('click', () => load());
      return;
    }
    paint();
  };

  const paint = () => {
    const stats = summarizeRepairs(rows, '');
    stats.rows.sort(byDateDesc);
    const total = stats.rows.length;
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    page = Math.min(Math.max(1, page), pageCount);
    const start = (page - 1) * pageSize;
    const visible = stats.rows.slice(start, start + pageSize);
    const tableRows = visible.length ? visible.map((r, index) => {
      const tracked = isRepairTracked(r);
      const status = repairStatusView(r.status);
      return `<tr>
        <td class="rp-ledger-no">${start + index + 1}</td>
        <td>${esc(r.date || '—')}</td>
        <td class="rp-ledger-item">${esc(r.item || '—')}</td>
        <td>${esc(r.place || '—')}</td>
        <td class="rp-ledger-record">${esc(r.fault || '—')}</td>
        <td>${esc(r.reporter || '—')}</td>
        <td><span class="rp-ledger-state is-${status.key}">${esc(status.label)}</span></td>
        <td><span class="rp-ledger-track ${tracked ? 'is-tracked' : ''}">${tracked ? '是' : '否'}</span></td>
        <td class="rp-ledger-remark">${esc(r.remark || '')}</td>
        <td><div class="rp-ledger-actions">
          <button type="button" class="rp-ledger-edit" data-rp-edit="${esc(r.id)}">编辑</button>
          <button type="button" class="rp-ledger-delete" data-rp-del="${esc(r.id)}">删除</button>
        </div></td>
      </tr>`;
    }).join('') : '<tr><td colspan="10" class="rp-ledger-empty">还没有维修记录，点右上「新增维修记录」记第一条</td></tr>';

    const reminderHTML = stats.reminders.length
      ? stats.reminders.map((item) => `<span class="rp-ledger-reminder-item"><b>${esc(item.item)}</b>：${esc(item.remark)}</span>`).join('')
      : '<span class="rp-ledger-reminder-empty">暂无待跟踪事项</span>';

    box.innerHTML = `
      <section class="rp-ledger">
        <div class="rp-ledger-toolbar">
          <span class="rp-ledger-tip">导出为 Excel 台账留底；导回的 Excel 按行追加为新记录。</span>
          <div class="rp-ledger-tools">
            <button type="button" class="btn ghost sm" id="rp-export">${icon('download', 14)} 导出</button>
            <button type="button" class="btn ghost sm" id="rp-import">${icon('upload', 14)} 导入</button>
            <input type="file" id="rp-import-file" accept=".xlsx,.xlsm,.csv,.txt" hidden>
            <button type="button" class="btn primary sm rp-ledger-add" id="rp-ledger-add">${icon('plus', 15)} 新增维修记录</button>
          </div>
        </div>
        <div class="rp-ledger-stats">
          <article class="rp-ledger-stat rp-ledger-stat-total">
            <div class="rp-ledger-stat-label">全部维修</div><div class="rp-ledger-stat-num">${stats.total}</div><div class="rp-ledger-stat-unit">条</div>
          </article>
          <article class="rp-ledger-stat rp-ledger-stat-orange">
            <div class="rp-ledger-stat-label">待修复</div><div class="rp-ledger-stat-num">${stats.pending}</div><div class="rp-ledger-stat-unit">条</div>
          </article>
          <article class="rp-ledger-stat rp-ledger-stat-sky">
            <div class="rp-ledger-stat-label">修复中</div><div class="rp-ledger-stat-num">${stats.doing}</div><div class="rp-ledger-stat-unit">条</div>
          </article>
          <article class="rp-ledger-stat rp-ledger-stat-green">
            <div class="rp-ledger-stat-label">已修复</div><div class="rp-ledger-stat-num">${stats.fixed}</div><div class="rp-ledger-stat-unit">条</div>
          </article>
          <article class="rp-ledger-stat rp-ledger-stat-red">
            <div class="rp-ledger-stat-label">需要跟踪</div><div class="rp-ledger-stat-num">${stats.tracked}</div><div class="rp-ledger-stat-unit">条</div>
          </article>
          ${stats.canceled > 0 ? `<article class="rp-ledger-stat rp-ledger-stat-grey">
            <div class="rp-ledger-stat-label">已取消</div><div class="rp-ledger-stat-num">${stats.canceled}</div><div class="rp-ledger-stat-unit">条</div>
          </article>` : ''}
        </div>
        <div class="rp-ledger-reminders">
          <div class="rp-ledger-reminders-title">${icon('pin', 15)} 待跟踪提醒</div>
          <div class="rp-ledger-reminders-list">${reminderHTML}</div>
        </div>
        <div class="rp-ledger-table-wrap">
          <table class="rp-ledger-table">
            <thead><tr>
              <th>序号</th><th>维修日期</th><th>设备名称</th><th>位置</th><th>维修记录</th>
              <th>报修人</th><th>修复状态</th><th>是否跟踪</th><th>备注</th><th>操作</th>
            </tr></thead>
            <tbody>${tableRows}</tbody>
          </table>
        </div>
        <div class="rp-ledger-foot">
          <span class="rp-ledger-total">共 ${stats.total} 条维修记录${total ? `　当前显示第 ${start + 1}–${Math.min(start + pageSize, total)} 条` : ''}</span>
          <div class="rp-ledger-pager">
            <label class="rp-ledger-size">每页
              <select id="rp-page-size">
                ${PAGE_SIZES.map((n) => `<option value="${n}"${n === pageSize ? ' selected' : ''}>${n}</option>`).join('')}
              </select> 条
            </label>
            <span class="rp-ledger-pageinfo">第 ${page} / ${pageCount} 页</span>
            <button type="button" class="rp-ledger-pg" data-rp-page="prev" ${page <= 1 ? 'disabled' : ''}>上一页</button>
            <button type="button" class="rp-ledger-pg" data-rp-page="next" ${page >= pageCount ? 'disabled' : ''}>下一页</button>
          </div>
        </div>
      </section>`;

    box.querySelector('#rp-page-size').onchange = (event) => {
      const n = Number(event.target.value);
      pageSize = PAGE_SIZES.includes(n) ? n : 20;
      localStorage.setItem('wb_rp_page_size', String(pageSize));
      page = 1;
      paint();
    };
    box.querySelectorAll('[data-rp-page]').forEach((button) => {
      button.onclick = () => {
        if (button.disabled) return;
        page += button.dataset.rpPage === 'next' ? 1 : -1;
        paint();
      };
    });
    box.querySelector('#rp-ledger-add').onclick = () => editor(null);
    box.querySelector('#rp-export').onclick = exportXlsx;
    box.querySelector('#rp-import').onclick = () => box.querySelector('#rp-import-file').click();
    box.querySelector('#rp-import-file').onchange = async (event) => {
      const file = event.target.files?.[0];
      event.target.value = '';                       // 同一个文件连选两次也要能触发
      if (file) await importFile(file);
    };
    box.querySelectorAll('[data-rp-edit]').forEach((button) => {
      button.onclick = () => editor(rows.find((row) => String(row.id) === button.dataset.rpEdit));
    });
    box.querySelectorAll('[data-rp-del]').forEach((button) => {
      button.onclick = async () => {
        const row = rows.find((item) => String(item.id) === button.dataset.rpDel);
        if (!row) return;
        if (!await confirmDialog(`删除「${row.item || row.fault || '维修记录'}」这条维修记录？删除后可在全局回收站恢复。`)) return;
        button.disabled = true;
        try {
          await api.del('/repairs/' + row.id);
          toast('已删除，记录已移入回收站');
          await load(true);
        } catch (e) {
          button.disabled = false;
          toast(e.message || '删除失败', 'err');
        }
      };
    });
  };

  /* 导出：整表（不受分页影响）写成 xlsx，序号按当前顺序 1..N，方便对着改 */
  function exportXlsx() {
    const list = [...rows].sort(byDateDesc);
    if (!list.length) { toast('还没有维修记录可以导出', 'warn'); return; }
    const today = ymd(new Date());
    const head = ['序号', '维修日期', '设备名称', '位置', '维修记录', '报修人', '维修人', '修复状态', '是否跟踪', '备注', '修复日期'];
    const data = list.map((r, i) => [
      i + 1,
      r.date || '',
      r.item || '',
      r.place || '',
      r.fault || '',
      r.reporter || '',
      r.handler || '',
      repairStatusView(r.status).label,
      isRepairTracked(r) ? '是' : '否',
      r.remark || '',
      r.fixed_at || '',
    ]);
    try {
      const title = `维修记录表　共 ${list.length} 条　导出 ${today}`;
      const blob = makeXlsx({ title, grid: [[title], head, ...data], center: true });
      saveBlob(blob, `维修记录_${today}.xlsx`);
      toast(`已导出 ${list.length} 条维修记录`);
    } catch (e) {
      toast(e.message || '导出失败', 'err');
    }
  }

  /* 导入：读 xlsx / csv，认表头 → 预览确认 → 逐条新增。
     不做覆盖、不做去重，导进去的都是新记录；导入前先看一眼预览里的条数。 */
  async function importFile(file) {
    if (file.size > 8 * 1024 * 1024) { toast('文件太大了（超过 8MB），请只保留维修记录那几列', 'warn'); return; }
    let grid = null;
    try {
      if (/\.(xlsx|xlsm)$/i.test(file.name)) {
        const res = await readXlsx(file, { tryParse: (grid2) => !!parseImportedRows(grid2) });
        grid = res.rows;
      } else {
        grid = readDelimited(await file.text());
      }
    } catch (e) {
      toast(e.message || '这个文件读不出来', 'err');
      return;
    }
    const parsed = parseImportedRows(grid);
    if (!parsed) {
      toast('没认出维修记录表：表头里至少要有「维修日期」和「设备名称 / 维修记录」', 'warn');
      return;
    }
    const { records, skipped } = parsed;
    if (!records.length && !skipped.length) { toast('这个文件里没有数据行', 'warn'); return; }

    /* 预览：条数、前 8 行、被跳过的行号。让老师在写库之前先看一眼 */
    const preview = records.slice(0, 8).map((r, i) => `<tr>
      <td class="rp-imp-no">${i + 1}</td>
      <td>${esc(r.date)}</td>
      <td>${esc(r.item || '—')}</td>
      <td>${esc(r.fault || '—')}</td>
      <td>${esc(r.status)}</td>
    </tr>`).join('');
    const body = document.createElement('div');
    body.className = 'sheet-body';
    body.innerHTML = `
      <div class="rp-imp-summary">
        <div class="rp-imp-count"><b>${records.length}</b> 条可导入</div>
        ${skipped.length ? `<div class="rp-imp-skip">跳过 <b>${skipped.length}</b> 行：${esc(skipped.slice(0, 3).map((s) => `第 ${s.line} 行 ${s.reason}`).join('；'))}${skipped.length > 3 ? ' 等' : ''}</div>` : '<div class="rp-imp-skip is-ok">没有需要跳过的行</div>'}
      </div>
      <div class="rp-imp-hint">导入是「追加」，不会改动已有记录。日期认不出来时按今天记；状态空着按「待修复」。</div>
      <div class="rp-imp-table-wrap">
        <table class="rp-imp-table">
          <thead><tr><th>#</th><th>维修日期</th><th>设备名称</th><th>维修记录</th><th>状态</th></tr></thead>
          <tbody>${preview || '<tr><td colspan="5" class="rp-ledger-empty">没有可导入的行</td></tr>'}</tbody>
        </table>
      </div>
      ${records.length > 8 ? `<div class="rp-imp-more">只预览前 8 行，其余 ${records.length - 8} 条同样会导入。</div>` : ''}
      <div class="confirm-actions rp-form-actions">
        <button class="btn ghost" id="imp-cancel">取消</button>
        <button class="btn primary" id="imp-ok" ${records.length ? '' : 'disabled'}>确认导入 ${records.length} 条</button>
      </div>`;
    const s = sheet({ title: '导入维修记录', body, wide: true });
    body.querySelector('#imp-cancel').onclick = s.close;
    body.querySelector('#imp-ok').onclick = async (event) => {
      const btn = event.currentTarget;
      btn.disabled = true;
      let ok = 0;
      const failed = [];
      for (let i = 0; i < records.length; i++) {
        btn.textContent = `导入中 ${i + 1}/${records.length}`;
        try {
          await api.post('/repairs', records[i]);
          ok += 1;
        } catch (e) {
          failed.push(`第 ${i + 1} 条：${e.message || '写入失败'}`);
        }
      }
      s.close();
      if (failed.length) toast(`导入完成：成功 ${ok} 条，失败 ${failed.length} 条（${failed[0]}）`, 'warn');
      else toast(`已导入 ${ok} 条维修记录`);
      page = 1;
      await load(true);
    };
  }

  async function editor(row) {
    const isNew = !row;
    const today = ymd(new Date());
    const body = document.createElement('div');
    body.className = 'sheet-body';
    body.innerHTML = `
      <div class="rp-form-section">
        <div class="rp-form-section-title">报修信息</div>
        <div class="form-grid">
          <div class="field"><label class="field-label">报修日期</label>
            <input class="input" id="d" type="date" value="${esc(row?.date || today)}"></div>
          <div class="field"><label class="field-label">紧急程度</label>
            <select class="input" id="u">
              ${Object.entries(URG).map(([k, v]) => `<option value="${k}" ${(row?.urgency || 'normal') === k ? 'selected' : ''}>${v.label}</option>`).join('')}
            </select></div>
        </div>
        <div class="form-grid">
          <div class="field"><label class="field-label">位置</label>
            <input class="input" id="pl" value="${esc(row?.place || '')}" placeholder="如 高二(3)班教室"></div>
          <div class="field"><label class="field-label">设备名称</label>
            <input class="input" id="it" value="${esc(row?.item || '')}" placeholder="如 投影仪 / 门锁 / 灯管 / 网线"></div>
        </div>
      </div>
      <div class="rp-form-section">
        <div class="rp-form-section-title">故障与处理</div>
        <div class="field"><label class="field-label">故障描述</label>
          <textarea class="input" id="fl" rows="2" placeholder="如：开机后一直闪红灯，投不出画面">${esc(row?.fault || '')}</textarea></div>
        <div class="form-grid">
          <div class="field"><label class="field-label">报修人 <span class="tiny muted">（选填）</span></label>
            <input class="input" id="rp" value="${esc(row?.reporter || '')}" placeholder="谁发现的"></div>
          <div class="field"><label class="field-label">维修人 <span class="tiny muted">（选填）</span></label>
            <input class="input" id="hd" value="${esc(row?.handler || '')}" placeholder="如 后勤王师傅"></div>
        </div>
      </div>
      <div class="rp-form-section">
        <div class="rp-form-section-title">处理结果</div>
        <div class="form-grid">
          <div class="field"><label class="field-label" for="fx">修复状态</label>
            <div class="rp-combo" id="fx-combo">
              <input class="input" id="fx" value="${esc(repairStatusDisplay(row))}" placeholder="可手动输入，或点右侧选择" autocomplete="off">
              <button type="button" class="rp-combo-toggle" id="fx-toggle" aria-label="展开状态选项" aria-expanded="false">
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M3 5.5L7 9.5L11 5.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
              </button>
              <div class="rp-combo-menu" id="fx-menu" hidden>
                <button type="button" class="rp-combo-option" data-rp-status="待修复"><span class="rp-combo-dot is-pending"></span>待修复</button>
                <button type="button" class="rp-combo-option" data-rp-status="修复中"><span class="rp-combo-dot is-doing"></span>修复中</button>
                <button type="button" class="rp-combo-option" data-rp-status="已修复"><span class="rp-combo-dot is-done"></span>已修复</button>
              </div>
            </div>
            <div class="rp-combo-hint">可直接输入，或点右侧箭头选择</div>
          </div>
          <div class="field"><label class="field-label">是否跟踪</label>
            <label class="rp-follow-control"><input type="checkbox" id="fu" ${row?.follow_up === true || row?.follow_up === 1 || row?.follow_up === '1' ? 'checked' : ''}><span>需要持续跟踪处理</span></label></div>
        </div>
        <div class="field"><label class="field-label">备注</label>
          <input class="input" id="rm" value="${esc(row?.remark || '')}" placeholder="有什么要补充的？直接在这里写"></div>
      </div>
      <div class="confirm-actions rp-form-actions">
        ${row ? '<button class="btn ghost rp-btn-delete" id="del">删除</button>' : ''}
        <button class="btn ghost" id="cancel">取消</button>
        <button class="btn primary" id="ok">保存</button>
      </div>`;
    const s = sheet({ title: isNew ? '新增维修记录' : '维修记录修改', body, wide: true });
    const $ = (id) => body.querySelector('#' + id);

    /* 状态组合框：输入框可直接键入；点右侧箭头展开固定三项，选中后回填。 */
    const combo = $('fx-combo');
    const menu = $('fx-menu');
    const toggle = $('fx-toggle');
    const closeCombo = () => {
      menu.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
      combo.classList.remove('is-open');
    };
    toggle.onclick = (event) => {
      event.stopPropagation();
      const willOpen = menu.hidden;
      menu.hidden = !willOpen;
      toggle.setAttribute('aria-expanded', String(willOpen));
      combo.classList.toggle('is-open', willOpen);
    };
    menu.querySelectorAll('[data-rp-status]').forEach((option) => {
      option.onclick = (event) => {
        event.stopPropagation();
        $('fx').value = option.dataset.rpStatus;
        closeCombo();
        $('fx').focus();
      };
    });
    body.addEventListener('click', (event) => {
      if (!combo.contains(event.target)) closeCombo();
    });
    $('fx').addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeCombo();
    });
    $('cancel').onclick = s.close;
    $('del')?.addEventListener('click', async () => {
      if (await confirmDialog('删除这条报修记录？')) {
        try { await api.del('/repairs/' + row.id); s.close(); toast('已删除'); await load(true); }
        catch (e) { toast(e.message, 'err'); }
      }
    });
    $('ok').onclick = async () => {
      const payload = {
        date: $('d').value || today,
        place: $('pl').value.trim(),
        item: $('it').value.trim(),
        fault: $('fl').value.trim(),
        urgency: $('u').value,
        status: $('fx').value.trim() || '待修复',
        reporter: $('rp').value.trim(),
        handler: $('hd').value.trim(),
        /* 维修不产生费用：界面已去掉费用栏，这里只沿用存量值，不改历史记录。 */
        cost: Number(row?.cost) || 0,
        follow_up: $('fu').checked,
        remark: $('rm').value.trim(),
      };
      if (!payload.fault) return toast('请填写故障描述', 'warn');
      /* 修好日期只加不清：
         以前 status 一旦不是 done 就把 fixed_at 抹成空串，等于把「这台投影仪
         10 月 3 号修过」这件事直接删掉。改成「改成已修好时补今天，其余情况保留原值」，
         历史不会被一次误操作抹掉。 */
      if (isRepairFixed({ status: payload.status }) && !row?.fixed_at) payload.fixed_at = today;
      const btn = $('ok'); btn.disabled = true; btn.textContent = '保存中…';
      try {
        if (isNew) await api.post('/repairs', payload);
        else await api.patch('/repairs/' + row.id, payload);
        s.close(); toast('已保存'); await load(true);
      } catch (e) {
        btn.disabled = false; btn.textContent = '保存';
        toast(e.message || '保存失败', 'err');
      }
    };
  }

  await load();
}
