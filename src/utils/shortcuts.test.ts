import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SHORTCUTS,
  formatKeyboardEvent,
  matchShortcutAction,
  findShortcutConflict,
  applyMarkdownCommand,
  buildMarkdownTable,
} from './shortcuts';
import { generateFlowchartFromEdges, generatePieFromSlices } from './diagramTemplates';

test('formatKeyboardEvent and matchShortcutAction normalize and match key combinations', () => {
  const combo = formatKeyboardEvent({
    key: 'd',
    ctrlKey: true,
    metaKey: false,
    shiftKey: true,
    altKey: false,
  });
  assert.equal(combo, 'Ctrl+Shift+D');

  const action = matchShortcutAction(
    { key: 'd', ctrlKey: true, metaKey: false, shiftKey: true, altKey: false },
    DEFAULT_SHORTCUTS
  );
  assert.equal(action, 'insertDiagram');
});

test('findShortcutConflict detects duplicate key bindings across actions', () => {
  const conflict = findShortcutConflict(DEFAULT_SHORTCUTS, 'italic', 'Ctrl+B');
  assert.equal(conflict, 'bold');

  const noConflict = findShortcutConflict(DEFAULT_SHORTCUTS, 'bold', 'Ctrl+B');
  assert.equal(noConflict, null);
});

test('applyMarkdownCommand wraps selected text and generates tables cleanly', () => {
  const res = applyMarkdownCommand('hello world', 6, 11, 'bold');
  assert.equal(res.value, 'hello **world**');
  assert.equal(res.selectionStart, 8);
  assert.equal(res.selectionEnd, 13);

  const table = buildMarkdownTable(2, 3);
  assert.match(table, /\| 标题 1 \| 标题 2 \| 标题 3 \|/);
  assert.equal(table.split('\n').length, 4);
});

test('diagram visual generators produce valid Mermaid syntax', () => {
  const flow = generateFlowchartFromEdges('LR', [
    { from: '开始', to: '处理', label: '触发' },
  ]);
  assert.match(flow, /^flowchart LR/);
  assert.match(flow, /N1\["开始"\] -->\|触发\| N2\["处理"\]/);

  const pie = generatePieFromSlices('预算', [{ label: '研发', value: 60 }]);
  assert.match(pie, /pie showData/);
  assert.match(pie, /"研发" : 60/);
});
