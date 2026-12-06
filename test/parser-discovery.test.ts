import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { classifyContextFile, discoverContextFiles } from '../src/discovery.js';
import { parseContextDocument, parseFrontmatter } from '../src/parser.js';
import { levenshtein, matchGlob } from '../src/utils.js';

function withTempDir(fn: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contextrot-test-'));
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('classifyContextFile recognizes all major AI harness instruction files', () => {
  assert.deepEqual(classifyContextFile('AGENTS.md'), {
    harness: 'agents',
    alwaysLoaded: true,
    scopeDir: '',
  });
  assert.deepEqual(classifyContextFile('packages/api/AGENTS.md'), {
    harness: 'agents',
    alwaysLoaded: false,
    scopeDir: 'packages/api',
  });
  assert.equal(classifyContextFile('.claude/CLAUDE.md')?.harness, 'claude');
  assert.equal(classifyContextFile('.claude/rules/testing.md')?.alwaysLoaded, false);
  assert.equal(classifyContextFile('GEMINI.md')?.harness, 'gemini');
  assert.equal(classifyContextFile('.cursor/rules/frontend.mdc')?.harness, 'cursor');
  assert.equal(classifyContextFile('.github/copilot-instructions.md')?.alwaysLoaded, true);
  assert.equal(classifyContextFile('.github/instructions/api.instructions.md')?.harness, 'copilot');
  assert.equal(classifyContextFile('.agents/rules/style.md')?.harness, 'agents');
  assert.equal(classifyContextFile('src/index.ts'), null);
});

test('parseFrontmatter extracts comma-separated globs, YAML arrays, applyTo, and booleans', () => {
  const md = [
    '---',
    'description: API rules',
    'globs: src/api/**/*.ts, src/shared/*.ts',
    'paths:',
    '  - "packages/core/*.ts"',
    'applyTo: ["**/*.tsx"]',
    'alwaysApply: false',
    '---',
    '# Heading',
    '- Rule one',
  ].join('\n');

  const res = parseFrontmatter(md);
  assert.ok(res.frontmatter);
  assert.equal(res.frontmatter.description, 'API rules');
  assert.deepEqual(res.frontmatter.globs, ['src/api/**/*.ts', 'src/shared/*.ts']);
  assert.deepEqual(res.frontmatter.paths, ['packages/core/*.ts']);
  assert.deepEqual(res.frontmatter.applyTo, ['**/*.tsx']);
  assert.equal(res.frontmatter.alwaysApply, false);
  assert.equal(res.bodyStartLine, 9);
});

test('parseContextDocument tracks accurate line numbers and skips fenced code block false positives', () => {
  withTempDir((dir) => {
    const file = path.join(dir, 'AGENTS.md');
    const content = [
      '---',
      'alwaysApply: true',
      '---',
      '# Project Rules',
      '',
      '```bash',
      '# This is a bash comment not a heading',
      '[not-a-link](src/missing-in-fence.ts)',
      'pnpm test',
      '```',
      '',
      'See [session handler](src/auth/session.ts) and call `verifySession`.',
      '- Never use `as any`.',
    ].join('\n');
    fs.writeFileSync(file, content, 'utf8');

    const docs = discoverContextFiles(dir);
    assert.equal(docs.length, 1);
    const parsed = parseContextDocument(docs[0]);

    assert.equal(parsed.headings.length, 1);
    assert.equal(parsed.headings[0].text, 'Project Rules');
    assert.equal(parsed.headings[0].line, 4);

    assert.equal(parsed.codeBlocks.length, 1);
    assert.equal(parsed.codeBlocks[0].lang, 'bash');
    assert.equal(parsed.codeBlocks[0].startLine, 6);

    assert.equal(parsed.links.length, 1);
    assert.equal(parsed.links[0].target, 'src/auth/session.ts');
    assert.equal(parsed.links[0].line, 12);

    assert.equal(parsed.inlineSpans.length, 2);
    assert.equal(parsed.inlineSpans[0].text, 'verifySession');
    assert.equal(parsed.directives.length, 1);
    assert.equal(parsed.directives[0].kind, 'prohibition');
  });
});

test('matchGlob and levenshtein handle nested brace patterns and distances accurately', () => {
  assert.equal(matchGlob('src/**/*.{ts,tsx}', 'src/ui/Button.tsx'), true);
  assert.equal(matchGlob('src/**/*.{ts,tsx}', 'src/ui/Button.css'), false);
  assert.equal(matchGlob('packages/api', 'packages/api/src/index.ts'), true);
  assert.equal(matchGlob('*.md', 'AGENTS.md'), true);
  assert.equal(matchGlob('*.md', 'docs/AGENTS.md'), false);
  assert.equal(levenshtein('session.ts', 'sessions.ts'), 1);
});
