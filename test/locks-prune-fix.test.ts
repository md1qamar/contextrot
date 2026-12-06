import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { auditRepository } from '../src/audit/engine.js';
import { runPruneProbes } from '../src/probe/pruner.js';
import { fixRepositoryContext } from '../src/repair/fixer.js';

function withTempRepo(files: Record<string, string>, fn: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contextrot-locks-'));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const abs = path.join(dir, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content, 'utf8');
    }
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('analyzeDeterministicLocks calculates D < N * p * C crossover and detects missing vs enforced locks', () => {
  withTempRepo(
    {
      'package.json': JSON.stringify({ name: 'lock-test', scripts: { test: 'node --test' } }),
      'tsconfig.json': JSON.stringify({ compilerOptions: { strict: false } }),
      'AGENTS.md': [
        '# Rules',
        '- Never use `as any` in TypeScript code.',
        '- Never use `console.log` in production files.',
        '- Never edit `.env` files directly.',
        '- Keep domain boundaries clean and explicit.',
      ].join('\n'),
    },
    (dir) => {
      const report = auditRepository(dir, { proseMissRate: 0.0987, sessionHorizon: 25 });
      const anyRule = report.lockAnalyses.find((l) => l.ruleKey === 'no-explicit-any');
      assert.ok(anyRule);
      assert.equal(anyRule.status, 'unenforced-prose');
      assert.equal(anyRule.economics?.priority, 'LOCK_NOW');
      assert.equal(anyRule.economics?.crossoverSessionsN, 2);

      const envRule = report.lockAnalyses.find((l) => l.ruleKey === 'protected-files-guard');
      assert.ok(envRule);
      assert.equal(envRule.status, 'unenforced-prose');
      assert.equal(envRule.recommendedLockTarget, '.claude/settings.json');

      const subj = report.lockAnalyses.find((l) => l.status === 'subjective-prose');
      assert.ok(subj);
      assert.equal(subj.economics?.priority, 'PROSE_OK');
    }
  );
});

test('runPruneProbes classifies directives into KEEP, UPDATE_TARGET, LOCKED_REDUNDANT, and STALE_SCAR', () => {
  withTempRepo(
    {
      'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
      'package.json': JSON.stringify({ name: 'prune-test', scripts: { test: 'vitest run' } }),
      'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true } }),
      'eslint.config.mjs': "export default [{ rules: { '@typescript-eslint/no-explicit-any': 'error' } }];",
      'src/real/module.ts': 'export const ok = true;\n',
      'AGENTS.md': [
        '# Rules',
        '- Run `npm test` before commit.',
        '- Check `src/dead/deleted.ts` for config.',
        '- Never use `as any` in TypeScript.',
        '- Prefer small single-purpose functions.',
      ].join('\n'),
    },
    (dir) => {
      const prune = runPruneProbes(dir);
      assert.equal(prune.counts.UPDATE_TARGET, 1);
      assert.equal(prune.counts.STALE_SCAR, 1);
      assert.equal(prune.counts.LOCKED_REDUNDANT, 1);
      assert.equal(prune.counts.KEEP, 1);
      assert.ok(prune.reclaimableTokens > 0);
    }
  );
});

test('fixRepositoryContext repairs moved paths, PM mismatch, and duplicate bullets cleanly', () => {
  withTempRepo(
    {
      'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
      'package.json': JSON.stringify({ name: 'fix-test', scripts: { test: 'vitest run', build: 'tsc' } }),
      'src/core/engine.ts': 'export function runEngine(): void {}\n',
      'AGENTS.md': [
        '# Rules',
        '- Run `npm test` and check `src/old/engine.ts` regularly.',
        '- Keep module boundaries clean and deterministic.',
        '- Keep module boundaries clean and deterministic.',
      ].join('\n'),
    },
    (dir) => {
      const dry = fixRepositoryContext(dir, { write: false });
      assert.equal(dry.applied, false);
      assert.ok(dry.actions.length >= 3);

      const applied = fixRepositoryContext(dir, { write: true });
      assert.equal(applied.applied, true);
      assert.ok(applied.afterReport.rotScore < applied.beforeReport.rotScore);

      const updated = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
      assert.ok(updated.includes('pnpm test'));
      assert.ok(updated.includes('src/core/engine.ts'));
      assert.equal(updated.match(/Keep module boundaries clean and deterministic\./g)?.length, 1);
    }
  );
});
