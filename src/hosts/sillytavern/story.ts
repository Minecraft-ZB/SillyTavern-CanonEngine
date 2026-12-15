import { panelTags } from './affinity';

type Format={scene?:string;status?:string};
export const validAlias=(s:string)=>/^[\p{L}_][\p{L}\d_-]{0,39}$/u.test(s)
  && !/^(?:story_scene|locator|bbi_image|combat_driver|story_driver|memory_log|wlog|status|affinity|selection|options|think|thinking|analysis|reasoning|script|style|updatevariable|jsonpatch)$/i.test(s);
export function formatAliases(format:Format={},aliases=''){
  const names=panelTags(aliases);
  const safe=(s='')=>validAlias(s)&&!names.includes(s.toLowerCase())?s.toLowerCase():'';
  const scene=safe(format.scene),status=safe(format.status);
  return scene&&scene===status?{scene:'',status:''}:{scene,status};
}

/** Some presets deliver a scene alongside instructions, UI fields and illustration prompts.
 *  Read only completed, known blocks. Keep unwrapped prose (including continuations), unknown
 *  markup and the locator's time/place. A partial or ambiguous reply gets the full review. */
export function storyForReview(raw: string, aliases = '',format:Format={}): string {
  const {scene,status}=formatAliases(format,aliases);
  if (!/<story_scene[\s>]/i.test(raw) && (!scene || !raw.toLowerCase().includes('<'+scene))) return raw;
  const extra=[scene,status].filter(Boolean).map(s=>'|'+s).join('');
  const tags = new RegExp(String.raw`<(\/?)(story_scene|locator|bbi_image|combat_driver|story_driver|memory_log|wlog|status|${panelTags(aliases).join('|')}|selection|options${extra})(?:\s[^<>]*)?>`,'gi');
  const parts: string[] = [];
  const stack: string[] = [];
  let cursor = 0;
  let hasProse = false;
  for (const match of raw.matchAll(tags)) {
    const name=match[2].toLowerCase();
    const tag=name===scene?'story_scene':name===status?'status':name;
    const container=stack.at(-1);
    const parent=container===scene?'story_scene':container===status?'status':container;
    const visible = !parent || parent === 'story_scene' || parent === 'locator';
    // An instruction can mention a literal tag (e.g. "write <wlog>") without opening a
    // new field. A scene boundary inside a hidden field is ambiguous: never skip a scene.
    if (!visible && tag !== parent && tag !== 'story_scene') continue;
    if (visible) {
      const chunk = raw.slice(cursor, match.index);
      if (parent === 'story_scene' && chunk.trim()) hasProse = true;
      if (chunk.trim()) parts.push(chunk);
    }
    if (match[1]) {
      if (stack.pop() !== name) return raw;
    } else {
      if (tag === 'story_scene') {
        if (parent) return raw;
        hasProse = false;
      } else if (tag === 'locator') {
        if (parent !== 'story_scene') return raw;
      } else if ((parent === 'story_scene' && tag !== 'bbi_image') || parent === 'locator') {
        return raw;
      }
      stack.push(name);
    }
    if (match[1] && tag === 'story_scene' && !hasProse) return raw;
    cursor = match.index + match[0].length;
  }
  if (stack.length || !hasProse) return raw;
  parts.push(raw.slice(cursor));
  return parts.join('\n').trim();
}
