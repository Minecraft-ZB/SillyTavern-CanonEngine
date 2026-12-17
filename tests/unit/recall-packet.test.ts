import {describe,expect,it,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {ROOT} from './helpers';
import {makeEngine,tick} from './fake';
import {buildPacket,retrieve,type HistoryPlan} from '../../src/core/runtime/context';
import {parallel,type Run} from '../../src/hosts/sillytavern/live-recall';

async function scene(){
  const {engine}=makeEngine();
  await engine.bind(readFileSync(join(ROOT,'examples','demo','demo.canon.json'),'utf8'),{startTick:tick(1,9,30),mode:'new'});
  await engine.reconcile('t');
  const index=engine.current!.index,now=index.state.clock.lo;
  const retrieval=retrieve(index,{refs:[],claims:[],sceneEntityIds:[],causalSeedEntityIds:[],freeText:[],checkpointTick:now});
  const indexed=new Set(['origin','meeting','private']);
  const title='重逢',account='信使在城东重逢，承诺在午夜前送达。'+'完整记录'.repeat(64);
  for(const id of indexed){
    index.state.occurrences.set(id,{occurrenceId:id,seq:5,recordId:'r',commitId:'c',kind:'world_event',sourceMessageIds:[],actors:[],affected:[],locations:[],refPhrases:[],
      title,account:id==='private'?'个人经历':id==='origin'?'前因内容':account,origin:'gm',time:{lo:now,hi:now,precision:'minute'},
      visibility:{mode:id==='private'?'restricted':'public',knower_ids:[]},causes:id==='meeting'?['origin']:[],outcome:[]});
    retrieval.occurrences.set(id,new Set(['mentioned']));
  }
  const run:Run={mode:'live',phase:'',lanes:[],elapsed:0,overlap:0,note:'',revision:1};
  const row={id:'meeting',title,detail:account.slice(0,20),seq:5,age:1,score:1,cue:'短语'};
  await parallel(run,[{role:'world',rows:[{...row,original:title+' — '+account}]},
    {role:'memory',actor:'信使',rows:[{...row,id:'private'}]}],'城东重逢','fake',new AbortController().signal,
    async body=>({choices:[{message:{content:body.messages[0].content.includes('人物记忆')?'{"ids":[1]}':'{"ids":[1],"parents":[1]}'}}]}),
    undefined,{lookup:{index,indexed,read:async()=>{}}});
  const report=vi.fn<HistoryPlan['report']>();
  const historyPlan={keep:indexed,indexed,excerpts:run.excerpts,report};
  const args={pack:index.pack,index,retrieval,checkpointTick:now,origin:null,sceneLabel:'',playerScope:[],plan:null,
    forced:false,stagedNotes:[],opportunities:[],budgetChars:100000,horizon:0};
  return {args,historyPlan,run,account,report};
}

describe('verified history and supplementary recall',()=>{
  it('links the exact selected public account and parent once without erasing private detail or any repair facts',async()=>{
    const {args,historyPlan,run,account,report}=await scene();
    const full=buildPacket(args);
    expect(run.note).toContain('仅限信使');
    expect(run.note).not.toContain('个人经历');
    const linked=buildPacket({...args,historyPlan,storyRecall:run.note});
    expect(linked.facts).toBe(full.facts);
    expect(linked.text).toContain('个人经历');
    expect(linked.text).toContain('restricted');
    expect(linked.text).toContain('前因 [origin]');
    expect(linked.text).toContain('详见补充检索〔记1〕');
    expect(linked.text+run.note).toContain(account);
    expect(linked.text).not.toContain(account);
    expect((linked.text+run.note).split('前因内容')).toHaveLength(2);
    expect(report.mock.calls[0][0]).toMatchObject({linked:2,before:full.text.length,after:linked.text.length});
    expect(linked.text.length).toBeLessThan(full.text.length);
    expect(linked.text.length).toBe(linked.required+linked.optional);
    const tight=buildPacket({...args,historyPlan,storyRecall:run.note,budgetChars:linked.required});
    expect(tight.facts).toBe(full.facts);
    expect(tight.text).toContain('详见补充检索〔记1〕');
  });
  it('keeps self-contained accounts for minds, reviewers, stale evidence and missing links',async()=>{
    const {args,historyPlan,run,account}=await scene();
    for(const opts of [{},{review:true,storyRecall:run.note},{storyRecall:run.note.replace('午夜','凌晨')}]){
      expect(buildPacket({...args,historyPlan,...opts}).text).toContain(account);
    }
    args.index.state.occurrences.get('meeting')!.account+='补录';
    expect(buildPacket({...args,historyPlan,storyRecall:run.note}).text).toContain(account+'补录');
  });
});
