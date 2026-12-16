import {it,expect,describe} from 'vitest';
import {sha256,unlocked,gateLabel} from '../../src/core';
import {sandboxHints} from '../../src/core/runtime/context';
import {scanBooks,type Unit} from '../../src/hosts/sillytavern/atlas-source';
import {condition,preprocess} from '../../src/hosts/sillytavern/atlas-preprocess';
import {item,plan,type Cache} from '../../src/hosts/sillytavern/atlas-pipeline';
import {atlasDraft} from '../../src/hosts/sillytavern/atlas-pack';
import {encodeWorld,loadWorld} from '../../src/hosts/sillytavern/world-draft';
import {emptyProfile,readCard} from '../../src/hosts/sillytavern/card-map';
const scan=(content:string[],keep=new Set<string>())=>scanBooks({
  title:'远海',card:'x',books:[{name:'书',selected:true,role:'主书',embedded:content.map((content,uid)=>({uid,comment:'船主',content}))}],
  load:async()=>({})},new AbortController().signal,keep);
const map=(field:string,value:string|number|boolean)=>new Map([[JSON.stringify(field.split('.')),value]]);
const mixed='公开身份是渔夫。<%_ if (getvar("stat_data.旅程.进度") >= 8) { _%>私下受封领航员。<%_ } else if (getvar("stat_data.旅程.进度") > 3) { _%>初识灯塔。<%_ } else { _%>尚未出港。<%_ } _%>爱吃桃子。';
function approve(units:Unit[]):Cache{
  return Object.fromEntries(units.map(u=>[u.hash,{model:'mock',reviewed:true,approved:true,skip:'',issues:[],
    items:[item({kind:'person',name:'船主',text:u.body,quote:u.body,keys:['领航']})]}]));
}
describe('data-only card templates',()=>{
  it('preserves public biography and mutually exclusive conditions independent of card name',async()=>{
    const {units,gated,mixed:count}=await scan([mixed]);
    expect(gated).toBe(3);expect(count).toBe(1);
    expect(units[0].body).toBe('公开身份是渔夫。\n爱吃桃子。');
    for(const [progress,expected] of [[9,'私下受封领航员。'],[5,'初识灯塔。'],[0,'尚未出港。']] as const){
      expect(units.filter(u=>u.gate&&unlocked(u.gate,map('旅程.进度',progress))).map(u=>u.body)).toEqual([expected]);
    }
    expect(units.some(u=>u.gate&&unlocked(u.gate,new Map()))).toBe(false);
    expect(plan(units,{}).every(b=>b.units.every(u=>!!u.gate===!!b.units[0].gate))).toBe(true);
  });
  it('handles nested tests, strict types, missing and private paths, brackets, alternate templates',async()=>{
    const gate=condition("getvar('stat_data.arc') >= 3 && (stat_data.flags[0] === true || stat_data.town == 'harbor')");
    const values=new Map<string,any>([[JSON.stringify(['arc']),3],[JSON.stringify(['flags','0']),true],[JSON.stringify(['town']),'port']]);
    expect(unlocked(gate,values)).toBe(true);
    expect(unlocked(condition("getvar('stat_data.arc') === 3"),map('arc','3'))).toBe(false);
    expect(unlocked(condition("getvar('stat_data.apiKey') === 'str'"),map('apiKey','str'))).toBe(false);
    const sample=await scan(['{{#if stat_data.open}}门后{{#if stat_data.flag}}二层{{/if}}{{else}}等待{{/if}}',
      '{{if::{{getvar::stat_data.open}}}}黎明{{/if}}']);
    expect(sample.gated).toBe(4);
    expect(sample.units.filter(u=>unlocked(u.gate!,map('open',true))).map(u=>u.body)).toEqual(['门后','黎明']);
  });
  it('isolates unknown conditions and malformed branches, strips complete rendering and update blocks',async()=>{
    const {units,held,format}=await scan(['职业是警长。<% if (mystery()) { %>不公开<% } else { %>另一面<% } %>',
      '<% if (stat_data.a) { %>条件残缺','简历<UpdateVariable>内部更新</UpdateVariable><style>内部样式</style>尾声',
      '---\n<Map>\n# 地图','</Map>','<script>throw Error()</script>']);
    expect(units.map(u=>u.body).join('')).not.toMatch(/不公开|另一面|残缺|内部|throw/);
    expect(held).toHaveLength(3);expect(format).toBe(2);
    expect(units.map(u=>u.body).join('')).toMatch(/简历[\s\S]*尾声/);
    expect(preprocess('格式','<% while (1) { %>草稿<% } %>').portions[0].gate).toBeTruthy();
  });
  it('keeps intact new long profiles, preserves existing split cache keys and changes identity with conditions',async()=>{
    const body='海'.repeat(3200),old=sha256(JSON.stringify(['船主',[],'海'.repeat(2000)]));
    expect((await scan([body])).units).toHaveLength(1);
    expect((await scan([body],new Set([old]))).units[0].hash).toBe(old);
    const a=await scan(['<% if (stat_data.a) { %>相同<% } %>','<% if (stat_data.b) { %>相同<% } %>']);
    expect(a.units).toHaveLength(2);
  });
  it('reads alternate branch delimiters, numeric strings and declared unlock conditions conservatively',async()=>{
    const sample=await scan(['{% if stat_data.rank > 2 %}上层{% elif stat_data.rank > 0 %}中层{% else %}底层{% endif %}',
      '解锁条件：stat_data.rank >= 2\n新身份','解锁条件：等海神归来\n秘密来历']);
    expect(sample.units.filter(u=>unlocked(u.gate!,map('rank','2'))).map(u=>u.body)).toEqual(['中层','新身份']);
    expect(sample.held[0].body).toBe('秘密来历');
    expect(sample.units.some(u=>!u.gate||unlocked(u.gate,map('rank','问号')))).toBe(false);
    expect(preprocess('人设和状态栏','船长不喜喧闹。<status>隐藏面板</status>').portions[0].body).toBe('船长不喜喧闹。');
  });
  it('keeps conditional content out of entities and timelines, rechecks current swipe and opt-in sharing at retrieval',async()=>{
    const {units}=await scan([mixed]);
    const d=atlasDraft('港口',units,approve(units));
    const w=loadWorld(encodeWorld(d)).world;
    expect(JSON.stringify([w.entities,w.events,w.relations])).not.toMatch(/领航员|灯塔|尚未出港/);
    expect(w.sandbox?.hints.every(h=>!h.keys.length)).toBe(true);
    expect(w.sources.some(s=>s.locator===gateLabel(units[1].gate!))).toBe(true);
    const profile={...emptyProfile(),enabled:true,fields:[{group:'status' as const,path:['旅程','进度'],tag:'',source:'mvu' as const,label:'自定名称',share:false}]};
    const msg={mes:'甲',swipe_id:0,swipes:['甲','乙'],variables:[{stat_data:{旅程:{进度:9}}},{stat_data:{旅程:{进度:0}}}]};
    const c={characters:[{avatar:'abc'}],characterId:0,getCurrentChatId:()=> 'branch',chat:[msg]};
    const read=()=>sandboxHints({pack:{pack:w},sharedMvu:readCard(c,profile)?.sharedMvu,playerScope:['船主'],sceneLabel:'',retrieval:{entities:new Map()},index:{state:{occurrences:new Map()}}} as any).join('');
    expect(read()).toBe('');profile.fields[0].share=true;
    expect(read()).toContain('领航员');expect(read()).not.toContain('尚未出港');
    msg.swipe_id=1;expect(read()).toBe('');msg.mes='乙';expect(read()).toContain('尚未出港');expect(read()).not.toContain('领航员');
    for(const s of w.sources)if(s.id.startsWith('gate_'))s.notes='invalid';
    expect(read()).toBe('');
  });
});
