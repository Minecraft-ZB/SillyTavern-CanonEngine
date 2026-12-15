import { describe, it, expect } from 'vitest';
import { parseAffinity } from '../../src/hosts/sillytavern/affinity';
import { storyForReview } from '../../src/hosts/sillytavern/story';
import { StHost } from '../../src/hosts/sillytavern/st';

const first='阿舟 💞好感: -2｜🤝信任: 5｜🔗关系: 路人';
const second='阿舟 好感度：100 | 信任度：99 | 关系：朋友';
const story='<story_scene>在海边。</story_scene>';
const one=`<affinity>【本回合变动】\n阿舟(好感+1/信任+1)\n***\n${first}</affinity>`;
const two=`<好感面板>${second}</好感面板>`;
describe('preset panels',()=>{
  it('reads the last complete snapshot, not deltas, and understands configured aliases',()=>{
    expect(parseAffinity(one)).toMatchObject([{name:'阿舟',affinity:-2,trust:5,bond:'路人'}]);
    expect(parseAffinity(story+one+two,'panel,好感面板')).toMatchObject([{affinity:100,trust:99,bond:'朋友'}]);
    expect(storyForReview(story+one+two,'panel,好感面板')).toBe('在海边。');
    expect(storyForReview(story+two)).toContain('好感面板');
    expect(parseAffinity(story+two)).toEqual([]);
  });
  it('rejects malformed fields, instructions, numeric deltas and examples in hidden blocks',()=>{
    for(const str of [first,'<affinity>'+first, '<affinity>阿舟(好感+1/信任+1)</affinity>',
      '<story_driver>'+one+'</story_driver>', '<think>'+one+'</think>', '<story_scene>'+one+'</story_scene>',
      '<affinity>'+first+'<img></affinity>','<status>'+first+'</status>']){
      expect(parseAffinity(str,'status,.*')).toEqual([]);
    }
  });
  it('lets a player disable future recording while still displaying a renamed panel',()=>{
    const host=Object.create(StHost.prototype) as StHost;
    host.settings=()=>({affinityTags:'好感面板',recordPanelTies:false});
    expect(host.panelRelations(story+two,true)).toEqual([]);
    expect(host.panelRelations(story+two)).toHaveLength(1);
    expect(host.reviewText(story+two)).toBe('在海边。');
  });
  it('reads only the current matching GM variant, without assigning ids to messages',()=>{
    const m={name:'GM',mes:one,extra:{canonEngine:{mid:'msg1',vid:'v1'}},swipes:[two,one],swipe_id:1};
    const g=globalThis as any;
    const previous=g.SillyTavern;
    try{
      g.SillyTavern={getContext:()=>({name2:'GM',chat:[m,{mes:two}],extensionSettings:{}})};
      const host=Object.create(StHost.prototype) as StHost;
      const match={messageId:'msg1',variantId:'v1',contentHash:host.hashAssistant(one)};
      expect(host.selectedReply(0,match)).toBe(one);
      expect(host.selectedReply(1,match)).toBeNull();
      expect(host.selectedReply(0,{...match,variantId:'v0'})).toBeNull();
      m.mes=two;
      expect(host.selectedReply(0,match)).toBeNull();
    }finally{g.SillyTavern=previous;}
  });
});
