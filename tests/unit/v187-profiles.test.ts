import { describe, expect, it } from 'vitest';
import { demoRaw, load } from './helpers';
import { reduce } from '../../src/core/domain/reducer';
import type { LedgerRecord, Occurrence, RuntimeEntity } from '../../src/core/domain/types';
import { WorldIndex } from '../../src/core/domain/world-query';
import { membershipView, natureView } from '../../src/core/runtime/views';
import { projectPlayerIdentity } from '../../src/core/runtime/player-identity';
import { stateHash } from '../../src/core/runtime/replay';
import { GraphPanel } from '../../src/core/ui/graph';

const raw = demoRaw();
raw.sources.push({id:'book', title:'Atlas', locator:'Page 5', kind:'primary', notes:'never show notes'});
raw.sources.push({id:'gate_locked', title:'Locked source', locator:'Conditional', kind:'editorial', notes:''});
raw.entities.push({id:'locked', name:'Locked group', kind:'organization', source_refs:['gate_locked'], aliases:[], static_description:'Locked'});
const mira = raw.entities.find(e => e.id === 'mira')!;
mira.static_description = 'Future biography';
mira.source_refs = ['book'];
const pack = load(raw);
const time = { lo: 480, hi: 480, precision: 'minute' as const };
const record = (sequence: number, patch: Partial<LedgerRecord>): LedgerRecord => ({
  recordId: 'r' + sequence, commitId: 'c' + sequence, branchId: 'this', sequence, storyTime: time, kind: 'world_event',
  sourceRefs: [], factsSetOrUnset: [], eventOccurrenceIds: [], visibility: {mode:'public',knower_ids:[]},
  summary: 'test', evidenceKind: 'direct', ...patch,
});
const person = (id:string, name:string): RuntimeEntity => ({id,name,kind:'person',aliases:[],description:name+' description'});
const event = (occurrenceId:string, actors:string[], mode:Occurrence['visibility']['mode']='public'): Occurrence => ({
  occurrenceId, origin:'gm', actors, affected:[], title:'Market & pier', account:'At the market, The Council sent a letter.',
  time, outcome:[], causes:[], locations:[], refPhrases:[], visibility:{mode,knower_ids:[]},
});
const world = (...records:LedgerRecord[]) => new WorldIndex(pack, reduce(pack,records));
const orgs = (idx:WorldIndex, spoilers=false) => membershipView(idx, time.lo, null, spoilers);

describe('worldline directories', () => {
  it('shows ordinary entries without structured natures or rosters and keeps locked sources out', () => {
    const idx = world();
    expect(natureView(idx,false).people).toHaveLength(0);
    expect(orgs(idx).now).toHaveLength(0);
    expect(natureView(idx,true).people[0]).toMatchObject({id:'mira',versions:[], brief:{
      source:'pack', description:'Future biography', reference:'Atlas · Page 5', appearances:0,
    }});
    expect(orgs(idx,true).now.map(o=>o.id)).toEqual(['union','council']);
    expect(JSON.stringify(natureView(idx,true))).not.toContain('never show notes');
  });
  it('reveals just what the player saw and never carries names over to another branch', () => {
    const idx = world(record(1,{occurrences:[event('one',['mira'])]}));
    const before = stateHash(idx.state);
    expect(natureView(idx,false).people[0]).toMatchObject({id:'mira',brief:{appearances:1,last:'Market & pier'}});
    expect(JSON.stringify(natureView(idx,false))).not.toMatch(/Future biography|Atlas/);
    expect(orgs(idx).now.map(o=>o.id)).toEqual(['council']);
    expect(orgs(idx).now[0].members).toEqual([]);
    expect(stateHash(idx.state)).toEqual(before);
    expect(natureView(world(),false).people).toHaveLength(0);
  });
  it('excludes private declarations, private facts and descriptions from mixed replies', () => {
    const secret = event('hidden',['rt.secret','rt.seen'],'secret');
    const idx = world(
      record(1,{kind:'runtime_entity',runtimeEntities:[person('rt.secret','Unknown'),person('rt.seen','Public')] }),
      record(2,{commitId:'c1',occurrences:[secret,event('two',['rt.seen'])]}),
      record(3,{kind:'runtime_entity',runtimeEntities:[person('rt.hidden','Invisible')],visibility:secret.visibility}),
      record(4,{visibility:secret.visibility,factsSetOrUnset:[{op:'set',entity_id:'council',predicate:'status',value:'private business'}]}),
    );
    for (const spoilers of [true,false]) {
      const people = natureView(idx,spoilers);
      expect(people.people.find(p=>p.id==='rt.seen')?.brief?.appearances).toBe(1);
      expect(JSON.stringify(people)).not.toMatch(/Unknown|Invisible|Public description/);
      expect(JSON.stringify(orgs(idx,spoilers))).not.toContain('private business');
    }
  });
  it('combines only the explicitly linked player and counts a shared event once', () => {
    const playerId='rt.player.current', sourceId='rt.first';
    const idx = world(
      record(1,{kind:'runtime_entity',runtimeEntities:[person(sourceId,'Sailor'),person('rt.second','Sailor')]}),
      record(2,{kind:'persona_seed',runtimeEntities:[person(playerId,'Captain')]}),
      record(3,{occurrences:[event('three',[playerId,sourceId])],factsSetOrUnset:[
        {op:'set',entity_id:'council',predicate:'members',value:[playerId,sourceId,'rt.second']},
        {op:'set',entity_id:'council',predicate:'leader',value:sourceId},
      ]}),
    );
    const linked = projectPlayerIdentity(idx,{packHash:pack.hash,playerIdentity:{sourceId,playerId,packHash:pack.hash}});
    const people = natureView(linked,false).people;
    expect(people.map(p=>p.name)).toEqual(['Captain','Sailor']);
    expect(people[0]).toMatchObject({player:true,brief:{source:'player',appearances:1}});
    expect(orgs(linked).now[0]).toMatchObject({members:['Captain','Sailor'],leader:'Captain'});
    expect(natureView(idx,false).people).toHaveLength(3);
  });
  it('keeps secret membership changes out of the public roster even when viewing later events', () => {
    const book = demoRaw(), ev = book.events.find(e=>e.id==='harbor-festival')!;
    book.predicates.push({id:'members',description:'organization roster',value_type:'entity_set'});
    ev.canonical_effects.push({op:'add',entity_id:'council',predicate:'members',value:['mira'],until:'lasting'});
    const changes = () => {
      const loaded = load(book);
      return orgs(new WorldIndex(loaded, reduce(loaded, [])),true).changes;
    };
    expect(changes()).toHaveLength(1);
    ev.visibility = {mode:'secret',knower_ids:['mira']};
    expect(changes()).toHaveLength(0);
  });
  it('renders and searches escaped brief details without impersonating a membership list', () => {
    const idx = world(record(1,{occurrences:[event('one',['mira'])]}));
    const panel = Object.assign(Object.create(GraphPanel.prototype),{
      filter:{q:'pier'},getNature:()=>natureView(idx,true),getMembers:()=>orgs(idx,true),
    });
    expect(panel.natureHtml(true)).toContain('Market &amp; pier');
    expect(panel.natureHtml(true)).toContain('Atlas · Page 5');
    const html = panel.membersHtml(true);
    expect(html).toContain('The Council');
    expect(html).not.toContain('<table');
    expect(html).not.toContain('Locked');
  });
});
