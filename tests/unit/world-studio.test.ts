import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {emptyWorld,splitBook,timing,encodeWorld,loadWorld,connect,removeScene,sortedEvents} from '../../src/hosts/sillytavern/world-draft';
import {appendReply,runBatch,runSelection} from '../../src/hosts/sillytavern/world-extract';
import {validatePackText} from '../../src/core';
const raw='第一章 雨夜\n零点，阿久在港口收到了信。\n第二章 清晨\n阿久离开港口。';
const event={title:'收信',people:['阿久'],places:['港口'],day:0,time:'00:00',course:'阿久在港口收到信。',result:'信交到阿久手中。',quote:'阿久在港口收到了信'};
const reply=(...events:unknown[])=>JSON.stringify({events});
const sample=()=>{const d=emptyWorld();d.passages=splitBook(raw,'书.txt');return d;};
describe('world studio',()=>{
  it('keeps chapter offsets and does not drop text inside long paragraphs',()=>{
    const text=raw+'\n'+'甲。🌱'.repeat(4000),p=splitBook(text,'a');
    expect(p.map(x=>x.body).join('')).toBe(text);
    expect(p.every(x=>x.body.length<=3000&&text.startsWith(x.body,x.offset))).toBe(true);
    expect(splitBook(raw,'a').map(x=>x.id)).toEqual(splitBook(raw,'重命名').map(x=>x.id));
  });
  it('creates a native pack without lore, with time boundaries, actual evidence and direct causes',()=>{
    const d=sample();
    appendReply(d,d.passages[0],reply(event,{...event,day:null,time:'',quote:'不存在的证据',title:'线索',causedBy:1}));
    const a=d.world.events[0],b=d.world.events[1];
    expect(d.proof[a.id].offset).toBe(raw.indexOf(event.quote));
    expect(d.proof[b.id].offset).toBe(-1);
    expect(b.when.precision).toBe('unknown');
    expect(d.world.edges[0]).toMatchObject({from:a.id,to:b.id});
    expect(d.world.entities).toHaveLength(3);
    const text=encodeWorld(d),v=validatePackText(text);
    expect(v.errors).toEqual([]);
    expect(v.ok).toBe(true);
    expect(text).not.toContain('不存在的证据');
    expect(v.loaded?.pack.events[0].summary).toContain(event.course);
    removeScene(d,a.id);
    expect(d.world.edges).toHaveLength(0);
    expect(d.world.events).toHaveLength(1);
  });
  it('never partially commits malformed responses or invents a precise time',()=>{
    const d=sample(),s=JSON.stringify(d);
    expect(()=>appendReply(d,d.passages[0],reply(event,{title:'x'}))).toThrow();
    expect(JSON.stringify(d)).toBe(s);
    expect(()=>timing(0,'24:00')).toThrow();
    expect(()=>timing(1,'18:30','',0)).toThrow();
    expect(timing(-1).precision).toBe('day');
    expect(timing(1,'21:10','雨夜',2,'06:00').precision).toBe('range');
    expect(timing(1,'','次日之前',2).precision).toBe('days');
    expect(timing(1,'00:00','全天',1,'23:59').precision).toBe('range');
    appendReply(d,d.passages[0],reply({...event,time:'25:00'}));
    expect(d.world.events[0].when.earliest).toBeNull();
  });
  it('loads advanced packs losslessly, including authored hard anchors',()=>{
    const data=readFileSync('examples/demo/demo.canon.json','utf8');
    const d=loadWorld(data);
    expect(JSON.parse(encodeWorld(d))).toEqual(JSON.parse(data));
    expect(d.world.events.some(x=>x.classification==='HARD')).toBe(true);
  });
  it('orders simultaneous responses by source, retries one failure and never resends completed sections',async()=>{
    const d=sample(),signal=new AbortController().signal;
    let calls=0;
    await runBatch(d,d.passages,signal,async()=>{
      if(++calls===2)throw Error('failed');
      return reply(event);
    },()=>{});
    expect(d.passages.map(x=>x.status)).toEqual(['done','failed']);
    await runBatch(d,d.passages,signal,async()=>{calls++;return reply({...event,day:-1,title:'前传'});},()=>{});
    expect(calls).toBe(3);
    expect(sortedEvents(d.world)[0].title).toBe('前传');
    const [a,b]=d.world.events;
    connect(d.world,a.id,b.id,'precedes','先后');
    expect(validatePackText(encodeWorld(d)).ok).toBe(false);
  });
  it('preserves explicit overnight intervals and keeps quoted text out of a creative export',()=>{
    const d=sample(),p=d.passages[0];
    p.creative=true;
    appendReply(d,p,reply({...event,time:'23:30',endDay:1,endTime:'02:00',quote:'核对专用内容'}));
    const e=d.world.events[0];
    expect(e.when.latest).toEqual({day:1,minute:120});
    expect(d.proof[e.id].creative).toBe(true);
    expect(encodeWorld(d)).not.toContain('核对专用内容');
    expect(validatePackText(encodeWorld(d)).errors).toEqual([]);
  });
  it('rejects oversized batches and ignores late results after cancellation',async()=>{
    const d=sample(),ac=new AbortController();
    const ask=async()=>{ac.abort();return reply(event);};
    await expect(runBatch(d,splitBook('a'.repeat(32000),'big'),ac.signal,ask,()=>{})).rejects.toThrow('最多');
    await expect(runBatch(d,d.passages,ac.signal,ask,()=>{})).rejects.toThrow();
    expect(d.world.events).toHaveLength(0);
  });
  it('stops repeated failures and caps long runs before any call',async()=>{
    const d=sample(),signal=new AbortController().signal;
    d.passages=splitBook('书'.repeat(210000),'长篇');
    let calls=0;
    const ask=async()=>{calls++;return 'bad';};
    await expect(runSelection(d,d.passages,signal,ask,()=>{})).rejects.toThrow('64');
    expect(calls).toBe(0);
    await expect(runSelection(d,d.passages.slice(0,32),signal,ask,()=>{})).rejects.toThrow('停止');
    expect(calls).toBe(4);
    expect(d.passages[4].status).toBe('ready');
  });
  it('does not publish rejected names and sources, and retains shared people',()=>{
    const d=sample();
    appendReply(d,d.passages[0],reply({...event,people:['阿久','误加的名字']}));
    appendReply(d,d.passages[1],reply({...event,day:1,quote:'阿久离开港口'}));
    const old=d.world.events[0];
    removeScene(d,old.id);
    const text=encodeWorld(d);
    expect(text).not.toContain('误加的名字');
    expect(text).not.toContain(old.source_refs[0]);
    expect(validatePackText(text).ok).toBe(true);
    expect(text).toContain('阿久');
  });
  it('can extend an imported draft across both ends without overwriting its initial facts',()=>{
    const d=sample();
    appendReply(d,d.passages[0],reply(event));
    const draft=loadWorld(encodeWorld(d));
    draft.world.events[0].when=timing(-5,'21:00','',9,'03:00');
    expect(validatePackText(encodeWorld(draft)).ok).toBe(false);
    draft.expand=true;
    const text=encodeWorld(draft);
    expect(validatePackText(text).errors).toEqual([]);
    expect(JSON.parse(text).initial_state.facts).toEqual(d.world.initial_state.facts);
    expect(draft.world.coverage.end.day).toBe(1);
  });
});
