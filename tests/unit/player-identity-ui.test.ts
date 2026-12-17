import { describe, expect, it } from 'vitest';
import { identityPage, identityRecord } from '../../src/hosts/sillytavern/player-identity-ui';

const candidate = (id: string, matched = false) => ({
  id, name: '同名旅人', matched, description: '来自南岸', events: 5, relations: 2,
});
const view = {
  playerName: '旅人', playerId: 'me', sourceId: undefined,
  candidates: [candidate('a'), candidate('me', true), candidate('b', true), candidate('c', true)],
};

describe('本局玩家身份核对', () => {
  it('puts matches first, preserves distinct namesakes and never suggests the player itself', () => {
    const page = identityPage(view, '', 0);
    expect(page.rows.map(c => c.id)).toEqual(['b', 'c', 'a']);
    expect(view.candidates.map(c => c.id)).toEqual(['a', 'me', 'b', 'c']);
    expect(page.count).toBe(3);
    expect(identityRecord(page.rows[0], 0)).toContain('名称匹配');
    expect(identityRecord(page.rows[2], 2)).not.toContain('名称匹配');
  });

  it('keeps a long list searchable by name, description and ID beyond the first page', () => {
    const data = { ...view, candidates: Array.from({length: 201}, (_, i) => candidate('person_' + i)) };
    data.candidates[200].description = '河岸小屋';
    const last = identityPage(data, '', 999);
    expect(last.pages).toBeGreaterThan(1);
    expect(last.index).toBe(last.pages - 1);
    expect(last.rows.at(-1)?.id).toBe('person_200');
    expect(identityPage(data, '同名', 0).count).toBe(201);
    for (const query of [' 河岸 ', 'PERSON_200']) {
      expect(identityPage(data, query, 15)).toMatchObject({rows:[{id:'person_200'}], count:1, index:0});
    }
    expect(identityPage(data, '未找到', 0).rows).toEqual([]);
  });

  it('renders untrusted evidence as text, with a separate review step before saving', () => {
    const row = {...candidate('<svg onload=alert(1)>'), name:'<b>旅人</b>', description:'<script>恶意内容</script>'};
    const item = identityRecord(row, 0), full = identityRecord(row);
    expect(item).toContain('核对身份');
    expect(item).toContain('参与事件 5 条 · 关系对象 2 人');
    expect(full).toContain('&lt;svg');
    expect(full).not.toContain('<button');
    for (const html of [item, full]) {
      expect(html).toContain('&lt;b&gt;旅人&lt;/b&gt;');
      expect(html).not.toMatch(/<script|<svg|确认是同一人/);
    }
  });
});
