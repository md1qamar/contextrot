import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { auditRepository } from '../src/audit/engine.js';

function setupRepo(files: Record<string, string>, fn: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contextrot-audit-'));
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

test('auditRepository marks a fully grounded repository as FRESH with 0 findings', () => {
  setupRepo(
    {
      'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
      'package.json': JSON.stringify({
        name: 'clean-app',
        scripts: { typecheck: 'tsc --noEmit', test: 'vitest run' },
        devDependencies: { vitest: '^3.0.0' },
      }),
      'tsconfig.json': JSON.stringify({
        compilerOptions: { strict: true, noUnusedLocals: true, noUnusedParameters: true },
      }),
      'eslint.config.mjs': "export default [{ rules: { '@typescript-eslint/no-explicit-any': 'error', 'no-console': 'error' } }];",
      '.husky/pre-commit': 'pnpm run typecheck && pnpm test\n',
      '.env.example': 'DATABASE_URL=postgres://localhost/app\n',
      'src/auth/session.ts': [
        'export class SessionManager {',
        '  verifyToken(token: string): boolean { return Boolean(token && process.env.DATABASE_URL); }',
        '}',
        'export function createSession(): string { return "ok"; }',
      ].join('\n'),
      'AGENTS.md': [
        '# Engineering Guide',
        '- Run `pnpm run typecheck` and `pnpm test` before committing.',
        '- Session logic lives in `src/auth/session.ts` via `createSession` and `SessionManager.verifyToken`.',
        '- Configure `DATABASE_URL` in `.env.example` for database access.',
        '- Never use `as any` in TypeScript modules.',
        '- Never use `console.log` in production code.',
      ].join('\n'),
      '.cursor/rules/ts.mdc': [
        '---',
        'globs: src/**/*.ts',
        'alwaysApply: false',
        '---',
        '- Keep TypeScript exports strongly typed.',
      ].join('\n'),
    },
    (dir) => {
      const report = auditRepository(dir);
      assert.equal(report.verdict, 'FRESH');
      assert.equal(report.rotScore, 0);
      assert.equal(report.healthScore, 100);
      assert.equal(report.findings.length, 0);
    }
  );
});

test('auditRepository detects broken paths, missing scripts, PM drift, stale AST/Python symbols, dead globs, and conflicts', () => {
  setupRepo(
    {
      'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
      'package.json': JSON.stringify({
        name: 'rotted-app',
        scripts: { build: 'tsc', test: 'vitest run' },
        devDependencies: { vitest: '^3.0.0' },
      }),
      '.env.example': 'API_KEY_PUBLIC=demo\n',
      'src/auth/session.ts': 'export function verifyUserSession(): boolean { return true; }\n',
      'py/worker.py': 'def process_job():\n    return True\n',
      'AGENTS.md': [
        '# Agent Rules',
        '- Use `npm install` and run `npm run test:unit` before pushing.',
        '- Edit `src/old/session.ts` and call `verifyOldSession` or `missing_py_fn`.',
        '- Set env variable `OLD_DB_SECRET` before running.',
        '- Note: prose `read/write` ratios are not file paths, and migrated from `src/legacy/migrated.ts`.',
        '- Always use `vitest` and single quotes.',
      ].join('\n'),
      'CLAUDE.md': [
        '# Claude Rules',
        '- Always use `jest` and double quotes.',
      ].join('\n'),
      '.cursor/rules/dead.mdc': [
        '---',
        'globs: src/nonexistent/**/*.tsx',
        'alwaysApply: false',
        '---',
        '- React rule.',
      ].join('\n'),
    },
    (dir) => {
      const report = auditRepository(dir);
      const ruleIds = new Set(report.findings.map((f) => f.ruleId));

      assert.ok(ruleIds.has('CR-PM-001'), 'expected package manager mismatch');
      assert.ok(ruleIds.has('CR-CMD-001'), 'expected missing script');
      assert.ok(ruleIds.has('CR-PATH-001'), 'expected moved/missing path');
      assert.ok(ruleIds.has('CR-SYM-001'), 'expected stale AST symbol');
      assert.ok(ruleIds.has('CR-ENV-001'), 'expected stale env var');
      assert.ok(ruleIds.has('CR-GLOB-001'), 'expected dead glob');
      assert.ok(ruleIds.has('CR-CONFLICT-001'), 'expected cross-harness conflict');

      // Ensure prose ratios and migration history notes were NOT false-flagged.
      assert.equal(
        report.findings.some((f) => f.evidence.includes('read/write') || f.evidence.includes('migrated.ts')),
        false
      );
      assert.equal(report.verdict, 'ROTTED');
    }
  );
});

test('auditRepository enforces per-file and oversized code-block budgets', () => {
  const bigCode = Array.from({ length: 42 }, (_, i) => `echo "line ${i}"`).join('\n');
  const fillerBullets = Array.from({ length: 140 }, (_, i) => `- Guideline rule number ${i} about clean modular domain design.`).join('\n');

  setupRepo(
    {
      'package.json': JSON.stringify({ name: 'bloated', scripts: { test: 'node --test' } }),
      'AGENTS.md': `# Huge Guide\n\n\`\`\`bash\n${bigCode}\n\`\`\`\n\n${fillerBullets}\n`,
    },
    (dir) => {
      const report = auditRepository(dir, { perFileBudgetTokens: 800 });
      const ruleIds = new Set(report.findings.map((f) => f.ruleId));
      assert.ok(ruleIds.has('CR-BUDGET-001'));
      assert.ok(ruleIds.has('CR-BUDGET-002'));
      assert.ok(report.budget.overBudgetFiles.includes('AGENTS.md'));
    }
  );
});
