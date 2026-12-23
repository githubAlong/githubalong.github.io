// PDF.js 6.5.438 is served from the same origin. Only the rendered pages enter
// the existing image review flow. Never upload the PDF, filename or metadata.
const MiB = 1024 * 1024;
const isPDF = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);

export async function expandFiles(files, limit, progress, budget = 300 * MiB) {
  const result = [];
  let remaining = budget;
  function add(file) {
    if (file.size > 5 * MiB || !file.size || !['image/jpeg','image/png'].includes(file.type))
      throw Error('图片须为有效 JPG 或 PNG，每张不超过 5 MB。');
    if ((remaining -= file.size) < 0) throw Error('转图后总量超限，请拆批导入。');
    result.push(file);
  }
  if (files.length > limit || files.reduce((n,f)=>n+f.size,0) > budget)
    throw Error('文件数或总大小超限，请分批导入。');
  for (const file of files) {
    if (!isPDF(file)) { add(file); continue; }
    if (!file.size || file.size > 30 * MiB) throw Error('PDF 不能为空或超过 30 MB，请拆分后导入。');
    progress('正在本地打开 PDF…');
    const pdf = await import('./pdfjs/pdf.min.mjs').catch(()=>{
      throw Error('PDF 组件加载失败，请使用新版浏览器并刷新页面。');
    });
    pdf.GlobalWorkerOptions.workerSrc = new URL('./pdfjs/pdf.worker.min.mjs',import.meta.url).href;
    const task = pdf.getDocument({
      data: new Uint8Array(await file.arrayBuffer()), isEvalSupported:false,
      useWasm:false, wasmUrl:new URL('./pdfjs/',import.meta.url).href,
      enableXfa:false, stopAtErrors:true, useSystemFonts:true
    });
    let doc;
    try { doc = await task.promise; }
    catch (e) {
      await task.destroy().catch(()=>{});
      throw Error(e.name === 'PasswordException' ? 'PDF 已加密，请先自行解除密码保护。' :
        'PDF 无法打开，请检查文件是否损坏，或改用 JPG / PNG。');
    }
    try {
      if (doc.numPages + result.length > limit) {
        throw Error('PDF 有 ' + doc.numPages + ' 页，本次最多可再导入 ' + (limit-result.length) + ' 页，请先拆分。');
      }
      const stem = file.name.replace(/\.pdf$/i,'');
      const numbered = /^([a-z0-9-]{1,24})_p(\d{1,2})$/i.exec(stem);
      for (let i=1; i<=doc.numPages; i++) {
        progress('正在本地转图 · PDF 第 ' + i + ' / ' + doc.numPages + ' 页');
        const canvas = document.createElement('canvas');
        let page, blob;
        try {
          page = await doc.getPage(i);
          const base = page.getViewport({scale:1});
          const scale = Math.min(3, 2200 / Math.max(base.width,base.height));
          const viewport = page.getViewport({scale});
          if (!(viewport.width>=1 && viewport.height>=1)) throw Error();
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          await page.render({canvas,viewport,background:'white'}).promise;
          blob = await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',0.93));
          if (!blob) throw Error();
        } catch {
          throw Error('PDF 第 ' + i + ' 页渲染失败，本次未导入，请改用截图。');
        } finally {
          page?.cleanup();
          canvas.width = canvas.height = 0;
        }
        // Only explicit _pN names suggest owners. A class scan remains unassigned.
        const name = numbered && doc.numPages <= 12 && +numbered[2] > 0
          ? numbered[1] + '_p' + (+numbered[2]+i-1) + '.jpg'
          : stem + '.pdf · 第' + i + '页.jpg';
        add(new File([blob],name,{type:blob.type}));
      }
    } finally { await task.destroy(); }
  }
  return result;
}
