import {describe,expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {ROOT} from './helpers';
import {makeEngine,tick} from './fake';
import {applyPrompt,analysisPrompt,narrativePrompt,playerVoice,promptMode,resolvePolicy,validNote,DEFAULT_SETTINGS,type PromptPolicy} from '../../src/core';
import {PROMPTS,gmRulesFor,REPAIR_INSTRUCTION,HARD_LAST_RESORT_INSTRUCTION} from '../../src/core/runtime/prompts';
import {policyFor,scopeKeys,savePage,checkFormat,rememberCopy,inheritCopy,type PromptBook} from '../../src/hosts/sillytavern/prompt-book';
import {accountSettings} from '../../src/hosts/sillytavern/settings';
import {storyForReview} from '../../src/hosts/sillytavern/story';
import {requestFor} from '../../src/hosts/sillytavern/live-recall';
import {forgetPrompts,lastPrompt,observePrompt} from '../../src/hosts/sillytavern/prompt-samples';
import {applyDraft,library} from '../../src/hosts/sillytavern/workshop-data';
const voice=playerVoice(DEFAULT_SETTINGS.playerVoice);
const guided=resolvePolicy(true,[]);
const pack=readFileSync(join(ROOT,'examples/demo/demo.canon.json'),'utf8');
describe('prompt center',()=>{
  it('preserves the account object across nested reads and a serialized reload',()=>{
    const es={canonEngine:{notifyDone:false}};
    const first=accountSettings(es);
    expect(accountSettings(es)).toBe(first);
    first.promptBook=savePage(undefined,'global',{mode:'character'});
    const reload=accountSettings(JSON.parse(JSON.stringify(es)));
    expect(reload.promptBook!.global.current.mode).toBe('character');
    expect(reload.notifyDone).toBe(false);
  });
  it('snapshots every setting before a delayed checkpoint open and isolates edits across generations',async()=>{
    const {engine,host}=makeEngine();
    await engine.bind(pack,{mode:'new',startTick:tick(1,8)});
    const avatar='demo.png',parent=structuredClone(engine.campaign()!);
    const keys=scopeKeys(avatar,parent);
    const target=(file_name:string)=>({avatar_url:avatar,is_group:false,file_name});
    const event=(from:string,name:string)=>({sourceTarget:target(from+'.jsonl'),targetTarget:target(name),branchName:name});
    let book:PromptBook|undefined=savePage(undefined,keys[1],{writing:'Write quietly',rules:{mind:{note:'memory'}}});
    book=savePage(book,keys[2],{mode:'character',scene:'正文',status:'panel',rules:{evaluate:{mode:'legacy'},story:{note:'then'}}});
    const effective=policyFor(book,keys,true);
    book=rememberCopy(book,avatar,parent,true,event(parent.chatId,'later'));
    book=savePage(book,keys[2],{mode:'legacy',rules:{story:{note:'after'}}});
    book=JSON.parse(JSON.stringify(book));
    Object.assign(host,{inheritPrompts:(source:typeof parent,chat:string,id:string)=>{
      book=inheritCopy(book,avatar,source,chat,id,false,true);
    }});
    host.chatIdValue='later.jsonl';host.integrityValue='i-2';
    await engine.onChatLoaded();
    const child=structuredClone(engine.campaign()!),childKeys=scopeKeys(avatar,child);
    expect(policyFor(book,childKeys,false)).toEqual(effective);
    expect(book![childKeys[2]].prior).toEqual([]);
    expect(Object.keys(book!).some(k=>k.startsWith('copy-'))).toBe(false);
    expect(policyFor(book,keys,true).mode).toBe('legacy');
    book=rememberCopy(book,avatar,child,false,event('later','nested'));
    book=savePage(book,childKeys[2],{mode:'guided'});
    host.chatIdValue='nested';host.integrityValue='i-3';
    await engine.onChatLoaded();
    const grand=scopeKeys(avatar,engine.campaign());
    expect(policyFor(book,grand,false)).toEqual(effective);
    expect(policyFor(book,childKeys,false).mode).toBe('guided');
    expect(policyFor(book,keys,true).mode).toBe('legacy');
    host.reload();await engine.onChatLoaded();
    expect(policyFor(book,scopeKeys(avatar,engine.campaign()),false)).toEqual(effective);
  });
  it('inherits the bound default without granting it to old siblings or another card',async()=>{
    const {engine}=makeEngine();
    await engine.bind(pack,{mode:'new',startTick:tick(1,8)});
    const c=engine.campaign()!,avatar='a.png';
    const event={sourceTarget:{avatar_url:avatar,file_name:c.chatId},targetTarget:{avatar_url:avatar,file_name:'new'}};
    expect(rememberCopy(undefined,'b.png',c,true,event)).toBeUndefined();
    const staged=rememberCopy(undefined,avatar,c,true,event);
    expect(inheritCopy(staged,'b.png',c,'new','other',true,true)).toBe(staged);
    expect(inheritCopy(staged,avatar,c,'old','sibling',true,true)).toBe(staged);
    const next=inheritCopy(staged,avatar,c,'new','child',true,true);
    const check=(id:string)=>policyFor(next,scopeKeys(avatar,{...c,branchId:id}),false).mode;
    expect(check('child')).toBe('guided');
    expect(check('sibling')).toBe('legacy');
    expect(inheritCopy(next,avatar,c,'new','child',false,false)).toBe(next);
    const fallback=inheritCopy(undefined,avatar,c,'another','fork',true,false);
    expect(policyFor(fallback,scopeKeys(avatar,{...c,branchId:'fork'}),false).mode).toBe('guided');
  });
  it('keeps an old save on the exact original rules, including its player voice',()=>{
    const p=resolvePolicy(false,[]);
    for(const leap of [false,true])expect(narrativePrompt(p,voice,leap)).toBe(gmRulesFor(voice,leap));
    for(const task of ['extract_user','mind','discover','evaluate'] as const)expect(analysisPrompt(p,task)).toBe(PROMPTS[task]);
    expect(applyPrompt(p,'repair',REPAIR_INSTRUCTION([],''))).toBe(REPAIR_INSTRUCTION([],''));
    expect(applyPrompt(p,'workshop','existing')).toBe('existing');
  });
  it('reduces fixed instructions without changing schema or due-event requirements',()=>{
    for(const task of ['extract_user','evaluate'] as const){
      const old=PROMPTS[task],next=analysisPrompt(guided,task);
      expect(next.length).toBeLessThan(old.length*0.9);
      expect(next.split('SHAPE: ')[1]).toBe(old.split('SHAPE: ')[1]);
    }
    const gate=analysisPrompt(guided,'evaluate');
    for(const field of ['hard_checks','transitions','time_evidence','player_voice','minutes','relations:','opening ledger','[0,1439]'])expect(gate).toContain(field);
    expect(narrativePrompt(guided,voice)).toContain('HARD');
    expect(narrativePrompt(guided,voice).length).toBeLessThan(gmRulesFor(voice).length);
    expect(applyPrompt(guided,'repair',HARD_LAST_RESORT_INSTRUCTION(['problem'],['event'],'facts'))).not.toContain('Output only the narrative.');
  });
  it('keeps scopes independent, supports rollback and respects a more specific legacy switch',async()=>{
    const {engine}=makeEngine();
    await engine.bind(pack,{mode:'new',startTick:tick(1,8)});
    const c=engine.campaign()!,keys=scopeKeys('one.png',c),raw=JSON.stringify(c);
    let book:PromptBook=savePage(undefined,'global',{mode:'guided',rules:{story:{note:'global'}}});
    book=savePage(book,keys[1],{mode:'character',rules:{story:{note:'card'}}});
    book=savePage(book,keys[2],{rules:{story:{note:'local'},evaluate:{mode:'legacy'}}});
    const policy=policyFor(book,keys,false);
    expect(narrativePrompt(policy,voice)).toContain('Stay in the role');
    expect(narrativePrompt(policy,voice)).toContain('local');
    expect(analysisPrompt(policy,'evaluate')).toBe(PROMPTS.evaluate);
    expect(policyFor(book,scopeKeys('one.png',{...c,branchId:'child'}),false).rules.story?.note).toBe('card');
    expect(policyFor(book,scopeKeys('two.png',c),false).rules.story?.note).toBe('global');
    expect(scopeKeys('one.png',{...c,chatId:'renamed'})).toEqual(keys);
    book=savePage(book,keys[2],{mode:'legacy'});
    expect(narrativePrompt(policyFor(book,keys,true),voice)).toBe(gmRulesFor(voice));
    const previous=book[keys[2]].prior[0].layer;
    book=savePage(book,keys[2],previous);
    expect(promptMode(policyFor(book,keys,true),'evaluate')).toBe('legacy');
    for(let i=0;i<8;i++)book=savePage(book,keys[2],{rules:{mind:{note:String(i)}}});
    expect(book[keys[2]].prior).toHaveLength(5);
    expect(JSON.stringify(c)).toBe(raw);
  });
  it('isolates private requests and rejects macro/alias collisions',()=>{
    expect(validNote('{{user}}')).toBe(false);
    expect(()=>savePage(undefined,'global',{rules:{story:{note:'x'.repeat(2001)}}})).toThrow();
    expect(checkFormat({...guided,scene:'foo',status:'foo'})).toBeTruthy();
    expect(checkFormat({...guided,status:'好感'},'好感')).toBeTruthy();
    expect(checkFormat({...guided,status:'think'})).toBeTruthy();
    observePrompt('story',[{role:'system',content:'secret_id=private-credential hello'}]);
    expect(lastPrompt('story')!.text).not.toContain('private-credential');
    forgetPrompts();expect(lastPrompt('story')).toBeUndefined();
  });
  it('supports preset aliases and keeps unrecognized or malformed content intact',()=>{
    const p={scene:'正文',status:'player_status'};
    const original='<正文>雨停了。</正文><player_status>背包</player_status>';
    expect(storyForReview(original)).toBe(original);
    expect(storyForReview(original,'',p)).toBe('雨停了。');
    for(const bad of [original.slice(0,-2),original.replace('</正文>','</story_scene>'),'<正文><player_status>文字</player_status></正文>'])
      expect(storyForReview(bad,'',p)).toBe(bad);
    expect(storyForReview(original+'<UpdateVariable>1</UpdateVariable>','',p)).toContain('<UpdateVariable>');
  });
  it('applies specialist guidance without changing tool limits or adding reads',()=>{
    const lane={role:'memory' as const,actor:'A',rows:[]};
    const policy=resolvePolicy(true,[{rules:{recall:{note:'本局提示'}}}]);
    const a=requestFor(lane,'','',true),b=requestFor(lane,'','',true,policy);
    expect(b.messages[0].content).toContain('本局提示');
    expect(b.messages[0].content).not.toContain('parents');
    expect(a.messages[1]).toEqual(b.messages[1]);
    expect(b.max_tokens).toBe(a.max_tokens);
  });
  it('routes an actual simulated turn through extraction, draft, repair, and review',async()=>{
    const {engine,host,model}=makeEngine();
    const policy:PromptPolicy=resolvePolicy(true,[{writing:'VOICE MARKER',rules:{repair:{note:'REPAIR MARKER'},extract_user:{note:'INPUT MARKER'}}}]);
    Object.assign(host,{promptPolicy:()=>policy,reviewText:storyForReview,recallForTurn:async()=>'\n\nRECALL MARKER'});
    await engine.bind(pack,{mode:'new',startTick:tick(1,8)});
    await engine.reconcile('start');model.calls.length=0;
    host.addUser('I listen.');
    const raw='<story_scene>The bell rang.</story_scene><status>Panel</status>';
    model.draft('<story_scene>[CANON ENGINE] leaked</story_scene>',raw);
    expect(await engine.runOperation('normal')).toBe(true);
    expect(model.tasks('draft')).toHaveLength(2);
    for(const {input} of model.tasks('draft')){
      expect(input.engineContext).toContain('VOICE MARKER');
      expect(input.engineContext).toContain('RECALL MARKER');
    }
    expect(model.tasks('extract_user')[0].messages?.[0].content).toContain('INPUT MARKER');
    expect(model.tasks('draft')[1].input.instruction).toContain('REPAIR MARKER');
    expect(model.tasks('evaluate').at(-1)?.input.candidate).toBe('The bell rang.');
    expect(model.tasks('evaluate').at(-1)?.messages?.[0].content).toContain('opening ledger');
    expect(host.chat.at(-1)?.text).toBe(raw);
    const draft=library(engine,host.readTranscript());
    const edit={id:'prompt/story',field:'本局补充',before:'',after:'语气平和',why:'test'};
    applyDraft(draft,[edit],()=>{throw Error('Unexpected chat mutation');});
    expect(draft.data.workshopPanel?.promptNotes?.story).toBe('语气平和');
    expect(engine.campaign()?.workshopPanel).toBeUndefined();
    expect(()=>applyDraft(library(engine,host.readTranscript()),[{...edit,field:'规则预览'}],()=>'' )).toThrow();
  });
});
