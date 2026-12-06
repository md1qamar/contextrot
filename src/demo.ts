import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { auditRepository } from './audit/engine.js';
import { generateCompactionAnchor } from './compiler/anchor.js';
import { compileHarnessTargets } from './compiler/sync.js';
import { runPruneProbes } from './probe/pruner.js';
import { fixRepositoryContext } from './repair/fixer.js';
import {
  formatAnchorText,
  formatAuditText,
  formatCompileText,
  formatFixText,
  formatLocksText,
  formatPruneText,
} from './reporters/formatters.js';

function createDemoRepo(tempDir: string): void {
  const write = (rel: string, content: string) => {
    const abs = path.join(tempDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  };

  write('pnpm-lock.yaml', "lockfileVersion: '9.0'\n");
  write(
    'package.json',
    JSON.stringify(
      {
        name: 'acme-agent-api',
        version: '1.0.0',
        type: 'module',
        scripts: {
          typecheck: 'tsc --noEmit',
          build: 'tsc',
          test: 'vitest run',
          lint: 'eslint src',
        },
        devDependencies: {
          vitest: '^3.0.0',
          typescript: '^5.8.0',
        },
      },
      null,
      2
    )
  );
  write(
    'tsconfig.json',
    JSON.stringify({ compilerOptions: { target: 'ES2022', strict: false } }, null, 2)
  );
  write('.env.example', 'DATABASE_URL=postgres://localhost/acme\nJWT_SECRET=demo-secret\n');
  write(
    'src/auth/session.ts',
    [
      'export interface AuthSession { userId: string; }',
      'export function verifyUserSession(token: string): AuthSession {',
      '  const secret = process.env.JWT_SECRET;',
      '  if (!secret || !token) throw new Error("unauthorized");',
      '  return { userId: "usr_1" };',
      '}',
    ].join('\n')
  );
  write(
    'src/routes/users.ts',
    'export function listUsers(): string[] { return ["alice", "bob"]; }\n'
  );

  write(
    'AGENTS.md',
    [
      '# Engineering Guidelines',
      '',
      '## Commands & Files',
      '- Use `npm install` and run `npm run test:unit` before every commit.',
      '- Session validation lives in `src/legacy/session.ts` via `verifyOldSession`.',
      '- Required environment variable: `LEGACY_AUTH_SALT` in `.env.example`.',
      '- Never use `as any` in TypeScript code.',
      '- Never use `console.log` in production handlers.',
      '- Always run tests before committing.',
      '- Never edit `.env` files directly.',
      '- Keep domain modules pure and dependency-injected.',
      '- Keep domain modules pure and dependency-injected.',
      '',
    ].join('\n')
  );

  write(
    'CLAUDE.md',
    [
      '# Claude Instructions',
      '- Use `yarn test` with `jest` for unit testing.',
      '- Prefer single quotes across TypeScript files.',
      '',
    ].join('\n')
  );

  write(
    '.cursor/rules/legacy-payments.mdc',
    [
      '---',
      'description: Payment billing rules',
      'globs: src/payments/**/*.ts',
      'alwaysApply: false',
      '---',
      '- Always validate invoice totals before charging.',
      '',
    ].join('\n')
  );
}

/**
 * Runs a complete self-contained demo in a temporary directory and prints verified workflow stages.
 */
export function runDemo(useColor = true): string {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'contextrot-demo-'));
  try {
    createDemoRepo(tempDir);

    const out: string[] = [];
    out.push('=== 1. Auditing Rotted AGENTS.md + CLAUDE.md + .cursor/rules ===');
    const beforeAudit = auditRepository(tempDir);
    out.push(formatAuditText(beforeAudit, useColor));

    out.push('');
    out.push('=== 2. Deterministic Lock Economics (D < N * p * C) ===');
    out.push(formatLocksText(beforeAudit.lockAnalyses, useColor));

    out.push('');
    out.push('=== 3. Turn-2 Stale-Scar Prune Probes ===');
    const pruneReport = runPruneProbes(tempDir);
    out.push(formatPruneText(pruneReport, useColor));

    out.push('');
    out.push('=== 4. Deterministic Auto-Repair (`contextrot fix --write`) ===');
    const fixReport = fixRepositoryContext(tempDir, { write: true });
    out.push(formatFixText(fixReport, useColor));

    out.push('');
    out.push('=== 5. Synchronizing Cross-Harness Targets (`contextrot compile --write`) ===');
    const compileReport = compileHarnessTargets(tempDir, { write: true });
    out.push(formatCompileText(compileReport, useColor));

    out.push('');
    out.push('=== 6. Post-Compaction Anchor Card (<260 tokens) ===');
    const anchor = generateCompactionAnchor(tempDir, { maxTokens: 260 });
    out.push(formatAnchorText(anchor, false));

    return out.join('\n');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}
