import {expect,it} from 'vitest';
import { selected,prose } from '../../src/v2/import-v1';
import { harbour,question } from '../../src/v2/harbour';
import { validate, restore, backup } from '../../src/v2/state';
import { actorView } from '../../src/v2/memory';
import { inspectRetrieval, retrieve } from '../../src/v2/retrieve';
import { turn } from '../../src/v2/turn';
import type { World } from '../../src/v2/contracts';

it('uses selected text and verifies attachments and variant, never an inactive swipe',()=>{
  const row={mes:'one',name:'test',swipes:['zero','one'],swipe_id:1,extra:{canonEngine:{mid:'m',vid:'b'}}};
  expect(selected(row,0)).toMatchObject({messageId:'m',variantId:'b',text:'one'});
  expect(()=>selected({...row,swipe_id:0},0)).toThrow('STALE_SWIPE');
  expect(selected(row,0).contentHash).not.toBe(selected({...row,extra:{...row.extra,files:[{url:'example'}]}},0).contentHash);
});
it('preserves clean prose and rejects incomplete controls',()=>{
  expect(prose('早安<SUOT>内部</SUOT>')).toBe('早安');
  expect(prose('<story_driver>内部</story_driver><story_scene>晚上好</story_scene><status>数值</status>')).toBe('晚上好');
  expect(()=>prose('正文<think>不完整')).toThrow('UNRESOLVED_MARKUP');
});

function imported(): World {
  const w=harbour();
  w.events=w.events.slice(0,2);
  w.memories=[{...w.memories[0],origin:'recorded',private:true}];
  w.imported={version:'1',revision:2,mode:'review-only',branch:'branch',fingerprint:'test',originDate:null,entities:[],panels:[],facts:[],
    records:[
      {id:'first',kind:'canon_occurrence',seq:1,refs:[],bootstrap:true,packEvent:'opening',changes:[]},
      {id:'next',kind:'world_event',seq:2,refs:['m1'],bootstrap:false,changes:[]},
    ]};
  w.events[0].source='first';
  w.events[0].evidence={recordId:'first',origin:'bootstrap',title:'opening',hi:5,precision:'range',actors:[],affected:[],places:[],
    visibility:'restricted',knowers:['岚'],bootstrapPackId:'opening',missingCauses:[],outcome:[]};
  w.events[1].evidence={...w.events[0].evidence,recordId:'next',origin:'gm',hi:20,bootstrapPackId:undefined,missingCauses:['absent']};
  return w;
}
it('preserves independent opening provenance without inventing a conversation message',()=>{
  const w=imported();
  expect(restore(backup(w)).messages).toEqual(w.messages);
  w.imported!.records[0].packEvent='other';
  expect(()=>validate(w)).toThrow('BAD_PROVENANCE');
});
it('keeps missing links visible for inspection but blocks generation based on them',()=>{
  const w=imported();
  expect(inspectRetrieval(w,{text:'离开'}).missing).toEqual(['leave']);
  expect(()=>retrieve(w,{text:'离开'})).toThrow('NEEDS_EVIDENCE');
  expect(retrieve(w,{text:'早餐'}).facts[0].id).toBe('meal');
});
it('quarantines private imports before even the first model request',async()=>{
  const w=imported();
  let calls=0;
  expect(actorView(w,'岚',{food:1})).toEqual([]);
  await expect(turn(w,question,async()=>{calls++;return {};},{actors:['岚']})).rejects.toThrow('REVIEW_ONLY');
  expect(calls).toBe(0);
  w.memories[0].owner='舟';
  expect(()=>validate(w)).toThrow('SCOPE_DENIED');
});
