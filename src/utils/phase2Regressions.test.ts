import test from 'node:test';
import assert from 'node:assert/strict';
import { editorJsonToMarkdown, markdownToEditorHtml } from './markdownCodec';
import {
  buildStandaloneHtmlDocument,
  renderMarkdownToHtml,
  toggleTaskCheckboxInMarkdown,
} from './markdownEngine';
import { parseMermaidToCanvas, serializeCanvasToMermaid } from './diagramCanvasModel';
import { extractHeadings } from './docOutline';
import { getPairedThemeForMode, isDarkHex } from './themes';
import { formatKeyboardEvent, normalizeShortcutString } from './shortcuts';
import { findSafeMatches } from '../components/FindReplaceBar';
import {
  sanitizeHexColor,
  sanitizeShortcutsForCloud,
  validateCloudContentSize,
} from '../services/cloudSync';

test('markdownCodec preserves ==highlight==, footnotes, nested task lists, and ordered list indentation/start', () => {
  // ==highlight== round-trip
  const hlHtml = markdownToEditorHtml('重要 ==高亮片段== 内容');
  assert.match(hlHtml, /<mark>高亮片段<\/mark>/);
  const hlMd = editorJsonToMarkdown({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text: '高亮片段', marks: [{ type: 'highlight' }] }],
      },
    ],
  });
  assert.equal(hlMd, '==高亮片段==');

  // Footnote definition with URL is NOT swallowed as a CommonMark link reference
  const fnHtml = markdownToEditorHtml('正文[^1]\n\n[^1]: https://example.com/ref');
  assert.match(fnHtml, /\[\^1\]:/);
  assert.match(fnHtml, /https:\/\/example\.com\/ref/);

  // Nested task lists emit clean nested TipTap taskList / taskItem tags
  const nestedTaskHtml = markdownToEditorHtml('- [ ] 父任务\n  - [x] 子任务');
  assert.match(nestedTaskHtml, /<ul data-type="taskList">/);
  assert.match(nestedTaskHtml, /data-type="taskItem" data-checked="false"/);
  assert.match(nestedTaskHtml, /data-type="taskItem" data-checked="true"/);

  // Ordered list start attribute & >=3 space child indent
  const olMd = editorJsonToMarkdown({
    type: 'doc',
    content: [
      {
        type: 'orderedList',
        attrs: { start: 3 },
        content: [
          {
            type: 'listItem',
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: 'Parent' }] },
              {
                type: 'bulletList',
                content: [
                  {
                    type: 'listItem',
                    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Child' }] }],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  });
  assert.equal(olMd, '3. Parent\n   - Child');
  const reparsedOl = markdownToEditorHtml(olMd);
  assert.match(reparsedOl, /<ol start="3">[\s\S]*<ul>[\s\S]*<li>Child<\/li>/);
});

test('markdownCodec preserves code block blank lines, embedded triple backticks, inline code + link, image escapes, and table alignment', () => {
  const md = editorJsonToMarkdown({
    type: 'doc',
    content: [
      {
        type: 'codeBlock',
        attrs: { language: 'markdown' },
        content: [{ type: 'text', text: 'line1\n\n\n```ts\nconst x = 1;\n```' }],
      },
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'myFn()',
            marks: [
              { type: 'code' },
              { type: 'link', attrs: { href: 'https://example.com/fn' } },
            ],
          },
        ],
      },
      {
        type: 'image',
        attrs: { alt: 'fig [1]', src: './photo (1).png' },
      },
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [
              { type: 'tableHeader', attrs: { textAlign: 'center' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A' }] }] },
              { type: 'tableHeader', attrs: { textAlign: 'right' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'B' }] }] },
            ],
          },
          {
            type: 'tableRow',
            content: [
              { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '1' }] }] },
              { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '2' }] }] },
            ],
          },
        ],
      },
    ],
  });

  // Dynamic 4-backtick fence and preserved triple newline inside code block
  assert.match(md, /````markdown\nline1\n\n\n```ts\nconst x = 1;\n```\n````/);
  // Link preserved around inline code
  assert.match(md, /\[`myFn\(\)`\]\(https:\/\/example\.com\/fn\)/);
  // Escaped brackets and angle-wrapped destination with spaces/parens
  assert.match(md, /!\[fig \\\[1\\\]\]\(<\.\/photo \(1\)\.png>\)/);
  // Table column alignment preserved
  assert.match(md, /\| :---: \| ---: \|/);
});

test('markdownEngine handles nested task lists, dark standalone HTML export, and code-fence-safe task toggling', () => {
  const html = renderMarkdownToHtml('==重要==\n\n- [ ] 外层任务\n  - 内层列表项', { isDark: true });
  assert.match(html, /<mark>重要<\/mark>/);
  assert.match(html, /<label class="md-task-label">[\s\S]*外层任务<\/span><\/label>(?:<\/p>)?\s*<ul>/);

  const standalone = buildStandaloneHtmlDocument('测试文档', html, true);
  assert.match(standalone, /class="dark"/);
  assert.match(standalone, /--md-surface:/);
  assert.match(standalone, /\.hljs-keyword/);

  const withCode = '```md\n- [ ] code example\n```\n\n- [ ] real task\n';
  const toggled = toggleTaskCheckboxInMarkdown(withCode, 0);
  assert.match(toggled, /```md\n- \[ \] code example\n```/);
  assert.match(toggled, /- \[x\] real task/);
});

test('diagramCanvasModel supports hyphenated node IDs and pipe characters in edge labels', () => {
  const parsedHyphen = parseMermaidToCanvas('flowchart LR\n  api-gw["API 网关"] --> auth-svc["鉴权服务"]');
  assert.ok(parsedHyphen);
  assert.equal(parsedHyphen.nodes.length, 2);
  assert.equal(parsedHyphen.edges.length, 1);

  const withPipe = serializeCanvasToMermaid({
    direction: 'LR',
    edgeRouting: 'orthogonal',
    nodes: [
      { id: 'A', label: '入口\n换行', x: 10, y: 10, shape: 'rect', color: '#3B82F6' },
      { id: 'B', label: '出口', x: 260, y: 10, shape: 'rect', color: '#10B981' },
    ],
    edges: [{ id: 'E1', from: 'A', to: 'B', label: 'a | b', style: 'solid', routing: 'orthogonal' }],
  });
  const reparsed = parseMermaidToCanvas(withPipe);
  assert.ok(reparsed);
  assert.equal(reparsed.edges.length, 1);
  assert.equal(reparsed.nodes[0].label, '入口 换行');
});

test('docOutline, themes, shortcuts, FindReplaceBar, and cloudSync handle critical edge cases', () => {
  // docOutline preserves snake_case and respects mismatched fence chars
  const headings = extractHeadings('```md\n~~~\n# fake_heading\n```\n## get_user_id');
  assert.equal(headings.length, 1);
  assert.equal(headings[0].text, 'get_user_id');

  // themes 8-digit RGBA hexToRgb reads RGB not G/B/A
  assert.equal(isDarkHex('#00FF00'), false);
  assert.equal(isDarkHex('#00FF0000'), false);
  assert.equal(getPairedThemeForMode('custom', 'dark'), 'custom');

  // shortcuts handles Ctrl++ and rejects bare Space / Shift+A / undefined
  assert.equal(normalizeShortcutString('Ctrl++'), 'Ctrl++');
  assert.equal(normalizeShortcutString(undefined), '');
  assert.equal(
    formatKeyboardEvent({ key: ' ', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false }),
    null
  );
  assert.equal(
    formatKeyboardEvent({ key: 'A', ctrlKey: false, metaKey: false, shiftKey: true, altKey: false }),
    null
  );

  // FindReplaceBar skips Base64 image payloads and mojian-canvas comments
  const docWithMedia =
    'hello world\n![img](data:image/png;base64,aGVsbG8=)\n%% mojian-canvas: {"hello":1}\nhello again';
  const safeMatches = findSafeMatches(docWithMedia, 'hello', false);
  assert.equal(safeMatches.length, 2);

  // cloudSync content size validator catches oversized CJK docs (> 850KB UTF-8)
  const hugeCjk = '中'.repeat(290_000); // 290k chars < 300k, but 870KB UTF-8 > 850KB
  assert.equal(validateCloudContentSize(hugeCjk).ok, false);
  assert.equal(validateCloudContentSize('正常文档内容').ok, true);
  assert.equal(sanitizeHexColor('url(//evil)', '#FFFFFF'), '#FFFFFF');
  assert.equal(sanitizeHexColor('#1a2b3c', '#FFFFFF'), '#1a2b3c');
  const cleanShortcuts = sanitizeShortcutsForCloud({ bold: 'Ctrl+B', __proto__: 'bad', evilKey: 'X' });
  assert.equal('evilKey' in cleanShortcuts, false);
});
