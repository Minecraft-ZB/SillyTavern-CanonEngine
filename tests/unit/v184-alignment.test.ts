import {describe,expect,it} from 'vitest';
import {alignStory,filterColumns,type Evidence} from '../../src/core/ui/alignment';
import type {OverviewData,OverviewNode} from '../../src/core/ui/overview-model';

const scene=(id:string,rank?:number):OverviewNode=>({id,title:id,rank,caption:'',summary:'',phase:rank===3?'next':rank?'done':undefined});
const data:OverviewData={edges:[],lanes:[
  {side:'pack',id:'order',title:'原作顺序',nodes:[scene('ref:a',1),scene('ref:b',2),scene('ref:c',3)]},
  {side:'pack',id:'fixed',title:'固定日',nodes:[scene('ref:d')]},
  {side:'current',id:'play',title:'本局',nodes:[scene('play:1'),scene('play:2'),scene('play:3'),{...scene('play:4'),now:true}]},
]};
const linked:Evidence[]=[
  {originalId:'ref:a',playId:'play:1',kind:'match',reason:'信件'},
  {originalId:'ref:b',playId:'play:2',kind:'match',reason:'凭证'},
  {originalId:'ref:b',playId:'play:3',kind:'match',reason:'口述'},
];

describe('story comparison groups',()=>{
  it('aligns multiple occurrences above the same scene and keeps the gap before the next step',()=>{
    const m=alignStory(data,linked,[]);
    expect(m.columns.map(c=>c.original?.rank)).toEqual([1,2,undefined,3]);
    expect(m.columns[1].links.map(l=>l.index)).toEqual([2,3]);
    expect(m.columns[m.target].kind).toBe('unknown');
    expect(m.columns[m.recent].original?.rank).toBe(2);
    expect(m.next?.rank).toBe(3);
    expect(filterColumns(m.columns,'','diverged')).toHaveLength(0);
    expect(filterColumns(m.columns,'第2幕','all')).toEqual([m.columns[1]]);
    expect(filterColumns(m.columns,'play:2','match')).toEqual([m.columns[1]]);
  });
  it('distinguishes a changed outcome, explicit non-occurrence and interlude from a late event',()=>{
    const before=JSON.stringify(data);
    const m=alignStory(data,[...linked,{originalId:'ref:d',kind:'omitted',reason:'已结案'}],[
      {playId:'play:2',kind:'diverged',originalId:'ref:b'},
      {playId:'play:4',kind:'aside'}]);
    expect(filterColumns(m.columns,'','diverged').map(c=>c.kind)).toEqual(['diverged','omitted']);
    expect(filterColumns(m.columns,'','aside')[0].links[0].index).toBe(4);
    expect(m.next?.rank).toBe(3);
    expect(JSON.stringify(data)).toBe(before);
  });
  it('preserves evidence for two scenes from a single merged play record without counting it twice',()=>{
    const m=alignStory(data,[...linked,{originalId:'ref:d',playId:'play:3',kind:'diverged',reason:'特殊结局'}],[]);
    expect(m.columns.filter(c=>c.links.some(l=>l.index===3))).toHaveLength(2);
    expect(m.links).toHaveLength(4);
    expect(m.links[2].reason).toContain('第 2 幕');
    expect(m.links[2].kind).toBe('diverged');
  });
  it('never upgrades an unknown event or infers a skipped scene solely from a start position',()=>{
    const m=alignStory(data,[],[]);
    expect(m.nearest).toBeUndefined();
    expect(m.columns.map(c=>c.kind)).toEqual(['empty','empty','unknown','empty']);
    expect(m.columns[2].links).toHaveLength(4);
    expect(alignStory({lanes:[],edges:[]},[],[]).columns).toHaveLength(0);
  });
  it('keeps a corrected supplementary reference accessible regardless of the selected order',()=>{
    const m=alignStory(data,linked,[{playId:'play:4',originalId:'ref:d',kind:'match'}]);
    expect(m.columns[m.recent].original?.id).toBe('ref:d');
    expect(m.columns.flatMap(c=>c.links)).toHaveLength(4);
  });
});

