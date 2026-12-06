export type HarnessType =
  | 'agents'
  | 'claude'
  | 'gemini'
  | 'cursor'
  | 'copilot'
  | 'windsurf'
  | 'conventions';

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export type RuleCategory =
  | 'path'
  | 'command'
  | 'package-manager'
  | 'symbol'
  | 'env'
  | 'glob'
  | 'budget'
  | 'conflict'
  | 'duplicate'
  | 'lock';

export interface FrontmatterData {
  raw: Record<string, string | boolean | string[]>;
  globs: string[];
  paths: string[];
  applyTo: string[];
  alwaysApply?: boolean;
  description?: string;
}

export interface CodeBlock {
  lang: string;
  content: string;
  startLine: number;
  endLine: number;
  lineCount: number;
}

export interface InlineSpan {
  text: string;
  line: number;
  col: number;
  contextLine: string;
}

export interface MarkdownLink {
  label: string;
  target: string;
  line: number;
  col: number;
}

export interface DirectiveLine {
  text: string;
  normalized: string;
  line: number;
  heading: string;
  kind: 'prohibition' | 'requirement' | 'workflow' | 'reference';
}

export interface ContextDocument {
  relPath: string;
  absPath: string;
  harness: HarnessType;
  alwaysLoaded: boolean;
  scopeDir: string;
  bytes: number;
  lines: number;
  nonEmptyLines: number;
  estimatedTokens: number;
  frontmatter: FrontmatterData | null;
  bodyStartLine: number;
  headings: Array<{ level: number; text: string; line: number }>;
  codeBlocks: CodeBlock[];
  inlineSpans: InlineSpan[];
  links: MarkdownLink[];
  directives: DirectiveLine[];
  rawContent: string;
  bodyContent: string;
}

export interface PackageManifestInfo {
  relPath: string;
  dir: string;
  name: string;
  scripts: Record<string, string>;
  dependencies: string[];
  devDependencies: string[];
  packageManagerField?: string;
  typeField?: string;
}

export type SymbolKind =
  | 'function'
  | 'class'
  | 'interface'
  | 'type'
  | 'enum'
  | 'const'
  | 'method'
  | 'python-def'
  | 'python-class';

export interface AstSymbolEntry {
  name: string;
  qualifiedName?: string;
  kind: SymbolKind;
  relPath: string;
  line: number;
  exported: boolean;
}

export interface PrettierSummary {
  singleQuote?: boolean;
  semi?: boolean;
  useTabs?: boolean;
  tabWidth?: number;
}

export interface EnforcementConfigSnapshot {
  tsStrict: boolean;
  tsNoImplicitAny: boolean;
  tsNoUnusedLocals: boolean;
  tsNoUnusedParameters: boolean;
  tsNoUncheckedIndexedAccess: boolean;
  hasEslint: boolean;
  eslintRules: Set<string>;
  hasBiome: boolean;
  biomeRules: Set<string>;
  hasPrettier: boolean;
  prettierSummary: PrettierSummary;
  hasPreCommitHook: boolean;
  hookCommands: string[];
  hasClaudeHooks: boolean;
  claudeHookEvents: string[];
  claudeHookMatchers: string[];
  claudeDeniedTools: string[];
  ciWorkflowCommands: string[];
}

export type NodePackageManager = 'pnpm' | 'yarn' | 'bun' | 'npm';
export type PythonPackageManager = 'uv' | 'poetry' | 'pip';
export type TestRunnerKind = 'vitest' | 'jest' | 'node-test' | 'mocha' | 'pytest' | 'playwright';

export interface CodebaseIndex {
  rootDir: string;
  files: string[];
  dirs: string[];
  fileSet: Set<string>;
  dirSet: Set<string>;
  basenameMap: Map<string, string[]>;
  detectedPackageManagers: NodePackageManager[];
  detectedPythonManagers: PythonPackageManager[];
  packageManifests: PackageManifestInfo[];
  allScripts: Map<string, Array<{ manifestRelPath: string; command: string }>>;
  makeTargets: Map<string, string[]>;
  pyScripts: Map<string, string[]>;
  symbols: AstSymbolEntry[];
  symbolMap: Map<string, AstSymbolEntry[]>;
  envVars: Map<string, string[]>;
  detectedTestRunners: TestRunnerKind[];
  enforcement: EnforcementConfigSnapshot;
}

export interface FixReplacement {
  from: string;
  to: string;
  kind: 'path' | 'pm' | 'duplicate';
}

export interface AuditFinding {
  ruleId: string;
  category: RuleCategory;
  severity: Severity;
  file: string;
  line: number;
  col: number;
  message: string;
  evidence: string;
  suggestion?: string;
  autoFixable?: boolean;
  fixReplacement?: FixReplacement;
}

export interface EconomicsCalculation {
  implementationCostD: number;
  perViolationCostC: number;
  proseMissRateP: number;
  crossoverSessionsN: number;
  priority: 'LOCK_NOW' | 'RECOMMENDED' | 'PROSE_OK';
  formulaSummary: string;
}

export interface LockRuleAnalysis {
  ruleKey: string;
  categoryLabel: string;
  proseDirective: string;
  file: string;
  line: number;
  status: 'locked' | 'partial' | 'unenforced-prose' | 'subjective-prose';
  existingLocks: string[];
  recommendedLockTarget?: string;
  recommendedSnippet?: string;
  economics?: EconomicsCalculation;
}

export interface CrossHarnessConflict {
  topic: string;
  severity: Severity;
  claims: Array<{ file: string; line: number; value: string; rawLine: string }>;
  message: string;
  suggestion: string;
}

export interface AuditOptions {
  perFileBudgetTokens?: number;
  totalBudgetTokens?: number;
  proseMissRate?: number;
  sessionHorizon?: number;
  verifySymbols?: boolean;
  verifyEnv?: boolean;
}

export interface AuditReport {
  rootDir: string;
  timestamp: string;
  rotScore: number;
  healthScore: number;
  verdict: 'FRESH' | 'DRIFTING' | 'ROTTED';
  documents: Array<{
    relPath: string;
    harness: HarnessType;
    alwaysLoaded: boolean;
    bytes: number;
    lines: number;
    estimatedTokens: number;
  }>;
  budget: {
    alwaysLoadedTokens: number;
    totalTokens: number;
    perFileBudgetTokens: number;
    totalBudgetTokens: number;
    overBudgetFiles: string[];
  };
  findings: AuditFinding[];
  conflicts: CrossHarnessConflict[];
  lockAnalyses: LockRuleAnalysis[];
  summary: {
    critical: number;
    high: number;
    medium: number;
    low: number;
    info: number;
    totalFindings: number;
    unenforcedProseRules: number;
    lockedRules: number;
    lockNowCount: number;
  };
}

export type TargetHarness = 'claude' | 'gemini' | 'cursor' | 'copilot';

export interface CompileTargetResult {
  harness: TargetHarness;
  relPath: string;
  content: string;
  inSync: boolean;
  existed: boolean;
}

export interface CompileReport {
  sourceRelPath: string;
  targets: CompileTargetResult[];
  allInSync: boolean;
}

export interface AnchorResult {
  markdown: string;
  estimatedTokens: number;
  maxTokens: number;
  itemsIncluded: number;
  itemsDropped: number;
  claudeHookConfig: {
    hooks: {
      SessionStart: Array<{ hooks: Array<{ type: 'command'; command: string }> }>;
      PreCompact: Array<{ hooks: Array<{ type: 'command'; command: string }> }>;
    };
  };
}

export type ProbeClassification =
  | 'KEEP'
  | 'UPDATE_TARGET'
  | 'LOCKED_REDUNDANT'
  | 'STALE_SCAR';

export interface PruneProbeEntry {
  file: string;
  line: number;
  directive: string;
  classification: ProbeClassification;
  reason: string;
  replacement?: string;
  estimatedSavingsTokens: number;
}

export interface PruneReport {
  entries: PruneProbeEntry[];
  counts: Record<ProbeClassification, number>;
  reclaimableTokens: number;
}

export interface FixAction {
  file: string;
  line: number;
  ruleId: string;
  description: string;
  before: string;
  after: string;
}

export interface FixReport {
  applied: boolean;
  actions: FixAction[];
  modifiedFiles: string[];
  beforeReport: AuditReport;
  afterReport: AuditReport;
}
