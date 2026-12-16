import {describe,it,expect,vi} from 'vitest';
import {scanBooks,type Unit} from '../../src/hosts/sillytavern/atlas-source';
import {plan,execute,item,problems,type Cache,type Send} from '../../src/hosts/sillytavern/atlas-pipeline';
import {atlasDraft} from '../../src/hosts/sillytavern/atlas-pack';
import {encodeWorld,loadWorld,emptyWorld} from '../../src/hosts/sillytavern/world-draft';
import {sandboxHints} from '../../src/core/runtime/context';
import {validatePackText,sha256} from '../../src/core';
import {makeEngine,tick} from './fake';
vi.mock('pg',()=>({default:{}}));
const signal=new AbortController().signal;
const unit=(n:number):Unit=>({lane:'综合',body:'渡船'+n+'已离港。',refs:[{book:'海港',uid:String(n),title:'港口',part:1}],hash:'u'+n,keys:[]});
const many=Array.from({length:21},(_,i)=>unit(i));
function response(stage:string,data:any[]){
  if(stage==='atlas_review')return JSON.stringify({reviews:data.map(({id})=>({id,issues:[]}))});
  return JSON.stringify({entries:data.map(({id,body})=>({id,items:[{name:body.slice(0,50),text:body.slice(0,80),quote:body.slice(0,80),kind:'place'}]}))});
}
const options=(cache:Cache,send:Send,all=many)=>({cache,all,batches:plan(all,cache,'small'),parallel:3,signal,send,progress:async()=>{},model:()=> 'writer',reviewer:'independent'});
const u=unit(1);
function confirmed(){
  const rows=[
    {kind:'person',name:'船主'},{kind:'relation',people:['船主','乘客']},{kind:'org'},{kind:'place'},{kind:'item'},
    {kind:'history',people:['船主'],place:'码头',result:'驶离码头'},
    {kind:'history',condition:'出示通行证'},{kind:'rule'},{kind:'secret',people:['船主']}
  ].map((r,i)=>item({name:'资料'+i,text:u.body,quote:'已离港',keys:['港口'],...r}));
  return {[u.hash]:{reviewed:true,approved:true,items:rows,skip:'',model:'test',issues:['private audit']}};
}
describe('world book atlas',()=>{
  it('scans only selected books, filters scripts/macros, preserves references and only invalidates changed fragments',async()=>{
    const load=vi.fn(async(name:string)=>({entries:[
      {uid:1,comment:'人物',key:['守门人'],content:'{{char}}为{{user}}指路'},
      {uid:2,content:'<script>bad'},{uid:3,content:'hidden',disable:true},{uid:4,content:'{{eval}}'},
      {uid:5,content:'长'.repeat(7600)+name}
    ]}));
    const books=['A','B','C'].map(name=>({name,role:'test',selected:name!=='C'}));
    const scan=await scanBooks({books,title:'松',card:'1',load},signal);
    expect(load).toHaveBeenCalledTimes(2);
    expect(scan).toMatchObject({skipped:4,disabled:2,duplicates:2,errors:[]});
    expect(scan.units).toHaveLength(4);
    expect(scan.units[0].refs).toHaveLength(2);
    expect(scan.units[0]).toMatchObject({lane:'人物关系',body:'松为玩家指路'});
    const cache:Cache={};await execute(options(cache,async(k,l,m)=>response(k,JSON.parse(m[1].content)),scan.units));
    const next=await scanBooks({books,title:'新',card:'1',load},signal);
    expect(plan(next.units,cache).flatMap(b=>b.units)).toEqual([next.units[0]]);
  });
  it('limits calls on 10,000 entries and keeps unselected material out of both stages',async()=>{
    const all=Array.from({length:10000},(_,i)=>unit(i)),cache:Cache={};
    const send:Send=vi.fn(async(k,l,m)=>{
      expect(m[1].content).not.toContain('渡船9999已离港');
      return response(k,JSON.parse(m[1].content));
    });
    const opts=options(cache,send,all);
    expect(opts.batches.length).toBe(2000);
    expect(await execute({...opts,batches:opts.batches.slice(0,12)})).toBe(0);
    expect(send).toHaveBeenCalledTimes(24);
    expect(plan(all,cache,'small')).toHaveLength(1988);
  });
  it('overlaps review with independent extraction, retries only a failed review',async()=>{
    let running=0,peak=0,finished=0,fail=true,calls=0;
    const cache:Cache={};
    const send:Send=async(k,l,m)=>{
      calls++;peak=Math.max(peak,++running);
      await new Promise(r=>setTimeout(r,5));running--;
      if(k==='atlas_extract')finished++;
      else{
        if(fail){expect(finished).toBeLessThan(5);fail=false;return '{"reviews":[]}';}
      }
      return response(k,JSON.parse(m[1].content));
    };
    expect(await execute(options(cache,send))).toBe(1);
    expect(peak).toBeGreaterThan(3);expect(peak).toBeLessThanOrEqual(6);expect(calls).toBe(10);
    expect(plan(many,cache).map(b=>b.reviewOnly)).toEqual([true]);
    expect(await execute(options(cache,send))).toBe(0);expect(calls).toBe(11);
    expect(Object.values(cache).every(b=>b.reviewer==='independent'&&!b.approved)).toBe(true);
    expect(plan(many,cache)).toEqual([]);
  });
  it('rejects duplicate IDs, aborts late responses and never retries on its own',async()=>{
    const cache:Cache={},two=many.slice(0,2);
    const bad=vi.fn(async()=>'{"entries":[{"id":1},{"id":1}]}');
    expect(await execute(options(cache,bad,two))).toBe(1);expect(bad).toHaveBeenCalledOnce();
    const ac=new AbortController();
    await expect(execute({...options(cache,async(k,l,m)=>{ac.abort();return response(k,JSON.parse(m[1].content));},two),signal:ac.signal})).rejects.toThrow();
    expect(cache).toEqual({});
  });
  it('enforces exact evidence, trigger and review checks',()=>{
    expect(problems(item({kind:'quest',name:'支线',text:'命运的齿轮',quote:'编造'}),u)).toHaveLength(4);
    expect(()=>item({kind:'place',text:'{{macro}}'})).toThrow();
    const cache=confirmed();cache[u.hash].reviewed=false;
    expect(()=>atlasDraft('港口',[u],cache)).toThrow(/终审/);
    expect(validatePackText(encodeWorld(emptyWorld())).ok).toBe(false);
  });
  it('builds a native world without disclosing private annotations and without counting quests as history',()=>{
    const d=atlasDraft('港口',[u],confirmed()),w=d.world,text=encodeWorld(d);
    expect(w.events).toHaveLength(1);expect(w.relations).toHaveLength(1);
    expect(w.sandbox?.hints.map(h=>h.kind)).toEqual(['quest','rule','secret']);
    expect(d.checks![w.events[0].id].day).toBe('fill');
    expect(text).not.toMatch(/private audit|"quote"|"checks"|"reviewed"/);
    expect(loadWorld(text).world).toEqual(w);
    expect(encodeWorld(atlasDraft('港口',[u],confirmed()))).toBe(text);
    const inp:any={pack:{pack:w},present:[],playerScope:['港口'],sceneLabel:'',retrieval:{entities:new Map()},index:{entityName:()=> '船主',state:{occurrences:new Map()}}};
    expect(sandboxHints(inp)).toHaveLength(2);
    inp.present=['p'];expect(sandboxHints(inp)).toHaveLength(3);
    inp.index.state.occurrences.set('1',{title:'资料6'});
    expect(sandboxHints(inp).join('')).not.toContain('资料6');
    inp.playerScope=[];expect(sandboxHints(inp)).toEqual([]);
  });
  it('binds an eventless sandbox without inventing a timeline',async()=>{
    const cache=confirmed();cache[u.hash].items=cache[u.hash].items.filter(r=>r.kind!=='history');
    const d=atlasDraft('港口',[u],cache);
    const {engine}=makeEngine();
    await engine.bind(encodeWorld(d),{startTick:tick(0,9,30),mode:'new'});
    expect(engine.campaign()?.enabled).toBe(true);
    expect(d.world.events).toHaveLength(0);
  });
  it('scopes the library to the configured owner and card and validates all writes',async()=>{
    const {registerAtlas}=await import('../../server/canon-memory/index.mjs');
    const db=new Map<string,any>();
    let handler:any;
    const query=vi.fn(async(sql:string,params:any[]=[])=>{
      const [owner,card,digest,body]=params;
      if(sql.includes('INSERT'))db.set(owner+card,{digest,body});
      return {rows:db.has(owner+card)?[db.get(owner+card)]:[]};
    });
    registerAtlas({post:(_:string,fn:any)=>{handler=fn;}},{query},{owner:'owner'});
    const req=(body:any,handle='owner')=>handler({user:{profile:{handle},directories:{chats:'x'}},body},{set(){},sendStatus:(n:number)=>n,json:(x:any)=>x});
    const card=sha256('A'),text=encodeWorld(atlasDraft('港口',[u],confirmed())),save={action:'save',card,text};
    expect(await req(save,'other')).toBe(403);
    expect(await req({...save,card:'bad'})).toBe(400);
    expect(await req({...save,text:'{}'})).toBe(422);
    expect(await req({...save,original:'private'})).toBe(400);
    expect(query).not.toHaveBeenCalled();
    expect(await req(save)).toEqual({digest:sha256(JSON.stringify(text))});
    expect(await req({action:'read',card:sha256('B')})).toEqual({text:null});
    expect(await req({action:'read',card})).toEqual({text});
  });
});
