import {describe,it,expect} from 'vitest';
import {sha256,validatePackText} from '../../src/core';
import {preprocess,preprocessLegacy} from '../../src/hosts/sillytavern/atlas-preprocess';
import {scanBooks,type BookSet,type Unit} from '../../src/hosts/sillytavern/atlas-source';
import {buildCoverageLedger,summarizeLedger,type DropRecord} from '../../src/hosts/sillytavern/atlas-ledger';
import {atlasDraft} from '../../src/hosts/sillytavern/atlas-pack';
import {item,type Cache,type Item} from '../../src/hosts/sillytavern/atlas-pipeline';
import {encodeWorld,loadWorld} from '../../src/hosts/sillytavern/world-draft';

const signal=new AbortController().signal;
const makeSet=(entries:Record<string,unknown>[],book='主书'):BookSet=>({
  card:'c1',title:'远航',
  books:[{name:book,role:'主书',selected:true,embedded:entries}],
  load:async()=>({})
});
const approved=(...items:Item[]):Cache[string]=>({
  model:'mock',reviewed:true,approved:true,skip:'',issues:[],items
});

describe('1.89 M1 · preprocess, preserve compatibility, drop ledger and pack isolation',()=>{
  it('strips template comments {{//...}} and {{!--...--}} without isolating the whole entry, while legacy preserves old behavior',()=>{
    const raw='{{// 作者备注：第一章}}{{!-- 多行\n注释 --}}灯塔在黎明前点亮。';
    const old=preprocessLegacy('序章',raw);
    expect(old.portions).toHaveLength(1);
    expect(old.portions[0].gate&&'manual' in old.portions[0].gate).toBe(true);

    const next=preprocess('序章',raw);
    expect(next.warning).toBeUndefined();
    expect(next.portions).toEqual([{body:'灯塔在黎明前点亮。'}]);

    const gated='{{#if stat_data.open}}{{// 门控内注释}}密室开启。{{/if}}';
    const gatedRes=preprocess('密室',gated);
    expect(gatedRes.warning).toBeUndefined();
    expect(gatedRes.portions).toEqual([{body:'密室开启。',gate:{path:['open'],op:'===',value:true}}]);

    expect(preprocess('纯注释','{{// 仅注释}}').reason).toBe('mechanism');
    const unclosed=preprocess('未闭合','{{// 残缺注释\n正文');
    expect(unclosed.portions).toEqual([]);
    expect(unclosed.reason).toBe('unsafe');
  });

  it('handles natural-language unlock conditions conservatively by default and keeps them in body when allowNaturalUnlock is enabled',async()=>{
    const text='解锁条件：完成前章渡海\n旧灯塔重新开放。';
    const conservative=preprocess('灯塔',text);
    expect(conservative.portions[0].body).toBe('旧灯塔重新开放。');
    expect(conservative.portions[0].gate&&'manual' in conservative.portions[0].gate).toBe(true);
    expect(conservative.unlockHints).toEqual(['完成前章渡海']);

    const open=preprocess('灯塔',text,{allowNaturalUnlock:true});
    expect(open.warning).toBeUndefined();
    expect(open.portions).toEqual([{body:text}]);
    expect(open.unlockHints).toEqual(['完成前章渡海']);

    // Machine conditions, expressions, and protected fields remain strictly gated even with allowNaturalUnlock.
    const machine=preprocess('灯塔','解锁条件：stat_data.rank >= 2\n内厅',{allowNaturalUnlock:true});
    expect(machine.portions[0].gate).toEqual({path:['rank'],op:'>=',value:2});
    expect(machine.unlockHints).toBeUndefined();

    const expr=preprocess('灯塔','解锁条件：foo === bar\n密文',{allowNaturalUnlock:true});
    expect(expr.portions[0].gate&&'manual' in expr.portions[0].gate).toBe(true);
    expect(expr.unlockHints).toBeUndefined();

    const secret=preprocess('灯塔','解锁条件：需要密码或令牌\n密文',{allowNaturalUnlock:true});
    expect(secret.portions[0].gate&&'manual' in secret.portions[0].gate).toBe(true);
    expect(secret.unlockHints).toBeUndefined();

    // unlockHints is attached to Unit but must never affect digest(chunk).
    const scan=await scanBooks(makeSet([{uid:'1',comment:'灯塔',content:text}]),signal,new Set(),{allowNaturalUnlock:true});
    expect(scan.units).toHaveLength(1);
    expect(scan.units[0].unlockHints).toEqual(['完成前章渡海']);
    expect(scan.units[0].hash).toBe(sha256(JSON.stringify(['灯塔',[],text])));
  });

  it('keeps 100% identical legacy hashes for both 2000- and 7600-char preserved entries',async()=>{
    const longBody='港'.repeat(3200);
    const old2000=sha256(JSON.stringify(['长卷',['港'],longBody.slice(0,2000)]));
    const old7600=sha256(JSON.stringify(['长卷',['港'],longBody]));

    const hit2000=await scanBooks(makeSet([{uid:'1',comment:'长卷',key:['港'],content:longBody}]),signal,new Set([old2000]));
    expect(hit2000.units.map(u=>u.hash)[0]).toBe(old2000);
    expect(hit2000.units).toHaveLength(2);

    const hit7600=await scanBooks(makeSet([{uid:'1',comment:'长卷',key:['港'],content:longBody}]),signal,new Set([old7600]));
    expect(hit7600.units).toHaveLength(1);
    expect(hit7600.units[0].hash).toBe(old7600);

    // A mixed entry with a preserved legacy chunk keeps the whole entry on legacy preprocessing.
    const mixed='解锁条件：完成前章\n公开段落。';
    const rescued=await scanBooks(makeSet([{uid:'2',comment:'新条',content:mixed}]),signal,new Set([old2000]),{allowNaturalUnlock:true});
    expect(rescued.units).toHaveLength(1);
    expect(rescued.units[0].body).toBe(mixed);

    // Preserved normal portion keeps its exact hash even when another portion exists in the same entry.
    const gatedMixed='公开句。<#ignored>';
    const legacyHash=sha256(JSON.stringify(['旧混合',[],gatedMixed]));
    const keepRes=await scanBooks(makeSet([{uid:'3',comment:'旧混合',content:gatedMixed}]),signal,new Set([legacyHash]));
    expect(keepRes.units[0].hash).toBe(legacyHash);
  });

  it('records lightweight DropRecords for every skip/drop code without leaking body text',async()=>{
    const secretBody='绝密正文不应该出现在丢弃记录详情里_SENTINEL_9912';
    const scan=await scanBooks(makeSet([
      {uid:'1',comment:'停用',disable:true,content:secretBody},
      {uid:'2',comment:'空条',content:'   '},
      {uid:'3',comment:'危险',content:'sk-1234567890abcdefghij '+secretBody},
      {uid:'4',comment:'变量更新',content:'<UpdateVariable>'+secretBody+'</UpdateVariable>'},
      {uid:'5',comment:'排版',content:'---\n<Tag>\n# 标题\n</Tag>'},
      {uid:'6',comment:'全暂存',content:'<% if (unknownFn()) { %>'+secretBody+'<% } %>'},
      {uid:'7',comment:'部分暂存',content:'正常可见。<% if (unknownFn()) { %>'+secretBody+'<% } %>'},
      {uid:'8',comment:'重复条',content:'完全相同的码头记录。'},
      {uid:'9',comment:'重复条',content:'完全相同的码头记录。'},
    ]),signal);

    expect(scan.disabled).toBe(1);
    expect(scan.empty).toBe(1);
    expect(scan.unsafe).toBe(1);
    expect(scan.mechanisms).toBe(1);
    expect(scan.format).toBe(1);
    expect(scan.heldAll).toBe(1);
    expect(scan.duplicates).toBe(1);

    const codes=(scan.dropped??[]).map(d=>`${d.uid}:${d.code}`);
    expect(codes).toEqual([
      '1:disabled','2:empty','3:unsafe','4:mechanism','5:format',
      '6:held_all','7:held_portion','9:duplicate'
    ]);
    expect(JSON.stringify(scan.dropped)).not.toContain('SENTINEL_9912');
    expect(JSON.stringify(scan.dropped)).not.toContain('完全相同的码头记录');
    expect(scan.dropped!.every(d=>d.stage==='scan'&&d.book==='主书'&&typeof d.detail==='string'&&d.detail.length>0)).toBe(true);
    expect(scan.dropped!.find(d=>d.code==='duplicate')?.part).toBe(1);
  });

  it('builds coverage ledger, flags zero-ordered story chapters, excludes disabled entries, and summarizes cleanly',async()=>{
    const ch1='第一章内容：'+'船队启航前往外海。'.repeat(200);
    const ch2='<% if (unknownFlag()) { %>第二章暗潮：'+'风暴逼近灯塔。'.repeat(250)+'<% } %>';
    const bio='人物档案：'+'老船长常年守望港口。'.repeat(250);
    const scan=await scanBooks(makeSet([
      {uid:'1',comment:'第一章 起航',content:ch1},
      {uid:'2',comment:'第二章 暗潮',content:ch2},
      {uid:'3',comment:'第三章 密道',content:'sk-abcdef1234567890abcd'},
      {uid:'4',comment:'第四章 支线篇',content:'支线剧情：'+'寻回漂流瓶。'.repeat(200)},
      {uid:'5',comment:'人物档案·老船长',content:bio},
      {uid:'6',comment:'停用章节 第一章',disable:true,content:ch1},
      {uid:'7',comment:'短章多候选',content:'简短剧情。'},
    ],'海港 #1'),signal);

    const u1=scan.units.find(u=>u.refs[0].uid==='1')!;
    const u4=scan.units.find(u=>u.refs[0].uid==='4')!;
    const u7=scan.units.find(u=>u.refs[0].uid==='7')!;
    const downstream:DropRecord[]=[
      {stage:'order',code:'detached_past',id:'ref_a',title:'旧事',detail:'脱离当下'},
      {stage:'order',code:'non_main',id:'ref_b',title:'闲笔',detail:'非主线'},
    ];
    const ledger=buildCoverageLedger({
      scan,
      candidates:[
        {row:{id:'ref_1',title:'启航'},hash:u1.hash},
        {row:{id:'ref_4',title:'寻瓶'},hash:u4.hash},
        {row:{id:'ref_a',title:'旧事'},hash:u7.hash},
        {row:{id:'ref_b',title:'闲笔'},hash:u7.hash},
      ],
      orderedIds:['ref_1'],
      sideIds:['ref_4'],
      entryChars:{'海港 #1#3':1800},
      drops:downstream,
    });

    // Disabled entry is excluded from entries, but remains in drops.
    expect(ledger.entries.some(e=>e.uid==='6')).toBe(false);
    expect(ledger.drops.some(d=>d.uid==='6'&&d.code==='disabled')).toBe(true);

    // Ch1 ordered, Ch4 side (no warning), bio not story-like (no warning).
    expect(ledger.entries.find(e=>e.uid==='1')?.status).toBe('ordered');
    expect(ledger.entries.find(e=>e.uid==='4')?.status).toBe('side');
    expect(ledger.entries.find(e=>e.uid==='5')?.storyLike).toBe(false);

    // Ch2 (held_all >= 1500 chars), Ch3 (unsafe with entryChars 1800), Ch7 (>= 2 candidates all dropped) warn.
    const warned=ledger.warnings.map(w=>w.uid).sort();
    expect(warned).toEqual(['2','3','7']);
    expect(ledger.warnings.every(w=>w.code==='chapter_zero_ordered')).toBe(true);
    expect(ledger.warnings.find(w=>w.uid==='2')?.dropCodes).toEqual(['held_all']);
    expect(ledger.entries.find(e=>e.uid==='2')?.status).toBe('held');
    expect(ledger.warnings.find(w=>w.uid==='3')?.dropCodes).toEqual(['unsafe']);
    expect(ledger.warnings.find(w=>w.uid==='7')?.dropCodes.sort()).toEqual(['detached_past','non_main']);

    const summary=summarizeLedger(ledger);
    expect(summary.totalEntries).toBe(6);
    expect(summary.ordered).toBe(1);
    expect(summary.side).toBe(1);
    expect(summary.held).toBe(2); // uid 2 (held_all) and uid 5 (unextracted unit with no drops)
    expect(summary.dropped).toBe(2); // uid 3 and uid 7
    expect(summary.warningCount).toBe(3);
    expect(summary.dropsByStage.order).toBe(2);
    expect(summary.dropsByStage.scan).toBe(3);
  });

  it('isolates dream_vision strictly into w.sources (zero entities/events) and routes world rules into sandbox.hints',()=>{
    const port:Unit={hash:'p1',refs:[{book:'海港',uid:'1',title:'港口',part:1}],body:'渡船离港。港口规定：船只夜间必须点亮航灯，禁止无灯出港。',keys:['港口'],lane:'综合'};
    const dream:Unit={hash:'d1',refs:[{book:'海港',uid:'2',title:'《沉城》梦境',part:1}],body:'守灯人梦见沉城浮出海面，与幻影交谈。',keys:['沉城'],lane:'综合'};
    const dep=item({kind:'history',name:'渡船离港',text:'渡船驶离港口。',quote:'渡船离港',result:'进入外海'});
    const dreamEvt={...item({kind:'history',name:'沉城浮现',text:'沉城浮出海面。',quote:'沉城浮出海面',result:'惊醒'}),reality:'dream_vision'} as Item;
    const dreamPerson={...item({kind:'person',name:'幻影',text:'梦中出现的身影。',quote:'与幻影交谈'}),reality:'dream_vision'} as Item;
    const ruleAsHistory={...item({kind:'history',name:'夜间航灯规定',text:'船只夜间必须点亮航灯。',quote:'船只夜间必须点亮航灯',result:'禁止无灯出港',keys:['航灯']}),domain:'world_rule'} as Item;

    const draft=atlasDraft('海港',[port,dream],{
      p1:approved(dep,ruleAsHistory),
      d1:approved(dreamEvt,dreamPerson),
    });
    const encoded=encodeWorld(draft);
    expect(validatePackText(encoded).ok).toBe(true);
    expect(encoded).not.toMatch(/"quote"/);
    const w=loadWorld(encoded).world;

    // Only departure becomes a real timeline event.
    expect(w.events.map(e=>e.title)).toEqual(['渡船离港']);
    // Neither dream event, dream person, nor dream title enters entities/events/hints.
    expect(JSON.stringify([w.entities,w.events,w.sandbox,w.relations])).not.toMatch(/沉城|幻影/);
    const dreamSources=w.sources.filter(s=>s.id.startsWith('dream_'));
    expect(dreamSources).toHaveLength(2);
    expect(dreamSources.every(s=>s.kind==='editorial'&&s.title.startsWith('梦境幻象 · '))).toBe(true);

    // World rule goes into sandbox.hints with kind 'rule' plus editorial source provenance.
    expect(w.sandbox?.hints).toHaveLength(1);
    expect(w.sandbox?.hints[0].kind).toBe('rule');
    expect(w.sandbox?.hints[0].title).toBe('夜间航灯规定');
    expect(w.sandbox?.hints[0].text).toContain('必须点亮航灯');
    expect(w.sandbox?.hints[0].source_refs.length).toBeGreaterThanOrEqual(2);
    expect(w.sources.some(s=>s.id.startsWith('story_')&&s.kind==='editorial'&&s.title.includes('夜间航灯规定'))).toBe(true);

    // Dream-only selection cannot be published as a standalone playable world.
    expect(()=>atlasDraft('仅梦境',[dream],{d1:approved(dreamEvt)})).toThrow(/其他世界资料/);
  });

  it('routes classifyStory-detected dream_vision and rule (including global ruleScope) without explicit item overrides',()=>{
    const regulation:Unit={hash:'r1',refs:[{book:'海港',uid:'10',title:'港口准入条例',part:1}],body:'凡是入港船只夜间必须点亮航灯，禁止无灯出港。',keys:['航灯'],lane:'规则物品'};
    const dreamUnit:Unit={hash:'d2',refs:[{book:'海港',uid:'11',title:'守灯人的梦境',part:1}],body:'高塔在梦中倒塌，钟声回荡。',keys:[],lane:'综合'};
    const novelUnit:Unit={hash:'n1',refs:[{book:'海港',uid:'12',title:'馆藏《夜海》',part:1}],body:'- 类型：虚构小说\n书中规则：必须吹熄蜡烛。',keys:[],lane:'综合'};
    const autoRule=item({kind:'history',name:'入港条例',text:'凡是入港船只夜间必须点亮航灯。',quote:'夜间必须点亮航灯',result:'禁止无灯出港'});
    const globalRule=item({kind:'rule',name:'全局航灯',text:'凡是入港船只夜间必须点亮航灯。',quote:'夜间必须点亮航灯',keys:[],ruleScope:'global'});
    const autoDream=item({kind:'history',name:'高塔倒塌',text:'高塔在梦中倒塌。',quote:'高塔在梦中倒塌',result:'钟声回荡'});
    const novelRule=item({kind:'rule',name:'书中规则',text:'必须吹熄蜡烛。',quote:'必须吹熄蜡烛',keys:['蜡烛']});

    const d=atlasDraft('海港',[regulation,dreamUnit,novelUnit],{
      r1:approved(autoRule,globalRule),
      d2:approved(autoDream),
      n1:approved(novelRule),
    });
    const encoded=encodeWorld(d);
    expect(validatePackText(encoded).ok).toBe(true);
    const w=loadWorld(encoded).world;
    expect(w.events).toEqual([]);
    expect(w.sandbox?.hints.map(h=>[h.kind,h.title])).toEqual([['rule','入港条例'],['rule','全局航灯']]);
    expect(w.sources.some(s=>s.id.startsWith('dream_')&&s.title==='梦境幻象 · 高塔倒塌')).toBe(true);
    expect(w.sources.some(s=>s.id.startsWith('fiction_')&&s.title==='虚构作品 · 书中规则')).toBe(true);
  });

  it('respects 1500-char boundary and avoids false warnings on deduplicated entries whose merged unit is ordered',async()=>{
    const dupBody='第五章正文：'+'海风吹过灯塔。'.repeat(250);
    const scan=await scanBooks(makeSet([
      {uid:'a',comment:'第五章 重复',content:dupBody},
      {uid:'b',comment:'第五章 重复',content:dupBody},
      {uid:'c',comment:'第六章 刚好不足',content:'航'.repeat(1499)},
    ]),signal);
    const merged=scan.units.find(u=>u.refs[0].uid==='a')!;
    expect(merged.refs).toHaveLength(2);
    const ledger=buildCoverageLedger({
      scan,
      candidates:[{row:{id:'ref_dup'},hash:merged.hash}],
      orderedIds:new Set(['ref_dup']),
    });
    expect(ledger.entries.find(e=>e.uid==='a')?.status).toBe('ordered');
    expect(ledger.entries.find(e=>e.uid==='b')?.status).toBe('ordered');
    expect(ledger.entries.find(e=>e.uid==='b')?.dropCodes).toEqual(['duplicate']);
    expect(ledger.entries.find(e=>e.uid==='c')?.storyLike).toBe(false);
    expect(ledger.warnings).toEqual([]);
  });
});
