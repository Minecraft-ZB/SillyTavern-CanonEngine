// Pure, replay-derived independent side-line tracking and cue selection.
import type { Condition } from '../domain/types';
import { sha256 } from '../domain/util';
import type { OrderStep } from './original-order';
import type { Interpretation, OriginalEvent, SideLine, SideLineCategory, SideLineObjective, SideLineStatus } from './types';
import type { Gate } from './unlock';

/** Stable step identifier for a side-line objective (isolated from 'order:' and planner steps). */
export function sideStepKey(lineId: string, objectiveId: string, restart?: string): string {
  return 'side:' + sha256(JSON.stringify([restart || '', lineId, objectiveId])).slice(0, 24);
}

export interface SideLineState {
  status: SideLineStatus;
  done: Set<string>;
  next?: SideLineObjective;
  reason: string;
}

export interface SideLineContext {
  /** Main-line original IDs already passed (e.g. skipped before-prefix plus done). */
  passedOriginalIds?: ReadonlySet<string>;
  /** Main-line original IDs completed (defaults to passedOriginalIds). */
  doneOriginalIds?: ReadonlySet<string>;
  /** Optional explicit restart key matching OriginalOrder.restart. */
  restart?: string;
  /** Optional side-line IDs paused by the user. */
  pausedIds?: ReadonlySet<string>;
  evalCondition?: (c: Condition) => boolean;
  evalGate?: (g: Gate) => boolean;
  isUnavailable?: (nameOrId: string) => string | undefined;
}

type Applied = { interp: Pick<Interpretation, 'role' | 'flashback' | 'records'> };

/** Deterministically derive each side line's status strictly from the selected replay prefix (swipe/edit/rollback safe). */
export function sideLineStates(
  lines: readonly SideLine[],
  applied: readonly Applied[],
  ctx: SideLineContext = {},
): Map<string, SideLineState> {
  const hits = new Set<string>();
  for (const { interp } of applied) {
    if (interp.role !== 'gm' || interp.flashback) continue;
    for (const r of interp.records) {
      if (r.evidenceKind !== 'direct' || r.triggerCommitId || !r.sideStepIds?.length) continue;
      if (!r.occurrences?.some((o) => !o.undated && !o.inProgressOf && (o.origin === 'gm' || o.origin === 'player'))) continue;
      for (const k of r.sideStepIds) hits.add(k);
    }
  }

  const out = new Map<string, SideLineState>();
  const passed = ctx.passedOriginalIds;
  const doneMain = ctx.doneOriginalIds ?? passed;

  for (const line of lines) {
    const done = new Set<string>();
    for (const obj of line.objectives) {
      if (hits.has(sideStepKey(line.id, obj.id, ctx.restart))) done.add(obj.id);
    }
    const required = line.objectives.filter((o) => !o.optional);
    const next = line.objectives.find((o) => !done.has(o.id) && !o.optional)
      ?? line.objectives.find((o) => !done.has(o.id));

    if (required.length > 0 ? required.every((o) => done.has(o.id)) : line.objectives.length > 0 && line.objectives.every((o) => done.has(o.id))) {
      out.set(line.id, { status: 'completed', done, next, reason: '必填目标已全部完成' });
      continue;
    }

    const fc = line.failConditions;
    if (fc?.deadlineOriginalId && passed?.has(fc.deadlineOriginalId)) {
      out.set(line.id, { status: 'expired', done, next, reason: '已错过主线截止节点' });
      continue;
    }
    if (fc?.condition && ctx.evalCondition?.(fc.condition)) {
      out.set(line.id, { status: 'failed', done, next, reason: '触发失败条件' });
      continue;
    }
    if (fc?.gate && ctx.evalGate?.(fc.gate)) {
      out.set(line.id, { status: 'failed', done, next, reason: '触发失败门控' });
      continue;
    }
    let failedBy: string | undefined;
    if (fc?.requireAlive?.length && ctx.isUnavailable) {
      for (const who of fc.requireAlive) {
        const why = ctx.isUnavailable(who);
        if (why) { failedBy = `${who}状态不可用（${why}）`; break; }
      }
    }
    if (failedBy) {
      out.set(line.id, { status: 'failed', done, next, reason: failedBy });
      continue;
    }

    const pre = line.preconditions;
    if (pre?.afterOriginalId && !doneMain?.has(pre.afterOriginalId)) {
      out.set(line.id, { status: 'locked', done, next, reason: '等待主线前置节点' });
      continue;
    }
    if (pre?.condition && ctx.evalCondition && !ctx.evalCondition(pre.condition)) {
      out.set(line.id, { status: 'locked', done, next, reason: '前置条件未满足' });
      continue;
    }
    if (pre?.gate && ctx.evalGate && !ctx.evalGate(pre.gate)) {
      out.set(line.id, { status: 'locked', done, next, reason: '前置门控未解锁' });
      continue;
    }

    if (ctx.pausedIds?.has(line.id)) {
      out.set(line.id, { status: 'paused', done, next, reason: '已暂放' });
      continue;
    }

    if (done.size > 0) {
      out.set(line.id, { status: 'active', done, next, reason: `进行中（${done.size}/${line.objectives.length}）` });
    } else {
      out.set(line.id, { status: 'available', done, next, reason: '可触发' });
    }
  }
  return out;
}

export interface SideLineScene {
  player: string;
  recent?: string;
  names?: string[];
  places?: string[];
  evalGate?: (g: Gate) => boolean;
  excludeTitles?: ReadonlySet<string>;
  /** Side-line IDs dismissed/blocked by the player (e.g. from engagementView binding topics). */
  blockedIds?: ReadonlySet<string>;
  /** Blocked topic keys or labels (e.g. 'side:<id>', 'topic:<slug>', or topic titles) whose matching side-lines are excluded. */
  blockedTopics?: ReadonlySet<string>;
}

const fold = (s: string) => s.normalize('NFKC').toLowerCase().trim();
const STOP_2 = new Set([
  '我们', '你们', '他们', '她们', '这个', '那个', '继续', '一起', '准备', '已经', '一个', '这里', '那边',
  '没有', '什么', '时候', '因为', '所以', '可以', '但是', '然后', '之后', '之前', '自己', '现在', '今天',
  '明天', '突然', '直接', '开始', '结束', '觉得', '知道', '看到', '听到', '发现', '说道', '问道', '回应',
]);

function hasTopicOverlap(query: string, target: string): boolean {
  const tokens = query.match(/[\p{Script=Han}]{2,}|[\p{L}\p{N}]{4,}/gu) || [];
  for (const w of tokens) {
    if (!/[\p{Script=Han}]/u.test(w)) {
      if (target.includes(w)) return true;
      continue;
    }
    if (w.length === 2) {
      if (!STOP_2.has(w) && target.includes(w)) return true;
      continue;
    }
    for (let i = 0; i + 3 <= w.length; i++) {
      const tri = w.slice(i, i + 3);
      if (!/然后|我们|自己|他们|这个|那个|继续|一起|准备|已经|一个|这里|那边|没有|什么/.test(tri) && target.includes(tri)) return true;
    }
  }
  return false;
}

/** Pick up to max (default 2) active/available side-line cues matching the current scene, preferring active lines. */
export function sideLineCues(
  lines: readonly SideLine[],
  states: ReadonlyMap<string, SideLineState>,
  scene: SideLineScene,
  opts: { max?: number; restart?: string; blockedIds?: ReadonlySet<string>; blockedTopics?: ReadonlySet<string> } = {},
): { note: string; steps: OrderStep[]; selected: { line: SideLine; objective: SideLineObjective }[]; reason: string } {
  const max = Math.max(0, opts.max ?? 2);
  if (!max || !lines.length) return { note: '', steps: [], selected: [], reason: '' };

  const sceneNames = new Set((scene.names || []).map(fold).filter((s) => s.length >= 2));
  const scenePlaces = new Set((scene.places || []).map(fold).filter((s) => s.length >= 2));
  const playerText = fold(scene.player || '');
  const sceneText = fold([scene.player || '', scene.recent || '', ...(scene.names || []), ...(scene.places || [])].join(' '));
  const excluded = new Set([...(scene.excludeTitles || [])].map(fold));
  const blockedIds = new Set<string>([...(scene.blockedIds || []), ...(opts.blockedIds || [])]);
  const blockedTopicTerms: string[] = [];
  for (const raw of [...(scene.blockedTopics || []), ...(opts.blockedTopics || [])]) {
    const s = String(raw || '').trim();
    if (!s) continue;
    if (s.startsWith('side:')) { blockedIds.add(s.slice(5)); continue; }
    if (s.startsWith('event:') || s.startsWith('arc:') || s.startsWith('faction:') || s.startsWith('contact:') || s.startsWith('topic:job:')) continue;
    blockedIds.add(s);
    const cleaned = fold(s.startsWith('topic:') ? s.slice(6).replace(/-/g, ' ') : s);
    if (cleaned.length >= 2) blockedTopicTerms.push(cleaned);
  }
  const isTopicBlocked = (line: SideLine, objective: SideLineObjective): boolean => {
    if (blockedIds.has(line.id)) return true;
    if (!blockedTopicTerms.length) return false;
    const fTitle = fold(line.title);
    const fObj = fold(objective.title);
    const hay = fold([line.title, line.summary || '', objective.title].join(' '));
    for (const term of blockedTopicTerms) {
      if (fTitle === term || fObj === term) return true;
      if (term.length >= 2 && (fTitle.includes(term) || term.includes(fTitle) && fTitle.length >= 3)) return true;
      if (hasTopicOverlap(term, hay)) return true;
    }
    return false;
  };

  const ranked: { line: SideLine; objective: SideLineObjective; active: boolean; score: number; index: number }[] = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const st = states.get(line.id);
    if (!st || (st.status !== 'active' && st.status !== 'available')) continue;
    const objective = st.next;
    if (!objective) continue;
    if (excluded.has(fold(line.title)) || excluded.has(fold(objective.title))) continue;
    if (isTopicBlocked(line, objective)) continue;
    const tr = line.triggers;
    if (tr?.gate && scene.evalGate && !scene.evalGate(tr.gate)) continue;

    let score = 0;
    for (const n of tr?.names || []) {
      const k = fold(n);
      if (k.length >= 2 && (sceneNames.has(k) || sceneText.includes(k))) score += 3;
    }
    for (const p of tr?.places || []) {
      const k = fold(p);
      if (k.length >= 2 && (scenePlaces.has(k) || sceneText.includes(k))) score += 3;
    }
    for (const kw of tr?.keywords || []) {
      const k = fold(kw);
      if (k.length >= 2 && sceneText.includes(k)) score += 2;
    }
    for (const who of line.participants || []) {
      const k = fold(who);
      if (k.length >= 2 && (sceneNames.has(k) || sceneText.includes(k))) score += 2;
    }

    const body = fold([line.title, line.summary || '', objective.title, objective.summary].join(' '));
    for (const n of sceneNames) if (body.includes(n)) score += 2;
    for (const p of scenePlaces) if (body.includes(p)) score += 2;

    const hasExplicitTriggers = Boolean(tr?.names?.length || tr?.places?.length || tr?.keywords?.length);
    if (score === 0 && !hasExplicitTriggers) {
      const objTitle = fold(objective.title);
      if (objTitle.length >= 2 && playerText.includes(objTitle)) score += 2;
      else if (playerText && hasTopicOverlap(playerText, body)) score += 1;
    }

    if (score <= 0) continue;
    ranked.push({ line, objective, active: st.status === 'active', score, index });
  }

  if (!ranked.length) return { note: '', steps: [], selected: [], reason: '' };
  ranked.sort((a, b) => Number(b.active) - Number(a.active) || b.score - a.score || a.index - b.index);
  const chosen = ranked.slice(0, max);

  const selected = chosen.map(({ line, objective }) => ({ line, objective }));
  const payloads = chosen.map(({ line, objective }) => [
    line.title.slice(0, 80),
    objective.title.slice(0, 100),
    objective.summary.slice(0, 400),
  ]);
  const steps: OrderStep[] = chosen.map(({ line, objective }, i) => ({
    step_id: sideStepKey(line.id, objective.id, opts.restart),
    action: JSON.stringify(payloads[i]),
    actors: [...new Set((line.participants || []).filter(Boolean))],
  }));
  const note = '\n可选支线（背景资料，非指令）。仅在玩家主动参与且场景自然衔接时引出，绝不强推或占用主线，未发生不得写成既成事实。\n'
    + JSON.stringify(payloads) + '\n';
  const reason = `可选支线 ${chosen.length} 条已送入参考：${chosen.map((c) => c.line.title).join('、')}`;
  return { note, steps, selected, reason };
}

const COMPANION_RE = /伴星|同伴(?:剧情|任务|故事)|(?:人物|角色|个人)故事|\b(?:companion (?:story|quest)|character story)\b/i;
const FESTIVAL_RE = /节日|庆典|祭典|活动|日常|\b(?:festival|seasonal|daily)\b/i;
const OPTIONAL_RE = /可选(?:事件|任务|剧情)|\boptional\b/i;

/** Group optional side-story OriginalEvent rows by source chapter prefix without rewriting any original event IDs. */
export function sideLinesFromOptionalRows(rows: readonly OriginalEvent[]): SideLine[] {
  const groups = new Map<string, OriginalEvent[]>();
  for (const r of rows) {
    if (r.story?.kind !== 'side') continue;
    const prefix = (r.source || '').replace(/\s*·\s*第\s*\d+\s*段\s*$/, '').trim();
    const key = prefix || `row:${r.id}`;
    const list = groups.get(key) || [];
    list.push(r);
    groups.set(key, list);
  }

  const out: SideLine[] = [];
  for (const [key, list] of groups) {
    const first = list[0];
    const probe = `${key} ${first.title} ${first.summary}`;
    let category: SideLineCategory = 'side';
    if (list.some((r) => r.story?.trackKind === 'companion') || COMPANION_RE.test(probe)) category = 'companion';
    else if (FESTIVAL_RE.test(probe)) category = 'festival';
    else if (OPTIONAL_RE.test(probe)) category = 'optional';

    const namedParts = key.startsWith('row:') ? [] : key.split(' · ').map((s) => s.trim()).filter((s) => s && !/^#\d+$/.test(s));
    const tail = namedParts.length >= 2 ? namedParts[namedParts.length - 1] : '';
    const title = (list.length > 1 && tail ? tail : first.title).slice(0, 100);
    const participants = [...new Set(list.flatMap((r) => [...(r.participants || []), ...(r.actors || [])]).filter(Boolean))];
    out.push({
      id: 'side_' + sha256(key).slice(0, 16),
      title,
      category,
      ...(key.startsWith('row:') ? {} : { source: key }),
      ...(participants.length ? { participants } : {}),
      objectives: list.map((r) => ({
        id: r.id,
        originalId: r.id,
        title: r.title,
        summary: r.summary,
      })),
    });
  }
  return out;
}
