import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeEditorScrollState } from './editorScrollUtils';
import { buildStateDiagramFallback } from './mermaidRender';
import {
  hasAdvancedFlowchartSyntax,
  parseMermaidToCanvas,
  wrapCanvasNodeLabel,
} from './diagramCanvasModel';
import {
  clampLightboxZoom,
  computeFittedSvgBox,
  parseSvgIntrinsicSize,
  stepLightboxZoom,
  wheelLightboxZoom,
} from './lightboxUtils';
import {
  dedupeLocalDocs,
  mergeHydratedDocs,
  normalizeLocalFilePath,
  upsertLocalMarkdownFiles,
} from '../services/localDocStore';
import type { MarkdownDoc } from '../types/editor';

describe('editorScrollUtils, localDocStore dedupe & mermaidRender', () => {
  it('hides scroll jump button when document does not meaningfully overflow', () => {
    assert.deepEqual(computeEditorScrollState(0, 800, 800), {
      visible: false,
      direction: 'bottom',
      target: 'bottom',
    });
    assert.deepEqual(computeEditorScrollState(0, 860, 800), {
      visible: false,
      direction: 'bottom',
      target: 'bottom',
    });
  });

  it('shows bottom arrow while above bottom and flips to top when at bottom without cursor', () => {
    assert.deepEqual(computeEditorScrollState(0, 4000, 800, null), {
      visible: true,
      direction: 'bottom',
      target: 'bottom',
    });
    assert.deepEqual(computeEditorScrollState(1500, 4000, 800, 1600), {
      visible: true,
      direction: 'bottom',
      target: 'bottom',
    });
    assert.deepEqual(computeEditorScrollState(3159, 4000, 800, null), {
      visible: true,
      direction: 'bottom',
      target: 'bottom',
    });
    assert.deepEqual(computeEditorScrollState(3160, 4000, 800, null), {
      visible: true,
      direction: 'top',
      target: 'top',
    });
    assert.deepEqual(computeEditorScrollState(3200, 4000, 800, null), {
      visible: true,
      direction: 'top',
      target: 'top',
    });
  });

  it('jumps Up arrow to active cursor when cursor is above the bottom section, or to top when cursor is near bottom', () => {
    // At bottom (scrollTop=3200, scrollHeight=4000, clientHeight=800 -> bottom zone is [3200, 4000])
    // Case 1: cursor in middle of document (y=1500, NOT near bottom) -> jump to cursor
    const toCursor = computeEditorScrollState(3200, 4000, 800, 1500);
    assert.equal(toCursor.visible, true);
    assert.equal(toCursor.direction, 'top');
    assert.equal(toCursor.target, 'cursor');
    assert.equal(toCursor.cursorTargetScrollTop, 1220);

    // Case 2: cursor inside bottom-most portion (y=3600, near bottom) -> jump to document top
    const toTopFromBottomCursor = computeEditorScrollState(3200, 4000, 800, 3600);
    assert.deepEqual(toTopFromBottomCursor, {
      visible: true,
      direction: 'top',
      target: 'top',
    });

    // Case 3: cursor right at top of document (y=80) -> equivalent to top
    const toTopFromTopCursor = computeEditorScrollState(3200, 4000, 800, 80);
    assert.deepEqual(toTopFromTopCursor, {
      visible: true,
      direction: 'top',
      target: 'top',
    });
  });

  it('deduplicates repeatedly opened desktop files regardless of path casing, slashes, or cloud-stripped filePath', () => {
    assert.equal(
      normalizeLocalFilePath('\\\\?\\C:\\Users\\Demo\\Desktop\\idea,plan&implement.md'),
      normalizeLocalFilePath('c:/users/demo/desktop/idea,plan&implement.md')
    );

    const legacyDocs: MarkdownDoc[] = [
      {
        id: 'doc-a',
        title: 'idea,plan&implement',
        folder: '本地文件',
        pinned: false,
        tags: [],
        createdAt: 100,
        updatedAt: 100,
        content: 'old v1',
        // Simulates a cloud-synced copy whose filePath was stripped
      },
      {
        id: 'doc-b',
        title: 'idea,plan&implement',
        folder: '本地文件',
        pinned: true,
        tags: ['work'],
        createdAt: 200,
        updatedAt: 200,
        content: 'old v2',
        filePath: 'C:\\Users\\Demo\\Desktop\\idea,plan&implement.md',
      },
      {
        id: 'doc-other',
        title: '01-大纲',
        folder: '本地文件',
        pinned: false,
        tags: [],
        createdAt: 150,
        updatedAt: 150,
        content: 'outline',
        filePath: 'C:\\Users\\Demo\\Desktop\\01-大纲.md',
      },
    ];

    const res1 = upsertLocalMarkdownFiles(
      legacyDocs,
      [
        {
          filePath: 'c:/users/demo/desktop/idea,plan&implement.md',
          name: 'idea,plan&implement',
          content: 'fresh content v3',
        },
      ],
      500
    );

    assert.equal(res1.docs.length, 2);
    assert.equal(res1.activeDocId, 'doc-b');
    assert.deepEqual(res1.removedDuplicateIds, ['doc-a']);
    const matched = res1.docs.find((d) => d.id === 'doc-b')!;
    assert.equal(matched.content, 'fresh content v3');
    assert.equal(matched.pinned, true);

    // Opening the exact same file again stays strictly unique (count remains 2)
    const res2 = upsertLocalMarkdownFiles(
      res1.docs,
      [
        {
          filePath: '\\\\?\\C:\\Users\\Demo\\Desktop\\idea,plan&implement.md',
          name: 'idea,plan&implement',
          content: 'fresh content v4',
        },
      ],
      600
    );
    assert.equal(res2.docs.length, 2);
    assert.equal(res2.activeDocId, 'doc-b');
    assert.equal(res2.removedDuplicateIds.length, 0);
  });

  it('mergeHydratedDocs preserves filePath and collapses duplicate local-file IDs from cold-start races', () => {
    const current: MarkdownDoc[] = [
      {
        id: 'doc-new',
        title: 'report',
        folder: '本地文件',
        pinned: false,
        tags: [],
        createdAt: 500,
        updatedAt: 500,
        content: 'latest',
        filePath: 'D:\\docs\\report.md',
      },
    ];
    const idb: MarkdownDoc[] = [
      {
        id: 'doc-old',
        title: 'report',
        folder: '本地文件',
        pinned: true,
        tags: [],
        createdAt: 100,
        updatedAt: 100,
        content: 'older',
        filePath: 'd:/docs/report.md',
      },
    ];

    const merged = mergeHydratedDocs(current, idb);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].id, 'doc-new');
    assert.equal(merged[0].content, 'latest');
    assert.equal(merged[0].pinned, true);
    assert.equal(dedupeLocalDocs(merged).removedIds.length, 0);
  });

  it('rewrites Rust/C++ scope colons in stateDiagram-v2 transition labels without touching other diagrams', () => {
    const stateDiagram = [
      'stateDiagram-v2',
      '    [*] --> Evaluated : "HostCommand::Alert(rev)"',
      '    Visible --> HiddenFullscreen : "Foreground::Fullscreen [policy.fullscreen] / 150ms"',
    ].join('\n');

    const fallback = buildStateDiagramFallback(stateDiagram);
    assert.ok(fallback);
    assert.ok(!fallback.includes('::'));
    assert.ok(fallback.includes('HostCommand\u2236\u2236Alert(rev)'));
    assert.ok(fallback.includes('Foreground\u2236\u2236Fullscreen'));

    assert.equal(
      buildStateDiagramFallback('flowchart LR\n  A["HostCommand::Alert"] --> B'),
      null
    );
  });

  it('preserves subgraph architecture flowcharts in lossless mode and wraps long canvas labels cleanly', () => {
    const subgraphTopology = [
      'flowchart TD',
      '    subgraph UserProc["用户与外部生态"]',
      '        User["桌面用户 (指针 / 键盘 / 托盘)"]',
      '    end',
      '    User <--> Hooks["OutsideHook (WH_MOUSE_LL)"]',
    ].join('\n');

    assert.equal(hasAdvancedFlowchartSyntax(subgraphTopology), true);
    // Must return null so GraphicalDiagramEditor opens in lossless Mermaid mode instead of creating a bogus "end" node
    assert.equal(parseMermaidToCanvas(subgraphTopology), null);

    // Simple flat flowcharts still parse cleanly into interactive canvas
    const simpleFlow = 'flowchart LR\n  A["起草文档"] --> B["发布"]';
    assert.equal(hasAdvancedFlowchartSyntax(simpleFlow), false);
    const parsed = parseMermaidToCanvas(simpleFlow);
    assert.ok(parsed);
    assert.equal(parsed.nodes.length, 2);

    // Long technical label wraps cleanly into at most 2 lines without overflowing box width
    const wrapped = wrapCanvasNodeLabel(
      'Windows 11/10 (DWM / Explorer / UIA / CredMan / 通知)',
      220
    );
    assert.equal(wrapped.length, 2);
    assert.ok(wrapped[0].length > 0 && wrapped[1].length > 0);
  });

  it('clamps/steps lightbox zoom and computes aspect-fitted SVG preview boxes', () => {
    assert.equal(clampLightboxZoom(0.05), 0.25);
    assert.equal(clampLightboxZoom(9), 5);
    assert.equal(stepLightboxZoom(1, 'in'), 1.25);
    assert.equal(stepLightboxZoom(1, 'out'), 0.75);
    assert.equal(stepLightboxZoom(2, 'in'), 2.5);
    assert.ok(wheelLightboxZoom(1, -120) > 1);
    assert.ok(wheelLightboxZoom(1, 120) < 1);

    const parsed = parseSvgIntrinsicSize('<svg viewBox="0 0 1600 900" width="100%"></svg>');
    assert.deepEqual(parsed, { width: 1600, height: 900 });
    const fitted = computeFittedSvgBox(parsed, 1280, 800);
    assert.ok(fitted.width <= Math.round(1280 * 0.84) + 1);
    assert.ok(fitted.height <= Math.round(800 * 0.74) + 1);
    assert.ok(Math.abs(fitted.width / fitted.height - 1600 / 900) < 0.05);
  });
});
