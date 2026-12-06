#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { auditRepository } from './audit/engine.js';
import { generateCompactionAnchor } from './compiler/anchor.js';
import { compileHarnessTargets } from './compiler/sync.js';
import { runDemo } from './demo.js';
import { runPruneProbes } from './probe/pruner.js';
import { fixRepositoryContext } from './repair/fixer.js';
import {
  formatAnchorText,
  formatAuditHtml,
  formatAuditSarif,
  formatAuditText,
  formatCompileText,
  formatFixText,
  formatLocksText,
  formatPruneText,
} from './reporters/formatters.js';
import type { Severity, TargetHarness } from './types.js';
import { meetsFailThreshold } from './utils.js';

function printHelp(): void {
  console.log(`contextrot v0.1.0 — Zero-LLM AGENTS.md / CLAUDE.md / .cursor/rules Rot Auditor & Compiler

Usage:
  contextrot <command> [dir] [options]

Commands:
  audit [dir]      Audit context files against real AST, paths, scripts, globs, budgets, and cross-harness conflicts
  locks [dir]      Analyze prose guardrails vs deterministic locks using the D < N * p * C law
  compile [dir]    Compile canonical AGENTS.md into CLAUDE.md, GEMINI.md, Cursor .mdc, and Copilot instructions
  anchor [dir]     Emit a compact (<260 token) post-compaction anchor + Claude SessionStart/PreCompact hook config
  prune [dir]      Run Turn-2 probes to classify rules into KEEP, UPDATE_TARGET, LOCKED_REDUNDANT, or STALE_SCAR
  fix [dir]        Deterministically repair moved paths, package-manager drift, and duplicate bullets
  demo             Run a self-contained demo on a synthetic rotted repository

Common Options:
  --format <text|json|sarif|html>   Output format (default: text)
  --out <path>                      Write report output to a file
  --fail-on <severity|none>         Exit non-zero on findings >= severity (critical|high|medium|low|none; default: high)
  --budget <tokens>                 Per-file always-loaded token budget (default: 1500)
  --max-tokens <tokens>             Maximum compaction anchor tokens (default: 260)
  --miss-rate <float>               Prose rule miss probability p (default: 0.0987)
  --horizon <sessions>              Session horizon N for D < N * p * C (default: 25)
  --write                           Write compiled/fixed files to disk
  --check                           Exit 1 if compiled targets are out of sync with AGENTS.md
  --raw                             Print only raw <contextrot-anchor> markdown
  --hook-json                       Print .claude/settings.json SessionStart/PreCompact hook JSON
  --no-color                        Disable ANSI colors
  -h, --help                        Show help`);
}

interface ParsedArgs {
  command: string;
  targetDir: string;
  flags: Record<string, string | boolean>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      flags.help = true;
      continue;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (
          next !== undefined &&
          !next.startsWith('--') &&
          ['format', 'out', 'fail-on', 'budget', 'max-tokens', 'miss-rate', 'horizon', 'source', 'targets'].includes(key)
        ) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
      continue;
    }
    positionals.push(arg);
  }

  return {
    command: positionals[0] || 'help',
    targetDir: positionals[1] || '.',
    flags,
  };
}

function emitOutput(text: string, outPath?: string): void {
  if (outPath) {
    const absOut = path.resolve(outPath);
    fs.mkdirSync(path.dirname(absOut), { recursive: true });
    fs.writeFileSync(absOut, text, 'utf8');
  }
  console.log(text);
}

export function runCli(argv: string[]): number {
  const { command, targetDir, flags } = parseArgs(argv);
  if (flags.help || command === 'help') {
    printHelp();
    return 0;
  }

  const useColor = !flags['no-color'] && process.stdout.isTTY !== false;
  const format = typeof flags.format === 'string' ? flags.format.toLowerCase() : 'text';
  const outPath = typeof flags.out === 'string' ? flags.out : undefined;

  try {
    if (command === 'demo') {
      const output = runDemo(useColor);
      emitOutput(output, outPath);
      return 0;
    }

    if (command === 'audit') {
      const budget = flags.budget ? Number(flags.budget) : undefined;
      const missRate = flags['miss-rate'] ? Number(flags['miss-rate']) : undefined;
      const horizon = flags.horizon ? Number(flags.horizon) : undefined;
      const report = auditRepository(targetDir, {
        perFileBudgetTokens: budget,
        proseMissRate: missRate,
        sessionHorizon: horizon,
      });

      const rendered =
        format === 'json'
          ? JSON.stringify(report, null, 2)
          : format === 'sarif'
            ? formatAuditSarif(report)
            : format === 'html'
              ? formatAuditHtml(report)
              : formatAuditText(report, useColor);

      emitOutput(rendered, outPath);

      const failOn = (typeof flags['fail-on'] === 'string' ? flags['fail-on'].toLowerCase() : 'high') as
        | Severity
        | 'none';
      const shouldFail = report.findings.some((f) => meetsFailThreshold(f.severity, failOn));
      return shouldFail ? 1 : 0;
    }

    if (command === 'locks') {
      const missRate = flags['miss-rate'] ? Number(flags['miss-rate']) : undefined;
      const horizon = flags.horizon ? Number(flags.horizon) : undefined;
      const report = auditRepository(targetDir, { proseMissRate: missRate, sessionHorizon: horizon });
      const rendered =
        format === 'json'
          ? JSON.stringify(report.lockAnalyses, null, 2)
          : formatLocksText(report.lockAnalyses, useColor);
      emitOutput(rendered, outPath);
      return 0;
    }

    if (command === 'compile') {
      const source = typeof flags.source === 'string' ? flags.source : 'AGENTS.md';
      const targets = typeof flags.targets === 'string'
        ? (flags.targets.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean) as TargetHarness[])
        : undefined;
      const write = Boolean(flags.write);
      const check = Boolean(flags.check);
      const report = compileHarnessTargets(targetDir, { sourceRelPath: source, targets, write });
      const rendered =
        format === 'json' ? JSON.stringify(report, null, 2) : formatCompileText(report, useColor);
      emitOutput(rendered, outPath);
      if (check && !report.allInSync) return 1;
      return 0;
    }

    if (command === 'anchor') {
      const maxTokens = flags['max-tokens'] ? Number(flags['max-tokens']) : 260;
      const anchor = generateCompactionAnchor(targetDir, { maxTokens });
      const rendered = flags['hook-json']
        ? JSON.stringify(anchor.claudeHookConfig, null, 2)
        : format === 'json'
          ? JSON.stringify(anchor, null, 2)
          : formatAnchorText(anchor, Boolean(flags.raw));
      emitOutput(rendered, outPath);
      return 0;
    }

    if (command === 'prune') {
      const report = runPruneProbes(targetDir);
      const rendered =
        format === 'json' ? JSON.stringify(report, null, 2) : formatPruneText(report, useColor);
      emitOutput(rendered, outPath);
      return 0;
    }

    if (command === 'fix') {
      const write = Boolean(flags.write);
      const report = fixRepositoryContext(targetDir, { write });
      const rendered =
        format === 'json' ? JSON.stringify(report, null, 2) : formatFixText(report, useColor);
      emitOutput(rendered, outPath);
      return 0;
    }

    console.error(`Unknown command: ${command}`);
    printHelp();
    return 2;
  } catch (err) {
    console.error(`contextrot error: ${err instanceof Error ? err.message : String(err)}`);
    return 2;
  }
}

const isDirectExec = process.argv[1] && /cli\.(js|ts)$/i.test(process.argv[1]);
if (isDirectExec) {
  process.exitCode = runCli(process.argv.slice(2));
}
