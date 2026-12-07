export const NOTICE_FONTS = Object.freeze({
  sans: { label: '黑体', value: '"Microsoft YaHei", "Noto Sans SC", sans-serif' },
  serif: { label: '宋体', value: 'SimSun, "Noto Serif SC", serif' },
  kai: { label: '楷体', value: 'KaiTi, "Kaiti SC", serif' },
});
export const NOTICE_ALIGNMENTS = Object.freeze({ left: '左对齐', center: '居中', right: '右对齐' });

export function normalizeNoticeDisplay(value) {
  const rawSize = value?.fontSize;
  const size = typeof rawSize === 'number' || typeof rawSize === 'string' ? Number(rawSize) : NaN;
  return {
    fontSize: Number.isFinite(size) && size >= 18 && size <= 72 ? Math.round(size) : 28,
    fontFamily: typeof value?.fontFamily === 'string' && Object.hasOwn(NOTICE_FONTS, value.fontFamily) ? value.fontFamily : 'sans',
    color: typeof value?.color === 'string' && /^#[0-9a-f]{6}$/i.test(value.color) && value.color.length === 7
      ? value.color.toLowerCase() : '#172b4d',
    align: typeof value?.align === 'string' && Object.hasOwn(NOTICE_ALIGNMENTS, value.align) ? value.align : 'center',
  };
}

export function noticeTextStyle(value) {
  const { fontSize, fontFamily, color, align } = normalizeNoticeDisplay(value);
  return 'font-size:' + fontSize + 'px;font-family:' + NOTICE_FONTS[fontFamily].value.replaceAll('"', "'")
    + ';color:' + color + ';text-align:' + align + ';white-space:pre-wrap;overflow-wrap:anywhere';
}
