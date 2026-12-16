import {describe,expect,it,vi} from 'vitest';
import {scanBooks} from '../../src/hosts/sillytavern/atlas-source';
import {candidates,hintFor,recommend,scout,scoutPlan,type Candidate,type Hint} from '../../src/hosts/sillytavern/atlas-triage';
import {readOutline,chooseDetail,emptyFocus,customRange} from '../../src/hosts/sillytavern/atlas-outline';

const signal=new AbortController().signal;
const book=async(embedded:Record<string,unknown>[])=>scanBooks({title:'港',card:'x',load:async()=>({}),books:[
  {name:'海湾',selected:true,role:'角色',embedded},
  {name:'未选',selected:false,role:'全局',embedded:[{content:'2020年8月3日，其他书的剧情。'}]},
]},signal);
const input=[
  {comment:'重逢',content:'2020年8月1日，白帆船队驶入港口。'},
  {comment:'暗号',key:['白帆'],content:'白帆船队受命寻找银铃。'},
  {comment:'银铃',content:'银铃永远不能碰水。'},
  {comment:'来历',content:'外乡人。'},
];
const linked={id:1,kind:'person',scope:'linked',core:true,confidence:'high',quote:'受命',why:'船队与返航剧情相关',links:[{id:1,quote:'驶入港口'}]};
const global={id:2,kind:'rule',scope:'global',core:true,confidence:'medium',quote:'碰水',why:'不受时段限制',links:[]};
const unknown={id:3,kind:'other',scope:'unknown',core:false,confidence:'low',quote:'外乡人',why:'缺少线索',links:[]};
async function sample(embedded:Record<string,unknown>[]=input){
  const {units}=await book(embedded),outline=readOutline(units);
  const pool=candidates(units,outline,{});
  return {units,outline,pool,all:[...pool.values()]};
}
const f=(start:string)=>({...emptyFocus(),enabled:true,ranges:[customRange('date',start,'')]});
async function simulate(batch:Candidate[],rows:unknown[]){
  let hints:(Hint|undefined)[]=[],failure='';
  await scout({batches:[batch],parallel:1,signal,model:'test',send:async()=>JSON.stringify({rows}),
    record:async(_,values,error)=>{hints=values;failure=error;}});
  return {hints,failure};
}
describe('AI assisted reading of undated lore',()=>{
  it('isolates host mechanics and never includes skipped or unselected passages as evidence',async()=>{
    const scan=await book([...input,{content:'<UpdateVariable>不要采集</UpdateVariable>'},
      {content:'<JSONPatch>[]</JSONPatch>'},{comment:'[InitVar]初值',content:'0'},
      {content:'变量 stat_data'},{content:'<status>角色状态</status>'},{content:'<StatusPlaceHolder/>'},
      {comment:'秘密',content:'白帆船队的禁令',disable:true}]);
    expect(scan).toMatchObject({mechanisms:6,skipped:6,disabled:1});
    expect(scan.units).toHaveLength(4);
    const [date,clue]=scan.units;
    const map=readOutline(scan.units);
    expect(candidates(scan.units,map,{[date.hash]:{omitted:true} as any}).get(clue.hash)?.anchors).toEqual([]);
  });
  it('reuses only matching evidence, supports multiple time clues, never assigns factual dates or expands adopted hints recursively',async()=>{
    const {units,all,outline}=await sample([...input,{content:'2020年9月2日，白帆船队入海。'}]);
    const links=all[0].anchors.map((_,i)=>({id:i+1,quote:'船队'}));
    expect(links).toHaveLength(2);
    const {failure,hints}=await simulate(all,[global,{...linked,links},unknown]);
    expect(failure).toBe('');
    const [,clue]=units;
    const notes={[clue.hash]:hints[0]!};
    const focus=f('2020-08-01');
    expect(hintFor(all[0],notes)).toBe(hints[0]);
    expect(recommend(all[0],hints[0]!,focus)).toBe(true);
    expect(recommend(all[0],hints[0]!,f('2020-09-02'))).toBe(true);
    expect(recommend(all[0],hints[0]!,f('2020-09-03'))).toBe(false);
    expect(recommend(all[1],hints[1]!,emptyFocus())).toBe(true);
    expect(recommend(all[2],hints[2]!,focus)).toBe(false);
    expect(recommend(all[0],{...hints[0]!,confidence:'low'},focus)).toBe(false);
    expect(outline.get(clue.hash)).toEqual([]);
    const result=chooseDetail(units,outline,{...focus,adopted:[clue.hash],ranges:[]},{});
    expect(result.units).toEqual([clue]);
    const changed=await sample([{content:'2020年8月7日，白帆离开。'},...input.slice(1)]);
    expect(hintFor(changed.all[0],notes)).toBeUndefined();
  });
  it('keeps valid rows, flags invented evidence or ids, wrong scope and missing or duplicated rows',async()=>{
    const {all}=await sample();
    for(const bad of [[],[linked,linked],[{...linked,quote:'捏造'}],[{...linked,links:[]}],
      [{...linked,links:[{id:1,quote:'新剧情'}]}],[{...linked,links:[{id:9,quote:'船队'}]}],
      [{...linked,kind:'toString'}],[{...linked,scope:'global'}],[{...linked,why:'{{run}}'}]]){
      const {hints,failure}=await simulate(all,[global,...bad,unknown]);
      expect(failure).toBeTruthy();
      expect(hints[0]).toBeUndefined();
      expect(hints[1]?.quote).toBe('碰水');
      expect(hints[2]?.scope).toBe('unknown');
    }
    expect((await simulate(all,[{id:89}])).failure).toContain('越界');
  });
  it('covers the entire queue with capped payloads, bounded parallelism, no silent resends and smaller retries',async()=>{
    const {all}=await sample(Array.from({length:776},(_,i)=>({content:'设定'+i+'文'.repeat(i%3?200:1900)})));
    const batches=scoutPlan(all,new Map());
    expect(batches.flat()).toEqual(all);
    expect(batches.length).toBeLessThan(64);
    const retried=scoutPlan(all,new Map(all.map(c=>[c.unit.hash,'bad'])));
    expect(retried.every(b=>b.length<=6)).toBe(true);
    let count=0,active=0,peak=0,max=0;
    const send=vi.fn(async(messages:{content:string}[])=>{
      max=Math.max(max,messages[1].content.length);
      peak=Math.max(peak,++active);
      await new Promise(r=>setTimeout(r,1));active--;
      return 'bad';
    });
    const options={batches,parallel:3,model:'test',signal,send,record:async(b:Candidate[])=>{count+=b.length;}};
    await scout(options);
    expect(send).toHaveBeenCalledTimes(batches.length);
    expect(count).toBe(776);expect(peak).toBe(3);expect(max).toBeLessThanOrEqual(20000);
    await scout({...options,parallel:9,batches:retried});
    expect(peak).toBe(9);expect(count).toBe(1552);
    await expect(scout({...options,parallel:0})).rejects.toThrow();
    await expect(scout({...options,parallel:2.5})).rejects.toThrow();
    await expect(scout({...options,signal:AbortSignal.abort()})).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(batches.length+retried.length);
  });
  it('does not persist interrupted replies or launch extra work after a failed save',async()=>{
    const {all}=await sample();
    const ac=new AbortController(),record=vi.fn(),send=vi.fn(async()=>{ac.abort();return 'bad';});
    const options={batches:all.map(c=>[c]),model:'test',parallel:1,signal:ac.signal,send,record};
    await expect(scout(options)).rejects.toThrow();
    expect(record).not.toHaveBeenCalled();expect(send).toHaveBeenCalledTimes(1);
    const write=vi.fn(async()=>{throw Error('storage');});
    await expect(scout({...options,signal,send:async()=>'bad',record:write})).rejects.toThrow('storage');
    expect(write).toHaveBeenCalledTimes(1);
  });
});
