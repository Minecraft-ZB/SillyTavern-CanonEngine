// The tab and the panel each remember their position as a fraction of the space
// left after subtracting their own dimensions. No coordinates enter chat metadata.
type Point={x:number;y:number};
const limit=(value:number,max:number)=>Math.max(0,Math.min(max,value));
const prefix='canon.overview.';
export function choice(key:string,fallback:boolean){
  try{
    const value=localStorage.getItem(prefix+key);
    return value==='0'?false:value==='1'?true:fallback;
  }catch{return fallback;}
}
export function remember(key:string,value:boolean){
  try{localStorage.setItem(prefix+key,value?'1':'0');}catch{/* browser preference only */}
}

export function floatingPosition(root:HTMLElement){
  const vp=window.visualViewport;
  const positions=new Map<string,Point>();
  for(const name of ['dock','float','tab']){
    try{
      const p=JSON.parse(localStorage.getItem(prefix+'pos.'+name)||'null');
      if(Number.isFinite(p?.x)&&Number.isFinite(p?.y))positions.set(name,{x:limit(p.x,1),y:limit(p.y,1)});
    }catch{/* ignore unavailable storage or malformed values */}
  }
  let drag:{id:number;start:Point;origin:Point;mode:string;moved:boolean}|undefined;
  let swallow=false;
  let left=0,top=0,dx=0,dy=0;
  function place(x:number,y:number){
    root.style.left=left+limit(x,dx)+'px';
    root.style.top=top+limit(y,dy)+'px';
  }
  function end(){
    if(!drag)return;
    if(drag.moved){
      swallow=true;
      const name=drag.mode;
      try{localStorage.setItem(prefix+'pos.'+name,JSON.stringify(positions.get(name)));}catch{/* optional */}
    }
    if(root.hasPointerCapture(drag.id))root.releasePointerCapture(drag.id);
    drag=undefined;
    delete root.dataset.dragging;
  }
  function fit(){
    if(root.hidden){end();return;}
    const mode=root.dataset.mode!;
    if(drag&&drag.mode!==mode)end();
    const css=getComputedStyle(root);
    const inset=(side:string)=>Math.max(8,parseFloat(css.getPropertyValue('--co-safe-'+side))||0);
    left=(vp?.offsetLeft??0)+inset('left');
    top=(vp?.offsetTop??0)+inset('top');
    const w=Math.max(1,(vp?.width??document.documentElement.clientWidth)-inset('left')-inset('right'));
    const h=Math.max(1,(vp?.height??innerHeight)-inset('top')-inset('bottom'));
    const first=mode==='dock'?Math.max(0,(parseFloat(css.getPropertyValue('--topBarBlockSize'))||42)+8):0;
    const maxHeight=mode==='float'?Math.min(h,Math.max(190,h*.78)):Math.min(h,Math.max(140,h-first-12));
    root.style.maxHeight=maxHeight+'px';
    root.style.maxWidth=w+'px';
    root.style.width=(mode==='tab'?48:mode==='float'?Math.min(350,Math.max(230,w-24)):Math.min(332,Math.max(258,Number(root.dataset.room))))+'px';
    const r=root.getBoundingClientRect();
    dx=Math.max(0,w-r.width);dy=Math.max(0,h-r.height);
    const p=positions.get(mode);
    if(p)place(p.x*dx,p.y*dy);
    else if(mode==='float')place(dx/2,dy*.36);
    else place(dx-(mode==='tab'?0:8),mode==='tab'?dy*.36:first);
  }
  root.addEventListener('pointerdown',e=>{
    if(drag||!e.isPrimary||e.button!==0)return;
    swallow=false;
    const target=e.target as Element;
    if(!target.closest('.co-tab')&&(!target.closest('.co-head')||target.closest('button')))return;
    const r=root.getBoundingClientRect();
    drag={id:e.pointerId,start:{x:e.clientX,y:e.clientY},origin:{x:r.left-left,y:r.top-top},mode:root.dataset.mode!,moved:false};
    // Keep the original button as the click target until movement crosses the threshold.
  });
  function move(e:PointerEvent){
    if(!drag||e.pointerId!==drag.id)return;
    const tx=e.clientX-drag.start.x,ty=e.clientY-drag.start.y;
    if(!drag.moved){
      if(Math.hypot(tx,ty)<5)return;
      drag.moved=true;
      root.setPointerCapture(e.pointerId);
      root.dataset.dragging='yes';
    }
    const x=limit(drag.origin.x+tx,dx),y=limit(drag.origin.y+ty,dy);
    positions.set(drag.mode,{x:dx?x/dx:.5,y:dy?y/dy:.5});
    place(x,y);
  }
  function finish(e:PointerEvent){if(drag?.id===e.pointerId)end();}
  root.addEventListener('click',e=>{
    if(swallow&&e.detail){e.preventDefault();e.stopImmediatePropagation();swallow=false;}
  },true);
  root.addEventListener('lostpointercapture',e=>{if(e.target===root)finish(e);});
  window.addEventListener('pointermove',move,true);
  window.addEventListener('pointerup',finish,true);
  window.addEventListener('pointercancel',finish,true);
  window.addEventListener('blur',end);
  vp?.addEventListener('resize',fit);
  vp?.addEventListener('scroll',fit);
  const size=new ResizeObserver(fit);
  size.observe(root);
  return {fit,reset(){
    end();positions.clear();
    for(const name of ['dock','float','tab'])try{localStorage.removeItem(prefix+'pos.'+name);}catch{/* optional */}
    fit();
  },destroy(){
    end();size.disconnect();
    vp?.removeEventListener('resize',fit);vp?.removeEventListener('scroll',fit);
    window.removeEventListener('pointermove',move,true);window.removeEventListener('pointerup',finish,true);
    window.removeEventListener('pointercancel',finish,true);window.removeEventListener('blur',end);
  }};
}
