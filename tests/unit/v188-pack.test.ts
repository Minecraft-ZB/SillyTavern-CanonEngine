import {describe,it,expect} from 'vitest';
import {atlasDraft,included} from '../../src/hosts/sillytavern/atlas-pack';
import {item,type Cache,type Item} from '../../src/hosts/sillytavern/atlas-pipeline';
import type {Unit} from '../../src/hosts/sillytavern/atlas-source';
import {encodeWorld,loadWorld} from '../../src/hosts/sillytavern/world-draft';

const fragment=(hash:string,title:string,body:string):Unit=>({
  hash,refs:[{book:'旧港',uid:hash,title,part:1}],body,keys:[],lane:'综合'
});
const approved=(...items:Item[]):Cache[string]=>({model:'mock',reviewed:true,approved:true,skip:'',issues:[],items});
const novel=fragment('book','馆藏《归航》','- 类型：畅销网络小说\n盗贼夺走夜灯，水手迷失了方向。');
const plot=item({kind:'history',name:'夜灯失窃',text:'盗贼夺走夜灯。',quote:'盗贼夺走夜灯',people:['水手'],place:'远港',result:'航线中断'});
const hook=item({...plot,kind:'quest',keys:['夜灯'],condition:'原作进程·第七幕'});
const port=fragment('port','码头','渡船驶离港口。失物在码头登记。');
const departure=item({kind:'history',name:'渡船离港',quote:'渡船驶离港口',text:'渡船驶离。',result:'离港'});
const registration=item({kind:'quest',name:'登记失物',quote:'失物在码头登记',text:'登记遗失的物品。',keys:['码头'],condition:'码头开放'});

describe('1.88 · publishing a world containing an in-world work',()=>{
  it('does not trust a route prefix to disclose locked content',()=>{
    const side=fragment('side','支线',novel.body);
    side.body=plot.quote;
    const hidden=item({...hook,condition:'原作进程·好感达到10后解锁'});
    const w=atlasDraft('港口',[novel,side,port],{book:approved(hidden),
      side:approved(hidden),port:approved(departure)}).world;
    expect(w.sources.filter(s=>s.id.startsWith('fiction_')).map(s=>s.title)).toEqual(['条件资料']);
    expect(w.sources.some(s=>s.id.startsWith('story_'))).toBe(false);
    expect(w.entities.map(e=>e.name)).not.toContain('《归航》');
    expect(w.sandbox!.hints.map(h=>h.condition)).toEqual([hidden.condition]);
  });
  it('keeps biographies and optional chapters off the calendar but keeps a real optional trigger',()=>{
    const side=fragment('side','Chapter 8 · Side quest',port.body);
    const memory=fragment('past','人物往事',port.body);
    const w=atlasDraft('港口',[port,side,memory],{port:approved(departure),
      side:approved(departure,registration),past:approved(departure)}).world;
    expect(w.events).toHaveLength(1);
    expect(w.sources.filter(s=>s.id.startsWith('story_')).map(s=>s.title)).toEqual(['支线 · 渡船离港','人物往事 · 渡船离港']);
    expect(w.sandbox!.hints.map(h=>h.condition)).toEqual(['码头开放']);
  });
  it('keeps the work and approved editorial content, without publishing its plot as world state',()=>{
    const cache={book:approved(plot,hook,{...plot},
      item({...plot,kind:'person',name:'盗贼'}),item({...plot,kind:'relation',name:'敌人',people:['盗贼','水手']}),
      item({...plot,kind:'rule',name:'夜灯规则',keys:['夜灯']}))};
    const original=structuredClone(cache);
    const d=atlasDraft('书架',[novel],cache);
    const w=loadWorld(encodeWorld(d)).world;
    expect(w.entities.map(e=>e.name)).toEqual(['故事世界','《归航》']);
    expect(w.events).toEqual([]);
    expect(w.sandbox?.hints).toEqual([]);
    expect(w.relations).toEqual([]);
    expect(JSON.stringify(w.entities)).not.toMatch(/夜灯|水手|盗贼/);
    const notes=w.sources.filter(s=>s.id.startsWith('fiction_'));
    expect(notes).toHaveLength(5);
    expect(notes.every(s=>s.kind==='editorial')).toBe(true);
    expect(notes[0].notes).toContain('航线中断');
    expect(notes[0].notes).not.toContain('"quote"');
    expect(cache).toEqual(original);
    expect(encodeWorld(atlasDraft('书架',[novel],cache))).toEqual(encodeWorld(d));
  });
  it('retains real reading, history, and unrelated quest triggers',()=>{
    const novelEntry=fragment('play','In-world novel: Tide','A sailor reads the novel Tide at dawn. The island sinks at noon.');
    const reading=item({kind:'history',name:'Sailor reads the novel Tide',text:'Reads the book.',quote:'reads the novel Tide',result:'Closes the book.'});
    const fiction=item({kind:'history',name:'The island sinks',text:'The island sinks.',quote:'island sinks',result:'The story ends.'});
    const w=atlasDraft('Port',[novelEntry,port],{port:approved(departure,registration),play:approved(reading,fiction)}).world;
    expect(w.events.map(e=>e.title)).toEqual([reading.name,departure.name]);
    expect(w.sandbox?.hints.map(h=>[h.title,h.condition])).toEqual([[registration.name,registration.condition]]);
    expect(w.sources.some(s=>s.kind==='editorial'&&s.notes.includes(fiction.name))).toBe(true);
  });
  it('publishes a work title only when supported by the source, never its plot or props',()=>{
    const film=fragment('film','In-world film: The Bell','A bell rings and the island sinks.');
    const work=item({kind:'item',name:'The Bell',text:'The island sinks.',quote:'island sinks'});
    const cache={film:approved(work,{...work,name:'Bell'},{...work,name:'《无依据的作品》'})};
    const w=atlasDraft('Port',[film],cache).world;
    expect(w.entities.map(e=>e.name)).toEqual(['故事世界','The Bell']);
    expect(w.entities.at(-1)?.static_description).not.toContain('island sinks');
    expect(w.sources.filter(s=>s.id.startsWith('fiction_'))).toHaveLength(3);
  });
  it('does not materialise a secret, a conditional story or a variable-locked scene',()=>{
    const hidden={...novel,hash:'locked',gate:{path:['任务'],op:'>=',value:1}};
    const cache={port:approved(departure),locked:approved(plot),book:approved(
      item({...hook,condition:'借阅许可'}),item({...hook,kind:'secret',condition:''}))};
    const w=atlasDraft('旧港',[novel,hidden,port],cache).world;
    expect(JSON.stringify([w.entities,w.events,w.sandbox,w.relations])).not.toMatch(/归航|夜灯|水手|远港/);
    const notes=w.sources.filter(s=>s.id.startsWith('fiction_'));
    expect(notes.every(s=>s.title==='条件资料')).toBe(true);
    expect(notes.map(s=>JSON.parse(s.notes).gate)).toContainEqual(hidden.gate);
    expect(()=>atlasDraft('单独密文',[hidden],cache)).toThrow(/其他世界资料/);
  });
  it('prevents unreviewed, excluded or deleted content from entering the reading index',()=>{
    expect(()=>atlasDraft('旧港',[novel],{book:{...approved(plot),approved:false}})).toThrow(/确认/);
    expect(()=>atlasDraft('旧港',[novel],{book:approved({...plot,quote:'无此引文'})})).toThrow(/引文/);
    for(const skip of [approved({...plot,exclude:true}),{...approved(plot),deleted:true},{...approved(plot),omitted:true}]){
      const w=atlasDraft('旧港',[port,novel],{port:approved(departure),book:skip}).world;
      expect(w.sources.some(s=>s.id.startsWith('fiction_'))).toBe(false);
    }
  });
  it('supplements a copy without duplicating notes or touching an existing draft',()=>{
    const cache={port:approved(departure),book:approved(plot)};
    const d=atlasDraft('旧港',[port],cache);
    d.world.events[0].title='用户修改的标题';
    const before=structuredClone(d);
    const next=atlasDraft('旧港',[novel],cache,[],undefined,d);
    expect(d).toEqual(before);
    expect(next.world.events).toEqual(d.world.events);
    expect(included(next)(novel)).toBe(true);
    const again=atlasDraft('旧港',[novel],cache,[],undefined,next);
    expect(again.world).toEqual(next.world);
  });
});
