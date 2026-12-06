<div align="center">

# contextrot

**Zero-LLM `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, and `.cursor/rules` rot detector, TypeScript/Python AST & script grounder, deterministic-lock advisor (`D < N * p * C`), cross-harness compiler, and post-compaction anchor generator.**

<p>
  <a href="https://github.com/md1qamar/contextrot/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/md1qamar/contextrot/ci.yml?branch=main&style=flat-square&label=CI" alt="CI Status" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-10b981?style=flat-square" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D20.0.0-38bdf8?style=flat-square" alt="Node >= 20" />
  <img src="https://img.shields.io/badge/runtime-zero--LLM%20%26%20offline-a78bfa?style=flat-square" alt="Zero-LLM & Offline" />
  <img src="https://img.shields.io/badge/SARIF-2.1.0-f59e0b?style=flat-square" alt="SARIF 2.1.0" />
</p>

</div>

---

## 💡 Why `contextrot`?

Repository instruction files (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.cursor/rules/*.mdc`, `.github/copilot-instructions.md`) quietly rot as codebases evolve. When instructions drift from reality, coding agents waste turns running dead scripts, hunting moved files, obeying contradictory rules across harnesses, or forgetting prose guardrails after context compaction.

| Failure Mode | What Breaks in Production | How `contextrot` Stops It |
| --- | --- | --- |
| **Dead Paths, Scripts & Symbols** | `npm run test:unit` deleted from `package.json`, `src/legacy/session.ts` moved, `verifyOldSession` renamed | Grounds links, shell commands, `.env.example`, and TypeScript Compiler AST / Python symbols against the live repo (`CR-PATH-001`, `CR-CMD-001`, `CR-SYM-001`, `CR-ENV-001`) |
| **Dead Cursor/Claude Globs** | `.cursor/rules/*.mdc` `globs:` or `.claude/rules/*.md` `paths:` match 0 files after a refactor | Evaluates frontmatter globs against live repository files (`CR-GLOB-001`) |
| **Cross-Harness Divergence** | `AGENTS.md` says `npm` + `vitest`, `CLAUDE.md` says `yarn` + `jest`, `.cursorrules` says double quotes | Detects cross-harness contradictions (`CR-CONFLICT-001`) and compiles one canonical `AGENTS.md` across all harnesses (`contextrot compile`) |
| **The 9.87% Prose Reflex Ceiling** | Rules like *"Never use `as any`"* or *"Never edit `.env`"* sit in markdown prose instead of compiler/linter/hook locks | Models **`D < N * p * C`** (`CR-LOCK-001`) and prints exact config snippets (`tsconfig.json`, `eslint`, `.husky`, `.claude/settings.json`) |
| **Context Bloat & Compaction Amnesia** | Multi-thousand-token `AGENTS.md` files crowd context on chonky codebases and get dropped during compaction | Runs Turn-2 prune probes (`contextrot prune`) and builds a `<260`-token `<contextrot-anchor>` + `SessionStart`/`PreCompact` hook (`contextrot anchor`) |

---

## 🏗️ Architecture

<div align="center">

![contextrot 4-stage pipeline](./assets/architecture.svg)

</div>

| Module | Responsibility | Key Exports |
| --- | --- | --- |
| [`src/discovery.ts`](./src/discovery.ts) & [`src/parser.ts`](./src/parser.ts) | Multi-harness file discovery, YAML frontmatter parser (`globs`, `paths`, `applyTo`, `alwaysApply`), line-accurate Markdown parser | `discoverContextFiles`, `parseContextDocument`, `parseFrontmatter` |
| [`src/grounding/index.ts`](./src/grounding/index.ts) | Filesystem/lockfile indexer, `package.json`/`Makefile`/`pyproject.toml` reader, **TypeScript Compiler API** + Python symbol & env extractor, enforcement config scanner | `buildCodebaseIndex` |
| [`src/audit/`](./src/audit/engine.ts) | Grounded claim verifier (`CR-PATH`, `CR-CMD`, `CR-PM`, `CR-SYM`, `CR-ENV`, `CR-GLOB`, `CR-BUDGET`, `CR-CONFLICT`) + `D < N * p * C` lock analyzer | `auditRepository`, `auditGroundedClaims`, `analyzeDeterministicLocks` |
| [`src/compiler/`](./src/compiler/sync.ts) | Canonical `AGENTS.md` -> `CLAUDE.md`, `GEMINI.md`, `.cursor/rules/project.mdc`, `.github/copilot-instructions.md` compiler & `<260`-token anchor builder | `compileHarnessTargets`, `generateCompactionAnchor` |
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

<details>
<summary><strong>Verified terminal output from <code>node dist/cli.js demo --no-color</code></strong></summary>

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
  [LOCK_NOW] TypeScript `any` Prohibition (AGENTS.md:7)
    Economics: D=2m < 25 * (9.87% * 12m) = 29.6m (break-even N*=2 sessions)
    Recipe (eslint.config.mjs / tsconfig.json): '@typescript-eslint/no-explicit-any': 'error'
  [LOCK_NOW] Protected Files Boundary (AGENTS.md:10)
    Economics: D=6m < 25 * (9.87% * 35m) = 86.4m (break-even N*=2 sessions)
    Recipe (.claude/settings.json): { "permissions": { "deny": ["Edit(.env*)", "Write(.env*)"] } }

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

## 🛠️ CLI Reference

| Command | Purpose | Example |
| --- | --- | --- |
| `contextrot audit [dir]` | Grounded audit (`text` \| `json` \| `sarif` \| `html`) | `node dist/cli.js audit . --format sarif --out contextrot.sarif` |
| `contextrot locks [dir]` | Evaluate `D < N * p * C` lock economics & recipes | `node dist/cli.js locks . --miss-rate 0.0987 --horizon 25` |
| `contextrot compile [dir]` | Compile `AGENTS.md` to all harnesses (`--write` / `--check`) | `node dist/cli.js compile . --write` |
| `contextrot anchor [dir]` | Emit `<260`-token compaction anchor or hook JSON | `node dist/cli.js anchor . --hook-json` |
| `contextrot prune [dir]` | Run Turn-2 stale-scar & lock-redundancy probes | `node dist/cli.js prune .` |
| `contextrot fix [dir]` | Auto-repair moved paths, PM drift, and duplicates | `node dist/cli.js fix . --write` |
| `contextrot demo` | Run end-to-end demo on a synthetic rotted repo | `node dist/cli.js demo --no-color` |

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

## 📄 License

[MIT](./LICENSE) — Copyright © 2026 `md1qamar`.
