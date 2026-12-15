import type { PanelRelation } from '../../core';

// Only accept a full snapshot row. A turn's changes (+1/-1) are not absolute values.
const row = /^\s*([^<>｜|\r\n]{1,70}?)\s*(?:💞|❤️?|💕)?\s*好感(?:度)?\s*[:：]\s*([+-]?\d{1,6}(?:\.\d{1,3})?)\s*[｜|]\s*(?:🤝)?\s*信任(?:度)?\s*[:：]\s*([+-]?\d{1,6}(?:\.\d{1,3})?)\s*[｜|]\s*(?:🔗)?\s*关系\s*[:：]\s*([^<>｜|\r\n]{1,80})\s*$/u;
const reserved = /^(?:story_scene|locator|bbi_image|combat_driver|story_driver|memory_log|wlog|status|selection|options|think|thinking|analysis|reasoning|script|style)$/i;
export function panelTags(input = ''): string[] {
  const aliases = String(input).slice(0,320).split(/[\s,，]+/).map(x=>x.toLowerCase())
    .filter(x=>/^[\p{L}_][\p{L}\d_-]{0,39}$/u.test(x) && !reserved.test(x));
  return [...new Set(['affinity', ...aliases])];
}

/** Ignore quoted examples in scene, status and reasoning fields. A continuation may have several panels. */
export function parseAffinity(text:string, aliases=''): PanelRelation[] {
  const names = panelTags(aliases);
  const tags = /<(\/?)([\p{L}_][\p{L}\d_-]{0,39})(?:\s[^<>]*)?>/gu;
  let open='', start=0;
  let result:PanelRelation[]=[];
  for(const match of text.matchAll(tags)){
    const tag=match[2].toLowerCase();
    if(!open){
      if(!match[1] && (names.includes(tag)||reserved.test(tag))){
        open=tag;
        start=match.index+match[0].length;
      }
      continue;
    }
    if(tag!==open || !match[1]) continue;
    if(names.includes(tag)){
      const body=text.slice(start,match.index);
      if(!/[<>]/.test(body)){
        const rows=new Map<string,PanelRelation>();
        for(const line of body.split(/\r?\n/)){
          const parts=line.length<=300 && row.exec(line);
          if(!parts) continue;
          const name=parts[1].trim(), bond=parts[4].trim();
          if(name && bond) rows.set(name,{name,affinity:Number(parts[2]),trust:Number(parts[3]),bond,quote:line.trim()});
        }
        if(rows.size) result=[...rows.values()];
      }
    }
    open='';
  }
  return result;
}
