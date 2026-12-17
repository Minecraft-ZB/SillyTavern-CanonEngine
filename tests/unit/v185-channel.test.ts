import {afterEach,describe,expect,it,vi} from 'vitest';
import {reviewChannel,reviewModels} from '../../src/hosts/sillytavern/alignment-channel';
import {monitorCenter,post} from '../../src/hosts/sillytavern/checkpoint';
import {historyKind,Recording,report} from '../../src/hosts/sillytavern/monitor-model';
import {credentialLabel} from '../../src/hosts/sillytavern/live-recall';
import type {StHost} from '../../src/hosts/sillytavern/st';
import type {MonitorStart} from '../../src/core';

vi.mock('../../src/hosts/sillytavern/checkpoint',()=>({monitorCenter:vi.fn(),post:vi.fn()}));
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();vi.resetAllMocks();});
const prompt=[{role:'system',content:'只输出 JSON。'},{role:'user',content:'测试剧情'}];
function setup(){
  const profile={id:'p1',name:'剧情参考',api:'custom',model:'reader','api-url':'test-route','secret-id':'dummy'};
  const request=vi.fn(),story=vi.fn();
  const c={mainApi:'openai',getChatCompletionModel:()=>'writer',chatCompletionSettings:{chat_completion_source:'other'},
    ConnectionManagerRequestService:{getSupportedProfiles:()=>[profile],getProfile:()=>profile,sendRequest:request},
    generateTaskSenders:{sendOpenAIRequest:story}};
  vi.stubGlobal('SillyTavern',{getContext:()=>c});
  vi.stubGlobal('fetch',vi.fn(()=>{throw Error('network not allowed');}));
  const campaign={enabled:true,manifest:[{}],revision:9,packVersion:'3'};
  const host={chatId:vi.fn(()=>'trial'),getCampaign:()=>campaign,isWriter:()=>true};
  const center={current:undefined as Recording|undefined,begin(start:MonitorStart){
    return this.current=new Recording(start,()=>{});
  }};
  vi.mocked(monitorCenter).mockReturnValue(center as unknown as ReturnType<typeof monitorCenter>);
  const ac=new AbortController();
  const start=(model='profile:p1')=>reviewChannel(model,ac.signal,host as unknown as StHost);
  return {profile,c,request,story,host,center,ac,start};
}

describe('story alignment model channel',()=>{
  it('uses a single chosen profile with no story preset, tools or length restriction, and logs both passes',async()=>{
    const {request,story,center,start}=setup();
    expect(reviewModels().map(m=>m.id)).toEqual(['story','flash','profile:p1']);
    const channel=await start();
    expect(request).not.toHaveBeenCalled();
    request.mockResolvedValueOnce('{"rows":[]}').mockResolvedValueOnce({
      candidates:[{content:{parts:[{text:'hidden',thought:true},{text:'{}'}]}}],
      usageMetadata:{promptTokenCount:240,candidatesTokenCount:34,thoughtsTokenCount:3}});
    expect(await channel.send(prompt,'first')).toBe('{"rows":[]}');
    expect(await channel.send(prompt,'check')).toBe('{}');
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0]).toEqual(['p1',prompt,undefined,
      {includePreset:false,extractData:false,stream:false,signal:expect.any(AbortSignal)},{}]);
    expect(story).not.toHaveBeenCalled();
    channel.close();channel.close('late');
    const entry=center.current!.entry;
    expect(entry.calls.map(c=>c.key)).toEqual(['alignment_first','alignment_check']);
    expect(entry.calls[1]).toMatchObject({input:240,output:37});
    expect(historyKind(entry.op)).toBe('工作台');
    expect(report(entry)).toContain('复核剧情疑点');
    expect(report(entry)).not.toMatch(/测试剧情|hidden|dummy|test-route/);
    await expect(channel.send(prompt,'check')).rejects.toThrow(/已停止/);
  });
  it('follows the story connection in quiet mode without changing any settings',async()=>{
    const {story,c,start}=setup();
    const settings=structuredClone(c.chatCompletionSettings);
    story.mockResolvedValue({choices:[{message:{content:'{}'}}]});
    const channel=await start('story');
    await channel.send(prompt,'first');
    expect(story).toHaveBeenCalledWith('quiet',prompt,expect.any(AbortSignal),expect.objectContaining({
      responseLength:undefined,requestScope:'extension_internal',replaceTools:true,tools:[]}));
    expect(c.chatCompletionSettings).toEqual(settings);
    c.chatCompletionSettings.chat_completion_source='different';
    await expect(channel.send(prompt,'check')).rejects.toThrow(/连接已切换/);
    expect(story).toHaveBeenCalledTimes(1);
    channel.close();
  });
  it('resolves only the requested Flash credential and omits max_tokens from serialized payloads',async()=>{
    const {start,center}=setup();
    vi.mocked(post).mockResolvedValueOnce({api_key_deepseek:[{id:'fake-id',label:credentialLabel}]})
      .mockResolvedValueOnce({choices:[{message:{content:'{}'}}]});
    const channel=await start('flash');
    expect(post).toHaveBeenCalledTimes(1);
    await channel.send(prompt,'first');
    const [path,,body,raw]=vi.mocked(post).mock.calls[1];
    expect(path).toBe('backends/chat-completions/generate');
    expect(raw).toBe(true);
    expect(JSON.parse(JSON.stringify(body))).toEqual({messages:prompt,chat_completion_source:'deepseek',
      model:'deepseek-flash',secret_id:'fake-id',temperature:0,reasoning_effort:'off',stream:false});
    channel.close();
    expect(report(center.current!.entry)).not.toContain('fake-id');
  });
  it('does not resend an in-flight or failed batch and never echoes a provider error',async()=>{
    const {start,center,request}=setup();
    const channel=await start();
    let reject!: (reason:Error)=>void;
    request.mockImplementation(()=>new Promise((_,r)=>{reject=r;}));
    const sent=channel.send(prompt,'first');
    await expect(channel.send(prompt,'first')).rejects.toThrow(/重复/);
    reject(Error('provider echoed 测试剧情'));
    await expect(sent).rejects.toThrow(/核对请求失败/);
    await expect(channel.send(prompt,'first')).rejects.toThrow(/重复/);
    channel.close();
    expect(center.current!.entry.outcome).toBe('failed');
    expect(report(center.current!.entry)).not.toContain('测试剧情');
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('rejects duplicate runs, credentials, stale profiles and stale chats before sending',async()=>{
    const {start,request,host,profile}=setup();
    await expect(start('profile:missing')).rejects.toThrow(/重新选择/);
    const channel=await start();
    await expect(start()).rejects.toThrow(/运行监控/);
    await expect(channel.send([{role:'user',content:'Authorization: private-value'}],'first')).rejects.toThrow(/凭据/);
    profile['api-url']='changed';
    await expect(channel.send(prompt,'first')).rejects.toThrow(/连接已切换/);
    host.chatId.mockReturnValue('elsewhere');
    await expect(channel.send(prompt,'first')).rejects.toThrow(/本局/);
    expect(request).not.toHaveBeenCalled();
    channel.close();
  });
  it.each([
    [{choices:[{message:{content:'{}',tool_calls:[{}]}}]},/工具/],
    [{candidates:[{content:{parts:[{functionCall:{name:'read'}}]}}]},/工具/],
    [{choices:[{message:{content:'{}'},finish_reason:'length'}]},/截断/],
    [{content:[{type:'thinking',text:'{}'}]},/没有收到文字/],
  ] as const)('refuses unusable responses without retrying',async(data,reason)=>{
    const {start,request}=setup();
    request.mockResolvedValue(data);
    const channel=await start();
    await expect(channel.send(prompt,'first')).rejects.toThrow(reason);
    expect(request).toHaveBeenCalledTimes(1);
    channel.close();
  });
  it('closes promptly even when a legacy sender ignores cancellation',async()=>{
    const {start,request,ac,center}=setup();
    request.mockImplementation(()=>new Promise(()=>{}));
    const channel=await start(),sent=channel.send(prompt,'first');
    ac.abort();
    await expect(sent).rejects.toThrow(/已停止/);
    expect(center.current?.entry.outcome).toBe('cancelled');
    expect(request).toHaveBeenCalledTimes(1);
  });
});
