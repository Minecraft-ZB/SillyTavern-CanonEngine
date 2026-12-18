// Narrative pacing (3-tier director rhythm) and universal spotlight / natural-intro guidance.
// Pure helpers shared by prompts, prompt-policy, gate, scenetime, engine, and UI.
import { INTERVENTION, VOICE_KINDS, voiceAllows, type PlayerVoice } from './voice';

export type NarrativePacing = 'slow' | 'episodic' | 'chapter';

export const NARRATIVE_PACINGS: readonly NarrativePacing[] = ['slow', 'episodic', 'chapter'] as const;

export const DEFAULT_NARRATIVE_PACING: NarrativePacing = 'episodic';

export function normalizePacing(v: unknown): NarrativePacing {
  return v === 'slow' || v === 'episodic' || v === 'chapter' ? v : DEFAULT_NARRATIVE_PACING;
}

/** Untimed scene-end advance ceiling (minutes) when the reply contains no explicit time expression. */
export function untimedAdvanceMax(pacing: NarrativePacing): number {
  if (pacing === 'slow') return 20;
  if (pacing === 'chapter') return 120;
  return 45;
}

/** Categories strictly owned by playerVoice / always player-only (never exempted by director pacing). */
const RED_VOICE_CATEGORIES = new Set<string>(['decisions', 'items', 'skills', 'combat', 'secrets', INTERVENTION]);

/** Guard for uncategorized (category == null) acts when an optional quote is supplied: obvious decisions, combat, or
 *  consequential commitments are never treated as routine inertia. */
const RED_UNCATEGORIZED_QUOTE_RE = /\b(?:agree|agrees|agreed|promise|promises|promised|accept|accepts|accepted|refuse|refuses|refused|commit|commits|swear|swears|pledge|confess|attack|attacks|stab|stabs|punch|punches|strike|strikes|shoot|shoots|kill|kills|cast|casts|steal|steals|reveal|reveals)\b|同意|答应|承諾|承诺|接受委托|拒绝|发誓|告白|表白|攻击|刺伤|捅|挥拳|开枪|击杀|施放|施术|暴露秘密|泄密/i;

/**
 * Whether `voice` permits the GM to depict a player-character act of `category` under `pacing`.
 * - Under `episodic`/`chapter`, when `(voice.actions || voice.trivial)` and `!inCombat`, non-combat routine `movement`
 *   and uncategorized (`category == null`) non-decision acts are permitted (downgraded from blocking violation to warning
 *   in the gate).
 * - All redline categories (`decisions`, `items`, `skills`, `combat`, `secrets`, `intervention`) remain strictly governed
 *   by `voice` (and `intervention` is always forbidden).
 * - Pure 0-puppet mode (`!voice.actions && !voice.trivial`) and active combat (`inCombat === true`) stay strictly governed
 *   by `voiceAllows`.
 */
export function voiceAllowsForPacing(
  voice: PlayerVoice,
  category: string | null | undefined,
  pacing: NarrativePacing,
  inCombat: boolean,
  quote?: string,
): boolean {
  if (category === INTERVENTION) return false;
  if (category && RED_VOICE_CATEGORIES.has(category)) return voiceAllows(voice, category);
  if (voiceAllows(voice, category)) return true;
  if (pacing === 'slow' || inCombat || (!voice.actions && !voice.trivial)) return false;
  if (category === 'movement') return true;
  if (category == null || category === '') {
    if (quote && RED_UNCATEGORIZED_QUOTE_RE.test(quote)) return false;
    return true;
  }
  if ((VOICE_KINDS as readonly string[]).includes(category)) return false;
  return false;
}

const SPOTLIGHT_AND_INTRO_BLOCK = [
  'SCENE SPOTLIGHT & NATURAL INTRODUCTIONS:',
  '- Active spotlight cap (2–4 characters): Hold active speaking and interactive focus to 2–4 characters directly engaged with the player (or whose immediate goal intersects them). Keep other present characters naturally in the background ensemble (nearby, tending to their own role, or briefly glimpsed) rather than crowding everyone into round-robin dialogue at once.',
  '- Blind-play natural intro: When an unfamiliar or minor character first enters focus, weave one brief, natural visual or situational anchor (distinctive look, attire/gear, demeanor, or immediate role in the scene) instead of dropping a bare name as if the player knows an external reference — zero meta-explanations or future spoilers.',
  '- Group entry (3+ characters): When three or more characters enter or approach together, let 1 spokesperson lead the interaction (at most 1 contrasting companion detail), framing the rest as a cohesive group presence first rather than dumping a roll-call roster of names and titles in one paragraph; introduce secondary members organically only as they speak or act.',
].join('\n');

/**
 * Concise, genre-agnostic director pacing + spotlight/intro block appended to the invariant GM prompt prefix across
 * `legacy`, `guided`, and `character` modes.
 */
export function directorBlock(pacing: NarrativePacing, mode: 'legacy' | 'guided' | 'character'): string {
  const perspective = mode === 'character'
    ? 'Keep every transition anchored inside the active character card\'s lived viewpoint and continuity rather than omniscient scene cuts.'
    : 'Handle transitions cleanly in narrative continuity without breaking scene immersion.';

  let rhythm: string;
  if (pacing === 'slow') {
    rhythm = [
      'DIRECTOR PACING (slow — detailed beat):',
      `- Stay within the immediate beat or micro-scene (seconds to ~15 minutes). Savor sensory atmosphere, subtext, and line-by-line exchanges. ${perspective}`,
      '- Do not fast-forward transit, waiting, or routine acts unless the player asks. Follow the strict player-character boundary and yield control promptly for interjections.',
    ].join('\n');
  } else if (pacing === 'chapter') {
    rhythm = [
      'DIRECTOR PACING (chapter — montage progression):',
      `- Compress uneventful stretches and mundane transit via concise montage (hours or across day segments) so each reply lands on a high-value plot beat, confrontation, or fork. ${perspective}`,
      '- Anchor montage spans with explicit in-prose time cues (elapsed duration or reached time of day) so the story clock stays locked accurately.',
      '- Allowed routine inertia (never stall here): finishing an ongoing meal/drink, paying ordinary small change, picking up routine items, packing up, walking through a door, routine transit along the player\'s stated/obvious direction, and casual social grease.',
      '- Forbidden stops (NEVER skip past or decide for the player): due HARD obligations, due threats/grudges, required contacts, unruled fights, commitments/stances (tasks, invitations, promises, orders), relationship turning points, notable assets/equipment/key items/large money, revealing secrets, abilities/combat, or intervention.',
    ].join('\n');
  } else {
    rhythm = [
      'DIRECTOR PACING (episodic — recommended beat-to-beat rhythm):',
      `- Drive each reply through a complete dramatic beat to the next meaningful hook, arrival, or genuine player decision (typically 5–60 minutes, or a natural same-day transition). ${perspective}`,
      '- Allowed consequence-free routine inertia (do not stall mid-doorway, mid-transit, or on trivial filler): finishing an ongoing meal/drink, paying ordinary small change, picking up routine purchased items, packing up, stepping through a door, routine transit along the player\'s stated or obvious direction, and casual social grease (nods, taking a seat, accepting a handed flyer or snack).',
      '- Forbidden player decisions (MUST stop and yield to the player): stances or commitments (accepting/refusing jobs, invitations, promises, faction orders), relationship turning points (confessions, intimacy, breakups, oaths), notable assets/equipment/key items/large money, revealing secrets or hidden identity, combat/abilities/intervention (interrupting or redirecting a canonical event or another character\'s significant act), or unprompted major destination changes unrelated to the player\'s direction.',
    ].join('\n');
  }

  return `${rhythm}\n${SPOTLIGHT_AND_INTRO_BLOCK}`;
}

/** Compact 1-line depth-0 recency nudge placed after the player's latest message (empty for `slow`). */
export function pacingTurnNote(pacing: NarrativePacing, voice: PlayerVoice): string {
  if (pacing === 'slow') return '';
  const allowRoutine = voice.actions || voice.trivial;
  if (pacing === 'chapter') {
    return allowRoutine
      ? 'Director pacing (chapter): compress uneventful transit or waiting via concise anchored montage with an explicit in-prose time cue to reach the next key beat or fork — never skip due obligations/threats or make any consequential decision for the player.'
      : 'Director pacing (chapter): compress uneventful gaps with an explicit in-prose time cue to reach the next key beat or fork — never skip due obligations/threats or supply voluntary actions or decisions for the player.';
  }
  return allowRoutine
    ? 'Director pacing (episodic): carry consequence-free routine inertia smoothly to the next meaningful hook, arrival, or genuine player decision — never stall on trivial filler, and always stop before any commitment, notable item, secret, combat/ability use, or intervention.'
    : 'Director pacing (episodic): drive the scene to the next meaningful hook or beat without stalling on filler, while leaving every voluntary action and decision to the player.';
}
