import { ENGINE_RELEASE, type RecoveryState } from '../runtime/types';
import { redactDiagnostic } from '../runtime/diagnostics';
import { getLang, t } from './i18n';

const name = (key: string, code: string) => {
  const label = t(key + code);
  return label === key + code ? code : label + ' (' + code + ')';
};
const step = (code: string) => name('step_', code);
const line = (title: string, value: string | number) => title + '  ' + value;
const timestamp = (at?: number) => at != null && Number.isFinite(new Date(at).getTime()) ? new Date(at).toISOString() : '—';

/** Render only the incident selected by the user. Never splice the current turn's timings or a
 *  debug report (which can contain full drafts) into an earlier chat's saved error. */
export function diagnosticReport(rs: RecoveryState, action?: string): string {
  const zh = getLang() === 'zh';
  const d = rs.diagnostic;
  const kind = d?.kind || rs.errorKind || (rs.status === 'unsaved' ? 'persistence_failure' : rs.status === 'conflict' ? 'conflicting_transcript' : rs.status);
  const reason = d?.reason || rs.reason || '—';
  const where = d?.step || action || (rs.status === 'unsaved' ? 'save' : kind.startsWith('pack_') || kind === 'invalid_pack' ? 'pack'
    : rs.status === 'conflict' ? 'reconcile' : undefined);
  const lines = [
    'Canon Engine ' + (d?.version || ENGINE_RELEASE) + ' · ' + t('diagnostic'),
    line(zh ? '停止位置' : 'Stopped at', [d && name('phase_', d.phase), where ? step(where) : (zh ? '未记录' : 'Not recorded')].filter(Boolean).join(' → ')),
    line(zh ? '错误类型' : 'Error kind', kind),
    line(zh ? '停止原因' : 'Reason', reason),
    line(zh ? '发生时间' : 'Time', timestamp(d?.at ?? rs.at)),
  ];
  if (rs.messageIndex != null) lines.push(line(zh ? '相关消息' : 'Message', '#' + rs.messageIndex));
  if (rs.quote) lines.push(line(zh ? '冲突引文' : 'Conflict excerpt', rs.quote));
  if (rs.status === 'unsaved') lines.push(zh ? '保存没有成功。请先重试保存，刷新页面可能丢失更改。' : 'Save failed. Retry saving before reloading to avoid losing changes.');
  if (!d) {
    lines.push('', zh ? '这次错误没有逐步记录。下方只列出已有信息，顶部版本为当前插件版本。' : 'No step log is available. The header shows the current extension version.');
    if (rs.op) lines.push(line(zh ? '操作' : 'Operation', rs.op));
    if (rs.details) lines.push('', rs.details);
    return redactDiagnostic(lines.join('\n'));
  }

  const result = zh
    ? { ok: '通过', fixed: '自动修正', retry: '重试', failed: '失败', blocked: '未通过', pending: '结束时未完成' }
    : { ok: 'OK', fixed: 'fixed', retry: 'retry', failed: 'failed', blocked: 'blocked', pending: 'unfinished' };
  const first = d.steps.find(s => ['failed', 'retry', 'blocked'].includes(s.result));
  const gates = d.steps.filter(s => s.step === 'gate');
  if (first) lines.push(line(zh ? '首次异常' : 'First problem', '#' + (d.steps.indexOf(first) + 1) + ' ' + step(first.step) + ' · ' + result[first.result]));
  lines.push(line(zh ? '操作' : 'Operation', d.op + ' · ' + d.operationId + ' · ' + d.totalMs + ' ms'));
  if (gates.length) lines.push(line(zh ? '正文检查' : 'Narrative checks', gates.map(s => '#' + s.attempt + ' ' + result[s.result]).join(' → ')));
  lines.push('', zh ? '执行顺序（按开始时间排列，可并行）' : 'Timeline by start time (steps may overlap)');
  d.steps.forEach((s, i) => {
    const attempt = s.attempt == null ? '' : (s.step === 'gate' ? (zh ? ' 第' + s.attempt + '稿' : ' draft ' + s.attempt) : (zh ? ' 第' + s.attempt + '次' : ' attempt ' + s.attempt));
    const duration = s.ms == null ? '' : ' · ' + s.ms + ' ms';
    const budget = s.budget == null ? '' : ' · max_tokens=' + s.budget;
    lines.push('#' + (i + 1) + ' +' + s.startMs + ' ms · ' + step(s.step) + attempt + ' · ' + result[s.result] + duration + budget);
    if (s.reason) lines.push('    ' + s.reason.replace(/\n/g, '\n    '));
    if (s.review) {
      const r = s.review;
      lines.push('    ' + (zh ? '原文 / 送审字符数 ' : 'Original / reviewed chars ') + r.rawChars + ' / ' + r.reviewedChars);
      if (r.codes.length) lines.push('    ' + (zh ? '审稿模型标记 ' : 'Reviewer codes ') + r.codes.join(', '));
      for (const w of r.warnings) lines.push('    ' + (zh ? '提示（未阻止通过） ' : 'Non-blocking note ') + w);
    }
  });
  if (!d.steps.length) lines.push(zh ? '进入首个记录步骤前已中止。' : 'Stopped before the first recorded step.');
  if (d.notes.length) lines.push('', zh ? '重试、自动修正和回退记录' : 'Retry, fix and fallback notes', ...d.notes.map(note => '- ' + note));
  lines.push('', zh ? '运行信息' : 'Context',
    line(zh ? '历史包版本' : 'Pack version', d.packVersion + ' · revision=' + d.revision + ' · messages=' + d.messages));
  if (d.clock) lines.push(line(zh ? '剧情时钟' : 'Story clock', 'day=' + d.clock.day + ' minute=' + d.clock.minute));
  lines.push(Object.entries(d.limits).map(([key, value]) => key + '=' + value).join(' · '));
  const u = d.usage;
  if (u) {
    lines.push('', zh ? '服务商返回的用量' : 'Provider-reported usage',
      'calls=' + u.calls + ' input=' + u.input + ' output=' + u.output + ' unreported=' + u.unreported);
    for (const k of ['storyInput', 'storyOutput', 'costUsd', 'storyCostUsd', 'costUnreported', 'diem'] as const) if (u[k] != null) lines.push(k + '=' + u[k]);
    for (const [key, v] of Object.entries(u.byTask || {})) lines.push(step(key) + ' · calls=' + v.calls + ' input=' + v.input + ' cached=' + v.cached + ' output=' + v.output + ' USD=' + v.usd);
    for (const item of u.backup || []) lines.push((zh ? '备用连接 ' : 'Backup ') + item);
  }
  if (d.stack?.length) lines.push('', zh ? '程序调用位置' : 'Call stack', ...d.stack);
  return redactDiagnostic(lines.join('\n'));
}
