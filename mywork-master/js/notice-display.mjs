export const NOTICE_FONTS = Object.freeze({
  sans: { label: '黑体', value: '"Microsoft YaHei", "Noto Sans SC", sans-serif' },
  serif: { label: '宋体', value: 'SimSun, "Noto Serif SC", serif' },
  kai: { label: '楷体', value: 'KaiTi, "Kaiti SC", serif' },
});
export const NOTICE_ALIGNMENTS = Object.freeze({ left: '左对齐', center: '居中', right: '右对齐' });

/* 标题与正文各存一套排版：标题 block 放在 display.title 下，
   顶层四个字段仍是正文（老数据、老调用点不用改）。 */
const DEFAULT_BODY = Object.freeze({ fontSize: 28, fontFamily: 'sans', color: '#172b4d', align: 'center' });
const DEFAULT_TITLE = Object.freeze({ fontSize: 34, fontFamily: 'sans', color: '#172b4d', align: 'center' });

function pickSize(raw, fallback) {
  const size = typeof raw === 'number' || typeof raw === 'string' ? Number(raw) : NaN;
  return Number.isFinite(size) && size >= 16 && size <= 72 ? Math.round(size) : fallback;
}
function pickFamily(raw, fallback) {
  return typeof raw === 'string' && Object.hasOwn(NOTICE_FONTS, raw) ? raw : fallback;
}
function pickColor(raw, fallback) {
  return typeof raw === 'string' && /^#[0-9a-f]{6}$/i.test(raw) ? raw.toLowerCase() : fallback;
}
function pickAlign(raw, fallback) {
  return typeof raw === 'string' && Object.hasOwn(NOTICE_ALIGNMENTS, raw) ? raw : fallback;
}
function normalizeBlock(value, fallback) {
  return {
    fontSize: pickSize(value?.fontSize, fallback.fontSize),
    fontFamily: pickFamily(value?.fontFamily, fallback.fontFamily),
    color: pickColor(value?.color, fallback.color),
    align: pickAlign(value?.align, fallback.align),
  };
}

export function normalizeNoticeDisplay(value) {
  return { ...normalizeBlock(value, DEFAULT_BODY), title: normalizeBlock(value?.title, DEFAULT_TITLE) };
}

function cssOf(block) {
  return 'font-size:' + block.fontSize + 'px;font-family:' + NOTICE_FONTS[block.fontFamily].value.replaceAll('"', "'")
    + ';color:' + block.color + ';text-align:' + block.align;
}

export function noticeTextStyle(value) {
  return cssOf(normalizeNoticeDisplay(value)) + ';white-space:pre-wrap;overflow-wrap:anywhere';
}

export function noticeTitleStyle(value) {
  return cssOf(normalizeNoticeDisplay(value).title) + ';overflow-wrap:anywhere';
}
