import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeEditorScrollState } from './editorScrollUtils';
import { buildStateDiagramFallback } from './mermaidRender';

describe('editorScrollUtils & mermaidRender', () => {
  it('hides scroll jump button when document does not meaningfully overflow', () => {
    assert.deepEqual(computeEditorScrollState(0, 800, 800), {
      visible: false,
      direction: 'bottom',
    });
    assert.deepEqual(computeEditorScrollState(0, 860, 800), {
      visible: false,
      direction: 'bottom',
    });
  });

  it('shows bottom arrow while above the bottom and flips to top arrow when reaching bottom', () => {
    // At top of long document -> jump to bottom
    assert.deepEqual(computeEditorScrollState(0, 4000, 800), {
      visible: true,
      direction: 'bottom',
    });
    // Mid-document -> still jump to bottom
    assert.deepEqual(computeEditorScrollState(1500, 4000, 800), {
      visible: true,
      direction: 'bottom',
    });
    // Just outside bottom threshold (distance = 41px) -> bottom
    assert.deepEqual(computeEditorScrollState(3159, 4000, 800), {
      visible: true,
      direction: 'bottom',
    });
    // Within bottom threshold (distance = 40px) -> flips to top
    assert.deepEqual(computeEditorScrollState(3160, 4000, 800), {
      visible: true,
      direction: 'top',
    });
    // Exact bottom -> top
    assert.deepEqual(computeEditorScrollState(3200, 4000, 800), {
      visible: true,
      direction: 'top',
    });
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

    // Non-stateDiagram should not be rewritten
    assert.equal(
      buildStateDiagramFallback('flowchart LR\n  A["HostCommand::Alert"] --> B'),
      null
    );
  });
});
