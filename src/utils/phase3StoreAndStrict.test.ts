import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mergeHydratedDocs } from '../services/localDocStore';
import { formatRelativeTime } from './formatUtils';
import { formatErrorChain } from './updaterLogic';
import type { MarkdownDoc } from '../types/editor';

const require = createRequire(import.meta.url);
const electronCore = require('../../electron/updaterCore.cjs') as {
  formatErrorChain: (err: unknown) => string;
};

function makeDoc(id: string, title: string, updatedAt: number, pinned = false): MarkdownDoc {
  return {
    id,
    title,
    content: `# ${title}`,
    folder: '默认目录',
    pinned,
    tags: [],
    createdAt: 1000,
    updatedAt,
  };
}

test('mergeHydratedDocs prefers newer IndexedDB copies, preserves large IDB-only docs, and respects deleted tombstones', () => {
  const localDocs = [
    makeDoc('a', 'Local Old A', 100),
    makeDoc('b', 'Local New B', 500),
    makeDoc('c', 'Deleted Doc', 300),
  ];
  const idbDocs = [
    makeDoc('a', 'IDB Newer A (with large images)', 200, true),
    makeDoc('b', 'IDB Older B', 400),
    makeDoc('c', 'Deleted Doc', 900),
    makeDoc('d', 'Large IDB-Only Doc', 450),
  ];

  const merged = mergeHydratedDocs(localDocs, idbDocs, new Set(['c']));
  assert.equal(merged.length, 3);
  // Pinned doc 'a' comes first and keeps newer IDB content
  assert.equal(merged[0].id, 'a');
  assert.equal(merged[0].title, 'IDB Newer A (with large images)');
  // 'b' keeps newer local copy (500 > 400)
  assert.equal(merged[1].id, 'b');
  assert.equal(merged[1].title, 'Local New B');
  // 'd' preserved from IDB
  assert.equal(merged[2].id, 'd');
  // 'c' deleted tombstone excluded
  assert.equal(merged.some((d) => d.id === 'c'), false);
});

test('formatRelativeTime and AggregateError formatting parity between Web and Electron', () => {
  const now = Date.now();
  assert.equal(formatRelativeTime(now - 5_000), '刚刚');
  assert.equal(formatRelativeTime(now - 5 * 60_000), '5 分钟前');
  assert.equal(formatRelativeTime(now - 3 * 3600_000), '3 小时前');

  const agg = new AggregateError([new Error('ECONNREFUSED'), new Error('ETIMEDOUT')], 'All failed');
  assert.equal(formatErrorChain(agg), 'All failed -> ECONNREFUSED; ETIMEDOUT');
  assert.equal(formatErrorChain(agg), electronCore.formatErrorChain(agg));
});
