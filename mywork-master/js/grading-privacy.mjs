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
    for(const item of images){
      const img=new Image();img.src=item.src;await img.decode();
      if(done||!dlg.open||signal.aborted)return;
      const x=Math.round(img.width*left/100),y=Math.round(img.height*top/100);
      canvas.width=Math.round(img.width*(100-right)/100)-x;
      canvas.height=Math.round(img.height*(100-bottom)/100)-y;
      if(canvas.width<2||canvas.height<2)return stop();
      ctx.drawImage(img,-x,-y);
      item.target[item.key]=canvas.toDataURL('image/jpeg',0.92);
    }
    const undo=find('[data-recrop]');
    undo.hidden=false;
    undo.onclick=()=>{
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
