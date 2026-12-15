import { describe, expect, it } from 'vitest';
import { dayLabel, defaultFilter, eventTime, filteredGraph, orderedEvents } from '../../src/core/ui/worldline';
import type { GNode, GraphData } from '../../src/core/ui/graph';

const base: GNode = { id:'event', title:'Old pier', summary:'Late ferry', tick:0, lane:'SOFT', when:'noon' };
const data: GraphData = {
  nodes:[
    { ...base, id:'unknown', tick:-Infinity },
    { ...base, id:'scene', lane:'RUNTIME', status:'runtime', tick:-10 },
    { ...base, id:'changed', status:'diverged', tick:-10, arc:'port' },
    { ...base, id:'lost', status:'omitted', tick:-4, arc:'port' },
    { ...base, id:'pending', status:'pending', focused:true },
    { ...base, id:'late', status:'unresolved' },
    { ...base, id:'masked', tick:1440, masked:true, title:'???', summary:'hidden', status:'future' },
  ],
  arcs:[], nowTick:-3, edges:[{from:'changed',to:'lost',kind:'precedes'},{from:'scene',to:'pending',kind:'cause'}],
};

describe('worldline reader', () => {
  it('orders equal dates stably, labels signed days, and keeps unknown dates out of now', () => {
    const {nodes,days,nowIndex} = orderedEvents(data);
    expect(nodes.map(n=>n.id)).toEqual(['scene','changed','lost','pending','late','masked','unknown']);
    expect(days.get('D-1')).toBe(0);
    expect(nowIndex).toBe(2);
    expect(dayLabel(-1,{y:2026,m:1,d:1})).toBe('2025-12-31');
    expect(eventTime(nodes[0],null)).toBe('23:50');
    expect(orderedEvents({...data,nowTick:null}).nowIndex).toBe(-1);
    expect(data.nodes[0].id).toBe('unknown');
  });
  it('filters by changes, focus, pending or new events and drops unrelated edges', () => {
    const subset = filteredGraph(data,{...defaultFilter(),view:'diverged',q:'FERRY',arc:'port'});
    expect(subset.nodes.map(n=>n.id)).toEqual(['changed','lost']);
    expect(subset.edges).toEqual([data.edges[0]]);
    for(const [view, ids] of [['pending',['pending','late']],['following',['pending']],['story',['scene']]] as const) {
      expect(filteredGraph(data,{...defaultFilter(),view}).nodes.map(n=>n.id)).toEqual(ids);
    }
    expect(filteredGraph(data,{...defaultFilter(),lanes:new Set()}).nodes).toEqual([]);
  });
  it('never searches masked summaries and handles a game before its first event', () => {
    expect(filteredGraph(data,{...defaultFilter(),q:'hidden'}).nodes).toEqual([]);
    expect(orderedEvents({...data,nowTick:-11}).nowIndex).toBe(-1);
  });
});
