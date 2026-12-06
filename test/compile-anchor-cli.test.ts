import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { auditRepository } from '../src/audit/engine.js';
import { runCli } from '../src/cli.js';
import { generateCompactionAnchor } from '../src/compiler/anchor.js';
import { compileHarnessTargets } from '../src/compiler/sync.js';
import { formatAuditHtml, formatAuditSarif } from '../src/reporters/formatters.js';

function withTempRepo(files: Record<string, string>, fn: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contextrot-compile-'));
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

test('compileHarnessTargets compiles AGENTS.md across harnesses and tracks sync state', () => {
  withTempRepo(
    {
      'package.json': JSON.stringify({ name: 'sync-app', scripts: { test: 'node --test' } }),
      'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true } }),
      'src/index.ts': 'export const x = 1;\n',
      'AGENTS.md': [
        '# Shared Rules',
        '- Always verify types.',
        '<!-- target: claude -->',
        '- Claude-only hook reminder.',
        '<!-- /target -->',
      ].join('\n'),
    },
    (dir) => {
      const checkBefore = compileHarnessTargets(dir, { write: false });
      assert.equal(checkBefore.allInSync, false);

      const written = compileHarnessTargets(dir, { write: true });
      assert.equal(written.allInSync, true);
      assert.ok(fs.existsSync(path.join(dir, 'CLAUDE.md')));
      assert.ok(fs.existsSync(path.join(dir, 'GEMINI.md')));
      assert.ok(fs.existsSync(path.join(dir, '.cursor/rules/project.mdc')));
      assert.ok(fs.existsSync(path.join(dir, '.github/copilot-instructions.md')));

      const claudeContent = fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8');
      const geminiContent = fs.readFileSync(path.join(dir, 'GEMINI.md'), 'utf8');
      const cursorContent = fs.readFileSync(path.join(dir, '.cursor/rules/project.mdc'), 'utf8');

      assert.ok(claudeContent.includes('Claude-only hook reminder.'));
      assert.equal(geminiContent.includes('Claude-only hook reminder.'), false);
      assert.ok(cursorContent.includes('globs: **/*.{ts,tsx,js,jsx}'));
    }
  );
});

test('generateCompactionAnchor enforces token budget and emits SessionStart/PreCompact hook JSON', () => {
  withTempRepo(
    {
      'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
      'package.json': JSON.stringify({
        name: 'anchor-app',
        scripts: { typecheck: 'tsc --noEmit', test: 'vitest run' },
      }),
      'AGENTS.md': [
        '# Rules',
        '- Never edit `.env` directly.',
        '- Always keep database migrations backward-compatible.',
        '- Always validate external webhook signatures.',
        '- Never commit build artifacts.',
        '- Check `src/missing/stale.ts` before migrating.',
      ].join('\n'),
    },
    (dir) => {
      const anchor = generateCompactionAnchor(dir, { maxTokens: 160 });
      assert.ok(anchor.estimatedTokens <= 160);
      assert.ok(anchor.markdown.includes('<contextrot-anchor>'));
      assert.ok(anchor.markdown.includes('pnpm run typecheck'));
      assert.equal(anchor.markdown.includes('src/missing/stale.ts'), false);
      assert.ok(anchor.claudeHookConfig.hooks.SessionStart.length === 1);
      assert.ok(anchor.claudeHookConfig.hooks.PreCompact.length === 1);
    }
  );
});

test('SARIF 2.1.0 and HTML formatters emit valid output and CLI runs end-to-end', () => {
  withTempRepo(
    {
      'package.json': JSON.stringify({ name: 'sarif-app', scripts: { test: 'node --test' } }),
      'AGENTS.md': '- Check `src/missing-file.ts` before starting.\n',
    },
    (dir) => {
      const report = auditRepository(dir);
      const sarif = JSON.parse(formatAuditSarif(report));
      assert.equal(sarif.version, '2.1.0');
      assert.equal(sarif.runs[0].tool.driver.name, 'contextrot');
      assert.ok(sarif.runs[0].results.length >= 1);

      const html = formatAuditHtml(report);
      assert.ok(html.includes('<!DOCTYPE html>'));
      assert.ok(html.includes('contextrot Audit Report'));

      // CLI exit codes
      assert.equal(runCli(['audit', dir, '--fail-on', 'high', '--no-color']), 1);
      assert.equal(runCli(['audit', dir, '--fail-on', 'none', '--no-color']), 0);
      assert.equal(runCli(['demo', '--no-color']), 0);
      assert.equal(runCli(['unknown-cmd']), 2);
    }
  );
});
