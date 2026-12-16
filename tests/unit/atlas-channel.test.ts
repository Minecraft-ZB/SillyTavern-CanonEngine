import {afterEach,describe,expect,it,vi} from 'vitest';
import {presetText,reviewOverhead,defaultChannel,usageInfo,routeInfo,submitResult,applyChannel} from '../../src/hosts/sillytavern/atlas-channel';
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
  it('imports enabled system text in preset order without importing credentials, tools or scripts',()=>{
    const prompts=[{identifier:'a',role:'system',content:'A'},{identifier:'b',role:'system',content:'B'},
      {identifier:'x',role:'assistant',content:'ignore'},{identifier:'z',role:'system',content:'disabled'}];
    const order=['b','z','x','a'].map(identifier=>({identifier,enabled:identifier!=='z'}));
    expect(presetText(JSON.stringify({prompts,prompt_order:[{order}],scripts:['ignore'],tools:[{}]}),true)).toBe('B\n\nA');
    expect(()=>presetText('{"url":"unused"}',true)).toThrow();
    expect(presetText(' normal ',false)).toBe('normal');
    expect(reviewOverhead(defaultChannel)).toBe(0);
    expect(reviewOverhead({...defaultChannel,prefix:'rules',tools:true})).toBeGreaterThan(30);
  });
  it('uses an isolated request without a length override, submits only its tool and measures reasoning', async()=>{
    const {q,send,c}=setup();
    let body:any;
    vi.stubGlobal('fetch',()=>{throw Error('foreign fetch hook');});
    vi.stubGlobal('XMLHttpRequest',class {
      open(m:string,u:string){expect([m,u]).toEqual(['POST','/api/backends/chat-completions/generate']);}
      setRequestHeader(){}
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
    expect(n).toBe(777);expect(overrides).toEqual({reasoning_effort:'high'});expect(messages).toEqual(prompt);
    await sender('atlas_scout',prompt,0);
    expect(spy.mock.calls[1][2]).toBeUndefined();expect(spy.mock.calls[1][4]).toEqual({reasoning_effort:'off'});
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
    expect(applyChannel(prompt,'review',defaultChannel)).toEqual(prompt);
  });
  it('reports unknown details and separates candidate tokens',()=>{
    expect(usageInfo({usage:{completion_tokens:13}}).visible).toBeUndefined();
    expect(usageInfo({usageMetadata:{thoughtsTokenCount:35,candidatesTokenCount:6}})).toMatchObject({out:41,reasoning:35,visible:6});
  });
  it('records a length stop even if there is no visible reply',async()=>{
    const {c,q,send}=setup({'rpm-limit':20});
    c.ConnectionManagerRequestService.sendRequest.mockResolvedValue({choices:[{finish_reason:'length'}],usage:{completion_tokens:500,completion_tokens_details:{reasoning_tokens:500}}});
    await expect((await send())('atlas_extract',prompt,0)).rejects.toThrow(/截断.*推理 500，答复 0/);
    expect(q.receipts).toHaveLength(1);expect(q.unknown).toBe(1);
  });
});
