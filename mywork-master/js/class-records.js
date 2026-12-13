import { api, classPickerAuto, esc, el, sheet, saving, confirmDialog, toast, download, normGrade, inferGrade, normClass, clsShort } from './core.js';
import { normalizeLessonSubject } from './lesson-subject.mjs';
import { cleanPeriodTime, getCanonicalPeriodNumber, resolveTimetablePeriods } from './timetable-periods.mjs';

/* 上课类型：预设 + 可手动输入。预设用来带默认课时费与支付状态；
   手动输入或自定义类型按「课时费 0 / 已支付」兜底。
   key 用中文名（datalist 候选值需要直接展示中文名），
   历史数据里的英文 key（normal / swap / ...）在 TYPE_LABEL_ENG 里做兼容。 */
const TYPES = [
  ['正常上课', '正常上课'],
  ['我代别人上课', '我代别人上课'],
  ['别人代我上课', '别人代我上课'],
  ['换课', '换课'],
  ['假期', '假期'],
  ['考试', '考试'],
  ['其他', '其他'],
];
const TYPE_LABEL = Object.fromEntries(TYPES);
/* 历史数据英文 key → 中文类型，列表渲染时优先查 TYPE_LABEL，回退这里。 */
const TYPE_LABEL_ENG = { normal: '正常上课', i_substitute: '我代别人上课', substituted_for_me: '别人代我上课', swap: '换课', holiday: '假期', exam: '考试', other: '其他' };
/* 上课类型 → 课时费 / 支付状态默认值。切换类型时自动带出，之后仍可手改。
   预设 key 同时接受中文名和历史英文 key。 */
const TYPE_DEFAULTS = {
  正常上课: { amount: 30, status: '学校支付' }, normal: { amount: 30, status: '学校支付' },
  我代别人上课: { amount: 40, status: '待支付' }, i_substitute: { amount: 40, status: '待支付' },
  别人代我上课: { amount: 40, status: '待支付' }, substituted_for_me: { amount: 40, status: '待支付' },
  换课: { amount: 0, status: '已支付' }, swap: { amount: 0, status: '已支付' },
  假期: { amount: 0, status: '已支付' }, holiday: { amount: 0, status: '已支付' },
  考试: { amount: 0, status: '已支付' }, exam: { amount: 0, status: '已支付' },
  其他: { amount: 0, status: '已支付' }, other: { amount: 0, status: '已支付' },
};
/* 按学科定价：自动登记时按课表里的学科取单价，没配的学科沿用「正常上课」的默认价。
   信息技术 30 元/节，特色课 50 元/节。 */
const SUBJECT_FEE = { 信息技术: 30, 特色课: 50 };
const feeForSubject = (subject) => {
  const name = normalizeLessonSubject(subject);
  return Object.hasOwn(SUBJECT_FEE, name) ? SUBJECT_FEE[name] : TYPE_DEFAULTS['正常上课'].amount;
};
/* 按课表自动登记时，上课人默认填本人 */
const DEFAULT_TEACHER = '邹龙';
/* 表单和筛选统一显示中文。写入时，四种历史类型沿用数据库原有的值。 */
const normalizeTypeKey = (value) => {
  const type = String(value || '').trim();
  return Object.hasOwn(TYPE_LABEL_ENG, type) ? TYPE_LABEL_ENG[type] : type;
};
const LEGACY_STORAGE_TYPE = new Map(
  ['normal', 'i_substitute', 'substituted_for_me', 'swap'].map((type) => [TYPE_LABEL_ENG[type], type]),
);
const classTypeForStorage = (value) => {
  const type = normalizeTypeKey(value) || '正常上课';
  return LEGACY_STORAGE_TYPE.get(type) ?? type;
};
const CUSTOM_TYPE_DEFAULTS = { amount: 0, status: '已支付' };
/* 「无需支付」已全局下线：历史数据里的旧值保留展示，但不再出现在下拉、
   也不会被新表单写入；空值/假期/考试统一走「已支付」表达「结清」语义。 */
const PAY_OPTIONS = ['学校支付', '待支付', '已支付', '未支付'];
const GRADE_OPTIONS = ['高一', '高二', '高三'];
const DEFAULT_PAGE_SIZE = 20;
const money = (v) => v === '' || v == null ? '' : Number(v).toLocaleString('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const parseMonth = (value) => {
  const m = String(value || '').match(/(20\d{2})[-/.年](\d{1,2})(?:[-/.月]|日)?/);
  if (!m) return '';
  const month = Number(m[2]);
  return month >= 1 && month <= 12 ? m[1] + '-' + String(month).padStart(2, '0') : '';
};
const escapeCsv = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';

const currentMonthKey = () => {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
};
export const monthShift = (key, delta) => {
  const parts = String(key || currentMonthKey()).split('-').map(Number);
  const d = new Date(parts[0], parts[1] - 1 + delta, 1);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
};
/* 「最近一年」快捷入口：过去 11 个月 + 本月 + 下一个月，前后箭头仍可翻到任意年月。 */
export const recentMonths = (base = currentMonthKey()) => {
  const out = [];
  for (let delta = -11; delta <= 1; delta++) out.push(monthShift(base, delta));
  return out;
};
const splitClassTime = (value) => {
  const text = String(value || '').trim();
  const dateMatch = text.match(/(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})(?:日)?/);
  const date = dateMatch
    ? dateMatch[1] + '-' + String(Number(dateMatch[2])).padStart(2, '0') + '-' + String(Number(dateMatch[3])).padStart(2, '0')
    : '';
  let rest = dateMatch ? text.replace(dateMatch[0], '').trim() : text;
  const periodMatch = rest.match(/(?:第\s*)?([^\s，,;；]+?)\s*节/);
  const timeMatch = rest.match(/\d{1,2}[:：]\d{2}\s*[-–—~至]\s*\d{1,2}[:：]\d{2}/);
  const period = periodMatch ? periodMatch[0].replace(/\s+/g, '') : '';
  const time = timeMatch ? timeMatch[0].replace(/：/g, ':').replace(/\s+/g, '') : '';
  if (periodMatch) rest = rest.replace(periodMatch[0], '').trim();
  if (timeMatch) rest = rest.replace(timeMatch[0], '').trim();
  return { date, period: period || (time ? rest : ''), time: time || (!period && !date ? rest : '') };
};
const joinClassTime = (date, period, time) => [date, period, time].map((v) => String(v || '').trim()).filter(Boolean).join(' ');
/* 历史记录把人员塞在 related_person JSON 里；新记录只写代课人，其余由独立字段承载。 */
const parseRelatedPeople = (value, classType) => {
  const raw = String(value || '').trim();
  if (!raw) return { substitute_person: '', original_teacher: '' };
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return {
      substitute_person: String(parsed.substitute_person || parsed.substitutePerson || ''),
      original_teacher: String(parsed.original_teacher || parsed.originalTeacher || ''),
      original_class: String(parsed.original_class || ''),
    };
  } catch {}
  if (classType === 'i_substitute') return { substitute_person: '', original_teacher: raw };
  if (classType === 'substituted_for_me') return { substitute_person: raw, original_teacher: '' };
  return { substitute_person: raw, original_teacher: '' };
};
const packRelatedPeople = (substitutePerson, originalTeacher = '', originalClass = '') => {
  const value = {
    substitute_person: String(substitutePerson || '').trim(),
    original_teacher: String(originalTeacher || '').trim(),
    original_class: String(originalClass || '').trim(),
  };
  return value.substitute_person || value.original_teacher || value.original_class ? JSON.stringify(value) : null;
};
const rowSubject = (row) => normalizeLessonSubject(row.subject);
const subjectGroup = (row) => rowSubject(row) || '未填写学科';
const ACTUAL_TYPES = new Set(['正常上课', '我代别人上课', '换课']);
const isNormal = (row) => normalizeTypeKey(row.class_type) === '正常上课';
const isAutomatic = (row) => isNormal(row) && String(row.remark || '').trim() === '自动登记';
const totalFee = (rows) => rows.reduce((total, row) => total + (Number(row.amount) || 0), 0);
const within = (date, plan) => date >= plan.start && date <= plan.end;
const isWithdrawn = (row, plans) => isAutomatic(row) && plans.some((plan) =>
  plan.withdraw && within(splitClassTime(row.class_time).date, plan));
const actualLessons = (rows, plans) => rows.filter((row) =>
  ACTUAL_TYPES.has(normalizeTypeKey(row.class_type)) && !isWithdrawn(row, plans));
const rowGrade = (row) => normGrade(row.grade) || inferGrade(row.class_name);
const rowClass = (row) => normClass(row.class_name, rowGrade(row));
const rowMonth = (row) => row.class_month || parseMonth(row.class_time);
const monthLabel = (key) => {
  const parts = String(key || '').split('-');
  return parts.length === 2 ? parts[0] + '年' + Number(parts[1]) + '月' : key;
};
const rowSortValue = (row) => {
  const m = String(row.class_time || '').match(/(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  const created = Date.parse(row.created_at || '');
  if (Number.isFinite(created)) return created;
  return Number(row.id) || 0;
};
const typeBadgeClass = (type) => {
  const chi = normalizeTypeKey(type);
  return ({ '正常上课': 'normal', normal: 'normal',
    '我代别人上课': 'i-substitute', i_substitute: 'i-substitute',
    '别人代我上课': 'substituted', substituted_for_me: 'substituted',
    '换课': 'swap', swap: 'swap',
    '假期': 'holiday', holiday: 'holiday',
    '考试': 'exam', exam: 'exam'
  })[chi] || 'other';
};
/* 一个状态一种颜色，扫一眼就知道哪些钱还没着落：绿色只留给真的已到账，
   学校代付、待付、没付分开标；「无需支付」是已下线的历史值，用最弱的灰；
   空值单独给虚线框，漏填的记录在表里要能一眼挑出来。 */
const statusClass = (status) => {
  if (status === '已支付') return 'paid';
  if (status === '学校支付') return 'school';
  if (status === '待支付') return 'pending';
  if (status === '未支付') return 'unpaid';
  if (status === '无需支付') return 'legacy';
  if (status === '未填写') return 'blank';
  return 'custom';
};
const clip = (value, max = 26) => {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, max) + '…' : text;
};
const labelOf = (type) => normalizeTypeKey(type) === '换课' ? '实际换课' : TYPE_LABEL[type] || TYPE_LABEL_ENG[type] || type || '未分类';

/* 表单与列表共用的列顺序 —— 改这里之前先确认「列表显示顺序跟表单一致」这条约定。 */
const COLUMNS = ['上课日期', '上课年级', '上课班级', '节次', '学科', '上课类型', '上课人', '代课人', '课时费（元）', '支付状态', '备注说明'];


export async function renderClassRecords(root) {
  let rows = [];
  let month = currentMonthKey();
  let page = 1;
  let pageSize = DEFAULT_PAGE_SIZE;
  let plans = [];
  let enrollment;

  root.innerHTML = `
    <section class="cr-page">
      <style>
        .cr-page{display:flex;flex-direction:column;gap:18px;min-width:0}
        .cr-page *{box-sizing:border-box}
        .cr-header{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap}
        .cr-heading{min-width:240px}
        .cr-eyebrow{font-size:12px;font-weight:700;letter-spacing:.08em;color:var(--primary,#4f46e5);margin-bottom:5px}
        .cr-title{font-size:23px;font-weight:750;line-height:1.35;color:var(--text,#1d2129)}
        .cr-subtitle{font-size:13px;color:var(--text-3,#86909c);margin-top:5px}
        .cr-header-actions{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
        .cr-month-nav{display:inline-flex;align-items:center;gap:4px;height:36px;padding:3px 5px;border:1px solid var(--line,#e5e6eb);border-radius:9px;background:var(--card,#fff)}
        .cr-month-btn{width:26px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--text-2,#4e5969);font:inherit;font-size:19px;line-height:1;cursor:pointer}
        .cr-month-btn:hover{background:var(--surface-2,#f5f6f8);color:var(--primary,#4f46e5)}
        .cr-month-label{min-width:92px;height:28px;padding:0 7px;border:0;border-radius:6px;background:transparent;color:var(--text,#1d2129);font:inherit;font-size:12.5px;font-weight:700;cursor:pointer;white-space:nowrap}
        .cr-month-label:hover{background:var(--surface-2,#f5f6f8)}
        .cr-month-hidden{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}
        .cr-month-quick{height:28px;max-width:104px;padding:0 4px;border:1px solid var(--line,#e5e6eb);border-radius:6px;background:var(--card,#fff);color:var(--text-2,#4e5969);font:inherit;font-size:11.5px;cursor:pointer}
        .cr-month-today{height:28px;padding:0 8px;border:0;border-radius:6px;background:var(--surface-2,#f5f6f8);color:var(--text-2,#4e5969);font:inherit;font-size:11.5px;font-weight:600;cursor:pointer;white-space:nowrap}
        .cr-month-today:hover{color:var(--primary,#4f46e5)}
        .cr-btn{border:1px solid var(--line,#e5e6eb);border-radius:9px;padding:9px 14px;min-height:36px;background:var(--card,#fff);color:var(--text-2,#4e5969);cursor:pointer;font:inherit;font-size:13px;font-weight:600;transition:background .15s,border-color .15s}
        .cr-btn:hover{border-color:var(--primary,#4f46e5);color:var(--primary,#4f46e5)}
        .cr-btn.primary{background:var(--primary,#4f46e5);border-color:var(--primary,#4f46e5);color:#fff;box-shadow:0 4px 12px color-mix(in srgb,var(--primary,#4f46e5) 20%,transparent)}
        .cr-btn.primary:hover{filter:brightness(.97);color:#fff}
        .cr-ov-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px}
        .cr-ov-title{font-size:18px;font-weight:750;color:var(--text,#1d2129)}
        .cr-ov-note{font-size:12px;color:var(--text-2,#4e5969)}
        .cr-ov-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
        .cr-ov-cell{box-sizing:border-box;display:grid;grid-template-rows:auto 1fr auto;gap:8px;min-width:0;min-height:150px;padding:16px 21px;border:0;border-radius:13px;background:#17366a;color:#fff;font:inherit;text-align:left}
        button.cr-ov-cell{cursor:pointer}
        button.cr-ov-cell:hover,button.cr-ov-cell[aria-pressed="true"]{background:#234781}
        button.cr-ov-cell[aria-pressed="true"]{box-shadow:inset 0 0 0 2px #93b8ff}
        button.cr-ov-cell:focus-visible{outline:3px solid #7faaff;outline-offset:2px}
        .cr-ov-label,.cr-ov-fee{color:#d7e7ff}
        .cr-ov-number{font-size:37px;line-height:1.15;letter-spacing:-.05em;font-weight:750;font-variant-numeric:tabular-nums}
        .cr-ov-number small{font-size:14px;letter-spacing:0;margin-left:5px}
        .cr-ov-fee{display:flex;justify-content:space-between;align-items:center;gap:5px;border-top:1px solid #46628f;padding-top:8px;font-size:12px;flex-wrap:wrap}
        .cr-ov-fee strong{font-size:16px;color:#fff}
        .cr-plan-entry{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 0;border-bottom:1px solid var(--line,#e5e6eb)}
        .cr-plan-field-wide{grid-column:1/-1}
        .cr-plan-entry-text{flex:1 1 215px;min-width:0;overflow-wrap:anywhere}
        .cr-plan-remark{margin:3px 0 0;color:var(--text-2,#4e5969);white-space:pre-wrap}
        .cr-plan-note{padding:9px 12px;border-radius:8px;background:var(--surface-2,#f2f6fa);color:var(--text-2,#4e5969);margin:12px 0}
        .cr-plan-review{display:flex;align-items:center;gap:8px;margin:12px 0}
        .cr-plan-review[hidden]{display:none}
        @media(max-width:720px){.cr-ov-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.cr-ov-cell{min-height:132px;padding:12px 14px}.cr-ov-cell:first-child{grid-column:1/-1}}
        .cr-records-section{display:flex;flex-direction:column;gap:12px;min-width:0}
        .cr-records-head{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;margin-bottom:0}
        .cr-records-head h3{margin:0;font-size:18px;font-weight:750;color:var(--text,#1d2129)}
        .cr-records-head p{margin:5px 0 0;font-size:12px;color:var(--text-3,#86909c)}
        .cr-record-count{font-size:12px;color:var(--text-3,#86909c);white-space:nowrap}
        .cr-records-side{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
        .cr-auto-switch{display:inline-flex;align-items:center;gap:8px;font-size:12px;color:var(--text-2,#4e5969);cursor:pointer;white-space:nowrap}
        .cr-auto-switch input{position:absolute;width:0;height:0;opacity:0}
        .cr-auto-switch i{position:relative;width:34px;height:19px;border-radius:10px;background:#dfe3ea;transition:background .15s}
        .cr-auto-switch i:after{content:"";position:absolute;top:2px;left:2px;width:15px;height:15px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(16,24,40,.2);transition:transform .15s}
        .cr-auto-switch input:checked + i{background:var(--primary,#4f46e5)}
        .cr-auto-switch input:checked + i:after{transform:translateX(15px)}
        .cr-auto-switch input:focus-visible + i{box-shadow:0 0 0 3px color-mix(in srgb,var(--primary,#4f46e5) 18%,transparent)}
        .cr-filter-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
        .cr-filter-bar select,.cr-search{height:38px;min-width:125px;padding:0 11px;border:1px solid var(--line,#e5e6eb);border-radius:9px;background:var(--card,#fff);color:var(--text-2,#4e5969);font:inherit;font-size:12px}
        .cr-search{display:flex;align-items:center;gap:9px;flex:1 1 285px;min-width:230px;max-width:460px;cursor:text}
        .cr-search:focus-within{border-color:var(--primary,#4f46e5);box-shadow:0 0 0 2px color-mix(in srgb,var(--primary,#4f46e5) 18%,transparent)}
        .cr-search-icon{position:relative;width:12px;height:12px;flex:none;border:1.5px solid currentColor;border-radius:50%;margin-right:2px}
        .cr-search-icon::after{content:"";position:absolute;width:5px;height:1.5px;background:currentColor;right:-4px;bottom:-2px;transform:rotate(45deg);border-radius:1px}
        .cr-search input{flex:1;min-width:0;height:100%;padding:0;border:0;outline:0;background:transparent;color:var(--text,#1d2129);font:inherit}
        .cr-search input::placeholder{color:var(--text-2,#4e5969);opacity:1}
        .cr-search input::-webkit-search-cancel-button{appearance:none}
        .cr-search-clear{display:grid;place-items:center;flex:none;width:24px;height:24px;padding:0;border:0;border-radius:6px;background:transparent;color:inherit;cursor:pointer;font:inherit;font-size:18px;line-height:1}
        .cr-search-clear:hover{background:var(--surface-2,#f5f6f8)}
        .cr-search-clear[hidden]{display:none}
        .cr-filter-reset{height:38px;padding:0 12px;border:1px solid var(--line,#e5e6eb);border-radius:9px;background:var(--card,#fff);color:var(--text-2,#4e5969);font:inherit;font-size:12px;cursor:pointer}
        .cr-table-wrap{width:100%;overflow:auto;border:1px solid var(--line,#e5e6eb);border-radius:12px;background:var(--card,#fff);box-shadow:var(--shadow-s,0 2px 8px rgba(31,35,41,.035));-webkit-overflow-scrolling:touch}
        .cr-table{width:100%;min-width:1424px;border-collapse:separate;border-spacing:0;font-size:12.5px}
        .cr-table th{height:43px;padding:10px 13px;background:var(--surface-2,#f5f6f8);border-bottom:1px solid var(--line,#e5e6eb);color:var(--text-2,#4e5969);font-weight:700;text-align:left;white-space:nowrap}
        .cr-table td{height:58px;padding:9px 13px;border-bottom:1px solid var(--line,#eef0f3);color:var(--text-2,#4e5969);vertical-align:middle}
        .cr-table th:first-child,.cr-table .cr-no{text-align:center}
        .cr-table .cr-no{width:44px;padding-left:0;padding-right:0;color:var(--text-3,#86909c);font-variant-numeric:tabular-nums}
        .cr-table tbody tr:last-child td{border-bottom:0}
        .cr-table tbody tr:hover td{background:color-mix(in srgb,var(--primary,#4f46e5) 3%,var(--card,#fff))}
        .cr-type-badge{display:inline-flex;align-items:center;padding:3px 7px;border-radius:6px;font-size:10px;font-weight:650;white-space:nowrap}
        .cr-type-badge.normal{color:#12835b;background:#e8f7f0}
        .cr-type-badge.i-substitute{color:#286fc5;background:#eaf3ff}
        .cr-type-badge.substituted{color:#7650c9;background:#f1ebff}
        .cr-type-badge.swap{color:#a86a12;background:#fff4df}
        .cr-type-badge.holiday{color:#b15a00;background:#fff1e3}
        .cr-type-badge.exam{color:#6a1fb5;background:#f1e6ff}
        .cr-type-badge.other{color:var(--text-2,#4e5969);background:var(--surface-2,#f5f6f8)}
        .cr-status{display:inline-flex;align-items:center;max-width:135px;padding:5px 9px;border-radius:7px;font-size:11px;font-weight:650;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .cr-status.paid{color:#12835b;background:#e8f7f0}
        .cr-status.school{color:#286fc5;background:#eaf3ff}
        .cr-status.pending{color:#b7791f;background:#fff4df}
        .cr-status.unpaid{color:#c23b3b;background:#fdeaea}
        .cr-status.custom{color:#5b55a5;background:#f0efff}
        .cr-status.legacy{color:var(--text-2,#4e5969);background:var(--surface-2,#f5f6f8)}
        .cr-status.blank{color:#86909c;background:none;border:1px dashed var(--line,#d3d6db);padding:4px 8px}
        .cr-row-actions{display:flex;align-items:center;gap:10px;white-space:nowrap}
        .cr-row-action{padding:0;border:0;background:none;color:var(--primary,#4f46e5);font:inherit;font-size:11.5px;cursor:pointer}
        .cr-row-action:hover{text-decoration:underline}
        .cr-row-action.danger{color:#d84a4a}
        .cr-empty-state{display:flex;min-height:150px;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:24px;border:1px dashed var(--line,#e5e6eb);border-radius:13px;background:var(--card,#fff);color:var(--text-3,#86909c);text-align:center;font-size:13px}
        .cr-empty-state b{color:var(--text-2,#4e5969);font-size:14px}
        .cr-empty-icon{width:38px;height:38px;border-radius:12px;display:grid;place-items:center;background:var(--surface-2,#f5f6f8);color:var(--primary,#4f46e5);font-size:19px}
        .cr-pagination{display:flex;align-items:center;justify-content:space-between;gap:12px;color:var(--text-3,#86909c);font-size:12px}
        .cr-pagination-tools{display:flex;align-items:center;gap:8px}
        .cr-pagination select,.cr-page-btn{height:32px;padding:0 9px;border:1px solid var(--line,#e5e6eb);border-radius:8px;background:var(--card,#fff);color:var(--text-2,#4e5969);font:inherit;font-size:12px}
        .cr-page-btn{min-width:32px;cursor:pointer}
        .cr-page-btn:disabled{opacity:.4;cursor:not-allowed}
        .cr-page-number{display:inline-grid;min-height:28px;padding:0 8px;place-items:center;border-radius:7px;background:var(--primary,#4f46e5);color:#fff;font-weight:700;white-space:nowrap;font-variant-numeric:tabular-nums}
        .cr-editor{padding:18px 22px 22px}
        .cr-form-foot{display:flex;justify-content:flex-end;gap:10px;margin-top:20px;padding-top:14px;border-top:1px solid var(--line,#e5e6eb)}
        .cr-form-foot .cr-btn{min-width:112px}
        .sheet-mask.cr-record-drawer-mask{align-items:center;justify-content:center;padding:24px}
        .sheet-mask.cr-record-drawer-mask .sheet{width:min(720px,100%);max-width:720px;height:auto;max-height:calc(100dvh - 48px);border-radius:18px}
        .sheet-mask.cr-record-drawer-mask .sheet-head{min-height:66px;padding:18px 22px 14px;border-bottom:1px solid var(--line,#e5e6eb)}
        .sheet-mask.cr-record-drawer-mask .sheet-title{font-size:19px;font-weight:750}
        .sheet-mask.cr-record-drawer-mask .sheet-body{flex:1;min-height:0;padding:0;overflow:auto}
        .cr-form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
        .cr-field{min-width:0}.cr-field label{display:block;font-size:13px;color:var(--text-2,#4e5969);margin-bottom:6px}
        .cr-field input,.cr-field select,.cr-field textarea{box-sizing:border-box;width:100%;min-height:40px;border:1px solid var(--line,#e5e6eb);border-radius:9px;padding:9px 11px;background:var(--card,#fff);color:var(--text,#1d2129);font:inherit}
        .cr-field textarea{min-height:96px;resize:vertical}.cr-required{color:var(--red,#f53f3f)}
        .cr-viewer-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1px;background:var(--line,#e5e6eb);border:1px solid var(--line,#e5e6eb);border-radius:11px;overflow:hidden}
        .cr-viewer-item{display:flex;flex-direction:column;gap:5px;min-width:0;padding:11px 13px;background:var(--card,#fff)}
        .cr-viewer-item span{font-size:11.5px;color:var(--text-3,#86909c);font-weight:600}
        .cr-viewer-item strong{font-size:13px;color:var(--text,#1d2129);font-weight:650;word-break:break-all}
        .cr-viewer-item.full{grid-column:1/-1}
        @media(max-width:1100px){.cr-filter-bar select{min-width:115px}}
        @media(max-width:720px){
          .cr-page{gap:14px}.cr-header{align-items:flex-start}.cr-title{font-size:22px}
          .cr-month-quick,.cr-month-today{display:none}
          .cr-records-head{align-items:flex-start;flex-wrap:wrap}.cr-filter-bar{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
          .cr-filter-bar select{width:100%;min-width:0}.cr-search{grid-column:1/-1;width:100%;min-width:0;max-width:none}
          .cr-filter-reset{grid-column:1/-1}.cr-pagination{align-items:flex-start;flex-direction:column}
          .sheet-mask.cr-record-drawer-mask{padding:12px}
          .cr-editor{padding:15px 15px 18px}.cr-editor .cr-form-grid,.cr-viewer-grid{grid-template-columns:1fr;gap:12px}
        }
      </style>

      <div class="cr-header">
        <div class="cr-heading">
          <div class="cr-title">上课记录</div>
          <div class="cr-subtitle">按月查看实际授课明细和正常课时费</div>
        </div>
        <div class="cr-header-actions">
          <div class="cr-month-nav" role="group" aria-label="切换统计月份">
            <button class="cr-month-btn" id="cr-month-prev" type="button" aria-label="上一个月">‹</button>
            <button class="cr-month-label" id="cr-month-pick" type="button"></button>
            <input class="cr-month-hidden" id="cr-month-input" type="month" aria-label="选择月份">
            <button class="cr-month-btn" id="cr-month-next" type="button" aria-label="下一个月">›</button>
            <select class="cr-month-quick" id="cr-month-quick" aria-label="最近一年"></select>
            <button class="cr-month-today" id="cr-month-today" type="button">回到本月</button>
          </div>
          <button class="cr-btn" id="cr-export">导出该月统计</button>
          <button class="cr-btn primary" id="cr-add">＋ 新增上课记录</button>
        </div>
      </div>

      <section class="cr-ov" aria-labelledby="cr-ov-title">
        <div class="cr-ov-head">
          <div class="cr-ov-title" id="cr-ov-title">本月上课总览</div>
          <span class="cr-ov-note">学科统计仅计入正常上课</span>
        </div>
        <div class="cr-ov-grid" id="cr-ov-cards"></div>
      </section>

      <section class="cr-records-section">
        <div class="cr-records-head">
          <div><h3>我的上课记录</h3><p>明细包含本人实际上的正常课、代课和换课。</p></div>
          <div class="cr-records-side">
            <label class="cr-auto-switch" title="每节课下课后按课表自动补一条「正常上课」记录，代课、换课自己改"><input type="checkbox" id="cr-auto-toggle"><i></i><span>按课表自动登记</span></label>
            <button class="cr-btn" id="cr-suspensions" type="button">停课安排</button>
            <span class="cr-record-count" id="cr-record-count">共 0 条记录</span>
          </div>
        </div>
        <div class="cr-filter-bar">
          <div class="cr-search" role="search" aria-label="上课记录">
            <label class="cr-search-icon" for="cr-search" aria-hidden="true"></label>
            <input id="cr-search" type="search" aria-label="搜索上课记录" placeholder="搜索学科、班级或老师">
            <button class="cr-search-clear" id="cr-search-clear" type="button" aria-label="清空搜索" hidden>×</button>
          </div>
          <select id="cr-filter-date" aria-label="按上课日期筛选"><option value="">全部日期</option></select>
          <select id="cr-filter-subject" aria-label="按学科筛选"><option value="">全部学科</option></select>
          <select id="cr-filter-grade" aria-label="按年级筛选"><option value="">全部年级</option></select>
          <select id="cr-filter-class" aria-label="按班级筛选"><option value="">全部班级</option></select>
          <select id="cr-filter-type" aria-label="按上课类型筛选">
            <option value="">全部上课类型</option>
            ${TYPES.filter(([v]) => ACTUAL_TYPES.has(v)).map(([v]) => '<option value="' + esc(v) + '">' + esc(labelOf(v)) + '</option>').join('')}
          </select>
          <button class="cr-filter-reset" id="cr-filter-reset" type="button">重置筛选</button>
        </div>
        <div class="cr-table-wrap">
          <table class="cr-table" id="cr-record-table">
            <thead><tr><th>序号</th><th>上课日期</th><th>上课年级</th><th>上课班级</th><th>节次</th><th>学科</th><th>上课类型</th><th>上课人</th><th>代课人</th><th>课时费（元）</th><th>支付状态</th><th>备注说明</th><th>操作</th></tr></thead>
            <tbody id="cr-record-tbody"><tr><td colspan="13"><div class="cr-empty-state">正在加载上课记录…</div></td></tr></tbody>
          </table>
        </div>
        <div class="cr-pagination">
          <span id="cr-page-info">共 0 条记录</span>
          <div class="cr-pagination-tools">
            <select id="cr-page-size" aria-label="每页显示条数"><option value="10">10 条/页</option><option value="${DEFAULT_PAGE_SIZE}" selected>${DEFAULT_PAGE_SIZE} 条/页</option><option value="50">50 条/页</option></select>
            <button class="cr-page-btn" id="cr-page-prev" type="button" aria-label="上一页">‹</button>
            <span class="cr-page-number" id="cr-page-number" aria-live="polite">第 0 / 0 页</span>
            <button class="cr-page-btn" id="cr-page-next" type="button" aria-label="下一页">›</button>
          </div>
        </div>
      </section>
    </section>`;

  const q = (s) => root.querySelector(s);
  const quick = q('#cr-month-quick');
  const search = q('#cr-search');
  const clearSearch = q('#cr-search-clear');
  quick.innerHTML = '<option value="">最近一年…</option>' + recentMonths().map((m) => '<option value="' + m + '">' + monthLabel(m) + '</option>').join('');

  const load = async () => {
    try {
      const result = await api.get('/class_records');
      rows = Array.isArray(result) ? result : [];
      paint();
      return true;
    } catch (error) {
      toast(error.message || '上课记录加载失败', 'err');
      paint();
      return false;
    }
  };

  const setMonth = (next) => {
    if (!parseMonth(next)) return;
    month = next;
    page = 1;
    paint();
  };

  const AUTO_ON_KEY = 'wb_cr_auto_on';
  const AUTO_IGNORE_KEY = 'wb_cr_auto_ignore';
  const autoOn = () => localStorage.getItem(AUTO_ON_KEY) !== '0';
  const readJson = (value, fallback) => {
    if (value && typeof value === 'object') return value;
    try { return JSON.parse(value || '') ?? fallback; } catch { return fallback; }
  };
  const readPlans = (me) => {
    const value = readJson(me?.settings, {}).classRecordSuspensions;
    return Array.isArray(value) ? value.filter((plan) => plan?.id && plan.start && plan.end) : [];
  };
  const lockAuto = (run) => globalThis.navigator?.locks
    ? navigator.locks.request('wb-class-records-auto', run)
    : run();
  const autoKey = (date, cls, subject, period = '') => [
    date, String(cls || '').replace(/\s+/g, ''),
    normalizeLessonSubject(String(subject || '').replace(/\s+/g, '')), String(period || '').replace(/\D/g, ''),
  ].join('|');
  const rowKeys = (row) => {
    const time = splitClassTime(row.class_time);
    return autoKey(time.date, rowClass(row) || row.class_name, row.subject, time.period);
  };
  const ignoreKeys = () => {
    const value = readJson(localStorage.getItem(AUTO_IGNORE_KEY), []);
    return new Set((Array.isArray(value) ? value : []).map((key) => autoKey(...String(key).split('|'))));
  };
  const rememberIgnore = (row) => {
    const keys = ignoreKeys();
    keys.add(rowKeys(row));
    localStorage.setItem(AUTO_IGNORE_KEY, JSON.stringify([...keys].slice(-800)));
  };
  const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

  const performEnrollment = async () => {
    if (!autoOn()) return 0;
    const [periods, courses, me, currentRows] = await Promise.all([
      api.get('/periods'), api.get('/courses'), api.get('/me'), api.get('/class_records'),
    ]);
    plans = readPlans(me);
    rows = Array.isArray(currentRows) ? currentRows : [];
    const list = (Array.isArray(courses) ? courses : []).filter((course) =>
      course && course.weekday !== '' && course.weekday != null && Number.isFinite(Number(course.weekday))
      && !rowSubject(course).includes('午休'));
    const preference = readJson(localStorage.getItem('wb_timetable_view_v1'), {});
    const scheduleType = preference.type === '冬令时课表' ? '冬令时课表' : '夏令时课表';
    const timetable = readJson(readJson(me?.settings, {}).timetable, {});
    const periodTimes = readJson(timetable.periodTimes, {});
    const periodOptions = { periodTimes, scheduleType };
    const schedulePeriods = resolveTimetablePeriods({
      ...periodOptions, periodDefinitions: readJson(timetable.periodDefinitions, {}), periods, courses: list,
    });
    const now = new Date();
    const today = ymd(now);
    const exists = new Set(rows.map(rowKeys));
    const ignored = ignoreKeys();
    /* 手动登记优先：只要这一天这一班的这一节已经有记录（不管是手动加的、
       还是别的入口加的），自动登记就跳过，绝不重复补。
       手动记录可能没写节次、班级也可能只写「1班」，所以两种写法都收进来。 */
    const slotKey = (date, cls, period) => [date, String(cls || '').replace(/\s+/g, ''), String(period || '').replace(/\D/g, '')].join('|');
    const takenSlots = new Set();
    const takenDays = new Set();
    rows.forEach((row) => {
      const time = splitClassTime(row.class_time);
      if (!time.date) return;
      const name = String(rowClass(row) || row.class_name || '').trim();
      if (!name) return;
      [name, name.replace(/^高[一二三]/, '')].forEach((variant) => {
        if (time.period) takenSlots.add(slotKey(time.date, variant, time.period));
        else takenDays.add(slotKey(time.date, variant, ''));
      });
    });
    let added = 0;
    let failed = 0;
    for (let day = new Date(now.getFullYear(), now.getMonth(), 1); day <= now; day.setDate(day.getDate() + 1)) {
      const date = ymd(day);
      if (plans.some((plan) => within(date, plan))) continue;
      for (const course of list) {
        if (!autoOn()) break;
        if (Number(course.weekday) % 7 !== day.getDay()) continue;
        if ((course.start_date && date < String(course.start_date).slice(0, 10))
          || (course.end_date && date > String(course.end_date).slice(0, 10))) continue;
        const periodNo = getCanonicalPeriodNumber(course, periodOptions);
        const period = schedulePeriods.find((item) => Number(item.period_no) === periodNo);
        if (String(period?.name || '').includes('午休')) continue;
        if (date === today) {
          const end = cleanPeriodTime(periodTimes[scheduleType]?.[String(periodNo)]?.end_time)
            || cleanPeriodTime(course.end_time) || cleanPeriodTime(period?.end_time);
          if (!end || end > now.toTimeString().slice(0, 5)) continue;
        }
        const cls = rowClass(course) || String(course.class_name || '').trim();
        const grade = rowGrade(course);
        if (!cls || !grade) continue;
        const key = autoKey(date, cls, course.subject, periodNo);
        const legacy = autoKey(date, cls, course.subject);
        const oldKey = autoKey(date, cls.replace(/^高[一二三]/, ''), course.subject);
        const nameVariants = [cls, cls.replace(/^高[一二三]/, '')];
        /* 这一节已经有人记过（手动优先）→ 不补 */
        const busy = periodNo
          ? nameVariants.some((name) => takenSlots.has(slotKey(date, name, periodNo)))
          : nameVariants.some((name) => takenDays.has(slotKey(date, name, '')));
        if (busy) continue;
        if (exists.has(key) || exists.has(legacy) || ignored.has(key) || ignored.has(legacy) || ignored.has(oldKey)) continue;
        try {
          await api.post('/class_records', {
            class_type: classTypeForStorage('正常上课'), subject: rowSubject(course) || null,
            class_name: cls, grade, teacher: DEFAULT_TEACHER,
            class_time: date + (periodNo ? ' 第' + periodNo + '节' : ''), related_person: null,
            amount: feeForSubject(course.subject), pay_time: null, pay_status: TYPE_DEFAULTS['正常上课'].status,
            remark: '自动登记', class_month: parseMonth(date),
          });
          exists.add(key);
          added++;
        } catch {
          failed++;
        }
      }
    }
    if (added) {
      await load();
      toast('已按课表补登 ' + added + ' 条上课记录');
    } else {
      paint();
    }
    if (failed) toast(failed + ' 条课表记录暂未保存，下次进入时重试', 'warn');
    return added;
  };
  const autoEnroll = () => {
    if (!enrollment) enrollment = lockAuto(performEnrollment).finally(() => { enrollment = null; });
    return enrollment;
  };
  /* 一次性补齐：早先「按课表自动登记」没写上课人，把这些空的上课人补成本人。
     只动「备注是自动登记、上课人为空」的记录，代课 / 换课这类手动记录不碰。
     本机标记只跑一次；有失败就不打标记，下次进来再试。 */
  const TEACHER_FIXED_KEY = 'wb_cr_teacher_fixed_v1';
  const backfillTeacher = async () => {
    if (localStorage.getItem(TEACHER_FIXED_KEY) === '1') return 0;
    const list = rows.filter((row) => !String(row.teacher || '').trim()
      && String(row.remark || '').includes('自动登记'));
    let fixed = 0;
    let allOk = true;
    for (const row of list) {
      try {
        await api.patch('/class_records/' + row.id, { teacher: DEFAULT_TEACHER });
        fixed += 1;
      } catch {
        allOk = false;
      }
    }
    if (allOk) localStorage.setItem(TEACHER_FIXED_KEY, '1');
    return fixed;
  };
  const savePlans = (update) => lockAuto(async () => {
    const latest = readPlans(await api.get('/me'));
    const next = update(latest);
    await api.patch('/me', { settings: { classRecordSuspensions: next } });
    plans = next;
    paint();
  });

  const openSuspensions = () => {
    const form = el(`<div class="cr-editor">
      <p class="cr-plan-note">停课期间跳过课表自动登记，结束后按课表恢复。临时补课可以手动新增。</p>
      <div class="cr-form-grid">
        <div class="cr-field"><label for="cr-plan-start">开始日期</label><input id="cr-plan-start" type="date" value="${ymd(new Date())}"></div>
        <div class="cr-field"><label for="cr-plan-end">结束日期</label><input id="cr-plan-end" type="date" value="${ymd(new Date())}"></div>
        <div class="cr-field cr-plan-field-wide">
          <label for="cr-plan-reason">停课原因</label>
          <input id="cr-plan-reason" list="cr-plan-reasons" value="学校放假" placeholder="输入或选择停课原因" required>
          <datalist id="cr-plan-reasons"><option value="学校放假"></option><option value="月假"></option><option value="公假"></option><option value="其他停课"></option></datalist>
        </div>
        <div class="cr-field cr-plan-field-wide">
          <label for="cr-plan-remark">备注（选填）</label>
          <textarea id="cr-plan-remark" rows="2" placeholder="补充停课说明"></textarea>
        </div>
      </div>
      <p class="cr-plan-note" id="cr-plan-impact" aria-live="polite"></p>
      <label class="cr-plan-review" id="cr-plan-review" hidden><input type="checkbox" id="cr-plan-withdraw">同时撤销这段日期内的自动登记</label>
      <strong>已设停课日期</strong><div id="cr-plan-list"></div>
      <div class="cr-form-foot"><button class="cr-btn" id="cr-plan-close" type="button">关闭</button><button class="cr-btn primary" id="cr-plan-save" type="button">保存停课安排</button></div>
    </div>`);
    const sh = sheet({ title: '停课安排', body: form, cls: 'cr-record-drawer' });
    sh.wrap.classList.add('cr-record-drawer-mask');
    const find = (selector) => form.querySelector(selector);
    const start = find('#cr-plan-start');
    const end = find('#cr-plan-end');
    const withdraw = find('#cr-plan-withdraw');
    const valid = () => start.value && end.value && start.value <= end.value;
    const updateImpact = () => {
      const dates = { start: start.value, end: end.value };
      end.min = start.value;
      const count = valid() ? rows.filter((row) => isAutomatic(row) && !isWithdrawn(row, plans)
        && within(splitClassTime(row.class_time).date, dates)).length : 0;
      find('#cr-plan-review').hidden = count === 0;
      if (!count) withdraw.checked = false;
      find('#cr-plan-impact').textContent = !valid() ? '请选择有效日期，结束日期不能早于开始日期。'
        : count ? '这段日期已有 ' + count + ' 条自动登记。核对后可一并撤销。' : '这段日期没有待处理的自动登记。';
    };
    const paintPlans = () => {
      const list = find('#cr-plan-list');
      list.innerHTML = plans.map((plan) => {
        const summary = plan.reason + ' · ' + plan.start + (plan.end === plan.start ? '' : ' 至 ' + plan.end)
          + (plan.withdraw ? ' · 已撤销自动登记' : '');
        const remark = String(plan.remark ?? '').trim();
        return '<div class="cr-plan-entry"><div class="cr-plan-entry-text"><span>' + esc(summary) + '</span>'
          + (remark ? '<p class="cr-plan-remark">备注：' + esc(remark) + '</p>' : '')
          + '</div><button class="cr-btn" type="button" data-cancel-plan="' + esc(plan.id) + '">取消安排</button></div>';
      }).join('')
        || '<p class="cr-plan-note">暂无停课安排。</p>';
      list.querySelectorAll('[data-cancel-plan]').forEach((button) => saving(button, async () => {
        await savePlans((current) => current.filter((plan) => plan.id !== button.dataset.cancelPlan));
        paintPlans();
        updateImpact();
        toast('已取消停课安排');
      }));
    };
    start.oninput = end.oninput = () => { withdraw.checked = false; updateImpact(); };
    find('#cr-plan-close').onclick = () => sh.close();
    saving(find('#cr-plan-save'), async () => {
      if (!valid()) throw new Error('请选择有效的停课日期');
      const reasonInput = find('#cr-plan-reason');
      const reason = reasonInput.value.trim();
      if (!reason) {
        reasonInput.focus();
        throw new Error('请输入停课原因');
      }
      const plan = {
        id: globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2),
        start: start.value, end: end.value, reason,
        remark: find('#cr-plan-remark').value.trim(),
        withdraw: withdraw.checked,
      };
      await savePlans((current) => [...current, plan]);
      sh.close();
      toast('已保存停课安排');
    });
    updateImpact();
    paintPlans();
    if (enrollment) enrollment.then(() => {
      if (form.isConnected) { updateImpact(); paintPlans(); }
    }).catch(() => {});
  };

  const paint = () => {
    const actual = actualLessons(rows, plans);
    const monthRows = actual.filter((r) => rowMonth(r) === month);
    const normal = monthRows.filter(isNormal);
    q('#cr-ov-title').textContent = month === currentMonthKey() ? '本月上课总览' : monthLabel(month) + '上课总览';
    q('#cr-suspensions').textContent = plans.length ? '停课安排 · ' + plans.length + ' 项' : '停课安排';
    q('#cr-month-pick').textContent = monthLabel(month);
    q('#cr-month-input').value = month;
    quick.value = recentMonths().includes(month) ? month : '';
    q('#cr-export').textContent = '导出' + monthLabel(month) + '统计';

    const updateOptions = (selector, label, values) => {
      const select = q(selector);
      const current = select.value;
      select.innerHTML = '<option value="">' + esc(label) + '</option>' + values.map((value) => '<option value="' + esc(value) + '">' + esc(value) + '</option>').join('');
      if (values.includes(current)) select.value = current;
    };
    const distinct = (values) => [...new Set(values.filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'zh-Hans-CN', { numeric: true }));
    const dates = [...new Set(monthRows.map((row) => splitClassTime(row.class_time).date).filter(Boolean))]
      .sort((a, b) => b.localeCompare(a));
    updateOptions('#cr-filter-date', '全部日期', dates);
    updateOptions('#cr-filter-subject', '全部学科', distinct([...actual.map(subjectGroup), '信息技术', '特色课']));
    const grades = distinct(actual.map(rowGrade));
    updateOptions('#cr-filter-grade', '全部年级', [...GRADE_OPTIONS.filter(g => grades.includes(g)),
      ...grades.filter(g => !GRADE_OPTIONS.includes(g))]);
    const grade = q('#cr-filter-grade').value;
    const gradeRows = grade ? actual.filter(row => rowGrade(row) === grade) : actual;
    updateOptions('#cr-filter-class', '全部班级', distinct(gradeRows.map(rowClass)));

    const date = q('#cr-filter-date').value;
    const subject = q('#cr-filter-subject').value;
    const className = q('#cr-filter-class').value;
    const type = q('#cr-filter-type').value;
    const keyword = search.value.trim().toLowerCase();
    clearSearch.hidden = !search.value;
    const filtered = monthRows.filter((r) => {
      if (date && splitClassTime(r.class_time).date !== date) return false;
      if (subject && subjectGroup(r) !== subject) return false;
      if (grade && rowGrade(r) !== grade) return false;
      if (className && rowClass(r) !== className) return false;
      if (type && normalizeTypeKey(r.class_type) !== normalizeTypeKey(type)) return false;
      if (keyword) {
        const people = parseRelatedPeople(r.related_person, r.class_type);
        const haystack = [rowSubject(r), r.grade, r.class_name, r.class_time, r.teacher, people.original_teacher, people.substitute_person, r.pay_status, r.remark].join(' ').toLowerCase();
        if (!haystack.includes(keyword)) return false;
      }
      return true;
    }).sort((a, b) => rowSortValue(b) - rowSortValue(a));

    const card = (name, list) => '<span class="cr-ov-label">' + esc(name)
      + '</span><strong class="cr-ov-number">' + list.length + '<small>节</small></strong>'
      + '<span class="cr-ov-fee"><span>课时费合计</span><strong>¥' + money(totalFee(list)) + '</strong></span>';
    const subjectNames = [...new Set(['信息技术', '特色课', ...distinct(normal.map(subjectGroup))])];
    q('#cr-ov-cards').innerHTML = '<div class="cr-ov-cell">' + card('正常上课', normal) + '</div>'
      + subjectNames.map((name) => '<button type="button" class="cr-ov-cell" data-ov-subject="' + esc(name)
        + '" aria-pressed="' + (subject === name) + '">' + card(name, normal.filter((row) => subjectGroup(row) === name)) + '</button>').join('');

    const pageCount = Math.ceil(filtered.length / pageSize);
    page = Math.max(1, Math.min(page, pageCount));
    const visible = filtered.slice((page - 1) * pageSize, page * pageSize);
    q('#cr-record-count').textContent = '共 ' + filtered.length + ' 条记录';
    q('#cr-page-info').textContent = filtered.length ? monthLabel(month) + '共 ' + filtered.length + ' 条记录' : '暂无记录';
    q('#cr-page-number').textContent = '第 ' + (pageCount ? page : 0) + ' / ' + pageCount + ' 页';
    q('#cr-page-prev').disabled = page <= 1;
    q('#cr-page-next').disabled = page >= pageCount;

    const body = q('#cr-record-tbody');
    if (!filtered.length) {
      const message = rows.length ? monthLabel(month) + '没有符合条件的记录' : '还没有上课记录';
      const hint = rows.length ? '可以切换月份查看其它记录，或重置筛选条件。' : '点击右上角「新增上课记录」，开始登记授课、代课和换课情况。';
      body.innerHTML = '<tr><td colspan="13"><div class="cr-empty-state"><div class="cr-empty-icon">＋</div><b>' + message + '</b><span>' + hint + '</span></div></td></tr>';
      return;
    }

    /* 序号按当前筛选后的整月列表连续排：第 2 页从 11 开始，不重新数，
       这样「第 14 条」在哪个页都是同一条记录。 */
    body.innerHTML = visible.map((r, i) => {
      const no = (page - 1) * pageSize + i + 1;
      const typeLabel = labelOf(r.class_type);
      const people = parseRelatedPeople(r.related_person, r.class_type);
      const classTime = splitClassTime(r.class_time);
        const status = r.pay_status || '未填写';
      const amount = r.amount == null || r.amount === '' ? '' : money(r.amount);
      const remark = String(r.remark || '');
      /* 空值就留白：表格里一排「—」比空着更乱，用户明确要求不要占位符。 */
      return '<tr>' +
        '<td class="cr-no">' + no + '</td>' +
        '<td>' + esc(classTime.date || '') + '</td>' +
        '<td>' + esc(normGrade(r.grade) || inferGrade(r.class_name) || '') + '</td>' +
        '<td>' + esc(clsShort(r.grade, r.class_name) || '') + '</td>' +
        '<td>' + esc(classTime.period || '') + '</td>' +
        '<td>' + esc(rowSubject(r) || '') + '</td>' +
        '<td><span class="cr-type-badge ' + typeBadgeClass(r.class_type) + '">' + esc(typeLabel) + '</span></td>' +
        '<td>' + esc(r.teacher || people.original_teacher || '') + '</td>' +
        '<td>' + esc(people.substitute_person || '') + '</td>' +
        '<td>' + esc(amount) + '</td>' +
        '<td><span class="cr-status ' + statusClass(status) + '" title="' + esc(status) + '">' + esc(status) + '</span></td>' +
        '<td title="' + esc(remark) + '">' + esc(clip(remark) || '') + '</td>' +
        '<td><div class="cr-row-actions"><button class="cr-row-action" data-view="' + esc(r.id) + '">查看</button><button class="cr-row-action" data-edit="' + esc(r.id) + '">编辑</button><button class="cr-row-action danger" data-delete="' + esc(r.id) + '">删除</button></div></td>' +
      '</tr>';
    }).join('');

    body.querySelectorAll('[data-view]').forEach((b) => { b.onclick = () => openViewer(rows.find((r) => String(r.id) === b.dataset.view)); });
    body.querySelectorAll('[data-edit]').forEach((b) => { b.onclick = () => openEditor(rows.find((r) => String(r.id) === b.dataset.edit)); });
    body.querySelectorAll('[data-delete]').forEach((b) => { b.onclick = () => removeRow(b.dataset.delete); });
  };

  /* 查看：只读详情页，和编辑表单是两个独立页面。 */
  const openViewer = (row) => {
    if (!row) return;
    const classTime = splitClassTime(row.class_time);
    const people = parseRelatedPeople(row.related_person, row.class_type);
    const fields = [
      ['上课日期', classTime.date],
      ['上课年级', normGrade(row.grade) || inferGrade(row.class_name)],
      ['上课班级', clsShort(row.grade, row.class_name)],
      ['节次', classTime.period],
      ['学科', rowSubject(row)],
      ['上课类型', labelOf(row.class_type)],
      ['上课人', row.teacher || people.original_teacher],
      ['代课人', people.substitute_person],
      ['课时费（元）', row.amount == null || row.amount === '' ? '' : money(row.amount)],
      ['支付状态', row.pay_status],
      ['备注说明', row.remark, 'full'],
    ];
    const form = el('<div class="cr-editor cr-viewer"><div class="cr-viewer-grid">' +
      fields.map(([label, value, span]) => '<div class="cr-viewer-item' + (span ? ' ' + span : '') + '"><span>' + esc(label) + '</span><strong>' + esc(value || '') + '</strong></div>').join('') +
      '</div><div class="cr-form-foot"><button class="cr-btn primary" id="cr-view-close" type="button">关闭</button></div></div>');
    const sh = sheet({ title: '查看上课记录', body: form, cls: 'cr-record-drawer' });
    sh.wrap.classList.add('cr-record-drawer-mask');
    form.querySelector('#cr-view-close').onclick = () => sh.close();
  };

  const openEditor = (row = null) => {
    const editing = !!row;
    const initialType = normalizeTypeKey(row?.class_type) || '正常上课';
    const initialTime = splitClassTime(row?.class_time);
    const initialPeople = parseRelatedPeople(row?.related_person, initialType);
    const form = el(`<div class="cr-editor">
      <div class="cr-form-grid">
        <div class="cr-field"><label>上课日期 <span class="cr-required">*</span></label><input id="cr-date" type="date" value="${esc(initialTime.date)}"></div>
        <div class="cr-field"><label>上课年级 <span class="cr-required">*</span></label><input id="cr-grade" list="cr-grade-options" value="${esc(normGrade(row?.grade) || inferGrade(row?.class_name))}" placeholder="如：高一 / 高二 / 高三"><datalist id="cr-grade-options">${GRADE_OPTIONS.map((g) => '<option value="' + g + '"></option>').join('')}</datalist></div>
        <div class="cr-field"><label for="cr-class">上课班级 <span class="cr-required">*</span></label><input id="cr-class" value="${esc(normClass(row?.class_name, row?.grade))}" placeholder="选择课表班级或手动输入"></div>
        <div class="cr-field"><label>节次</label><input id="cr-period" list="cr-period-options" value="${esc(initialTime.period)}" placeholder="选择课表节次或手动输入"><datalist id="cr-period-options"></datalist></div>
        <div class="cr-field"><label>学科</label><input id="cr-subject" value="${esc(normalizeLessonSubject(row?.subject))}" placeholder="例如：信息技术、语文"></div>
        <div class="cr-field"><label>上课类型</label><input id="cr-type" list="cr-type-options" value="${esc(initialType)}" placeholder="选择预设或手动输入"><datalist id="cr-type-options">${TYPES.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</datalist></div>
        <div class="cr-field"><label>上课人</label><input id="cr-teacher" value="${esc(row?.teacher || initialPeople.original_teacher || (editing ? '' : DEFAULT_TEACHER))}" placeholder="填写实际授课老师"></div>
        <div class="cr-field"><label>代课人</label><input id="cr-substitute-person" value="${esc(initialPeople.substitute_person)}" placeholder="填写代课老师"></div>
        <div class="cr-field"><label>课时费（元）</label><input id="cr-money" type="number" min="0" step="0.01" value="${row?.amount ?? ''}" placeholder="请输入金额"></div>
        <div class="cr-field"><label>支付状态</label><input id="cr-status" list="cr-status-options" value="${esc(row?.pay_status || '')}" placeholder="选择或手动输入支付状态"><datalist id="cr-status-options">${PAY_OPTIONS.map((s) => '<option value="' + s + '"></option>').join('')}</datalist></div>
      </div>
      <p class="cr-plan-note" id="cr-manual-plan" hidden>这天已设停课，手动添加的实际授课记录会保留。</p>
      <div class="cr-field" style="margin-top:14px"><label>备注说明</label><textarea id="cr-remark" placeholder="换课说明、特殊情况备注等">${esc(row?.remark || '')}</textarea></div>
      <div class="cr-form-foot"><button class="cr-btn" id="cr-cancel" type="button">关闭</button><button class="cr-btn primary" id="cr-save" type="button">${editing ? '保存修改' : '保存'}</button></div>
    </div>`);
    const sh = sheet({ title: editing ? '编辑上课记录' : '新增上课记录', body: form, cls: 'cr-record-drawer' });
    sh.wrap.classList.add('cr-record-drawer-mask');
    const dateInput = form.querySelector('#cr-date');
    const updateManualPlan = () => {
      form.querySelector('#cr-manual-plan').hidden = !plans.some((plan) => within(dateInput.value, plan));
    };
    dateInput.addEventListener('input', updateManualPlan);
    updateManualPlan();
    const type = form.querySelector('#cr-type');
    const moneyInput = form.querySelector('#cr-money');
    const statusInput = form.querySelector('#cr-status');
    form.querySelector('#cr-cancel').onclick = () => sh.close();

    /* 只在切换上课类型（或新建）时自动带出默认值，用户手改后不会被覆盖。
       预设类型按 TYPE_DEFAULTS；手动输入的自定义类型统一走 CUSTOM_TYPE_DEFAULTS。 */
    const applyTypeDefaults = () => {
      const preset = TYPE_DEFAULTS[type.value] || CUSTOM_TYPE_DEFAULTS;
      moneyInput.value = String(preset.amount);
      statusInput.value = preset.status;
    };
    type.addEventListener('input', applyTypeDefaults);
    if (!editing || (row.amount == null && !row.pay_status)) applyTypeDefaults();

    /* 学科也带价：新建「正常上课」时按学科取单价（信息技术 30 / 特色课 50）。
       用户手改过金额就不再动它。 */
    const subjectInput = form.querySelector('#cr-subject');
    const applySubjectFee = () => {
      if (moneyInput.dataset.touched === '1') return;
      if (normalizeTypeKey(type.value) !== '正常上课') return;
      const name = normalizeLessonSubject(subjectInput.value);
      if (!name) return;
      moneyInput.value = String(feeForSubject(name));
    };
    subjectInput.addEventListener('input', applySubjectFee);
    moneyInput.addEventListener('input', () => { moneyInput.dataset.touched = '1'; });
    if (!editing) applySubjectFee();

    /* 上课班级：候选来自课表（/courses）与班级名单（/rosters），两者合并去重。
       年级框一起带上 —— 选完班级顺手把上课年级补上，不用再选一遍。
       两个来源都取不到时下拉自动隐藏，输入框照旧可以手填，不会卡住录入。 */
    const classInput = form.querySelector('#cr-class');
    classPickerAuto(classInput, { gradeInput: form.querySelector('#cr-grade') });

    /* 时间不再单独显示，但节次仍按课表自动带出，保持 class_time 与历史数据兼容。 */
    let autoTime = initialTime.time;
    const periodInput = form.querySelector('#cr-period');
    let timetableOptions = [];
    const fillTime = () => {
      const matches = timetableOptions.filter((option) => option.name === periodInput.value);
      const times = [...new Set(matches.map((option) => option.time).filter(Boolean))];
      if (times.length === 1) autoTime = times[0];
    };
    periodInput.addEventListener('input', fillTime);
    const parseSettings = (value) => {
      if (value && typeof value === 'object') return value;
      try { return JSON.parse(value || '{}'); } catch { return {}; }
    };
    Promise.all([api.get('/periods'), api.get('/courses'), api.get('/me')]).then(([periods, courses, me]) => {
      if (!form.isConnected) return;
      const preference = parseSettings(localStorage.getItem('wb_timetable_view_v1'));
      const scheduleType = preference.type === '冬令时课表' ? '冬令时课表' : '夏令时课表';
      const timetable = parseSettings(parseSettings(me?.settings).timetable);
      const periodTimes = parseSettings(timetable.periodTimes);
      /* 节次候选必须和课表用同一套解析：作息定义 → 秋季原件铺满 + 节次表额外编号 → 课程补齐。
         只读节次表会出现「课表显示 9 节、这里只剩 2 节」，因为那 9 节在秋季原件常量里，
         节次表只存了用户真正建过的第8、第9节。 */
      const resolved = resolveTimetablePeriods({
        periodDefinitions: parseSettings(timetable.periodDefinitions),
        periods: Array.isArray(periods) ? periods : [],
        courses: Array.isArray(courses) ? courses : [],
        periodTimes,
        scheduleType,
      });
      timetableOptions = resolved.map((period) => {
        const override = periodTimes[scheduleType]?.[String(period.period_no)] || {};
        const start = cleanPeriodTime(override.start_time) || cleanPeriodTime(period.start_time);
        const end = cleanPeriodTime(override.end_time) || cleanPeriodTime(period.end_time);
        return { name: period.name || '第' + period.period_no + '节', time: start && end ? start + '-' + end : '' };
      });
      /* 节次面板右侧带作息时间段，录记录时不用另翻课表；同名节次只留第一条。 */
      const periodChoices = [];
      const seenPeriod = new Set();
      for (const option of timetableOptions) {
        if (seenPeriod.has(option.name)) continue;
        seenPeriod.add(option.name);
        periodChoices.push({
          value: option.name,
          label: option.name,
          hint: option.time ? option.time.replace('-', '–') : '',
        });
      }
      periodInput.__choiceItems = periodChoices;
      /* 候选挂到 __choiceItems 之后就把原生 datalist 摘掉：
         留着 list 属性，Chrome 会在框下面再弹一层自己的小面板（按当前值过滤，
         常常只剩一行「第9节」），跟自绘面板叠在一起，看着像两个字段串了值。
         摘 list 顺带会触发 editable-choices 的观察器，把右侧箭头刷新出来。 */
      periodInput.removeAttribute('list');
      form.querySelector('#cr-period-options')?.remove();
      fillTime();
    }).catch(() => { if (form.isConnected) toast('课表加载失败，仍可手动填写节次', 'warn'); });

    saving(form.querySelector('#cr-save'), async () => {
      const date = form.querySelector('#cr-date').value;
      const grade = form.querySelector('#cr-grade').value.trim();
      const className = form.querySelector('#cr-class').value.trim();
      if (!date) throw new Error('请填写上课日期');
      if (!grade) throw new Error('请填写上课年级');
      if (!className) throw new Error('请填写上课班级');
      const classTime = joinClassTime(date, periodInput.value, autoTime);
      const data = {
        class_type: classTypeForStorage(type.value),
        subject: normalizeLessonSubject(form.querySelector('#cr-subject').value),
        class_name: className,
        grade: grade || null,
        teacher: form.querySelector('#cr-teacher').value.trim() || null,
        class_time: classTime || null,
        related_person: packRelatedPeople(form.querySelector('#cr-substitute-person').value, '', ''),
        amount: moneyInput.value === '' ? null : Number(moneyInput.value),
        pay_time: null,
        pay_status: statusInput.value.trim() || null,
        remark: form.querySelector('#cr-remark').value.trim() || null,
        class_month: parseMonth(date),
      };
      if (editing) {
        if (data.remark === '自动登记') data.remark = '手动修订';
        await lockAuto(async () => {
          await api.patch('/class_records/' + row.id, data);
          const oldTime = splitClassTime(row.class_time);
          if (isAutomatic(row) || (isNormal(row) && (oldTime.date !== date || oldTime.period !== periodInput.value))) {
            rememberIgnore(row);
          }
        });
      } else {
        if (data.remark === '自动登记') data.remark = '手动登记';
        await lockAuto(() => api.post('/class_records', data));
      }
      sh.close();
      toast(editing ? '上课记录已更新' : '上课记录已新增');
      month = data.class_month || month;
      await load();
    });
  };

  const removeRow = async (id) => {
    const row = rows.find((r) => String(r.id) === String(id));
    if (!row) return;
    const ok = await confirmDialog(`确定删除「${rowSubject(row)} · ${row.class_name || '未填写班级'}」这条上课记录吗？`, { title: '删除上课记录', okText: '确认删除', danger: true });
    if (!ok) return;
    await lockAuto(async () => {
      await api.del('/class_records/' + id);
      rememberIgnore(row);
    });
    toast('已删除');
    await load();
  };

  const exportMonth = () => {
    const list = actualLessons(rows, plans).filter((row) => rowMonth(row) === month && isNormal(row));
    const groups = new Map();
    for (const row of list) {
      const name = subjectGroup(row);
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(row);
    }
    const summary = [['学科', '正常上课节数', '课时费（元）'], ['合计', list.length, totalFee(list)],
      ...[...groups].map(([name, rows]) => [name, rows.length, totalFee(rows)])];
    const details = list.map((row) => {
      const { date, period } = splitClassTime(row.class_time);
      const people = parseRelatedPeople(row.related_person, row.class_type);
      return [date, row.grade, row.class_name, period, rowSubject(row), labelOf(row.class_type),
        row.teacher || people.original_teacher, people.substitute_person, row.amount, row.pay_status, row.remark];
    });
    const csv = '\ufeff' + [...summary, [], COLUMNS, ...details].map((row) => row.map(escapeCsv).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    download(url, '上课记录统计_' + month + '.csv');
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('已导出' + month + '的正常上课统计');
  };

  q('#cr-month-prev').onclick = () => setMonth(monthShift(month, -1));
  q('#cr-month-next').onclick = () => setMonth(monthShift(month, 1));
  q('#cr-month-today').onclick = () => setMonth(currentMonthKey());
  q('#cr-month-pick').onclick = () => {
    const input = q('#cr-month-input');
    if (typeof input.showPicker === 'function') input.showPicker();
    else input.focus();
  };
  q('#cr-month-input').onchange = (e) => setMonth(e.target.value);
  quick.onchange = () => { if (quick.value) setMonth(quick.value); };
  const filterSelectors = ['#cr-filter-date', '#cr-filter-subject', '#cr-filter-grade', '#cr-filter-class', '#cr-filter-type'];
  filterSelectors.forEach((selector) => { q(selector).onchange = () => { page = 1; paint(); }; });
  search.oninput = () => { page = 1; paint(); };
  clearSearch.onclick = () => {
    search.value = '';
    page = 1;
    paint();
    search.focus();
  };
  q('#cr-filter-reset').onclick = () => { filterSelectors.forEach(selector => { q(selector).value = ''; }); search.value = ''; page = 1; paint(); };
  q('#cr-ov-cards').onclick = (event) => {
    const cell = event.target.closest('[data-ov-subject]');
    if (!cell) return;
    const select = q('#cr-filter-subject');
    const name = cell.dataset.ovSubject;
    select.value = select.value === name ? '' : name;
    page = 1;
    paint();
    [...q('#cr-ov-cards').querySelectorAll('[data-ov-subject]')]
      .find((button) => button.dataset.ovSubject === name)?.focus();
  };
  q('#cr-page-size').onchange = () => { pageSize = Number(q('#cr-page-size').value) || DEFAULT_PAGE_SIZE; page = 1; paint(); };
  q('#cr-page-prev').onclick = () => { page = Math.max(1, page - 1); paint(); };
  q('#cr-page-next').onclick = () => { page += 1; paint(); };
  q('#cr-auto-toggle').checked = autoOn();
  q('#cr-auto-toggle').onchange = async (e) => {
    localStorage.setItem(AUTO_ON_KEY, e.target.checked ? '1' : '0');
    if (!e.target.checked) { toast('已关闭按课表自动登记'); return; }
    try {
      if (!await autoEnroll()) toast('已开启按课表自动登记');
    } catch (error) {
      toast(error.message || '自动登记暂不可用，请稍后重试', 'warn');
    }
  };
  q('#cr-add').onclick = () => openEditor();
  q('#cr-export').onclick = exportMonth;
  q('#cr-suspensions').onclick = openSuspensions;
  const me = await api.get('/me').catch(() => null);
  plans = readPlans(me);
  if (await load() && me) {
    await autoEnroll().catch(() => {});
    const fixed = await backfillTeacher().catch(() => 0);
    if (fixed) {
      await load();
      toast('已把 ' + fixed + ' 条自动登记记录的上课人补成' + DEFAULT_TEACHER);
    }
  }
}



