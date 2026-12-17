import { describe, expect, it } from 'vitest';
import type { OverviewEdit } from '../../src/core/runtime/overview-edit';
import type { OriginalEvent } from '../../src/core/runtime/types';
import { makeEngine, occ, tick } from './fake';
import { demoRaw } from './helpers';

const move=(originalId:string,targetId:string,position:'before'|'after'='before'):OverviewEdit=>
  ({kind:'move',originalId,targetId,position});
const cause=(originalId:string,causeId:string|null,note?:string):OverviewEdit=>
  ({kind:'cause',originalId,causeId,note});
const ids=['序章','开门','读信','上船','海港','集市'];
async function setup(ordered=true){
  const {engine,host,model}=makeEngine();
  host.chat[0].role='system'; // Ignored greeting, no unread story message.
  await engine.bind(JSON.stringify(demoRaw()),{startTick:tick(0,9),mode:'new'});
  await engine.reconcile('ready',{allowModel:false});
  const campaign=engine.campaign()!;
  const rows:OriginalEvent[]=[...ids,'庆典'].map((id,i)=>({
    id,title:id,tick:tick(0,8+i),source:'test',summary:id==='开门'?'旧钟楼的门被打开。':id+'的剧情',
    timeNote:id==='庆典'?'日期 · 原文':'日期 · 推定',
  }));
  rows[2].causeId='开门';
  rows[2].causeNote='本章原文';
  await engine.setOriginalLine(rows,campaign,['排除'],ordered?{version:1,ids,startId:'开门',restart:'try-2'}:null);
  return {engine,host,model,campaign};
}

describe('剧情总览的本局原作线编辑',()=>{
  it('previews multiple edits without side effects and saves only the reviewed order and links',async()=>{
    const {engine,host,model,campaign:c}=await setup();
    const original=structuredClone(c), before=structuredClone(host.chat), calls=model.calls.length, saves=host.saves;
    const base=engine.previewOverviewEdit([]);
    expect(base.lockedIds).toEqual(['序章','开门']);
    const draft=engine.previewOverviewEdit([move('集市','上船')],base);
    const preview=engine.previewOverviewEdit([...draft.edits,cause('上船','集市',' 先买票 ')],base);
    expect(preview.changes).toHaveLength(2);
    expect(preview.order?.ids).toEqual(['序章','开门','读信','集市','上船','海港']);
    expect(preview.rows.find(r=>r.id==='上船')).toMatchObject({causeId:'集市',causeNote:'先买票',edited:true});
    expect(draft.rows.find(r=>r.id==='上船')?.causeId).toBeUndefined();
    expect(engine.previewOverviewEdit([],draft)).toEqual(base);
    await expect(engine.saveOverviewEdit(preview)).rejects.toThrow('确认');
    await expect(engine.saveOverviewEdit(preview,false)).rejects.toThrow('确认');
    expect(host.saves).toBe(saves);
    expect(c).toStrictEqual(original);
    await engine.saveOverviewEdit(preview,true);
    expect(c).toStrictEqual({...original,originalVersion:original.originalVersion!+1,
      originalLine:preview.rows,originalOrder:{...original.originalOrder,ids:preview.order!.ids}});
    expect(host.persisted.campaign?.originalOrder).toEqual(c.originalOrder);
    expect(host.persisted.campaign?.originalLine).toEqual(c.originalLine);
    expect(host.chat).toStrictEqual(before);
    expect(host.saves).toBe(saves+1);
    expect(model.calls).toHaveLength(calls);
    expect(engine.originalProgress()?.next?.id).toBe('开门');
    await expect(engine.saveOverviewEdit(preview,true)).rejects.toThrow('变化');
    expect(()=>engine.previewOverviewEdit([],base)).toThrow('变化');
  });

  it('protects the enacted prefix and the current step rebuilt from selected replies',async()=>{
    const {engine,host,model,campaign}=await setup();
    const quote='旧钟楼的门被打开了。';
    model.on('evaluate',i=>i.candidate===quote,i=>({
      occurrences:[occ('o1','开门',quote)],
      step_enactments:[{step_id:i.plan_steps.find((s:{step_id:string})=>s.step_id.startsWith('order:')).step_id,
        occurrence_ref:'o1',quote}],
    }));
    host.addUser('我打开旧钟楼的门。');
    model.draft(quote);
    expect(await engine.runOperation('normal')).toBe(true);
    const progress=engine.originalProgress(), log=structuredClone(campaign.ledgerRecords), calls=model.calls.length;
    expect(progress?.done).toEqual(new Set(['开门']));
    expect(progress?.next?.id).toBe('读信');
    expect(engine.previewOverviewEdit([]).lockedIds).toEqual(['序章','开门','读信']);
    for(const edit of [move('海港','读信'),move('读信','集市'),move('集市','开门','after'),
      cause('读信',null),cause('开门','序章'),move('序章','海港')]){
      expect(()=>engine.previewOverviewEdit([edit])).toThrow('锁定');
    }
    const draft=engine.previewOverviewEdit([move('集市','读信','after'),cause('集市','开门')]);
    await engine.saveOverviewEdit(draft,true);
    expect(engine.originalProgress()).toEqual(progress);
    expect(campaign.ledgerRecords).toStrictEqual(log);
    expect(model.calls).toHaveLength(calls);
  });

  it('rejects foreign, reverse, circular or fixed-date moves and validates final dependencies',async()=>{
    const {engine}=await setup();
    for(const edit of [move('集市','庆典'),move('庆典','集市'),move('海港','海港'),move('不在本局','集市'),
      cause('集市','集市'),cause('海港','集市'),cause('集市','资料包事件'),cause('账本','集市')]){
      expect(()=>engine.previewOverviewEdit([edit])).toThrow();
    }
    const preview=engine.previewOverviewEdit([cause('集市','海港'),cause('海港','上船'),cause('上船','庆典')]);
    await engine.saveOverviewEdit(preview,true);
    expect(()=>engine.previewOverviewEdit([cause('庆典','集市')])).toThrow('循环');
    expect(()=>engine.previewOverviewEdit([move('集市','海港')])).toThrow('解除前因');
    const cleared=engine.previewOverviewEdit([cause('集市',null),move('集市','海港')]);
    expect(cleared.rows.find(r=>r.id==='集市')).not.toHaveProperty('causeNote');
    expect(cleared.rows.find(r=>r.id==='集市')).not.toHaveProperty('causeId');
    await engine.saveOverviewEdit(cleared,true);
  });

  it('keeps calendar dates intact and rejects ineffective transactions',async()=>{
    const {engine,campaign,host}=await setup(false);
    const old=campaign.originalLine!.map(r=>r.tick);
    expect(()=>engine.previewOverviewEdit([move('集市','海港')])).toThrow('日历');
    expect(()=>engine.previewOverviewEdit([cause('开门','读信')])).toThrow('更早');
    const unchanged=engine.previewOverviewEdit([cause('读信',null),cause('读信','开门')]);
    expect(unchanged.rows).toEqual(campaign.originalLine);
    await expect(engine.saveOverviewEdit(unchanged,true)).rejects.toThrow('没有');
    const draft=engine.previewOverviewEdit([cause('集市','海港')]);
    await engine.saveOverviewEdit(draft,true);
    expect(campaign.originalOrder).toBeUndefined();
    expect(host.persisted.campaign!.originalLine!.map(r=>r.tick)).toEqual(old);
  });

  it('rejects injected previews and altered rows, order, edits and confirmation text',async()=>{
    const {engine,host}=await setup(), other=await setup();
    const draft=()=>engine.previewOverviewEdit([move('集市','海港')]);
    const saves=host.saves;
    await expect(engine.saveOverviewEdit(structuredClone(draft()),true)).rejects.toThrow('预览');
    await expect(other.engine.saveOverviewEdit(draft(),true)).rejects.toThrow('预览');
    const a=draft(), b=draft(), c=draft(), d=draft();
    a.rows[0].summary='未审内容';
    b.order!.restart='重开';
    c.edits[0].originalId='其他';
    d.changes.splice(0);
    for(const preview of [a,b,c,d]) await expect(engine.saveOverviewEdit(preview,true)).rejects.toThrow('预览');
    expect(host.saves).toBe(saves);
  });

  it.each(['chat','branch','revision','integrity','read-only','epoch','transcript','line','order','omissions','unsaved','switch'])(
    'checks the live %s inside the write lock',async kind=>{
      const {engine,host,campaign:c}=await setup();
      host.integrityValue='rotated after binding';
      const draft=engine.previewOverviewEdit([move('集市','海港')]);
      const saves=host.saves;
      const writing=engine.saveOverviewEdit(draft,true);
      if(kind==='chat')host.chatIdValue='other';
      if(kind==='branch')c.branchId='other';
      if(kind==='revision')c.revision++;
      if(kind==='integrity')host.integrityValue='new';
      if(kind==='read-only')host.writer=false;
      if(kind==='epoch')engine.sourceChanged('swipe');
      if(kind==='transcript')host.edit(0,'新开场');
      if(kind==='line')c.originalLine![0].title='另一版';
      if(kind==='order')c.originalOrder!.ids.reverse();
      if(kind==='omissions')c.originalOmissions!.push('另一条');
      if(kind==='unsaved')c.recoveryState.status='unsaved';
      if(kind==='switch')host.setCampaign(structuredClone(c));
      const before=structuredClone(c);
      await expect(writing).rejects.toThrow();
      expect(c).toStrictEqual(before);
      expect(host.saves).toBe(saves);
    });

  it('serializes concurrent saves against the existing original-line editor',async()=>{
    const {engine,host,campaign}=await setup();
    const a=engine.previewOverviewEdit([move('集市','海港')]), b=engine.previewOverviewEdit([cause('集市','海港')]);
    const saves=host.saves;
    const results=await Promise.allSettled([engine.saveOverviewEdit(a,true),engine.saveOverviewEdit(b,true),
      engine.setOriginalOrder(null,campaign)]);
    expect(results.map(r=>r.status)).toEqual(['fulfilled','rejected','rejected']);
    expect(campaign.originalOrder).toEqual(a.order);
    expect(host.saves).toBe(saves+1);
  });

  it('restores exact previous references on failure and accepts a normal integrity rotation on retry',async()=>{
    const {engine,host,campaign:c}=await setup();
    const {originalLine,originalOrder,originalOmissions,originalVersion}=c;
    host.integrityValue='fresh';
    const draft=engine.previewOverviewEdit([move('集市','上船'),cause('集市','读信')]);
    host.failNextSaves=1;
    await expect(engine.saveOverviewEdit(draft,true)).rejects.toThrow('simulated save failure');
    expect(c.originalLine).toBe(originalLine);
    expect(c.originalOrder).toBe(originalOrder);
    expect(c.originalVersion).toBe(originalVersion);
    expect(c.originalOmissions).toBe(originalOmissions);
    host.saveDelay=async()=>{host.integrityValue='rotated';};
    await engine.saveOverviewEdit(draft,true);
    expect(c.originalOrder).toEqual(draft.order);
  });

  it('does not acknowledge a late save after the host changes chat',async()=>{
    const {engine,host,campaign:c}=await setup();
    const old=structuredClone(c), other=structuredClone(c);
    other.chatId='other';
    const draft=engine.previewOverviewEdit([move('集市','海港')]);
    host.saveDelay=async()=>{host.chatIdValue='other';host.setCampaign(other);};
    await expect(engine.saveOverviewEdit(draft,true)).rejects.toThrow('保存期间');
    expect(c).toStrictEqual(old);
    expect(other.originalOrder).toEqual(old.originalOrder);
  });

  it('never rolls back a newer version when a pending write fails',async()=>{
    const {engine,host,campaign:c}=await setup();
    const newer=structuredClone(c.originalLine!);
    newer[0].title='新版序章';
    const draft=engine.previewOverviewEdit([move('集市','海港')]);
    host.saveDelay=async()=>{c.originalLine=newer; c.originalVersion=30; delete c.originalOrder;};
    host.failNextSaves=1;
    await expect(engine.saveOverviewEdit(draft,true)).rejects.toThrow('simulated save failure');
    expect(c.originalLine).toBe(newer);
    expect(c.originalVersion).toBe(30);
    expect(c.originalOrder).toBeUndefined();
  });
});
