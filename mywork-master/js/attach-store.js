/* ============================================================================
   附件正文仓库（IndexedDB）
   ----------------------------------------------------------------------------
   为什么要有这个文件：
   localStorage 一个源只有 5MB。教材一课件的 PPT 就 1MB 上下，26 个文件
   = 26MB，塞进去必然 QuotaExceeded —— save() 返回 false，记录里 url 是空串。
   用户看到的现象就是「列表里有 26 个文件，点下载什么也没有」。
   IndexedDB 的配额按磁盘可用空间算，放课件正文才够。

   约定：
   - localStorage 里的 attachments 行只留元数据（name/size/mime/path）。
   - 正文按 `<uid>:<attachmentId>` 存在这里。key 带 uid，是因为同一浏览器
     可能登录过多个账号，而 attachment id 各库都是从 1 开始编号的。
   - 这个模块不碰 localStorage，也不知道业务，只做「按 key 存/取 Blob」。

   老数据（url 里是 data: 的那些）仍然照旧可读：读取时优先用 url，
   取不到再按 id 来 IDB 找 —— 见 localapi.js 的 /attachments/:id/file。
   ========================================================================== */

const DB_NAME = 'wb_files_v1';
const STORE = 'blobs';
const VERSION = 1;

let _dbPromise = null;

function openDb() {
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve) => {
    let req;
    try { req = indexedDB.open(DB_NAME, VERSION); } catch { resolve(null); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return _dbPromise;
}

/* 存一个 Blob。返回 true 表示确实写进去了。
   浏览器禁 IDB（隐私窗口、被策略关掉）时返回 false，调用方要能退回 dataURL。 */
export async function putBlob(key, blob) {
  const k = String(key || '');
  if (!k || !blob) return false;
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    let req;
    try {
      req = db.transaction(STORE, 'readwrite').objectStore(STORE).put(blob, k);
    } catch { resolve(false); return; }
    req.onsuccess = () => resolve(true);
    req.onerror = () => resolve(false);
    req.onabort = () => resolve(false);
  });
}

export async function getBlob(key) {
  const k = String(key || '');
  if (!k) return null;
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    let req;
    try {
      req = db.transaction(STORE, 'readonly').objectStore(STORE).get(k);
    } catch { resolve(null); return; }
    req.onsuccess = () => resolve(req.result instanceof Blob ? req.result : null);
    req.onerror = () => resolve(null);
    req.onabort = () => resolve(null);
  });
}

export async function hasBlob(key) { return !!(await getBlob(key)); }

export async function delBlob(key) {
  const k = String(key || '');
  if (!k) return false;
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    let req;
    try {
      req = db.transaction(STORE, 'readwrite').objectStore(STORE).delete(k);
    } catch { resolve(false); return; }
    req.onsuccess = () => resolve(true);
    req.onerror = () => resolve(false);
  });
}

/* 取回 dataURL 形态。给 /attachments/:id/file 用 —— 那个接口的返回值
   历史上就是 dataURL，考勤照片、备课附件、出差发票都按这个形状在消费。
   保持形状不变，调用方就不用改。 */
export async function getDataUrl(key) {
  const blob = await getBlob(key);
  if (!blob) return '';
  return new Promise((resolve) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => resolve('');
    fr.readAsDataURL(blob);
  });
}

/* 单个文件的 objectURL。预览 PDF / 图片时用，比 dataURL 省内存，
   但用完必须 revoke —— 由调用方负责（见 material-preview.js）。 */
export async function getObjectUrl(key) {
  const blob = await getBlob(key);
  if (!blob) return '';
  try { return URL.createObjectURL(blob); } catch { return ''; }
}

export async function usage() {
  const db = await openDb();
  if (!db) return { count: 0, bytes: 0 };
  return new Promise((resolve) => {
    let rows = 0, bytes = 0;
    let tx;
    try { tx = db.transaction(STORE, 'readonly'); } catch { resolve({ count: 0, bytes: 0 }); return; }
    const req = tx.objectStore(STORE).openCursor();
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) { resolve({ count: rows, bytes }); return; }
      rows += 1;
      bytes += Number(cur.value?.size) || 0;
      cur.continue();
    };
    req.onerror = () => resolve({ count: rows, bytes });
  });
}
