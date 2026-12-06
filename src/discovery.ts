import fs from 'node:fs';
import path from 'node:path';
import type { HarnessType } from './types.js';
import { toPosix } from './utils.js';

export const IGNORED_WALK_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'dist-test',
  'build',
  'coverage',
  '.next',
  '.nuxt',
  '.turbo',
  '.venv',
  'venv',
  '__pycache__',
  'target',
  '.contextrot',
]);

export interface DiscoveredContextFile {
  absPath: string;
  relPath: string;
  harness: HarnessType;
  alwaysLoaded: boolean;
  scopeDir: string;
}

/**
 * Classifies a repo-relative POSIX path as a supported agent context file, or null if unrelated.
 */
export function classifyContextFile(relPosix: string): Omit<DiscoveredContextFile, 'absPath' | 'relPath'> | null {
  const lower = relPosix.toLowerCase();
  const base = path.posix.basename(lower);
  const dir = path.posix.dirname(relPosix);
  const scopeDir = dir === '.' ? '' : dir;

  if (base === 'agents.md' || base === 'agents.override.md') {
    return {
      harness: 'agents',
      alwaysLoaded: scopeDir === '',
      scopeDir,
    };
  }

  if (base === 'claude.md' || base === 'claude.local.md') {
    const isRootOrDotClaude = scopeDir === '' || lower === '.claude/claude.md';
    return {
      harness: 'claude',
      alwaysLoaded: isRootOrDotClaude,
      scopeDir: lower === '.claude/claude.md' ? '' : scopeDir,
    };
  }

  if (lower.startsWith('.claude/rules/') && lower.endsWith('.md')) {
    return {
      harness: 'claude',
      alwaysLoaded: false,
      scopeDir: '',
    };
  }

  if (base === 'gemini.md') {
    const isRootOrDotGemini = scopeDir === '' || lower === '.gemini/gemini.md';
    return {
      harness: 'gemini',
      alwaysLoaded: isRootOrDotGemini,
      scopeDir: lower === '.gemini/gemini.md' ? '' : scopeDir,
    };
  }

  if (lower === '.cursorrules') {
    return {
      harness: 'cursor',
      alwaysLoaded: true,
      scopeDir: '',
    };
  }

  if (lower.startsWith('.cursor/rules/') && (lower.endsWith('.mdc') || lower.endsWith('.md'))) {
    return {
      harness: 'cursor',
      alwaysLoaded: false,
      scopeDir: '',
    };
  }

  if (lower === '.github/copilot-instructions.md') {
    return {
      harness: 'copilot',
      alwaysLoaded: true,
      scopeDir: '',
    };
  }

  if (lower.startsWith('.github/instructions/') && lower.endsWith('.instructions.md')) {
    return {
      harness: 'copilot',
      alwaysLoaded: false,
      scopeDir: '',
    };
  }

  if (lower === '.windsurfrules' || (lower.startsWith('.windsurf/rules/') && lower.endsWith('.md'))) {
    return {
      harness: 'windsurf',
      alwaysLoaded: lower === '.windsurfrules',
      scopeDir: '',
    };
  }

  if (base === 'conventions.md' && scopeDir === '') {
    return {
      harness: 'conventions',
      alwaysLoaded: true,
      scopeDir: '',
    };
  }

  if (lower.startsWith('.agents/rules/') && lower.endsWith('.md')) {
    return {
      harness: 'agents',
      alwaysLoaded: false,
      scopeDir: '',
    };
  }

  return null;
}

/**
 * Walks the repository and returns all discovered AI coding agent instruction files.
 */
export function discoverContextFiles(rootDir: string): DiscoveredContextFile[] {
  const absRoot = path.resolve(rootDir);
  const discovered: DiscoveredContextFile[] = [];

  function walk(currentDir: string): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (IGNORED_WALK_DIRS.has(entry.name)) continue;
        walk(path.join(currentDir, entry.name));
        continue;
      }
      if (!entry.isFile()) continue;
      const absPath = path.join(currentDir, entry.name);
      const relPath = toPosix(path.relative(absRoot, absPath));
      const info = classifyContextFile(relPath);
      if (info) {
        discovered.push({
          absPath,
          relPath,
          ...info,
        });
      }
    }
  }

  walk(absRoot);
  discovered.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return discovered;
}
