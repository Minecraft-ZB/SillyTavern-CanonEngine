// Pure, read-only integrity scanner and 1.89.0 save migration helpers (zero DOM, zero Node built-ins).
import { deepClone } from '../domain/util';
import { fixedDate } from './original-order';
import { sideLinesFromOptionalRows } from './side-lines';
import { storyLabels, type StoryKind } from './story-class';
import type { CampaignData } from './types';

export interface IntegrityIssue {
  severity: 'error' | 'warning';
  code: string;
  path: string;
  message: string;
}

export interface IntegrityCounts {
  originalLine: number;
  originalOrder: number;
  sideLines: number;
  alignmentMarks: number;
  alignmentReview: number;
  storyKinds: Record<string, number>;
}

export interface IntegrityReport {
  ok: boolean;
  errorCount: number;
  warningCount: number;
  counts: IntegrityCounts;
  issues: IntegrityIssue[];
}

export type MigrationRule =
  | 'promote_rule'
  | 'mark_manual'
  | 'clean_timenote'
  | 'attach_sidelines'
  | 'lock_review_version'
  | 'bump_engine_version';

export interface MigrationChange {
  rule: MigrationRule;
  id?: string;
  title?: string;
  detail: string;
}

export interface MigrationReport {
  before: IntegrityReport;
  after: IntegrityReport;
  changes: MigrationChange[];
  counts: {
    promotedRules: number;
    markedManual: number;
    cleanedTimeNotes: number;
    attachedSideLines: number;
    lockedReviewVersion: boolean;
  };
  summary: string;
}

export interface MigrationResult {
  report: MigrationReport;
  next: CampaignData;
  changed: boolean;
}

const TARGET_ENGINE_VERSION = '1.89.0';
const VERIFIED_RULE_RE = /(?:常设|规则|制度|条件)/;
const UNDEFINED_TIMENOTE_TAIL = '\u3000undefined';

function stripRefPrefix(id: string): string {
  return id.startsWith('ref:') ? id.slice(4) : id;
}

/** Read-only structural integrity scan for a single CampaignData record. Never mutates input. */
export function scanCampaignIntegrity(c: CampaignData): IntegrityReport {
  const issues: IntegrityIssue[] = [];
  const line = Array.isArray(c?.originalLine) ? c.originalLine : [];
  const order = c?.originalOrder;
  const orderIds = Array.isArray(order?.ids) ? order.ids : [];
  const edges = Array.isArray(c?.originalEdges) ? c.originalEdges : [];
  const marks = Array.isArray(c?.alignmentMarks) ? c.alignmentMarks : [];
  const reviewRows = Array.isArray(c?.alignmentReview?.rows) ? c.alignmentReview.rows : [];
  const sideLines = Array.isArray(c?.sideLines) ? c.sideLines : [];

  const storyKinds: Record<string, number> = {
    main: 0,
    side: 0,
    past: 0,
    fiction: 0,
    rule: 0,
    unknown: 0,
    untyped: 0,
  };

  const byId = new Map<string, (typeof line)[number]>();

  for (let i = 0; i < line.length; i++) {
    const row = line[i];
    const base = `originalLine[${i}]`;
    const hasId = typeof row?.id === 'string' && row.id.length > 0;
    const hasTitle = typeof row?.title === 'string' && row.title.length > 0;
    const hasSummary = typeof row?.summary === 'string' && row.summary.length > 0;
    if (!hasId || !hasTitle || !hasSummary) {
      const missing = [
        !hasId ? 'id' : '',
        !hasTitle ? 'title' : '',
        !hasSummary ? 'summary' : '',
      ].filter(Boolean);
      issues.push({
        severity: 'error',
        code: 'missing_required_field',
        path: base,
        message: `原作参考缺少必填字段：${missing.join('、')}`,
      });
    }
    if (hasId) {
      if (byId.has(row.id)) {
        issues.push({
          severity: 'error',
          code: 'duplicate_original_id',
          path: `${base}.id`,
          message: `原作参考存在重复编号：${row.id}`,
        });
      } else {
        byId.set(row.id, row);
      }
    }
    if (!Number.isSafeInteger(row?.tick)) {
      issues.push({
        severity: 'error',
        code: 'invalid_tick',
        path: `${base}.tick`,
        message: `原作参考「${row?.id || i}」的 tick 不是有效安全整数：${String(row?.tick)}`,
      });
    }
    if (!row?.story) {
      storyKinds.untyped++;
    } else if (typeof row.story.kind === 'string' && Object.hasOwn(storyLabels, row.story.kind)) {
      storyKinds[row.story.kind as StoryKind] = (storyKinds[row.story.kind as StoryKind] ?? 0) + 1;
    } else {
      const badKind = String(row.story.kind);
      storyKinds[badKind] = (storyKinds[badKind] ?? 0) + 1;
      issues.push({
        severity: 'error',
        code: 'invalid_story_kind',
        path: `${base}.story.kind`,
        message: `原作参考「${row?.id || i}」包含非法剧情分类：${badKind}`,
      });
    }
  }

  // Check originalOrder.ids and startId.
  if (order) {
    const seenOrder = new Set<string>();
    for (let i = 0; i < orderIds.length; i++) {
      const id = orderIds[i];
      const base = `originalOrder.ids[${i}]`;
      if (seenOrder.has(id)) {
        issues.push({
          severity: 'error',
          code: 'duplicate_order_id',
          path: base,
          message: `顺位数组包含重复编号：${id}`,
        });
      } else {
        seenOrder.add(id);
      }
      const row = byId.get(id);
      if (!row) {
        issues.push({
          severity: 'error',
          code: 'missing_order_id',
          path: base,
          message: `顺位引用了不存在的原作编号：${id}`,
        });
        continue;
      }
      if (typeof row.timeNote === 'string' && fixedDate(row)) {
        issues.push({
          severity: 'error',
          code: 'fixed_date_in_order',
          path: base,
          message: `顺位包含了固定日期事件：${id}（${row.title}）`,
        });
      }
      if (row.story && row.story.kind !== 'main') {
        const isSide = row.story.kind === 'side';
        issues.push({
          severity: isSide ? 'warning' : 'error',
          code: 'non_main_in_order',
          path: base,
          message: isSide
            ? `顺位包含了显式加入的支线事件：${id}（分类 side）`
            : `顺位包含了非主线事件：${id}（分类 ${row.story.kind}）`,
        });
      }
    }
    if (orderIds.length > 0 && (typeof order.startId !== 'string' || !seenOrder.has(order.startId))) {
      issues.push({
        severity: 'error',
        code: 'missing_start_id',
        path: 'originalOrder.startId',
        message: `顺位起点 startId 不在 ids 数组中：${String(order.startId)}`,
      });
    } else if (orderIds.length === 0 && order.startId) {
      issues.push({
        severity: 'error',
        code: 'missing_start_id',
        path: 'originalOrder.startId',
        message: `顺位为空但指定了 startId：${String(order.startId)}`,
      });
    }
  }

  // Check causeId self-loops and dangling links.
  for (let i = 0; i < line.length; i++) {
    const row = line[i];
    if (!row?.causeId) continue;
    if (row.causeId === row.id) {
      issues.push({
        severity: 'error',
        code: 'self_cause',
        path: `originalLine[${i}].causeId`,
        message: `原作参考「${row.id}」的 causeId 指向自身`,
      });
    } else if (!byId.has(row.causeId)) {
      issues.push({
        severity: 'error',
        code: 'dangling_cause',
        path: `originalLine[${i}].causeId`,
        message: `原作参考「${row.id}」的 causeId 悬空：${row.causeId}`,
      });
    }
  }

  // Check originalEdges endpoints.
  for (let i = 0; i < edges.length; i++) {
    const edge = edges[i];
    if (!edge?.from || !byId.has(edge.from)) {
      issues.push({
        severity: 'error',
        code: 'dangling_edge',
        path: `originalEdges[${i}].from`,
        message: `因果边起点悬空：${String(edge?.from)}`,
      });
    }
    if (!edge?.to || !byId.has(edge.to)) {
      issues.push({
        severity: 'error',
        code: 'dangling_edge',
        path: `originalEdges[${i}].to`,
        message: `因果边终点悬空：${String(edge?.to)}`,
      });
    }
  }

  // Check alignmentMarks and alignmentReview.rows originalId references.
  for (let i = 0; i < marks.length; i++) {
    const oid = marks[i]?.originalId;
    if (!oid || oid.startsWith('pack:')) continue;
    const raw = stripRefPrefix(oid);
    if (!byId.has(raw)) {
      issues.push({
        severity: 'error',
        code: 'dangling_alignment_mark',
        path: `alignmentMarks[${i}].originalId`,
        message: `人工对照标记指向不存在的原作参考：${oid}`,
      });
    }
  }
  for (let i = 0; i < reviewRows.length; i++) {
    const oid = reviewRows[i]?.originalId;
    if (!oid || oid.startsWith('pack:')) continue;
    const raw = stripRefPrefix(oid);
    if (!byId.has(raw)) {
      issues.push({
        severity: 'error',
        code: 'dangling_alignment_review',
        path: `alignmentReview.rows[${i}].originalId`,
        message: `AI 核对记录指向不存在的原作参考：${oid}`,
      });
    }
  }

  // Check sideLines IDs and objective originalId references.
  const seenSide = new Set<string>();
  for (let i = 0; i < sideLines.length; i++) {
    const sl = sideLines[i];
    if (!sl?.id || typeof sl.id !== 'string') {
      issues.push({
        severity: 'error',
        code: 'missing_sideline_id',
        path: `sideLines[${i}].id`,
        message: `独立支线缺少有效编号`,
      });
    } else if (seenSide.has(sl.id)) {
      issues.push({
        severity: 'error',
        code: 'duplicate_sideline_id',
        path: `sideLines[${i}].id`,
        message: `独立支线存在重复编号：${sl.id}`,
      });
    } else {
      seenSide.add(sl.id);
    }
    const objs = Array.isArray(sl?.objectives) ? sl.objectives : [];
    for (let j = 0; j < objs.length; j++) {
      const oid = objs[j]?.originalId;
      if (oid && !byId.has(oid)) {
        issues.push({
          severity: 'error',
          code: 'dangling_sideline_objective',
          path: `sideLines[${i}].objectives[${j}].originalId`,
          message: `独立支线「${sl?.id || i}」目标指向不存在的原作参考：${oid}`,
        });
      }
    }
  }

  let errorCount = 0;
  let warningCount = 0;
  for (const issue of issues) {
    if (issue.severity === 'error') errorCount++;
    else warningCount++;
  }

  return {
    ok: errorCount === 0,
    errorCount,
    warningCount,
    counts: {
      originalLine: line.length,
      originalOrder: orderIds.length,
      sideLines: sideLines.length,
      alignmentMarks: marks.length,
      alignmentReview: reviewRows.length,
      storyKinds,
    },
    issues,
  };
}

/**
 * Pure, idempotent migration from pre-1.89.0 CampaignData to 1.89.0.
 * Never mutates the input object; never alters ref_* IDs, order, marks, reviews,
 * omissions, packHash, saveToken, interpretations, or ledgerRecords.
 */
export function migrateCampaign189(input: CampaignData): MigrationResult {
  const before = scanCampaignIntegrity(input);
  const next = deepClone(input);
  const changes: MigrationChange[] = [];

  let promotedRules = 0;
  let markedManual = 0;
  let cleanedTimeNotes = 0;
  let attachedSideLines = 0;
  let lockedReviewVersion = false;

  if (Array.isArray(next.originalLine)) {
    for (const row of next.originalLine) {
      if (!row || typeof row !== 'object') continue;

      // Rule 1: Promote verified standing-rule unknowns to kind='rule'.
      if (
        row.story?.kind === 'unknown' &&
        typeof row.story.reason === 'string' &&
        row.story.reason.includes('已核对') &&
        VERIFIED_RULE_RE.test(row.story.reason)
      ) {
        row.story = {
          ...row.story,
          kind: 'rule',
          domain: 'world_rule',
          reality: 'canon_present',
          trackKind: 'unclassified',
          manual: true,
        };
        promotedRules++;
        changes.push({
          rule: 'promote_rule',
          id: row.id,
          title: row.title,
          detail: '已核对的待确认常设规则升级为世界规则（rule）并标记 manual=true',
        });
      } else if (
        // Rule 2: Backfill manual=true for already-reviewed story tags without altering reason/kind/stamps.
        row.story &&
        !row.story.manual &&
        typeof row.story.reason === 'string' &&
        row.story.reason.includes('核对')
      ) {
        row.story = {
          ...row.story,
          manual: true,
        };
        markedManual++;
        changes.push({
          rule: 'mark_manual',
          id: row.id,
          title: row.title,
          detail: `为已核对分类（${row.story.kind}）补齐 manual=true`,
        });
      }

      // Rule 3: Strip literal "\u3000undefined" artifact left by older editor saves.
      if (typeof row.timeNote === 'string' && row.timeNote.includes(UNDEFINED_TIMENOTE_TAIL)) {
        const cleaned = row.timeNote.replace(/\u3000undefined/g, '');
        if (cleaned !== row.timeNote) {
          row.timeNote = cleaned;
          cleanedTimeNotes++;
          changes.push({
            rule: 'clean_timenote',
            id: row.id,
            title: row.title,
            detail: `清理 timeNote 尾部“undefined”残留为「${cleaned}」`,
          });
        }
      }
    }

    // Rule 4: Attach independent sideLines from existing side-classified rows without deleting them.
    const hasSideLines = Array.isArray(next.sideLines) && next.sideLines.length > 0;
    if (!hasSideLines && next.originalLine.some((r) => r?.story?.kind === 'side')) {
      const generated = sideLinesFromOptionalRows(next.originalLine);
      if (generated.length > 0) {
        next.sideLines = generated;
        attachedSideLines = generated.length;
        for (const sl of generated) {
          changes.push({
            rule: 'attach_sidelines',
            id: sl.id,
            title: sl.title,
            detail: `挂接独立支线（${sl.category}，含 ${sl.objectives.length} 个步骤）`,
          });
        }
      }
    }
  }

  // Rule 5: Protect originalReviewVersion when AI review rows exist (keep existing value untouched).
  const hasReviewRows = Array.isArray(next.alignmentReview?.rows) && next.alignmentReview.rows.length > 0;
  if (hasReviewRows && next.originalReviewVersion === undefined && next.originalVersion !== undefined) {
    next.originalReviewVersion = next.originalVersion;
    lockedReviewVersion = true;
    changes.push({
      rule: 'lock_review_version',
      detail: `锁定 originalReviewVersion=${next.originalVersion} 以保护现有 ${next.alignmentReview!.rows.length} 条 AI 核对记录`,
    });
  }

  const changed = changes.length > 0;
  if (changed && next.engineVersion !== TARGET_ENGINE_VERSION) {
    const previousVersion = next.engineVersion || '未记录';
    next.engineVersion = TARGET_ENGINE_VERSION;
    changes.push({
      rule: 'bump_engine_version',
      detail: `引擎版本标记从 ${previousVersion} 更新为 ${TARGET_ENGINE_VERSION}`,
    });
  }

  const after = scanCampaignIntegrity(next);
  const summary = changed
    ? `检测到 ${changes.length} 项迁移变更：转正常设规则 ${promotedRules} 条，补齐手工标记 ${markedManual} 条，清理 timeNote 残留 ${cleanedTimeNotes} 条，挂接独立支线 ${attachedSideLines} 条${lockedReviewVersion ? '，已锁定 AI 核对版本' : ''}；完整性错误 ${before.errorCount} → ${after.errorCount}。`
    : `无需迁移：未发现可自动升级的条目（共 ${before.counts.originalLine} 条原作参考，${before.counts.originalOrder} 幕顺位，${before.counts.sideLines} 条独立支线，完整性错误 ${before.errorCount}）。`;

  return {
    report: {
      before,
      after,
      changes,
      counts: {
        promotedRules,
        markedManual,
        cleanedTimeNotes,
        attachedSideLines,
        lockedReviewVersion,
      },
      summary,
    },
    next,
    changed,
  };
}
