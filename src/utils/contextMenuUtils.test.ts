import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeMenuPosition,
  formatLocalDateTime,
  shouldFlipSubmenuLeft,
} from './contextMenuUtils';

test('computeMenuPosition flips away from right/bottom edges and clamps within viewport', () => {
  assert.deepEqual(computeMenuPosition(200, 150, 240, 300, 1280, 800), {
    left: 200,
    top: 150,
  });

  // Near right & bottom edges -> flips left and upward cleanly
  assert.deepEqual(computeMenuPosition(1200, 740, 240, 300, 1280, 800), {
    left: 960,
    top: 440,
  });

  // Extremely small viewport clamps to padding floor
  assert.deepEqual(computeMenuPosition(100, 100, 240, 300, 200, 200, 10), {
    left: 10,
    top: 10,
  });
});

test('shouldFlipSubmenuLeft detects right-edge overflow accurately', () => {
  assert.equal(shouldFlipSubmenuLeft(400, 200, 1280), false);
  assert.equal(shouldFlipSubmenuLeft(1120, 200, 1280), true);
});

test('formatLocalDateTime outputs zero-padded YYYY-MM-DD HH:mm', () => {
  const sample = new Date(2026, 4, 7, 9, 5);
  assert.equal(formatLocalDateTime(sample), '2026-05-07 09:05');
});
