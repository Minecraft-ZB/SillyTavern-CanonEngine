import { panelTags } from './affinity';

/** Some presets deliver a scene alongside instructions, UI fields and illustration prompts.
 *  Read only completed, known blocks. Keep unwrapped prose (including continuations), unknown
 *  markup and the locator's time/place. A partial or ambiguous reply gets the full review. */
export function storyForReview(raw: string, aliases = ''): string {
  if (!/<story_scene[\s>]/i.test(raw)) return raw;
  const tags = new RegExp(String.raw`<(\/?)(story_scene|locator|bbi_image|combat_driver|story_driver|memory_log|wlog|status|${panelTags(aliases).join('|')}|selection|options)(?:\s[^<>]*)?>`,'gi');
  const parts: string[] = [];
  const stack: string[] = [];
  let cursor = 0;
  let hasProse = false;
  for (const match of raw.matchAll(tags)) {
    const tag = match[2].toLowerCase();
    const parent = stack.at(-1);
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
      if (stack.pop() !== tag) return raw;
    } else {
      if (tag === 'story_scene') {
        if (parent) return raw;
        hasProse = false;
      } else if (tag === 'locator') {
        if (parent !== 'story_scene') return raw;
      } else if ((parent === 'story_scene' && tag !== 'bbi_image') || parent === 'locator') {
        return raw;
      }
      stack.push(tag);
    }
    if (match[1] && tag === 'story_scene' && !hasProse) return raw;
    cursor = match.index + match[0].length;
  }
  if (stack.length || !hasProse) return raw;
  parts.push(raw.slice(cursor));
  return parts.join('\n').trim();
}
