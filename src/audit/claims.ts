import path from 'node:path';
import type {
  AstSymbolEntry,
  AuditFinding,
  AuditOptions,
  CodebaseIndex,
  ContextDocument,
  CrossHarnessConflict,
  NodePackageManager,
} from '../types.js';
import { levenshtein, matchGlob, toPosix } from '../utils.js';

const PATH_EXTENSIONS = new Set([
  '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs',
  '.py', '.md', '.mdx', '.json', '.jsonc', '.yml', '.yaml', '.toml',
  '.sql', '.sh', '.ps1', '.css', '.scss', '.html', '.svg', '.txt',
  '.env', '.prisma', '.go', '.rs', '.lock',
]);

const KNOWN_PATH_ROOTS = [
  'src/', 'app/', 'apps/', 'packages/', 'package/', 'libs/', 'lib/',
  'test/', 'tests/', '__tests__/', 'spec/', 'scripts/', 'docs/', 'doc/',
  'config/', '.github/', '.claude/', '.cursor/', '.agents/', '.husky/',
  'server/', 'client/', 'web/', 'api/', 'shared/', 'core/', 'utils/',
];

const EXACT_ROOT_FILENAMES = new Set([
  'package.json',
  'tsconfig.json',
  'tsconfig.test.json',
  'pyproject.toml',
  'Cargo.toml',
  'Makefile',
  'Dockerfile',
  '.env.example',
  'biome.json',
]);

const NEGATIVE_OR_HISTORICAL_RE =
  /\b(never\s+create|do\s+not\s+create|don't\s+create|never\s+use|do\s+not\s+use|don't\s+use|avoid|deprecated|formerly|renamed\s+from|migrated\s+from|replaced\s+|instead\s+of|removed|deleted|old\s+path|old\s+symbol)\b/i;

const SYMBOL_STOPWORDS = new Set([
  'README', 'JSON', 'HTML', 'CSS', 'YAML', 'TOML', 'SQL', 'HTTP', 'HTTPS',
  'REST', 'GraphQL', 'TypeScript', 'JavaScript', 'Python', 'NodeJS', 'React',
  'Docker', 'GitHub', 'GitLab', 'Claude', 'Cursor', 'Gemini', 'Codex',
  'Antigravity', 'OpenAI', 'Anthropic', 'SARIF', 'POSIX', 'WCAG', 'ASCII',
  'CLI', 'API', 'URL', 'UUID', 'JWT', 'DOM', 'AST', 'SSE', 'MCP',
  'Bash', 'Read', 'Write', 'Edit', 'MultiEdit', 'Glob', 'Grep', 'WebFetch',
  'PreToolUse', 'PostToolUse', 'SessionStart', 'PreCompact', 'UserPromptSubmit',
  'Vitest', 'Jest', 'Pytest', 'Playwright', 'ESLint', 'Prettier', 'Biome',
  'TypeError', 'Error', 'Promise', 'Record', 'Partial', 'Required', 'Omit', 'Pick',
]);

const COMMON_DOT_NAMES = new Set([
  'process.env', 'import.meta', 'console.log', 'console.error', 'console.warn',
  'node.js', 'next.js', 'vue.js', 'react.js', 'express.js', 'zod.object',
  'fs.readFileSync', 'path.join', 'os.environ', 'os.getenv', 'git.diff',
  'object.keys', 'json.parse', 'json.stringify', 'npm.run',
]);

const ENV_ALLOWLIST = new Set([
  'NODE_ENV', 'PATH', 'HOME', 'USER', 'SHELL', 'TERM', 'PWD', 'LANG', 'TZ',
  'CI', 'GITHUB_ACTIONS', 'GITHUB_TOKEN', 'FORCE_COLOR', 'NO_COLOR',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'DEBUG', 'LOG_LEVEL', 'PORT', 'HOST',
  'LOCK_NOW', 'PROSE_OK', 'KEEP', 'UPDATE_TARGET', 'LOCKED_REDUNDANT', 'STALE_SCAR',
]);

const PM_BUILTINS: Record<NodePackageManager, Set<string>> = {
  npm: new Set([
    'install', 'i', 'ci', 'add', 'remove', 'rm', 'uninstall', 'update', 'up',
    'init', 'create', 'exec', 'run', 'test', 'start', 'stop', 'restart',
    'publish', 'pack', 'audit', 'outdated', 'ls', 'list', 'why', 'explain',
    'cache', 'config', 'version', 'help', 'doctor', 'whoami', 'login', 'logout',
  ]),
  pnpm: new Set([
    'install', 'i', 'add', 'remove', 'rm', 'update', 'up', 'init', 'create',
    'exec', 'dlx', 'run', 'test', 'start', 'publish', 'pack', 'audit',
    'outdated', 'ls', 'list', 'why', 'store', 'env', 'fetch', 'prune',
    'recursive', 'r', 'approve-builds', 'help',
  ]),
  yarn: new Set([
    'install', 'add', 'remove', 'up', 'upgrade', 'init', 'create', 'dlx',
    'exec', 'run', 'test', 'start', 'publish', 'pack', 'audit', 'outdated',
    'list', 'why', 'cache', 'config', 'workspaces', 'version', 'help',
  ]),
  bun: new Set([
    'install', 'i', 'add', 'remove', 'rm', 'update', 'init', 'create',
    'x', 'run', 'test', 'build', 'dev', 'start', 'publish', 'pm', 'link',
    'unlink', 'upgrade', 'help',
  ]),
};

function looksLikeRepoPath(span: string): boolean {
  if (!span || span.length > 140) return false;
  if (/\s/.test(span)) return false;
  if (/^https?:\/\//i.test(span) || /^mailto:/i.test(span)) return false;
  if (/[*?{}<>|]/.test(span)) return false;
  if (span.startsWith('@') || span.startsWith('--') || span.startsWith('-')) return false;
  if (span.startsWith('/dev/') || span.startsWith('/tmp/') || span.startsWith('/usr/') || span.startsWith('~/')) return false;
  if (/^[a-z]+\/[a-z]+$/i.test(span) && !span.startsWith('src/') && !span.startsWith('lib/') && !span.startsWith('app/')) {
    // Avoid prose alternatives like `read/write`, `true/false`, `push/PR`.
    return false;
  }

  const clean = span.split('#')[0].split('?')[0].replace(/:\d+(?::\d+)?$/, '');
  if (!clean) return false;
  if (EXACT_ROOT_FILENAMES.has(clean)) return true;
  if (clean.startsWith('./') || clean.startsWith('../')) return true;
  const lower = clean.toLowerCase();
  if (KNOWN_PATH_ROOTS.some((root) => lower.startsWith(root))) return true;
  if (clean.includes('/')) {
    const ext = path.posix.extname(lower);
    if (PATH_EXTENSIONS.has(ext)) return true;
  }
  return false;
}

function resolveCandidatePaths(doc: ContextDocument, rawTarget: string): string[] {
  const clean = rawTarget.split('#')[0].split('?')[0].replace(/:\d+(?::\d+)?$/, '').replace(/\/+$/, '');
  const candidates: string[] = [];
  if (doc.scopeDir) {
    candidates.push(toPosix(path.posix.normalize(path.posix.join(doc.scopeDir, clean))));
  }
  const docDir = path.posix.dirname(doc.relPath);
  if (docDir !== '.' && docDir !== doc.scopeDir) {
    candidates.push(toPosix(path.posix.normalize(path.posix.join(docDir, clean))));
  }
  candidates.push(toPosix(path.posix.normalize(clean)));
  return [...new Set(candidates)].filter((c) => c !== '.' && !c.startsWith('..'));
}

function pathExistsInIndex(index: CodebaseIndex, candidates: string[]): boolean {
  for (const cand of candidates) {
    if (index.fileSet.has(cand) || index.dirSet.has(cand)) return true;
  }
  return false;
}

function findBestPathReplacement(
  missingTarget: string,
  index: CodebaseIndex
): { suggestion: string; exactUniqueMove: boolean } | null {
  const clean = toPosix(missingTarget.split('#')[0].split('?')[0].replace(/:\d+(?::\d+)?$/, '').replace(/\/+$/, ''));
  const base = path.posix.basename(clean);
  const exactMatches = index.basenameMap.get(base);
  if (exactMatches && exactMatches.length === 1) {
    return { suggestion: exactMatches[0], exactUniqueMove: true };
  }
  if (exactMatches && exactMatches.length > 1) {
    // Pick the one with smallest Levenshtein path distance.
    let best = exactMatches[0];
    let bestDist = levenshtein(clean, best);
    for (const m of exactMatches.slice(1)) {
      const d = levenshtein(clean, m);
      if (d < bestDist) {
        best = m;
        bestDist = d;
      }
    }
    return { suggestion: best, exactUniqueMove: false };
  }

  let bestCandidate: string | null = null;
  let bestScore = Infinity;
  const maxDist = Math.max(3, Math.floor(clean.length * 0.35));
  for (const f of index.files) {
    const d = levenshtein(clean, f);
    if (d <= maxDist && d < bestScore) {
      bestScore = d;
      bestCandidate = f;
    }
  }
  for (const dPath of index.dirs) {
    const d = levenshtein(clean, dPath);
    if (d <= maxDist && d < bestScore) {
      bestScore = d;
      bestCandidate = dPath;
    }
  }
  return bestCandidate ? { suggestion: bestCandidate, exactUniqueMove: false } : null;
}

function findClosestScript(scriptName: string, index: CodebaseIndex): string | null {
  let best: string | null = null;
  let bestDist = Infinity;
  for (const key of index.allScripts.keys()) {
    const d = levenshtein(scriptName, key);
    if (d <= Math.max(3, Math.floor(scriptName.length * 0.5)) && d < bestDist) {
      best = key;
      bestDist = d;
    }
  }
  return best;
}

function findClosestSymbol(symName: string, index: CodebaseIndex): AstSymbolEntry | null {
  let best: AstSymbolEntry | null = null;
  let bestDist = Infinity;
  const maxDist = Math.max(3, Math.floor(symName.length * 0.4));
  for (const entry of index.symbols) {
    const target = symName.includes('.') && entry.qualifiedName ? entry.qualifiedName : entry.name;
    const d = levenshtein(symName, target);
    if (d <= maxDist && d < bestDist) {
      best = entry;
      bestDist = d;
    }
  }
  return best;
}

interface ExtractedCommandInvocation {
  pm?: NodePackageManager;
  script?: string;
  makeTarget?: string;
  rawCommand: string;
  line: number;
  col: number;
}

function extractCommandsFromText(text: string, baseLine: number): ExtractedCommandInvocation[] {
  const out: ExtractedCommandInvocation[] = [];
  const lines = text.split('\n');

  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i];
    const lineNum = baseLine + i;

    // Match npm/pnpm/yarn/bun commands
    const pmRegex = /\b(npm|pnpm|yarn|bun)\s+(run\s+)?([A-Za-z0-9:._-]+)(?:\s+([A-Za-z0-9:._-]+))?/g;
    let m: RegExpExecArray | null;
    while ((m = pmRegex.exec(lineText)) !== null) {
      const pm = m[1] as NodePackageManager;
      const hasRun = Boolean(m[2]);
      const arg1 = m[3];
      if (!arg1 || arg1.startsWith('-')) continue;

      if (hasRun) {
        out.push({
          pm,
          script: arg1,
          rawCommand: `${pm} run ${arg1}`,
          line: lineNum,
          col: m.index + 1,
        });
      } else if (arg1 === 'test' || arg1 === 't') {
        out.push({
          pm,
          script: 'test',
          rawCommand: `${pm} ${arg1}`,
          line: lineNum,
          col: m.index + 1,
        });
      } else if (!PM_BUILTINS[pm].has(arg1)) {
        // e.g. `pnpm typecheck` or `yarn lint`
        out.push({
          pm,
          script: arg1,
          rawCommand: `${pm} ${arg1}`,
          line: lineNum,
          col: m.index + 1,
        });
      } else {
        out.push({
          pm,
          rawCommand: `${pm} ${arg1}`,
          line: lineNum,
          col: m.index + 1,
        });
      }
    }

    // Match `make <target>`
    const makeRegex = /\bmake\s+([A-Za-z0-9_.-]+)/g;
    while ((m = makeRegex.exec(lineText)) !== null) {
      const target = m[1];
      if (target && !target.startsWith('-')) {
        out.push({
          makeTarget: target,
          rawCommand: `make ${target}`,
          line: lineNum,
          col: m.index + 1,
        });
      }
    }
  }

  return out;
}

function isUnambiguousSymbolCandidate(span: string, contextLine: string): boolean {
  if (!span || span.length < 4 || span.length > 64) return false;
  if (/[\s/\\:*?{}()[\]<>='"`,;$@]/.test(span)) return false;
  if (SYMBOL_STOPWORDS.has(span)) return false;
  if (COMMON_DOT_NAMES.has(span.toLowerCase())) return false;
  if (/^[A-Z0-9_]+$/.test(span)) return false; // screaming snake handled by env check

  // Qualified method reference like `AuthService.verify`
  if (/^[A-Z][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]{1,}$/.test(span)) {
    const ext = path.posix.extname(span).toLowerCase();
    return !PATH_EXTENSIONS.has(ext);
  }

  if (span.includes('.')) return false;

  // CamelCase function/hook identifier like `createUserService`, `useAuthSession`
  const isCamelCase = /^[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*$/.test(span);
  // PascalCase symbol like `AuthMiddleware`, `UserRepository` (must have >=2 humps or code-ref context)
  const isMultiHumpPascal = /^[A-Z][a-z0-9]+[A-Z][A-Za-z0-9]*$/.test(span);
  if (!isCamelCase && !isMultiHumpPascal) return false;

  // Require code-reference context so architecture brand words aren't misread as AST symbols.
  if (
    /\b(function|class|interface|type|method|hook|helper|handler|service|middleware|export|import|call|invoke|from|in)\b/i.test(
      contextLine
    ) ||
    isCamelCase
  ) {
    return true;
  }
  return false;
}

function detectCrossHarnessConflicts(docs: ContextDocument[]): {
  conflicts: CrossHarnessConflict[];
  findings: AuditFinding[];
} {
  type ClaimRecord = { file: string; line: number; value: string; rawLine: string };
  const topics = new Map<string, ClaimRecord[]>();

  const recordTopic = (topic: string, claim: ClaimRecord) => {
    const list = topics.get(topic) || [];
    // Avoid recording identical value twice from the same file.
    if (!list.some((c) => c.file === claim.file && c.value === claim.value)) {
      list.push(claim);
      topics.set(topic, list);
    }
  };

  for (const doc of docs) {
    const lines = doc.rawContent.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const lineNum = i + 1;
      const lower = line.toLowerCase();

      // Skip negative lines for positive preference extraction.
      const isNegative = /\b(never|do not|don't|avoid)\b/i.test(line);

      if (!isNegative) {
        if (/\bpnpm\s+(?:install|run|test|build|lint|exec|dlx)\b|\buse\s+pnpm\b/i.test(lower)) {
          recordTopic('package-manager', { file: doc.relPath, line: lineNum, value: 'pnpm', rawLine: line.trim() });
        } else if (/\byarn\s+(?:install|run|test|build|lint|add)\b|\buse\s+yarn\b/i.test(lower)) {
          recordTopic('package-manager', { file: doc.relPath, line: lineNum, value: 'yarn', rawLine: line.trim() });
        } else if (/\bbun\s+(?:install|run|test|build|add|x)\b|\buse\s+bun\b/i.test(lower)) {
          recordTopic('package-manager', { file: doc.relPath, line: lineNum, value: 'bun', rawLine: line.trim() });
        } else if (/\bnpm\s+(?:install|ci|run|test|build)\b|\buse\s+npm\b/i.test(lower)) {
          recordTopic('package-manager', { file: doc.relPath, line: lineNum, value: 'npm', rawLine: line.trim() });
        }

        if (/\bvitest\b/i.test(lower)) {
          recordTopic('test-runner', { file: doc.relPath, line: lineNum, value: 'vitest', rawLine: line.trim() });
        } else if (/\bjest\b/i.test(lower)) {
          recordTopic('test-runner', { file: doc.relPath, line: lineNum, value: 'jest', rawLine: line.trim() });
        } else if (/\bnode\s+--test\b/i.test(lower)) {
          recordTopic('test-runner', { file: doc.relPath, line: lineNum, value: 'node --test', rawLine: line.trim() });
        } else if (/\bpytest\b/i.test(lower)) {
          recordTopic('test-runner', { file: doc.relPath, line: lineNum, value: 'pytest', rawLine: line.trim() });
        }

        if (/\bsingle quotes\b/i.test(lower)) {
          recordTopic('quote-style', { file: doc.relPath, line: lineNum, value: 'single-quotes', rawLine: line.trim() });
        } else if (/\bdouble quotes\b/i.test(lower)) {
          recordTopic('quote-style', { file: doc.relPath, line: lineNum, value: 'double-quotes', rawLine: line.trim() });
        }

        if (/\btabs\b/i.test(lower) && /\bindent/i.test(lower)) {
          recordTopic('indentation', { file: doc.relPath, line: lineNum, value: 'tabs', rawLine: line.trim() });
        } else if (/\b2\s+spaces\b/i.test(lower)) {
          recordTopic('indentation', { file: doc.relPath, line: lineNum, value: '2-spaces', rawLine: line.trim() });
        } else if (/\b4\s+spaces\b/i.test(lower)) {
          recordTopic('indentation', { file: doc.relPath, line: lineNum, value: '4-spaces', rawLine: line.trim() });
        }

        if (/\bno semicolons\b|\bomit semicolons\b/i.test(lower)) {
          recordTopic('semicolons', { file: doc.relPath, line: lineNum, value: 'no-semicolons', rawLine: line.trim() });
        } else if (/\balways(?:\s+use)?\s+semicolons\b|\brequire semicolons\b/i.test(lower)) {
          recordTopic('semicolons', { file: doc.relPath, line: lineNum, value: 'semicolons', rawLine: line.trim() });
        }
      } else {
        if (/\b(?:never|do not|don't|avoid)\s+(?:use\s+)?semicolons\b/i.test(lower)) {
          recordTopic('semicolons', { file: doc.relPath, line: lineNum, value: 'no-semicolons', rawLine: line.trim() });
        }
        if (/\b(?:never|do not|don't|avoid)\s+(?:use\s+)?`?any`?\b/i.test(lower)) {
          recordTopic('ts-any', { file: doc.relPath, line: lineNum, value: 'ban-any', rawLine: line.trim() });
        }
      }

      if (/\b(?:allow|okay to use|can use)\s+`?any`?\b/i.test(lower)) {
        recordTopic('ts-any', { file: doc.relPath, line: lineNum, value: 'allow-any', rawLine: line.trim() });
      }
    }
  }

  const conflicts: CrossHarnessConflict[] = [];
  const findings: AuditFinding[] = [];

  for (const [topic, claims] of topics.entries()) {
    const distinctValues = [...new Set(claims.map((c) => c.value))];
    if (distinctValues.length <= 1) continue;

    const summary = claims.map((c) => `${c.file}:${c.line} (${c.value})`).join(' vs ');
    const severity = topic === 'package-manager' || topic === 'test-runner' ? 'high' : 'medium';
    const message = `Cross-harness conflict on "${topic}": ${summary}.`;
    const suggestion = `Standardize "${topic}" in a canonical AGENTS.md and run \`contextrot compile --write\` to synchronize all agent harnesses.`;

    conflicts.push({
      topic,
      severity,
      claims,
      message,
      suggestion,
    });

    const target = claims[1];
    findings.push({
      ruleId: 'CR-CONFLICT-001',
      category: 'conflict',
      severity,
      file: target.file,
      line: target.line,
      col: 1,
      message,
      evidence: target.rawLine,
      suggestion,
    });
  }

  return { conflicts, findings };
}

/**
 * Runs all codebase-grounding, budget, glob, duplicate, and cross-harness conflict checks.
 */
export function auditGroundedClaims(
  docs: ContextDocument[],
  index: CodebaseIndex,
  options: AuditOptions = {}
): { findings: AuditFinding[]; conflicts: CrossHarnessConflict[] } {
  const perFileBudget = options.perFileBudgetTokens ?? 1500;
  const totalBudget = options.totalBudgetTokens ?? 3500;
  const verifySymbols = options.verifySymbols !== false;
  const verifyEnv = options.verifyEnv !== false;

  const findings: AuditFinding[] = [];
  const primaryPm = index.detectedPackageManagers.length === 1 ? index.detectedPackageManagers[0] : null;
  const depNames = new Set<string>();
  for (const pkg of index.packageManifests) {
    for (const d of pkg.dependencies) depNames.add(d);
    for (const d of pkg.devDependencies) depNames.add(d);
  }

  // Track global duplicates across always-loaded files.
  const globalDirectiveFirstSeen = new Map<string, { file: string; line: number; raw: string }>();

  for (const doc of docs) {
    const seenPathsInLine = new Set<string>();

    // 1. Check markdown links for broken local targets.
    for (const link of doc.links) {
      if (/^(https?:\/\/|mailto:|#|data:|vscode:\/\/)/i.test(link.target)) continue;
      const candidates = resolveCandidatePaths(doc, link.target);
      if (!pathExistsInIndex(index, candidates)) {
        const best = findBestPathReplacement(link.target, index);
        findings.push({
          ruleId: 'CR-PATH-001',
          category: 'path',
          severity: 'high',
          file: doc.relPath,
          line: link.line,
          col: link.col,
          message: `Broken markdown link target "${link.target}" does not exist in the repository.`,
          evidence: `[${link.label}](${link.target})`,
          suggestion: best ? `Did you mean "${best.suggestion}"?` : 'Remove stale reference or update to the current path.',
          autoFixable: Boolean(best?.exactUniqueMove),
          fixReplacement: best?.exactUniqueMove
            ? { from: link.target, to: best.suggestion, kind: 'path' }
            : undefined,
        });
      }
      seenPathsInLine.add(`${link.line}:${link.target}`);
    }

    // 2. Check inline spans for paths, commands, AST symbols, and env vars.
    for (const span of doc.inlineSpans) {
      const proseOnlyLine = span.contextLine.replace(/`[^`]*`/g, ' ');
      const isNegativeContext = NEGATIVE_OR_HISTORICAL_RE.test(proseOnlyLine);

      // 2a. Path claims
      if (looksLikeRepoPath(span.text) && !seenPathsInLine.has(`${span.line}:${span.text}`)) {
        if (!isNegativeContext) {
          const candidates = resolveCandidatePaths(doc, span.text);
          if (!pathExistsInIndex(index, candidates)) {
            const best = findBestPathReplacement(span.text, index);
            findings.push({
              ruleId: 'CR-PATH-001',
              category: 'path',
              severity: 'high',
              file: doc.relPath,
              line: span.line,
              col: span.col,
              message: `Stale path reference \`${span.text}\` does not exist in the repository.`,
              evidence: span.contextLine.trim(),
              suggestion: best ? `Replace with \`${best.suggestion}\`.` : 'Update or remove stale path.',
              autoFixable: Boolean(best?.exactUniqueMove),
              fixReplacement: best?.exactUniqueMove
                ? { from: span.text, to: best.suggestion, kind: 'path' }
                : undefined,
            });
          }
        }
      }

      // 2b. Inline commands
      const inlineCmds = extractCommandsFromText(span.text, span.line);
      for (const cmd of inlineCmds) {
        if (cmd.pm && primaryPm && cmd.pm !== primaryPm && !isNegativeContext) {
          findings.push({
            ruleId: 'CR-PM-001',
            category: 'package-manager',
            severity: 'medium',
            file: doc.relPath,
            line: cmd.line,
            col: span.col,
            message: `Package manager mismatch: instruction uses "${cmd.pm}" (${cmd.rawCommand}) but repo lockfile indicates "${primaryPm}".`,
            evidence: span.contextLine.trim(),
            suggestion: `Use "${primaryPm}" instead of "${cmd.pm}".`,
            autoFixable: true,
            fixReplacement: {
              from: cmd.rawCommand,
              to: cmd.rawCommand.replace(new RegExp(`^${cmd.pm}\\b`), primaryPm),
              kind: 'pm',
            },
          });
        }
        if (cmd.script && index.packageManifests.length > 0 && !index.allScripts.has(cmd.script) && !isNegativeContext) {
          const closest = findClosestScript(cmd.script, index);
          findings.push({
            ruleId: 'CR-CMD-001',
            category: 'command',
            severity: 'high',
            file: doc.relPath,
            line: cmd.line,
            col: span.col,
            message: `Stale script command \`${cmd.rawCommand}\`: script "${cmd.script}" is not defined in any package.json.`,
            evidence: span.contextLine.trim(),
            suggestion: closest
              ? `Did you mean "${cmd.pm || primaryPm || 'npm'} run ${closest}"?`
              : 'Update command to match package.json scripts.',
          });
        }
        if (cmd.makeTarget && index.makeTargets.size > 0 && !index.makeTargets.has(cmd.makeTarget) && !isNegativeContext) {
          findings.push({
            ruleId: 'CR-CMD-001',
            category: 'command',
            severity: 'high',
            file: doc.relPath,
            line: cmd.line,
            col: span.col,
            message: `Stale Makefile target \`${cmd.rawCommand}\`: target "${cmd.makeTarget}" does not exist in Makefile.`,
            evidence: span.contextLine.trim(),
            suggestion: 'Update Makefile target name or add the missing target.',
          });
        }
      }

      // 2c. Code symbols verified against TypeScript AST / Python parser
      if (
        verifySymbols &&
        index.symbols.length > 0 &&
        !isNegativeContext &&
        !looksLikeRepoPath(span.text) &&
        isUnambiguousSymbolCandidate(span.text, span.contextLine)
      ) {
        if (!index.symbolMap.has(span.text) && !depNames.has(span.text)) {
          const closest = findClosestSymbol(span.text, index);
          findings.push({
            ruleId: 'CR-SYM-001',
            category: 'symbol',
            severity: closest ? 'high' : 'medium',
            file: doc.relPath,
            line: span.line,
            col: span.col,
            message: `Unresolved AST symbol \`${span.text}\` was not found in repository TypeScript/JS/Python definitions.`,
            evidence: span.contextLine.trim(),
            suggestion: closest
              ? `Closest live symbol is \`${closest.qualifiedName || closest.name}\` in ${closest.relPath}:${closest.line}.`
              : 'Verify whether this symbol was renamed or deleted.',
          });
        }
      }

      // 2d. Environment variables verified against .env.example and AST env reads
      if (
        verifyEnv &&
        index.envVars.size > 0 &&
        !isNegativeContext &&
        /^[A-Z][A-Z0-9]*_[A-Z0-9_]+$/.test(span.text) &&
        !ENV_ALLOWLIST.has(span.text) &&
        /\b(env|\.env|environment|variable|secret|token|key|url|export|set|configure)\b/i.test(span.contextLine)
      ) {
        if (!index.envVars.has(span.text)) {
          findings.push({
            ruleId: 'CR-ENV-001',
            category: 'env',
            severity: 'medium',
            file: doc.relPath,
            line: span.line,
            col: span.col,
            message: `Env variable \`${span.text}\` is not declared in .env.example or referenced in source code.`,
            evidence: span.contextLine.trim(),
            suggestion: 'Remove obsolete env var docs or add it to .env.example.',
          });
        }
      }
    }

    // 3. Check fenced shell code blocks for stale commands and package manager drift.
    for (const block of doc.codeBlocks) {
      if (['bash', 'sh', 'zsh', 'shell', 'powershell', 'ps1', 'pwsh', ''].includes(block.lang)) {
        const blockCmds = extractCommandsFromText(block.content, block.startLine + 1);
        for (const cmd of blockCmds) {
          if (cmd.pm && primaryPm && cmd.pm !== primaryPm) {
            findings.push({
              ruleId: 'CR-PM-001',
              category: 'package-manager',
              severity: 'medium',
              file: doc.relPath,
              line: cmd.line,
              col: cmd.col,
              message: `Package manager mismatch in code block: "${cmd.rawCommand}" conflicts with "${primaryPm}" lockfile.`,
              evidence: cmd.rawCommand,
              suggestion: `Replace "${cmd.pm}" with "${primaryPm}".`,
              autoFixable: true,
              fixReplacement: {
                from: cmd.rawCommand,
                to: cmd.rawCommand.replace(new RegExp(`^${cmd.pm}\\b`), primaryPm),
                kind: 'pm',
              },
            });
          }
          if (cmd.script && index.packageManifests.length > 0 && !index.allScripts.has(cmd.script)) {
            const closest = findClosestScript(cmd.script, index);
            findings.push({
              ruleId: 'CR-CMD-001',
              category: 'command',
              severity: 'high',
              file: doc.relPath,
              line: cmd.line,
              col: cmd.col,
              message: `Stale script command "${cmd.rawCommand}" in code block: "${cmd.script}" missing from package.json.`,
              evidence: cmd.rawCommand,
              suggestion: closest ? `Did you mean "${closest}"?` : 'Update code block script.',
            });
          }
          if (cmd.makeTarget && index.makeTargets.size > 0 && !index.makeTargets.has(cmd.makeTarget)) {
            findings.push({
              ruleId: 'CR-CMD-001',
              category: 'command',
              severity: 'high',
              file: doc.relPath,
              line: cmd.line,
              col: cmd.col,
              message: `Stale Makefile target "${cmd.rawCommand}" in code block.`,
              evidence: cmd.rawCommand,
              suggestion: 'Update Makefile target name.',
            });
          }
        }
      }

      if (block.lineCount > 35) {
        findings.push({
          ruleId: 'CR-BUDGET-002',
          category: 'budget',
          severity: 'medium',
          file: doc.relPath,
          line: block.startLine,
          col: 1,
          message: `Oversized ${block.lineCount}-line fenced code block bloats prompt context on every turn.`,
          evidence: `\`\`\`${block.lang} (${block.lineCount} lines)`,
          suggestion: 'Link to a live source file example instead of pasting >35 lines inline.',
        });
      }
    }

    // 4. Check frontmatter globs/paths/applyTo against real repo files.
    if (doc.frontmatter) {
      const patterns = [...doc.frontmatter.globs, ...doc.frontmatter.paths, ...doc.frontmatter.applyTo];
      for (const glob of patterns) {
        const matched = index.files.some((f) => matchGlob(glob, f)) || index.dirs.some((d) => matchGlob(glob, d));
        if (!matched) {
          findings.push({
            ruleId: 'CR-GLOB-001',
            category: 'glob',
            severity: 'high',
            file: doc.relPath,
            line: 1,
            col: 1,
            message: `Dead frontmatter glob "${glob}" matches 0 files in the repository (rule will never activate).`,
            evidence: `glob: ${glob}`,
            suggestion: 'Update glob pattern to match live repository files or delete this obsolete rule file.',
          });
        }
      }
    }

    // 5. Check token budget per always-loaded file.
    if (doc.alwaysLoaded && doc.estimatedTokens > perFileBudget) {
      const severity = doc.estimatedTokens > perFileBudget * 2 ? 'high' : 'medium';
      findings.push({
        ruleId: 'CR-BUDGET-001',
        category: 'budget',
        severity,
        file: doc.relPath,
        line: 1,
        col: 1,
        message: `Always-loaded context file consumes ~${doc.estimatedTokens} tokens (budget: ${perFileBudget}). Long prose degrades guardrail adherence.`,
        evidence: `${doc.lines} lines, ${doc.bytes} bytes (~${doc.estimatedTokens} tokens)`,
        suggestion: 'Offload detailed guides into path-scoped rules or run `contextrot prune` + `contextrot anchor`.',
      });
    }

    // 6. Check duplicate directives within the file or across always-loaded files.
    const seenInDoc = new Set<string>();
    for (const dir of doc.directives) {
      if (dir.normalized.length < 18) continue;
      if (seenInDoc.has(dir.normalized)) {
        findings.push({
          ruleId: 'CR-DUP-001',
          category: 'duplicate',
          severity: 'low',
          file: doc.relPath,
          line: dir.line,
          col: 1,
          message: `Duplicate directive repeated inside ${doc.relPath}.`,
          evidence: dir.text,
          suggestion: 'Remove duplicate bullet to save context tokens.',
          autoFixable: true,
          fixReplacement: { from: dir.text, to: '', kind: 'duplicate' },
        });
      } else {
        seenInDoc.add(dir.normalized);
      }

      if (doc.alwaysLoaded) {
        const prev = globalDirectiveFirstSeen.get(dir.normalized);
        if (prev && prev.file !== doc.relPath) {
          findings.push({
            ruleId: 'CR-DUP-001',
            category: 'duplicate',
            severity: 'info',
            file: doc.relPath,
            line: dir.line,
            col: 1,
            message: `Directive duplicates ${prev.file}:${prev.line} across always-loaded files.`,
            evidence: dir.text,
            suggestion: 'Maintain a single source of truth in AGENTS.md and compile harness targets with `contextrot compile`.',
          });
        } else if (!prev) {
          globalDirectiveFirstSeen.set(dir.normalized, {
            file: doc.relPath,
            line: dir.line,
            raw: dir.text,
          });
        }
      }
    }
  }

  // Check total always-loaded token budget.
  const alwaysLoadedDocs = docs.filter((d) => d.alwaysLoaded);
  const alwaysLoadedTokens = alwaysLoadedDocs.reduce((acc, d) => acc + d.estimatedTokens, 0);
  if (alwaysLoadedTokens > totalBudget && alwaysLoadedDocs.length > 0) {
    findings.push({
      ruleId: 'CR-BUDGET-001',
      category: 'budget',
      severity: 'high',
      file: alwaysLoadedDocs[0].relPath,
      line: 1,
      col: 1,
      message: `Combined always-loaded context across ${alwaysLoadedDocs.length} file(s) is ~${alwaysLoadedTokens} tokens (budget: ${totalBudget}).`,
      evidence: alwaysLoadedDocs.map((d) => `${d.relPath}:${d.estimatedTokens}t`).join(', '),
      suggestion: 'Consolidate overlapping files and enforce a <300-token post-compaction anchor via `contextrot anchor`.',
    });
  }

  // 7. Cross-harness contradiction checks.
  const { conflicts, findings: conflictFindings } = detectCrossHarnessConflicts(docs);
  findings.push(...conflictFindings);

  return { findings, conflicts };
}
