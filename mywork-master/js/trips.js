import {api,el,esc,toast,sheet,confirmDialog,ymd,saveBlob} from './core.js';
import {TRIP_COLUMNS,tripMoney,tripView,tripMonthRows,tripSummary,validateTrip,tripPayload,tripText,tripCsv,parseTripCsv} from './trips-domain.mjs';

const fieldLabels={start_date:'出差日期',from_place:'出发地',to_place:'出差目的地',reason:'出差事由',companions:'出差人员',is_driving:'是否开车',driver:'开车人',km:'出差公里数',total_amount:'合计金额',remark:'备注信息'};
function tripSheet(options){
  const previous=document.body.style.overflow;
  document.body.style.overflow='hidden';
  return sheet({...options,cls:'trip-simple'+(options.cls?' '+options.cls:''),onClose:()=>{document.body.style.overflow=previous;options.onClose?.();}});
}
function printTrip(row){
  const popup=window.open('','_blank');
  if(!popup){toast('请允许弹出窗口后重试','warn');return;}
  popup.document.open();
  popup.document.write('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>出差记录</title><style>body{font:15px/1.9 "Microsoft YaHei",sans-serif;margin:28px;color:#1f2937}h1{font-size:22px}pre{white-space:pre-wrap;font:inherit;overflow-wrap:anywhere}@page{size:A4;margin:18mm}</style><h1>出差记录</h1><pre>'+esc(tripText(row))+'</pre></html>');
  popup.document.close();popup.focus();popup.setTimeout(()=>popup.print(),250);
}
function openTripEditor(row,reload){
  const view=tripView(row||{}),isNew=!row;
  const initial={start_date:row?.start_date||ymd(new Date()),from_place:row?.from_place||'',to_place:row?.to_place||'',reason:row?.reason||'',companions:row?.companions||'',is_driving:view.driving?'1':'0',driver:row?.driver||'',km:view.driving?String(view.km):'',total_amount:view.total==null?'':String(view.total),remark:row?.remark||''};
  const field=(key,type='text',placeholder='',required=false)=>'<div class="trip-field"><label for="trip-'+key+'">'+fieldLabels[key]+(required?'<em>*</em>':'')+'</label><input id="trip-'+key+'" name="'+key+'" type="'+type+'" value="'+esc(initial[key])+'" placeholder="'+esc(placeholder)+'" '+(required?'required ':'')+(type==='number'?'min="0" step="'+(key==='km'?'any':'0.01')+'" ':'')+'aria-describedby="trip-error-'+key+'"><span class="trip-error" id="trip-error-'+key+'"></span></div>';
  const body=el([
    '<form class="trip-form" novalidate>',
      '<div class="trip-col">',
        '<p class="trip-sec">行程信息</p>',
        field('start_date','date','',true),
        '<div class="trip-route">'+field('from_place','text','例如：学校')+'<span class="trip-route-arrow">→</span>'+field('to_place','text','例如：咸丰教育局',true)+'</div>',
        field('reason','text','例如：送高考资料、开会',true),
        field('companions','text',''),
        '<p class="trip-helper">多人用顿号隔开</p>',
        '<div class="trip-field trip-grow"><label for="trip-remark">备注信息</label><textarea id="trip-remark" name="remark" rows="4" placeholder="其他补充说明">'+esc(initial.remark)+'</textarea><span class="trip-error" id="trip-error-remark"></span></div>',
      '</div>',
      '<div class="trip-col trip-col-side">',
        '<p class="trip-sec">用车与费用</p>',
        '<div class="trip-field"><span class="trip-label">是否开车<em>*</em></span><div class="trip-seg" role="radiogroup" aria-label="是否开车" aria-describedby="trip-error-is_driving"><label class="trip-seg-opt"><input type="radio" id="trip-is_driving" name="is_driving" value="0"><span>否</span></label><label class="trip-seg-opt"><input type="radio" name="is_driving" value="1"><span>是</span></label></div><span class="trip-error" id="trip-error-is_driving"></span></div>',
        '<div class="trip-drive-group" id="trip-drive-group">',
          '<div class="trip-two">',
            field('driver','text','填写驾驶员姓名',true),
            '<div class="trip-field"><label for="trip-km">出差公里数<em>*</em></label><span class="trip-unit"><input id="trip-km" name="km" type="number" min="0" step="any" value="'+esc(initial.km)+'" placeholder="输入里程" aria-describedby="trip-error-km"><i>km</i></span><span class="trip-error" id="trip-error-km"></span></div>',
          '</div>',
          '<div class="trip-milage"><b id="trip-mileage-preview"></b><small>1 元/km · 单独统计</small></div>',
        '</div>',
        '<div class="trip-nodrive" id="trip-nodrive" hidden>本次不使用车辆，无里程费产生</div>',
        '<div class="trip-amount"><div class="trip-amount-label">合计金额</div><div class="trip-amount-row"><span>¥</span><input id="trip-total_amount" name="total_amount" type="number" min="0" step="0.01" value="'+esc(initial.total_amount)+'" placeholder="0.00" aria-describedby="trip-error-total_amount"></div><p class="trip-amount-note">报销合计：车票、餐费等，不含里程费，可留空</p><span class="trip-error" id="trip-error-total_amount"></span></div>',
        '<p class="trip-notice">保存后进入出差台账，可在列表中随时导出 PDF 或 CSV</p>',
      '</div>',
    '</form>'
  ].join(''));
  const footer=el('<div class="trip-footer"><span class="trip-foot-hint">带 <em>*</em> 为必填项</span><div class="trip-footer-btns"><button type="button" data-trip-cancel>取消</button><button type="button" data-trip-pdf>导出 PDF</button><button type="button" class="trips-primary" data-trip-submit>确认提交</button></div></div>');
  const dialog=tripSheet({title:'出差详情',body,footer,cls:'trip-h'});
  const titleTag=document.createElement('span');titleTag.className='trip-tag';titleTag.textContent=isNew?'新建':'编辑';dialog.wrap.querySelector('.sheet-title').append(titleTag);
  const $=key=>body.querySelector('#trip-'+key);
  const drivingRadios=[...body.querySelectorAll('input[name="is_driving"]')];
  const getDriving=()=>drivingRadios.find(radio=>radio.checked)?.value||'0';
  drivingRadios.forEach(radio=>{if(radio.value===String(initial.is_driving))radio.checked=true;});
  const read=()=>Object.fromEntries(new FormData(body));
  const showErrors=()=>{
    const errors=validateTrip(read());let first;
    for(const key of Object.keys(fieldLabels)){
      const input=$(key),error=body.querySelector('#trip-error-'+key);
      if(error)error.textContent=errors[key]||'';
      input?.setAttribute('aria-invalid',String(!!errors[key]));
      if(errors[key]&&!first)first=input;
    }
    first?.focus();return !first;
  };
  const updateDriving=(clear=false)=>{
    const driving=getDriving()==='1';
    body.querySelector('#trip-drive-group').hidden=!driving;
    body.querySelector('#trip-nodrive').hidden=driving;
    for(const key of ['driver','km']){$(key).required=driving;if(!driving&&clear)$(key).value='';if(!driving){body.querySelector('#trip-error-'+key).textContent='';$(key).removeAttribute('aria-invalid');}}
    body.querySelector('#trip-mileage-preview').textContent='里程费 ¥'+tripMoney(Number($('km').value)||0);
  };
  drivingRadios.forEach(radio=>radio.onchange=()=>updateDriving(true));$('km').oninput=()=>updateDriving();updateDriving();
  footer.querySelector('[data-trip-cancel]').onclick=dialog.close;
  footer.querySelector('[data-trip-pdf]').onclick=()=>{if(showErrors())printTrip(tripPayload(read()));};
  let saving=false;
  const submit=async()=>{
    if(saving||!showErrors())return;
    saving=true;const button=footer.querySelector('[data-trip-submit]');button.disabled=true;button.textContent='提交中…';
    try{
      const payload=tripPayload(read());
      if(isNew)await api.post('/trips',payload);else await api.patch('/trips/'+encodeURIComponent(row.id),payload);
      dialog.close();toast('已保存','ok');await reload();
    }catch(error){toast(error.message||'提交失败，请重试','err');}
    finally{saving=false;button.disabled=false;button.textContent='确认提交';}
  };
  footer.querySelector('[data-trip-submit]').onclick=submit;
  body.onsubmit=event=>{event.preventDefault();void submit();};
}
async function showTripDetails(row){
  try{
    const [detail,files]=await Promise.all([api.get('/trip/'+encodeURIComponent(row.id)),api.get('/attachments',{owner_type:'trip',owner_id:row.id})]);
    const body=el('<div class="trip-details"><div>'+esc(tripText(row)).replace(/\n/g,'<br>')+'</div><h3>费用明细</h3><div>'+(detail.items?.map(item=>esc([item.date,item.note||item.kind,'¥'+tripMoney(item.amount),item.has_invoice?'有发票':'无发票'].filter(Boolean).join(' · '))).join('<br>')||'暂无费用明细')+'</div><h3>发票信息</h3><div id="trip-invoices"></div></div>');
    const list=body.querySelector('#trip-invoices');
    if(!files.length)list.textContent='暂无发票信息';
    for(const file of files){const button=document.createElement('button');button.type='button';button.textContent=file.name||'查看发票';button.onclick=async()=>{try{const data=await api.get('/attachments/'+encodeURIComponent(file.id)+'/file');const url=String(data?.url||'');if(!/^(data:(?:image\/|application\/pdf|application\/octet-stream)|blob:|https:\/\/)/i.test(url))throw Error('附件地址不可用');const a=document.createElement('a');a.href=url;a.download=file.name||'发票';a.click();}catch(error){toast(error.message,'err');}};list.append(button);}
    tripSheet({title:'出差明细',body});
  }catch(error){toast(error.message||'明细读取失败','err');}
}
async function copyTrip(row){
  const text=tripText(row);
  try{await navigator.clipboard.writeText(text);toast('已复制','ok');}
  catch{const body=el('<textarea class="input trip-copy-text" readonly aria-label="出差记录文本"></textarea>');body.value=text;tripSheet({title:'复制出差记录',body});body.select();}
}
function openTripImport(reload){
  const body=el('<div><p class="trip-import-note">支持导出的 CSV 文件或 JSON 数组。文件会先校验，确认导入后才新增记录。</p><input type="file" id="trip-import-file" accept=".csv,.json"><p id="trip-import-status" role="status"></p></div>');
  const footer=el('<div class="trip-footer"><button type="button" data-cancel>取消</button><button type="button" class="trips-primary" data-confirm disabled>确认导入</button></div>');
  const dialog=tripSheet({title:'导入出差记录',body,footer});let prepared=[];
  const status=body.querySelector('#trip-import-status'),confirm=footer.querySelector('[data-confirm]');
  body.querySelector('input').onchange=async event=>{
    const file=event.target.files[0];prepared=[];confirm.disabled=true;if(!file)return;
    try{
      if(file.size>5*1024*1024)throw Error('文件不能超过 5MB');const text=await file.text();
      const rows=file.name.toLowerCase().endsWith('.json')?JSON.parse(text):parseTripCsv(text);
      if(!Array.isArray(rows)||!rows.length)throw Error('文件中没有记录');
      if(rows.length>1000)throw Error('每次最多导入 1000 条记录');
      const normalized=rows.map(row=>({...row,is_driving:row.is_driving==null?(tripView(row).driving?'1':'0'):String(row.is_driving)}));
      for(const [index,row]of normalized.entries()){const errors=validateTrip(row);if(Object.keys(errors).length)throw Error('第 '+(index+1)+' 条：'+Object.values(errors).join('；'));}
      prepared=normalized.map(tripPayload);status.textContent='已校验 '+prepared.length+' 条记录，确认后按日期追加到列表。';confirm.disabled=false;
    }catch(error){status.textContent=error.message;}
  };
  footer.querySelector('[data-cancel]').onclick=dialog.close;
  confirm.onclick=async()=>{if(!prepared.length||confirm.disabled)return;confirm.disabled=true;try{await api.post('/trips/bulk',{rows:prepared});dialog.close();toast('已导入 '+prepared.length+' 条','ok');await reload();}catch(error){status.textContent=error.message;confirm.disabled=false;}};
}
/* 出差次数很少，列表默认把全部记录摊开（10 / 20 / 50 条一页，默认 20），
   不再按月切换；统计卡也是全部数据的合计。 */
const TRIP_PAGE_SIZES=[10,20,50];
export async function renderTripManagement(root){
  let allRows=[],loading=0;
  const readPageSize=()=>{const n=Number(localStorage.getItem('wb_trip_page_size'));return TRIP_PAGE_SIZES.includes(n)?n:20;};
  let pageSize=readPageSize(),page=1;
  const load=async()=>{
    const seq=++loading;
    try{const rows=await api.get('/trips');if(seq!==loading)return;if(!Array.isArray(rows))throw Error('出差记录格式异常');allRows=rows;paint();}
    catch(error){if(seq!==loading)return;root.innerHTML='<div class="trips-page"><p>'+esc(error.message||'加载失败')+'</p><button id="trips-retry">重试</button></div>';root.querySelector('button').onclick=()=>load();}
  };
  const paint=()=>{
    const rows=tripMonthRows(allRows,''),stats=tripSummary(rows);
    const total=rows.length,pageCount=Math.max(1,Math.ceil(total/pageSize));
    page=Math.min(Math.max(1,page),pageCount);
    const start=(page-1)*pageSize,visible=rows.slice(start,start+pageSize);
    const labels=[['出差次数',stats.count,'次'],['累计行驶里程',stats.km,'km'],['车辆里程费用 (单独统计)',stats.mileageFee,'元'],['报销金额 (不含里程费)',stats.total,'元']];
    const bodyHTML=visible.map((row,index)=>{const v=tripView(row);return '<tr data-trip-id="'+esc(row.id)+'"><td class="trips-no">'+(start+index+1)+'</td>'+[v.start_date,v.from_place||'—',v.to_place,v.reason||'—',v.companions||'—',v.driving?'是':'否',v.driving?v.driver||'—':'—',tripMoney(v.km)+' km'].map(value=>'<td>'+esc(value)+'</td>').join('')+'<td class="trips-green">¥'+tripMoney(v.mileageFee)+'</td><td>'+(v.total==null?'—':'¥'+tripMoney(v.total))+'</td><td>'+esc(v.remark||'无')+'</td><td><div class="trips-row-actions"><button data-action="detail">明细</button><button data-action="copy">复制</button><button data-action="edit">编辑</button><button class="trips-danger" data-action="delete">删除</button></div></td></tr>';}).join('')
      ||'<tr><td colspan="13" class="trips-empty">还没有出差记录，点右上「记录出差」记第一条</td></tr>';
    root.innerHTML='<section class="trips-page"><h1>出差</h1><p class="trips-subtitle">行程、报销记录</p><div class="trips-stats">'+labels.map(([label,value,unit],i)=>'<div class="trips-stat"><span>'+label+'</span><b class="'+(i===2?'trips-green':'')+'">'+tripMoney(value)+'</b><small>'+unit+'</small></div>').join('')+'</div>'
      +'<div class="trips-toolbar"><span class="trips-tip">导出为 CSV 台账留底；导回的 CSV 按行追加为新记录。</span><div class="trips-tools"><button id="trips-export">↓ 导出</button><button id="trips-import">↑ 导入</button><button class="trips-primary" id="trips-add">＋ 记录出差</button></div></div>'
      +'<div class="trips-table-wrap"><table class="trips-table"><thead><tr><th>序号</th>'+TRIP_COLUMNS.map(label=>'<th>'+label+'</th>').join('')+'</tr></thead><tbody>'+bodyHTML+'</tbody></table></div>'
      +'<div class="trips-foot"><span class="trips-total">共 '+total+' 条出差记录'+(total?'　当前显示第 '+(start+1)+'–'+Math.min(start+pageSize,total)+' 条':'')+'</span><div class="trips-pager"><label class="trips-size">每页 <select id="trips-page-size">'+TRIP_PAGE_SIZES.map(n=>'<option value="'+n+'"'+(n===pageSize?' selected':'')+'>'+n+'</option>').join('')+'</select> 条</label><span class="trips-pageinfo">第 '+page+' / '+pageCount+' 页</span><button class="trips-pg" data-trips-page="prev"'+(page<=1?' disabled':'')+'>上一页</button><button class="trips-pg" data-trips-page="next"'+(page>=pageCount?' disabled':'')+'>下一页</button></div></div></section>';
    root.querySelector('#trips-page-size').onchange=event=>{const n=Number(event.target.value);pageSize=TRIP_PAGE_SIZES.includes(n)?n:20;localStorage.setItem('wb_trip_page_size',String(pageSize));page=1;paint();};
    root.querySelectorAll('[data-trips-page]').forEach(button=>button.onclick=()=>{if(button.disabled)return;page+=button.dataset.tripsPage==='next'?1:-1;paint();});
    root.querySelector('#trips-add').onclick=()=>openTripEditor(null,load);
    root.querySelector('#trips-export').onclick=()=>saveBlob(new Blob([tripCsv(rows)],{type:'text/csv;charset=utf-8'}),'出差记录-'+ymd(new Date())+'.csv');
    root.querySelector('#trips-import').onclick=()=>openTripImport(load);
    root.querySelectorAll('[data-action]').forEach(button=>button.onclick=async()=>{
      const row=visible.find(row=>String(row.id)===button.closest('tr').dataset.tripId);if(!row)return;
      if(button.dataset.action==='edit')return openTripEditor(row,load);
      if(button.dataset.action==='detail')return showTripDetails(row);
      if(button.dataset.action==='copy')return copyTrip(row);
      if(button.dataset.action==='delete'&&await confirmDialog('确定删除这条去“'+row.to_place+'”的出差记录？',{danger:true,okText:'删除'})){try{await api.del('/trips/'+encodeURIComponent(row.id));toast('已删除');await load();}catch(error){toast(error.message,'err');}}
    });
  };
  await load();
}
