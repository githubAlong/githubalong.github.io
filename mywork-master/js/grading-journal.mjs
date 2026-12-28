/* One locked synthetic batch per authorized account and browser profile.
   Structured clone keeps image files out of JSON. Only relocking rewrites them. */
export async function openJournal(owner, current) {
  const db = await new Promise((resolve,reject)=>{
    const req=indexedDB.open('wb-grading-batch-v1',1);
    req.onupgradeneeded=()=>dbStores(req.result);
    req.onsuccess=()=>resolve(req.result);
    req.onerror=req.onblocked=()=>reject(Error('storage'));
  });
  function dbStores(connection) {
    for(const name of ['heads','materials','records']) connection.createObjectStore(name);
  }
  db.onversionchange=()=>db.close();
  let version=null, failed=false;
  function transaction(mode, run) {
    return new Promise((resolve,reject)=>{
      if(!owner || !current())return reject(Error('account'));
      const tx=db.transaction(['heads','materials','records'],mode,{durability:'strict'});
      const [heads,materials,records]=['heads','materials','records'].map(n=>tx.objectStore(n));
      let result, conflict=false;
      tx.oncomplete=()=>resolve(result);
      tx.onabort=()=>{
        failed=true;
        reject(Error(conflict?'conflict':'storage'));
      };
      const read=heads.get(owner);
      read.onsuccess=()=>{
        try{
          const head=read.result;
          if(failed || !current() || (mode==='readwrite' && (head?.version??null)!==version)){
            conflict=true;tx.abort();return;
          }
          result=run({head,heads,materials,records});
        }catch{tx.abort();}
      };
    });
  }
  const load=async()=>{
    const data=await transaction('readonly',({head,materials,records})=>{
      if(!head?.ids)return {head};
      if(head.ids.length>60)throw Error();
      const pack=materials.get(owner);
      const rows=head.ids.map(id=>records.get([owner,id]));
      return {head,pack,rows};
    });
    version=data.head?.version??null;
    if(!data.rows)return null;
    return {pack:data.pack.result,rows:data.rows.map(r=>r.result),active:data.head.active,meta:data.head.meta};
  };
  // IDB orders transactions on these stores. Compare the last committed
  // version inside the write transaction, including across tabs and clears.
  async function write(rows,active,pack,meta) {
    const checkpoint=meta?structuredClone(meta):null;
    const next=crypto.randomUUID();
    await transaction('readwrite',({head,heads,materials,records})=>{
      if(pack!==undefined){
        for(const id of head?.ids||[])records.delete([owner,id]);
        if(pack)materials.put(pack,owner);
        else materials.delete(owner);
      }
      const ids=pack===undefined?head?.ids:pack?rows.map(r=>r.id):null;
      for(const row of rows){
        if(!ids?.includes(row.id))throw Error();
        records.put(row,[owner,row.id]);
      }
      heads.put({version:next,ids,active,meta:checkpoint},owner);
    });
    version=next;
  }
  return {load,write,close:()=>db.close()};
}
