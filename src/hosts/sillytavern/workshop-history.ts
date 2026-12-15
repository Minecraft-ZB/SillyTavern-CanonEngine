import {newId,sha256} from '../../core';
import {clean} from './monitor-model';
import type {Edit,Library} from './workshop-data';

export type Line={who:string;body:string;sources?:string[];status?:string};
export type Thread={id:string;updated:number;lines:Line[];pending?:{base:string;edits:Edit[]}};
export type Notebook={active:string;threads:Thread[];serial:number};
export function addThread(book:Notebook){
  const thread:Thread={id:newId('thread'),updated:Date.now(),lines:[]};
  book.threads.unshift(thread);
  book.active=thread.id;
  return thread;
}
export function emptyBook(){
  const book:Notebook={active:'',serial:0,threads:[]};
  addThread(book);
  return book;
}
export function currentThread(book:Notebook){
  return book.threads.find(t=>t.id===book.active)!;
}
// Bind restored proposals to the selected variants AND current editable values,
// including world-book fields which can change without advancing the game.
export function proposalBase(id:string,sheets:Library,edits:Edit[]){
  return sha256(JSON.stringify([id,edits.map(e=>[e.id,e.field,sheets.get(e.id)?.values[e.field]])]));
}
export function restorable(thread:Thread,id:string,sheets:Library){
  const p=thread.pending;
  return !p||p.base===proposalBase(id,sheets,p.edits);
}

// Keep dialogue off the shared game save and out of diagnostic exports.
// One transaction per scope, with a compare-and-swap for concurrent tabs.
export function notebook(scope:string,write?:Notebook):Promise<Notebook>{
  return new Promise((resolve,reject)=>{
    if(!scope)throw Error('无法识别当前聊天，未读写历史。');
    let msg='浏览器无法保存会话。请检查站点存储空间。';
    const fail=()=>reject(Error(msg));
    const req=indexedDB.open('canon-workshop-threads',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('books');
    req.onerror=fail;
    let blocked=false;
    req.onblocked=()=>{blocked=true;fail();};
    req.onsuccess=()=>{
      const db=req.result;
      if(blocked){db.close();return;}
      try{
        const tx=db.transaction('books',write?'readwrite':'readonly');
        const store=tx.objectStore('books'),get=store.get(scope);
        let result:Notebook;
        tx.onabort=()=>{db.close();fail();};
        tx.oncomplete=()=>{db.close();resolve(result);};
        get.onsuccess=()=>{
          const saved:Notebook=get.result||emptyBook();
          if(!write){result=saved;return;}
          if(saved.serial!==write.serial){
            msg='此聊天的工作台历史已在其他页面更新。请先复制本页未保存的内容，再重新打开。';
            tx.abort();return;
          }
          result={...write,serial:write.serial+1};
          store.put(result,scope);
        };
      }catch{db.close();fail();}
    };
  });
}
export function remember(thread:Thread,line:Line){
  thread.updated=Date.now();
  thread.lines.push({...line,body:clean(line.body)});
}
