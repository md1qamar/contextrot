import type {
  AnchorResult,
  AuditReport,
  CompileReport,
  FixReport,
  LockRuleAnalysis,
  PruneReport,
  Severity,
} from '../types.js';
import { escapeHtml } from '../utils.js';

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  magenta: '\x1b[35m',
};

function colorize(text: string, code: string, useColor: boolean): string {
  return useColor ? `${code}${text}${ANSI.reset}` : text;
}

function sevBadge(sev: Severity, useColor: boolean): string {
  const label = `[${sev.toUpperCase()}]`;
  if (!useColor) return label;
  switch (sev) {
    case 'critical':
    case 'high':
      return colorize(label, ANSI.red, true);
    case 'medium':
      return colorize(label, ANSI.yellow, true);
    case 'low':
      return colorize(label, ANSI.cyan, true);
    default:
      return colorize(label, ANSI.dim, true);
  }
}

export function formatAuditText(report: AuditReport, useColor = true): string {
  const lines: string[] = [];
  const verdictColor =
    report.verdict === 'FRESH' ? ANSI.green : report.verdict === 'DRIFTING' ? ANSI.yellow : ANSI.red;

  lines.push(
    `${colorize('contextrot audit', ANSI.bold, useColor)} -> ${colorize(report.verdict, verdictColor, useColor)} (Rot Score: ${report.rotScore}/100 | Health: ${report.healthScore}/100)`
  );
  lines.push(
    `Context Files: ${report.documents.length} | Always-Loaded Tokens: ~${report.budget.alwaysLoadedTokens}/${report.budget.totalBudgetTokens} | Total Tokens: ~${report.budget.totalTokens}`
  );
  lines.push(
    `Summary: critical=${report.summary.critical} high=${report.summary.high} medium=${report.summary.medium} low=${report.summary.low} info=${report.summary.info} | lockedRules=${report.summary.lockedRules} unenforcedProse=${report.summary.unenforcedProseRules} lockNow=${report.summary.lockNowCount}`
  );

  if (report.documents.length > 0) {
    lines.push('');
    lines.push('Discovered Context Files:');
    for (const d of report.documents) {
      const mode = d.alwaysLoaded ? 'always-loaded' : 'scoped';
      lines.push(`  - ${d.relPath} [${d.harness}, ${mode}] -> ${d.lines} lines, ~${d.estimatedTokens} tokens`);
    }
  }

  if (report.findings.length > 0) {
    lines.push('');
    lines.push(`Findings (${report.findings.length}):`);
    for (const f of report.findings) {
      lines.push(`  ${sevBadge(f.severity, useColor)} ${f.ruleId} @ ${f.file}:${f.line}: ${f.message}`);
      if (f.suggestion) {
        lines.push(`    -> Fix: ${f.suggestion}`);
      }
    }
  } else {
    lines.push('');
    lines.push(colorize('No context rot findings detected.', ANSI.green, useColor));
  }

  return lines.join('\n');
}

export function formatLocksText(analyses: LockRuleAnalysis[], useColor = true): string {
  const lines: string[] = [];
  lines.push(colorize('Deterministic Lock & D < N * p * C Analysis', ANSI.bold, useColor));

  if (analyses.length === 0) {
    lines.push('No normative prose guardrails detected in context files.');
    return lines.join('\n');
  }

  for (const a of analyses) {
    const badge =
      a.status === 'locked'
        ? colorize('[LOCKED]', ANSI.green, useColor)
        : a.status === 'partial'
          ? colorize('[PARTIAL]', ANSI.yellow, useColor)
          : a.status === 'unenforced-prose'
            ? colorize(`[${a.economics?.priority || 'LOCK_NOW'}]`, ANSI.red, useColor)
            : colorize('[PROSE_OK]', ANSI.dim, useColor);

    lines.push(`  ${badge} ${a.categoryLabel} (${a.file}:${a.line})`);
    lines.push(`    Directive: ${a.proseDirective}`);
    if (a.existingLocks.length > 0) {
      lines.push(`    Existing Locks: ${a.existingLocks.join(', ')}`);
    }
    if (a.economics) {
      lines.push(`    Economics: ${a.economics.formulaSummary}`);
    }
    if (a.status !== 'locked' && a.status !== 'subjective-prose' && a.recommendedLockTarget) {
      lines.push(`    Recipe (${a.recommendedLockTarget}): ${a.recommendedSnippet}`);
    }
  }
  return lines.join('\n');
}

export function formatCompileText(report: CompileReport, useColor = true): string {
  const lines: string[] = [];
  const status = report.allInSync
    ? colorize('IN_SYNC', ANSI.green, useColor)
    : colorize('OUT_OF_SYNC', ANSI.yellow, useColor);
  lines.push(`${colorize('contextrot compile', ANSI.bold, useColor)} (${report.sourceRelPath}) -> ${status}`);
  for (const t of report.targets) {
    const tag = t.inSync ? colorize('OK', ANSI.green, useColor) : colorize('DRIFT', ANSI.yellow, useColor);
    lines.push(`  [${tag}] ${t.harness.padEnd(7)} -> ${t.relPath}`);
  }
  return lines.join('\n');
}

export function formatPruneText(report: PruneReport, useColor = true): string {
  const lines: string[] = [];
  lines.push(
    `${colorize('contextrot prune', ANSI.bold, useColor)} (Turn-2 Probes) | KEEP=${report.counts.KEEP} UPDATE=${report.counts.UPDATE_TARGET} LOCKED_REDUNDANT=${report.counts.LOCKED_REDUNDANT} STALE_SCAR=${report.counts.STALE_SCAR} | Reclaimable: ~${report.reclaimableTokens} tokens`
  );
  for (const e of report.entries) {
    if (e.classification === 'KEEP') continue;
    const badge =
      e.classification === 'STALE_SCAR'
        ? colorize('[STALE_SCAR]', ANSI.red, useColor)
        : e.classification === 'LOCKED_REDUNDANT'
          ? colorize('[LOCKED_REDUNDANT]', ANSI.cyan, useColor)
          : colorize('[UPDATE_TARGET]', ANSI.yellow, useColor);
    lines.push(`  ${badge} ${e.file}:${e.line}: ${e.directive}`);
    lines.push(`    -> ${e.reason}`);
    if (e.replacement) {
      lines.push(`    -> Replace with: ${e.replacement}`);
    }
  }
  return lines.join('\n');
}

export function formatFixText(report: FixReport, useColor = true): string {
  const lines: string[] = [];
  lines.push(
    `${colorize('contextrot fix', ANSI.bold, useColor)} (${report.applied ? 'applied' : 'dry-run'}) -> ${report.actions.length} action(s) | rot ${report.beforeReport.rotScore} -> ${report.afterReport.rotScore}`
  );
  for (const a of report.actions) {
    lines.push(`  [${a.ruleId}] ${a.file}:${a.line}: ${a.description}`);
  }
  return lines.join('\n');
}

export function formatAnchorText(anchor: AnchorResult, raw = false): string {
  if (raw) return anchor.markdown;
  return [
    `Compaction Anchor (~${anchor.estimatedTokens}/${anchor.maxTokens} tokens | included=${anchor.itemsIncluded}, dropped=${anchor.itemsDropped}):`,
    '',
    anchor.markdown,
  ].join('\n');
}

function sarifLevel(sev: Severity): 'error' | 'warning' | 'note' {
  if (sev === 'critical' || sev === 'high') return 'error';
  if (sev === 'medium') return 'warning';
  return 'note';
}

export function formatAuditSarif(report: AuditReport): string {
  const ruleMap = new Map<string, { id: string; shortDescription: { text: string } }>();
  for (const f of report.findings) {
    if (!ruleMap.has(f.ruleId)) {
      ruleMap.set(f.ruleId, {
        id: f.ruleId,
        shortDescription: { text: `contextrot rule ${f.ruleId} (${f.category})` },
      });
    }
  }

  const sarif = {
    $schema: 'https://raw.githubusercontent.com/oasis-tcs/sarif-spec/main/sarif-2.1/schema/sarif-schema-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'contextrot',
            version: '0.1.0',
            informationUri: 'https://github.com/md1qamar/contextrot',
            rules: [...ruleMap.values()],
          },
        },
        results: report.findings.map((f) => ({
          ruleId: f.ruleId,
          level: sarifLevel(f.severity),
          message: { text: f.suggestion ? `${f.message} Fix: ${f.suggestion}` : f.message },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: f.file },
                region: { startLine: Math.max(1, f.line), startColumn: Math.max(1, f.col) },
              },
            },
          ],
        })),
      },
    ],
  };

  return JSON.stringify(sarif, null, 2);
}

export function formatAuditHtml(report: AuditReport): string {
  const verdictBadgeColor =
    report.verdict === 'FRESH' ? '#10b981' : report.verdict === 'DRIFTING' ? '#f59e0b' : '#ef4444';

  const findingsRows = report.findings
    .map(
      (f) => `<tr>
        <td><span class="sev sev-${escapeHtml(f.severity)}">${escapeHtml(f.severity.toUpperCase())}</span></td>
        <td><code>${escapeHtml(f.ruleId)}</code></td>
        <td><code>${escapeHtml(f.file)}:${f.line}</code></td>
        <td>${escapeHtml(f.message)}${f.suggestion ? `<div class="hint">Fix: ${escapeHtml(f.suggestion)}</div>` : ''}</td>
      </tr>`
    )
    .join('\n');

  const lockRows = report.lockAnalyses
    .map(
      (l) => `<tr>
        <td><code>${escapeHtml(l.status)}</code></td>
        <td>${escapeHtml(l.categoryLabel)}</td>
        <td><code>${escapeHtml(l.file)}:${l.line}</code></td>
        <td>${escapeHtml(l.economics?.formulaSummary || '')}</td>
      </tr>`
    )
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>contextrot Audit Report</title>
<style>
  body { font-family: ui-sans-serif, system-ui, sans-serif; background: #0b1120; color: #e2e8f0; margin: 0; padding: 32px; }
  .wrap { max-width: 1100px; margin: 0 auto; }
  .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #1e293b; padding-bottom: 16px; }
  .badge { padding: 6px 14px; border-radius: 999px; font-weight: 700; background: ${verdictBadgeColor}; color: #0b1120; }
  .cards { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; margin: 24px 0; }
  .card { background: #111827; border: 1px solid #1f2937; border-radius: 10px; padding: 16px; }
  .card .num { font-size: 28px; font-weight: 700; margin-top: 4px; color: #38bdf8; }
  table { width: 100%; border-collapse: collapse; margin-top: 16px; background: #111827; border-radius: 8px; overflow: hidden; }
  th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid #1f2937; font-size: 13px; vertical-align: top; }
  th { background: #0f172a; color: #94a3b8; text-transform: uppercase; font-size: 11px; }
  code { font-family: ui-monospace, SFMono-Regular, monospace; color: #a5f3fc; }
  .hint { color: #34d399; margin-top: 4px; font-size: 12px; }
  .sev { font-weight: 700; font-size: 11px; padding: 2px 6px; border-radius: 4px; }
  .sev-critical, .sev-high { background: #7f1d1d; color: #fecaca; }
  .sev-medium { background: #78350f; color: #fde68a; }
  .sev-low { background: #164e63; color: #a5f3fc; }
  .sev-info { background: #1e293b; color: #cbd5e1; }
</style>
</head>
<body>
<div class="wrap">
  <div class="header">
    <div>
      <h1 style="margin:0;">contextrot Audit Report</h1>
      <div style="color:#94a3b8;font-size:13px;">Generated ${escapeHtml(report.timestamp)}</div>
    </div>
    <span class="badge">${escapeHtml(report.verdict)} (Rot ${report.rotScore}/100)</span>
  </div>
  <div class="cards">
    <div class="card"><div>Health Score</div><div class="num">${report.healthScore}/100</div></div>
    <div class="card"><div>Context Files</div><div class="num">${report.documents.length}</div></div>
    <div class="card"><div>Always-Loaded Tokens</div><div class="num">~${report.budget.alwaysLoadedTokens}</div></div>
    <div class="card"><div>Unenforced Prose Rules</div><div class="num">${report.summary.unenforcedProseRules}</div></div>
  </div>
  <h2>Findings (${report.findings.length})</h2>
  <table>
    <thead><tr><th>Severity</th><th>Rule</th><th>Location</th><th>Detail</th></tr></thead>
    <tbody>${findingsRows || '<tr><td colspan="4">No findings detected.</td></tr>'}</tbody>
  </table>
  <h2 style="margin-top:32px;">Deterministic Lock Economics (D &lt; N * p * C)</h2>
  <table>
    <thead><tr><th>Status</th><th>Rule Category</th><th>Location</th><th>Economics</th></tr></thead>
    <tbody>${lockRows || '<tr><td colspan="4">No lockable prose rules detected.</td></tr>'}</tbody>
  </table>
</div>
</body>
</html>`;
}
