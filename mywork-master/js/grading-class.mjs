// Never align by array position. Keep unassigned and repeated answers for correction.
export function align(common, sheet) {
  const used=new Set(),rows=[];
  for(const q of common.rows){
    const matches=sheet.rows.filter(a=>a.sheetNo===q.number);
    const a=matches.length===1?matches[0]:null;
    if(a)used.add(a);
    const checks=[];
    if(a?.answer){
      const steps=t=>(t?.match(/[＝=]/g)||[]).length;
      if(steps(q.reference)>=3&&steps(a.answer)<steps(q.reference)){
        checks.push('等式少于参考过程，可能是不同解法。请检查首行和右侧算式是否漏录。');
      }
      if(/作高|作图|垂足|标直角/.test(q.question+' '+q.rubric)&&!/直角|方框|角标|90°/.test(a.answer)){
        checks.push('作答未说明角标，请对照原图检查起点、线段方向和直角标记。');
      }
    }
    rows.push({...q,sheetNo:a?.sheetNo||'',answer:a?.answer||'',
      issue:[...checks,q.issue,a?.issue,!a?(matches.length?'答题卡题号重复':'没有匹配作答'):!a.answer?'作答为空':''].filter(Boolean).join(' · ')});
  }
  for(const a of sheet.rows)if(!used.has(a))rows.push({sheetNo:a.sheetNo,answer:a.answer,issue:'归属不明，请手动对齐。'+a.issue});
  if(rows.length>50)throw Error('too many rows');
  return {warning:[common.warning,sheet.warning].filter(Boolean).join(' · '),rows};
}

export function recordUsage(meta,phase,usage,ok){
  const m=meta.meter;
  if(Number.isSafeInteger(usage?.input)&&usage.input>=0&&Number.isSafeInteger(usage.output)&&usage.output>=0){
    m.input+=usage.input;m.output+=usage.output;m.count++;
    // USD standard tier. Provider estimates take precedence when available.
    const provider=Number.isFinite(usage.estimatedCost)&&usage.estimatedCost>=0;
    m.cost+=provider?usage.estimatedCost:(usage.input*.15+usage.output*.60)/1e6;
    if(provider)m.provider++;
  }else m.missing++;
  if(ok&&usage?.elapsedMs>0&&Number.isFinite(usage.elapsedMs)){
    const a=m[phase];a.ms+=usage.elapsedMs;a.n++;
  }
}
export function freshMeta(){
  const stats=()=>({ms:0,n:0});
  return {common:null,locked:false,crop:null,meter:{input:0,output:0,cost:0,count:0,provider:0,missing:0,
    shared:stats(),sheet:stats(),score:stats()}};
}
export function dashboard(el,meta,students){
  const m=meta.meter;
  const remaining={shared:meta.common?0:1,sheet:students.filter(s=>!s.draft).length,score:students.filter(s=>!s.suggestions).length};
  let ms=0,missing=[];
  for(const [key,name] of [['shared','共用材料'],['sheet','答题卡'],['score','评分']]){
    if(!remaining[key])continue;
    if(m[key].n)ms+=remaining[key]*m[key].ms/m[key].n;
    else missing.push(name);
  }
  const known=ms>60000?'约 '+(ms/60000).toFixed(1)+' 分钟':Math.ceil(ms/1000)+' 秒';
  const eta=missing.length?(ms?known+' + ':'')+'待采样 · '+missing.join('、'):known;
  el.querySelector('[data-tokens]').textContent=m.count?m.input.toLocaleString()+' / '+m.output.toLocaleString():'暂无回传';
  el.querySelector('[data-cost]').textContent=m.count?'$'+m.cost.toFixed(6):'暂无回传';
  el.querySelector('[data-eta]').textContent=eta;
  el.querySelector('[data-note]').textContent='本批已统计 '+m.count+' 次 · '+(m.provider?'服务商估算 '+m.provider+' 次 · ':'')+
    '未提供金额时按每百万输入 $0.15、输出 $0.60 估算，非账单。剩余时间按本批各阶段平均响应计算，不含核对和重试。'+
    (m.missing?'有 '+m.missing+' 次用量未知，未计入。':'')+(meta.legacy?'升级前用量不详。':'');
}

export function commonEditor(host,meta,expected,changed){
  host.replaceChildren();
  const data=meta.common;
  if(!data)return;
  function field(row,name,label){
    const item=document.createElement('label');
    const input=document.createElement(['number','keyNo','maxScore'].includes(name)?'input':'textarea');
    input.dataset.commonField=name;
    input.value=row[name]??'';input.required=true;input.autocomplete='off';
    if(name==='maxScore'){input.type='number';input.step='.01';input.min='.01';input.max='1000000';}
    input.oninput=()=>{row[name]=name==='maxScore'?input.valueAsNumber:input.value;update();changed();};
    item.append(label,input);return item;
  }
  const note=document.createElement('p');
  note.textContent='对照试卷和评分标准逐题核对，确认后全班共用。'+data.warning;
  host.append(note);
  const list=document.createElement('div');
  const add=document.createElement('button'),lock=document.createElement('button'),issues=document.createElement('p');
  add.className='btn';add.textContent='补录共用题目';
  lock.className='btn primary';lock.dataset.commonOk='';lock.textContent='已核对，确认全班共用';
  host.append(list,issues,add,lock);
  function update(){
    const seen=new Set();
    for(const q of data.rows)if(q.number?.trim()===q.keyNo?.trim()&&expected.includes(q.number?.trim())&&
      [q.question,q.reference,q.rubric].every(v=>v?.trim())&&q.maxScore>0&&q.maxScore<=1e6&&Math.round(q.maxScore*100)/100===q.maxScore)
      seen.add(q.number.trim());
    lock.disabled=data.rows.length!==expected.length||seen.size!==expected.length;
    add.disabled=data.rows.length>=50;
    issues.textContent=lock.disabled?'请补全或修正题号、满分与评分标准，删除多余行。待核对 '+expected.filter(n=>!seen.has(n)).join('、'):'共 '+seen.size+' 题，题号已覆盖。';
  }
  const paint=()=>{commonEditor(host,meta,expected,changed);changed();};
  for(const q of data.rows){
    const section=document.createElement('section'),grid=document.createElement('div');
    grid.className='gr-grid';
    if(q.issue)section.append('识别疑点 · '+q.issue);
    for(const [k,label] of Object.entries({number:'试卷题号',keyNo:'答案题号',maxScore:'满分',question:'题目',reference:'参考答案',rubric:'评分标准'}))
      grid.append(field(q,k,label));
    const remove=document.createElement('button');remove.className='btn sm';remove.textContent='删除此行';
    remove.onclick=()=>{data.rows.splice(data.rows.indexOf(q),1);paint();};
    section.append(grid,remove);list.append(section);
  }
  add.onclick=()=>{data.rows.push({});paint();};
  lock.onclick=e=>{
    update();if(!e.isTrusted||lock.disabled)return;
    for(const row of data.rows)for(const k of Object.keys(row))if(typeof row[k]==='string')row[k]=row[k].trim();
    meta.locked=true;changed();
  };
  update();
}

export function focusList(host,students,select,busy,filter){
  const list=document.createDocumentFragment();
  let count=0;
  for(const s of students){
    if(!s.draft)continue;
    for(const [i,q] of s.draft.rows.entries()){
      const a=s.suggestions?.[i],tags=[];
      if(q.issue||s.draft.warning||!q.answer?.trim()||!q.number||q.number!==q.sheetNo||q.number!==q.keyNo)tags.push('识别疑点');
      if(a&&a.score<q.maxScore)tags.push(a.score===0?'错题':'部分得分');
      if(!tags.length||filter!=='全部'&&!tags.includes(filter))continue;
      const b=document.createElement('button');
      b.className='btn sm';b.disabled=busy;
      b.textContent=s.id+' · 第 '+(q.number||'?')+' 题 · '+tags.join(' / ')+(a?' · 建议 '+a.score+'/'+q.maxScore:'')+
        (s.total!=null?' · 已确认':s.progress?.[i]?.checked?' · 已复核':' · 待核对');
      b.onclick=()=>select(s,i);
      list.append(b);count++;
    }
  }
  host.replaceChildren(list);
  return count;
}
