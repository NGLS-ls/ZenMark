import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeMenuPosition,
  computeSubmenuPosition,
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

test('computeSubmenuPosition shifts upward near bottom edge, flips left near right edge, and caps maxHeight', () => {
  // Plenty of space: opens right, aligned near trigger top
  assert.deepEqual(
    computeSubmenuPosition({ left: 300, right: 540, top: 200, bottom: 230 }, 200, 260, 1280, 800),
    {
      left: 544,
      top: 194,
      maxHeight: 780,
      flippedLeft: false,
    }
  );

  // Near bottom edge (like right-click near bottom and hovering "快速插入"): shifts upward cleanly
  const nearBottom = computeSubmenuPosition(
    { left: 400, right: 640, top: 610, bottom: 640 },
    200,
    290,
    1280,
    760
  );
  assert.equal(nearBottom.flippedLeft, false);
  assert.equal(nearBottom.left, 644);
  assert.equal(nearBottom.top, 760 - 10 - 290); // 460 -> bottom is 750, inside 760px viewport!

  // Near right + bottom edge: flips left AND shifts upward
  const nearCorner = computeSubmenuPosition(
    { left: 1020, right: 1260, top: 650, bottom: 680 },
    200,
    300,
    1280,
    760
  );
  assert.equal(nearCorner.flippedLeft, true);
  assert.equal(nearCorner.left, 816);
  assert.equal(nearCorner.top, 450);

  // Submenu taller than viewport: clamps top to padding and caps maxHeight for scroll
  const ultraTall = computeSubmenuPosition(
    { left: 300, right: 540, top: 300, bottom: 330 },
    200,
    900,
    1280,
    400,
    10
  );
  assert.equal(ultraTall.top, 10);
  assert.equal(ultraTall.maxHeight, 380);
});

test('formatLocalDateTime outputs zero-padded YYYY-MM-DD HH:mm', () => {
  const sample = new Date(2026, 4, 7, 9, 5);
  assert.equal(formatLocalDateTime(sample), '2026-05-07 09:05');
});
