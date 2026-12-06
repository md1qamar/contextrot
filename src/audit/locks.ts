import type {
  AuditFinding,
  AuditOptions,
  CodebaseIndex,
  ContextDocument,
  LockRuleAnalysis,
} from '../types.js';

interface LockMatcherSpec {
  ruleKey: string;
  categoryLabel: string;
  pattern: RegExp;
  implementationCostD: number;
  perViolationCostC: number;
  evaluateLocks: (directive: string, index: CodebaseIndex) => {
    status: LockRuleAnalysis['status'];
    existingLocks: string[];
    recommendedLockTarget: string;
    recommendedSnippet: string;
  };
}

const LOCK_SPECS: LockMatcherSpec[] = [
  {
    ruleKey: 'no-explicit-any',
    categoryLabel: 'TypeScript `any` Prohibition',
    pattern: /\b(?:never|do not|don't|avoid|ban|forbid|no)\s+(?:use\s+)?(?:explicit\s+)?`?(?:as\s+)?any`?\b/i,
    implementationCostD: 2,
    perViolationCostC: 12,
    evaluateLocks: (_directive, index) => {
      const locks: string[] = [];
      if (index.enforcement.tsStrict) locks.push('tsconfig.json (strict: true)');
      else if (index.enforcement.tsNoImplicitAny) locks.push('tsconfig.json (noImplicitAny: true)');
      if (index.enforcement.eslintRules.has('no-explicit-any')) {
        locks.push('eslint (@typescript-eslint/no-explicit-any)');
      }
      if (index.enforcement.biomeRules.has('noExplicitAny')) locks.push('biome.json (noExplicitAny)');

      const hasFullLock =
        index.enforcement.eslintRules.has('no-explicit-any') ||
        index.enforcement.biomeRules.has('noExplicitAny');
      const status = hasFullLock ? 'locked' : locks.length > 0 ? 'partial' : 'unenforced-prose';
      return {
        status,
        existingLocks: locks,
        recommendedLockTarget: 'eslint.config.mjs / tsconfig.json',
        recommendedSnippet: `'@typescript-eslint/no-explicit-any': 'error'`,
      };
    },
  },
  {
    ruleKey: 'no-console',
    categoryLabel: 'Console Logging Guard',
    pattern: /\b(?:never|do not|don't|avoid|remove|no)\s+(?:leave\s+|use\s+)?`?console\.(?:log|debug)`?\b/i,
    implementationCostD: 2,
    perViolationCostC: 8,
    evaluateLocks: (_directive, index) => {
      const locks: string[] = [];
      if (index.enforcement.eslintRules.has('no-console')) locks.push('eslint (no-console)');
      if (index.enforcement.biomeRules.has('noConsole')) locks.push('biome.json (noConsole)');
      return {
        status: locks.length > 0 ? 'locked' : 'unenforced-prose',
        existingLocks: locks,
        recommendedLockTarget: 'eslint.config.mjs',
        recommendedSnippet: `'no-console': ['error', { allow: ['warn', 'error'] }]`,
      };
    },
  },
  {
    ruleKey: 'no-unused-code',
    categoryLabel: 'Unused Imports & Locals',
    pattern: /\b(?:no|never\s+leave|remove|disallow)\s+unused\s+(?:imports|variables|locals|parameters)\b/i,
    implementationCostD: 2,
    perViolationCostC: 6,
    evaluateLocks: (_directive, index) => {
      const locks: string[] = [];
      if (index.enforcement.tsNoUnusedLocals) locks.push('tsconfig.json (noUnusedLocals: true)');
      if (index.enforcement.tsNoUnusedParameters) locks.push('tsconfig.json (noUnusedParameters: true)');
      if (index.enforcement.eslintRules.has('no-unused-vars')) locks.push('eslint (no-unused-vars)');
      if (index.enforcement.biomeRules.has('noUnusedVariables') || index.enforcement.biomeRules.has('noUnusedImports')) {
        locks.push('biome.json (noUnusedVariables/Imports)');
      }
      return {
        status: locks.length > 0 ? 'locked' : 'unenforced-prose',
        existingLocks: locks,
        recommendedLockTarget: 'tsconfig.json',
        recommendedSnippet: `"noUnusedLocals": true, "noUnusedParameters": true`,
      };
    },
  },
  {
    ruleKey: 'formatting-style',
    categoryLabel: 'Code Formatting Style',
    pattern: /\b(?:single quotes|double quotes|no semicolons|always(?: use)? semicolons|2 spaces|4 spaces|use tabs)\b/i,
    implementationCostD: 3,
    perViolationCostC: 10,
    evaluateLocks: (_directive, index) => {
      const locks: string[] = [];
      if (index.enforcement.hasPrettier) locks.push('.prettierrc');
      if (index.enforcement.hasBiome) locks.push('biome.json (formatter)');
      if (index.enforcement.eslintRules.has('quotes') || index.enforcement.eslintRules.has('semi')) {
        locks.push('eslint (formatting rules)');
      }
      return {
        status: locks.length > 0 ? 'locked' : 'unenforced-prose',
        existingLocks: locks,
        recommendedLockTarget: '.prettierrc.json',
        recommendedSnippet: `{ "singleQuote": true, "semi": true, "tabWidth": 2 }`,
      };
    },
  },
  {
    ruleKey: 'pre-commit-verify',
    categoryLabel: 'Pre-Commit Verification Gate',
    pattern: /\b(?:always|must|before\s+(?:committing|pushing|opening\s+a?\s*pr))\s+(?:run|pass|verify)\s+(?:all\s+)?(?:tests|lint|typecheck|build)\b|\brun\s+(?:tests|lint|typecheck)\s+before\s+(?:commit|push)/i,
    implementationCostD: 5,
    perViolationCostC: 18,
    evaluateLocks: (_directive, index) => {
      const locks: string[] = [];
      if (index.enforcement.hasPreCommitHook) locks.push('git pre-commit hook (.husky / pre-commit / lint-staged)');
      if (index.enforcement.ciWorkflowCommands.length > 0) locks.push('.github/workflows CI gate');
      const status = index.enforcement.hasPreCommitHook
        ? 'locked'
        : locks.length > 0
          ? 'partial'
          : 'unenforced-prose';
      return {
        status,
        existingLocks: locks,
        recommendedLockTarget: '.husky/pre-commit',
        recommendedSnippet: `npm run typecheck && npm test`,
      };
    },
  },
  {
    ruleKey: 'protected-files-guard',
    categoryLabel: 'Protected Files Boundary',
    pattern: /\b(?:never|do not|don't|must not)\s+(?:edit|modify|touch|write|commit|read)\s+.*(?:`?\.env|migrations?|lockfile|package-lock|pnpm-lock|\.ssh|credentials|secrets?)/i,
    implementationCostD: 6,
    perViolationCostC: 35,
    evaluateLocks: (_directive, index) => {
      const locks: string[] = [];
      if (index.enforcement.claudeDeniedTools.some((d) => /Write|Edit|Read/.test(d))) {
        locks.push('.claude/settings.json (permissions.deny)');
      }
      if (index.enforcement.claudeHookMatchers.some((m) => /Write|Edit/.test(m))) {
        locks.push('.claude/settings.json (PreToolUse Write/Edit hook)');
      }
      return {
        status: locks.length > 0 ? 'locked' : 'unenforced-prose',
        existingLocks: locks,
        recommendedLockTarget: '.claude/settings.json',
        recommendedSnippet: `{ "permissions": { "deny": ["Edit(.env*)", "Write(.env*)"] } }`,
      };
    },
  },
  {
    ruleKey: 'destructive-shell-guard',
    categoryLabel: 'Destructive Shell Guard',
    pattern: /\b(?:never|do not|don't|must not)\s+(?:run|execute)\s+.*(?:rm\s+-rf|force\s+push|--force|reset\s+--hard|drop\s+table|drop\s+database)/i,
    implementationCostD: 6,
    perViolationCostC: 45,
    evaluateLocks: (_directive, index) => {
      const locks: string[] = [];
      if (index.enforcement.claudeDeniedTools.some((d) => /Bash/.test(d))) {
        locks.push('.claude/settings.json (permissions.deny Bash)');
      }
      if (index.enforcement.claudeHookMatchers.some((m) => /Bash/.test(m))) {
        locks.push('.claude/settings.json (PreToolUse Bash hook)');
      }
      return {
        status: locks.length > 0 ? 'locked' : 'unenforced-prose',
        existingLocks: locks,
        recommendedLockTarget: '.claude/settings.json',
        recommendedSnippet: `{ "permissions": { "deny": ["Bash(git push --force:*)", "Bash(rm -rf:*)"] } }`,
      };
    },
  },
];

/**
 * Evaluates prose guardrails against deterministic locks and computes the D < N * p * C crossover.
 */
export function analyzeDeterministicLocks(
  docs: ContextDocument[],
  index: CodebaseIndex,
  options: AuditOptions = {}
): { lockAnalyses: LockRuleAnalysis[]; lockFindings: AuditFinding[] } {
  const proseMissRateP = options.proseMissRate ?? 0.0987;
  const sessionHorizon = options.sessionHorizon ?? 25;

  const lockAnalyses: LockRuleAnalysis[] = [];
  const lockFindings: AuditFinding[] = [];
  const seenKeyPerFile = new Set<string>();

  for (const doc of docs) {
    for (const dir of doc.directives) {
      let matchedAnySpec = false;

      for (const spec of LOCK_SPECS) {
        if (!spec.pattern.test(dir.text)) continue;
        matchedAnySpec = true;

        const dedupKey = `${doc.relPath}::${spec.ruleKey}`;
        if (seenKeyPerFile.has(dedupKey)) break;
        seenKeyPerFile.add(dedupKey);

        const evalRes = spec.evaluateLocks(dir.text, index);
        const expectedCostPerSession = proseMissRateP * spec.perViolationCostC;
        const crossoverSessionsN = Math.max(
          1,
          Math.ceil(spec.implementationCostD / Math.max(0.0001, expectedCostPerSession))
        );
        const totalExpectedLoss = Number((sessionHorizon * expectedCostPerSession).toFixed(1));
        const priority =
          evalRes.status === 'locked'
            ? 'PROSE_OK'
            : crossoverSessionsN <= 5
              ? 'LOCK_NOW'
              : 'RECOMMENDED';

        const analysis: LockRuleAnalysis = {
          ruleKey: spec.ruleKey,
          categoryLabel: spec.categoryLabel,
          proseDirective: dir.text,
          file: doc.relPath,
          line: dir.line,
          status: evalRes.status,
          existingLocks: evalRes.existingLocks,
          recommendedLockTarget: evalRes.recommendedLockTarget,
          recommendedSnippet: evalRes.recommendedSnippet,
          economics: {
            implementationCostD: spec.implementationCostD,
            perViolationCostC: spec.perViolationCostC,
            proseMissRateP,
            crossoverSessionsN,
            priority,
            formulaSummary: `D=${spec.implementationCostD}m < ${sessionHorizon} * (${(proseMissRateP * 100).toFixed(2)}% * ${spec.perViolationCostC}m) = ${totalExpectedLoss}m (break-even N*=${crossoverSessionsN} sessions)`,
          },
        };
        lockAnalyses.push(analysis);

        if (evalRes.status === 'unenforced-prose' || evalRes.status === 'partial') {
          lockFindings.push({
            ruleId: 'CR-LOCK-001',
            category: 'lock',
            severity: priority === 'LOCK_NOW' ? 'medium' : 'low',
            file: doc.relPath,
            line: dir.line,
            col: 1,
            message: `Unenforced prose rule (${spec.categoryLabel}) relies on ~${(proseMissRateP * 100).toFixed(2)}% reflex memory without a full deterministic lock (break-even N*=${crossoverSessionsN} sessions).`,
            evidence: dir.text,
            suggestion: `Enforce in ${evalRes.recommendedLockTarget}: ${evalRes.recommendedSnippet}`,
          });
        }
        break;
      }

      if (!matchedAnySpec && (dir.kind === 'prohibition' || dir.kind === 'requirement')) {
        // Record notable non-mechanizable rules so users see what stays intentionally in prose.
        if (dir.text.length >= 20 && lockAnalyses.filter((a) => a.file === doc.relPath && a.status === 'subjective-prose').length < 6) {
          lockAnalyses.push({
            ruleKey: 'subjective-prose',
            categoryLabel: 'Architectural / Taste Prose',
            proseDirective: dir.text,
            file: doc.relPath,
            line: dir.line,
            status: 'subjective-prose',
            existingLocks: [],
            economics: {
              implementationCostD: 0,
              perViolationCostC: 0,
              proseMissRateP,
              crossoverSessionsN: 0,
              priority: 'PROSE_OK',
              formulaSummary: 'Subjective or architectural guidance; keep concise in context anchor.',
            },
          });
        }
      }
    }
  }

  return { lockAnalyses, lockFindings };
}
