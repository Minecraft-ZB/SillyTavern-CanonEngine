import { expect, it } from 'vitest';
import { harbour, DAY, question } from '../../src/v2/harbour.ts';
import { actorView, cuesFor, precision, recall, recallRange } from '../../src/v2/memory.ts';
import { retrieve } from '../../src/v2/retrieve.ts';
import { validate } from '../../src/v2/state.ts';
import type { Category, Profile } from '../../src/v2/contracts.ts';
import type { Cue } from '../../src/v2/memory.ts';

const normal: Profile[]=[{from:0,ability:'ordinary'}];
const base=harbour().memories[0];
const samples: [string,Category,Profile['ability'],number,Cue,number,number,number,string][]=[
  ['M01','food','ordinary',3,1,.015625,.0015625,.03125,'none'],
  ['M02','food','specialist',3,1,.353553,.035355,.707107,'detail'],
  ['M03','food','perfect',1095,1,1,.1,1,'detail'],
  ['M04','joke','ordinary',14,0,.25,.0875,.25,'gist'],
  ['M05','joke','ordinary',30,1,.051271,.017945,.102542,'none'],
  ['M06','rescue','ordinary',10950,0,1,1,1,'detail'],
  ['M08','conversation','ordinary',3,.5,.5,.15,.75,'detail'],
];
it.each(samples)('%s computes one person’s memory',(_,category,ability,days,q,r,m,a,level)=>{
  const result=recall({...base,category,protected:category==='rescue'},[{from:0,ability,specialty:'food'}],DAY*days,q)!;
  expect(result.r).toBeCloseTo(r,5); expect(result.effective).toBeCloseTo(m,5);
  expect(result.a).toBeCloseTo(a,5); expect(result.level).toBe(level);
});

it('M07 M09 M18 no secret, protected detail or internal reference crosses speakers',()=>{
  const w=harbour(), cues=cuesFor(question);
  w.memories.push({...base,id:'secret-42',private:true,detail:'暗号',owner:'舟'});
  expect(actorView(w,'舟',cues).map(m=>m.ref)).toEqual(['舟-food']);
  expect(actorView(w,'岚',cues).map(m=>m.ref)).toEqual(['saved']);
  expect(actorView(w,'学徒',cues)).toEqual([]);
  expect(()=>actorView(w,'不存在',cues)).toThrow('SCOPE_DENIED');
});

it('M10 independent blocks and irreversible erasure override permanent retention',()=>{
  const m=harbour().memories[2];
  for(const source of ['a','b']) m.changes.push({source,at:40,action:'block'});
  m.changes.push({source:'c',at:50,action:'release',target:'a'},{source:'d',at:60,action:'release',target:'b'});
  expect(recall(m,normal,50,1)).toBeNull();
  expect(recall(m,normal,60,1)?.text).toContain('玩家');
  m.changes.push({source:'e',at:80,action:'erase'});
  expect(recall(m,normal,90,1)).toBeNull();
});

it('M11 alternate sources effective immediately and missing sources rejected',()=>{
  const w=harbour('船主');
  expect(actorView(w,'岚',{rescue:1})[0].text).toContain('船主');
  w.events=w.events.filter(e=>e.id!=='meal');
  expect(()=>validate(w)).toThrow('NEEDS_EVIDENCE');
});

it('M12 reading does not change state, an evidenced rehearsal counts once',()=>{
  const w=harbour(), m=w.memories[0], before=structuredClone(m);
  for(let i=0;i<5;i++) recall(m,normal,360,1);
  expect(m).toEqual(before);
  for(let i=0;i<2;i++) m.changes.push({source:'rehearsed',at:360,action:'reinforce'});
  expect(recall(m,normal,360,1)?.r).toBeCloseTo(.25+.75*Math.SQRT1_2);
});

it('M13 overdue obligation survives fading, transitive causes and mentions survive zero optional budget',()=>{
  const w=harbour();
  w.events[0].due=1440;
  const result=retrieve(w,{text:'听说',optionalLimit:0});
  expect(result.facts.map(x=>x.id)).toEqual(['meal','rumour','rescue']);
  expect(retrieve(w,{text:'早饭',aliases:{早餐:['早饭']}}).facts[0].id).toBe('meal');
  expect(()=>retrieve(w,{text:'',mentioned:['unknown']})).toThrow('NEEDS_EVIDENCE');
});

it('M14 hearsay may disagree with the world',()=>{
  const w=harbour();
  expect(actorView(w,'学徒',{conversation:1})[0]).toMatchObject({origin:'heard',text:'我听说是船主救了岚。'});
  expect(retrieve(w,{text:'救'}).facts[0].account).toContain('玩家');
});

it('M15 change of ability preserves previous loss, not future knowledge',()=>{
  const profiles:Profile[]=[...normal,{from:DAY,ability:'perfect'}];
  expect(recall(base,profiles,DAY*30,1)?.level).toBe('gist');
  expect(actorView(harbour(),'岚',{rescue:1},29)).toEqual([]);
});
it('M16 precision uses unrounded thresholds',()=>{
  expect(recallRange(base,normal,0,DAY,1)?.level).toBe('gist');
  expect([.149,.15,.599,.6].map(precision)).toEqual(['none','gist','gist','detail']);
});
it('M17 irrelevant permanent memory is omitted',()=>{
  expect(actorView(harbour(),'岚',cuesFor('买菜'))).toEqual([]);
});
