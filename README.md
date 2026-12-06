<div align="center">

![contextrot — Zero-LLM AGENTS.md, CLAUDE.md, GEMINI.md & .cursor/rules Rot Auditor, Compiler & Compaction Anchor](./assets/hero-banner.png)

<p>
  <a href="https://github.com/md1qamar/contextrot/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/md1qamar/contextrot/ci.yml?branch=main&style=flat-square&label=CI" alt="CI Status" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-10b981?style=flat-square" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D20.0.0-38bdf8?style=flat-square" alt="Node >= 20" />
  <img src="https://img.shields.io/badge/runtime-zero--LLM%20%26%20offline-a78bfa?style=flat-square" alt="Zero-LLM & Offline" />
  <img src="https://img.shields.io/badge/SARIF-2.1.0-f59e0b?style=flat-square" alt="SARIF 2.1.0" />
</p>

<p>
  <strong>AST-grounded rot detection, cross-harness synchronization, deterministic-lock economics (<code>D &lt; N · p · C</code>), Turn-2 stale-scar pruning, and post-compaction anchor generation for AI coding agents — 100% locally with zero LLMs.</strong>
</p>

<p>
  <a href="#-live-demo">Live Demo</a> •
  <a href="#-why-contextrot">Why contextrot?</a> •
  <a href="#-before--after">Before &amp; After</a> •
  <a href="#-architecture">Architecture</a> •
  <a href="#-quick-start">Quick Start</a> •
  <a href="#-cli-reference">CLI Reference</a> •
  <a href="#-programmatic-api">Programmatic API</a> •
  <a href="#-rule-catalog">Rule Catalog</a>
</p>

</div>

---

## 🎬 Live Demo

Watch `contextrot` audit a rotted multi-harness repository (`AGENTS.md` + `CLAUDE.md` + `.cursor/rules/*.mdc`), price prose guardrails with `D < N · p · C`, prune stale scars, repair moved paths and package-manager drift, compile synchronized harness targets, and emit a `<260`-token post-compaction anchor:

<div align="center">

![contextrot CLI walkthrough demo](./assets/demo.gif)

</div>

---

## 💡 Why `contextrot`?

Repository instruction files (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.cursor/rules/*.mdc`, `.github/copilot-instructions.md`) quietly drift away from the codebase they describe. Without deterministic grounding, coding agents waste turns running deleted scripts, editing moved paths, following conflicting instructions across tools, and forgetting prose guardrails after context compaction:

| Failure Mode | What Breaks in Production | How `contextrot` Stops It |
| --- | --- | --- |
| **Stale Paths, Scripts & Symbols** | `npm run test:unit` removed from `package.json`, `src/legacy/session.ts` moved, `verifyOldSession` renamed | Grounds links, shell commands, `.env.example`, and **TypeScript Compiler API** / Python AST symbols against live files (`CR-PATH-001`, `CR-CMD-001`, `CR-SYM-001`, `CR-ENV-001`) |
| **Dead Scoped Rule Globs** | `.cursor/rules/*.mdc` `globs:` or `.claude/rules/*.md` `paths:` match zero files after a refactor | Evaluates frontmatter `globs`, `paths`, and `applyTo` patterns against the repository file tree (`CR-GLOB-001`) |
| **Cross-Harness Divergence** | `AGENTS.md` specifies `npm` + `vitest`, `CLAUDE.md` specifies `yarn` + `jest`, `.cursorrules` specifies double quotes | Flags contradictions (`CR-CONFLICT-001`) and compiles one canonical `AGENTS.md` into all harnesses (`contextrot compile --write`) |
| **The ~9.87% Prose Reflex Ceiling** | Rules like *"Never use `as any`"* or *"Never edit `.env`"* stay in markdown prose instead of compiler/linter/hook locks | Computes **`D < N · p · C`** break-even sessions (`CR-LOCK-001`) and emits copy-ready `tsconfig`, ESLint, Husky, and `.claude/settings.json` recipes |
| **Token Bloat & Compaction Amnesia** | Oversized `AGENTS.md` files bloat every turn on large codebases and get evicted during compaction | Runs Turn-2 stale-scar probes (`contextrot prune`) and builds a `<260`-token `<contextrot-anchor>` + `SessionStart` / `PreCompact` hook (`contextrot anchor`) |

---

## 🩹 Before & After

`contextrot` pairs deterministic verification with unambiguous self-healing (`contextrot fix`), cross-harness compilation (`contextrot compile`), and compaction-resilient anchoring (`contextrot anchor`):

<div align="center">

![Before vs After contextrot grounding, lock recipes, and compaction anchor](./assets/repair-comparison.png)

</div>

<details>
<summary><strong>Inspect verified terminal output from <code>node dist/cli.js demo --no-color</code></strong></summary>

```text
=== 1. Auditing Rotted AGENTS.md + CLAUDE.md + .cursor/rules ===
contextrot audit -> ROTTED (Rot Score: 100/100 | Health: 0/100)
Context Files: 3 | Always-Loaded Tokens: ~173/3500 | Total Tokens: ~210
Summary: critical=0 high=5 medium=9 low=1 info=0 | lockedRules=0 unenforcedProse=5 lockNow=5

Discovered Context Files:
  - .cursor/rules/legacy-payments.mdc [cursor, scoped] -> 7 lines, ~37 tokens
  - AGENTS.md [agents, always-loaded] -> 13 lines, ~141 tokens
  - CLAUDE.md [claude, always-loaded] -> 4 lines, ~32 tokens

Findings (15):
  [HIGH] CR-GLOB-001 @ .cursor/rules/legacy-payments.mdc:1: Dead frontmatter glob "src/payments/**/*.ts" matches 0 files in the repository (rule will never activate).
    -> Fix: Update glob pattern to match live repository files or delete this obsolete rule file.
  [HIGH] CR-CMD-001 @ AGENTS.md:4: Stale script command `npm run test:unit`: script "test:unit" is not defined in any package.json.
    -> Fix: Update command to match package.json scripts.
  [HIGH] CR-PATH-001 @ AGENTS.md:5: Stale path reference `src/legacy/session.ts` does not exist in the repository.
    -> Fix: Replace with `src/auth/session.ts`.
  [HIGH] CR-SYM-001 @ AGENTS.md:5: Unresolved AST symbol `verifyOldSession` was not found in repository TypeScript/JS/Python definitions.
    -> Fix: Closest live symbol is `verifyUserSession` in src/auth/session.ts:2.
  [HIGH] CR-CONFLICT-001 @ CLAUDE.md:2: Cross-harness conflict on "package-manager": AGENTS.md:4 (npm) vs CLAUDE.md:2 (yarn).
    -> Fix: Standardize "package-manager" in a canonical AGENTS.md and run `contextrot compile --write` to synchronize all agent harnesses.

=== 2. Deterministic Lock Economics (D < N * p * C) ===
Deterministic Lock & D < N * p * C Analysis
  [LOCK_NOW] TypeScript `any` Prohibition (AGENTS.md:7)
    Directive: Never use `as any` in TypeScript code.
    Economics: D=2m < 25 * (9.87% * 12m) = 29.6m (break-even N*=2 sessions)
    Recipe (eslint.config.mjs / tsconfig.json): '@typescript-eslint/no-explicit-any': 'error'
  [LOCK_NOW] Protected Files Boundary (AGENTS.md:10)
    Directive: Never edit `.env` files directly.
    Economics: D=6m < 25 * (9.87% * 35m) = 86.4m (break-even N*=2 sessions)
    Recipe (.claude/settings.json): { "permissions": { "deny": ["Edit(.env*)", "Write(.env*)"] } }

=== 3. Turn-2 Stale-Scar Prune Probes ===
contextrot prune (Turn-2 Probes) | KEEP=7 UPDATE=3 LOCKED_REDUNDANT=0 STALE_SCAR=2 | Reclaimable: ~31 tokens
  [UPDATE_TARGET] AGENTS.md:4: Use `npm install` and run `npm run test:unit` before every commit.
    -> Replace with: Use `pnpm install` and run `npm run test:unit` before every commit.
  [UPDATE_TARGET] AGENTS.md:5: Session validation lives in `src/legacy/session.ts` via `verifyOldSession`.
    -> Replace with: Session validation lives in `src/auth/session.ts` via `verifyOldSession`.
  [STALE_SCAR] AGENTS.md:6: Required environment variable: `LEGACY_AUTH_SALT` in `.env.example`.

=== 4. Deterministic Auto-Repair (`contextrot fix --write`) ===
contextrot fix (applied) -> 5 action(s) | rot 100 -> 63
  [CR-PM-001] AGENTS.md:4: Replaced "npm install" -> "pnpm install"
  [CR-PM-001] AGENTS.md:4: Replaced "npm run test:unit" -> "pnpm run test:unit"
  [CR-PATH-001] AGENTS.md:5: Replaced "src/legacy/session.ts" -> "src/auth/session.ts"
  [CR-DUP-001] AGENTS.md:12: Removed duplicate directive line
  [CR-PM-001] CLAUDE.md:2: Replaced "yarn test" -> "pnpm test"

=== 5. Synchronizing Cross-Harness Targets (`contextrot compile --write`) ===
contextrot compile (AGENTS.md) -> IN_SYNC
  [OK] claude  -> CLAUDE.md
  [OK] gemini  -> GEMINI.md
  [OK] cursor  -> .cursor/rules/project.mdc
  [OK] copilot -> .github/copilot-instructions.md

=== 6. Post-Compaction Anchor Card (<260 tokens) ===
Compaction Anchor (~110/260 tokens | included=5, dropped=0):

<!-- contextrot-anchor: re-inject after compaction -->
<contextrot-anchor>
PM: pnpm | Verified: `pnpm run typecheck`, `pnpm run build`, `pnpm run lint`, `pnpm run test`
Invariants:
- Never use `as any` in TypeScript code.
- Never use `console.log` in production handlers.
- Always run tests before committing.
- Never edit `.env` files directly.
- Keep domain modules pure and dependency-injected.
</contextrot-anchor>
```

</details>

---

## 🏗️ Architecture

<div align="center">

![contextrot 4-stage verification and compilation architecture](./assets/architecture.png)

</div>

| Module | Responsibility | Key Exports |
| --- | --- | --- |
| [`src/discovery.ts`](./src/discovery.ts) & [`src/parser.ts`](./src/parser.ts) | Multi-harness file discovery, YAML frontmatter parser (`globs`, `paths`, `applyTo`, `alwaysApply`), line-accurate & fence-safe Markdown parser | `discoverContextFiles`, `parseContextDocument`, `parseFrontmatter` |
| [`src/grounding/index.ts`](./src/grounding/index.ts) | Filesystem & lockfile indexer, `package.json` / `Makefile` / `pyproject.toml` reader, **TypeScript Compiler API** + Python symbol/env extractor, enforcement config scanner | `buildCodebaseIndex` |
| [`src/audit/`](./src/audit/engine.ts) | Grounded claim verifier (`CR-PATH`, `CR-CMD`, `CR-PM`, `CR-SYM`, `CR-ENV`, `CR-GLOB`, `CR-BUDGET`, `CR-CONFLICT`) + `D < N · p · C` lock economics analyzer | `auditRepository`, `auditGroundedClaims`, `analyzeDeterministicLocks` |
| [`src/compiler/`](./src/compiler/sync.ts) | Canonical `AGENTS.md` → `CLAUDE.md`, `GEMINI.md`, `.cursor/rules/project.mdc`, `.github/copilot-instructions.md` compiler & `<260`-token compaction anchor builder | `compileHarnessTargets`, `generateCompactionAnchor` |
| [`src/probe/pruner.ts`](./src/probe/pruner.ts) & [`src/repair/fixer.ts`](./src/repair/fixer.ts) | Turn-2 stale-scar probes (`KEEP`, `UPDATE_TARGET`, `LOCKED_REDUNDANT`, `STALE_SCAR`) and unambiguous deterministic auto-repair | `runPruneProbes`, `fixRepositoryContext` |
| [`src/reporters/formatters.ts`](./src/reporters/formatters.ts) | Terminal text, JSON, SARIF 2.1.0, and self-contained dark-mode HTML diagnostic reports | `formatAuditText`, `formatAuditSarif`, `formatAuditHtml` |

---

## ⚡ Quick Start

```bash
git clone https://github.com/md1qamar/contextrot.git
cd contextrot
npm install
npm run typecheck
npm test
node dist/cli.js demo --no-color
```

### CI Gate + Post-Compaction Hook Setup

```yaml
# .github/workflows/contextrot.yml
- name: Audit Agent Context Files
  run: npx contextrot audit . --fail-on high --format sarif --out contextrot.sarif

- name: Verify Cross-Harness Sync
  run: npx contextrot compile . --check
```

Generate a ready-to-paste `.claude/settings.json` `SessionStart` + `PreCompact` re-injection hook:

```bash
npx contextrot anchor . --hook-json
```

---

## 🛠️ CLI Reference

| Command | Purpose | Example |
| --- | --- | --- |
| `contextrot audit [dir]` | Grounded audit (`text` \| `json` \| `sarif` \| `html`) | `node dist/cli.js audit . --format sarif --out contextrot.sarif` |
| `contextrot locks [dir]` | Evaluate `D < N · p · C` lock economics & recipes | `node dist/cli.js locks . --miss-rate 0.0987 --horizon 25` |
| `contextrot compile [dir]` | Compile `AGENTS.md` to all harnesses (`--write` / `--check`) | `node dist/cli.js compile . --write` |
| `contextrot anchor [dir]` | Emit `<260`-token compaction anchor or hook JSON | `node dist/cli.js anchor . --hook-json` |
| `contextrot prune [dir]` | Run Turn-2 stale-scar & lock-redundancy probes | `node dist/cli.js prune .` |
| `contextrot fix [dir]` | Auto-repair moved paths, PM drift, and duplicates | `node dist/cli.js fix . --write` |
| `contextrot demo` | Run end-to-end demo on a synthetic rotted repo | `node dist/cli.js demo --no-color` |

### Useful Flags

- `--format <text|json|sarif|html>`: Output format (`sarif` integrates with GitHub Code Scanning; `html` emits a self-contained dark-mode report).
- `--fail-on <critical|high|medium|low|none>`: Minimum finding severity returning exit code `1` (default: `high`).
- `--budget <tokens>`: Per-file always-loaded token budget (default: `1500`).
- `--max-tokens <tokens>`: Maximum compaction anchor token budget (default: `260`).
- `--miss-rate <float>` / `--horizon <sessions>`: Customize prose miss probability `p` (default `0.0987`) and session horizon `N` (default `25`) in `D < N · p · C`.

---

## 📦 Programmatic API

```ts
import {
  auditRepository,
  compileHarnessTargets,
  fixRepositoryContext,
  formatAuditSarif,
  generateCompactionAnchor,
  runPruneProbes,
} from 'contextrot';

// 1. Audit context files against live TypeScript/Python AST, paths, scripts, and globs
const report = auditRepository('./my-repo', {
  perFileBudgetTokens: 1500,
  proseMissRate: 0.0987,
  sessionHorizon: 25,
});

if (report.verdict === 'ROTTED') {
  const sarif = formatAuditSarif(report);
  console.log(`Rot Score=${report.rotScore}/100, SARIF bytes=${sarif.length}`);
}

// 2. Run Turn-2 prune probes and apply safe deterministic repairs
const prune = runPruneProbes('./my-repo');
const fixed = fixRepositoryContext('./my-repo', { write: true });
console.log(`Reclaimable=~${prune.reclaimableTokens}t, actions=${fixed.actions.length}`);

// 3. Synchronize AGENTS.md across harnesses and emit a post-compaction anchor
const sync = compileHarnessTargets('./my-repo', { write: true });
const anchor = generateCompactionAnchor('./my-repo', { maxTokens: 260 });
console.log(`All harnesses synced=${sync.allInSync}, anchor tokens=${anchor.estimatedTokens}`);
```

---

## 📜 Rule Catalog

| Rule ID | Category | Default Severity | Description |
| --- | --- | --- | --- |
| `CR-PATH-001` | Path / Link | `high` | Referenced file or directory does not exist (suggests unique moved path via basename/Levenshtein) |
| `CR-CMD-001` | Script / Target | `high` | Referenced `npm`/`pnpm`/`yarn`/`bun` script or `make` target is missing from manifests |
| `CR-PM-001` | Package Manager | `medium` | Instruction invokes a different package manager than the repo lockfile |
| `CR-SYM-001` | AST Symbol | `high` / `medium` | Referenced TypeScript/JS/Python symbol missing from AST index (suggests closest live symbol) |
| `CR-ENV-001` | Environment | `medium` | Documented env var absent from `.env.example` and `process.env` / `os.environ` reads |
| `CR-GLOB-001` | Rule Scope | `high` | Frontmatter `globs:` / `paths:` / `applyTo:` pattern matches zero repository files |
| `CR-CONFLICT-001` | Cross-Harness | `high` / `medium` | Conflicting directives across `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, and `.cursor/rules` |
| `CR-BUDGET-001` | Token Budget | `medium` / `high` | Always-loaded context exceeds per-file or combined token budget |
| `CR-BUDGET-002` | Code Dump | `medium` | Embedded fenced code block exceeds 35 lines |
| `CR-DUP-001` | Redundancy | `low` / `info` | Duplicate directive repeated within or across always-loaded files |
| `CR-LOCK-001` | Determinism | `medium` / `low` | Mechanizable guardrail lives only in prose without a deterministic config/hook lock |

---

## 🤖 AI Coding Agent Integration

`contextrot` ships a first-class [`SKILL.md`](./SKILL.md) defining the standard agent verification workflow for Antigravity, Claude Code, Cursor, and Codex when auditing or maintaining repository instruction files.

---

## 📄 License

[MIT](./LICENSE) — Copyright © 2026 `md1qamar`.
