/* ================= 学习记录（2026-12-12 重做） =================
   这一页是给「重度记录者」用的，所以版面按这个顺序排：
     1) 节奏：连续多少天、一年里哪天断过、更常在周几学；
     2) 主题：每条学习线累计投入多少、是不是荒了；
     3) 单条记录：按日期分组的卡片，笔记能直接读，不用横向找列。
   表格视图完整保留（10 / 20 / 50 条一页，默认 20），导出 / 导入照旧。
   数据字段一个没动：date / title / goal / planned_duration / actual_duration /
   status / content / remark / minutes / source。 */
import {api,el,esc,toast,sheet,confirmDialog,ymd,saveBlob} from './core.js';
import {STUDY_STATES,STUDY_COLUMNS,studyView,durationMinutes,validateStudy,studyPayload,studyCsv,parseStudyCsv,prepareStudyImport,studyText} from './study-records-domain.mjs';

const STATE_LABEL=Object.fromEntries(STUDY_STATES);
const WEEK_CN=['周日','周一','周二','周三','周四','周五','周六'];
const PAGE_SIZES=[10,20,50];
const pad2=n=>String(n).padStart(2,'0');
const dayKey=d=>`${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())}`;
const shiftDay=(d,n)=>new Date(d.getFullYear(),d.getMonth(),d.getDate()+n);
const daysBetween=(a,b)=>Math.round((new Date(b+'T00:00:00')-new Date(a+'T00:00:00'))/86400000);
/* 分钟 → 1.5h / 45min；0 显示破折号 */
const hourLabel=m=>{const v=Math.round(Number(m)||0);if(!v)return '—';return v>=60?(Math.round(v/6)/10).toString().replace(/\.0$/,'')+'h':v+'min';};
const spanLabel=m=>{const v=Math.round(Number(m)||0);if(!v)return '0 分钟';return v>=60?(Math.round(v/6)/10).toString().replace(/\.0$/,'')+' 小时':v+' 分钟';};
const minutesOf=row=>{try{return Number(durationMinutes(row.actual_duration)||0);}catch{return 0;}};
const planMinutesOf=row=>{try{return Number(durationMinutes(row.planned_duration)||0);}catch{return 0;}};

function studySheet(options) {
  const previous=document.body.style.overflow;document.body.style.overflow='hidden';
  return sheet({...options,cls:'trip-simple study-simple',onClose:()=>{document.body.style.overflow=previous;options.onClose?.();}});
}
function exportPdf(values) {
  const popup=window.open('','_blank');
  if(!popup)return toast('请允许弹出窗口后重试','warn');
  popup.document.open();
  popup.document.write('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>学习记录-'+esc(values.title)+'</title><style>body{font:15px/1.9 "Microsoft YaHei",sans-serif;color:#1f2937;margin:28px}h1{font-size:22px}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}@page{size:A4;margin:18mm}</style><h1>学习记录</h1><pre>'+esc(studyText(values))+'</pre></html>');
  popup.document.close();popup.focus();popup.setTimeout(()=>popup.print(),250);
}
function openEditor(row,reload) {
  const initial=row?studyView(row):{date:ymd(),title:'',goal:'',planned_duration:'',actual_duration:'',status:'todo',content:'',remark:''};
  const fields=[['date','学习日期','date','',true],['title','学习主题','text','例如：Llama本地部署学习',true],['goal','学习目标','textarea','填写本次想要达成的学习目标'],['planned_duration','计划学习时长','text','例如：2小时'],['actual_duration','实际学习时长','text','学习完成后填写，例如：90分钟'],['status','进度状态','select','',true],['content','学习笔记','textarea','记录知识点、踩坑、总结'],['remark','备注信息','textarea','其他补充说明（选填）']];
  const body=el('<form class="trip-form study-form" novalidate>'+fields.map(([key,label,type,placeholder,required])=>{
    const attrs='id="study-'+key+'" name="'+key+'" '+(required?'required ':'')+'aria-describedby="study-error-'+key+'"';
    const input=type==='textarea'?'<textarea '+attrs+' rows="'+(key==='content'?6:3)+'" placeholder="'+esc(placeholder)+'">'+esc(initial[key]||'')+'</textarea>':type==='select'?'<select '+attrs+'>'+STUDY_STATES.map(([value,label])=>'<option value="'+value+'" '+(initial.status===value?'selected':'')+'>'+label+'</option>').join('')+'</select>':'<input '+attrs+' type="'+type+'" value="'+esc(initial[key]||'')+'" placeholder="'+esc(placeholder)+'">';
    return '<div class="trip-field"><label for="study-'+key+'">'+label+(required?'<em>*</em>':'')+'</label>'+input+'<span class="trip-error" id="study-error-'+key+'"></span></div>';
  }).join('')+'</form>');
  const footer=el('<div class="trip-footer"><button type="button" data-study-cancel>取消</button><button type="button" data-study-pdf>导出PDF</button><button type="button" class="trips-primary" data-study-save>确认保存</button></div>');
  const dialog=studySheet({title:'学习详情',body,footer});
  const read=()=>Object.fromEntries(new FormData(body));
  const check=()=>{
    const errors=validateStudy(read());let first;
    for(const [key] of fields){const input=body.querySelector('#study-'+key);input.setAttribute('aria-invalid',String(!!errors[key]));body.querySelector('#study-error-'+key).textContent=errors[key]||'';if(errors[key]&&!first)first=input;}
    first?.focus();return !first;
  };
  footer.querySelector('[data-study-cancel]').onclick=dialog.close;
  footer.querySelector('[data-study-pdf]').onclick=()=>{if(check())exportPdf(studyPayload(read()));};
  let saving=false;
  const submit=async()=>{
    if(saving||!check())return;
    saving=true;const button=footer.querySelector('[data-study-save]');button.disabled=true;button.textContent='保存中…';
    try{
      const payload=studyPayload(read());
      const changes=row?Object.fromEntries(Object.entries(payload).filter(([key,value])=>initial[key]!==value)):payload;
      if(!row)await api.post('/studies',{...payload,source:'manual'});
      else if(Object.keys(changes).length)await api.patch('/studies/'+encodeURIComponent(row.id),changes);
      dialog.close();toast('学习记录已保存','ok');await reload();
    }catch(error){toast(error.message||'保存失败，请重试','err');}
    finally{saving=false;button.disabled=false;button.textContent='确认保存';}
  };
  footer.querySelector('[data-study-save]').onclick=submit;
  body.onsubmit=event=>{event.preventDefault();void submit();};
}
/* 详情：笔记全文摊开看，而不是在表格格子里挤成三行 */
function openDetail(row,reload) {
  const v=studyView(row);
  const body=el('<div class="sr-detail">'
    +'<div class="sr-detail-top"><span class="sr-st '+esc(v.status)+'">'+esc(STATE_LABEL[v.status])+'</span><span class="sr-detail-date">'+esc(v.date||'')+'</span></div>'
    +(v.goal?'<h4>学习目标</h4><p>'+esc(v.goal).replace(/\n/g,'<br>')+'</p>':'')
    +'<h4>学习时长</h4><p>'+(v.actual_duration?'实际 '+esc(v.actual_duration):'还没填实际时长')+(v.planned_duration?'　·　计划 '+esc(v.planned_duration):'')+'</p>'
    +'<h4>学习笔记</h4><div class="sr-detail-note">'+(v.content?esc(v.content).replace(/\n/g,'<br>'):'<span class="sr-muted">这一条还没写笔记</span>')+'</div>'
    +(v.remark?'<h4>备注</h4><p>'+esc(v.remark).replace(/\n/g,'<br>')+'</p>':'')
    +'</div>');
  const footer=el('<div class="trip-footer"><button type="button" data-d-close>关闭</button><button type="button" data-d-pdf>导出 PDF</button><button type="button" class="trips-primary" data-d-edit>编辑</button></div>');
  const dialog=studySheet({title:v.title||'学习详情',body,footer});
  footer.querySelector('[data-d-close]').onclick=dialog.close;
  footer.querySelector('[data-d-pdf]').onclick=()=>exportPdf(studyPayload({...v}));
  footer.querySelector('[data-d-edit]').onclick=()=>{dialog.close();openEditor(row,reload);};
}
function openImport(reload) {
  const body=el('<div><p class="trip-import-note">支持 CSV 或 JSON 学习记录。CSV 需包含“日期”和“学习主题”列；先校验，确认后追加导入。</p><input type="file" id="study-import-file" accept=".csv,.json"><p id="study-import-status" role="status"></p></div>');
  const footer=el('<div class="trip-footer"><button type="button" data-import-cancel>取消</button><button type="button" class="trips-primary" data-import-confirm disabled>确认导入</button></div>');
  const dialog=studySheet({title:'导入学习记录',body,footer});
  const input=body.querySelector('input'),status=body.querySelector('#study-import-status'),button=footer.querySelector('[data-import-confirm]');
  let records=[],generation=0,saving=false;
  input.onchange=async()=>{
    const current=++generation;records=[];button.disabled=true;const file=input.files?.[0];if(!file){status.textContent='';return;}
    try{
      if(file.size>5*1024*1024)throw Error('请选择5MB以内的文件');
      const text=await file.text();let raw;
      if(/\.json$/i.test(file.name)){const parsed=JSON.parse(text.replace(/^\ufeff/,''));raw=Array.isArray(parsed)?parsed:parsed.records||parsed.studies;}
      else if(/\.csv$/i.test(file.name))raw=parseStudyCsv(text);
      else throw Error('请选择 CSV 或 JSON 文件');
      const next=prepareStudyImport(raw);if(current!==generation)return;
      records=next;status.textContent='已校验 '+records.length+' 条学习记录，确认后追加导入。';button.disabled=false;
    }catch(error){if(current===generation)status.textContent=error.message||'文件格式不正确';}
  };
  footer.querySelector('[data-import-cancel]').onclick=dialog.close;
  button.onclick=async()=>{
    if(saving||!records.length)return;saving=true;button.disabled=true;input.disabled=true;
    try{const result=await api.post('/study/records/import',{rows:records});dialog.close();toast('已导入 '+result.imported+' 条学习记录','ok');await reload();}
    catch(error){status.textContent=error.message||'导入失败，请重试';}
    finally{saving=false;button.disabled=false;input.disabled=false;}
  };
}

/* ---------------- 统计小工具 ---------------- */
/* 连续天数：今天还没记就从昨天数起（早上打开不至于显示 0 天） */
function streakOf(dateSet){
  let cursor=shiftDay(new Date(),0);
  if(!dateSet.has(dayKey(cursor)))cursor=shiftDay(cursor,-1);
  let current=0;
  while(dateSet.has(dayKey(cursor))){current++;cursor=shiftDay(cursor,-1);}
  const days=[...dateSet].sort();
  let best=0,run=0,prev='';
  for(const d of days){
    run=(prev&&daysBetween(prev,d)===1)?run+1:1;
    if(run>best)best=run;
    prev=d;
  }
  return {current,best};
}
/* 主题聚合：同一「学习主题」合成一条线，状态取最近一条 */
function topicGroups(rows){
  const map=new Map();
  for(const row of [...rows].sort((a,b)=>String(a.date).localeCompare(String(b.date))||Number(a.id)-Number(b.id))){
    const key=String(row.title||'').trim();
    if(!key)continue;
    const item=map.get(key)||{title:key,minutes:0,plan:0,count:0,last:'',status:'todo'};
    item.minutes+=minutesOf(row);item.plan+=planMinutesOf(row);item.count++;
    if(String(row.date||'')>=item.last){item.last=String(row.date||'');item.status=row.status;}
    map.set(key,item);
  }
  return [...map.values()].sort((a,b)=>b.minutes-a.minutes||b.count-a.count||a.title.localeCompare(b.title,'zh-CN'));
}

/* ---------------- 页面 ---------------- */
export async function renderStudyRecords(root) {
  const today=new Date();
  const todayKey=dayKey(today);
  const monthKey=todayKey.slice(0,7);
  const prevMonthDate=new Date(today.getFullYear(),today.getMonth()-1,1);
  const prevMonthKey=dayKey(prevMonthDate).slice(0,7);

  let all=[],generation=0;
  let keyword='',status='all',range='all';
  let view=localStorage.getItem('wb_study_view')==='table'?'table':'card';
  let pageSize=(()=>{const n=Number(localStorage.getItem('wb_study_page_size'));return PAGE_SIZES.includes(n)?n:20;})();
  let page=1;

  async function load(){
    const current=++generation;
    try{
      const result=await api.get('/studies');
      if(current!==generation||!root.isConnected)return;
      all=(Array.isArray(result)?result:[]).filter(row=>!row.deleted_at&&row.source!=='running').map(studyView);
      paintAll();
    }catch(error){
      if(current!==generation||!root.isConnected)return;
      root.innerHTML='<div class="sr-page"><div class="sr-fail">'+esc(error.message||'学习记录加载失败')+'<br><button type="button" data-act="retry" class="sr-btn">重新加载</button></div></div>';
    }
  }

  /* ---------- 骨架只建一次：搜索框不被重绘，光标不跳 ---------- */
  root.innerHTML='<section class="sr-page">'
    +'<header class="sr-head"><div><h1>学习记录</h1><p id="sr-sub"></p></div>'
    +'<div class="sr-actions"><button type="button" class="sr-btn" data-act="export">↓ 导出</button><button type="button" class="sr-btn" data-act="import">↑ 导入</button><button type="button" class="sr-btn primary" data-act="add">＋ 记一笔</button></div></header>'
    +'<div class="sr-kpis" id="sr-kpis"></div>'
    +'<section class="sr-rhythm" id="sr-rhythm"></section>'
    +'<div class="sr-filters">'
      +'<label class="sr-search"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="sr-q" type="search" placeholder="搜索主题、目标或笔记…" autocomplete="off"></label>'
      +'<div class="sr-chips" id="sr-chips"></div>'
      +'<div class="sr-filters-right"><select id="sr-range" class="sr-select"><option value="all">全部时间</option><option value="d90">近 90 天</option><option value="month">本月</option></select>'
      +'<div class="sr-seg" id="sr-seg"><button type="button" data-view="card">卡片</button><button type="button" data-view="table">表格</button></div></div>'
    +'</div>'
    +'<div class="sr-grid"><section class="sr-main" id="sr-main"></section>'
    +'<aside class="sr-side">'
      +'<section class="sr-card"><h3>主题进度</h3><div class="sr-sub">按主题累计，点一下只看这个主题</div><div id="sr-topics"></div></section>'
      +'<section class="sr-card"><h3>本月小结</h3><div class="sr-sub">自动从记录里算出来的</div><div class="sr-review" id="sr-review"></div></section>'
    +'</aside></div>'
    +'</section>';

  const $=sel=>root.querySelector(sel);

  /* ---------- 筛选 ---------- */
  function filteredRows(){
    const q=keyword.trim().toLowerCase();
    const from90=dayKey(shiftDay(today,-89));
    return all.filter(row=>{
      if(status!=='all'&&row.status!==status)return false;
      if(range==='month'&&!String(row.date||'').startsWith(monthKey))return false;
      if(range==='d90'&&String(row.date||'')<from90)return false;
      if(!q)return true;
      return [row.title,row.goal,row.content,row.remark].some(text=>String(text||'').toLowerCase().includes(q));
    }).sort((a,b)=>String(b.date).localeCompare(String(a.date))||Number(b.id)-Number(a.id));
  }

  /* ---------- 顶部文案 + 四张卡 ---------- */
  function paintHeader(){
    const totalMinutes=all.reduce((sum,row)=>sum+minutesOf(row),0);
    const topics=topicGroups(all);
    const doing=topics.filter(t=>t.status==='doing').length;
    const hours=totalMinutes?Math.round(totalMinutes/6)/10:0;
    $('#sr-sub').innerHTML='记录你在学什么、学到哪、花了多久　·　共 <b>'+all.length+'</b> 条　·　累计 <b>'+hours+'</b> 小时　·　进行中 <b>'+doing+'</b> 个主题';
  }

  function paintKpis(){
    const dateSet=new Set(all.map(row=>String(row.date||'')).filter(Boolean));
    const streak=streakOf(dateSet);
    /* 本周已学几天（周一为起点） */
    const monday=shiftDay(today,-((today.getDay()+6)%7));
    let weekDays=0;
    for(let i=0;i<7;i++){if(dateSet.has(dayKey(shiftDay(monday,i))))weekDays++;}

    const monthRows=all.filter(row=>String(row.date||'').startsWith(monthKey));
    const monthDays=new Set(monthRows.map(row=>row.date)).size;
    const prevDays=new Set(all.filter(row=>String(row.date||'').startsWith(prevMonthKey)).map(row=>row.date)).size;
    const diff=monthDays-prevDays;

    const totalMinutes=all.reduce((sum,row)=>sum+minutesOf(row),0);
    const monthMinutes=monthRows.reduce((sum,row)=>sum+minutesOf(row),0);
    const avgMinutes=dateSet.size?totalMinutes/dateSet.size:0;

    const topics=topicGroups(all);
    const doing=topics.filter(t=>t.status==='doing').length;
    const todo=topics.filter(t=>t.status==='todo').length;
    const done=topics.filter(t=>t.status==='done').length;

    const diffText=diff>0?'比上月多 <em>'+diff+' 天</em>':diff<0?'比上月少 <em class="down">'+Math.abs(diff)+' 天</em>':'与上月持平';

    $('#sr-kpis').innerHTML=
      '<div class="sr-kpi accent"><div class="sr-flame">🔥</div><div class="k">连续学习</div><div class="v">'+streak.current+'<small>天</small></div><div class="f">最长 '+streak.best+' 天　·　本周 '+weekDays+'/7 天</div></div>'
      +'<div class="sr-kpi"><div class="k">本月</div><div class="v">'+monthDays+'<small>天 · '+monthRows.length+' 条</small></div><div class="f">'+diffText+'</div></div>'
      +'<div class="sr-kpi"><div class="k">累计投入</div><div class="v">'+(totalMinutes?Math.round(totalMinutes/6)/10:0)+'<small>小时</small></div><div class="f">本月 '+spanLabel(monthMinutes)+'　·　日均 '+Math.round(avgMinutes)+' 分钟</div></div>'
      +'<div class="sr-kpi"><div class="k">在学主题</div><div class="v">'+doing+'<small>个进行中</small></div><div class="f">待开始 '+todo+' 个　·　已完成 '+done+' 个</div></div>';
  }

  /* ---------- 学习节奏：热力图 + 星期分布 ---------- */
  function paintRhythm(){
    const small=window.innerWidth<=820;
    const weeks=small?12:52;
    const dow=(today.getDay()+6)%7;
    const start=shiftDay(today,-dow-(weeks-1)*7);
    const byDay=new Map();
    for(const row of all){
      const key=String(row.date||'');
      if(!key)continue;
      byDay.set(key,(byDay.get(key)||0)+minutesOf(row));
    }
    const level=m=>!m?0:m<30?1:m<60?2:m<120?3:4;

    let cells='';
    const marks=[];
    let lastMonth=-1;
    for(let w=0;w<weeks;w++){
      let col='<div class="sr-hcol">';
      for(let d=0;d<7;d++){
        const day=shiftDay(start,w*7+d);
        const key=dayKey(day);
        const future=key>todayKey;
        const lv=future?0:level(byDay.get(key)||0);
        col+='<i class="sr-hc l'+lv+(key===todayKey?' today':'')+'" title="'+key+(future?'':(byDay.get(key)?' · '+spanLabel(byDay.get(key)):' · 没记录'))+'"></i>';
        if(d===0){const m=day.getMonth();if(m!==lastMonth){marks.push([w,m+1]);lastMonth=m;}}
      }
      col+='</div>';
      cells+=col;
    }
    /* 月份刻度：太密就跳，桌面至少隔 3 列、手机 2 列 */
    const minGap=weeks>12?3:2;
    const shown=[];
    for(const [w,m] of marks){if(!shown.length||w-shown[shown.length-1][0]>=minGap)shown.push([w,m]);}
    const lastMark=marks[marks.length-1];
    if(lastMark&&shown[shown.length-1][0]!==lastMark[0])shown.push(lastMark);
    const monthLabels=shown.map(([w,m],index)=>'<b style="'+(index===shown.length-1?'right:0':'left:'+(w/weeks*100)+'%')+'">'+m+'月</b>').join('');

    /* 近 90 天按星期求平均 */
    const from90=dayKey(shiftDay(today,-89));
    const buckets=Array.from({length:7},()=>({minutes:0,days:0}));
    const seen=new Set();
    for(const row of all){
      const key=String(row.date||'');
      if(!key||key<from90)continue;
      const idx=new Date(key+'T00:00:00').getDay();
      buckets[idx].minutes+=minutesOf(row);
      if(!seen.has(key+idx)){seen.add(key+idx);buckets[idx].days++;}
    }
    const avgs=buckets.map(b=>b.days?b.minutes/b.days:0);
    const peak=Math.max(...avgs);
    const peakIdx=avgs.indexOf(peak);
    const maxAvg=peak||1;
    /* 展示顺序从周一开始 */
    const ordered=[1,2,3,4,5,6,0].map(i=>{
      const v=avgs[i];const height=v?Math.max(8,Math.round(v/maxAvg*74)):4;
      return '<div class="sr-bar'+(v===peak&&peak>0?' hot':'')+'"><i style="height:'+height+'px"></i><em>'+WEEK_CN[i].slice(1)+'</em></div>';
    }).join('');

    const activeDays=[...byDay.keys()].filter(key=>key>=dayKey(shiftDay(today,-364))).length;
    const perWeek=activeDays?Math.round(activeDays/52*10)/10:0;

    $('#sr-rhythm').innerHTML=
      '<div class="sr-rhythm-head"><h3>学习节奏</h3><span>'+(weeks>12?'近一年':'近 12 周')+' · '+activeDays+' 天有记录'+(activeDays?' · 平均每周 '+perWeek+' 次':'')+'</span>'
      +'<div class="sr-legend">少 <i class="l0"></i><i class="l1"></i><i class="l2"></i><i class="l3"></i><i class="l4"></i> 多</div></div>'
      +'<div class="sr-rhythm-body">'
        +'<div class="sr-heatbox"><div class="sr-months">'+monthLabels+'</div>'
        +'<div class="sr-heat-wrap"><div class="sr-heat-days"><span></span><span>一</span><span></span><span>三</span><span></span><span>五</span><span></span></div>'
        +'<div class="sr-heat" style="grid-template-columns:repeat('+weeks+',minmax(0,1fr))">'+cells+'</div></div></div>'
        +'<div class="sr-weekday"><h4>'+(peak>0?'你更常在'+WEEK_CN[peakIdx]+'学习':'还没有足够的记录')+'</h4><div class="sr-hint">按星期统计平均时长（近 90 天）</div><div class="sr-bars">'+ordered+'</div></div>'
      +'</div>';
  }

  /* ---------- 状态筛选 chips ---------- */
  function paintChips(){
    const count=s=>s==='all'?all.length:all.filter(row=>row.status===s).length;
    $('#sr-chips').innerHTML=[['all','全部'],['doing','进行中'],['todo','待开始'],['done','已完成']]
      .map(([value,label])=>'<button type="button" class="sr-chip'+(status===value?' on':'')+'" data-status="'+value+'">'+label+' <b>'+count(value)+'</b></button>').join('');
    $('#sr-seg').querySelectorAll('[data-view]').forEach(button=>button.classList.toggle('on',button.dataset.view===view));
  }

  /* ---------- 主区：卡片流 / 表格 ---------- */
  function dayLabel(key){
    if(key===todayKey)return '今天';
    if(key===dayKey(shiftDay(today,-1)))return '昨天';
    const date=new Date(key+'T00:00:00');
    return (date.getMonth()+1)+'月'+date.getDate()+'日';
  }
  function itemHTML(row){
    const actual=minutesOf(row),plan=planMinutesOf(row);
    /* 右上只看「实际」的标准值，计划放到底部，避免同一数字写两遍 */
    const meta=[plan?'计划 '+esc(row.planned_duration):'',row.remark?'有备注':''].filter(Boolean).join(' · ');
    const body=row.content?'<p class="sr-note">'+esc(row.content)+'</p>':'<p class="sr-note is-empty">还没有写笔记</p>';
    return '<article class="sr-item">'
      +'<div class="sr-item-top"><h4>'+esc(row.title)+'</h4><span class="sr-st '+esc(row.status)+'">'+esc(STATE_LABEL[row.status])+'</span>'
      +'<span class="sr-dur"><i>实际</i> '+hourLabel(actual)+'</span></div>'
      +'<p class="sr-goal">'+(row.goal?'<b>目标：</b>'+esc(row.goal):'<span class="sr-muted">没写目标</span>')+'</p>'
      +body
      +'<div class="sr-item-foot"><div class="sr-meta">'+(meta||'&nbsp;')+'</div><div class="sr-item-acts">'
      +'<button type="button" data-act="detail" data-id="'+esc(row.id)+'">详情</button>'
      +'<button type="button" data-act="edit" data-id="'+esc(row.id)+'">编辑</button>'
      +'<button type="button" class="danger" data-act="del" data-id="'+esc(row.id)+'">删除</button>'
      +'</div></div></article>';
  }
  function feedHTML(rows){
    if(!rows.length)return '<div class="sr-empty"><b>没有符合条件的记录</b><p>换个关键词或状态试试，也可以直接记一笔。</p><button type="button" class="sr-btn primary" data-act="add">＋ 记一笔</button></div>';
    const groups=[];
    for(const row of rows){
      const key=String(row.date||'');
      const last=groups[groups.length-1];
      if(last&&last.key===key)last.rows.push(row);else groups.push({key,rows:[row]});
    }
    return groups.map(group=>{
      const minutes=group.rows.reduce((sum,row)=>sum+minutesOf(row),0);
      const week=new Date(group.key+'T00:00:00');
      const sum=minutes?spanLabel(minutes):'未记时长';
      return '<div class="sr-day"><div class="sr-day-head"><b>'+dayLabel(group.key)+'</b><span>'+WEEK_CN[week.getDay()]+'</span><span class="sum">'+group.rows.length+' 条 · '+sum+'</span></div>'
        +group.rows.map(itemHTML).join('')+'</div>';
    }).join('');
  }
  function tableHTML(rows,start){
    const body=rows.length?rows.map((row,index)=>'<tr data-id="'+esc(row.id)+'">'
      +'<td class="sr-no">'+(start+index+1)+'</td>'
      +'<td class="sr-nowrap">'+esc(row.date)+'</td>'
      +'<td class="sr-strong">'+esc(row.title)+'</td>'
      +'<td class="sr-wrap">'+esc(row.goal||'—')+'</td>'
      +'<td class="sr-time"><span>计划：'+esc(row.planned_duration||'—')+'</span><span>实际：'+esc(row.actual_duration||'—')+'</span></td>'
      +'<td><span class="sr-st '+esc(row.status)+'">'+esc(STATE_LABEL[row.status])+'</span></td>'
      +'<td class="sr-wrap">'+esc(row.content||'—')+'</td>'
      +'<td class="sr-wrap">'+esc(row.remark||'—')+'</td>'
      +'<td><div class="sr-item-acts"><button type="button" data-act="detail" data-id="'+esc(row.id)+'">详情</button><button type="button" data-act="edit" data-id="'+esc(row.id)+'">编辑</button><button type="button" class="danger" data-act="del" data-id="'+esc(row.id)+'">删除</button></div></td>'
      +'</tr>').join(''):'<tr><td colspan="9" class="sr-empty-cell">还没有符合条件的学习记录</td></tr>';
    return '<div class="sr-table-wrap"><table class="sr-table"><thead><tr><th>序号</th>'+STUDY_COLUMNS.map(label=>'<th>'+label+'</th>').join('')+'</tr></thead><tbody>'+body+'</tbody></table></div>';
  }
  function footHTML(total,start){
    const pageCount=Math.max(1,Math.ceil(total/pageSize));
    return '<div class="sr-foot"><span class="sr-total">共 '+total+' 条学习记录'+(total?'　当前显示第 '+(start+1)+'–'+Math.min(start+pageSize,total)+' 条':'')+'</span>'
      +'<div class="sr-pager"><label class="sr-size">每页 <select id="sr-size">'+PAGE_SIZES.map(n=>'<option value="'+n+'"'+(n===pageSize?' selected':'')+'>'+n+'</option>').join('')+'</select> 条</label>'
      +'<span class="sr-pageinfo">第 '+page+' / '+pageCount+' 页</span>'
      +'<button type="button" class="sr-pg" data-page="prev"'+(page<=1?' disabled':'')+'>上一页</button>'
      +'<button type="button" class="sr-pg" data-page="next"'+(page>=pageCount?' disabled':'')+'>下一页</button></div></div>';
  }
  function paintMain(){
    const rows=filteredRows();
    const total=rows.length;
    const pageCount=Math.max(1,Math.ceil(total/pageSize));
    page=Math.min(Math.max(1,page),pageCount);
    const start=(page-1)*pageSize;
    const visible=rows.slice(start,start+pageSize);
    $('#sr-main').innerHTML=(view==='table'?tableHTML(visible,start):feedHTML(visible))+footHTML(total,start);
  }

  /* ---------- 右栏：主题进度 ---------- */
  function paintTopics(){
    const topics=topicGroups(all);
    const maxMinutes=topics.length?Math.max(...topics.map(topic=>topic.minutes),1):1;
    if(!topics.length){
      $('#sr-topics').innerHTML='<div class="sr-muted" style="padding:6px 0 10px">还没有主题。记下第一条后，这里会自动按主题汇总。</div>';
      return;
    }
    $('#sr-topics').innerHTML=topics.slice(0,6).map(topic=>{
      const gap=topic.last?daysBetween(topic.last,todayKey):0;
      const stale=topic.status!=='done'&&gap>=14;
      const cls=stale?'o':topic.status==='done'?'g':'';
      const meta=[topic.count+' 条',topic.last?'最近 '+topic.last.slice(5):'',stale?'断更 '+gap+' 天':STATE_LABEL[topic.status]]
        .filter(Boolean).map(text=>'<span>'+esc(text)+'</span>').join('');
      return '<div class="sr-topic" data-topic="'+esc(topic.title)+'" title="只看这个主题"><div class="sr-topic-top"><b>'+esc(topic.title)+'</b><span>'+hourLabel(topic.minutes)+'</span></div>'
        +'<div class="sr-track '+cls+'"><i style="width:'+Math.max(6,Math.round(topic.minutes/maxMinutes*100))+'%"></i></div>'
        +'<div class="sr-topic-meta">'+meta+'</div></div>';
    }).join('')+(topics.length>6?'<div class="sr-more">还有 '+(topics.length-6)+' 个主题，用上面的搜索找。</div>':'');
  }

  /* ---------- 右栏：本月小结 ---------- */
  function paintReview(){
    const monthRows=all.filter(row=>String(row.date||'').startsWith(monthKey));
    if(!monthRows.length){
      $('#sr-review').innerHTML='这个月还没有记录。今天想学点什么？记一条，节奏就起来了。';
      return;
    }
    const monthMinutes=monthRows.reduce((sum,row)=>sum+minutesOf(row),0);
    const prevMinutes=all.filter(row=>String(row.date||'').startsWith(prevMonthKey)).reduce((sum,row)=>sum+minutesOf(row),0);
    const days=new Set(monthRows.map(row=>row.date)).size;
    const diff=(monthMinutes-prevMinutes)/60;
    const diffText=diff>0.05?'比上月多 <span class="hl">'+diff.toFixed(1)+' 小时</span>':diff<-0.05?'比上月少 '+Math.abs(diff).toFixed(1)+' 小时':'与上月持平';

    const monthTopics=topicGroups(monthRows);
    const top=monthTopics[0];
    const stale=topicGroups(all)
      .filter(topic=>topic.status!=='done'&&topic.last&&daysBetween(topic.last,todayKey)>=14)
      .sort((a,b)=>daysBetween(b.last,todayKey)-daysBetween(a.last,todayKey))[0];

    const lines=['这个月你有 <b>'+days+' 天</b>在学，累计 <b>'+spanLabel(monthMinutes)+'</b>，'+diffText+'。'];
    if(top)lines.push('投入最多的是 <b>'+esc(top.title)+'</b>（'+spanLabel(top.minutes)+'，'+top.count+' 条）。');
    lines.push(stale?'<b>'+esc(stale.title)+'</b>已经 '+daysBetween(stale.last,todayKey)+' 天没动，要不要这周末补一条？':'各条线都还在推进，保持住。');
    $('#sr-review').innerHTML=lines.join('<br>');
  }

  function paintAll(){paintHeader();paintKpis();paintRhythm();paintChips();paintTopics();paintReview();paintMain();}

  /* ---------- 交互（统一委托，避免重复绑定） ---------- */
  root.oninput=event=>{
    if(event.target.id!=='sr-q')return;
    keyword=event.target.value;
    page=1;
    paintMain();
  };
  root.onchange=event=>{
    if(event.target.id==='sr-range'){
      range=event.target.value;page=1;paintMain();return;
    }
    if(event.target.id==='sr-size'){
      const n=Number(event.target.value);
      pageSize=PAGE_SIZES.includes(n)?n:20;
      localStorage.setItem('wb_study_page_size',String(pageSize));
      page=1;paintMain();
    }
  };
  root.onclick=async event=>{
    const pageBtn=event.target.closest('[data-page]');
    if(pageBtn){
      if(pageBtn.disabled)return;
      page+=pageBtn.dataset.page==='next'?1:-1;
      paintMain();return;
    }
    const chip=event.target.closest('[data-status]');
    if(chip){
      status=chip.dataset.status;page=1;paintChips();paintMain();return;
    }
    const viewBtn=event.target.closest('[data-view]');
    if(viewBtn){
      view=viewBtn.dataset.view;
      localStorage.setItem('wb_study_view',view);
      page=1;paintChips();paintMain();return;
    }
    const topic=event.target.closest('[data-topic]');
    if(topic){
      keyword=topic.dataset.topic;
      const input=$('#sr-q');
      if(input)input.value=keyword;
      page=1;paintMain();return;
    }
    const action=event.target.closest('[data-act]');
    if(!action)return;
    const act=action.dataset.act;
    if(act==='retry'){await load();return;}
    if(act==='add'){openEditor(null,load);return;}
    if(act==='export'){
      const rows=filteredRows();
      if(!rows.length){toast('当前没有可导出的记录','warn');return;}
      saveBlob(new Blob([studyCsv(rows)],{type:'text/csv;charset=utf-8'}),'学习记录-'+ymd(new Date())+'.csv');
      return;
    }
    if(act==='import'){openImport(load);return;}
    const id=action.dataset.id;
    const row=all.find(item=>String(item.id)===String(id));
    if(!row)return;
    if(act==='detail'){openDetail(row,load);return;}
    if(act==='edit'){openEditor(row,load);return;}
    if(act==='del'){
      if(!await confirmDialog('确定删除“'+row.title+'”这条学习记录吗？',{title:'删除学习记录',danger:true}))return;
      try{await api.del('/studies/'+encodeURIComponent(row.id));toast('已删除','ok');await load();}
      catch(error){toast(error.message||'删除失败','err');}
    }
  };

  await load();
}
