import {afterEach,expect,it} from 'vitest';
import {previewLine} from '../../src/hosts/sillytavern/atlas-alignment';
import {chapterOrder,classifyEntries,preserveApplied,previewOrder} from '../../src/hosts/sillytavern/atlas-order';
import {lineEditor} from '../../src/hosts/sillytavern/atlas-line-editor';
import {lineAnswer,lineBook,type LineEntry,type PartMap} from '../../src/hosts/sillytavern/atlas-sequence';
import {item,type Cache,type Item} from '../../src/hosts/sillytavern/atlas-pipeline';
import type {Unit} from '../../src/hosts/sillytavern/atlas-source';
import type {OriginalLine} from '../../src/hosts/sillytavern/atlas-original';

const dayOf=(e:LineEntry)=>Math.floor(e.row.tick/1440);
const byTitle=(entries:LineEntry[],title:string)=>entries.find(e=>e.row.title===title)!;

function makeBook(){
  const units:Unit[]=[],cache:Cache={};
  const dates=new Map<string,number>();
  function add(title:string,rows:(Partial<Item>&{name:string;aiDay?:number})[],book='航线'){
    const hash='u'+units.length;
    const items=rows.map(({aiDay,...r})=>{
      if(aiDay!=null)dates.set(r.name,aiDay);
      return item({kind:'quest',condition:'原作进程·本章起点',text:r.name,quote:r.quote??r.name,
        result:'完成',keys:['航行'],people:['船长'],...r});
    });
    units.push({hash,body:items.map(r=>r.quote).join('。'),keys:[],lane:'历史任务',refs:[{book,title,uid:hash,part:1}]});
    cache[hash]={items,model:'mock',skip:'',approved:false,reviewed:true,issues:[]};
    return units.at(-1)!;
  }
  function build(origin={y:624,m:5,d:23}){
    const book=lineBook(units,cache,origin,()=>false);
    const saved:PartMap={};
    if(dates.size){
      const ans=(id:number,name:string)=>({id,day:dates.get(name)??0,time:'10:00',why:'按章节推定',cause:0,merge:0});
      saved[book.parts[0]]={rows:book.groups.map((g,i)=>ans(i+1,g[0].name)),missing:0};
      book.groups.forEach((g,i)=>{
        saved[book.parts[i+1]]=lineAnswer(JSON.stringify({reviews:g.map(e=>ans(e.id,e.name))}),book,i+1);
      });
    }
    return {book,cache,saved,units};
  }
  return {add,build};
}

it('previewLine preserves unedited row.story with and without openingDay anchors, without setting edited or drifting',()=>{
  const f=makeBook();
  f.add('第一章 起航',[{name:'登船出发',aiDay:-100},{name:'整理缆绳',aiDay:-99},{name:'查看星图',aiDay:-98}]);
  const {book,cache,saved}=f.build();
  const base=previewLine(book,cache,saved);
  base.controls.align(byTitle(base.entries,'登船出发'),0);
  const s1={kind:'main' as const,reason:'人工核对为主线'};
  const s2={kind:'side' as const,reason:'人工核对为支线'};
  const s3={kind:'unknown' as const,reason:'待确认规则'};
  const old:OriginalLine=base.entries.map(e=>e.row.title==='登船出发'
    ?{...e.row,story:{...s1}}
    :e.row.title==='整理缆绳'
      ?{...e.row,story:{...s2}}
      :{...e.row,story:{...s3}});
  const snap=structuredClone(old);
  const omitted=[byTitle(base.entries,'查看星图').row.id];

  // anchors.length > 0
  const withAnchor=previewLine(book,cache,saved,old,omitted);
  const e1=byTitle(withAnchor.entries,'登船出发');
  const e2=byTitle(withAnchor.entries,'整理缆绳');
  const e3=byTitle(withAnchor.entries,'查看星图');
  expect(e1.row.story).toEqual(s1);
  expect(e2.row.story).toEqual(s2);
  expect(e3.row.story).toEqual(s3);
  expect(e2.row.story).not.toBe(old.find(r=>r.id===e2.row.id)!.story);
  expect(e1.state).not.toBe('edited');
  expect(e2.state).not.toBe('edited');
  expect(e1.row.edited).toBeFalsy();
  expect(e2.row.edited).toBeFalsy();
  expect(e2.omit).toBe(false);
  expect(e3.omit).toBe(true);
  expect(dayOf(e1)).toBe(0);
  expect(dayOf(e2)).toBe(1);
  expect(old).toEqual(snap);

  // Reopening again stays idempotent with no drift
  const again=previewLine(book,cache,saved,withAnchor.entries.map(e=>e.row),omitted);
  expect(again.entries.map(e=>[e.row.title,dayOf(e),e.state,e.row.story,e.omit]))
    .toEqual(withAnchor.entries.map(e=>[e.row.title,dayOf(e),e.state,e.row.story,e.omit]));

  // anchors.length === 0 (arrange itself drops !prev.edited.story; previewLine must restore it)
  const noAnchorOld=old.map(({openingDay:_,...r})=>r);
  const noAnchor=previewLine(book,cache,saved,noAnchorOld,omitted);
  expect(byTitle(noAnchor.entries,'整理缆绳').row.story).toEqual(s2);
  expect(byTitle(noAnchor.entries,'整理缆绳').state).not.toBe('edited');
  expect(byTitle(noAnchor.entries,'查看星图').omit).toBe(true);
});

it('previewLine clones row.story for edited rows and does not resurrect merged exact duplicates',()=>{
  const f=makeBook();
  f.add('第一章 起航',[{name:'启航',aiDay:-5}]);
  const {book,cache,saved}=f.build();
  const base=previewLine(book,cache,saved);
  base.controls.align(base.entries[0],0);
  const editedStory={kind:'past' as const,manual:true,reason:'手动指定为人物往事。'};
  const old:OriginalLine=[{...base.entries[0].row,edited:true,editNote:'手动修订',story:{...editedStory}}];
  const reopened=previewLine(book,cache,saved,old);
  expect(reopened.entries[0].state).toBe('edited');
  expect(reopened.entries[0].row.story).toEqual(editedStory);
  expect(reopened.entries[0].row.story).not.toBe(old[0].story);

  // Exact duplicate merge from arrange() is not resurrected when old has row.story
  const fDup=makeBook();
  fDup.add('第一章 起航',[{name:'启航',aiDay:-5}],'航线');
  const dupBook=fDup.build();
  const baseDup=previewLine(dupBook.book,dupBook.cache,dupBook.saved).entries;
  const fakeDupBook={...dupBook.book,list:[dupBook.book.list[0],{...dupBook.book.list[0],row:{...dupBook.book.list[0].row,id:'dup_copy'}}],
    lines:[dupBook.book.lines[0],{...dupBook.book.lines[0],id:2}],timing:[dupBook.book.timing[0],dupBook.book.timing[0]],
    groups:[[dupBook.book.lines[0],{...dupBook.book.lines[0],id:2}]],groupOf:[1,1]};
  const mergeSaved:PartMap={
    [fakeDupBook.parts[0]]:{rows:[{id:1,day:-5,time:'10:00',cause:0,why:'同章',merge:0}],missing:0},
    [fakeDupBook.parts[1]]:{rows:[
      {id:1,day:-5,time:'10:00',cause:0,why:'首发',merge:0},
      {id:2,day:-5,time:'10:00',cause:0,why:'重复',merge:1},
    ],missing:0},
  };
  const dupOld:OriginalLine=[{...baseDup[0].row,id:'dup_copy',story:{kind:'main',reason:'核对'}}];
  const mergedDup=previewLine(fakeDupBook,dupBook.cache,mergeSaved,dupOld);
  const copyEntry=mergedDup.entries.find(e=>e.row.id==='dup_copy')!;
  expect(copyEntry.omit).toBe(true);
  expect(copyEntry.merge).toBe(baseDup[0].row.id);

  // preserveApplied also clones prior.story
  const target=previewLine(book,cache,{}).entries;
  const uneditedOld=[{...target[0].row,tick:900,timeNote:'日期 · AI 推定　时刻 · AI 推定',story:{kind:'main' as const,reason:'核对'}}];
  preserveApplied(target,uneditedOld,new Set([target[0].row.id]));
  expect(target[0].row.story).toEqual(uneditedOld[0].story);
  expect(target[0].row.story).not.toBe(uneditedOld[0].story);
});

it('classifyEntries skips entries that already have row.story',()=>{
  const f=makeBook();
  f.add('第一章 主线',[{name:'港口巡查'}]);
  f.add('支线任务',[{name:'采购物资'}]);
  const {book,cache}=f.build();
  const {entries}=previewLine(book,cache,{});
  const keep={kind:'side' as const,reason:'人工核对保持支线'};
  byTitle(entries,'港口巡查').row.story=keep;
  classifyEntries(book,entries);
  expect(byTitle(entries,'港口巡查').row.story).toBe(keep);
  expect(byTitle(entries,'采购物资').row.story?.kind).toBe('side');
});

it('chapterOrder and previewOrder protect verified/baseline main rows without leaking side or auto-filtered items',()=>{
  const f=makeBook();
  f.add('第一章 主线',[
    {name:'正常起航',kind:'quest',condition:'原作进程·本章起点'},
    {name:'三年前的核对事件',kind:'history',condition:''},
    {name:'未核对的旧事',kind:'history',condition:''},
  ]);
  f.add('零散杂记',[
    {name:'核对主线线索',kind:'history',condition:''},
    {name:'旧顺位主线线索',kind:'history',condition:''},
    {name:'核对支线线索',kind:'history',condition:''},
    {name:'未核对杂记',kind:'history',condition:''},
  ]);
  const {book,cache}=f.build();
  const {entries}=previewLine(book,cache,{});

  const verifiedInterval=byTitle(entries,'三年前的核对事件');
  verifiedInterval.row.story={kind:'main',reason:'人工核对：当下回忆中的主线'};
  const verifiedNote=byTitle(entries,'核对主线线索');
  verifiedNote.row.story={kind:'main',reason:'核对为主线'};
  const verifiedSide=byTitle(entries,'核对支线线索');
  verifiedSide.row.story={kind:'side',reason:'核对为支线'};
  const baselineMain=byTitle(entries,'旧顺位主线线索');
  baselineMain.row.story={kind:'main',reason:'历史保存主线'};
  byTitle(entries,'未核对的旧事').row.story={kind:'main',reason:'来自剧情章节，未见独立支线、档案或作品内情节标记。'};

  const preferred=chapterOrder(book,cache,entries);
  const titles=(ids:string[])=>ids.map(id=>entries.find(e=>e.row.id===id)!.row.title);
  expect(titles(preferred)).toEqual(['正常起航','三年前的核对事件','核对主线线索']);
  expect(preferred).not.toContain(verifiedSide.row.id);
  expect(preferred).not.toContain(byTitle(entries,'未核对的旧事').row.id);
  expect(preferred).not.toContain(byTitle(entries,'未核对杂记').row.id);

  // Passing baseline explicitly includes baselineMain in chapterOrder
  const withBaseline=chapterOrder(book,cache,entries,new Set([baselineMain.row.id]));
  expect(withBaseline).toContain(baselineMain.row.id);

  // Even with 3-arg chapterOrder, previewOrder keeps an un-omitted main row already in previous.ids
  const prevOrder={version:1 as const,ids:[baselineMain.row.id,byTitle(entries,'正常起航').row.id],startId:baselineMain.row.id};
  const merged=previewOrder({enabled:true,previous:prevOrder,retained:[],preferred},entries);
  expect(merged?.ids[0]).toBe(baselineMain.row.id);
  expect(merged?.startId).toBe(baselineMain.row.id);

  // Reclassifying baselineMain to side or omitting it removes it from previewOrder
  const reclassed=entries.map(e=>e===baselineMain?{...e,row:{...e.row,story:{kind:'side' as const,manual:true,reason:'改支线'}}}:e);
  expect(previewOrder({enabled:true,previous:prevOrder,retained:[],preferred},reclassed)?.ids).not.toContain(baselineMain.row.id);
  const omitted=entries.map(e=>e===baselineMain?{...e,omit:true}:e);
  expect(previewOrder({enabled:true,previous:prevOrder,retained:[],preferred},omitted)?.ids).not.toContain(baselineMain.row.id);
});

// Minimal DOM stub for exercising lineEditor in Node vitest environment.
class FakeOption{
  textContent:string;value:string;disabled=false;selected=false;
  constructor(text='',value=''){this.textContent=text;this.value=value;}
}
const unesc=(s:string)=>s.replaceAll('&quot;','"').replaceAll('&gt;','>').replaceAll('&lt;','<').replaceAll('&amp;','&');
class FakeEl{
  className='';textContent='';value='';checked=false;disabled=false;hidden=false;label='';scrollTop=0;
  dataset:Record<string,string>={};parentElement:FakeEl|null=null;
  children:FakeEl[]=[];options:FakeOption[]=[];validity='';
  oninput:((ev:{target:FakeEl})=>void)|null=null;
  onchange:(()=>void)|null=null;
  onclick:((ev:{target:FakeEl})=>void)|null=null;
  private _html='';private bySel=new Map<string,FakeEl>();private allSel=new Map<string,FakeEl[]>();
  classList={add:(..._:string[])=>{},remove:(..._:string[])=>{}};
  constructor(public tagName:string){}
  setCustomValidity(msg:string){this.validity=msg;}
  append(...nodes:any[]){for(const n of nodes){if(n instanceof FakeEl)n.parentElement=this;this.children.push(n);}}
  prepend(node:any){if(node instanceof FakeEl)node.parentElement=this;if(node instanceof FakeOption)this.options.unshift(node);this.children.unshift(node);}
  replaceChildren(){this.children=[];this.options=[];this._html='';this.bySel.clear();this.allSel.clear();}
  set innerHTML(html:string){
    this._html=html;this.bySel.clear();this.allSel.clear();
    if(html.includes('al-selector')){
      const input=new FakeEl('input'),select=new FakeEl('select'),small=new FakeEl('small'),
        list=new FakeEl('div'),edit=new FakeEl('div'),sel=new FakeEl('div');
      this.bySel.set('input',input);this.bySel.set('select',select);this.bySel.set('small',small);
      this.bySel.set('.al-list',list);this.bySel.set('.al-edit',edit);this.bySel.set('.al-selector',sel);
    }else if(html.includes('推进方式')){
      const l1=new FakeEl('label'),l2=new FakeEl('label'),s1=new FakeEl('select'),s2=new FakeEl('select');
      s1.parentElement=l1;s2.parentElement=l2;
      this.allSel.set('select',[s1,s2]);
    }else if(this.tagName==='select'){
      this.options=[...html.matchAll(/<option\s+value="([^"]*)"[^>]*>([\s\S]*?)<\/option>/g)]
        .map(m=>new FakeOption(unesc(m[2]),unesc(m[1])));
    }else if(html.includes('al-return')){
      for(const cls of ['.al-return','.al-reset','.al-badge','.al-kind','.al-cause','.al-moved']){
        const el=new FakeEl(cls.includes('return')||cls.includes('reset')?'button':'div');
        this.bySel.set(cls,el);
      }
      for(const m of html.matchAll(/<(input|textarea|select)([^>]*)>/g)){
        const attrs=m[2],f=attrs.match(/data-f="([^"]+)"/)?.[1];
        if(!f)continue;
        const el=new FakeEl(m[1]);
        el.dataset.f=f;
        const val=attrs.match(/value="([^"]*)"/)?.[1];
        if(val!==undefined)el.value=unesc(val);
        el.checked=/\bchecked\b/.test(attrs);
        if(m[1]==='textarea'){
          const body=html.match(new RegExp(`<textarea[^>]*data-f="${f}"[^>]*>([\\s\\S]*?)</textarea>`))?.[1]??'';
          el.value=unesc(body);
        }
        this.bySel.set('[data-f='+f+']',el);
      }
    }
  }
  get innerHTML(){return this._html;}
  querySelector(sel:string):any{
    if(sel===':invalid'){
      for(const [k,el] of this.bySel)if(k.startsWith('[data-f=')&&el.validity)return el;
      return null;
    }
    if(this.bySel.has(sel))return this.bySel.get(sel);
    if(sel.startsWith('option[value=')){
      const v=sel.slice(13,-1);
      return this.children.find(c=>c instanceof FakeOption&&c.value===v)||new FakeOption('',v);
    }
    return null;
  }
  querySelectorAll(sel:string):any[]{return this.allSel.get(sel)||[];}
}

const origDoc=globalThis.document,origOpt=(globalThis as any).Option;
afterEach(()=>{(globalThis as any).document=origDoc;(globalThis as any).Option=origOpt;});
function installDom(){
  (globalThis as any).document={createElement:(tag:string)=>new FakeEl(tag)};
  (globalThis as any).Option=FakeOption;
}

it('lineEditor handles empty entries, adds type="button", avoids undefined timeNote, and keeps done prefix on title edit',()=>{
  installDom();
  const f=makeBook();
  f.add('第一章',[{name:'已完成幕'},{name:'待推进幕'}]);
  const {book,cache}=f.build();
  const {entries}=previewLine(book,cache,{});
  classifyEntries(book,entries);

  // 1. Empty entries must not throw
  const emptyRoot=new FakeEl('div'),emptyYes=new FakeEl('button');
  const collectEmpty=lineEditor(emptyRoot as any,emptyYes as any,book,[],true);
  expect(emptyYes.disabled).toBe(true);
  expect(collectEmpty().selected).toEqual([]);
  const emptyContainer=emptyRoot.children[0];
  expect(emptyContainer.querySelector('.al-edit').innerHTML).toBe('');

  // 2. Non-empty entries: timeNote without full-width space, button types, and done prefix
  entries[0].row.timeNote='日期 · AI 推定';
  entries[0].row.tick=2*1440+9*60+30; // D2 09:30
  const ids=entries.map(e=>e.row.id);
  const root=new FakeEl('div'),yes=new FakeEl('button');
  const collect=lineEditor(root as any,yes as any,book,entries,true,undefined,{
    enabled:true,retained:[],preferred:ids,done:new Set([ids[0]]),
  });
  const container=root.children[0];
  const editorEl:FakeEl=container.querySelector('.al-edit');
  expect(editorEl.innerHTML).toContain('<button type="button" class="al-return">');
  expect(editorEl.innerHTML).toContain('<button type="button" class="al-reset">');

  // Edit clock only when timeNote has no full-width space
  const timeInput:FakeEl=editorEl.querySelector('[data-f=time]');
  timeInput.value='11:45';
  editorEl.oninput!({target:timeInput});
  expect(entries[0].row.timeNote).toBe('日期 · AI 推定　时刻 · 手动修改');

  // Edit day only when timeNote has no full-width space -> must NOT contain 'undefined'
  entries[0].row.timeNote='日期 · AI 推定';
  const dayInput:FakeEl=editorEl.querySelector('[data-f=day]');
  dayInput.value='D5';
  editorEl.oninput!({target:dayInput});
  expect(entries[0].row.timeNote).toBe('日期 · 手动修改');
  expect(entries[0].row.timeNote).not.toContain('undefined');

  // Edit both day and clock when timeNote has no full-width space
  entries[0].row.timeNote='日期 · AI 推定';
  dayInput.value='D6';
  timeInput.value='14:15';
  editorEl.oninput!({target:dayInput});
  expect(entries[0].row.timeNote).toBe('日期 · 手动修改　时刻 · 手动修改');

  // Edit day only on empty timeNote / clock only on empty timeNote
  entries[0].row.timeNote='';
  dayInput.value='D7';
  editorEl.oninput!({target:dayInput});
  expect(entries[0].row.timeNote).toBe('日期 · 手动修改');
  entries[0].row.timeNote='';
  timeInput.value='16:00';
  editorEl.oninput!({target:timeInput});
  expect(entries[0].row.timeNote).toBe('时刻 · 手动修改');

  // Edit day only on standard 2-part timeNote keeps clock part
  entries[0].row.timeNote='日期 · AI 推定　时刻 · 原文';
  dayInput.value='D8';
  editorEl.oninput!({target:dayInput});
  expect(entries[0].row.timeNote).toBe('日期 · 手动修改　时刻 · 原文');

  // Edit title on a completed (done) row keeps '已发生 · ' prefix in start <select>
  const entries2=previewLine(book,cache,{}).entries;
  classifyEntries(book,entries2);
  const root2=new FakeEl('div'),yes2=new FakeEl('button');
  const ids2=entries2.map(e=>e.row.id);
  lineEditor(root2 as any,yes2 as any,book,entries2,true,undefined,{
    enabled:true,retained:[],preferred:ids2,done:new Set([ids2[0]]),
  });
  const c2=root2.children[0];
  const modeEl=c2.querySelector('.al-selector').children[0];
  const startSel:FakeEl=modeEl.querySelectorAll('select')[1];
  const ed2:FakeEl=c2.querySelector('.al-edit');
  const titleInput:FakeEl=ed2.querySelector('[data-f=title]');
  titleInput.value='改名后的幕';
  ed2.oninput!({target:titleInput});
  expect(startSel.options[0].textContent).toBe('1 · 已发生 · 改名后的幕');
  expect(startSel.options[1].textContent).toBe('2 · 待推进幕');

  // Switch active to incomplete entry via start.onchange and edit title -> no done prefix
  startSel.value=ids2[1];
  startSel.onchange!();
  const titleInput2:FakeEl=ed2.querySelector('[data-f=title]');
  titleInput2.value='改名后的待推进幕';
  ed2.oninput!({target:titleInput2});
  expect(startSel.options[1].textContent).toBe('2 · 改名后的待推进幕');
  expect(collect().selected.length).toBe(2);
});
