import {it,expect,vi,describe,afterEach} from 'vitest';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {ROOT} from './helpers';
import {makeEngine,tick} from './fake';
import {assetRows,sha256,DEFAULT_SETTINGS,type SourceEntry} from '../../src/core';
import {searchRows} from '../../src/v2/search-index';
import {binding,credentialLabel} from '../../src/hosts/sillytavern/live-recall';
import {consult} from '../../src/hosts/sillytavern/workshop-ai';
import {assetInquiry,assetWish,checkAssetProposal,locateAssets} from '../../src/hosts/sillytavern/workshop-assets';
import {addThread,currentThread,emptyBook,remember,proposalBase,restorable} from '../../src/hosts/sillytavern/workshop-history';
import {Recording,outcome,report} from '../../src/hosts/sillytavern/monitor-model';
import type {StHost} from '../../src/hosts/sillytavern/st';
import type {Archive} from '../../src/hosts/sillytavern/workshop-session';

afterEach(()=>vi.unstubAllGlobals());
const signal=new AbortController().signal,quiet=()=>{};
const edit={id:'settings',field:'maxRepairs',before:'2',after:'3'};
async function setup(){
  const {engine,host,model}=makeEngine();
  await engine.bind(readFileSync(join(ROOT,'examples','demo','demo.canon.json'),'utf8'),{startTick:tick(1,9,30),mode:'new'});
  host.addUser('Check the pier.');
  await engine.reconcile('test');
  const c=engine.campaign()!;
  c.sessionId='test';c.branchId='one';c.saveToken='sv';
  const chat=host.chat.map(m=>({get mes(){return m.text;},set mes(v:string){m.text=v;}}));
  const st=host as unknown as StHost;
  st.verifySaved=async()=>({ok:true,detail:'ok'});
  st.workshopHash=(e:SourceEntry,text:string)=>sha256(e.role+'\0'+text);
  vi.stubGlobal('__CANON_CHECKPOINT__',binding(host.chatId()!,c.sessionId,c.branchId,c.packHash));
  vi.stubGlobal('SillyTavern',{getContext:()=>({getRequestHeaders:()=>({}),chat})});
  const mod=await import('../../src/hosts/sillytavern/workshop-session');
  let rows:Awaited<ReturnType<Archive['load']>>=[];
  const store:Archive={load:async()=>structuredClone(rows),put:async r=>{rows=structuredClone(r);}};
  const open=()=>new mod.Session(engine,st,[],store);
  return {st,c,engine,host,model,store,open,session:open(),...mod};
}
describe('checkpoint workshop',()=>{
  it('rejects existing workshop proposals after changes to bridge settings or selected variables',async()=>{
    const {st,open,session}=await setup();
    const state={stamp:'one',money:true,items:false,context:'',rows:[],floor:0,swipe:0};
    st.cardBridge=()=>state;
    expect(()=>session.verify()).toThrow('桥接方案');
    const current=open();
    const plan=await current.preview([edit],signal,false,quiet);
    state.stamp='two';
    await expect(current.commit(plan,signal,{})).rejects.toThrow('桥接方案');
    expect(st.getCampaign()!.revision).toBeLessThan(plan.data.revision);
  });
  it('keeps the verified save on index mismatch and retries the index without another write',async()=>{
    const {st,session,host,engine,c,open}=await setup();
    const cp=await import('../../src/hosts/sillytavern/checkpoint');
    const {outcome}=await import('../../src/hosts/sillytavern/monitor-model');
    const ops=Array.from({length:15},(_,i)=>({op:'register',name:'物品'+i,owner:session.draft.actors[0].id,...(i<3?{slot:'部位'+i}:{})}));
    const plan=await session.preview([{id:'assets',field:'操作',before:'',after:JSON.stringify(ops)}],signal,false,quiet);
    let mode='old';
    const send=vi.fn(async(url:string,opts:RequestInit)=>{
      expect(url).toBe('/api/plugins/canon-memory/search');
      const {scope,terms,readIds}=JSON.parse(String(opts.body));
      expect([terms,readIds]).toEqual([[],[]]);
      const saved=engine.campaign()!,rows=searchRows(saved.ledgerRecords),assets=mode==='old'?[]:assetRows(saved);
      return Response.json({scope,revision:saved.revision,proof:sha256(JSON.stringify(rows)),count:rows.length,hits:[],
        assetCount:assets.length,assetProof:mode==='tampered'?'invalid':sha256(JSON.stringify(assets))});
    });
    vi.stubGlobal('fetch',send);
    const saves=host.saves;
    const reason=await session.commit(plan,signal,DEFAULT_SETTINGS);
    expect(reason).toContain('存档 30 条，索引 0 条');
    const latest=cp.monitorCenter(st)!.latest!;
    expect(outcome(latest)).toBe('写入成功 · 索引待同步');
    expect(latest.steps.find(s=>s.key==='db_sync')?.state).toBe('fallback');
    expect(cp.syncWarningFor(open().source)).toBe(reason);
    expect(engine.campaign()!.revision).toBe(c.revision+1);
    expect(engine.campaign()!.assetJournal).toHaveLength(1);
    expect(await open().available()).toBeDefined();
    mode='tampered';
    expect(await cp.syncSavedIndex(st,plan.data)).toContain('存档 30 条，索引 30 条');
    mode='ok';
    expect(await cp.syncSavedIndex(st,plan.data)).toBe('');
    expect(cp.syncWarningFor(plan.data)).toBe('');
    expect(send).toHaveBeenCalledTimes(3);
    expect(host.saves).toBe(saves+1);
    expect(engine.campaign()!.assetJournal).toHaveLength(1);
  });
  it('explains a server rule conflict without resending or replaying the proposal',async()=>{
    const {st,c,host}=await setup();
    const cp=await import('../../src/hosts/sillytavern/checkpoint');
    const saves=host.saves;
    const send=vi.fn(async()=>new Response(null,{status:409}));
    vi.stubGlobal('fetch',send);
    expect(await cp.syncSavedIndex(st,c)).toContain('资产规则版本不一致');
    expect(send).toHaveBeenCalledTimes(1);
    expect(host.saves).toBe(saves);
  });
  it('pins Flash to JSON across three simultaneous searches, a follow-up read and initial assets',async()=>{
    const {session,c}=await setup(),actor=session.draft.actors[0];
    session.choice={model:'flash',mode:'tools'};
    let n=0;
    const send=vi.fn(async(url:string,req:RequestInit)=>{
      if(url==='/api/secrets/read')return Response.json({api_key_deepseek:[{label:credentialLabel,id:'test'}]});
      const body=JSON.parse(String(req.body));
      expect(body.tools).toBeUndefined();
      expect(body.json_schema.value.oneOf[1].properties.edits.items.properties.after.type).toBe('array');
      const user=JSON.parse(body.messages[1].content);
      expect(body.messages[0].content).toContain('不要转义');
      ++n;
      if(n===2)expect(user.chain.at(-1).hits).toHaveLength(3);
      if(n===3)expect(user.chain.at(-1).reads[0].values.原文.text).toContain('pier');
      const content=JSON.stringify(n===1?{search:['资产','行囊','余额'].map(q=>({q,group:'聊天'}))}:n===2?{read:[{id:'m1',field:'原文'}]}:{
        answer:'核对后拟登记',edits:[{id:'assets',field:'操作',before:'',after:[
          {op:'register',owner:actor.id,name:'外衣',slot:'上身',count:1,note:'#1'},
          {op:'open',owner:actor.id,name:'钱包',currency:'单位',amount:'7200000000',note:'#1'},
        ]}]});
      return Response.json({choices:[{message:{content},finish_reason:'stop'}]});
    });
    vi.stubGlobal('fetch',send);
    const res=await session.ask(assetWish(actor,'init'),['assets','owner/'+actor.id],[],signal,quiet);
    expect(n).toBe(3);expect(res.edits).toHaveLength(1);
    expect(JSON.parse(res.edits[0].after)).toHaveLength(2);
    expect(c.assetJournal?.length||0).toBe(0);
  });
  it('keeps explicitly selected Flash tools intact when the host formats response.json as story text',async()=>{
    const {session}=await setup();
    session.choice={model:'flash',mode:'native'};
    let n=0;
    vi.stubGlobal('fetch',async(url:string,req:RequestInit)=>{
      if(url==='/api/secrets/read')return Response.json({api_key_deepseek:[{label:credentialLabel,id:'test'}]});
      const body=JSON.parse(String(req.body));
      expect(body.tools).toHaveLength(3);expect(body.json_schema).toBeUndefined();
      const search=['a','b','c'].map(q=>({q}));
      const tool_calls=search.map(({q})=>({function:{name:'canon_search',arguments:JSON.stringify({q:'second '+q})}}));
      const message=++n===1?{content:JSON.stringify({search})}:n===2?{content:'',tool_calls}:{content:'{"answer":"done","edits":[]}'};
      const r=Response.json({choices:[{message,finish_reason:n===2?'tool_calls':'stop'}]});
      if(n===2)r.json=async()=>({choices:[{message:{content:'second a second b second c'},finish_reason:'stop'}]});
      return r;
    });
    expect((await session.ask('check',[],[],signal,quiet)).answer).toBe('done');
    expect(n).toBe(3);
  });
  it('keeps preset tool conversion out of automatic story queries and rejects flattened calls',async()=>{
    const {session}=await setup();
    const ctx=(globalThis as any).SillyTavern.getContext();
    const send=vi.fn().mockResolvedValueOnce({choices:[{message:{content:JSON.stringify({read:[{id:'settings'}]})}}]})
      .mockResolvedValueOnce({choices:[{message:{content:JSON.stringify({answer:'test',edits:[edit]})}}]})
      .mockResolvedValueOnce({choices:[{message:{content:'settings\n\n资产流水'}}]})
      .mockResolvedValueOnce({choices:[{message:{tool_calls:[{function:{name:'canon_read',arguments:'{"id":"settings"}'}}]}}]})
      .mockResolvedValueOnce({choices:[{message:{tool_calls:[{function:{name:'canon_propose',arguments:JSON.stringify({answer:'test',edits:[edit]})}}]}}]});
    vi.stubGlobal('SillyTavern',{getContext:()=>({...ctx,mainApi:'openai',generateTaskSenders:{sendOpenAIRequest:send}})});
    expect((await session.ask('test',[],[],signal,quiet)).edits).toHaveLength(1);
    expect(send.mock.calls[0][3]).toMatchObject({tools:[],replaceTools:true,requestScope:'extension_internal'});
    session.choice.mode='native';
    await expect(session.ask('test',[],[],signal,quiet)).rejects.toThrow('预设');
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.calls[2][3].tools).toHaveLength(3);
    expect((await session.ask('test',[],[],signal,quiet)).edits).toHaveLength(1);
  });
  it('supplies late inventory fields from selected replies in the first bounded request',async()=>{
    const {session}=await setup(),draft=session.draft;
    const actor={id:'test',name:'玩家',kind:'person',player:true};
    draft.actors=[actor];
    const e=(index:number,text:string)=>({...session.entries[0],index,text,role:'gm' as const});
    draft.entries=[e(1,'曾经归还了相机。'),e(2,'过去'),e(3,'昨天'),e(4,'今天'),e(5,'文'.repeat(6836)+'<status>持有金 32 元\n行囊：笔记本</status><story_driver>获得假的物品</story_driver>')];
    const info=assetInquiry(draft,assetWish(actor,'init'),['owner/test'])!;
    expect(info.facts.候选依据[0]).toMatchObject({id:'m5',start:6836});
    expect(info.facts.已扫描楼层).toBe(5);
    expect(locateAssets(draft.entries,actor,'turn').scanned).toBe(3);
    expect(locateAssets([e(6,'正文'.repeat(2700)+'<custom>背包：书</custom>')],actor,'audit').rows[0].text).toContain('背包：书');
    const result=await consult(draft.sheets,'查询',[],[],async(_,input)=>{
      expect(input).toContain('持有金 32 元');expect(input).toContain('行囊：笔记本');
      expect(input).not.toContain('获得假的物品');expect(input).not.toContain('文'.repeat(100));
      expect(JSON.parse(input).characters).toBeLessThan(28000);
      return '{"answer":"checked","edits":[]}';
    },quiet,info);
    expect(result.sources).toContain('m5');
    const item={op:'register',owner:actor.id,name:'书',note:'#5'};
    const change=(...ops:object[])=>checkAssetProposal(info,[{id:'assets',field:'操作',before:'',after:JSON.stringify(ops)}]);
    expect(()=>change(item,item)).toThrow('同名');
    expect(()=>change({...item,owner:'other'})).toThrow('选中对象');
    expect(()=>change({...item,op:'expense'})).toThrow('不结算交易');
    expect(()=>change({...item,note:''})).toThrow('依据');
  });
  it('does not treat mixed or repeated lookup requests as a complete response',async()=>{
    const {session}=await setup();
    const ask=(response:unknown)=>consult(session.draft.sheets,'test',[],[],async()=>JSON.stringify(response),quiet);
    await expect(ask({answer:'已处理',read:[{id:'m1'}]})).rejects.toThrow('同时请求');
    await expect(ask({search:[{q:'x'}]})).rejects.toThrow('重复');
    let n=0;
    await expect(consult(session.draft.sheets,'test',[],[],async()=>JSON.stringify({search:[{q:String(++n)}]}),quiet)).rejects.toThrow('上限');
    expect(n).toBe(6);
  });
  it('separates local threads and checks pending proposals against messages and outside changes',async()=>{
    const {session}=await setup(),{sheets}=session.draft;
    const book=emptyBook(),t=currentThread(book);
    remember(t,{who:'你',body:'token=private'});
    expect(t.lines[0].body).not.toContain('private');
    t.pending={base:proposalBase(session.id,sheets,[edit]),edits:[edit]};
    expect(restorable(t,session.id,sheets)).toBe(true);
    addThread(book);expect(currentThread(book).lines).toHaveLength(0);
    expect(restorable(t,'swiped',sheets)).toBe(false);
    sheets.get('settings')!.values.maxRepairs='4';
    expect(restorable(t,session.id,sheets)).toBe(false);
  });
  it('distinguishes queries, proposed edits, previews, writes and failures in reports',()=>{
    for(const [op,step,label] of [['work_query','','无提案'],['work_query','work_propose','等待确认'],['work_preview','','预演通过'],['work_save','','写入成功'],['work_query','failed','失败']]){
      const r=new Recording({op,id:'test',started:Date.now(),revision:1,pack:'1',messages:1},quiet);
      if(step==='work_propose')r.add(step,'ok','待确认');
      r.finish({outcome:step==='failed'?'failed':'committed',revision:1,notes:[]});
      expect(outcome(r.entry)).toContain(label);
      expect(report(r.entry)).toContain(label);
    }
  });
  it('uses the story model without reading the Flash key, supports profiles and blocks unapproved tools',async()=>{
    const {session}=await setup();
    const {openAI,toolResult}=await import('../../src/hosts/sillytavern/workshop-model');
    const ctx=(globalThis as any).SillyTavern.getContext();
    const result=JSON.stringify({answer:'checked',edits:[]});
    const send=vi.fn(async()=>({choices:[{message:{content:result}}]}));
    const raw=vi.fn(async()=>result);
    vi.stubGlobal('SillyTavern',{getContext:()=>({...ctx,generateRaw:raw,ConnectionManagerRequestService:{
      getSupportedProfiles:()=>[{id:'a',name:'other'}],getProfile:()=>({mode:'cc'}),sendRequest:send,
    }})});
    const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
    expect((await session.ask('question',[],[],signal,quiet)).answer).toBe('checked');
    expect(raw).toHaveBeenCalledOnce();
    session.choice={model:'profile:a',mode:'json'};
    expect((await session.ask('question',[],[],signal,quiet)).answer).toBe('checked');
    expect(send).toHaveBeenCalledWith('a',expect.anything(),4096,expect.objectContaining({stream:false}),{});
    expect(fetch).not.toHaveBeenCalled();
    await expect(openAI(signal,undefined,{model:'profile:gone',mode:'tools'})).rejects.toThrow('不存在');
    expect(()=>toolResult([{function:{name:'save_chat',arguments:'{}'}}])).toThrow('仅支持');
    expect(JSON.parse(toolResult([{function:{name:'canon_search',arguments:'{"q":"pier"}'}}])).search[0].q).toBe('pier');
    raw.mockResolvedValueOnce(JSON.stringify({answer:'try',edits:[edit]}));
    session.choice={model:'story',mode:'read'};
    await expect(session.ask('suggest',['settings'],[],signal,quiet)).rejects.toThrow('只读');
  });
  it('reads only requested fields and refuses unseen edits and nonunique replacements',async()=>{
    const {session}=await setup();
    const sheets=session.draft.sheets;
    const ask=(e:typeof edit,selected:string[])=>consult(sheets,'fix',selected,[],async()=>JSON.stringify({answer:'test',edits:[e]}),quiet);
    expect((await ask(edit,['settings'])).edits[0]).toEqual(expect.objectContaining(edit));
    await expect(ask(edit,[])).rejects.toThrow('未查阅');
    await expect(ask({...edit,field:'__proto__'},['settings'])).rejects.toThrow();
    await expect(ask({...edit,after:'<script>bad</script>'},['settings'])).rejects.toThrow();
    await expect(ask({id:'m1',field:'原文',before:'e',after:'E'},['m1'])).rejects.toThrow('不唯一');
    let round=0;
    await consult(sheets,'question',[],[],async(_,user)=>{
      if(++round===1){expect(user).not.toContain('Check the pier');return '{"read":[{"id":"m1"}]}';}
      expect(user).toContain('Check the pier');return '{"answer":"ok"}';
    },quiet);
    expect(round).toBe(2);
  });
  it('previews without writing, swaps once and undoes game settings and overlays',async()=>{
    const {session,host,engine,open}=await setup();
    const s=[...session.draft.sheets.values()].find(s=>s.id.startsWith('entity:'))!;
    const entity=s.id.slice(7),original=engine.basePack().entities.get(entity)!.static_description;
    const before=host.saves;
    const plan=await session.preview([edit,{id:s.id,field:'本局内容',before:original,after:'local only'}],signal,false,quiet);
    expect(host.saves).toBe(before);expect(engine.settings.maxRepairs).toBe(2);
    expect(engine.pack().entities.get(entity)!.static_description).toBe(original);
    await session.commit(plan,signal,DEFAULT_SETTINGS);
    expect(engine.settings.maxRepairs).toBe(3);
    expect(engine.pack().entities.get(entity)!.static_description).toBe('local only');
    expect(engine.basePack().entities.get(entity)!.static_description).toBe(original);
    const next=open(),undo=await next.available();
    expect(undo).toBeDefined();
    const reverse=await next.preview([edit],signal,false,quiet,undo);
    await next.commit(reverse,signal,DEFAULT_SETTINGS);
    expect(engine.settings.maxRepairs).toBe(2);
    expect(engine.pack().entities.get(entity)!.static_description).toBe(original);
  });
  it('rejects stale input, another writer, another branch and unsafe settings',async()=>{
    const {session,host}=await setup();
    await expect(session.preview([{...edit,after:'2000'}],signal,false,quiet)).rejects.toThrow('整数');
    const plan=await session.preview([edit],signal,false,quiet);
    host.writer=false;
    await expect(session.commit(plan,signal,DEFAULT_SETTINGS)).rejects.toThrow('写入权');
    host.writer=true;host.chatIdValue='parent';
    await expect(session.commit(plan,signal,DEFAULT_SETTINGS)).rejects.toThrow('已变');
    host.chatIdValue='chat-1';host.addUser('another message');
    await expect(session.commit(plan,signal,DEFAULT_SETTINGS)).rejects.toThrow('已变');
    expect(host.getCampaign()!.workshopSettings).toBeUndefined();
  });
  it('refuses storage and server failures, restores the original after a failed save',async()=>{
    const {session,engine,host,c,st,store}=await setup();
    const plan=await session.preview([edit],signal,false,quiet);
    st.verifySaved=async()=>({ok:false,detail:'stale'});
    await expect(session.commit(plan,signal,DEFAULT_SETTINGS)).rejects.toThrow('服务器');
    st.verifySaved=async()=>({ok:true,detail:'ok'});
    const put=store.put;
    store.put=async()=>{throw Error('quota');};
    await expect(session.commit(plan,signal,DEFAULT_SETTINGS)).rejects.toThrow('quota');
    store.put=put;host.failNextSaves=1;
    await expect(session.commit(plan,signal,DEFAULT_SETTINGS)).rejects.toThrow('save failure');
    expect(engine.campaign()).toBe(c);
    expect(engine.settings.maxRepairs).toBe(2);
    expect(host.persisted.campaign?.workshopSettings).toBeUndefined();
  });
  it('changes only the selected message variant after paid reanalysis and can undo it',async()=>{
    const {session,engine,host,model,open}=await setup();
    const draft=[{id:'m1',field:'原文',before:'pier',after:'harbor'}];
    session.choice={model:'flash',mode:'tools'};
    const sent=vi.fn(async(url:string,req:RequestInit)=>{
      if(url==='/api/secrets/read')return Response.json({api_key_deepseek:[{label:credentialLabel,id:'my-connection'}]});
      const body=JSON.parse(String(req.body));
      expect(body.secret_id).toBe('my-connection');
      const content=await model.runTask('extract_user',body.messages);
      return Response.json({choices:[{message:{content}}]});
    });
    vi.stubGlobal('fetch',sent);
    await expect(session.preview(draft,signal,false,quiet)).rejects.toThrow('需要重新分析');
    expect(sent).not.toHaveBeenCalled();
    const plan=await session.preview(draft,signal,true,quiet);
    expect(host.chat[1].text).toBe('Check the pier.');
    await session.commit(plan,signal,DEFAULT_SETTINGS);
    expect(host.chat[1].text).toBe('Check the harbor.');
    expect(engine.current!.replay.issue).toBeNull();
    const next=open(),undo=await next.available();
    await next.commit(await next.preview(draft,signal,false,quiet,undo),signal,DEFAULT_SETTINGS);
    expect(host.chat[1].text).toBe('Check the pier.');
  });
  it('writes known memory to the replay source, survives reload, then edits the occurrence',async()=>{
    const {engine,host,session,open}=await setup();
    const who=[...engine.pack().entities.values()].find(x=>x.kind==='person')!.id;
    const first=await session.preview([{id:'new',field:'记忆',before:'',after:JSON.stringify({title:'a promise',account:'the pier',know:who})}],signal,false,quiet);
    await session.commit(first,signal,DEFAULT_SETTINGS);
    await engine.reconcile('reload',{allowModel:false});
    expect(host.getCampaign()!.ledgerRecords.at(-1)?.occurrences?.[0].visibility.knower_ids).toEqual([who]);
    const next=open(),s=[...next.draft.sheets.values()].find(x=>x.values['标题']==='a promise')!;
    await next.commit(await next.preview([{id:s.id,field:'经过',before:'the pier',after:'the docks'}],signal,false,quiet),signal,DEFAULT_SETTINGS);
    await engine.reconcile('again',{allowModel:false});
    expect(host.getCampaign()!.ledgerRecords.at(-1)?.occurrences?.[0].account).toBe('the docks');
  });
  it('preserves swipe alternatives',async()=>{
    const {replaceSelected,session}=await setup();
    const prior=session.entries.slice(0,1),text=prior[0].text;
    const chat=[{mes:text,swipe_id:1,swipes:['other',text]}];
    replaceSelected(chat,prior,[{...prior[0],text:'after'}]);
    expect(chat[0].swipes).toEqual(['other','after']);
  });
});
