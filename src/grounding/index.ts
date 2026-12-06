import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { IGNORED_WALK_DIRS } from '../discovery.js';
import type {
  AstSymbolEntry,
  CodebaseIndex,
  EnforcementConfigSnapshot,
  NodePackageManager,
  PackageManifestInfo,
  PrettierSummary,
  PythonPackageManager,
  SymbolKind,
  TestRunnerKind,
} from '../types.js';
import { toPosix } from '../utils.js';

const TS_JS_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);
const MAX_SOURCE_FILE_BYTES = 512 * 1024;

function readTextSafe(filePath: string): string | null {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > MAX_SOURCE_FILE_BYTES) return null;
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

function readJsonSafe(filePath: string): Record<string, unknown> | null {
  const raw = readTextSafe(filePath);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function hasExportModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  const mods = ts.getModifiers(node);
  return Boolean(mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
}

function addSymbol(
  symbols: AstSymbolEntry[],
  symbolMap: Map<string, AstSymbolEntry[]>,
  entry: AstSymbolEntry
): void {
  symbols.push(entry);
  const existing = symbolMap.get(entry.name) || [];
  existing.push(entry);
  symbolMap.set(entry.name, existing);

  if (entry.qualifiedName && entry.qualifiedName !== entry.name) {
    const qExisting = symbolMap.get(entry.qualifiedName) || [];
    qExisting.push(entry);
    symbolMap.set(entry.qualifiedName, qExisting);
  }
}

function addEnvVar(envVars: Map<string, string[]>, name: string, sourceRel: string): void {
  if (!/^[A-Z][A-Z0-9_]{1,}$/.test(name)) return;
  const list = envVars.get(name) || [];
  if (!list.includes(sourceRel)) {
    list.push(sourceRel);
    envVars.set(name, list);
  }
}

function extractTsJsSymbolsAndEnv(
  absPath: string,
  relPath: string,
  symbols: AstSymbolEntry[],
  symbolMap: Map<string, AstSymbolEntry[]>,
  envVars: Map<string, string[]>
): void {
  const content = readTextSafe(absPath);
  if (content === null) return;

  const ext = path.extname(absPath).toLowerCase();
  const scriptKind =
    ext === '.tsx'
      ? ts.ScriptKind.TSX
      : ext === '.jsx'
        ? ts.ScriptKind.JSX
        : ext === '.js' || ext === '.mjs' || ext === '.cjs'
          ? ts.ScriptKind.JS
          : ts.ScriptKind.TS;

  const sf = ts.createSourceFile(absPath, content, ts.ScriptTarget.ES2022, true, scriptKind);

  const lineOf = (pos: number): number => sf.getLineAndCharacterOfPosition(pos).line + 1;

  const recordDecl = (name: string, kind: SymbolKind, pos: number, exported: boolean, qualifiedName?: string) => {
    if (!name) return;
    addSymbol(symbols, symbolMap, {
      name,
      qualifiedName,
      kind,
      relPath,
      line: lineOf(pos),
      exported,
    });
  };

  function visitTopLevelOrNested(node: ts.Node): void {
    if (ts.isSourceFile(node)) {
      ts.forEachChild(node, visitTopLevelOrNested);
      return;
    }

    if (ts.isFunctionDeclaration(node) && node.name) {
      recordDecl(node.name.text, 'function', node.getStart(sf), hasExportModifier(node));
    } else if (ts.isClassDeclaration(node) && node.name) {
      const className = node.name.text;
      const exported = hasExportModifier(node);
      recordDecl(className, 'class', node.getStart(sf), exported);
      for (const member of node.members) {
        if (ts.isMethodDeclaration(member) && ts.isIdentifier(member.name)) {
          recordDecl(
            member.name.text,
            'method',
            member.getStart(sf),
            exported,
            `${className}.${member.name.text}`
          );
        }
      }
    } else if (ts.isInterfaceDeclaration(node)) {
      recordDecl(node.name.text, 'interface', node.getStart(sf), hasExportModifier(node));
    } else if (ts.isTypeAliasDeclaration(node)) {
      recordDecl(node.name.text, 'type', node.getStart(sf), hasExportModifier(node));
    } else if (ts.isEnumDeclaration(node)) {
      recordDecl(node.name.text, 'enum', node.getStart(sf), hasExportModifier(node));
    } else if (ts.isVariableStatement(node)) {
      const exported = hasExportModifier(node);
      for (const decl of node.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) {
          const isArrowOrFn =
            Boolean(decl.initializer) &&
            (ts.isArrowFunction(decl.initializer!) || ts.isFunctionExpression(decl.initializer!));
          recordDecl(
            decl.name.text,
            isArrowOrFn ? 'function' : 'const',
            decl.getStart(sf),
            exported
          );
        }
      }
    }

    // Walk full subtree to discover process.env.X and import.meta.env.X references.
    walkEnvExpressions(node);
  }

  function walkEnvExpressions(node: ts.Node): void {
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name)) {
      const exprText = node.expression.getText(sf);
      if (exprText === 'process.env' || exprText === 'import.meta.env') {
        addEnvVar(envVars, node.name.text, relPath);
      }
    } else if (ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression)) {
      const exprText = node.expression.getText(sf);
      if (exprText === 'process.env' || exprText === 'import.meta.env') {
        addEnvVar(envVars, node.argumentExpression.text, relPath);
      }
    }
    ts.forEachChild(node, walkEnvExpressions);
  }

  visitTopLevelOrNested(sf);
}

function extractPythonSymbolsAndEnv(
  absPath: string,
  relPath: string,
  symbols: AstSymbolEntry[],
  symbolMap: Map<string, AstSymbolEntry[]>,
  envVars: Map<string, string[]>
): void {
  const content = readTextSafe(absPath);
  if (content === null) return;

  const lines = content.split(/\r?\n/);
  let currentClass: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const indent = line.length - line.trimStart().length;
    if (indent === 0) currentClass = null;

    const classMatch = line.match(/^class\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
    if (classMatch) {
      currentClass = classMatch[1];
      addSymbol(symbols, symbolMap, {
        name: currentClass,
        kind: 'python-class',
        relPath,
        line: i + 1,
        exported: !currentClass.startsWith('_'),
      });
      continue;
    }

    const defMatch = line.match(/^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
    if (defMatch) {
      const fnName = defMatch[1];
      addSymbol(symbols, symbolMap, {
        name: fnName,
        kind: 'python-def',
        relPath,
        line: i + 1,
        exported: !fnName.startsWith('_'),
      });
      continue;
    }

    const methodMatch = indent > 0 && currentClass ? line.match(/^\s+(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/) : null;
    if (methodMatch && currentClass) {
      const mName = methodMatch[1];
      addSymbol(symbols, symbolMap, {
        name: mName,
        qualifiedName: `${currentClass}.${mName}`,
        kind: 'method',
        relPath,
        line: i + 1,
        exported: !mName.startsWith('_'),
      });
    }

    const envMatches = line.matchAll(/os\.(?:environ(?:\.get)?|getenv)\s*[\[(]\s*['"]([A-Z][A-Z0-9_]{1,})['"]/g);
    for (const m of envMatches) {
      addEnvVar(envVars, m[1], relPath);
    }
  }
}

function parseMakefileTargets(absPath: string, relPath: string, makeTargets: Map<string, string[]>): void {
  const content = readTextSafe(absPath);
  if (!content) return;
  for (const line of content.split(/\r?\n/)) {
    if (line.startsWith('\t') || line.trim().startsWith('#')) continue;
    const match = line.match(/^([A-Za-z0-9_.-]+)\s*:(?!=)/);
    if (!match) continue;
    const target = match[1];
    if (target.startsWith('.')) continue;
    const list = makeTargets.get(target) || [];
    if (!list.includes(relPath)) list.push(relPath);
    makeTargets.set(target, list);
  }
}

function parsePyproject(
  absPath: string,
  relPath: string,
  pyScripts: Map<string, string[]>,
  runners: Set<TestRunnerKind>
): void {
  const content = readTextSafe(absPath);
  if (!content) return;

  if (/\bpytest\b/i.test(content)) runners.add('pytest');

  const lines = content.split(/\r?\n/);
  let inScripts = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const sectionMatch = trimmed.match(/^\[([^\]]+)\]$/);
    if (sectionMatch) {
      const section = sectionMatch[1].trim();
      inScripts = section === 'project.scripts' || section === 'tool.poetry.scripts';
      continue;
    }
    if (inScripts) {
      const kv = trimmed.match(/^([A-Za-z0-9_.-]+)\s*=/);
      if (kv) {
        const list = pyScripts.get(kv[1]) || [];
        if (!list.includes(relPath)) list.push(relPath);
        pyScripts.set(kv[1], list);
      }
    }
  }
}

function parseEnvExample(absPath: string, relPath: string, envVars: Map<string, string[]>): void {
  const content = readTextSafe(absPath);
  if (!content) return;
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^(?:export\s+)?([A-Z][A-Z0-9_]{1,})\s*=/);
    if (match) addEnvVar(envVars, match[1], relPath);
  }
}

function inspectEnforcementConfigs(
  rootDir: string,
  files: string[],
  packageManifests: PackageManifestInfo[]
): EnforcementConfigSnapshot {
  const snapshot: EnforcementConfigSnapshot = {
    tsStrict: false,
    tsNoImplicitAny: false,
    tsNoUnusedLocals: false,
    tsNoUnusedParameters: false,
    tsNoUncheckedIndexedAccess: false,
    hasEslint: false,
    eslintRules: new Set<string>(),
    hasBiome: false,
    biomeRules: new Set<string>(),
    hasPrettier: false,
    prettierSummary: {},
    hasPreCommitHook: false,
    hookCommands: [],
    hasClaudeHooks: false,
    claudeHookEvents: [],
    claudeHookMatchers: [],
    claudeDeniedTools: [],
    ciWorkflowCommands: [],
  };

  // Inspect tsconfig.json files.
  for (const rel of files) {
    if (path.posix.basename(rel) === 'tsconfig.json') {
      const raw = readTextSafe(path.join(rootDir, rel));
      if (!raw) continue;
      const parsed = ts.parseConfigFileTextToJson(rel, raw);
      const opts = (parsed.config?.compilerOptions || {}) as Record<string, unknown>;
      if (opts.strict === true) {
        snapshot.tsStrict = true;
        snapshot.tsNoImplicitAny = true;
      }
      if (opts.noImplicitAny === true) snapshot.tsNoImplicitAny = true;
      if (opts.noUnusedLocals === true) snapshot.tsNoUnusedLocals = true;
      if (opts.noUnusedParameters === true) snapshot.tsNoUnusedParameters = true;
      if (opts.noUncheckedIndexedAccess === true) snapshot.tsNoUncheckedIndexedAccess = true;
    }
  }

  // Inspect ESLint configs.
  for (const rel of files) {
    const base = path.posix.basename(rel);
    if (/^(eslint\.config\.(?:js|mjs|cjs|ts)|\.eslintrc(?:\.(?:js|cjs|json|yml|yaml))?)$/.test(base)) {
      snapshot.hasEslint = true;
      const content = readTextSafe(path.join(rootDir, rel)) || '';
      const ruleHints = [
        'no-explicit-any',
        'no-console',
        'no-unused-vars',
        'quotes',
        'semi',
        'prefer-const',
        'no-default-export',
        'eqeqeq',
      ];
      for (const hint of ruleHints) {
        if (content.includes(hint) && !new RegExp(`['"]?[^'"]*${hint}['"]?\\s*:\\s*['"]?off['"]?`).test(content)) {
          snapshot.eslintRules.add(hint);
        }
      }
    }
  }

  // Inspect Biome config.
  for (const rel of files) {
    const base = path.posix.basename(rel);
    if (base === 'biome.json' || base === 'biome.jsonc') {
      snapshot.hasBiome = true;
      const content = readTextSafe(path.join(rootDir, rel)) || '';
      for (const rule of ['noExplicitAny', 'noConsole', 'noUnusedVariables', 'noUnusedImports']) {
        if (content.includes(rule)) snapshot.biomeRules.add(rule);
      }
      const quoteMatch = content.match(/"quoteStyle"\s*:\s*"(single|double)"/);
      if (quoteMatch) snapshot.prettierSummary.singleQuote = quoteMatch[1] === 'single';
      const semiMatch = content.match(/"semicolons"\s*:\s*"(always|asNeeded)"/);
      if (semiMatch) snapshot.prettierSummary.semi = semiMatch[1] === 'always';
      const indentStyleMatch = content.match(/"indentStyle"\s*:\s*"(tab|space)"/);
      if (indentStyleMatch) snapshot.prettierSummary.useTabs = indentStyleMatch[1] === 'tab';
    }
  }

  // Inspect Prettier configs.
  for (const rel of files) {
    const base = path.posix.basename(rel);
    if (/^\.prettierrc(?:\.(?:json|js|cjs|mjs))?$/.test(base) || base === 'prettier.config.js') {
      snapshot.hasPrettier = true;
      const jsonObj = base.endsWith('.json') || base === '.prettierrc' ? readJsonSafe(path.join(rootDir, rel)) : null;
      if (jsonObj) {
        if (typeof jsonObj.singleQuote === 'boolean') snapshot.prettierSummary.singleQuote = jsonObj.singleQuote;
        if (typeof jsonObj.semi === 'boolean') snapshot.prettierSummary.semi = jsonObj.semi;
        if (typeof jsonObj.useTabs === 'boolean') snapshot.prettierSummary.useTabs = jsonObj.useTabs;
        if (typeof jsonObj.tabWidth === 'number') snapshot.prettierSummary.tabWidth = jsonObj.tabWidth;
      }
    }
  }

  // Inspect Husky / pre-commit / lint-staged.
  for (const rel of files) {
    if (rel.startsWith('.husky/') && !rel.startsWith('.husky/_/') && path.posix.basename(rel) !== '.gitignore') {
      snapshot.hasPreCommitHook = true;
      const content = readTextSafe(path.join(rootDir, rel));
      if (content) {
        for (const l of content.split(/\r?\n/)) {
          const t = l.trim();
          if (t && !t.startsWith('#')) snapshot.hookCommands.push(t);
        }
      }
    }
    if (rel === '.pre-commit-config.yaml' || rel === '.pre-commit-config.yml') {
      snapshot.hasPreCommitHook = true;
      const content = readTextSafe(path.join(rootDir, rel));
      if (content) snapshot.hookCommands.push(content);
    }
  }

  for (const pkg of packageManifests) {
    const rawPkg = readJsonSafe(path.join(rootDir, pkg.relPath));
    if (rawPkg && rawPkg['lint-staged'] && typeof rawPkg['lint-staged'] === 'object') {
      snapshot.hasPreCommitHook = true;
      snapshot.hookCommands.push(JSON.stringify(rawPkg['lint-staged']));
    }
  }

  // Inspect Claude Code settings hooks & deny permissions.
  for (const rel of files) {
    if (rel === '.claude/settings.json' || rel === '.claude/settings.local.json') {
      const obj = readJsonSafe(path.join(rootDir, rel));
      if (!obj) continue;
      if (obj.hooks && typeof obj.hooks === 'object') {
        snapshot.hasClaudeHooks = true;
        for (const [ev, entries] of Object.entries(obj.hooks as Record<string, unknown>)) {
          if (!snapshot.claudeHookEvents.includes(ev)) snapshot.claudeHookEvents.push(ev);
          if (Array.isArray(entries)) {
            for (const entry of entries) {
              if (entry && typeof entry === 'object' && typeof (entry as Record<string, unknown>).matcher === 'string') {
                snapshot.claudeHookMatchers.push(String((entry as Record<string, unknown>).matcher));
              }
            }
          }
        }
      }
      const perms = obj.permissions as Record<string, unknown> | undefined;
      if (perms && Array.isArray(perms.deny)) {
        for (const item of perms.deny) {
          if (typeof item === 'string') snapshot.claudeDeniedTools.push(item);
        }
      }
    }
  }

  // Inspect GitHub Actions workflows for deterministic CI verification commands.
  for (const rel of files) {
    if (rel.startsWith('.github/workflows/') && (rel.endsWith('.yml') || rel.endsWith('.yaml'))) {
      const content = readTextSafe(path.join(rootDir, rel));
      if (!content) continue;
      for (const line of content.split(/\r?\n/)) {
        const runMatch = line.match(/^\s*-?\s*run\s*:\s*(.+)$/);
        if (runMatch) snapshot.ciWorkflowCommands.push(runMatch[1].trim());
      }
    }
  }

  return snapshot;
}

/**
 * Builds an offline deterministic index of files, manifests, scripts, AST symbols, env vars, and enforcement configs.
 */
export function buildCodebaseIndex(rootDir: string): CodebaseIndex {
  const absRoot = path.resolve(rootDir);
  const files: string[] = [];
  const dirs: string[] = [];
  const fileSet = new Set<string>();
  const dirSet = new Set<string>();
  const basenameMap = new Map<string, string[]>();

  function walk(currentDir: string): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (IGNORED_WALK_DIRS.has(entry.name)) continue;
        const absSub = path.join(currentDir, entry.name);
        const relSub = toPosix(path.relative(absRoot, absSub));
        dirs.push(relSub);
        dirSet.add(relSub);
        walk(absSub);
        continue;
      }
      if (!entry.isFile()) continue;
      const absFile = path.join(currentDir, entry.name);
      const relFile = toPosix(path.relative(absRoot, absFile));
      files.push(relFile);
      fileSet.add(relFile);
      const base = path.posix.basename(relFile);
      const list = basenameMap.get(base) || [];
      list.push(relFile);
      basenameMap.set(base, list);
    }
  }

  walk(absRoot);
  files.sort();
  dirs.sort();

  const packageManagersSet = new Set<NodePackageManager>();
  const pythonManagersSet = new Set<PythonPackageManager>();
  if (fileSet.has('pnpm-lock.yaml')) packageManagersSet.add('pnpm');
  if (fileSet.has('yarn.lock')) packageManagersSet.add('yarn');
  if (fileSet.has('bun.lock') || fileSet.has('bun.lockb')) packageManagersSet.add('bun');
  if (fileSet.has('package-lock.json')) packageManagersSet.add('npm');

  if (fileSet.has('uv.lock')) pythonManagersSet.add('uv');
  if (fileSet.has('poetry.lock')) pythonManagersSet.add('poetry');
  if (fileSet.has('requirements.txt')) pythonManagersSet.add('pip');

  const packageManifests: PackageManifestInfo[] = [];
  const allScripts = new Map<string, Array<{ manifestRelPath: string; command: string }>>();
  const makeTargets = new Map<string, string[]>();
  const pyScripts = new Map<string, string[]>();
  const symbols: AstSymbolEntry[] = [];
  const symbolMap = new Map<string, AstSymbolEntry[]>();
  const envVars = new Map<string, string[]>();
  const runnersSet = new Set<TestRunnerKind>();

  for (const rel of files) {
    const abs = path.join(absRoot, rel);
    const base = path.posix.basename(rel);

    if (base === 'package.json') {
      const obj = readJsonSafe(abs);
      if (obj) {
        const scriptsObj = (obj.scripts && typeof obj.scripts === 'object' ? obj.scripts : {}) as Record<string, unknown>;
        const scripts: Record<string, string> = {};
        for (const [k, v] of Object.entries(scriptsObj)) {
          if (typeof v === 'string') {
            scripts[k] = v;
            const list = allScripts.get(k) || [];
            list.push({ manifestRelPath: rel, command: v });
            allScripts.set(k, list);
          }
        }
        const deps = obj.dependencies && typeof obj.dependencies === 'object' ? Object.keys(obj.dependencies) : [];
        const devDeps =
          obj.devDependencies && typeof obj.devDependencies === 'object' ? Object.keys(obj.devDependencies) : [];
        const pmField = typeof obj.packageManager === 'string' ? obj.packageManager : undefined;
        if (pmField) {
          if (pmField.startsWith('pnpm@')) packageManagersSet.add('pnpm');
          else if (pmField.startsWith('yarn@')) packageManagersSet.add('yarn');
          else if (pmField.startsWith('bun@')) packageManagersSet.add('bun');
          else if (pmField.startsWith('npm@')) packageManagersSet.add('npm');
        }

        const allDepNames = new Set([...deps, ...devDeps]);
        if (allDepNames.has('vitest')) runnersSet.add('vitest');
        if (allDepNames.has('jest') || allDepNames.has('@jest/globals')) runnersSet.add('jest');
        if (allDepNames.has('mocha')) runnersSet.add('mocha');
        if (allDepNames.has('@playwright/test') || allDepNames.has('playwright')) runnersSet.add('playwright');
        const allScriptCmds = Object.values(scripts).join(' ');
        if (/\bnode\s+--test\b/.test(allScriptCmds)) runnersSet.add('node-test');
        if (/\bvitest\b/.test(allScriptCmds)) runnersSet.add('vitest');
        if (/\bjest\b/.test(allScriptCmds)) runnersSet.add('jest');

        packageManifests.push({
          relPath: rel,
          dir: path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel),
          name: typeof obj.name === 'string' ? obj.name : rel,
          scripts,
          dependencies: deps,
          devDependencies: devDeps,
          packageManagerField: pmField,
          typeField: typeof obj.type === 'string' ? obj.type : undefined,
        });
      }
    } else if (base === 'Makefile' || base === 'makefile') {
      parseMakefileTargets(abs, rel, makeTargets);
    } else if (base === 'pyproject.toml') {
      parsePyproject(abs, rel, pyScripts, runnersSet);
    } else if (/^\.env\.(example|sample|template)$/i.test(base)) {
      parseEnvExample(abs, rel, envVars);
    } else if (TS_JS_EXTENSIONS.has(path.posix.extname(rel).toLowerCase())) {
      extractTsJsSymbolsAndEnv(abs, rel, symbols, symbolMap, envVars);
    } else if (path.posix.extname(rel).toLowerCase() === '.py') {
      extractPythonSymbolsAndEnv(abs, rel, symbols, symbolMap, envVars);
    }
  }

  const enforcement = inspectEnforcementConfigs(absRoot, files, packageManifests);

  return {
    rootDir: absRoot,
    files,
    dirs,
    fileSet,
    dirSet,
    basenameMap,
    detectedPackageManagers: [...packageManagersSet],
    detectedPythonManagers: [...pythonManagersSet],
    packageManifests,
    allScripts,
    makeTargets,
    pyScripts,
    symbols,
    symbolMap,
    envVars,
    detectedTestRunners: [...runnersSet],
    enforcement,
  };
}
