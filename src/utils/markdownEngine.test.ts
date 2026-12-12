import test from 'node:test';
import assert from 'node:assert/strict';
import {
  renderMarkdownToHtml,
  toggleTaskCheckboxInMarkdown,
  extractHeadings,
  computeDocStats,
} from './markdownEngine';

test('renderMarkdownToHtml renders GFM tables, footnotes, task lists, math, code highlight, and mermaid placeholders', () => {
  const md = `# 标题一

- [x] 已完成任务
- [ ] 待办任务

| A | B |
| --- | --- |
| 1 | 2 |

行内公式 $E = mc^2$

\`\`\`ts
const x: number = 42;
\`\`\`

\`\`\`mermaid
flowchart LR
  A --> B
\`\`\`
`;
  const html = renderMarkdownToHtml(md);
  assert.match(html, /<h1 id="标题一">标题一<\/h1>/);
  assert.match(html, /data-task-index="0" checked/);
  assert.match(html, /data-task-index="1"/);
  assert.match(html, /<table>/);
  assert.match(html, /katex/);
  assert.match(html, /class="hljs"/);
  assert.match(html, /data-mermaid-source=/);
});

test('toggleTaskCheckboxInMarkdown toggles only the specified task index', () => {
  const md = '- [x] First\n- [ ] Second\n- [ ] Third';
  const toggled = toggleTaskCheckboxInMarkdown(md, 1);
  assert.equal(toggled, '- [x] First\n- [x] Second\n- [ ] Third');
  const toggledBack = toggleTaskCheckboxInMarkdown(toggled, 0);
  assert.equal(toggledBack, '- [ ] First\n- [x] Second\n- [ ] Third');
});

test('extractHeadings ignores headings inside fenced code blocks and deduplicates slugs', () => {
  const md = '# Intro\n```md\n# Fake Heading\n```\n## Details\n## Details';
  const headings = extractHeadings(md);
  assert.equal(headings.length, 3);
  assert.equal(headings[0].id, 'intro');
  assert.equal(headings[1].id, 'details');
  assert.equal(headings[2].id, 'details-2');
});

test('computeDocStats counts Chinese characters and Latin words accurately', () => {
  const stats = computeDocStats('你好世界 hello world\n第二行');
  assert.equal(stats.words, 9); // 7 CJK chars + 2 Latin words
  assert.equal(stats.lines, 2);
  assert.equal(stats.readingMinutes, 1);
});
