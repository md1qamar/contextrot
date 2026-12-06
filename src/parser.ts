import fs from 'node:fs';
import type { DiscoveredContextFile } from './discovery.js';
import type {
  CodeBlock,
  ContextDocument,
  DirectiveLine,
  FrontmatterData,
  InlineSpan,
  MarkdownLink,
} from './types.js';
import { estimateTokens, normalizeDirectiveText } from './utils.js';

function stripYamlQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseYamlStringArray(value: string): string[] {
  const trimmed = value.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    return inner
      .split(',')
      .map((item) => stripYamlQuotes(item))
      .filter(Boolean);
  }
  if (trimmed.includes(',')) {
    return trimmed
      .split(',')
      .map((item) => stripYamlQuotes(item))
      .filter(Boolean);
  }
  const single = stripYamlQuotes(trimmed);
  return single ? [single] : [];
}

/**
 * Parses leading YAML frontmatter (`--- ... ---`) without external YAML libraries.
 */
export function parseFrontmatter(content: string): {
  frontmatter: FrontmatterData | null;
  bodyContent: string;
  bodyStartLine: number;
} {
  const normalized = content.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n') && normalized !== '---') {
    return { frontmatter: null, bodyContent: normalized, bodyStartLine: 1 };
  }

  const lines = normalized.split('\n');
  let endIndex = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') {
      endIndex = i;
      break;
    }
  }

  if (endIndex === -1) {
    return { frontmatter: null, bodyContent: normalized, bodyStartLine: 1 };
  }

  const raw: Record<string, string | boolean | string[]> = {};
  let activeListKey: string | null = null;

  for (let i = 1; i < endIndex; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (activeListKey && /^\s*-\s+/.test(line)) {
      const item = stripYamlQuotes(line.replace(/^\s*-\s+/, ''));
      const current = raw[activeListKey];
      if (Array.isArray(current)) {
        if (item) current.push(item);
      } else {
        raw[activeListKey] = item ? [item] : [];
      }
      continue;
    }

    activeListKey = null;
    const kvMatch = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kvMatch) continue;

    const key = kvMatch[1];
    const valStr = kvMatch[2].trim();

    if (valStr === '') {
      raw[key] = [];
      activeListKey = key;
    } else if (valStr === 'true' || valStr === 'false') {
      raw[key] = valStr === 'true';
    } else if (valStr.startsWith('[') && valStr.endsWith(']')) {
      raw[key] = parseYamlStringArray(valStr);
    } else {
      raw[key] = stripYamlQuotes(valStr);
    }
  }

  const toList = (v: string | boolean | string[] | undefined): string[] => {
    if (!v) return [];
    if (Array.isArray(v)) return v;
    if (typeof v === 'string') return parseYamlStringArray(v);
    return [];
  };

  const frontmatter: FrontmatterData = {
    raw,
    globs: toList(raw.globs),
    paths: toList(raw.paths),
    applyTo: toList(raw.applyTo),
    alwaysApply: typeof raw.alwaysApply === 'boolean' ? raw.alwaysApply : undefined,
    description: typeof raw.description === 'string' ? raw.description : undefined,
  };

  const bodyLines = lines.slice(endIndex + 1);
  return {
    frontmatter,
    bodyContent: bodyLines.join('\n'),
    bodyStartLine: endIndex + 2,
  };
}

function classifyDirectiveKind(lineText: string): DirectiveLine['kind'] {
  const lower = lineText.toLowerCase();
  if (
    /\b(never|do not|don't|must not|avoid|forbid|prohibit|banned|disallow|no\s+`?(?:any|console|default\s+export))/i.test(
      lower
    )
  ) {
    return 'prohibition';
  }
  if (/\b(always|must|require|ensure|enforce|use\s+|prefer\s+|strictly|keep\s+|follow\s+|maintain\s+)\b/i.test(lower)) {
    return 'requirement';
  }
  if (/\b(run|execute|verify|test|build|lint|typecheck|commit|push|before|after)\b/i.test(lower)) {
    return 'workflow';
  }
  return 'reference';
}

function isImperativeSentence(text: string): boolean {
  return /\b(never|always|must|do not|don't|avoid|prefer|require|ensure|enforce|use|run)\b/i.test(
    text
  );
}

/**
 * Parses a discovered context markdown/MDC file into structured AST-like sections, claims, and budget stats.
 */
export function parseContextDocument(
  file: DiscoveredContextFile,
  contentOverride?: string
): ContextDocument {
  const rawContent = contentOverride ?? fs.readFileSync(file.absPath, 'utf8');
  const normalizedRaw = rawContent.replace(/\r\n/g, '\n');
  const bytes = Buffer.byteLength(rawContent, 'utf8');
  const allLines = normalizedRaw.split('\n');
  const nonEmptyLines = allLines.filter((l) => l.trim().length > 0).length;

  const { frontmatter, bodyContent, bodyStartLine } = parseFrontmatter(normalizedRaw);
  const bodyLines = bodyContent.split('\n');

  const headings: ContextDocument['headings'] = [];
  const codeBlocks: CodeBlock[] = [];
  const inlineSpans: InlineSpan[] = [];
  const links: MarkdownLink[] = [];
  const directives: DirectiveLine[] = [];

  let currentHeading = '(root)';
  let activeFence: { marker: string; lang: string; startLine: number; lines: string[] } | null = null;

  for (let idx = 0; idx < bodyLines.length; idx++) {
    const line = bodyLines[idx];
    const lineNum = bodyStartLine + idx;
    const trimmed = line.trim();

    if (activeFence) {
      const fenceChar = activeFence.marker[0];
      if (
        trimmed.length >= activeFence.marker.length &&
        [...trimmed].every((ch) => ch === fenceChar)
      ) {
        codeBlocks.push({
          lang: activeFence.lang,
          content: activeFence.lines.join('\n'),
          startLine: activeFence.startLine,
          endLine: lineNum,
          lineCount: activeFence.lines.length,
        });
        activeFence = null;
      } else {
        activeFence.lines.push(line);
      }
      continue;
    }

    const fenceMatch = trimmed.match(/^(```+|~~~+)\s*([A-Za-z0-9_-]*)/);
    if (fenceMatch) {
      activeFence = {
        marker: fenceMatch[1].slice(0, 3),
        lang: (fenceMatch[2] || '').toLowerCase(),
        startLine: lineNum,
        lines: [],
      };
      continue;
    }

    const headingMatch = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (headingMatch) {
      currentHeading = headingMatch[2].trim();
      headings.push({
        level: headingMatch[1].length,
        text: currentHeading,
        line: lineNum,
      });
      continue;
    }

    // Skip HTML comment lines such as contextrot markers.
    if (/^<!--[\s\S]*-->$/.test(trimmed)) {
      continue;
    }

    // Extract inline backtick code spans on this line.
    const spanRegex = /`([^`\n]+)`/g;
    let spanMatch: RegExpExecArray | null;
    while ((spanMatch = spanRegex.exec(line)) !== null) {
      inlineSpans.push({
        text: spanMatch[1].trim(),
        line: lineNum,
        col: spanMatch.index + 1,
        contextLine: line,
      });
    }

    // Extract markdown links `[label](target)` (skipping image syntax `![alt](url)`).
    const linkRegex = /(^|[^!])\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    let linkMatch: RegExpExecArray | null;
    while ((linkMatch = linkRegex.exec(line)) !== null) {
      const target = linkMatch[3].trim();
      links.push({
        label: linkMatch[2].trim(),
        target,
        line: lineNum,
        col: linkMatch.index + linkMatch[1].length + 1,
      });
    }

    // Extract bullet directives or standalone imperative sentences.
    const bulletMatch = line.match(/^\s*(?:[-*+]|\d+\.)\s+(.+)$/);
    if (bulletMatch) {
      const directiveText = bulletMatch[1].trim();
      if (directiveText.length >= 4) {
        directives.push({
          text: directiveText,
          normalized: normalizeDirectiveText(directiveText),
          line: lineNum,
          heading: currentHeading,
          kind: classifyDirectiveKind(directiveText),
        });
      }
    } else if (trimmed.length >= 12 && !trimmed.startsWith('>') && !trimmed.startsWith('|') && isImperativeSentence(trimmed)) {
      directives.push({
        text: trimmed,
        normalized: normalizeDirectiveText(trimmed),
        line: lineNum,
        heading: currentHeading,
        kind: classifyDirectiveKind(trimmed),
      });
    }
  }

  // Close unclosed fence gracefully.
  if (activeFence) {
    codeBlocks.push({
      lang: activeFence.lang,
      content: activeFence.lines.join('\n'),
      startLine: activeFence.startLine,
      endLine: bodyStartLine + bodyLines.length - 1,
      lineCount: activeFence.lines.length,
    });
  }

  const alwaysLoaded =
    frontmatter?.alwaysApply !== undefined ? frontmatter.alwaysApply : file.alwaysLoaded;

  return {
    relPath: file.relPath,
    absPath: file.absPath,
    harness: file.harness,
    alwaysLoaded,
    scopeDir: file.scopeDir,
    bytes,
    lines: allLines.length,
    nonEmptyLines,
    estimatedTokens: estimateTokens(rawContent),
    frontmatter,
    bodyStartLine,
    headings,
    codeBlocks,
    inlineSpans,
    links,
    directives,
    rawContent,
    bodyContent,
  };
}
