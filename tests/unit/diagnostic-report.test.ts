import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { diagnosticReport, setLang } from '../../src/core';
import { redactDiagnostic, turnLog } from '../../src/core/runtime/diagnostics';
import { makeEngine, tick } from './fake';
import { ROOT } from './helpers';

const demo = readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8');
async function setup(debug = false) {
  const x = makeEngine({ maxRepairs: 2, debug });
  await x.engine.bind(demo, { startTick: tick(1, 9, 30), mode: 'new' });
  await x.engine.reconcile('test');
  x.host.addUser('PRIVATE_USER_MESSAGE');
  return x;
}

describe('failure diagnostics', () => {
  it('persists a successful retry and never offers an already accepted reply again on reload',async()=>{
    const {host,engine,model}=await setup();
    await engine.reconcile('input');
    const c=engine.campaign()!;
    const diagnostic={op:'normal',step:'draft',kind:'capacity',messages:host.chat.length,at:1,revision:c.revision} as const;
    const error={status:'error',op:'normal',errorKind:'capacity',at:1,diagnostic} as typeof c.recoveryState;
    c.recoveryState=structuredClone(error);
    await engine.reconcile('pending',{allowModel:false});
    expect(c.recoveryState.status).toBe('error');
    model.draft('The harbor falls quiet.');
    await engine.retry();
    expect(host.chat.at(-1)?.role).toBe('gm');
    expect(host.persisted.campaign!.recoveryState.status).toBe('ok');
    const count=model.calls.length;
    // Simulate the stale error stored by the previous release.
    c.recoveryState=structuredClone(error);
    c.recoveryState.diagnostic!.messages--;
    await engine.reconcile('different turn',{allowModel:false});
    expect(c.recoveryState.status).toBe('error');
    c.recoveryState=structuredClone(error);
    await engine.reconcile('landed',{allowModel:false});
    expect(c.recoveryState.status).toBe('ok');
    expect(host.persisted.campaign!.recoveryState.status).toBe('ok');
    expect(model.calls).toHaveLength(count);
    expect(model.tasks('draft')).toHaveLength(1);
  });
  it('separates a recovered analysis retry from three rejected drafts, even after reload without debug mode', async () => {
    const { engine, model, host } = await setup();
    model.rules.unshift({ task: 'discover', raw: 'PRIVATE_PROVIDER_BODY', once: true, respond: () => ({}) });
    model.draft('Clouds [1]', 'Clouds [2]', 'Clouds [3]');
    model.on('evaluate', null, { decision: 'repair', violations: [{ code: 'contradiction', quote: 'Clouds', detail: 'the tone is wrong' }] });
    expect(await engine.runOperation('normal')).toBe(false);
    expect(turnLog(model)).toBeUndefined();
    const rs = host.persisted.campaign!.recoveryState;
    expect(rs.diagnostic).toMatchObject({ kind: 'narrative_validation_failure', step: 'gate', phase: 'validating', op: 'normal' });
    const steps = rs.diagnostic!.steps;
    expect(steps.filter(s => s.step === 'gate').map(s => s.result)).toEqual(['blocked', 'blocked', 'blocked']);
    expect(steps.filter(s => s.step === 'discover').slice(0, 2).map(s => s.result)).toEqual(['retry', 'ok']);
    const text = diagnosticReport(rs);
    expect(text).toMatch(/停止位置.*validating.*gate/);
    expect(text).toMatch(/首次异常.*discover.*重试/);
    expect(text).toContain('第3稿');
    expect(text).toContain('审稿模型标记 contradiction');
    expect(text).toContain('原文 / 送审字符数');
    expect(text).not.toMatch(/PRIVATE_|Clouds \[1\]/);
    expect(text).toContain('maxRepairs=2');
    expect(JSON.stringify(rs.diagnostic)).not.toMatch(/PRIVATE_|CANON ENGINE CONTEXT/);
    host.reload();
    expect(diagnosticReport(engine.campaign()!.recoveryState)).toBe(text);
    expect(engine.lastReport).toBeNull();
  });

  it('records every invalid field, even after the eighth schema error and beyond 200 characters', async () => {
    const { engine, model } = await setup();
    const time = { day: -1, minute: -33 };
    const bad = { lo: time, hi: time };
    model.draft('Late.');
    model.on('evaluate', null, { scene_end: { ...bad, precision: 'minute' }, time_evidence: Array.from({ length: 10 }, () => ({ kind: 'now', quote: 'Late', at: bad, minutes: null })) });
    expect(await engine.runOperation('normal')).toBe(false);
    const rs = engine.campaign()!.recoveryState;
    expect(rs.diagnostic?.step).toBe('evaluate');
    const attempts = rs.diagnostic!.steps.filter(s => s.step === 'evaluate');
    expect(attempts.map(s => s.result)).toEqual(['retry', 'retry', 'failed']);
    for (const item of attempts) expect(item.reason).toContain('/time_evidence/9/at/hi/minute');
    expect(diagnosticReport(rs)).toContain('invalid_model_json');
  });

  it('keeps a long report without including raw private drafts or unrelated settings', async () => {
    const { engine, model } = await setup(true);
    const problems = Array.from({ length: 65 }, (_, i) => ({ code: 'contradiction', quote: 'Mist', detail: 'test '.repeat(50) + 'problem-' + i }));
    model.draft('Mist PRIVATE_DRAFT', 'Mist 2', 'Mist 3');
    model.on('evaluate', null, { decision: 'repair', violations: problems });
    expect(await engine.runOperation('normal')).toBe(false);
    const report = diagnosticReport(engine.campaign()!.recoveryState);
    expect(report.length).toBeGreaterThan(12000);
    expect(report).toContain('problem-64');
    expect(report).not.toContain('PRIVATE_DRAFT');
    expect(engine.lastReport).toContain('PRIVATE_DRAFT');
  });

  it('names failures before the first review and clears them after a successful retry', async () => {
    const { engine, model } = await setup();
    model.draft(async () => { throw new Error('offline https://local.invalid/?key=PRIVATE_KEY Authorization: Bearer PRIVATE_AUTH'); });
    expect(await engine.runOperation('normal')).toBe(false);
    const rs = engine.campaign()!.recoveryState;
    expect(rs.diagnostic).toMatchObject({ phase: 'generating', step: 'draft', kind: 'provider_failure' });
    expect(diagnosticReport(rs)).not.toMatch(/PRIVATE_|local\.invalid/);
    expect(JSON.stringify(rs)).not.toMatch(/PRIVATE_KEY|PRIVATE_AUTH/);
    model.draft('The rain stops.');
    await engine.retry();
    expect(engine.campaign()!.recoveryState.status).toBe('ok');
    expect(engine.campaign()!.recoveryState.diagnostic).toBeUndefined();
  });

  it('reports a failed save separately from a failed generation', async () => {
    const { engine, host, model } = await setup();
    host.publishHook = async () => { host.failNextSaves = 2; };
    model.draft('A gull flies past.');
    expect(await engine.runOperation('normal')).toBe(false);
    const rs = engine.campaign()!.recoveryState;
    expect(rs.status).toBe('unsaved');
    expect(rs.diagnostic).toMatchObject({ phase: 'committing', step: 'save' });
    expect(diagnosticReport(rs)).toContain('请先重试保存');
    expect(host.chat.at(-1)?.text).toBe('A gull flies past.');
  });

  it('captures a standalone chat rebuild and its failed provider step', async () => {
    const { engine, model } = await setup();
    model.failTask.extract_user = 1;
    await expect(engine.reconcile('edit')).rejects.toThrow();
    expect(engine.campaign()!.recoveryState.diagnostic).toMatchObject({ op: 'rebuild', step: 'extract_user' });
    expect(turnLog(model)).toBeUndefined();
  });

  it('keeps simultaneous turns and a later chat separate', async () => {
    const a = await setup();
    const b = await setup();
    for (const [x, mark] of [[a, 'firstincident'], [b, 'secondincident']] as const) {
      x.model.rules.unshift({ task: 'discover', raw: JSON.stringify({ references: [], claims: [], [mark]: true }), once: true, respond: () => ({}) });
      x.model.draft('Mist 1', 'Mist 2', 'Mist 3');
      x.model.on('evaluate', null, { decision: 'repair', violations: [{ code: 'contradiction', quote: 'Mist', detail: 'unclear' }] });
    }
    expect(await Promise.all([a.engine.runOperation('normal'), b.engine.runOperation('normal')])).toEqual([false, false]);
    const first = diagnosticReport(a.engine.campaign()!.recoveryState);
    const second = diagnosticReport(b.engine.campaign()!.recoveryState);
    expect(first).toContain('firstincident');
    expect(first).not.toContain('secondincident');
    expect(second).toContain('secondincident');
    expect(second).not.toContain('firstincident');
  });

  it('exports saved and legacy incidents without guessing missing steps or mixing in another chat', () => {
    const txt = diagnosticReport({ status: 'error', reason: 'network down', details: 'old report' });
    expect(txt).toMatch(/未记录[^]*network down[^]*old report/);
    expect(diagnosticReport({ status: 'conflict', messageIndex: 0, quote: 'A', reason: 'conflict' })).toContain('#0');
    try {
      setLang('en');
      expect(diagnosticReport({ status: 'error', reason: 'load failed' }, 'initialize')).toMatch(/Stopped at.*Initialize extension/);
    } finally { setLang('zh'); }
  });

  it('redacts credential-like data but preserves useful field paths and error codes', () => {
    const raw = 'HTTP 401 /scene_end/lo/minute\n"apiKey":"PRIVATE_KEY"\nCookie: name=PRIVATE_COOKIE\nAuthorization: Bearer PRIVATE_HEADER\naccess_token=PRIVATE_TOKEN\nhttps://demo.invalid/?key=PRIVATE_URL\nC:\\Users\\PRIVATE_NAME\\file';
    const text = redactDiagnostic(raw);
    expect(text).not.toContain('PRIVATE');
    expect(text).toContain('HTTP 401 /scene_end/lo/minute');
  });
});
