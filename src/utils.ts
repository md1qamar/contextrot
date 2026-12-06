import type { Severity } from './types.js';

export const SEVERITY_ORDER: Record<Severity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
};

export const SEVERITY_PENALTY: Record<Severity, number> = {
  critical: 25,
  high: 14,
  medium: 6,
  low: 2,
  info: 0,
};

export function toPosix(inputPath: string): string {
  return inputPath.replace(/\\/g, '/').replace(/^\.\//, '');
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  const bytes = Buffer.byteLength(text, 'utf8');
  return Math.max(1, Math.ceil(bytes / 3.8));
}

export function compareSeverity(a: Severity, b: Severity): number {
  return SEVERITY_ORDER[b] - SEVERITY_ORDER[a];
}

export function meetsFailThreshold(severity: Severity, threshold: Severity | 'none'): boolean {
  if (threshold === 'none') return false;
  return SEVERITY_ORDER[severity] >= SEVERITY_ORDER[threshold];
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

/**
 * Expands simple brace expressions like `*.{ts,tsx}` into multiple globs.
 */
function expandBraces(pattern: string): string[] {
  const match = pattern.match(/\{([^{}]+)\}/);
  if (!match || match.index === undefined) return [pattern];
  const prefix = pattern.slice(0, match.index);
  const suffix = pattern.slice(match.index + match[0].length);
  const parts = match[1].split(',').map((p) => p.trim());
  const out: string[] = [];
  for (const part of parts) {
    out.push(...expandBraces(`${prefix}${part}${suffix}`));
  }
  return out;
}

/**
 * Compiles a single glob expression (without braces) into a RegExp over POSIX relative paths.
 */
function compileSingleGlob(glob: string): RegExp {
  const normalized = toPosix(glob.trim()).replace(/\/+$/, '');
  let regex = '^';
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i];
    if (ch === '*') {
      if (normalized[i + 1] === '*') {
        if (normalized[i + 2] === '/') {
          regex += '(?:.*/)?';
          i += 3;
          continue;
        }
        regex += '.*';
        i += 2;
        continue;
      }
      regex += '[^/]*';
      i += 1;
      continue;
    }
    if (ch === '?') {
      regex += '[^/]';
      i += 1;
      continue;
    }
    if ('\\^$.|+()[]{}'.includes(ch)) {
      regex += `\\${ch}`;
    } else {
      regex += ch;
    }
    i += 1;
  }
  // Allow directory globs like `src/api` to match files under them as well.
  regex += '(?:/.*)?$';
  return new RegExp(regex);
}

export function matchGlob(glob: string, relPath: string): boolean {
  const cleanRel = toPosix(relPath);
  const cleanGlob = glob.trim();
  if (!cleanGlob) return false;
  const expanded = expandBraces(cleanGlob);
  return expanded.some((pattern) => compileSingleGlob(pattern).test(cleanRel));
}

export function normalizeDirectiveText(text: string): string {
  return text
    .toLowerCase()
    .replace(/`([^`]+)`/g, '$1')
    .replace(/[^\w\s./:-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
