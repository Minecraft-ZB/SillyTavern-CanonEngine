import { describe, expect, it } from 'vitest';
import { comparisonLayout, compareLines, graphContent, type GNode, type GraphData } from '../../src/core/ui/graph';

const event=(id:string,tick:number,extra:Partial<GNode>={}):GNode=>({
  id, title:id, tick, lane:'FREE', when:'D0', summary:'原作情节', ...extra,
});
const track=(nodes:GNode[],edges:GraphData['edges']=[]):GraphData=>({
  nodes, edges, nowTick:480, arcs:[], origin:{y:624,m:5,d:23},
});

describe('two-line comparison',()=>{
  it('aligns different date ranges with an undated column and one ruler across a span of millennia',()=>{
    const a=track([event('old',-1e9),event('undated',-Infinity),event('anchor',480),event('late',2e9)]);
    const b=track([event('other',480,{lane:'RUNTIME'}),event('different',460,{lane:'RUNTIME'})]);
    const {tracks:[above,below]}=comparisonLayout(a,b,'');
    expect(above.L.ticks).toEqual(below.L.ticks);
    expect(above.L.ticks.length).toBe(4);
    expect(above.pos.get('pack:anchor')?.x).toBe(below.pos.get('play:other')?.x);
    expect(above.L.nowX).toBe(below.L.nowX);
    expect(above.pos.get('pack:anchor')?.x).toBe(below.L.nowX);
    expect(above.pos.get('pack:undated')!.x).toBeLessThan(above.L.axisStart);
    expect(above.pos.get('pack:old')!.x).toBeGreaterThan(above.L.axisStart);
  });

  it('shows only actual occurrences and real causal links on the lower track, with independent IDs and time',()=>{
    const pack=track([event('gate',20),event('port',30),event('next',36)],[{from:'gate',to:'port',kind:'enables'}]);
    const game=track([
      event('gate',20,{status:'diverged',account:'提前开门',actual:{tick:1810,tickHi:1830,when:'D1 06:10',short:'时间变化'},detail:['原作结果'],required:'原作要求'}),
      event('port',30,{status:'occurred'}),event('next',36,{status:'pending'}),event('gone',45,{status:'omitted'}),
      event('boat',1900,{lane:'RUNTIME',summary:'出航'}),
    ],[...pack.edges,{from:'gate',to:'boat',kind:'cause'},{from:'gone',to:'boat',kind:'cause'}]);
    const saved=JSON.stringify([pack,game]);
    const {tracks:[upper,lower],both}=comparisonLayout(pack,game,'');
    expect(both.nodes).toHaveLength(6);
    expect(new Set(both.nodes.map(n=>n.id)).size).toBe(6);
    expect(upper.pos.get('pack:gate')?.tick).toBe(20);
    expect(lower.pos.get('play:gate')).toMatchObject({tick:1810,tickHi:1830,summary:'提前开门',status:'diverged',when:'D1 06:10'});
    expect(lower.pos.get('play:port')?.summary).toBe('');
    expect(JSON.stringify(lower.g)).not.toContain('原作');
    expect(upper.g.edges).toEqual([{from:'pack:gate',to:'pack:port',kind:'enables'}]);
    expect(lower.g.edges).toEqual([{from:'play:gate',to:'play:boat',kind:'cause'}]);
    expect(graphContent(lower,null,true)).toContain('url(#cg-arrow-current-cause)');
    expect(graphContent(upper,null,true)).toContain('url(#cg-arrow-pack-enables)');
    expect(compareLines(pack,game,'提前开门')).toContain('624-05-24');
    expect(JSON.stringify([pack,game])).toBe(saved);
  });

  it('keeps one-sided searches useful without claiming that same-day events caused each other',()=>{
    const a=track([event('one',40)]);
    const b=track([event('two',40,{lane:'RUNTIME',summary:'海上来信',refs:[{name:'船长',id:'p2',kind:'Actor',type:'Person'}]})]);
    expect(comparisonLayout(a,b,'').both.edges).toEqual([]);
    const {tracks:[above,below]}=comparisonLayout(a,b,'船长');
    expect(above.g.nodes).toEqual([]);
    expect(below.g.nodes).toHaveLength(1);
    expect(above.L.nowX).toBe(below.L.nowX);
    expect(compareLines(a,b,'船长')).toContain('海上来信');
    expect(comparisonLayout(a,b,'找不到').both.nodes).toEqual([]);
  });
});
