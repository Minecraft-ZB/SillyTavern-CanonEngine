import { panelTags } from './affinity';

type Format={scene?:string;status?:string;exclude?:string};
export const validAlias=(s:string)=>/^[\p{L}_][\p{L}\d_-]{0,39}$/u.test(s)
  && !/^(?:story_scene|locator|bbi_image|combat_driver|story_driver|memory_log|wlog|status|affinity|selection|options|think|thinking|acg_think|analysis|reasoning|script|style|updatevariable|statusplaceholderimpl|jsonpatch)$/i.test(s);
export function formatAliases(format:Format={},aliases=''){
  const names=panelTags(aliases);
  const safe=(s='')=>validAlias(s)&&!names.includes(s.toLowerCase())?s.toLowerCase():'';
  const scene=safe(format.scene),status=safe(format.status);
  return scene&&scene===status?{scene:'',status:''}:{scene,status};
}
export function parseExcludeTags(raw='',aliases='',scene='',status=''){
  const names=new Set([...panelTags(aliases),scene.toLowerCase(),status.toLowerCase()].filter(Boolean));
  const tags:string[]=[],invalid:string[]=[];
  for(const part of String(raw||'').split(/[\s,，、;；]+/).map(s=>s.trim()).filter(Boolean)){
    const lower=part.toLowerCase();
    if(!validAlias(part)||names.has(lower)){invalid.push(part);continue;}
    if(!tags.includes(lower))tags.push(lower);
  }
  return {tags:tags.slice(0,16),invalid};
}
const HTML_INLINE_TAGS=/^(?:p|br|b|i|u|s|em|strong|span|div|small|sub|sup|font|hr|ul|ol|li|details|summary|blockquote|code|pre|table|thead|tbody|tr|td|th|h[1-6]|ruby|rt|rp|a|img|del|ins|mark|center|time_format|locator|nl|characters|size|section|article|header|footer|aside|nav|main|figure|figcaption|label|input|button|select|option|textarea)$/i;
const escapeRegex=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
function stripBalancedCustom(raw:string,custom:string[]):string{
  if(!custom.length)return raw;
  let text=raw;
  for(const tag of custom){
    const safe=escapeRegex(tag);
    const openRe=new RegExp(`<${safe}(?:\\s[^<>]*)?>`,'i');
    const closeRe=new RegExp(`<\\/${safe}\\s*>`,'i');
    if(!openRe.test(text)&&!closeRe.test(text))continue;
    const blockRe=new RegExp(`<${safe}(?:\\s[^<>]*)?>(?:(?!<\\/?${safe}(?:[\\s/>]))[\\s\\S])*<\\/${safe}\\s*>`,'gi');
    const next=text.replace(blockRe,'');
    if(openRe.test(next))return raw;
    text=next.replace(new RegExp(`<\\/${safe}\\s*>`,'gi'),'');
  }
  return text.trim()?text.replace(/\n{3,}/g,'\n\n').trim():raw;
}
/** Detect balanced non-HTML wrapper tags still present after standard stripping (e.g. worldbook `<silu>`, `<weizhi>`). */
export function detectExtraWrapperTags(raw:string,aliases='',format:Format={}):string[]{
  const cleaned=storyForReview(raw,aliases,format);
  const {scene,status}=formatAliases(format,aliases);
  const {tags:existing}=parseExcludeTags(format.exclude,aliases,scene,status);
  const skip=new Set([...existing,...panelTags(aliases),scene,status].filter(Boolean));
  const found:string[]=[];
  const re=/<([\p{L}_][\p{L}\d_-]{0,39})(?:\s[^<>]*)?>([\s\S]*?)<\/\1\s*>/giu;
  for(const m of cleaned.matchAll(re)){
    const name=m[1].toLowerCase();
    if(skip.has(name)||found.includes(name)||HTML_INLINE_TAGS.test(name)||!validAlias(name))continue;
    if(!m[2].trim())continue;
    found.push(name);
    if(found.length>=6)break;
  }
  return found;
}

/** Remove completed illustration blocks only. Unknown, nested or damaged
 * markup remains significant. Never write this projection back to the host. */
export function narrativeIdentity(text:string){
  if(!/<bbi_image\b/i.test(text))return text;
  const pattern=/<bbi_image(?:\s[^<>]*)?>((?:(?!<\/?bbi_image\b)[\s\S])*)<\/bbi_image>(?:\r?\n)?/gi;
  const out=text.replace(pattern,(whole,inner:string)=>/<(?!\/?(?:nl|characters|size)(?=[\s/>]))[\/\p{L}_!]/iu.test(inner)?whole:'');
  return /<\/?bbi_image\b/i.test(out)||!out.trim()?text:out;
}
function withoutVariableFooter(text:string){
  const body=text.replace(/<StatusPlaceHolderImpl\s*\/>\s*$/i,'');
  const tail=body.match(/<UpdateVariable\s*>((?:(?!<\/?(?:UpdateVariable|story_scene)\b)[\s\S])*)<\/UpdateVariable\s*>(?=\s*(?:<selection(?:\s[^<>]*)?>[\s\S]*?<\/selection\s*>\s*)?$)/i);
  if(!tail)return body.trim()?body:text;
  if(!/<JSONPatch\s*>[\s\S]*?<\/JSONPatch\s*>/i.test(tail[1]))return text;
  const rest=body.slice(0,tail.index);
  return rest.trim()&&!/<\/?UpdateVariable\b/i.test(rest)?(rest+body.slice(tail.index!+tail[0].length)).trimEnd():text;
}

/** Some presets deliver a scene alongside instructions, UI fields and illustration prompts.
 *  Read only completed, known blocks. Keep unwrapped prose (including continuations), unknown
 *  markup and the locator's time/place. A partial or ambiguous reply gets the full review. */
export function storyForReview(raw: string, aliases = '',format:Format={}): string {
  const {scene,status}=formatAliases(format,aliases);
  const {tags:customExclude}=parseExcludeTags(format.exclude,aliases,scene,status);
  const original=raw;
  raw=withoutVariableFooter(raw);
  if(/<\/?UpdateVariable\b/i.test(raw))return original;
  if (!/<story_scene[\s>]/i.test(raw) && (!scene || !raw.toLowerCase().includes('<'+scene))) {
    return customExclude.length ? stripBalancedCustom(raw,customExclude) : raw;
  }
  const extra=[scene,status,...customExclude].filter(Boolean).map(s=>'|'+escapeRegex(s)).join('');
  const tags = new RegExp(String.raw`<(\/?)(story_scene|locator|bbi_image|combat_driver|story_driver|memory_log|wlog|status|think|thinking|acg_think|${panelTags(aliases).map(escapeRegex).join('|')}|selection|options${extra})(?:\s[^<>]*)?>`,'gi');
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
      if (!stack.length && tag !== 'story_scene' && tag !== 'locator') {
        // Presets occasionally append a duplicate closing wrapper tag at top level (e.g. `</status></status>` or stray `</wlog>`).
        // Ignore stray top-level closing wrapper tags so valid `<story_scene>` extraction is not aborted.
        cursor = match.index + match[0].length;
        continue;
      }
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

/** Permissive narrative extraction for already-committed historical GM messages (`mode === 'retained'`).
 *  Strips HTML planning comments (e.g. Subtext/Prism/word-count markers), prefilled or balanced think/CoT
 *  blocks, preset driver/status/branch/illustration wrappers, and stray closing tags without ever mutating
 *  the stored transcript or its contentHash. Keeps `<locator>` and `<time_format>` timestamps. */
export function storyForRetainedReview(raw: string, aliases = '', format: Format = {}): string {
  const { scene, status } = formatAliases(format, aliases);
  const { tags: customExclude } = parseExcludeTags(format.exclude, aliases, scene, status);
  let text = withoutVariableFooter(raw);
  // 1. Remove paired/unpaired HTML comments (e.g. <!-- begin_of_Subtext_think -->, <!-- 累计:0/500 -->, <!-- Prism:... -->).
  text = text.replace(/<!--[\s\S]*?-->/g, '');
  // 2. If the preset prefilled `<thinking>`/`<think>` so only the closing tag appears before the story, drop the leading thought.
  for (const tag of ['thinking', 'think', 'acg_think', 'cot']) {
    const reBlock = new RegExp(`<${tag}(?:\\s[^<>]*)?>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi');
    text = text.replace(reBlock, '');
    const closeRe = new RegExp(`<\\/${tag}\\s*>`, 'i');
    const openRe = new RegExp(`<${tag}(?:\\s[^<>]*)?>`, 'i');
    const m = closeRe.exec(text);
    if (m && !openRe.test(text.slice(0, m.index))) {
      const after = text.slice(m.index + m[0].length).trim();
      if (after) text = after;
    }
  }
  // 3. Remove balanced hidden preset blocks (including `<branches>` and folded `<details>` option blocks).
  const hidden = [
    'combat_driver', 'story_driver', 'memory_log', 'wlog', 'status',
    'branches', 'selection', 'options', 'bbi_image',
    'anti_protagonist_halo_protocol', 'butterfly_effect_protocol', 'h-guide',
    ...panelTags(aliases),
    ...(status ? [status] : []),
    ...customExclude,
  ].filter(Boolean);
  // Loop briefly so nested wrappers like <story_driver><butterfly_effect_protocol>...</></> cleanly peel off.
  for (let pass = 0; pass < 3; pass++) {
    const prev = text;
    for (const h of hidden) {
      const safe = escapeRegex(h);
      const re = new RegExp(`<${safe}(?:\\s[^<>]*)?>(?:(?!<\\/?${safe}(?:[\\s/>]))[\\s\\S])*<\\/${safe}\\s*>`, 'gi');
      text = text.replace(re, '');
    }
    if (text === prev) break;
  }
  // 4. Remove stray unmatched closing/opening tags for the hidden/think set (e.g. a trailing `</wlog>` or `</status>`).
  const allHidden = [...hidden, 'think', 'thinking', 'acg_think', 'cot'].map(escapeRegex);
  text = text.replace(new RegExp(`<\\/(?:${allHidden.join('|')})\\s*>`, 'gi'), '');
  // 5. Unwrap recognized scene/content/timestamp containers while preserving their inner text.
  const containers = ['story_scene', 'content', 'locator', 'time_format', ...(scene ? [scene] : [])].map(escapeRegex);
  text = text.replace(new RegExp(`<\\/?(?:${containers.join('|')})(?:\\s[^<>]*)?>`, 'gi'), '\n');
  text = text.replace(/\n{3,}/g, '\n\n').trim();
  return text || storyForReview(raw, aliases, format);
}
