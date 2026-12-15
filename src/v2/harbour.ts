import type { Ability, Fragment, World } from './contracts.ts';

export const DAY = 1440;
export const question = '那天吃的早餐是什么？还有，谁在码头救了岚？';
export function harbour(rescuer: '玩家' | '船主' = '玩家', ability: Ability = 'ordinary'): World {
  const text = ['岚和舟一起在码头吃了桂花糕。', '舟先行离开。', '岚落水，' + rescuer + '将她救起。', '学徒听到有人说是船主救的。'];
  const food = (owner: string): Fragment => ({
    id: owner + '-food', owner, source: 'meal', learned: 0, category: 'food',
    origin: 'observed', detail: '那天早餐吃的是桂花糕。', gist: '那天早餐好像吃过点心。', changes: [],
  });
  return {
    schemaVersion: 1, pack: 'harbour-v1', now: 3 * DAY,
    messages: text.map((value, i) => ({ id: 'm'+i, variant: i===2 ? rescuer : 'a', text: value, role: 'gm' })),
    events: [
      { id: 'meal', source: 'm0', at: 0, account: text[0], tags: ['早餐','点心','桂花糕'], causes: [] },
      { id: 'leave', source: 'm1', at: 15, account: text[1], tags: ['离开'], causes: [] },
      { id: 'rescue', source: 'm2', at: 30, account: text[2], tags: ['救','落水','恩人'], causes: [] },
      { id: 'rumour', source: 'm3', at: 70, account: text[3], tags: ['传言','听说'], causes: ['rescue'] },
    ],
    profiles: {
      岚: [{ from: 0, ability, specialty: 'food' }], 舟: [{ from: 0, ability: 'perfect' }],
      学徒: [{ from: 0, ability: 'ordinary' }],
    },
    memories: [
      food('岚'), food('舟'),
      { id: 'saved', owner: '岚', source: 'rescue', learned: 30, category: 'rescue',
        origin: 'observed', detail: '是' + rescuer + '把我拉上岸的。', protected: true, changes: [] },
      { id: 'heard', owner: '学徒', source: 'rumour', learned: 70, category: 'conversation',
        origin: 'heard', detail: '我听说是船主救了岚。', gist: '我听说有人救了岚。', changes: [] },
    ],
  };
}
