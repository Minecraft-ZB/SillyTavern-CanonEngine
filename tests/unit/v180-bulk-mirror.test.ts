import {createHash} from 'node:crypto';
import {expect,it,vi} from 'vitest';
import {Mirror,stale,type Manifest,type Parts} from '../../src/hosts/sillytavern/sync-store';

vi.mock('../../src/hosts/sillytavern/world-files',()=>({localRecord:vi.fn(),account:()=> 'reader'}));
vi.mock('../../src/hosts/sillytavern/st',()=>({ctx:()=>({})}));
vi.mock('../../src/hosts/sillytavern/monitor-model',()=>({clean:(s:string)=>s}));

const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function setup(n:number){
  const mirror=new Mirror('reader','a'.repeat(64));
  const data:Parts={};
  for(let i=0;i<n;i++){
    const name='cache.'+hash(i);
    data[name]={items:[{text:'原文 '+i}],reviewed:true,approved:false};
    mirror.base[name]=hash(data[name]);
  }
  Object.assign(mirror,{data:structuredClone(data)});
  mirror.manifest={bulkMarks:true} as Manifest;
  const send=vi.spyOn(mirror,'call').mockImplementation(async(_,body:Parts={})=>{
    const rows=body.marks||body.changes;
    return {rev:String(Number(mirror.rev)+1),digests:Object.fromEntries(rows.map((r:Parts)=>[r.name,r.digest??hash(r.value)]))};
  });
  const save=()=>mirror.patch(Object.entries(data).flatMap(([name,value])=>[
    {name,value},{name:name.replace('cache.','failed.'),value:null},
  ]));
  return {mirror,data,send,save};
}

it('sends one compact update across 720 results, keeps evidence and restores approved state',async()=>{
  const {data,mirror,send,save}=setup(720);
  for(const [index,edit] of ['bulkApprove','delete','restore'].entries()){
    for(const row of Object.values(data)){
      if(edit==='bulkApprove'){row.approved=true;row.bulkApproved=true;}
      if(edit==='delete'){row.deleted=true;row.omitted=true;}
      if(edit==='restore'){delete row.deleted;delete row.omitted;}
    }
    await save();
    expect(send).toHaveBeenCalledTimes(index+1);
    const [action,body]=send.mock.calls[index];
    expect(action).toBe('patch');
    expect(body!.changes).toEqual([]);
    expect(body!.marks).toHaveLength(720);
    expect(JSON.stringify(body)).not.toContain('原文');
    expect(body!.marks.every((r:Parts)=>r.edit===edit&&r.digest===hash(data[r.name])&&mirror.base[r.name]===r.digest)).toBe(true);
  }
  expect(Object.values(data).every(v=>v.approved&&v.bulkApproved&&!v.omitted&&!v.deleted)).toBe(true);
});

it('requires a matching receipt and keeps full edits on the ordinary sync path',async()=>{
  const {data,send,save,mirror}=setup(2);
  for(const row of Object.values(data))row.approved=true;
  send.mockResolvedValueOnce({rev:'1',digests:{}});
  await expect(save()).rejects.toThrow(stale);
  expect(mirror.rev).toBe('');
  Object.values(data)[0].items[0].text='人工修改';
  await save();
  expect(send.mock.calls[1][1]!.changes).toHaveLength(4);
  expect(send.mock.calls[1][1]!.marks).toBeUndefined();
  mirror.manifest.bulkMarks=false;
  for(const row of Object.values(data)){row.deleted=true;row.omitted=true;}
  await save();
  expect(send.mock.calls[2][1]!.changes).toHaveLength(4);
});
