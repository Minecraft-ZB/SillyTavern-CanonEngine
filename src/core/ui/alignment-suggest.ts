import type { OverviewNode } from './overview-model';

export interface AlignmentSuggestion { playId: string; originalId: string; reason: string; score: number }

// This is a local suggestion, never an attestation. Missing a match is safer
// than suggesting the intended outcome of a refusal, plan or hypothetical.
const uncertain = /并未|未曾|未能|尚未|仍未|还未|没有|没能|还没|不曾|不再|不会|不愿|拒绝|取消|放弃|作罢|计划|准备|打算|正要|将要|将会|将于|想要|预计|明天|明日|改天|如果|假如|是否|待定|[未没不](?:[出进去到见获交达取成找发开入能肯要会曾想救送收给带接离完做]|同意|成功)|\b(?:not|never|no|without|failed|fails?|refused?|plans?|planned|planning|intends?|going to|will|would|tomorrow|if|maybe|might|could|should|ready to|hopes? to)\b|n['’]t\b/i;
const filler = /^(?:自己|他们|我们|你们|一个|这个|那个|这里|然后|之后|随后|已经|一起|继续|进行|表示|知道|发现|来到|对方|再次|有人|突然|前往|回到|开始|终于|the|and|but|for|with|from|that|this|then|they|their|them|she|her|his|him|you|our|was|were|has|had|are|into|after|before|about|there|when|have|through|while|where|later|back|again|said|who|some|out|all)$/;

function context(n: OverviewNode) {
  const clean = (s: string) => s.normalize('NFKC').toLowerCase().trim();
  const title = clean(n.title.slice(0, 120));
  const body = clean(n.summary.slice(0, 600))
    .replace(/^原作参考\([^\n]*\)\s*/, '')
    .replace(/^\s*(?:上回|上一幕|上章|前情(?:提要|回顾)?|前因(?:参考)?|previously|recap)\s*[:·][^\n。]*[。\n]?/gm, '');
  const text = title + '\n' + body;
  const words = text.match(/[\p{Script=Han}]+|[a-zÀ-ž]{3,}/gu) || [];
  const keys = new Set<string>();
  for (const word of words) {
    if (/^\p{Script=Han}/u.test(word)) {
      for (let i = 1; i < word.length; i++) keys.add(word.slice(i - 1, i + 1));
    } else keys.add(word);
  }
  return { id: n.id, title, body, text, words, keys };
}
type Context = ReturnType<typeof context>;

// Collapse overlapping Chinese pairs to a single shared phrase. A long name
// or repeated phrase in the title and body must not count as multiple clues.
function phrases(play: Context, ref: Context) {
  const found = new Set<string>();
  for (const word of play.words) {
    if (!/^\p{Script=Han}/u.test(word)) {
      if (ref.keys.has(word)) found.add(word);
      continue;
    }
    for (let i = 0; i + 1 < word.length; i++) {
      if (!ref.keys.has(word.slice(i, i + 2))) continue;
      let end = i + 2;
      while (end < word.length && ref.text.includes(word.slice(i, end + 1))) end++;
      found.add(word.slice(i, end));
      i = end - 1;
    }
  }
  const unique: string[] = [];
  for (const s of [...found].sort((a, b) => b.length - a.length)) {
    if (!filler.test(s) && !unique.some(t => t.includes(s))) unique.push(s);
  }
  return unique;
}

/** Maximum-weight nondecreasing subsequence in play order. A frequently
 * repeated scene can contribute at most the weight of its best match, so a
 * run of weak guesses cannot outvote a much stronger scene on its own. */
function chronological(candidates: AlignmentSuggestion[], refs: Context[]) {
  if (candidates.length < 2) return candidates;
  // The caller supplies the original order. Dense indices also cover gaps
  // from ranks excluded by the spoiler boundary.
  const byId = new Map(refs.map((r, i) => [r.id, i + 1]));
  const ranks = candidates.map(c => byId.get(c.originalId)!);
  const max = new Float64Array(refs.length + 1), sum = max.slice();
  const weights = candidates.map(({score}, i) => {
    const w = (score - .6) ** 2, rank = ranks[i];
    max[rank] = Math.max(max[rank], w);
    sum[rank] += w;
    return w;
  });
  const votes = weights.map((w, i) => w * max[ranks[i]] / sum[ranks[i]]);
  // Fenwick prefix maxima give the best chain through each event in both
  // directions in O(events log ranks), allowing more than one event per rank.
  function lengths(reverse: boolean) {
    const tree = new Float64Array(refs.length + 1);
    const costs = new Float64Array(candidates.length);
    for (let j = 0; j < costs.length; j++) {
      const i = reverse ? costs.length - 1 - j : j;
      const rank = reverse ? tree.length - ranks[i] : ranks[i];
      let best = 0;
      for (let k = rank; k > 0; k -= k & -k) best = Math.max(best, tree[k]);
      costs[i] = best + votes[i];
      for (let k = rank; k < tree.length; k += k & -k) tree[k] = Math.max(tree[k], costs[i]);
    }
    return costs;
  }
  const left = lengths(false), right = lengths(true);
  const optimum = left.reduce((a, b) => Math.max(a, b), 0);
  // Do not break a close tie by whichever event happened to be listed first.
  // Keep only candidates that do not cross another near-optimal alternative.
  const possible = ranks.map((_, i) => optimum - (left[i] + right[i] - votes[i]) <= votes[i] * .2);
  let minLater = Infinity, maxEarlier = 0;
  const keep = possible.slice();
  for (let i = ranks.length - 1; i >= 0; i--) if (possible[i]) {
    if (ranks[i] > minLater) keep[i] = false;
    minLater = Math.min(minLater, ranks[i]);
  }
  return candidates.filter((_, i) => {
    if (!possible[i]) return false;
    maxEarlier = Math.max(maxEarlier, ranks[i]);
    return keep[i] && ranks[i] >= maxEarlier;
  });
}

/** Only earlier ranks participate. No calendar, account metadata, model,
 * external dictionary or title-to-title fallback is used. */
export function suggestAlignments(originals: OverviewNode[], played: OverviewNode[]): AlignmentSuggestion[] {
  const refs = originals.filter(n => n.rank && n.rank > 0 && (n.phase === 'before' || n.phase === 'done')).map(context);
  if (!refs.length || !played.length) return [];
  const index = new Map<string, Context[]>();
  for (const ref of refs) for (const k of ref.keys) {
    if (!index.has(k)) index.set(k, []);
    index.get(k)!.push(ref);
  }
  const frequency = new Map<string, number>();
  function prevalence(s: string) {
    if (!frequency.has(s)) {
      const count = index.get(s)?.length ?? index.get(s.slice(0, 2))?.filter(r => r.text.includes(s)).length ?? 0;
      frequency.set(s, (count - 1) / Math.max(1, refs.length - 1));
    }
    return frequency.get(s)!;
  }
  const result: AlignmentSuggestion[] = [];
  const suggested = new Set<string>();
  for (const row of played) {
    if (suggested.has(row.id)) continue;
    const play = context(row);
    if (!play.body || uncertain.test(play.text)) continue;
    const counts = new Map<Context, number>();
    for (const k of play.keys) {
      const matches = index.get(k);
      if (!matches || filler.test(k) || (refs.length >= 5 && matches.length > refs.length / 2)) continue;
      for (const ref of matches) counts.set(ref, (counts.get(ref) || 0) + 1);
    }
    const matches: { ref: Context; weight: number; clues: string[] }[] = [];
    for (const [ref, count] of counts) {
      // Both accounts must corroborate at least two clues. Short Han pairs
      // need extra support since they often straddle a word boundary.
      if (count < 3) continue;
      const clues = phrases(play, ref).filter(s => refs.length < 5 || prevalence(s) <= .5);
      if (clues.length < 3 || clues.filter(s => play.body.includes(s) && ref.body.includes(s)).length < 2) continue;
      if (play.title === ref.title && clues.every(s => play.title.includes(s))) continue;
      const headline = clues.filter(s => ref.title.includes(s) || play.title.includes(s));
      if (headline.length < 2 && clues.length < 5) continue;
      if (!clues.some(s => s.length >= 3) && clues.length < 5 && headline.length < 3) continue;
      const weight = clues.reduce((sum, s) => {
        const common = prevalence(s);
        const title = Number(play.title.includes(s)) + Number(ref.title.includes(s));
        return sum + (Math.min(s.length, 6) + title) / (1 + common);
      }, 0);
      matches.push({ ref, weight, clues });
    }
    matches.sort((a, b) => b.weight - a.weight);
    const best = matches[0];
    // Compare unbounded weights before mapping them to a display score.
    // Near ties are deliberately left for manual alignment.
    if (!best || best.weight < 12 || (matches[1] && matches[1].weight >= best.weight * .8)) continue;
    suggested.add(row.id);
    result.push({ playId: play.id, originalId: best.ref.id, score: best.weight / (best.weight + 6),
      reason: '两边都提到「' + best.clues.slice(0, 3).map(s => s.slice(0, 12)).join('」「') + '」' });
  }
  return chronological(result, refs);
}
