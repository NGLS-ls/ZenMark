import type { MoJianPlugin } from './pluginApi';

/**
 * Pure Markdown formatting & typography linter utility (preserves blank lines inside fenced code blocks).
 */
export function lintMarkdownIssues(markdown: string): { count: number; summary: string; fixed: string } {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let issues = 0;
  let lastHeadingLevel = 0;
  let openFenceChar: '`' | '~' | null = null;
  let openFenceLen = 0;
  let consecutiveBlankOutsideCode = 0;

  const fixedLines: string[] = [];

  for (const line of lines) {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const ch = marker[0] as '`' | '~';
      const rest = fenceMatch[2].trim();
      if (!openFenceChar) {
        openFenceChar = ch;
        openFenceLen = marker.length;
        consecutiveBlankOutsideCode = 0;
        fixedLines.push(line);
        continue;
      }
      if (ch === openFenceChar && marker.length >= openFenceLen && rest === '') {
        openFenceChar = null;
        openFenceLen = 0;
        consecutiveBlankOutsideCode = 0;
        fixedLines.push(line);
        continue;
      }
    }

    if (openFenceChar) {
      fixedLines.push(line);
      continue;
    }

    let next = line.replace(/[ \t]+$/, '');
    if (next !== line) issues++;

    if (next === '') {
      consecutiveBlankOutsideCode++;
      if (consecutiveBlankOutsideCode > 1) {
        issues++;
        continue;
      }
      fixedLines.push(next);
      continue;
    }
    consecutiveBlankOutsideCode = 0;

    const badHeading = next.match(/^(#{1,6})([^\s#].*)$/);
    if (badHeading) {
      issues++;
      next = `${badHeading[1]} ${badHeading[2]}`;
    }

    const hMatch = next.match(/^(#{1,6})\s+/);
    if (hMatch) {
      const lvl = hMatch[1].length;
      if (lastHeadingLevel > 0 && lvl > lastHeadingLevel + 1) {
        issues++;
      }
      lastHeadingLevel = lvl;
    }

    fixedLines.push(next);
  }

  return {
    count: issues,
    summary: issues === 0 ? '语法规范' : `${issues} 处排版建议`,
    fixed: fixedLines.join('\n'),
  };
}

/**
 * No mock or fake pre-populated plugin catalog items.
 * Users install real plugins via local .json files, remote manifest URLs, or the plugin creator.
 */
export const BUILTIN_PLUGINS: MoJianPlugin[] = [];
