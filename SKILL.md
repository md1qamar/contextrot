---
name: contextrot
description: Audit AGENTS.md, CLAUDE.md, GEMINI.md, and .cursor/rules for codebase drift (broken paths, missing scripts, dead globs, unresolved TS/Python AST symbols, cross-harness conflicts), evaluate prose rules against deterministic locks (D < N*p*C), compile synchronized harness files, and emit <260-token post-compaction anchors.
---

# contextrot — Keep Agent Context Grounded & Fresh

Use `contextrot` before modifying or trusting repository instruction files (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.cursor/rules/*.mdc`, `.github/copilot-instructions.md`) so coding agents never act on stale commands, moved paths, deleted symbols, or contradicting harness rules.

## Agent Workflow

1. **Audit repository context files against live ground truth**:
   ```bash
   npx contextrot audit . --fail-on high
   npx contextrot audit . --format sarif --out contextrot.sarif
   ```
   Resolve any reported findings:
   - `CR-PATH-001` / `CR-GLOB-001`: Update broken paths or dead Cursor/Claude rule globs.
   - `CR-CMD-001` / `CR-PM-001`: Align package manager (`pnpm`/`npm`/`yarn`/`bun`) and script names with `package.json` / `Makefile`.
   - `CR-SYM-001` / `CR-ENV-001`: Update renamed TypeScript/Python AST symbols and `.env.example` keys.
   - `CR-CONFLICT-001`: Eliminate cross-harness contradictions between `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, and `.cursor/rules`.

2. **Convert high-miss prose rules into deterministic locks (`D < N * p * C`)**:
   ```bash
   npx contextrot locks .
   ```
   Apply recommended recipes in `tsconfig.json`, `eslint.config.mjs`, `biome.json`, `.husky/pre-commit`, or `.claude/settings.json` for `LOCK_NOW` rules instead of repeating brittle prose rules.

3. **Run Turn-2 prune probes & safe auto-fixes**:
   ```bash
   npx contextrot prune .
   npx contextrot fix . --write
   ```

4. **Compile canonical `AGENTS.md` across all agent harnesses & generate a post-compaction anchor**:
   ```bash
   npx contextrot compile . --write
   npx contextrot anchor . --max-tokens 260 --raw
   ```
