import { loadRepositoryContext } from '../audit/engine.js';
import { auditGroundedClaims } from '../audit/claims.js';
import { analyzeDeterministicLocks } from '../audit/locks.js';
import type { AnchorResult } from '../types.js';
import { estimateTokens } from '../utils.js';

/**
 * Builds a high-signal, token-bounded post-compaction anchor card from verified codebase ground truth.
 */
export function generateCompactionAnchor(
  rootDir: string,
  options: { maxTokens?: number } = {}
): AnchorResult {
  const maxTokens = options.maxTokens ?? 260;
  const { index, documents } = loadRepositoryContext(rootDir);
  const { findings } = auditGroundedClaims(documents, index);
  const { lockAnalyses } = analyzeDeterministicLocks(documents, index);

  // Exclude directives from broken/stale findings so stale instructions never re-enter post-compaction memory.
  const brokenLineKeys = new Set(
    findings
      .filter((f) => f.ruleId === 'CR-PATH-001' || f.ruleId === 'CR-CMD-001' || f.ruleId === 'CR-SYM-001' || f.ruleId === 'CR-ENV-001')
      .map((f) => `${f.file}:${f.line}`)
  );

  // Also omit directives that are already 100% locked deterministically by tooling to conserve anchor tokens.
  const lockedLineKeys = new Set(
    lockAnalyses.filter((l) => l.status === 'locked').map((l) => `${l.file}:${l.line}`)
  );

  const pm = index.detectedPackageManagers[0] || (index.detectedPythonManagers[0] ?? 'npm');
  const rootManifest = index.packageManifests.find((m) => m.relPath === 'package.json') || index.packageManifests[0];
  const verifiedCommands: string[] = [];
  if (rootManifest) {
    for (const scriptName of ['typecheck', 'build', 'lint', 'test']) {
      if (rootManifest.scripts[scriptName]) {
        const prefix = pm === 'npm' && scriptName === 'test' ? 'npm test' : `${pm} run ${scriptName}`;
        verifiedCommands.push(`\`${prefix}\``);
      }
    }
  } else if (index.makeTargets.size > 0) {
    for (const t of ['test', 'lint', 'build']) {
      if (index.makeTargets.has(t)) verifiedCommands.push(`\`make ${t}\``);
    }
  }

  const candidateRules: string[] = [];
  const seenNormalized = new Set<string>();

  for (const doc of documents) {
    if (!doc.alwaysLoaded) continue;
    for (const dir of doc.directives) {
      const key = `${doc.relPath}:${dir.line}`;
      if (brokenLineKeys.has(key) || lockedLineKeys.has(key)) continue;
      if (dir.kind !== 'prohibition' && dir.kind !== 'requirement') continue;
      if (seenNormalized.has(dir.normalized)) continue;
      seenNormalized.add(dir.normalized);
      const compact = dir.text.replace(/\s+/g, ' ').trim();
      candidateRules.push(compact.length > 140 ? `${compact.slice(0, 137)}...` : compact);
    }
  }

  const lines: string[] = [
    '<!-- contextrot-anchor: re-inject after compaction -->',
    '<contextrot-anchor>',
    `PM: ${pm} | Verified: ${verifiedCommands.length > 0 ? verifiedCommands.join(', ') : 'none detected'}`,
  ];

  const lockedCount = lockAnalyses.filter((l) => l.status === 'locked').length;
  if (lockedCount > 0) {
    const activeLocks = [...new Set(lockAnalyses.flatMap((l) => l.existingLocks))].slice(0, 4);
    lines.push(`Enforced locks (${lockedCount}): ${activeLocks.join('; ')}`);
  }

  let itemsIncluded = 0;
  let itemsDropped = 0;

  if (candidateRules.length > 0) {
    lines.push('Invariants:');
    for (const rule of candidateRules) {
      const candidateLine = `- ${rule}`;
      const testText = [...lines, candidateLine, '</contextrot-anchor>'].join('\n');
      if (estimateTokens(testText) <= maxTokens) {
        lines.push(candidateLine);
        itemsIncluded++;
      } else {
        itemsDropped++;
      }
    }
  }

  lines.push('</contextrot-anchor>');
  const markdown = lines.join('\n');

  const hookCmd = 'npx contextrot anchor --max-tokens 260 --raw';
  return {
    markdown,
    estimatedTokens: estimateTokens(markdown),
    maxTokens,
    itemsIncluded,
    itemsDropped,
    claudeHookConfig: {
      hooks: {
        SessionStart: [{ hooks: [{ type: 'command', command: hookCmd }] }],
        PreCompact: [{ hooks: [{ type: 'command', command: hookCmd }] }],
      },
    },
  };
}
