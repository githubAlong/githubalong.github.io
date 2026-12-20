export const MODEL = 'Qwen/Qwen3-VL-30B-A3B-Instruct';

export function validScore(value, max) {
  return Number.isFinite(value) && value >= 0 && value <= max
    && Math.round(value * 100) / 100 === value;
}

// Only suggestions cross this boundary. Ignore any extra fields from the model.
export function validateSuggestions(questions, { suggestions }) {
  if (!Array.isArray(suggestions) || suggestions.length !== questions.length) {
    throw new Error('题数不匹配');
  }
  const byId = new Map(suggestions.map(item => [item.id, item]));
  return questions.map(({ id, maxScore }) => {
    const item = byId.get(id);
    if (!item || !validScore(item.score, maxScore)
        || typeof item.reason !== 'string' || !item.reason.trim()) {
      throw new Error('建议无效');
    }
    return { id, score: item.score, reason: item.reason.trim() };
  });
}

export const sources = { paper: '试卷', key: '参考答案 / 评分标准', sheet: '学生答题卡' };

// Missing fields remain empty. Never infer a rubric, question number or zero score.
export function validateDraft({ rows, warning }) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 50 || typeof warning !== 'string') {
    throw new Error('无法识别完整试卷');
  }
  return { warning, rows: rows.map(row => {
    const clean = {};
    for (const field of ['number','keyNo','sheetNo','question','reference','rubric','answer','issue']) {
      if (row[field] != null && typeof row[field] !== 'string') throw new Error('识别格式错误');
      clean[field] = row[field]?.trim() || '';
    }
    clean.maxScore = validScore(row.maxScore, 1000000) && row.maxScore > 0 ? row.maxScore : null;
    return clean;
  }) };
}
