// Data-only predicates. No template execution and no access to the host's raw variables.
export type Scalar=string|boolean|number;
export type SharedValues=ReadonlyMap<string,Scalar>;
export type Gate={path:string[];op:string;value:Scalar}|{all:Gate[]}|{any:Gate[]}|{not:Gate}|{manual:string};
export function gateLabel(g:Gate):string{
  if('manual' in g)return '需人工核对 · '+g.manual;
  if('not' in g)return '不满足（'+gateLabel(g.not)+'）';
  if('all' in g||'any' in g)return '（'+('all' in g?g.all:g.any).map(gateLabel).join('all' in g?' 且 ':' 或 ')+'）';
  return g.path.join(' / ')+' '+g.op+' '+JSON.stringify(g.value);
}
export function unlocked(g:Gate,values?:SharedValues){
  let left=256;
  function visit(x:Gate):boolean|undefined{
    if(!x||typeof x!=='object'||--left<0||'manual' in x)return;
    if('not' in x){
      const b=visit(x.not);
      return b===undefined?undefined:!b;
    }
    if('all' in x||'any' in x){
      const list='all' in x?x.all:x.any;
      if(!Array.isArray(list)||!list.length||list.length>64)return;
      const tests=list.map(visit);
      if(tests.includes(undefined))return;
      return 'all' in x?tests.every(Boolean):tests.some(Boolean);
    }
    if(!Array.isArray(x.path)||!x.path.length||!x.path.every(s=>typeof s==='string'&&s))return;
    let a=values?.get(JSON.stringify(x.path));
    const b=x.value;
    if(typeof b==='number'&&typeof a==='string'&&/^-?\d+(?:\.\d+)?$/.test(a)&&['>','<','>=','<='].includes(x.op))a=Number(a);
    if(a===undefined||typeof b!==typeof a)return;
    switch(x.op){
      case '==':case '===':return a===b;
      case '!=':case '!==':return a!==b;
    }
    if(typeof a!=='number'||typeof b!=='number'||!Number.isFinite(a)||!Number.isFinite(b))return;
    switch(x.op){
      case '>':return a>b;
      case '>=':return a>=b;
      case '<':return a<b;
      case '<=':return a<=b;
    }
  }
  return !!values&&visit(g)===true;
}

// Gated hints carry no public trigger keys. Legacy readers therefore ignore them.
// The condition and trigger terms travel in the corresponding author source.
export function activeKeys(notes:string|undefined,values?:SharedValues):string[]{
  if(!notes||!values||notes.length>64000)return [];
  try{
    const meta=JSON.parse(notes);
    if(meta.version===1&&Array.isArray(meta.keys)&&meta.keys.length<=64&&
      meta.keys.every((k:unknown)=>typeof k==='string'&&k.trim()&&k.length<=120)&&unlocked(meta.gate,values))
      return meta.keys;
  }catch{/* Corrupt metadata must never expose a locked branch. */}
  return [];
}
