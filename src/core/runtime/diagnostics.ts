import type { ModelPort, TaskName, TokenUsage } from './model';
import type { EngineSettings, OpPhase } from './engine';
import { ENGINE_RELEASE, type CampaignData, type OpType } from './types';

/** Reports travel with the failing chat. Never serialize a request, draft, settings object or transcript. */
export function redactDiagnostic(text: string): string {
  return String(text ?? '')
    .replace(/; ends with: .*/gi, '; [response excerpt omitted]')
    .replace(/(?:https?|wss?):\/\/[^\s"'<>()]+/gi, '[URL]')
    .replace(/(?:[A-Z]:[\\/]|\/(?:home|Users)\/)[^\r\n"<>]+/gi, '[path]')
    .replace(/((?:authorization|proxy-authorization|cookie|set-cookie)["']?\s*[:=]\s*)[^\r\n]+/gi, '$1[redacted]')
    .replace(/((?:api[-_ ]?key|access[-_ ]?token|refresh[-_ ]?token|token|secret|password|passwd|x-auth-token)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;&}]+)/gi, '$1[redacted]')
    .replace(/\b(?:Bearer|Basic)\s+\S+|\b(?:sk-|gh[pousr]_|github_pat_)[\w.-]+/gi, '[redacted]');
}

type Result = 'ok' | 'retry' | 'failed' | 'fixed' | 'blocked' | 'pending';
interface Step {
  step: string;
  startMs: number;
  ms?: number;
  result: Result;
  attempt?: number;
  budget?: number;
  reason?: string;
  review?: { rawChars: number; reviewedChars: number; codes: string[]; warnings: string[] };
}

export interface FailureDiagnostic {
  version: string;
  operationId: string;
  op: OpType;
  at: number;
  phase: OpPhase;
  step: string;
  kind: string;
  reason: string;
  totalMs: number;
  packVersion: string;
  revision: number;
  messages: number;
  clock?: { day: number; minute: number };
  limits: Pick<EngineSettings, 'maxRepairs' | 'budgetChars' | 'taskTimeoutMs' | 'draftTimeoutMs'>;
  steps: Step[];
  notes: string[];
  usage?: TokenUsage;
  stack?: string[];
}

// Each operation owns its recorder. Capture it at task entry so a late response cannot
// become a step of a subsequent turn, even when two engines run at the same time.
const active = new WeakMap<ModelPort, TurnLog>();
export function turnLog(port: ModelPort) { return active.get(port); }

export class TurnLog {
  onDone?: (task: TaskName, ms: number, attempt: number) => void;
  onReject?: (task: TaskName, error: string) => void;
  private steps: Step[] = [];
  private failures = new WeakMap<Error, string>();
  private stop?: { phase: OpPhase; step: string; kind: string; reason: string; stack?: string[] };
  stage = 'reconcile';

  constructor(private port: ModelPort, private started: number) {
    active.set(port, this);
  }

  close() { if (active.get(this.port) === this) active.delete(this.port); }

  reviewed(attempt: number, rawChars: number, reviewedChars: number, codes: string[], violations: string[], warnings: string[]) {
    this.stage = 'gate';
    this.steps.push({
      step: 'gate', startMs: Date.now() - this.started, attempt,
      result: violations.length ? 'blocked' : 'ok', reason: violations.map(redactDiagnostic).join('\n'),
      review: { rawChars, reviewedChars, codes: codes.map(redactDiagnostic), warnings: warnings.map(redactDiagnostic) },
    });
  }

  begin(step: string, attempt?: number, budget?: number) {
    const start = Date.now();
    const item: Step = { step, startMs: start - this.started, result: 'pending', attempt, budget };
    this.steps.push(item);
    return (result: Result, error?: string | Error, detail?: string) => {
      item.ms = Date.now() - start;
      item.result = result;
      if (error instanceof Error) this.failures.set(error, step);
      if (error) item.reason = redactDiagnostic(detail ?? (typeof error === 'string' ? error : error.message));
    };
  }

  stopAt(phase: OpPhase, kind: string, error: Error, step?: string) {
    const stack = error.stack?.split('\n').filter(line => /^\s*at /.test(line))
      .map(line => redactDiagnostic(line.replace(/(?:https?|file):\/\/.*?\/([^/?#\s]+)(?:[?#][^)\s]*?)?(:\d+:\d+)\)?$/, '$1$2')));
    const pending = this.steps.filter(s => s.result === 'pending');
    const where = step ?? this.failures.get(error) ?? (pending.length === 1 && /timed out/i.test(error.message) ? pending[0].step : this.stage);
    this.stop = { phase, kind, step: where, reason: redactDiagnostic(error.message), stack };
  }

  snapshot(c: CampaignData, settings: EngineSettings, operationId: string, op: OpType, at: number,
    clock: FailureDiagnostic['clock'], notes: string[], usage?: TokenUsage | null): FailureDiagnostic | undefined {
    if (!this.stop) return;
    const { maxRepairs, budgetChars, taskTimeoutMs, draftTimeoutMs } = settings;
    return {
      version: ENGINE_RELEASE, operationId, op, at, ...this.stop, totalMs: Date.now() - this.started,
      packVersion: c.packVersion, revision: c.revision, messages: c.manifest.length, clock,
      limits: { maxRepairs, budgetChars, taskTimeoutMs, draftTimeoutMs },
      steps: this.steps.map(s => ({ ...s })), notes: notes.map(redactDiagnostic),
      usage: usage ? {
        input: usage.input, output: usage.output, calls: usage.calls, unreported: usage.unreported,
        storyInput: usage.storyInput, storyOutput: usage.storyOutput, costUsd: usage.costUsd, storyCostUsd: usage.storyCostUsd,
        costUnreported: usage.costUnreported, diem: usage.diem, backup: usage.backup?.map(redactDiagnostic),
        byTask: Object.fromEntries(Object.entries(usage.byTask || {}).map(([key, { calls, input, cached, output, usd }]) =>
          [redactDiagnostic(key), { calls, input, cached, output, usd }])),
      } : undefined,
    };
  }
}
