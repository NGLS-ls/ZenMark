import test from 'node:test';
import assert from 'node:assert/strict';
import { markdownToEditorHtml, editorJsonToMarkdown } from './markdownCodec';
import {
  NODE_HEIGHT,
  alignSelectedNodes,
  beautifyCanvasLayout,
  computeCanvasBounds,
  computeEdgePath,
  createDefaultCanvasState,
  getNodeWidth,
  getNodesInSelectionBox,
  hasPersistedCanvasLayout,
  parseMermaidToCanvas,
  renderCanvasToSvg,
  serializeCanvasToMermaid,
  snapNodeToAlignmentGuides,
  translateSelectedNodes,
} from './diagramCanvasModel';
import { BUILTIN_PLUGINS, lintMarkdownIssues } from '../plugins/builtinPlugins';
import {
  PluginRegistry,
  compileCustomManifest,
  fetchPluginManifestFromUrl,
} from '../plugins/pluginManager';
import { renderMarkdownToHtml } from './markdownEngine';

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

test('markdownCodec preserves Base64 embedded images and auto-linkifies bare URLs', () => {
  const sampleDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const md = `访问 https://github.com/NGLS-ls/ZenMark 查看文档\n\n![截图](${sampleDataUrl})\n`;
  const html = markdownToEditorHtml(md);
  assert.match(html, /<a href="https:\/\/github\.com\/NGLS-ls\/ZenMark">/);
  assert.match(html, /<img src="data:image\/png;base64,iVBORw0KGgo/);

  const serialized = editorJsonToMarkdown({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: '项目主页',
            marks: [{ type: 'link', attrs: { href: 'https://github.com/NGLS-ls/ZenMark' } }],
          },
        ],
      },
      {
        type: 'image',
        attrs: { src: sampleDataUrl, alt: '截图' },
      },
    ],
  });
  assert.match(serialized, /\[项目主页\]\(https:\/\/github\.com\/NGLS-ls\/ZenMark\)/);
  assert.match(serialized, /!\[截图\]\(data:image\/png;base64,/);
});

test('Phase 1 security regressions: math placeholder breakout, CRLF code fences, and plugin manifest hardening', async () => {
  // 1. Math inside image alt and static placeholder injection must NOT break out of HTML attributes
  const breakoutMd = '$x$\n\n![a @@INLINEMATH0@@ $y$ onerror=alert(1)](https://example.com/a.png)';
  const editorHtml = markdownToEditorHtml(breakoutMd);
  assert.doesNotMatch(editorHtml, /alt="[^"]*<span/);
  const renderedHtml = renderMarkdownToHtml(breakoutMd);
  assert.doesNotMatch(renderedHtml, /alt="[^"]*<span/);

  // 2. Windows CRLF code fences containing $$ and $HOME must NOT be corrupted into math blocks
  const crlfMd = '```sh\r\n$$\r\n$HOME+$PATH\r\n$$\r\n```\r\nNext line\r\n';
  const crlfEditorHtml = markdownToEditorHtml(crlfMd);
  assert.doesNotMatch(crlfEditorHtml, /data-type="math-block"/);
  assert.match(crlfEditorHtml, /\$HOME\+\$PATH/);
  const crlfRendered = renderMarkdownToHtml(crlfMd);
  assert.doesNotMatch(crlfRendered, /class="md-math-block"/);

  // 3. Currency like "$5~$10" must NOT be parsed as inline math
  const currencyHtml = markdownToEditorHtml('Price is $5~$10 per month');
  assert.doesNotMatch(currencyHtml, /data-type="inline-math"/);

  // 4. Plugin manifest rejects CSS injection, handles non-string version safely, and blocks SSRF/HTTP
  const nonStringManifest = compileCustomManifest({
    id: 'safe-plugin',
    name: 'Test',
    version: 123 as unknown as string,
    description: 456 as unknown as string,
    snippets: [{ id: 's1', title: 'Hi', description: 99 as unknown as string, content: 'hello' }],
  });
  assert.equal(nonStringManifest.version, '1.0.0');

  assert.throws(() =>
    compileCustomManifest({
      id: 'evil-theme',
      name: 'Evil',
      version: '1.0.0',
      description: 'css inject',
      theme: {
        id: 'minimal-light',
        name: 'Hijack',
        description: '',
        mode: 'light',
        bg: 'url(https://evil.com/x)',
        surface: '#ffffff',
        surfaceAlt: '#ffffff',
        border: '#ffffff',
        text: '#000000',
        muted: '#666666',
        accent: '#0000ff',
        codeBg: '#eeeeee',
      },
    })
  );

  await assert.rejects(() => fetchPluginManifestFromUrl('http://example.com/plugin.json'));
  await assert.rejects(() => fetchPluginManifestFromUrl('https://127.0.0.1/plugin.json'));
  await assert.rejects(() => fetchPluginManifestFromUrl('https://169.254.169.254/latest/meta-data'));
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

  // Beautify in TD aligns varying-width parent & child centers so arrows are dead-straight
  const messyNodes = [
    { id: 'A', label: '起点', x: 30, y: 20, shape: 'pill' as const, color: '#3B82F6' },
    { id: 'B', label: '一个非常长的核心处理节点名称', x: 240, y: 110, shape: 'rect' as const, color: '#10B981' },
    { id: 'C', label: '是否通过?', x: 15, y: 250, shape: 'diamond' as const, color: '#D97706' },
  ];
  const chainEdges = [
    { id: 'E1', from: 'A', to: 'B', label: '', style: 'solid' as const, routing: 'orthogonal' as const },
    { id: 'E2', from: 'B', to: 'C', label: '', style: 'solid' as const, routing: 'orthogonal' as const },
  ];
  const beautifiedTD = beautifyCanvasLayout('TD', messyNodes, chainEdges);
  const bA = beautifiedTD.find((n) => n.id === 'A')!;
  const bB = beautifiedTD.find((n) => n.id === 'B')!;
  const edgeAB = computeEdgePath(
    { x: bA.x, y: bA.y, width: getNodeWidth(bA.label, bA.shape), height: NODE_HEIGHT },
    { x: bB.x, y: bB.y, width: getNodeWidth(bB.label, bB.shape), height: NODE_HEIGHT },
    'orthogonal',
    'TD'
  );
  assert.equal(edgeAB.waypoints.length, 2);
  assert.equal(edgeAB.waypoints[0].x, edgeAB.waypoints[1].x);

  // Magnetic center snapping aligns dragged node within threshold
  const snapped = snapNodeToAlignmentGuides(bA, bA.x + 6, bA.y, beautifiedTD, 10);
  assert.equal(snapped.x, bA.x);
  assert.ok(snapped.guideX !== null);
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

test('diagramCanvasModel persists node coordinates/colors/routing, auto-expands in 4 directions, and supports batch multi-select drag', () => {
  const initial = createDefaultCanvasState();
  // Move N1 into negative top-left territory and change its color & N2 to far bottom-right
  const movedNodes = initial.nodes.map((n) => {
    if (n.id === 'N1') return { ...n, x: -140, y: -90, color: '#EC4899', label: '拖拽起点' };
    if (n.id === 'N2') return { ...n, x: 1120, y: 680, color: '#8B5CF6' };
    return n;
  });
  const customEdges = initial.edges.map((e, i) =>
    i === 0 ? { ...e, routing: 'straight' as const } : e
  );

  const serialized = serializeCanvasToMermaid({
    ...initial,
    nodes: movedNodes,
    edges: customEdges,
  });

  // Must emit Mermaid style lines and mojian-canvas metadata comment
  assert.match(serialized, /style N1 stroke:#EC4899/);
  assert.match(serialized, /%% mojian-canvas:/);

  // Round-trip parse must restore exact coordinates, colors, and per-edge routing
  const restored = parseMermaidToCanvas(serialized);
  assert.ok(restored);
  const rN1 = restored.nodes.find((n) => n.id === 'N1')!;
  const rN2 = restored.nodes.find((n) => n.id === 'N2')!;
  assert.equal(rN1.x, -140);
  assert.equal(rN1.y, -90);
  assert.equal(rN1.color, '#EC4899');
  assert.equal(rN1.label, '拖拽起点');
  assert.equal(rN2.x, 1120);
  assert.equal(rN2.y, 680);
  assert.equal(rN2.color, '#8B5CF6');
  assert.equal(restored.edges[0].routing, 'straight');

  // Auto-expanding canvas bounds expand past negative top-left and positive bottom-right
  const bounds = computeCanvasBounds(movedNodes, 820, 440, 220);
  assert.ok(bounds.minX < -140);
  assert.ok(bounds.minY < -90);
  assert.ok(bounds.minX + bounds.width > 1120 + getNodeWidth(rN2.label, rN2.shape));
  assert.ok(bounds.minY + bounds.height > 680 + NODE_HEIGHT);

  // Marquee hit-test selects intersecting nodes
  const boxSelected = getNodesInSelectionBox(initial.nodes, {
    x1: 20,
    y1: 120,
    x2: 360,
    y2: 240,
  });
  assert.ok(boxSelected.includes('N1'));
  assert.ok(boxSelected.includes('N2'));
  assert.ok(!boxSelected.includes('N4'));

  // Batch translation moves all selected nodes by exact (dx, dy) without clamping at 20
  const origins = new Map<string, { x: number; y: number }>([
    ['N1', { x: initial.nodes[0].x, y: initial.nodes[0].y }],
    ['N2', { x: initial.nodes[1].x, y: initial.nodes[1].y }],
  ]);
  const translated = translateSelectedNodes(initial.nodes, origins, -180, -200);
  assert.equal(translated[0].x, origins.get('N1')!.x - 180);
  assert.equal(translated[0].y, origins.get('N1')!.y - 200);
  assert.equal(translated[1].x, origins.get('N2')!.x - 180);
  assert.equal(translated[1].y, origins.get('N2')!.y - 200);
  assert.equal(translated[2].x, initial.nodes[2].x); // unselected untouched

  // Batch alignment aligns selected nodes horizontally to shared centerY
  const aligned = alignSelectedNodes(
    [
      { id: 'A', label: 'A', x: 50, y: 100, shape: 'rect', color: '#3B82F6' },
      { id: 'B', label: 'B', x: 250, y: 220, shape: 'rect', color: '#3B82F6' },
      { id: 'C', label: 'C', x: 450, y: 360, shape: 'rect', color: '#3B82F6' },
    ],
    new Set(['A', 'B']),
    'centerY'
  );
  assert.equal(aligned[0].y, aligned[1].y);
  assert.equal(aligned[2].y, 360);
});

test('hasPersistedCanvasLayout and renderCanvasToSvg produce exact WYSIWYG SVG matching custom positions, colors, shapes, and XML escaping', () => {
  const plainMermaid = 'flowchart TD\n  A["开始"] --> B["结束"]';
  assert.equal(hasPersistedCanvasLayout(plainMermaid), false);

  const customState = {
    direction: 'TD' as const,
    edgeRouting: 'orthogonal' as const,
    nodes: [
      { id: 'A', label: '主节点 <1> & "A"', x: 300, y: 20, shape: 'pill' as const, color: '#3B82F6' },
      { id: 'D', label: '向上拖拽的分支', x: 40, y: 120, shape: 'rect' as const, color: '#E11D48' },
      { id: 'C', label: '判断节点', x: 300, y: 260, shape: 'diamond' as const, color: '#D97706' },
      { id: 'N6', label: '新节点 6', x: 300, y: 400, shape: 'database' as const, color: '#10B981' },
    ],
    edges: [
      { id: 'E1', from: 'A', to: 'C', label: '主流程', style: 'solid' as const, routing: 'orthogonal' as const },
      { id: 'E2', from: 'C', to: 'D', label: '向上连接', style: 'thick' as const, routing: 'orthogonal' as const },
      { id: 'E3', from: 'C', to: 'N6', label: '', style: 'dashed' as const, routing: 'straight' as const },
    ],
  };

  const serialized = serializeCanvasToMermaid(customState);
  assert.equal(hasPersistedCanvasLayout(serialized), true);

  const restored = parseMermaidToCanvas(serialized);
  assert.ok(restored);
  const svg = renderCanvasToSvg(restored, { isDark: false, idPrefix: 'doc-diag-7' });

  assert.match(svg, /data-mojian-canvas-svg="true"/);
  assert.match(svg, /id="doc-diag-7-arrow"/);
  assert.match(svg, /marker-end="url\(#doc-diag-7-arrow\)"/);
  // Exact custom node coordinates preserved (D at y=120 is ABOVE C at y=260, unlike Dagre auto-layout)
  assert.match(svg, /data-node-id="D" data-node-x="40" data-node-y="120"/);
  assert.match(svg, /data-node-id="C" data-node-x="300" data-node-y="260"/);
  assert.match(svg, /data-node-id="N6" data-node-x="300" data-node-y="400"/);
  // Shapes & custom stroke colors preserved
  assert.match(svg, /<polygon[^>]+stroke="#D97706"/);
  assert.match(svg, /<ellipse[^>]+stroke="#10B981"/);
  assert.match(svg, /stroke="#E11D48"/);
  // XML entities escaped safely (serializeCanvasToMermaid normalizes " -> ' for Mermaid syntax)
  assert.match(svg, /主节点 &lt;1&gt; &amp; &#39;A&#39;/);
  assert.match(renderCanvasToSvg(customState), /主节点 &lt;1&gt; &amp; &quot;A&quot;/);
  // Per-edge routing & style preserved
  assert.match(svg, /data-edge-from="C" data-edge-to="D" data-edge-routing="orthogonal"/);
  assert.match(svg, /data-edge-from="C" data-edge-to="N6" data-edge-routing="straight"/);
  assert.match(svg, /stroke-dasharray="6 4"/);
  assert.match(svg, /向上连接/);
});

