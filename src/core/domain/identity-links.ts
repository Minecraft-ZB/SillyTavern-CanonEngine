// Pure domain model for M15 Identity Links (same_body / linked_mind).
// Kept strictly free of runtime/ and ui/ imports so pack, reducer, world-query,
// combat, hostility, runtime, views, and hosts can share one single source of truth.
import type { Id, IdentityLinkChange, IdentityLinkMode, IdentityLinkSecrecy, PackIdentityLink } from './types';

export interface ResolvedIdentityLink {
  a: Id;
  b: Id;
  mode: IdentityLinkMode;
  secrecy: IdentityLinkSecrecy;
  knowerIds: Id[];
  note?: string;
  source: 'pack' | 'play' | 'persona' | 'ui';
  sourceRefs?: Id[];
}

export type IdentityLinkEntry = IdentityLinkChange & {
  recordId: string;
  seq: number;
  tick: number;
};

const SECRECY_RANK: Record<IdentityLinkSecrecy, number> = {
  secret: 0,
  restricted: 1,
  public: 2,
};

/** Canonical unordered pair key for two entity IDs. */
export function identityLinkPairKey(a: Id, b: Id): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function orderedPair(a: Id, b: Id): [Id, Id] {
  return a < b ? [a, b] : [b, a];
}

function uniqSorted(ids: Iterable<Id>): Id[] {
  return [...new Set(ids)].filter(Boolean).sort();
}

/**
 * Remap runtime IdentityLinkChange records through an ID projection (canonical or player identity).
 * Drops self-links if two endpoints collapse onto the same ID and strips endpoints from knowers.
 */
export function projectIdentityLinkChanges<T extends IdentityLinkChange>(
  changes: readonly T[],
  mapId: (id: Id) => Id,
): T[] {
  const out: T[] = [];
  for (const c of changes) {
    const a = mapId(c.a);
    const b = mapId(c.b);
    if (!a || !b || a === b) continue;
    const addKnowers = c.addKnowers
      ? uniqSorted(c.addKnowers.map(mapId).filter((k) => k && k !== a && k !== b))
      : undefined;
    const removeKnowers = c.removeKnowers
      ? uniqSorted(c.removeKnowers.map(mapId).filter((k) => k && k !== a && k !== b))
      : undefined;
    const next: T = {
      ...c,
      a,
      b,
      ...(addKnowers !== undefined ? { addKnowers } : {}),
      ...(removeKnowers !== undefined ? { removeKnowers } : {}),
    };
    out.push(next);
  }
  return out;
}

/**
 * Resolve active identity links from pack baseline + ordered runtime deltas,
 * optionally remapping all endpoint and knower IDs through `remapId`.
 */
export function resolveIdentityLinks(
  packLinks: Iterable<PackIdentityLink> | undefined,
  runtimeChanges: readonly (IdentityLinkChange & { seq?: number; tick?: number })[] = [],
  remapId?: (id: Id) => Id,
  maxTick?: number,
): ResolvedIdentityLink[] {
  const map = remapId ?? ((id: Id) => id);
  const byPair = new Map<string, ResolvedIdentityLink>();

  if (packLinks) {
    for (const p of packLinks) {
      if (!p?.people || p.people.length !== 2) continue;
      const ma = map(p.people[0]);
      const mb = map(p.people[1]);
      if (!ma || !mb || ma === mb) continue;
      const [a, b] = orderedPair(ma, mb);
      const k = identityLinkPairKey(a, b);
      const mappedKnowers =
        p.secrecy === 'public'
          ? []
          : uniqSorted((p.knower_ids || []).map(map).filter((x) => x && x !== a && x !== b));
      const note = p.note?.trim() || undefined;
      const sourceRefs = p.source_refs?.length ? uniqSorted(p.source_refs) : undefined;
      const prev = byPair.get(k);
      if (!prev) {
        byPair.set(k, {
          a,
          b,
          mode: p.mode,
          secrecy: p.secrecy,
          knowerIds: mappedKnowers,
          ...(note ? { note } : {}),
          source: 'pack',
          ...(sourceRefs ? { sourceRefs } : {}),
        });
      } else {
        // Collision only possible when remapId maps distinct pack IDs onto the same pair:
        // same_body dominates linked_mind; higher secrecy wins; knowers & sourceRefs union.
        const mode: IdentityLinkMode = prev.mode === 'same_body' || p.mode === 'same_body' ? 'same_body' : 'linked_mind';
        const secrecy: IdentityLinkSecrecy = SECRECY_RANK[p.secrecy] > SECRECY_RANK[prev.secrecy] ? p.secrecy : prev.secrecy;
        const knowerIds = secrecy === 'public' ? [] : uniqSorted([...prev.knowerIds, ...mappedKnowers]);
        const mergedRefs =
          prev.sourceRefs || sourceRefs
            ? uniqSorted([...(prev.sourceRefs || []), ...(sourceRefs || [])])
            : undefined;
        const mergedNote = prev.note || note;
        byPair.set(k, {
          a,
          b,
          mode,
          secrecy,
          knowerIds,
          ...(mergedNote ? { note: mergedNote } : {}),
          source: 'pack',
          ...(mergedRefs?.length ? { sourceRefs: mergedRefs } : {}),
        });
      }
    }
  }

  const ordered = runtimeChanges
    .map((change, idx) => ({ change, idx }))
    .sort((x, y) => {
      const sx = x.change.seq;
      const sy = y.change.seq;
      if (sx !== undefined && sy !== undefined && sx !== sy) return sx - sy;
      return x.idx - y.idx;
    });

  for (const { change: c } of ordered) {
    if (maxTick !== undefined && c.tick !== undefined && c.tick > maxTick) continue;
    const ma = map(c.a);
    const mb = map(c.b);
    if (!ma || !mb || ma === mb) continue;
    const [a, b] = orderedPair(ma, mb);
    const k = identityLinkPairKey(a, b);
    const existing = byPair.get(k);

    if (c.removed) {
      if (c.source === 'ui') byPair.delete(k);
      continue;
    }

    const added = uniqSorted((c.addKnowers || []).map(map).filter((x) => x && x !== a && x !== b));
    const removedSet = new Set((c.removeKnowers || []).map(map).filter(Boolean));

    if (!existing) {
      if (c.mode !== 'same_body' && c.mode !== 'linked_mind') continue;
      const secrecy: IdentityLinkSecrecy = c.secrecy ?? (added.length ? 'restricted' : 'secret');
      const knowerIds = secrecy === 'public' ? [] : added.filter((x) => !removedSet.has(x));
      const note = c.note?.trim() || undefined;
      byPair.set(k, {
        a,
        b,
        mode: c.mode,
        secrecy,
        knowerIds,
        ...(note ? { note } : {}),
        source: c.source,
      });
      continue;
    }

    if (c.source === 'ui') {
      const mode: IdentityLinkMode = c.mode ?? existing.mode;
      const knowerSet = new Set(existing.knowerIds);
      for (const r of removedSet) knowerSet.delete(r);
      for (const ad of added) knowerSet.add(ad);
      knowerSet.delete(a);
      knowerSet.delete(b);
      let secrecy: IdentityLinkSecrecy = c.secrecy ?? existing.secrecy;
      if (c.secrecy === undefined) {
        if (secrecy === 'secret' && knowerSet.size > 0) secrecy = 'restricted';
        else if (secrecy === 'restricted' && knowerSet.size === 0) secrecy = 'secret';
      }
      const knowerIds = secrecy === 'public' ? [] : [...knowerSet].sort();
      const note = c.note !== undefined ? (c.note.trim() || undefined) : existing.note;
      byPair.set(k, {
        a,
        b,
        mode,
        secrecy,
        knowerIds,
        ...(note ? { note } : {}),
        source: 'ui',
        ...(existing.sourceRefs ? { sourceRefs: existing.sourceRefs } : {}),
      });
      continue;
    }

    // source === 'play' | 'persona': monotonic secrecy upgrade, additive knowers, never downgrade same_body -> linked_mind.
    const mode: IdentityLinkMode =
      existing.mode === 'same_body' || c.mode === 'same_body' ? 'same_body' : existing.mode;
    const knowerSet = new Set(existing.knowerIds);
    for (const ad of added) knowerSet.add(ad);
    knowerSet.delete(a);
    knowerSet.delete(b);
    let targetSecrecy: IdentityLinkSecrecy = existing.secrecy;
    if (c.secrecy && SECRECY_RANK[c.secrecy] > SECRECY_RANK[targetSecrecy]) {
      targetSecrecy = c.secrecy;
    }
    if (targetSecrecy === 'secret' && knowerSet.size > 0) {
      targetSecrecy = 'restricted';
    }
    const knowerIds = targetSecrecy === 'public' ? [] : [...knowerSet].sort();
    const note = c.note?.trim() ? c.note.trim() : existing.note;
    byPair.set(k, {
      a,
      b,
      mode,
      secrecy: targetSecrecy,
      knowerIds,
      ...(note ? { note } : {}),
      source: c.source,
      ...(existing.sourceRefs ? { sourceRefs: existing.sourceRefs } : {}),
    });
  }

  return [...byPair.values()].sort((x, y) =>
    x.a === y.a ? x.b.localeCompare(y.b) : x.a.localeCompare(y.a),
  );
}

function bfsCluster(
  links: readonly ResolvedIdentityLink[],
  start: Id,
  predicate: (l: ResolvedIdentityLink) => boolean,
): Id[] {
  if (!start) return [];
  const adj = new Map<Id, Id[]>();
  for (const l of links) {
    if (!predicate(l)) continue;
    const la = adj.get(l.a);
    if (la) la.push(l.b); else adj.set(l.a, [l.b]);
    const lb = adj.get(l.b);
    if (lb) lb.push(l.a); else adj.set(l.b, [l.a]);
  }
  const seen = new Set<Id>([start]);
  const queue: Id[] = [start];
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i];
    for (const next of adj.get(cur) || []) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return [...seen].sort();
}

/** Connected component over ALL active links (same_body ∪ linked_mind). Always includes `id`. */
export function mindClusterOf(links: readonly ResolvedIdentityLink[], id: Id): Id[] {
  return bfsCluster(links, id, () => true);
}

/** Connected component over `same_body` links ONLY. Always includes `id`. */
export function bodyClusterOf(links: readonly ResolvedIdentityLink[], id: Id): Id[] {
  return bfsCluster(links, id, (l) => l.mode === 'same_body');
}

/** Other entity IDs sharing the same physical body (`same_body` component excluding `id`). */
export function sameBodyPeers(links: readonly ResolvedIdentityLink[], id: Id): Id[] {
  return bodyClusterOf(links, id).filter((x) => x !== id);
}

/** Other entity IDs sharing the same mind (`same_body ∪ linked_mind` component excluding `id`). */
export function sameMindPeers(links: readonly ResolvedIdentityLink[], id: Id): Id[] {
  return mindClusterOf(links, id).filter((x) => x !== id);
}

/**
 * True iff `viewerId` knows that `x` and `y` are the same mind/identity via a path of links
 * that are each visible to `viewerId` (public, own mind-cluster, or viewer's mind-cluster intersects `knowerIds`).
 * Per-edge secrecy guarantees that knowing A↔B never leaks an unrevealed B↔C edge.
 */
export function knowsIdentityLink(
  links: readonly ResolvedIdentityLink[],
  viewerId: Id | null | undefined,
  x: Id,
  y: Id,
): boolean {
  if (!x || !y) return false;
  if (x === y) return true;
  const xMind = mindClusterOf(links, x);
  if (!xMind.includes(y)) return false;

  const viewerCluster = viewerId ? new Set(mindClusterOf(links, viewerId)) : new Set<Id>();
  if (viewerId && viewerCluster.has(x)) return true;

  const edgeVisible = (l: ResolvedIdentityLink): boolean => {
    if (l.secrecy === 'public') return true;
    if (!viewerCluster.size) return false;
    return l.knowerIds.some((k) => viewerCluster.has(k));
  };

  const adj = new Map<Id, Id[]>();
  for (const l of links) {
    if (!edgeVisible(l)) continue;
    const la = adj.get(l.a);
    if (la) la.push(l.b); else adj.set(l.a, [l.b]);
    const lb = adj.get(l.b);
    if (lb) lb.push(l.a); else adj.set(l.b, [l.a]);
  }
  const seen = new Set<Id>([x]);
  const queue: Id[] = [x];
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i];
    for (const next of adj.get(cur) || []) {
      if (next === y) return true;
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}
