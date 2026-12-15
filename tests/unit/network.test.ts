import { describe, expect, it } from 'vitest';
import type { GNode, GraphData, RelationsView } from '../../src/core/ui/graph';
import { makeNetwork, netDefaults, netDetails, networkHtml, layoutNetwork } from '../../src/core/ui/network';
import { defaultFilter, filteredGraph } from '../../src/core/ui/worldline';

const base:GNode = {
  id:'same',title:'Arrival',lane:'SOFT',when:'now',tick:0,summary:'',arc:'same',
  refs:[{id:'same',name:'Sailor',type:'Person',kind:'Actor'},
    {id:'other',name:'Captain',type:'Person',kind:'Actor'},
    {id:'dock',name:'Pier',type:'Place',kind:'At'}]
};
const story: GraphData = {
  nodes:[base,{...base,id:'next',tick:1,title:'Reply'},{...base,id:'secret',title:'???',tick:5,masked:true,
    arc:'secret',refs:[{id:'hidden',type:'Organization',name:'Lighthouse Guild',kind:'Involves'}]}],
  nowTick:1,edges:[{from:'same',to:'next',kind:'cause'}],
  arcs:[{id:'same',title:'Harbour'},{id:'secret',title:'Revelation'}]
};
const rows:RelationsView['rows']=[
  {ids:['a','b'],a:'Robin',b:'Robin',state:'now',bond:'Cousins <&>',when:null},
  {ids:['b','c'],a:'Robin',b:'Alex',state:'now',ended:true,bond:'Former classmates',when:null}
];

describe('worldline network',()=>{
  it('distinguishes IDs across domains and never turns co-participation into a bond',()=>{
    const net=makeNetwork(story,[],netDefaults(),1100,640);
    expect(net.types.get('Person')).toBe(2);
    expect(net.types.get('Arc')).toBe(1);
    expect(net.kinds.get('Actor')).toBe(4);
    expect(net.edges.filter(e=>e.directed).map(e=>[e.a.event,e.b.event])).toEqual([['same','next']]);
    expect(net.edges.every(e=>!!e.a.event)).toBe(true);
    expect(netDetails(net,net.nodes.find(n=>n.event==='same')!)).not.toContain('Reply');
  });
  it('keeps masked people and arcs out of the graph, its layers and search',()=>{
    const net=makeNetwork(story,[],netDefaults(),390,528);
    expect(networkHtml(net,netDefaults(),false)).not.toMatch(/Lighthouse|Revelation/);
    const search=(q:string)=>filteredGraph(story,{...defaultFilter(),q},true).nodes;
    expect(search('guild')).toHaveLength(0);
    expect(search('sailor')).toHaveLength(2);
  });
  it('filters out attached links and preserves the original layer counts',()=>{
    const config=netDefaults();
    config.hidden.add('Person'); config.hidden.add('At');
    const net=makeNetwork(story,[],config,390,528);
    expect(net.types.get('Person')).toBe(2);
    expect(net.nodes.some(n=>n.kind==='Person')).toBe(false);
    expect(net.edges.some(e=>e.key==='At'||e.key==='Actor')).toBe(false);
  });
  it('identifies namesakes by recorded IDs and shows only the supplied bonds',()=>{
    const net=makeNetwork(null,rows,netDefaults(),390,528);
    expect(net.nodes).toHaveLength(3);
    expect(net.edges.map(e=>e.key)).toEqual(['Bond','Ended']);
    expect(netDetails(net,net.nodes.find(n=>n.id==='entity:b')!)).toContain('Cousins &lt;&amp;&gt;');
  });
  it('pages through all dates and brings off-page causes to the selected event',()=>{
    const g={...story,nowTick:30,nodes:Array.from({length:31},(_,i)=>({...base,tick:i,id:String(i)})),
      edges:[{from:'0',to:'19',kind:'cause'}]};
    const options=netDefaults();
    const page=()=>makeNetwork(g,[],options,390,528);
    expect(page().nodes.some(v=>v.event==='30')).toBe(true);
    const all=new Set<string>();
    for(let i=0;i<4;i++){
      options.page=i;
      for(const v of page().nodes) if(v.event) all.add(v.event);
    }
    expect(all.size).toBe(31);
    options.anchor='event:0'; options.page=0;
    const focus=page();
    expect(focus.nodes[0].event).toBe('0');
    expect(focus.nodes.some(v=>v.event==='19')).toBe(true);
    layoutNetwork(focus,options.anchor,800,300);
    expect(focus.nodes.every(n=>n.x>0 && n.y>0 && n.x<focus.width && n.y<focus.height)).toBe(true);
    expect(g.nodes[0].tick).toBe(0);
  });
});
