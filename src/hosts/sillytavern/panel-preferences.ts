import {account,changedPanel} from './world-files';

// Small browser preferences only. Keep them separate from drafts, monitor history,
// campaign state, API credentials and the large IndexedDB parsing caches.
export type PanelValues=Record<string,unknown>;
export function panelStore(panel:string){
  function owner(){try{return account();}catch{return '';}}
  const user=owner(),key='canon-panel.v1.'+user+'.'+panel;
  const current=()=>!!user&&user===owner();
  let unavailable=false;
  function read():PanelValues|undefined{
    if(!current())return;
    try{
      const raw=localStorage.getItem(key);
      if(raw===null)return;
      const v=JSON.parse(raw);
      if(v&&typeof v==='object'&&!Array.isArray(v))return v;
    }catch{/* Keep the original record if the browser cannot read it. */}
    unavailable=true;
  }
  function write(values:PanelValues,replace=false,initial:PanelValues={}){
    if(!current())return false;
    const next=replace?values:{...(read()??initial),...values};
    if(unavailable&&!replace)return false;
    try{localStorage.setItem(key,JSON.stringify(next));unavailable=false;changedPanel.save?.(panel,next);return true;}
    catch{return false;}
  }
  return {read,write,sameOwner:()=>user===owner(),get unavailable(){return unavailable||!current();}};
}

export function modelId(v:unknown):v is string{
  return typeof v==='string'&&/^(?:story|flash|profile:[^\s\u0000-\u001f]{1,256})$/u.test(v);
}

// Never redirect paid requests to a different model after a profile disappears.
export function selectModelId(select:HTMLSelectElement,id:string){
  for(const old of select.querySelectorAll('option[data-missing]'))old.remove();
  if(![...select.options].some(o=>o.value===id)){
    const missing=new Option('原连接不可用，请重新选择',id);
    missing.disabled=true;missing.dataset.missing='true';select.add(missing);
  }
  select.value=id;
}
