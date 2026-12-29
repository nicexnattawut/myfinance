/* Offline build: gives the page the same storage calls it uses elsewhere, kept in this phone's IndexedDB. Nothing is sent anywhere. */
{
const urls=new Map(),docs=new Map(),meta={},subs=new Map();
let idb=null;
const fail=(e,code)=>Object.assign(new Error(e?.message||code),{code:e?.name==='QuotaExceededError'?code:'unavailable'});
const done=t=>new Promise((ok,no)=>{t.oncomplete=()=>ok();t.onabort=t.onerror=()=>no(t.error||new Error('storage'))});
const all=(t,s,m)=>new Promise((ok,no)=>{const q=t.objectStore(s)[m]();q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error)});
const open=()=>new Promise((ok,no)=>{
  const q=indexedDB.open('myfinance',1);
  q.onupgradeneeded=()=>['docs','blobs','meta'].forEach(s=>q.result.createObjectStore(s));
  q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error);
});
const ready=(async()=>{
  idb=await open();
  // Another copy of the app upgrading or closing the database must not leave this one half-working.
  idb.onversionchange=()=>idb.close();
  const t=idb.transaction(['docs','blobs','meta']);
  const[dk,dv,bk,bv,mk,mv]=await Promise.all([all(t,'docs','getAllKeys'),all(t,'docs','getAll'),all(t,'blobs','getAllKeys'),all(t,'blobs','getAll'),all(t,'meta','getAllKeys'),all(t,'meta','getAll')]);
  dk.forEach((k,i)=>docs.set(k,dv[i]));bk.forEach((k,i)=>urls.set(k,URL.createObjectURL(bv[i])));mk.forEach((k,i)=>meta[k]=mv[i]);
  if(!meta.first)await setMeta('first',Date.now());
  navigator.storage?.persist?.().catch(()=>{});
  return true;
})().catch(e=>{console.error(e);return false});
async function setMeta(k,v){meta[k]=v;const t=idb.transaction('meta','readwrite');t.objectStore('meta').put(v,k);await done(t)}
const snap=c=>{const d=[...docs].filter(([k])=>k.startsWith(c+'/')).map(([k,v])=>({id:k.slice(c.length+1),exists:true,data:()=>v}));return{docs:d,size:d.length,empty:!d.length,metadata:{fromCache:false,hasPendingWrites:false}}};
const tell=c=>subs.get(c)?.forEach(f=>f(snap(c)));
const write=async(path,v)=>{
  try{const t=idb.transaction('docs','readwrite'),s=t.objectStore('docs');v===undefined?s.delete(path):s.put(v,path);await done(t)}catch(e){throw fail(e,'quota_exceeded')}
  v===undefined?docs.delete(path):docs.set(path,v);tell(path.split('/')[0]);
};
const doc=path=>({id:path.split('/')[1],path,set:v=>write(path,JSON.parse(JSON.stringify(v))),delete:()=>write(path)});
const db={doc,collection:c=>({doc:id=>doc(c+'/'+(id||crypto.randomUUID())),onSnapshot(f){if(!subs.has(c))subs.set(c,new Set());subs.get(c).add(f);queueMicrotask(()=>f(snap(c)));return()=>subs.get(c).delete(f)}})};
const assets={
  async upload(b){const id=crypto.randomUUID();try{const t=idb.transaction('blobs','readwrite');t.objectStore('blobs').put(b,id);await done(t)}catch(e){throw fail(e,'quota_or_state')}urls.set(id,URL.createObjectURL(b));return{id}},
  async delete(id){const t=idb.transaction('blobs','readwrite');t.objectStore('blobs').delete(id);await done(t);const u=urls.get(id);urls.delete(id);if(u)URL.revokeObjectURL(u)}
};
const MIME={png:'image/png',pdf:'application/pdf',csv:'text/csv',zip:'application/zip'};
const downloads={async save({filename,data}){
  const type=MIME[filename.split('.').pop()]||'application/octet-stream',file=new File([data],filename,{type});
  const can=matchMedia('(pointer:coarse)').matches&&navigator.canShare?.({files:[file]});
  if(!can){const a=document.createElement('a'),u=URL.createObjectURL(file);a.href=u;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(u),60000);return{status:'saved'}}
  const go=()=>navigator.share({files:[file]});
  try{await go()}catch(e){
    if(e.name==='AbortError')throw{code:'declined'};
    if(e.name!=='NotAllowedError')throw{code:'unavailable'};
    // Drawing the file took longer than a tap lasts, so ask for one more tap.
    await new Promise((ok,no)=>{
      const d=document.createElement('dialog');d.innerHTML='<form><h2>ไฟล์พร้อมแล้ว</h2><button type="button" class="pri" style="min-height:58px;font-size:20px">บันทึกหรือส่งต่อ</button><button type="button">ยกเลิก</button></form>';
      const[y,n]=d.querySelectorAll('button'),end=f=>{d.remove();f()};
      y.onclick=()=>go().then(()=>end(ok),x=>end(()=>no({code:x.name==='AbortError'?'declined':'unavailable'})));
      n.onclick=()=>end(()=>no({code:'declined'}));d.oncancel=ev=>{ev.preventDefault();n.onclick()};
      document.body.append(d);d.showModal();
    });
  }
  return{status:'saved'};
}};
window.MYF_LOCAL={
  url:id=>urls.get(id)||'data:,',get:k=>meta[k]||0,set:setMeta,
  // All or nothing: if the phone runs out of room, the transaction rolls back and the old data stays.
  async replaceAll({books,entries,blobs}){
    const t=idb.transaction(['docs','blobs'],'readwrite'),D=t.objectStore('docs'),B=t.objectStore('blobs');
    D.clear();B.clear();books.forEach(b=>D.put(b.data,'books/'+b.id));entries.forEach(e=>D.put(e.data,'entries/'+e.id));blobs.forEach(([id,b])=>B.put(b,id));
    await done(t);
    urls.forEach(u=>URL.revokeObjectURL(u));urls.clear();docs.clear();
    books.forEach(b=>docs.set('books/'+b.id,b.data));entries.forEach(e=>docs.set('entries/'+e.id,e.data));blobs.forEach(([id,b])=>urls.set(id,URL.createObjectURL(b)));
    await setMeta('backup',Date.now());tell('books');tell('entries');
  }
};
window.claude={use:async n=>await ready?{db,assets,downloads}[n]||null:null};
if('serviceWorker'in navigator)addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));
// On iPhone the installed app and Safari keep separate data, so ask people to install before they type anything.
addEventListener('DOMContentLoaded',()=>{
  const ios=/iP(hone|ad|od)/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1),app=navigator.standalone||matchMedia('(display-mode:standalone)').matches;
  if(!ios||app)return;
  const d=document.createElement('dialog');d.id='inst';
  d.innerHTML='<form><img src="icon-180.png" width="88" height="88" alt="" style="border-radius:20px"><h2>ติดตั้ง MyFinance ก่อนเริ่มจด</h2><ol style="margin:0;padding-left:24px;display:grid;gap:8px"><li>เปิดหน้านี้ใน <b>Safari</b> ถ้าเปิดจาก LINE ให้เลือกเปิดในเบราว์เซอร์ก่อน</li><li>กดปุ่ม <b>แชร์</b> ถ้าไม่เห็น ให้กด ⋯ ก่อน</li><li>เลือก <b>เพิ่มไปยังหน้าจอโฮม</b></li><li>เปิดจากไอคอน MyFinance แล้วเริ่มจดได้เลย</li></ol><p class="hint">ข้อมูลที่จดใน Safari จะไม่ตามไปในแอปที่ติดตั้ง</p><button type="button" class="sec">ขอดูตัวอย่างใน Safari ก่อน</button></form>';
  d.querySelector('button').onclick=()=>d.remove();document.body.append(d);d.showModal();
});
}
