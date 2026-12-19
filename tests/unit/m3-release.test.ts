import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers';
import { ENGINE_RELEASE } from '../../src/core/runtime/types';

const read = (...parts: string[]) => readFileSync(join(ROOT, ...parts), 'utf8');

describe('1.102.x release metadata, docs, attribution, hygiene, and CI', () => {
  it('keeps package.json, package-lock.json, manifest.json, and ENGINE_RELEASE aligned at 1.102.0', () => {
    const pkg = JSON.parse(read('package.json'));
    const lock = JSON.parse(read('package-lock.json'));
    const manifest = JSON.parse(read('manifest.json'));
    expect(pkg.version).toBe('1.102.0');
    expect(lock.version).toBe('1.102.0');
    expect(lock.packages?.['']?.version).toBe('1.102.0');
    expect(manifest.version).toBe('1.102.0');
    expect(ENGINE_RELEASE).toBe('1.102.0');
  });

  it('preserves TaihouKai attribution without falsely stating the upstream stopped maintenance', () => {
    const manifest = JSON.parse(read('manifest.json'));
    const readme = read('README.md');
    expect(String(manifest.author)).toContain('TaihouKai');
    expect(readme).toContain('TaihouKai');
    const falseClaim = /停止维护|不再维护/;
    expect(String(manifest.author)).not.toMatch(falseClaim);
    expect(readme).not.toMatch(falseClaim);
  });

  it('documents all 7 canon_memory ce.* tables and --server build sync in README.md', () => {
    const readme = read('README.md');
    for (const table of [
      'ce.checkpoint_event',
      'ce.checkpoint_asset',
      'ce.world_atlas',
      'ce.sync_head',
      'ce.sync_part',
      'ce.atlas_job',
      'ce.atlas_draft',
    ]) {
      expect(readme).toContain(table);
    }
    expect(readme).toContain('--server');
  });

  it('keeps core story/side-line/edge runtime modules free of hardcoded game proper nouns', () => {
    // Encoded via Unicode escapes so the test file itself carries no game-specific literals.
    const banned = new RegExp([
      '\u9e23\u6f6e',
      '\u4eca\u5dde',
      '\u7400\u7483',
      '\u9ed1\u6d77\u5cb8',
      '\u9ece\u90a3\u6c50\u5854',
      '\u62c9\u6d77\u6d1b',
      '\u6f02\u6cca\u8005',
      '\u6b8b\u661f\u4f1a',
      '\u5c81\u4e3b',
      '\u9e23\u5f0f',
      '\u65e0\u5984\u8005',
      '\u661f\u70ac\u5b66\u9662',
      'wuthering\\s+waves',
      'solaris-3',
      'wuwa',
    ].join('|'), 'i');
    for (const file of [
      'src/core/runtime/story-class.ts',
      'src/core/runtime/side-lines.ts',
      'src/core/runtime/story-edges.ts',
    ]) {
      expect(read(file)).not.toMatch(banned);
    }
  });

  it('provides .github/workflows/ci.yml with all four quality gates and no secrets/publish steps', () => {
    const ciPath = join(ROOT, '.github', 'workflows', 'ci.yml');
    expect(existsSync(ciPath)).toBe(true);
    const ci = readFileSync(ciPath, 'utf8');
    expect(ci).toContain('npm ci');
    expect(ci).toContain('npm run check:boundary');
    expect(ci).toContain('npm run typecheck');
    expect(ci).toContain('npm test');
    expect(ci).toContain('npm run build');
    expect(ci).not.toMatch(/secrets\.|npm publish|gh release|git push/i);
  });

  it('escapes single quotes in the four updated UI escape helpers', () => {
    for (const file of [
      'src/core/ui/network.ts',
      'src/hosts/sillytavern/card-ui.ts',
      'src/hosts/sillytavern/player-identity-ui.ts',
      'src/hosts/sillytavern/guide.ts',
    ]) {
      expect(read(file)).toMatch(/replaceAll\(\s*"'"\s*,\s*'&#39;'\s*\)/);
    }
  });

  it('updates tests/e2e/play.mjs to seed localStorage instead of URL query credentials and refreshes COMPATIBILITY.md paths', () => {
    const play = read('tests/e2e/play.mjs');
    expect(play).toContain('addInitScript');
    expect(play).toContain('canon-play-settings');
    expect(play).not.toMatch(/\?base=|&key=/);

    const compat = read('COMPATIBILITY.md');
    expect(compat).toContain('1.89.0');
    expect(compat).toContain('src/hosts/sillytavern/st.ts');
    expect(compat).toContain('src/hosts/sillytavern/index.ts');
    expect(compat).not.toContain('src/adapters/st.ts');
    expect(compat).not.toContain('`src/index.ts`');
    expect(compat).toContain('Luker');
  });
});
