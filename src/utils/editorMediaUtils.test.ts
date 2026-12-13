import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  extractUrlAtOffset,
  isValidImageSrc,
  normalizeDocumentLink,
} from './editorMediaUtils';

const require = createRequire(import.meta.url);
const { isSafeDocumentLink } = require('../../electron/updaterCore.cjs');

test('normalizeDocumentLink and Electron isSafeDocumentLink allow http/https/mailto/www and block unsafe schemes', () => {
  assert.equal(normalizeDocumentLink('https://github.com/NGLS-ls/ZenMark'), 'https://github.com/NGLS-ls/ZenMark');
  assert.equal(normalizeDocumentLink('http://localhost:5173/docs'), 'http://localhost:5173/docs');
  assert.equal(normalizeDocumentLink('www.example.com/path?a=1'), 'https://www.example.com/path?a=1');
  assert.equal(normalizeDocumentLink('mailto:team@example.com'), 'mailto:team@example.com');

  assert.equal(normalizeDocumentLink('javascript:alert(1)'), null);
  assert.equal(normalizeDocumentLink('file:///C:/Windows/System32/cmd.exe'), null);
  assert.equal(normalizeDocumentLink('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(normalizeDocumentLink('not a url'), null);

  // Electron main-process protocol whitelist parity check
  assert.equal(isSafeDocumentLink('https://doc.weixin.qq.com/sheet/test'), true);
  assert.equal(isSafeDocumentLink('www.github.com'), true);
  assert.equal(isSafeDocumentLink('mailto:hi@mojian.app'), true);
  assert.equal(isSafeDocumentLink('javascript:void(0)'), false);
  assert.equal(isSafeDocumentLink('file:///etc/passwd'), false);
  assert.equal(isSafeDocumentLink('vbscript:msgbox(1)'), false);
});

test('extractUrlAtOffset detects plain-text URLs at cursor position and strips trailing punctuation', () => {
  const line = '查看文档 https://doc.weixin.qq.com/sheet/e3_test?tab=1，以及 www.example.com/guide。';
  const firstIdx = line.indexOf('https://');
  assert.equal(
    extractUrlAtOffset(line, firstIdx + 10),
    'https://doc.weixin.qq.com/sheet/e3_test?tab=1'
  );
  const secondIdx = line.indexOf('www.example.com');
  assert.equal(
    extractUrlAtOffset(line, secondIdx + 5),
    'https://www.example.com/guide'
  );
  assert.equal(extractUrlAtOffset(line, 1), null);

  // Balanced parentheses inside Wikipedia-style URLs preserved, unbalanced outer ) stripped
  const wikiLine = '参见 (https://en.wikipedia.org/wiki/Markdown_(markup_language)) 说明';
  const wikiIdx = wikiLine.indexOf('https://');
  assert.equal(
    extractUrlAtOffset(wikiLine, wikiIdx + 12),
    'https://en.wikipedia.org/wiki/Markdown_(markup_language)'
  );
});

test('isValidImageSrc accepts Base64 raster images, http/https URLs, and relative paths while rejecting unsafe schemes', () => {
  assert.equal(isValidImageSrc('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='), true);
  assert.equal(isValidImageSrc('data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA='), true);
  assert.equal(isValidImageSrc('https://example.com/pic.png'), true);
  assert.equal(isValidImageSrc('/icon.svg'), true);
  assert.equal(isValidImageSrc('./assets/shot.png'), true);

  assert.equal(isValidImageSrc('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), false);
  assert.equal(isValidImageSrc('data:image/png;base64,abc def'), false);
  assert.equal(isValidImageSrc('//evil.com/pixel.svg'), false);
  assert.equal(isValidImageSrc('javascript:alert(1)'), false);
  assert.equal(isValidImageSrc('file:///C:/test.png'), false);
  assert.equal(isValidImageSrc(''), false);
});
