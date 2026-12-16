import test from 'node:test';
import assert from 'node:assert/strict';
import type { JSONContent } from '@tiptap/react';
import { editorJsonToMarkdown, markdownToEditorHtml } from './markdownCodec.ts';
import { renderMarkdownToHtml } from './markdownEngine.ts';
import { buildMarkdownTable } from './shortcuts.ts';

test('buildMarkdownTable defaults to centered columns (:---:)', () => {
  const md = buildMarkdownTable(2, 3);
  assert.match(md, /\| :---: \| :---: \| :---: \|/);
});

test('pure GFM table without merged cells stays clean pipe syntax and preserves column alignments', () => {
  const doc: JSONContent = {
    type: 'doc',
    content: [
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [
              { type: 'tableHeader', attrs: { textAlign: 'left' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '项目' }] }] },
              { type: 'tableHeader', attrs: { textAlign: 'center' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '状态' }] }] },
              { type: 'tableHeader', attrs: { textAlign: 'right' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '耗时' }] }] },
            ],
          },
          {
            type: 'tableRow',
            content: [
              { type: 'tableCell', attrs: { textAlign: 'left' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A' }, { type: 'hardBreak' }, { type: 'text', text: 'B' }] }] },
              { type: 'tableCell', attrs: { textAlign: 'center' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'OK' }] }] },
              { type: 'tableCell', attrs: { textAlign: 'right' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '12ms' }] }] },
            ],
          },
        ],
      },
    ],
  };

  const md = editorJsonToMarkdown(doc);
  assert.ok(!md.includes('<table>'), 'unmerged table must NOT degrade to HTML table');
  assert.ok(!md.includes('mojian-table'), 'untouched column widths must NOT emit metadata comment');
  assert.ok(md.includes('| :--- | :---: | ---: |'));
  assert.ok(md.includes('| A<br>B | OK | 12ms |'));

  // Round-trip <br> back to editor HTML
  const html = markdownToEditorHtml(md);
  assert.match(html, /A<br \/>B/);
});

test('custom column widths emit mojian-table comment and restore data-colwidth on reopen', () => {
  const doc: JSONContent = {
    type: 'doc',
    content: [
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [
              { type: 'tableHeader', attrs: { textAlign: 'center', colwidth: [180] }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '列1' }] }] },
              { type: 'tableHeader', attrs: { textAlign: 'center', colwidth: [260] }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '列2' }] }] },
            ],
          },
          {
            type: 'tableRow',
            content: [
              { type: 'tableCell', attrs: { textAlign: 'center', colwidth: [180] }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '内容1' }] }] },
              { type: 'tableCell', attrs: { textAlign: 'center', colwidth: [260] }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '内容2' }] }] },
            ],
          },
        ],
      },
    ],
  };

  const md = editorJsonToMarkdown(doc);
  assert.ok(md.includes('<!-- mojian-table: {"widths":[180,260]} -->'));

  const html = markdownToEditorHtml(md);
  assert.ok(html.includes('data-colwidth="180"'));
  assert.ok(html.includes('data-colwidth="260"'));
  assert.ok(!html.includes('mojian-table'));
});

test('merged-cell table progressively serializes to standard HTML <table> and round-trips safely', () => {
  const doc: JSONContent = {
    type: 'doc',
    content: [
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [
              {
                type: 'tableHeader',
                attrs: { colspan: 2, textAlign: 'center' },
                content: [{ type: 'paragraph', content: [{ type: 'text', text: '合并表头' }] }],
              },
            ],
          },
          {
            type: 'tableRow',
            content: [
              {
                type: 'tableCell',
                attrs: { textAlign: 'center' },
                content: [{ type: 'paragraph', content: [{ type: 'text', text: '左格' }] }],
              },
              {
                type: 'tableCell',
                attrs: { textAlign: 'right' },
                content: [
                  {
                    type: 'paragraph',
                    content: [
                      {
                        type: 'totpToken',
                        attrs: { secret: 'JBSWY3DPEHPK3PXP', label: 'GitHub', digits: 6, period: 30 },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };

  const md = editorJsonToMarkdown(doc);
  assert.ok(md.startsWith('<table>'));
  assert.ok(md.includes('colspan="2"'));
  assert.ok(md.includes('style="text-align:center"'));
  assert.ok(md.includes('{{totp:JBSWY3DPEHPK3PXP|GitHub}}'));

  // Re-parse back into TipTap HTML cleanly while stripping malicious payloads if injected
  const injected = `${md}\n\n<table><tr><td onclick="alert(1)"><script>evil()</script>Safe</td></tr></table>`;
  const editorHtml = markdownToEditorHtml(injected);
  assert.ok(editorHtml.includes('colspan="2"'));
  assert.ok(editorHtml.includes('data-type="totp-token"'));
  assert.ok(editorHtml.includes('data-secret="JBSWY3DPEHPK3PXP"'));
  assert.ok(!editorHtml.includes('<script>'));
  assert.ok(!editorHtml.includes('onclick='));
});

test('TOTP inline token works inside paragraphs and tables, stays raw in code, and is redacted on HTML export', () => {
  const md = [
    '账号登录：{{totp:JBSWY3DPEHPK3PXP|GitHub}}',
    '',
    '行内代码保护：`{{totp:JBSWY3DPEHPK3PXP|Code}}`',
    '',
    '| 平台 | 验证码 |',
    '| :---: | :---: |',
    '| 控制台 | {{totp:GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ|Admin}} |',
  ].join('\n');

  const editorHtml = markdownToEditorHtml(md);
  assert.ok(editorHtml.includes('data-type="totp-token" data-secret="JBSWY3DPEHPK3PXP" data-label="GitHub"'));
  assert.ok(editorHtml.includes('data-type="totp-token" data-secret="GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ" data-label="Admin"'));
  // Inside inline code, raw syntax must stay literal text
  assert.ok(editorHtml.includes('<code>{{totp:JBSWY3DPEHPK3PXP|Code}}</code>'));

  // Exported HTML / print output MUST NEVER expose raw 2FA secrets
  const exportedHtml = renderMarkdownToHtml(md);
  assert.ok(exportedHtml.includes('[2FA: GitHub]'));
  assert.ok(exportedHtml.includes('[2FA: Admin]'));
  assert.ok(!exportedHtml.includes('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'));
  // Only the code-span literal should remain outside TOTP redaction
  const outsideCode = exportedHtml.replace(/<code>[\s\S]*?<\/code>/g, '');
  assert.ok(!outsideCode.includes('JBSWY3DPEHPK3PXP'));
});
