import type { MoJianPlugin } from './pluginApi';

/**
 * Pure Markdown formatting & typography linter utility.
 */
export function lintMarkdownIssues(markdown: string): { count: number; summary: string; fixed: string } {
  const lines = markdown.split('\n');
  let issues = 0;
  let lastHeadingLevel = 0;
  let inCode = false;

  const fixedLines = lines.map((line) => {
    if (/^\s*(`{3,}|~{3,})/.test(line)) {
      inCode = !inCode;
      return line;
    }
    if (inCode) return line;

    let next = line.replace(/[ \t]+$/, '');
    if (next !== line) issues++;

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

    return next;
  });

  const fixed = fixedLines.join('\n').replace(/\n{3,}/g, '\n\n');
  if (fixed !== fixedLines.join('\n')) issues++;

  return {
    count: issues,
    summary: issues === 0 ? '语法规范' : `${issues} 处排版建议`,
    fixed,
  };
}

/**
 * No mock or fake pre-populated plugin catalog items.
 * Users install real plugins via local .json files, remote manifest URLs, or the plugin creator.
 */
export const BUILTIN_PLUGINS: MoJianPlugin[] = [];
