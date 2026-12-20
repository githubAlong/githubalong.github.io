import { validScore, validateSuggestions } from './grading-api.mjs';
import { makeXlsx } from './grading-xlsx.mjs';

// Independent of model recognition. Allow compact ranges without generating unbounded lists.
export function expectedNumbers(text) {
  const numbers=new Set();
  for(const part of text.trim().split(/[\s,，、]+/)){
    const range=/^([1-9]\d{0,3})-([1-9]\d{0,3})$/.exec(part);
    if(!part || part.length>24 || (range && +range[1]>+range[2]))return null;
    const add=n=>!numbers.has(n) && numbers.add(n).size<=50;
    if(range){
      for(let i=+range[1];i<=+range[2];i++)if(!add(String(i)))return null;
    } else if(!add(part))return null;
  }
  return [...numbers];
}

export function coversPaper(questions,expected) {
  if(!Array.isArray(expected)||!expected.length||expected.length>50||
      !Array.isArray(questions)||questions.length!==expected.length)return false;
  const missing=new Set(expected);
  return questions.every((q,i)=>q && q.id===i+1 && q.number===q.keyNo &&
    q.number===q.sheetNo && missing.delete(q.number)) && !missing.size;
}

// Only live, explicit teacher decisions count. No restoration from serialized totals.
const confirmed=new WeakMap();
export function teacherDecision(student,total,answers,stillReviewed) {
  confirmed.delete(student);
  student.answers=answers;
  student.total=null;
  if(total==null || typeof stillReviewed!=='function')return;
  confirmed.set(student,{total,answers,questions:student.questions,stillReviewed});
  student.total=total;
  if(!finalCells(student)){confirmed.delete(student);student.total=null;}
}

export function finalCells(student) {
  const decision=confirmed.get(student);
  if(!decision || student.error || !student.draft || !coversPaper(student.questions,student.expected)
      || decision.total!==student.total || decision.answers!==student.answers ||
      decision.questions!==student.questions || !decision.stillReviewed())return null;
  try{validateSuggestions(student.questions,{suggestions:student.suggestions})}catch{return null;}
  const {questions,answers,total} = student;
  if (!Array.isArray(questions) || !questions.length || questions.length > 50 ||
      !Array.isArray(answers) || answers.length !== questions.length || !Number.isFinite(total)) return null;
  const cells = new Map();
  let cents = 0;
  for (const [i,q] of questions.entries()) {
    const a = answers[i], value = Number(a?.value);
    if (a?.checked !== true || !a.reason?.trim() || a.number!==q.number || typeof a.value !== 'string' || !a.value.trim() ||
        !validScore(q?.maxScore,1000000) || !q.maxScore || !validScore(value,q.maxScore) ||
        typeof q.number !== 'string' || !q.number.trim() || cells.has(q.number)) return null;
    cells.set(q.number,value);
    cents += Math.round(value * 100);
  }
  return cents / 100 === total ? cells : null;
}

export function examMismatch(students) {
  if (students.length < 2) return '';
  const first = students[0];
  const expected = new Map(first.questions.map(q => [q.number, q.maxScore]));
  for (const student of students.slice(1)) {
    if (student.questions.length !== expected.size ||
        student.questions.some(q => expected.get(q.number) !== q.maxScore)) {
      return first.id + ' 与 ' + student.id + ' 的题号或满分不一致，请对照共用试卷核实后再导出。';
    }
  }
  return '';
}

export function classWorkbook(batch, partial = false) {
  const students=batch.filter(finalCells);
  if(partial !== (students.length<batch.length))throw Error('导出范围不符');
  const rows = students.map(finalCells);
  if (!rows.length || rows.some(row=>!row)) throw Error('请先确认全班成绩');
  if (new Set(students.map(s=>s.id)).size !== students.length) throw Error('学生编号重复');
  const mismatch = examMismatch(students);
  if (mismatch) throw Error(mismatch);
  const numbers = [...rows[0].keys()];
  const grid = [['学生编号',...numbers.map(n=>'第 '+n+' 题'),'总分']];
  for (const [i,s] of students.entries()) grid.push([s.id,...numbers.map(n=>rows[i].get(n) ?? ''),s.total]);
  return makeXlsx({title:partial ? '部分已确认成绩' : '全班最终成绩',grid});
}
