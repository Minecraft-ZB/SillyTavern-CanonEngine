import {afterEach,describe,expect,it,vi} from 'vitest';
import {decodeAtlasText,parseSubmission,atlasCalls,presetText,reviewOverhead,defaultChannel,usageInfo,routeInfo,submitResult,applyChannel} from '../../src/hosts/sillytavern/atlas-channel';
import {openAI} from '../../src/hosts/sillytavern/workshop-model';
import {AtlasRun} from '../../src/hosts/sillytavern/atlas-run';
afterEach(()=>vi.unstubAllGlobals());
const profile={api:'deepseek',name:'资料',id:'ds',mode:'cc',model:'deepseek-flash','secret-id':'mock'};
function setup(extra={}){
  const p={...profile,...extra};
  const c={mainApi:'openai',chatCompletionSettings:{chat_completion_source:'other'},getChatCompletionModel:()=>'writer',
    ConnectionManagerRequestService:{getSupportedProfiles:()=>[p],getProfile:()=>p,sendRequest:vi.fn()},
    generateTaskSenders:{sendOpenAIRequest:vi.fn()},getRequestHeaders:()=>({'Content-Type':'application/json'})};
  vi.stubGlobal('SillyTavern',{getContext:()=>c});
  const ac=new AbortController();
  const q=new AtlasRun({calls:4,usd:0,rpm:0,retries:0,timeout:15,split:true},ac.signal,{scout:1,extract:1,review:1});
  const channels={extract:{...defaultChannel,prefix:'前置例子',tools:true},review:{...defaultChannel,effort:'high' as const},scout:defaultChannel};
  const settings={timeout:15,charge:q.charge,record:q.record,channels};
  const send=()=>openAI(ac.signal,undefined,{model:'profile:ds',mode:'json'},false,settings);
  return {c,p,q,ac,settings,send};
}
const prompt=[{role:'system',content:'测试'},{role:'user',content:'[]'}];
describe('scoped world book requests',()=>{
  it('reads the current tool even when the reply text is empty, including native provider blocks',()=>{
    const name='canon_atlas_extract',args={entries:[{id:1,items:[],skip:'仅标题'}]};
    for(const v of [
      {candidates:[{content:{parts:[{functionCall:{name,args}}]}}]},
      {output:[{type:'function_call',name,arguments:JSON.stringify(args)}]},
      {content:[{type:'tool_use',name,input:args}]},
      {choices:[{message:{content:'',function_call:{name,arguments:args}}}]}
    ])expect(JSON.parse(submitResult('extract',atlasCalls(v)))).toEqual(args);
    expect(parseSubmission('<function=canon_atlas_extract>\n'+JSON.stringify(args)+'\n</function>','extract')).toEqual(args);
    expect(parseSubmission('{"entries":[{"skip":"一\n二"}]}]}','extract')).toEqual({entries:[{skip:'一\n二'}]});
    for(const raw of ['<function=canon_propose>{}</function>','{}{}','{"entries":[', '预设文字 {"entries":[]}','{"entries":[]} 解释'])
      expect(()=>parseSubmission(raw,'extract')).toThrow();
  });
  it('stops before sending if the host delivery adapter is missing, with no retry',async()=>{
    vi.stubGlobal('__lukerFetchProxyDisposer',()=>{});
    const sendSpy=vi.fn();vi.stubGlobal('XMLHttpRequest',sendSpy);
    const {q,send}=setup(),sender=await send();
    await expect(q.call('extract','1',()=>sender('atlas_extract',prompt,0))).rejects.toThrow(/未就绪/);
    expect(q.reason).toMatch(/未发送/);
    expect(sendSpy).not.toHaveBeenCalled();
  });
  it('keeps text-only profiles available with the default tool setting',async()=>{
    const {c,send}=setup({mode:'tc'});
    const spy=c.ConnectionManagerRequestService.sendRequest.mockResolvedValue('{"entries":[]}');
    expect(await (await send())('atlas_extract',prompt,0)).toEqual('{"entries":[]}');
    expect(spy.mock.calls[0][4]).toEqual({});
    expect(spy.mock.calls[0][1][0].content).not.toContain('canon_atlas_extract');
  });
  it('imports enabled system text in preset order without importing credentials, tools or scripts',()=>{
    const prompts=[{identifier:'a',role:'system',content:'A'},{identifier:'b',role:'system',content:'B'},
      {identifier:'x',role:'assistant',content:'ignore'},{identifier:'z',role:'system',content:'disabled'}];
    const order=['b','z','x','a'].map(identifier=>({identifier,enabled:identifier!=='z'}));
    expect(presetText(JSON.stringify({prompts,prompt_order:[{order}],scripts:['ignore'],tools:[{}]}),true)).toBe('B\n\nA');
    expect(()=>presetText('{"url":"unused"}',true)).toThrow();
    expect(presetText(' normal ',false)).toBe('normal');
    expect(defaultChannel.tools).toBe(true);
    expect(reviewOverhead({...defaultChannel,tools:false})).toBe(0);
    expect(reviewOverhead({...defaultChannel,prefix:'rules',tools:true})).toBeGreaterThan(30);
  });
  it('uses an isolated request without a length override, submits only its tool and measures reasoning', async()=>{
    const {q,send,c}=setup();
    let body:any;
    vi.stubGlobal('fetch',()=>{throw Error('foreign fetch hook');});
    vi.stubGlobal('XMLHttpRequest',class {
      open(m:string,u:string){expect([m,u]).toEqual(['POST','/api/backends/chat-completions/generate']);}
      setRequestHeader(){}
      getResponseHeader(){return null;}
      status=200;
      responseText=JSON.stringify({choices:[{message:{tool_calls:[{function:{name:'canon_atlas_extract',arguments:'{"entries":[]}'}}]},finish_reason:'tool_calls'}],usage:{prompt_tokens:50,completion_tokens:36,completion_tokens_details:{reasoning_tokens:20}}});
      onload!:()=>void;onloadend!:()=>void;
      send(raw:string){body=JSON.parse(raw);this.onload();this.onloadend();}
    });
    const sender=await send();
    expect(await sender('atlas_extract',prompt,0)).toBe('{"entries":[]}');
    expect(body).toMatchObject({secret_id:'mock',model:'deepseek-flash',reasoning_effort:'off',stream:false});
    expect(body.max_tokens).toBeUndefined();
    expect(body.messages[0].content).toMatch(/^前置例子/);
    expect(body.tools.map((t:any)=>t.function.name)).toEqual(['canon_atlas_extract']);
    expect(q.estimated).toBe(1);expect(q.usage()).toMatch(/推理 20 · 答复 16/);expect(q.ignored).toBe(1);
    expect(q.receipts.join('')).not.toMatch(/前置例子|mock/);
    expect(c.generateTaskSenders.sendOpenAIRequest).not.toHaveBeenCalled();
  });
  it('preserves proxy policy and only applies the stage override to a dedicated profile',async()=>{
    const {c,send}=setup({proxy:'route'});
    const spy=c.ConnectionManagerRequestService.sendRequest.mockResolvedValue({choices:[{message:{content:'{}'}}]});
    const sender=await send();
    await sender('atlas_review',prompt,777);
    const [,messages,n,,overrides]=spy.mock.calls[0];
    expect(n).toBe(777);expect(overrides).toMatchObject({reasoning_effort:'high',tool_choice:'auto'});
    expect(messages[0].content).toContain('canon_atlas_review');
    await sender('atlas_scout',prompt,0);
    expect(spy.mock.calls[1][2]).toBeUndefined();expect(spy.mock.calls[1][4]).toMatchObject({reasoning_effort:'off',tool_choice:'auto'});
    expect(c.chatCompletionSettings).toEqual({chat_completion_source:'other'});
  });
  it('prefers existing connection controls and never turns off thinking-only models',()=>{
    const {c,p}=setup();
    for(const key of ['rpm-limit','network-proxy','custom-include-body','request-timeout-ms','base-url']){
      const r=routeInfo({ConnectionManagerRequestService:{getProfile:()=>({...p,[key]:'configured'})}},'profile:ds',defaultChannel);
      expect(r.direct).toBe(false);
    }
    p.model='deepseek-reasoner';
    expect(routeInfo(c,'profile:ds',defaultChannel).effort).toBe('auto');
    expect(routeInfo(c,'story',{...defaultChannel,effort:'off'}).effort).toBe('auto');
    p.api='custom';p.model='writer';
    expect(routeInfo(c,'profile:ds',defaultChannel)).toMatchObject({direct:false,effort:'auto'});
  });
  it('leaves ordinary workshop calls unchanged and keeps tool envelopes separate',async()=>{
    const {ac,c}=setup();
    const spy=c.ConnectionManagerRequestService.sendRequest.mockResolvedValue('{"items":[]}');
    await (await openAI(ac.signal,undefined,{model:'profile:ds',mode:'json'}))('other',prompt,4096);
    expect(spy.mock.calls[0][4]).toEqual({});expect(spy.mock.calls[0][1]).toEqual(prompt);
    const call={function:{name:'canon_atlas_scout',arguments:{rows:[]}}};
    expect(submitResult('scout',[call])).toBe('{"rows":[]}');
    expect(()=>submitResult('review',[call])).toThrow();
    expect(()=>submitResult('scout',[call,call])).toThrow();
    expect(()=>submitResult('review',[{function:{name:'canon_propose'}}])).toThrow();
    expect(applyChannel(prompt,'review',{...defaultChannel,tools:false})).toEqual(prompt);
  });
  it('recognizes a line-based call on the ordinary text path without dispatching any host tool',async()=>{
    const {c,q,send}=setup({proxy:'legacy'});
    const rows=[{id:1,items:[],skip:'只有标题'},{id:2,items:[],skip:'仅排版'}];
    const content='<call>\ncanon_atlas_extract\nentries\n'+JSON.stringify(rows)+'\n</call>';
    c.ConnectionManagerRequestService.sendRequest.mockResolvedValue({choices:[{message:{content},finish_reason:'stop'}]});
    expect(JSON.parse(await (await send())('atlas_extract',prompt,0))).toEqual({entries:rows});
    expect([q.structured,q.plain,q.toolReplies]).toEqual([1,0,0]);
    expect(c.ConnectionManagerRequestService.sendRequest).toHaveBeenCalledTimes(1);
    expect(c.generateTaskSenders.sendOpenAIRequest).not.toHaveBeenCalled();
  });
  it('requires one complete stage-matched call and an enabled tool, never treating free prose as a pass',()=>{
    const text='<call>\r\ncanon_atlas_review\r\nreviews\r\n[{"id":1,"issues":[]}]\r\n</call>';
    expect(JSON.parse(decodeAtlasText(text,'review',true))).toEqual({reviews:[{id:1,issues:[]}]});
    expect(JSON.parse(decodeAtlasText('<call>\ncanon_atlas_scout\nrows\n[]\n</call>','scout',true))).toEqual({rows:[]});
    expect(()=>decodeAtlasText(text,'review',false)).toThrow(/没有开启/);
    for(const raw of [text+text,text+' extra',text.slice(0,-7),text.replace('reviews','entries'),text.replace('canon_atlas_review','canon_propose'),
      text.replace('[{"id":1,"issues":[]}]','{}'),text.replace('reviews','reviews\n无问题')])
      expect(()=>decodeAtlasText(raw,'review',true)).toThrow();
  });
  it('reports unknown details and separates candidate tokens',()=>{
    expect(usageInfo({usage:{completion_tokens:13}}).visible).toBeUndefined();
    expect(usageInfo({usageMetadata:{thoughtsTokenCount:35,candidatesTokenCount:6}})).toMatchObject({out:41,reasoning:35,visible:6});
  });
  it('uses a private custom story request, including native Gemini tools, without changing the story settings',async()=>{
    const {c,q,ac,settings,p}=setup();
    const story={chat_completion_source:'custom',custom_url:'https://example.invalid/custom',stream_openai:true,
      enable_web_search:true,request_images:true,openai_max_tokens:10};
    c.chatCompletionSettings=Object.freeze({...story});
    c.getChatCompletionModel=()=>'gemini-example';
    const native={reviews:[{id:1,issues:[]}]};
    const replies=[{choices:[{message:{tool_calls:[],content:''}}],candidates:[{content:{parts:[
      {thought:true,text:'ignore'},{functionCall:{name:'canon_atlas_review',args:native}}]}}]},
      {candidates:[{content:{parts:[{thought:true,text:'ignore'},{text:JSON.stringify(native.reviews)}]}}]},
      {choices:[{message:{content:'<tool_call>'+JSON.stringify({name:'canon_atlas_review',arguments:native})+'</tool_call>'}}]},
      {choices:[{message:{content:'全部通过'}}]},
      {choices:[{finish_reason:'tool_calls',message:{content:''}}]}];
    const bodies:any[]=[];
    vi.stubGlobal('XMLHttpRequest',class{
      status=200;responseText='';onload!:()=>void;onloadend!:()=>void;
      open(){}setRequestHeader(){}getResponseHeader(){return null;}
      send(raw:string){bodies.push(JSON.parse(raw));this.responseText=JSON.stringify(replies.shift());this.onload();this.onloadend();}
    });
    const sender=await openAI(ac.signal,undefined,{model:'story',mode:'json'},false,settings);
    for(let i=0;i<3;i++)expect(JSON.parse(await sender('atlas_review',prompt,0))).toEqual(native);
    await expect(sender('atlas_review',prompt,0)).rejects.toThrow(/普通文字/);
    await expect(sender('atlas_review',prompt,0)).rejects.toThrow(/没有返回参数/);
    expect([q.toolReplies,q.structured,q.plain,q.emptyReplies]).toEqual([1,2,1,1]);
    expect(c.generateTaskSenders.sendOpenAIRequest).not.toHaveBeenCalled();
    expect(c.chatCompletionSettings).toEqual(story);
    expect(bodies[0]).toMatchObject({chat_completion_source:'custom',custom_url:story.custom_url,model:'gemini-example',stream:false});
    expect(bodies[0].tools.map((t:any)=>t.function.name)).toEqual(['canon_atlas_review']);
    for(const k of ['max_tokens','enable_web_search','request_images','secret_id'])expect(bodies[0]).not.toHaveProperty(k);
    expect(q.estimated).toBe(0);
    expect(routeInfo({...c,extensionSettings:{connectionManager:{selectedProfile:p.id,profiles:[{...p,'rpm-limit':4}]}}},'story',defaultChannel).direct).toBe(false);
    expect(routeInfo({...c,chatCompletionSettings:{...story,reverse_proxy:'proxy'}},'story',defaultChannel).direct).toBe(false);
    expect(routeInfo({...c,chatCompletionSettings:{chat_completion_source:'makersuite'}},'story',defaultChannel).direct).toBe(true);
  });
  it('releases the lane at the deadline even if a legacy sender ignores abort',async()=>{
    vi.useFakeTimers();
    try{
      const {q,send,c}=setup({'rpm-limit':60});
      c.ConnectionManagerRequestService.sendRequest.mockReturnValue(new Promise(()=>{}));
      const fn=await send();
      const wait=q.call('review','组一',status=>fn('atlas_review',prompt,0,undefined,status));
      expect(q.activity().join('')).toMatch(/等待返回/);
      const check=expect(wait).rejects.toThrow(/超时/);
      await vi.advanceTimersByTimeAsync(15001);await check;
      expect(q.active.size).toBe(0);expect(q.lanes.review.active).toBe(0);
    }finally{vi.useRealTimers();}
  });
  it('records a length stop even if there is no visible reply',async()=>{
    const {c,q,send}=setup({'rpm-limit':20});
    c.ConnectionManagerRequestService.sendRequest.mockResolvedValue({choices:[{finish_reason:'length'}],usage:{completion_tokens:500,completion_tokens_details:{reasoning_tokens:500}}});
    await expect((await send())('atlas_extract',prompt,0)).rejects.toThrow(/截断.*推理 500，答复 0/);
    expect(q.receipts).toHaveLength(1);expect(q.unknown).toBe(1);
  });
});
