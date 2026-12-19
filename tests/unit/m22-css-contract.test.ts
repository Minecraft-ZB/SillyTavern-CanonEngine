import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { transform } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { ROOT } from './helpers';

const STYLE_PATH = join(ROOT, 'style.css');
const TASK_PRESET_UI_PATH = join(ROOT, 'src', 'hosts', 'sillytavern', 'task-preset-ui.ts');

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function checkBalancedBraces(css: string): { depth: number; minDepth: number } {
  const clean = stripCssComments(css);
  let depth = 0;
  let minDepth = 0;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth < minDepth) minDepth = depth;
    }
  }
  return { depth, minDepth };
}

describe('M22 CSS contract (zero-hex, #ce-task-preset, .canon-preset-row & #ce-recall)', () => {
  const css = readFileSync(STYLE_PATH, 'utf8');
  const lines = css.split(/\r?\n/);
  const m18StartIdx = lines.findIndex((l) => l.includes('M18 Living World'));
  const m22StartIdx = lines.findIndex((l) => l.includes('M22 Task Pre-Prompt'));
  const m18ToEof = m18StartIdx >= 0 ? lines.slice(m18StartIdx).join('\n') : '';
  const m22Section = m22StartIdx >= 0 ? lines.slice(m22StartIdx).join('\n') : '';

  it('registers #ce-task-preset in the top palette, focus-visible, and touch-action selectors', () => {
    const topBlock = lines.slice(0, 20).join('\n');
    expect(topBlock).toMatch(/:where\([^{]*#ce-vector-recall,\s*#ce-task-preset\)\s*\{/);
    expect(topBlock).toMatch(
      /:is\([^{]*#ce-vector-recall,\s*#ce-task-preset\)\s*:is\(button,summary,select,input,textarea,\[tabindex\]\):focus-visible\s*\{/,
    );
    expect(topBlock).toMatch(
      /:is\([^{]*#ce-vector-recall,\s*#ce-task-preset\)\s*:is\(button,summary,select\)\s*\{[^}]*touch-action\s*:\s*manipulation/,
    );
  });

  it('includes all required M22 selectors in the appended M22 section', () => {
    expect(m22StartIdx, 'missing M22 section header in style.css').toBeGreaterThan(m18StartIdx);

    const requiredSelectors = [
      // Settings compact row
      '.canon-preset-row',
      '.canon-preset-row.is-on',
      '.canon-preset-label',
      '[data-tp-summary]',
      '.canon-preset-btn',
      // Dialog shell & hidden invariant
      'dialog#ce-task-preset',
      '#ce-task-preset::backdrop',
      '#ce-task-preset[open]',
      '#ce-task-preset [hidden]',
      // Header
      '.tp-header',
      '.tp-head',
      '.tp-title',
      '.tp-close',
      // Body & toggle card
      '.tp-main',
      '.tp-card',
      '.tp-master-card',
      '.tp-toggle',
      '.tp-subtext',
      '.tp-sub',
      // Scope card
      '.tp-scope-card',
      '.tp-scope-options',
      '.tp-scope-opt',
      '.tp-groups',
      '.tp-group-item',
      '.tp-safety-badge',
      // Import card & entry filter preview
      '.tp-import-card',
      '#tp-source-badge',
      '#tp-import-preview',
      '#tp-import-summary',
      '.tp-entry-list',
      '.tp-entry-row',
      '.tp-entry-row.is-risky',
      '.tp-risk-badge',
      '.tp-role-pill',
      '.tp-role-badge',
      '.tp-disabled-pill',
      '.tp-disabled-badge',
      // Editor card
      '.tp-editor-card',
      '#tp-char-count',
      '.is-warn',
      '.is-over',
      '#tp-text',
      '#tp-error[role="alert"]',
      '.ce-field-invalid',
      // 2-step inline reset
      '.tp-danger',
      '#tp-clear-confirm',
      '#tp-clear-confirm[role="alertdialog"]',
      // Footer & buttons
      '.tp-footer',
      '.tp-foot',
      '#tp-status',
      '.tp-btn',
      '.tp-primary',
      // #ce-recall Any-Profile additions
      '#ce-recall [data-connection-hint]',
      '#ce-recall [data-missing="true"]',
    ];

    for (const selector of requiredSelectors) {
      expect(m22Section, `missing selector "${selector}" in M22 CSS section`).toContain(selector);
    }

    expect(m22Section).toMatch(/#ce-task-preset\s+\[hidden\]\s*\{\s*display\s*:\s*none\s*!important\s*;?\s*\}/);
  });

  it('covers every primary UI hook emitted by src/hosts/sillytavern/task-preset-ui.ts', () => {
    const uiSrc = readFileSync(TASK_PRESET_UI_PATH, 'utf8');
    const uiHooks = [
      'tp-header',
      'tp-close',
      'tp-main',
      'tp-card',
      'tp-master-card',
      'tp-toggle',
      'tp-subtext',
      'tp-scope-card',
      'tp-safety-badge',
      'tp-scope-options',
      'tp-scope-opt',
      'tp-groups',
      'tp-group-item',
      'tp-import-card',
      'tp-source-badge',
      'tp-import-preview',
      'tp-import-summary',
      'tp-entry-list',
      'tp-entry-row',
      'is-risky',
      'tp-risk-badge',
      'tp-role-pill',
      'tp-disabled-pill',
      'tp-editor-card',
      'tp-char-count',
      'tp-error',
      'tp-confirm',
      'tp-btn',
      'tp-primary',
      'tp-danger',
      'tp-footer',
      'tp-status',
    ];
    for (const hook of uiHooks) {
      expect(uiSrc, `expected task-preset-ui.ts to emit "${hook}"`).toContain(hook);
      expect(m22Section, `expected M22 CSS to style "${hook}"`).toContain(`.${hook}`);
    }
  });

  it('contains ZERO #hex literals from M18 Living World to EOF and ZERO rgb()/rgba() in M22', () => {
    expect(m18StartIdx, 'missing M18 Living World marker').toBeGreaterThan(0);
    expect(m22StartIdx, 'missing M22 marker').toBeGreaterThan(m18StartIdx);

    const m18NoComments = stripCssComments(m18ToEof);
    const m18Hex = m18NoComments.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    expect(m18Hex, `hardcoded #hex found in M18..EOF: ${m18Hex.join(', ')}`).toEqual([]);

    const m22NoComments = stripCssComments(m22Section);
    const m22Hex = m22NoComments.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    expect(m22Hex, `hardcoded #hex found in M22 section: ${m22Hex.join(', ')}`).toEqual([]);

    const m22Rgb = m22NoComments.match(/\brgba?\s*\(/gi) ?? [];
    expect(m22Rgb, `rgb()/rgba() literal found in M22 section: ${m22Rgb.join(', ')}`).toEqual([]);

    expect(m22NoComments).toContain('color-mix(in srgb,');
    expect(m22NoComments).toContain('var(--ce-');
  });

  it('defines M22 responsive breakpoints, >=44px mobile tap targets, and 16px mobile input font-size', () => {
    expect(m22Section).toMatch(/@media\s*\(\s*max-width\s*:\s*600px\s*\)/);
    expect(m22Section).toMatch(/@media\s*\(\s*max-width\s*:\s*520px\s*\)/);
    expect(m22Section).toMatch(/@media\s*\(\s*max-width\s*:\s*450px\s*\)/);
    expect(m22Section).toMatch(/@media\s*\(\s*max-height\s*:\s*450px\s*\)/);
    expect(m22Section).toContain('min-height: 44px');
    expect(m22Section).toContain('font-size: 16px');
  });

  it('has balanced CSS braces and passes esbuild CSS syntax validation', async () => {
    const fullBraces = checkBalancedBraces(css);
    expect(fullBraces.minDepth, 'unmatched closing brace in style.css').toBeGreaterThanOrEqual(0);
    expect(fullBraces.depth, 'unclosed brace in style.css').toBe(0);

    const m22Braces = checkBalancedBraces(m22Section);
    expect(m22Braces.minDepth, 'unmatched closing brace in M22 section').toBeGreaterThanOrEqual(0);
    expect(m22Braces.depth, 'unclosed brace in M22 section').toBe(0);

    const m22Res = await transform(m22Section, { loader: 'css' });
    expect(m22Res.warnings, `esbuild CSS warnings in M22 section: ${JSON.stringify(m22Res.warnings)}`).toEqual([]);
    expect(m22Res.code.length).toBeGreaterThan(0);

    const fullRes = await transform(css, { loader: 'css' });
    expect(fullRes.code.length).toBeGreaterThan(0);
  });
});
