import { discoverContextFiles } from '../discovery.js';
import { buildCodebaseIndex } from '../grounding/index.js';
import { parseContextDocument } from '../parser.js';
import type { AuditOptions, AuditReport, CodebaseIndex, ContextDocument } from '../types.js';
import { compareSeverity, SEVERITY_PENALTY } from '../utils.js';
import { auditGroundedClaims } from './claims.js';
import { analyzeDeterministicLocks } from './locks.js';

export interface LoadedRepositoryContext {
  index: CodebaseIndex;
  documents: ContextDocument[];
}

export function loadRepositoryContext(rootDir: string): LoadedRepositoryContext {
  const index = buildCodebaseIndex(rootDir);
  const discovered = discoverContextFiles(rootDir);
  const documents = discovered.map((f) => parseContextDocument(f));
  return { index, documents };
}

/**
 * Runs a full zero-LLM context rot audit against a repository.
 */
export function auditRepository(rootDir: string, options: AuditOptions = {}): AuditReport {
  const { index, documents } = loadRepositoryContext(rootDir);
  const perFileBudgetTokens = options.perFileBudgetTokens ?? 1500;
  const totalBudgetTokens = options.totalBudgetTokens ?? 3500;

  const { findings: claimFindings, conflicts } = auditGroundedClaims(documents, index, options);
  const { lockAnalyses, lockFindings } = analyzeDeterministicLocks(documents, index, options);

  const findings = [...claimFindings, ...lockFindings].sort((a, b) => {
    const sevCmp = compareSeverity(a.severity, b.severity);
    if (sevCmp !== 0) return sevCmp;
    const fileCmp = a.file.localeCompare(b.file);
    if (fileCmp !== 0) return fileCmp;
    return a.line - b.line;
  });

  const summary = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    info: 0,
    totalFindings: findings.length,
    unenforcedProseRules: lockAnalyses.filter(
      (l) => l.status === 'unenforced-prose' || l.status === 'partial'
    ).length,
    lockedRules: lockAnalyses.filter((l) => l.status === 'locked').length,
    lockNowCount: lockAnalyses.filter((l) => l.economics?.priority === 'LOCK_NOW').length,
  };

  let rawPenalty = 0;
  for (const f of findings) {
    summary[f.severity]++;
    // CR-LOCK-001 counts lightly toward rot score while paths/commands/conflicts carry full weight.
    const weight = f.ruleId === 'CR-LOCK-001' ? Math.min(3, SEVERITY_PENALTY[f.severity]) : SEVERITY_PENALTY[f.severity];
    rawPenalty += weight;
  }

  const rotScore = Math.min(100, rawPenalty);
  const healthScore = Math.max(0, 100 - rotScore);
  const verdict: AuditReport['verdict'] =
    summary.critical === 0 && summary.high === 0 && rotScore <= 15
      ? 'FRESH'
      : summary.critical === 0 && rotScore <= 45
        ? 'DRIFTING'
        : 'ROTTED';

  const alwaysLoadedTokens = documents
    .filter((d) => d.alwaysLoaded)
    .reduce((acc, d) => acc + d.estimatedTokens, 0);
  const totalTokens = documents.reduce((acc, d) => acc + d.estimatedTokens, 0);
  const overBudgetFiles = documents
    .filter((d) => d.alwaysLoaded && d.estimatedTokens > perFileBudgetTokens)
    .map((d) => d.relPath);

  return {
    rootDir: index.rootDir,
    timestamp: new Date().toISOString(),
    rotScore,
    healthScore,
    verdict,
    documents: documents.map((d) => ({
      relPath: d.relPath,
      harness: d.harness,
      alwaysLoaded: d.alwaysLoaded,
      bytes: d.bytes,
      lines: d.lines,
      estimatedTokens: d.estimatedTokens,
    })),
    budget: {
      alwaysLoadedTokens,
      totalTokens,
      perFileBudgetTokens,
      totalBudgetTokens,
      overBudgetFiles,
    },
    findings,
    conflicts,
    lockAnalyses,
    summary,
  };
}
