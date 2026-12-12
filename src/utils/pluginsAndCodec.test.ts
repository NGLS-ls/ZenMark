import test from 'node:test';
import assert from 'node:assert/strict';
import { markdownToEditorHtml, editorJsonToMarkdown } from './markdownCodec';
import {
  computeEdgePath,
  createDefaultCanvasState,
  parseMermaidToCanvas,
  serializeCanvasToMermaid,
} from './diagramCanvasModel';
import { BUILTIN_PLUGINS, lintMarkdownIssues } from '../plugins/builtinPlugins';
import { PluginRegistry, compileCustomManifest } from '../plugins/pluginManager';

test('markdownToEditorHtml converts GFM tables, task lists, inline/block math, and mermaid fences', () => {
  const md = `# 标题一

行内公式 $E = mc^2$ 测试

- [x] 已完成
- [ ] 待办

| A | B |
| --- | --- |
| 1 | 2 |

$$
a^2 + b^2 = c^2
$$

\`\`\`mermaid
flowchart LR
  A["起点"] --> B["终点"]
\`\`\`
`;
  const html = markdownToEditorHtml(md);
  assert.match(html, /<h1>标题一<\/h1>/);
  assert.match(html, /data-type="inline-math"/);
  assert.match(html, /data-type="taskList"/);
  assert.match(html, /data-checked="true"/);
  assert.match(html, /<table>/);
  assert.match(html, /data-type="math-block"/);
  assert.match(html, /data-type="mermaid-block"/);
});

test('editorJsonToMarkdown serializes TipTap JSON including inlineMath back to clean GFM Markdown', () => {
  const md = editorJsonToMarkdown({
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '章节' }] },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: '普通' },
          { type: 'text', text: '加粗', marks: [{ type: 'bold' }] },
          { type: 'inlineMath', attrs: { tex: 'E = mc^2' } },
        ],
      },
      {
        type: 'taskList',
        content: [
          {
            type: 'taskItem',
            attrs: { checked: true },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: '完成任务' }] }],
          },
        ],
      },
      { type: 'mermaidBlock', attrs: { code: 'flowchart LR\n  A --> B' } },
      { type: 'mathBlock', attrs: { tex: 'a^2 + b^2 = c^2' } },
    ],
  });
  assert.match(md, /^## 章节/);
  assert.match(md, /普通\*\*加粗\*\*\$E = mc\^2\$/);
  assert.match(md, /- \[x\] 完成任务/);
  assert.match(md, /```mermaid\nflowchart LR/);
  assert.match(md, /\$\$\na\^2 \+ b\^2 = c\^2\n\$\$/);
});

test('diagramCanvasModel computes orthogonal right-angle polyline connectors and round-trips Mermaid stepAfter', () => {
  // Diagonal side branch: right port -> horizontal -> 90° bend -> top port (exact L-elbow)
  const elbow = computeEdgePath(
    { x: 100, y: 100, width: 160, height: 54 },
    { x: 400, y: 260, width: 140, height: 54 },
    'orthogonal',
    'TD'
  );
  assert.equal(elbow.waypoints.length, 3);
  assert.equal(elbow.waypoints[0].x, 260); // right border of source
  assert.equal(elbow.waypoints[0].y, 127); // vertical center of source
  assert.equal(elbow.waypoints[1].x, 470); // horizontal center of target
  assert.equal(elbow.waypoints[1].y, 127); // 90° elbow corner
  assert.equal(elbow.waypoints[2].x, 470); // top border center of target
  assert.ok(elbow.d.includes('Q ')); // rounded right-angle bend

  const straight = computeEdgePath(
    { x: 100, y: 100, width: 160, height: 54 },
    { x: 400, y: 260, width: 140, height: 54 },
    'straight',
    'TD'
  );
  assert.equal(straight.waypoints.length, 2);

  const initial = createDefaultCanvasState();
  const mermaidCode = serializeCanvasToMermaid(initial);
  assert.match(mermaidCode, /'curve': 'stepAfter'/);
  assert.match(mermaidCode, /flowchart LR/);
  assert.match(mermaidCode, /N3\{"开启云同步\?"\}/);

  const parsed = parseMermaidToCanvas(mermaidCode);
  assert.ok(parsed);
  assert.equal(parsed.direction, 'LR');
  assert.equal(parsed.edgeRouting, 'orthogonal');
  assert.equal(parsed.nodes.length, 5);
  assert.equal(parsed.edges.length, 4);
});

test('PluginRegistry starts empty without mock plugins and loads real user-installed manifests cleanly', () => {
  assert.equal(BUILTIN_PLUGINS.length, 0);

  const registry = new PluginRegistry();
  assert.equal(registry.getAllPlugins().length, 0);
  assert.equal(registry.getSlashCommands().length, 0);

  const custom = compileCustomManifest({
    id: 'my-snippet',
    name: '我的自定义命令',
    version: '1.0.0',
    description: '用户自主创建的真实插件',
    snippets: [{ id: 's1', title: '签名', description: '插入签名', content: '\n— 墨简\n' }],
  });
  registry.register(custom, true);
  assert.equal(registry.getAllPlugins().length, 1);
  assert.ok(registry.getSlashCommands().some((c) => c.id === 'my-snippet:s1'));

  registry.setEnabled('my-snippet', false);
  assert.equal(registry.getSlashCommands().length, 0);

  const lint = lintMarkdownIssues('#缺少空格\n\n\n\n正文  ');
  assert.ok(lint.count >= 2);
  assert.equal(lint.fixed, '# 缺少空格\n\n正文');
});
