import { auditGroundedClaims } from '../audit/claims.js';
import { loadRepositoryContext } from '../audit/engine.js';
import { analyzeDeterministicLocks } from '../audit/locks.js';
import type { ProbeClassification, PruneProbeEntry, PruneReport } from '../types.js';
import { estimateTokens } from '../utils.js';

/**
 * Runs Turn-2 deterministic probes across context directives to prune stale scars and lock-redundant prose.
 */
export function runPruneProbes(rootDir: string): PruneReport {
  const { index, documents } = loadRepositoryContext(rootDir);
  const { findings } = auditGroundedClaims(documents, index);
  const { lockAnalyses } = analyzeDeterministicLocks(documents, index);

  const findingsByLocation = new Map<string, typeof findings>();
  for (const f of findings) {
    const key = `${f.file}:${f.line}`;
    const list = findingsByLocation.get(key) || [];
    list.push(f);
    findingsByLocation.set(key, list);
  }

  const lockByLocation = new Map<string, (typeof lockAnalyses)[number]>();
  for (const l of lockAnalyses) {
    lockByLocation.set(`${l.file}:${l.line}`, l);
  }

  const entries: PruneProbeEntry[] = [];
  const counts: Record<ProbeClassification, number> = {
    KEEP: 0,
    UPDATE_TARGET: 0,
    LOCKED_REDUNDANT: 0,
    STALE_SCAR: 0,
  };

  for (const doc of documents) {
    for (const dir of doc.directives) {
      const locKey = `${doc.relPath}:${dir.line}`;
      const locFindings = findingsByLocation.get(locKey) || [];
      const lockInfo = lockByLocation.get(locKey);
      const tokens = estimateTokens(dir.text);

      const fixable = locFindings.find((f) => f.autoFixable && f.fixReplacement);
      const staleError = locFindings.find(
        (f) => f.ruleId === 'CR-PATH-001' || f.ruleId === 'CR-CMD-001' || f.ruleId === 'CR-SYM-001' || f.ruleId === 'CR-ENV-001'
      );
      const dupError = locFindings.find((f) => f.ruleId === 'CR-DUP-001');

      if (dupError) {
        counts.STALE_SCAR++;
        entries.push({
          file: doc.relPath,
          line: dir.line,
          directive: dir.text,
          classification: 'STALE_SCAR',
          reason: dupError.message,
          estimatedSavingsTokens: tokens,
        });
      } else if (fixable && fixable.fixReplacement) {
        counts.UPDATE_TARGET++;
        entries.push({
          file: doc.relPath,
          line: dir.line,
          directive: dir.text,
          classification: 'UPDATE_TARGET',
          reason: fixable.message,
          replacement: dir.text.replace(fixable.fixReplacement.from, fixable.fixReplacement.to),
          estimatedSavingsTokens: 0,
        });
      } else if (staleError) {
        counts.STALE_SCAR++;
        entries.push({
          file: doc.relPath,
          line: dir.line,
          directive: dir.text,
          classification: 'STALE_SCAR',
          reason: staleError.message,
          estimatedSavingsTokens: tokens,
        });
      } else if (lockInfo && lockInfo.status === 'locked') {
        counts.LOCKED_REDUNDANT++;
        entries.push({
          file: doc.relPath,
          line: dir.line,
          directive: dir.text,
          classification: 'LOCKED_REDUNDANT',
          reason: `Already enforced deterministically by ${lockInfo.existingLocks.join(', ')}. Safe to condense or remove.`,
          estimatedSavingsTokens: tokens,
        });
      } else {
        counts.KEEP++;
        entries.push({
          file: doc.relPath,
          line: dir.line,
          directive: dir.text,
          classification: 'KEEP',
          reason: 'Grounded and active.',
          estimatedSavingsTokens: 0,
        });
      }
    }
  }

  const reclaimableTokens = entries.reduce((sum, e) => sum + e.estimatedSavingsTokens, 0);
  return {
    entries,
    counts,
    reclaimableTokens,
  };
}
