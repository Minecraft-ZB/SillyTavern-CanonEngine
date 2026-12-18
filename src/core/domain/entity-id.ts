// Shared deterministic entity ID generation and alias hygiene rules.
// Single source of truth used by pack validation, atlas packing, and canonical runtime projection.
import type { Id, PackEntity } from './types';
import { sha256 } from './util';

export const GENERIC_ALIASES: ReadonlySet<string> = new Set([
  'magic', 'city', 'school', 'man', 'woman', 'girl', 'boy', 'he', 'she', 'it',
  '他', '她', '它', '城市', '魔法', '学校', '人',
]);

const ALIAS_PRONOUN_RE = /^(我|你|您|他|她|它|祂|我们|你们|他们|她们|它们|咱|咱们|自己|对方|其|此人|那人|这人|i|me|you|he|him|she|her|it|they|them|we|us|myself|yourself|himself|herself|themselves)$/i;
const ALIAS_POINTER_RE = /^(那|这|那个|这个|那位|这位|那名|这名)(家伙|人|位|先生|小姐|女士|男人|女人|男的|女的|少年|少女|男生|女生|孩子|小子|丫头|姑娘|大叔|大姐|老头|小鬼|混蛋|东西)$|^(那边|这边|那里|这里|那儿|这儿|此处|彼处|那头|这头|对面|附近)$|^(that|this|the)(guy|man|woman|person|one|girl|boy|kid|lady|gentleman|fellow|bastard|place|spot)$|^(here|there|overthere)$/i;

/** Patterns indicating a canonically secret/hidden/undercover dual identity that must NOT enter public aliases or auto-merge. */
export const SECRET_GUISE_RE = /(?:秘密身份|隐藏身份|隐秘身份|真实身份(?:不为人知|保密|隐瞒|未知|尚未公开|极少人知)|伪装|暗地里是|化名潜伏|秘密潜伏|秘密(?:代号|马甲|化名)|表里身份|双重身份|卧底|隐瞒(?:了)?身份|蒙面身份|不为人知的(?:真实)?身份|secret\s+identity|hidden\s+identity|undercover|in\s+disguise|disguised\s+as|secret\s+alias|alter\s+ego)/i;

export function hasSecretGuiseCue(text: string): boolean {
  return SECRET_GUISE_RE.test(String(text || ''));
}

/** Genre-agnostic cues for a shared-mind avatar / remote body sharing one consciousness and memory (linked_mind). */
export const LINKED_MIND_RE = /(?:神念分身|神识分身|灵体分身|意识分身|精神分身|同念分身|神念同体|意识共享|共享意识|共享记忆|同步记忆|思维共享|精神连线|心智链接|念头相通|一体双身|一魂双体|一心二用分身|远程化身|精神化身|灵能化身|本体与分身|本体与化身|分身与本体|化身与本体|linked\s+mind|shared\s+(?:mind|consciousness|memory|memories)|hive\s+mind|telepathic(?:ally)?\s+(?:linked|connected)|remote\s+avatar|mental\s+link|psychic\s+link|soul[- ]linked|one\s+mind\s+in\s+(?:two|multiple)\s+bodies)/i;

export function hasLinkedMindCue(text: string): boolean {
  return LINKED_MIND_RE.test(String(text || ''));
}

/** Genre-agnostic cues for distinct/independent-mind clones, twins, or doubles that do NOT share one mind. */
export const INDEPENDENT_MIND_RE = /(?:独立意识|独立人格|独立思维|独立记忆|各自独立|不共享记忆|记忆不互通|记忆不相通|记忆独立|无意识链接|脱离本体|拥有自我意识的克隆|独立克隆体|独立复制体|普通双胞胎|亲生双胞胎|同卵双胞胎|只是长得像|毫无血缘|independent\s+(?:mind|consciousness|memory|memories|will|personality|clone)|separate\s+(?:mind|consciousness|memory|memories|person|individuals?)|do(?:es)?\s+not\s+share\s+(?:mind|memories|consciousness)|unshared\s+memor(?:y|ies)|autonomous\s+clone)/i;

export function hasIndependentMindCue(text: string): boolean {
  return INDEPENDENT_MIND_RE.test(String(text || ''));
}

/**
 * True when an alias itself carries secret-guise wording, or appears inside a sentence
 * describing a secret/hidden/undercover dual identity.
 */
export function isAliasSecretGuised(alias: string, texts: readonly string[] = []): boolean {
  const trimmed = String(alias || '').trim();
  if (!trimmed) return false;
  if (hasSecretGuiseCue(trimmed)) return true;
  if (!texts.length) return false;
  const aliasNorm = normalizeEntityName(trimmed);
  const aliasLower = trimmed.toLowerCase();
  let mentionedInAnySentence = false;
  let totalSentences = 0;
  let secretSentences = 0;
  for (const raw of texts) {
    if (!raw) continue;
    const sentences = String(raw).split(/[\r\n。！？!?；;]+/);
    for (const s of sentences) {
      const sent = s.trim();
      if (!sent) continue;
      totalSentences++;
      const isSecret = hasSecretGuiseCue(sent);
      if (isSecret) secretSentences++;
      const hit = sent.toLowerCase().includes(aliasLower) || (aliasNorm.length >= 2 && normalizeEntityName(sent).includes(aliasNorm));
      if (!hit) continue;
      mentionedInAnySentence = true;
      if (isSecret) return true;
    }
  }
  // If the entire item text is solely about a secret/undercover identity and the alias isn't anchored in any clean sentence, play safe.
  if (totalSentences > 0 && secretSentences === totalSentences && !mentionedInAnySentence) return true;
  return false;
}

export function normalizeEntityName(s: string): string {
  return String(s).normalize('NFKC').toLowerCase().replace(/[\s·・._\-'"“”‘’「」『』]+/g, '');
}

/** Deterministic ID formula shared between atlas packing and legacy-ID canonical projection. */
export function packedEntityId(kind: PackEntity['kind'], name: string): Id {
  return `${kind}_${sha256(JSON.stringify([name])).slice(0, 24)}`;
}

/** Matches pack.ts lint warning criteria for generic or overly short aliases (single CJK char like 「陈」 is allowed). */
export function isGenericOrShortAlias(raw: string): boolean {
  const trimmed = String(raw || '').trim();
  const k = normalizeEntityName(trimmed);
  if (!k) return true;
  if (GENERIC_ALIASES.has(k) && !/^[A-Z][A-Z0-9 .&-]+$/.test(trimmed)) return true;
  if (k.length < 2 && !/[㐀-鿿]/.test(k)) return true;
  return false;
}

/** True when a term must not be stored as a pack entity alias (empty, generic, pronoun, pointer, or unsafe short Latin). */
export function isUnsafePackAlias(raw: string): boolean {
  const trimmed = String(raw || '').trim();
  const k = normalizeEntityName(trimmed);
  if (!k) return true;
  if (isGenericOrShortAlias(trimmed)) return true;
  if (ALIAS_PRONOUN_RE.test(k) || ALIAS_POINTER_RE.test(k)) return true;
  return false;
}
