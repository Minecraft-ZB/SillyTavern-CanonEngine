import {sha256} from '../../core';
import {ctx} from './st';
import type {Draft} from './world-draft';
import type {TimeCheck} from './world-time';

export async function readSource(file:File){
  if(file.size>32*1024*1024)throw Error('单份文件上限 32 MB，请拆分后导入。');
  const ext=file.name.split('.').at(-1)?.toLowerCase();
  if(ext==='pdf'||ext==='epub'){
    const path='/scripts/utils.js';
    const u=await import(/* @vite-ignore */ path);
    const extract=ext==='pdf'?u.extractTextFromPDF:u.extractTextFromEpub;
    if(typeof extract!=='function')throw Error('当前酒馆缺少此格式的读取工具，请转为 TXT。');
    let timer;
    try{
      const timeout=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('文件读取超时。请检查格式或转为 TXT。')),60000);});
      const body=await Promise.race([extract(file),timeout]);
      if(!body?.trim())throw Error('没有提取到文字，请使用有文本层的 PDF 或转为 TXT。');
      return String(body);
    }finally{clearTimeout(timer);}
  }
  if(!ext||!['txt','md','markdown','json'].includes(ext))throw Error('请使用 TXT、Markdown、EPUB、PDF 或历史包 JSON。');
  const bytes=await file.arrayBuffer();
  try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
  catch{return new TextDecoder('gb18030',{fatal:true}).decode(bytes);}
}
export const changedPanel:{save?:(key:string,data:Record<string,unknown>)=>void}={};
export function account(){
  const c=ctx();
  return c.currentUser?.handle?sha256(c.currentUser.handle):c.accountsEnabled===false?'single':'';
}
// This is a private, opt-in authoring draft. It never participates in campaign retrieval.
export function localRecord<T>(owner:string,key:string,action:'read'|'write'|'delete',value?:T):Promise<T|undefined>{
  if(!owner||owner!==account())throw Error('无法确认当前酒馆账户，请导出历史包到文件。');
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('canon-world-studio-v1',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('drafts');
    req.onerror=()=>reject(Error('浏览器无法打开草稿。'));
    req.onsuccess=()=>{
      const db=req.result;
      try{
        const tx=db.transaction('drafts',action==='read'?'readonly':'readwrite'),store=tx.objectStore('drafts');
        const op=action==='read'?store.get(key):action==='write'?store.put(value,key):store.delete(key);
        tx.oncomplete=()=>resolve(action==='read'?op.result:undefined);
        tx.onabort=()=>reject(Error('未能读写草稿，请检查浏览器存储空间。'));
      }catch(e){reject(e);}finally{db.close();}
    };
  });
}
export function draftFile(owner:string,action:'read'|'write'|'delete',draft?:Draft){
  return localRecord<Draft>(owner,owner,action,draft);
}
// A re-opened library pack or download recovers only this account's private flags.
// Byte-for-byte keying prevents matching a different revision by id or title.
export async function timeIndex(owner:string,text:string,checks?:Draft['checks']){
  const key='dates:'+owner+':'+sha256(text);
  if(checks){
    const flags=Object.fromEntries(Object.entries(checks).map(([id,c])=>[id,{day:c.day,clock:c.clock,end:c.end}]));
    await localRecord(owner,key,'write',flags);
    changedPanel.save?.('dates.'+sha256(text),flags);
    return;
  }
  return localRecord<Record<string,TimeCheck>>(owner,key,'read');
}
export function downloadPack(title:string,text:string){
  const url=URL.createObjectURL(new Blob([text],{type:'application/json'}));
  const a=document.createElement('a');
  a.download=(title.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,80)||'world')+'.canon.json';
  a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
