export const RELEASE_OPEN = location.origin === 'https://githubalong.github.io' && location.pathname.startsWith('/mywork-master/');
const names = {paper:'试卷',key:'参考答案及评分标准',sheet:'学生答题卡'};
const cancel = () => new DOMException('未授权发送','AbortError');
let reviewing = false;

// Only return a serialized snapshot. Never hand the source files or editor state to fetch.
export async function reviewBody(questions, pages, signal, label = '') {
  if (!RELEASE_OPEN || reviewing || signal.aborted) throw cancel();
  const images = [];
  function capture(src, target, key, title) {
    if (typeof src !== 'string' || !src.startsWith('data:image/png;base64,')) throw cancel();
    images.push({src,target,key,title});
  }
  const body = pages ? {operation:'recognize',pages:{}} : {questions:[]};
  if (pages) {
    if(['shared','sheet'].includes(pages.phase))body.operation=pages.phase;
    if(['shared','sheet'].includes(body.operation)&&Array.isArray(pages.expected)&&pages.expected.length&&
       pages.expected.length<=50&&pages.expected.every(t=>typeof t==='string'&&/^[0-9]{1,4}[a-zA-Z]?$/.test(t))){
      body.expected=[...pages.expected];
    }
    for (const [group,name] of Object.entries(names)) {
      if(body.operation==='shared'&&group==='sheet'||body.operation==='sheet'&&group!=='sheet')continue;
      const target = body.pages[group] = [];
      if (!pages[group]?.length || pages[group].length>12) throw cancel();
      pages[group].forEach((src,i)=>capture(src,target,i,name+' · 第 '+(i+1)+' 页'));
    }
  } else {
    if(!Array.isArray(questions)||!questions.length||questions.length>50)throw cancel();
    for (const [i,q] of questions.entries()) {
      const {question, reference, rubric, maxScore, answer} = q;
      if (![question,reference,rubric,answer].every(v=>typeof v==='string') || !Number.isFinite(maxScore)) throw cancel();
      const item = {id:i+1,question,reference,rubric,maxScore,answer};
      body.questions.push(item);
      if (q.image) capture(q.image,item,'image','第 '+item.id+' 题作答');
    }
  }
  if(images.reduce((n,item)=>n+item.src.length,0)>48*1024*1024) {
    throw new Error('本地图片过大');
  }
  const dlg = document.createElement('dialog');
  dlg.className = 'gr-private';
  dlg.translate = false;
  dlg.innerHTML = `<h2>本次发送前核对</h2><strong></strong>
    <p>题文和处理后的图片将经 Supabase 发往 DeepInfra，可能产生费用。仅使用合成内容。重编码不能匿名化，请裁掉或实心遮盖姓名、学号、条码、笔迹标识等。文本有敏感信息请取消并修改。</p>
    <section data-edit><b></b><p>在图上拖选区域，然后裁剪保留区域或涂黑选区。每页须至少处理一次。</p>
    <div class="gr-surface"><canvas></canvas><span hidden></span></div>
    <div><button type="button" data-trim disabled>裁去页眉页脚（上 24%、下 20%）</button><button data-crop>裁剪保留选区</button><button data-mask>实心遮盖</button><button data-reset>还原本页</button>
    <button data-keep>完成本页处理</button></div></section>
    <section data-check hidden><button type="button" hidden data-recrop>撤销统一裁剪，逐页处理本份</button><h3>实际待发送内容</h3><p>点图可按原始像素检查，遮盖时请留足边缘。发现遗漏请取消并重新处理。</p><div data-output></div>
    <label><input type="checkbox" autocomplete="off"> 我已逐项核对，本次题文和每张处理图都不含个人或敏感信息，同意仅发送本次内容</label>
    <button data-send disabled>确认本次发送</button></section>
    <p role="alert"></p><button data-cancel>取消，不发送</button>`;
  const find = s=>dlg.querySelector(s);
  find('strong').textContent = label;
  const canvas=find('canvas'), ctx=canvas.getContext('2d'), box=find('.gr-surface span');
  const ack=find('input'), send=find('[data-send]'), output=find('[data-output]');
  let index=0, start, rect, done=false;
  reviewing=true;
  document.body.append(dlg);
  let finish;
  const result=new Promise(resolve=>{finish=resolve});
  function stop(){finish(null)}
  signal.addEventListener('abort',stop,{once:true});
  dlg.oncancel=dlg.onclose=find('[data-cancel]').onclick=stop;
  window.addEventListener('pagehide',stop,{once:true});
  function clearSelection(){
    start=rect=null;
    box.hidden=true;
    find('[data-mask]').disabled=find('[data-crop]').disabled=true;
  }
  const point=e=>{
    const r=canvas.getBoundingClientRect();
    return [Math.min(canvas.width,Math.max(0,Math.round((e.clientX-r.left)*canvas.width/r.width))),
      Math.min(canvas.height,Math.max(0,Math.round((e.clientY-r.top)*canvas.height/r.height)))];
  };
  canvas.onpointerdown=e=>{
    if(!e.isPrimary || e.button!==0)return;
    clearSelection(); start=point(e); canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove=e=>{
    if(!start||!e.isPrimary)return;
    const [a,b]=start,[x,y]=point(e);
    rect=[Math.min(a,x),Math.min(b,y),Math.abs(a-x),Math.abs(b-y)];
    const [l,t,w,h]=rect;
    Object.assign(box.style,{left:l/canvas.width*100+'%',top:t/canvas.height*100+'%',
      width:w/canvas.width*100+'%',height:h/canvas.height*100+'%'});
    box.hidden=false;
    find('[data-mask]').disabled=w<2||h<2;
    find('[data-crop]').disabled=w<2||h<2||(w===canvas.width&&h===canvas.height);
  };
  canvas.onpointerup=e=>{if(e.isPrimary){canvas.onpointermove(e);start=null}};
  canvas.onpointercancel=clearSelection;
  function apply(crop){
    if (!rect) return;
    const [x,y,w,h]=rect;
    if(crop){
      const pixels=ctx.getImageData(x,y,w,h);
      canvas.width=w; canvas.height=h; ctx.putImageData(pixels,0,0);
    } else {
      const pixels=ctx.getImageData(x,y,w,h).data;
      if(!pixels.some((v,i)=>i%4!==3&&v!==0)){
        find('[role=alert]').textContent='选区已全黑，请重新选择需要处理的区域。';return;
      }
      ctx.fillStyle='#000';ctx.fillRect(x,y,w,h);
    }
    images[index].modified=true;clearSelection();find('[data-keep]').disabled=false;
  }
  const trim=find('[data-trim]');
  trim.onclick=()=>{
    if (trim.disabled || canvas.height<10) return;
    const y=Math.round(canvas.height*.24);
    rect=[0,y,canvas.width,Math.round(canvas.height*.8)-y];
    apply(true);
    trim.disabled=true;
  };
  find('[data-crop]').onclick=()=>apply(true);
  find('[data-mask]').onclick=()=>apply(false);
  function preview(){
    find('[data-edit]').hidden=true;
    canvas.width=canvas.height=1;
    find('[data-check]').hidden=false;
    const checks=[], verified=new Set();
    function requireReview(title){
      const label=document.createElement('label'), check=document.createElement('input');
      check.type='checkbox'; check.autocomplete='off'; check.dataset.review='';
      check.disabled=true;
      checks.push(check);
      label.append(check,' 已核对'+title+'，不含个人或敏感信息');
      output.append(label);
      check.onchange=e=>{
        if(e.isTrusted && check.checked) verified.add(check); else verified.delete(check);
        ack.checked=false; send.disabled=true;
        ack.disabled=!complete();
      };
    }
    function complete(){
      return checks.length>0 && checks.every(c=>verified.has(c)&&c.checked&&output.contains(c))
        && snapshots.every(s=>s());
    }
    const snapshots=[];
    if(body.overview)output.append('交叉核对：前 '+body.overview+' 张为裁剪后整页，之后为同一份答卷切图。笔迹提示仅供核验（横向位置百分比）。');
    if(body.zones)output.append('已按横线分区。请核对每个区的题号、首行、最右侧及图形是否完整。若切错，请撤销统一裁剪。');
    else if(pages?.zones&&crop&&find('[data-recrop]').hidden===false)output.append('分区不可靠、超限或题数不符，已保留整页。请检查预览。');
    if(body.expected){
      const line=document.createElement('pre'), text='本次附带题号清单 · '+body.expected.join('、');
      line.textContent=text;output.append(line);
      snapshots.push(()=>output.contains(line)&&line.textContent===text);
    }
    if(body.questions)for(const q of body.questions){
      const line=document.createElement('pre');
      line.textContent=['第 '+q.id+' 题 · 满分 '+q.maxScore,'题目 '+q.question,'参考答案 '+q.reference,'评分标准 '+q.rubric,'作答 '+q.answer].join('\n');
      output.append(line);
      const text=line.textContent;
      snapshots.push(()=>output.contains(line)&&line.textContent===text);
      requireReview('第 '+q.id+' 题全部题文、评分标准和作答');
    }
    for(const item of images){
      const img=document.createElement('img');
      img.alt=item.title; img.src=item.target[item.key]; img.onerror=stop;
      img.onclick=()=>img.classList.toggle('gr-full');
      output.append(item.title,img);
      snapshots.push(()=>output.contains(img)&&img.complete&&img.naturalWidth>0&&img.currentSrc===item.target[item.key]&&img.src===item.target[item.key]);
      requireReview(item.title);
    }
    ack.checked=false; ack.disabled=true;
    Promise.all([...output.querySelectorAll('img')].map(img=>img.decode()))
      .then(()=>{ if(dlg.open)checks.forEach(c=>c.disabled=false) },stop);
    ack.onchange=e=>{ send.disabled=!e.isTrusted||!ack.checked };
    send.onclick=e=>{
      if(!e.isTrusted||ack.disabled||send.disabled||!dlg.open)return;
      if(!ack.checked||signal.aborted||done||!complete())return stop();
      const payload=JSON.stringify(body);
      // This is the only serialization used for transport.
      if(new Blob([payload]).size>8388608){find('[role=alert]').textContent='处理后仍超过 8 MB，请取消并拆分。';return}
      done=true;finish(payload);
    };
    dlg.scrollTop=0;
  }
  async function load(){
    clearSelection();
    const keep=find('[data-keep]'), reset=find('[data-reset]');
    trim.disabled=keep.disabled=reset.disabled=true;
    canvas.hidden=true;
    const item=images[index]; item.modified=false;
    find('[data-edit] b').textContent=item.title+'（'+(index+1)+' / '+images.length+'）';
    const img=new Image();
    img.src=item.src;
    try{await img.decode()}catch{return stop()}
    if(signal.aborted||!dlg.open)return;
    canvas.width=img.naturalWidth; canvas.height=img.naturalHeight;
    ctx.drawImage(img,0,0);canvas.hidden=false;trim.disabled=reset.disabled=false;dlg.scrollTop=0;
  }
  find('[data-reset]').onclick=load;
  find('[data-keep]').onclick=()=>{
    if(rect){find('[role=alert]').textContent='请先应用选区或重新框选。';return}
    find('[role=alert]').textContent='';
    const item=images[index], encoded=canvas.toDataURL('image/jpeg',0.92);
    if(!item.modified||!encoded.startsWith('data:image/jpeg;base64,')){
      find('[role=alert]').textContent='图片未有效修改，请重新裁剪或遮盖。';return;
    }
    item.target[item.key]=encoded;
    if(++index<images.length)load();else preview();
  };
  const crop=pages?.phase==='sheet' && pages.crop;
  async function uniform(){
    const {top,bottom,left,right}=crop;
    if(![top,bottom,left,right].every(n=>Number.isInteger(n)&&n>=0) ||
       top+bottom>=90 || left+right>=90 || !top&&!bottom&&!left&&!right)return stop();
    const originals=images.slice(),tiles=[],hints=[];
    let split=pages.zones===true&&body.expected?.length<=12;
    for(const item of images){
      const img=new Image();img.src=item.src;await img.decode();
      if(done||!dlg.open||signal.aborted)return;
      const x=Math.round(img.width*left/100),y=Math.round(img.height*top/100);
      canvas.width=Math.round(img.width*(100-right)/100)-x;
      canvas.height=Math.round(img.height*(100-bottom)/100)-y;
      if(canvas.width<2||canvas.height<2)return stop();
      ctx.drawImage(img,-x,-y);
      item.target[item.key]=canvas.toDataURL('image/jpeg',0.92);
      if(split){
        let parts;try{parts=sheetRegions(canvas,body.expected.length-tiles.length,pages.cross?hints:null)}catch{parts=null}
        if(!parts)split=false;
        else parts.forEach((url,i)=>tiles.push({url,title:item.title+' · 区 '+(i+1)}));
      }
    }
    if(split&&pages.cross){
      if(images.length+tiles.length>12)split=false;
      else tiles.unshift(...images.map(item=>({url:item.target[item.key],title:item.title+' · 整页'})));
    }
    if(split&&tiles.length===body.expected.length+(pages.cross?images.length:0)&&body.expected.length>images.length&&
       tiles.reduce((sum,t)=>sum+t.url.length,0)<8300000){
      if(pages.cross){
        body.overview=images.length;
        body.ink=hints;
        hints.forEach(([kind,x,end,lines,side],i)=>{
          if(kind)tiles[i+images.length].title+=' · '+(kind===1?'密集横划附近 '+x+'%':'粗线从上到下 '+x+'% → '+end+'%');
          if(lines)tiles[i+images.length].title+=' · 约 '+lines+' 行笔迹'+(side?'，第 '+side+' 行另有右侧笔迹':'');
        });
      }
      body.zones=true;
      body.pages.sheet=tiles.map(t=>t.url);
      images.splice(0,images.length,...tiles.map(({title},key)=>({target:body.pages.sheet,key,title})));
    }
    const undo=find('[data-recrop]');
    undo.hidden=false;
    undo.onclick=()=>{
      delete body.zones;delete body.overview;delete body.ink;
      images.splice(0,images.length,...originals);
      body.pages.sheet=originals[0].target;
      undo.hidden=true;output.replaceChildren();find('[data-check]').hidden=true;
      ack.checked=false;send.disabled=true;find('[data-edit]').hidden=false;
      index=0;load();
    };
    preview();
  }
  try {
    dlg.showModal();
    if(crop){find('[data-edit]').hidden=true;uniform().catch(stop);}
    else if(images.length)load();else preview();
    const payload=await result;
    if(!payload||signal.aborted)throw cancel();
    return payload;
  } finally {
    reviewing=false;signal.removeEventListener('abort',stop);
    window.removeEventListener('pagehide',stop);
    dlg.close();dlg.remove();canvas.width=canvas.height=1;
  }
}

// Work exclusively on the already cropped canvas. Project long horizontal rules
// at several angles, then deskew without clipping any of the four corners.
export function sheetRegions(page,limit,hints){
  const w=page.width,h=page.height;
  if(w<360||h<180||w*h>6000000||limit<1)return null;
  const pixels=page.getContext('2d').getImageData(0,0,w,h).data;
  const samples=96;
  let slope=0,peak=0,lines=[];
  for(let t=-30;t<=30;t++){
    const hist=new Uint16Array(h);
    for(let j=0;j<samples;j++){
      const x=Math.floor(w*(.06+.88*j/samples)),dy=Math.round((x-w/2)*t/573);
      for(let y=Math.max(0,-dy);y<Math.min(h,h-dy);y++){
        if(pixels[4*((y+dy)*w+x)+1]<228)hist[y]++;
      }
    }
    let score=0;
    const marks=[];
    for(let i=0;i<h;i++)if(hist[i]>=samples*.72){
      score+=hist[i]*hist[i];
      if(!marks.length||i-marks.at(-1)>Math.max(8,h*.012))marks.push(i);
    }
    if(score>peak){peak=score;slope=t/573;lines=marks;}
  }
  if(!lines.length||lines.length>limit+1)return null;
  const angle=-Math.atan(slope),cos=Math.cos(angle),sin=Math.abs(Math.sin(angle));
  const flat=document.createElement('canvas');
  flat.width=Math.ceil(w*cos+h*sin);flat.height=Math.ceil(h*cos+w*sin);
  const ctx=flat.getContext('2d',{willReadFrequently:true});
  ctx.fillStyle='#fff';ctx.fillRect(0,0,flat.width,flat.height);
  ctx.translate(flat.width/2,flat.height/2);ctx.rotate(angle);ctx.drawImage(page,-w/2,-h/2);
  const W=flat.width,H=flat.height,data=ctx.getImageData(0,0,W,H).data;
  const cuts=[0,...lines.map(y=>Math.round(H/2+(y-h/2)/cos)),H];
  const result=[];
  for(let j=1;j<cuts.length;j++){
    const y0=cuts[j-1],y1=cuts[j];
    let left=W,right=-1,top=H,bottom=-1;
    for(let y=y0;y<y1;y++)for(let x=0;x<W;x++){
      if(data[4*(y*W+x)+1]<150){
        left=Math.min(left,x);right=Math.max(right,x);
        top=Math.min(top,y);bottom=Math.max(bottom,y);
      }
    }
    if(right<0){
      if(j===1||j===cuts.length-1)continue;
      return null;
    }
    if(right-left<15||bottom-top<10||result.length>=limit)return null;
    const pad=Math.ceil(W*.018),tile=document.createElement('canvas');
    const width=right-left+1+2*pad,height=bottom-top+1+2*pad;
    const scale=Math.min(1.65,1500/width,900/height);
    tile.width=Math.ceil(width*scale);tile.height=Math.ceil(height*scale);
    const pen=tile.getContext('2d');
    pen.fillStyle='#fff';pen.fillRect(0,0,tile.width,tile.height);
    pen.scale(scale,scale);pen.drawImage(flat,0,y0,W,y1-y0,pad-left,pad+y0-top,W,y1-y0);
    if(hints){
      const hint=inkHints(pen,tile.width,tile.height);
      if(hint[0]!==2)locateSteps(pen,tile.width,tile.height,hint);
      hints.push(hint);
    }
    result.push(tile.toDataURL('image/jpeg',.95));
    tile.width=tile.height=1;
  }
  flat.width=flat.height=1;
  return result.length?result:null;
}

// Candidate positions only. Never erase pixels or decide whether an answer counts.
function inkHints(ctx,w,h){
  const data=ctx.getImageData(0,0,w,h).data, bars=[], peaks=[], rows=[];
  const pct=x=>Math.round(100*x/w);
  for(let y=0;y<h;y++){
    let start=0,max=0,mid=0;
    const spans=[];
    for(let x=0;x<=w;x++){
      if(x<w&&data[4*(y*w+x)+1]<125)continue;
      const n=x-start;
      if(n>max){max=n;mid=(x+start)/2;}
      if(n>=Math.max(5,w*.005)&&n<w*.035)spans.push((x+start)/2);
      start=x+1;
    }
    rows.push(spans);
    if(max>w*.28)bars.push(y);
    else if(max>Math.max(42,w*.06))peaks.push([mid,y]);
  }
  const a=bars[0],b=bars.at(-1),dy=b-a;
  if(dy>h*.36){
    // Robust endpoints from the thick stroke between two horizontal edges.
    const median=v=>v.sort((x,y)=>x-y)[Math.floor(v.length/2)];
    const points=[];
    for(let y=a+6;y<b-6;y++)if(rows[y].length===1)points.push([y,rows[y][0]]);
    const top=points.filter(([y])=>y<a+dy*.3),bottom=points.filter(([y])=>y>b-dy*.3);
    if(points.length>dy*.42&&top.length>dy*.08&&bottom.length>dy*.08){
      const center=v=>[median(v.map(p=>p[0])),median(v.map(p=>p[1]))];
      const [y,x]=center(top),[v,u]=center(bottom),at=t=>x+(u-x)*(t-y)/(v-y);
      if(points.filter(([t,z])=>Math.abs(z-at(t))<w*.025).length>points.length*.8&&
         [at(a),at(b)].every(z=>z>=0&&z<w))return [2,pct(at(a)),pct(at(b))];
    }
  }else if(!bars.length){
    let best=0,pos=0;
    for(const [x,y] of peaks){
      const cluster=peaks.filter(([u,v])=>Math.abs(u-x)<w*.05&&v>=y&&v-y<60);
      if(cluster.length>best&&cluster.at(-1)[1]-y>10){best=cluster.length;pos=pct(x);}
    }
    if(best>=5)return [1,pos,0];
  }
  return [0,0,0];
}

// Count ink bands without interpreting characters. A wide blank gap inside
// one band can separate a valid second calculation from the left column.
function locateSteps(ctx,w,h,hint){
  const pixels=ctx.getImageData(0,0,w,h).data,bands=[];
  const dark=(x,y)=>pixels[(y*w+x)*4+1]<140;
  for(let y=0;y<h;y++){
    let count=0;
    for(let x=0;x<w;x++)if(dark(x,y))count++;
    if(count<w*.006)continue;
    if(count>w*.38)return;
    const prev=bands.at(-1);
    if(prev&&y-prev[1]<=Math.max(4,h*.02))prev[1]=y;
    else bands.push([y,y]);
  }
  const lines=bands.filter(([a,b])=>b-a>=Math.max(8,h*.055));
  if(lines.length<2||lines.length>8)return;
  let side=0;
  for(const [i,[a,b]] of lines.entries()){
    let left=w,right=0,prev=-1,gap=0,split=0;
    for(let x=0;x<w;x++){
      let count=0;
      for(let y=a;y<=b;y++)if(dark(x,y))count++;
      if(count<3)continue;
      left=Math.min(left,x);right=x;
      if(prev>=0&&x-prev>gap){gap=x-prev;split=x;}
      prev=x;
    }
    if(gap>w*.23&&split-gap-left>w*.09&&right-split>w*.07)side=i+1;
  }
  hint.push(lines.length,side);
}
