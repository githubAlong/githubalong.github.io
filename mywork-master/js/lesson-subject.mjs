export function normalizeLessonSubject(value) {
  const subject = String(value ?? '').trim();
  return subject === '信息' || subject === '信息课' ? '信息技术' : subject;
}
