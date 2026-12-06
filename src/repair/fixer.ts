import fs from 'node:fs';
import path from 'node:path';
import { auditRepository } from '../audit/engine.js';
import type { AuditOptions, FixAction, FixReport } from '../types.js';

/**
 * Deterministically repairs unambiguous context rot (moved paths, PM mismatch, duplicate lines).
 */
export function fixRepositoryContext(
  rootDir: string,
  options: AuditOptions & { write?: boolean } = {}
): FixReport {
  const absRoot = path.resolve(rootDir);
  const beforeReport = auditRepository(absRoot, options);

  const findingsByFile = new Map<string, typeof beforeReport.findings>();
  for (const f of beforeReport.findings) {
    if (!f.autoFixable || !f.fixReplacement) continue;
    const list = findingsByFile.get(f.file) || [];
    list.push(f);
    findingsByFile.set(f.file, list);
  }

  const actions: FixAction[] = [];
  const modifiedFiles: string[] = [];

  for (const [relFile, fileFindings] of findingsByFile.entries()) {
    const absFile = path.join(absRoot, relFile);
    if (!fs.existsSync(absFile)) continue;

    const raw = fs.readFileSync(absFile, 'utf8');
    const eol = raw.includes('\r\n') ? '\r\n' : '\n';
    const lines = raw.replace(/\r\n/g, '\n').split('\n');
    const removeLineIndices = new Set<number>();

    // Apply in reverse line order so removals don't shift earlier line indices.
    const sorted = [...fileFindings].sort((a, b) => b.line - a.line);

    for (const f of sorted) {
      const idx = f.line - 1;
      if (idx < 0 || idx >= lines.length || !f.fixReplacement) continue;
      const beforeLine = lines[idx];

      if (f.fixReplacement.kind === 'duplicate') {
        if (!removeLineIndices.has(idx)) {
          removeLineIndices.add(idx);
          actions.push({
            file: relFile,
            line: f.line,
            ruleId: f.ruleId,
            description: 'Removed duplicate directive line',
            before: beforeLine,
            after: '<deleted>',
          });
        }
      } else if (beforeLine.includes(f.fixReplacement.from)) {
        const afterLine = beforeLine.split(f.fixReplacement.from).join(f.fixReplacement.to);
        if (afterLine !== beforeLine) {
          lines[idx] = afterLine;
          actions.push({
            file: relFile,
            line: f.line,
            ruleId: f.ruleId,
            description: `Replaced "${f.fixReplacement.from}" -> "${f.fixReplacement.to}"`,
            before: beforeLine,
            after: afterLine,
          });
        }
      }
    }

    if (actions.some((a) => a.file === relFile)) {
      const finalLines = lines.filter((_, idx) => !removeLineIndices.has(idx));
      const updated = finalLines.join(eol);
      if (updated !== raw) {
        modifiedFiles.push(relFile);
        if (options.write) {
          fs.writeFileSync(absFile, updated, 'utf8');
        }
      }
    }
  }

  actions.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  const afterReport = options.write && modifiedFiles.length > 0
    ? auditRepository(absRoot, options)
    : beforeReport;

  return {
    applied: Boolean(options.write),
    actions,
    modifiedFiles,
    beforeReport,
    afterReport,
  };
}
