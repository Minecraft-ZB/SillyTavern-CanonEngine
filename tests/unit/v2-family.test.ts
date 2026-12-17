import {afterEach,describe,expect,it,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {ROOT} from './helpers';
import {makeEngine,tick} from './fake';
import {sha256} from '../../src/core';
import type {StHost} from '../../src/hosts/sillytavern/st';
import {binding,verifyIndex} from '../../src/hosts/sillytavern/live-recall';
vi.mock('pg',()=>({default:{}}));
const hash=(x:unknown)=>sha256(JSON.stringify(x));
afterEach(()=>{vi.unstubAllGlobals();vi.resetModules();});
async function setup(){
  const {engine,host,model}=makeEngine();
  await engine.bind(readFileSync(join(ROOT,'examples','demo','demo.canon.json'),'utf8'),{startTick:tick(1,9,30),mode:'new'});
  host.addUser('Look around.');
  model.draft('A boat. [A]');
  expect(await engine.runOperation('normal')).toBe(true);
  const c=engine.campaign()!;
  const config={character:'character',file:host.chatId()+'.jsonl',scope:binding(c.chatId,c.sessionId,c.branchId,c.packHash),family:hash([c.sessionId,c.branchId,c.packHash])};
  vi.stubGlobal('__CANON_CHECKPOINT__',config.scope);
  vi.stubGlobal('__CANON_FAMILY__',config.family);
  vi.stubGlobal('__CANON_CHARACTER__',hash(config.character));
  const context={characters:[{avatar:'character.png'}],characterId:0};
  vi.stubGlobal('SillyTavern',{getContext:()=>context});
  const cp=await import('../../src/hosts/sillytavern/checkpoint');
  const service=await import('../../server/canon-memory/index.mjs');
  return {engine,host,model,c,config,context,st:host as unknown as StHost,cp,service};
}
describe('native family and independent projections',()=>{
  it('discovers opt-in account support without an old family and rejects other accounts, cards and saves',async()=>{
    const {context,c,st,service}=await setup();
    vi.resetModules();
    for(const suffix of ['CHECKPOINT','FAMILY','CHARACTER'])vi.stubGlobal('__CANON_'+suffix+'__','');
    vi.stubGlobal('location',{origin:'https://host.test'});
    Object.assign(context,{getRequestHeaders:()=>({})});
    const config={owner:'tester',universal:true};
    const fetch=vi.fn(async(url:any)=>new Response(JSON.stringify(String(url).endsWith('checkpoint.local.json')?
      {version:2,universal:true}:{version:2,namespace:hash(['owner',config.owner])})));
    vi.stubGlobal('fetch',fetch);
    const cp=await import('../../src/hosts/sillytavern/checkpoint');
    expect(cp.matches(st)).toBe(false);
    await cp.loadLocalBinding('https://host.test/extension/dist/index.js');
    await cp.discoverMemory();
    const t={scope:cp.checkpointScope(st),file:c.chatId+'.jsonl',character:'character'};
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(t.scope).toHaveLength(64);
    expect(()=>service.verifyFamily(config,t,c)).not.toThrow();
    for(const other of [{owner:'other',universal:true},{...config,universal:false}])
      expect(()=>service.verifyFamily(other,t,c)).toThrow();
    for(const change of [{branchId:'changed'},{enabled:false},{pendingTransaction:{}},{chatId:'changed'}])
      expect(()=>service.verifyFamily(config,t,{...c,...change})).toThrow();
    context.characters[0].avatar='next.png';
    expect(cp.checkpointScope(st)).not.toBe(t.scope);
    expect(()=>service.verifyFamily(config,{...t,character:'next'},c)).toThrow();
  });
  it('recognizes children, copied files with the same integrity, descendants and moves without enabling their parent',async()=>{
    const {engine,host,c,config,context,st,cp,service}=await setup();
    const root=c.branchId,keys=new Set<string>(),scopes=new Set<string>();
    const original=structuredClone(c);
    for(const name of ['chat-1','child','checkpoint','renamed','copy']){
      if(name==='child')host.integrityValue='native';
      host.chatIdValue=name;
      const key=cp.prepareCheckpoint(st)!;
      await engine.onChatLoaded();
      expect(cp.prepareCheckpoint(st)).toBe(key);
      const scope=cp.checkpointScope(st);
      expect(scope).toBeTruthy();
      expect(cp.matches(st)).toBe(true);
      expect(c.ledgerRecords.every(r=>r.branchId===c.branchId)).toBe(true);
      expect(c.recoveryState.status).toBe('ok');
      expect(()=>service.verifyFamily(config,{scope,file:name+'.jsonl',character:config.character},c)).not.toThrow();
      keys.add(key);scopes.add(scope);
    }
    expect(c.checkpointRoot).toBe(root);
    expect(scopes.size).toBe(5);expect(keys.size).toBe(5);
    context.characters[0].avatar='moved.png';
    const moved=cp.checkpointScope(st);
    expect(scopes.has(moved)).toBe(false);
    expect(()=>service.verifyFamily(config,{scope:moved,file:'copy.jsonl',character:'moved'},c)).not.toThrow();
    const parent={...original,chatId:'parent',branchId:'older',parentBranch:null};
    host.setCampaign(parent);host.chatIdValue='parent';
    expect(cp.matches(st)).toBe(false);
    expect(cp.rootOf({...c,sessionId:'other'})).toBeUndefined();
    expect(cp.rootOf({...c,packHash:'other'})).toBeUndefined();
    expect(()=>service.verifyFamily(config,{scope:hash(['moved',binding('parent',c.sessionId,'older',c.packHash)]),file:'parent.jsonl',character:'moved'},parent)).toThrow('scope');
    for(const bad of ['../x.jsonl','..\\x.jsonl','C:root.jsonl','chat.txt']){
      expect(()=>service.target(config,{file:bad,scope:config.scope})).toThrow('scope');
    }
  });
  it('limits a new memory to the selected swipe and omits later interventions on truncated branches',async()=>{
    const {engine,host,model,c,st,cp}=await setup();
    const last=host.readTranscript().at(-1)!;
    const record=structuredClone(c.ledgerRecords.at(-1)!);
    record.recordId='only-A';record.summary='only-A';
    c.manualRecords=[{at:1,afterMessageId:last.messageId,afterVariantId:last.variantId,record}];
    const present=()=>c.ledgerRecords.some(r=>r.recordId==='only-A');
    await engine.reconcile('manual');expect(present()).toBe(true);
    model.draft('Other boat. [B]');
    expect(await engine.runOperation('swipe')).toBe(true);
    expect(present()).toBe(false);
    host.selectSwipe(last.index,0);
    await engine.reconcile('back');
    expect(present()).toBe(true);
    host.chat.pop();host.chatIdValue='short branch';cp.prepareCheckpoint(st);
    await engine.onChatLoaded();
    expect(present()).toBe(false);
    expect(c.manualRecords).toHaveLength(0);
    expect(c.manifest).toHaveLength(host.chat.length);
    const empty=verifyIndex({scope:'new',revision:0,hits:[],proof:hash([]),count:0},'new',0,[],[]);
    expect(empty.indexed.size).toBe(0);
  });
});
