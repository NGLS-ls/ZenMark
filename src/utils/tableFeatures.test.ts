import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { JSONContent } from '@tiptap/react';
import { editorJsonToMarkdown, markdownToEditorHtml } from './markdownCodec.ts';
import { renderMarkdownToHtml } from './markdownEngine.ts';
import { buildMarkdownTable } from './shortcuts.ts';
import { CustomTableCell, CustomTableHeader } from '../components/editor/TableExtensions.ts';
import { TotpTokenExtension, formatRedactedTotpBadge } from '../components/editor/TotpNodeView.tsx';

test('buildMarkdownTable defaults to centered columns (:---:)', () => {
  const md = buildMarkdownTable(2, 3);
  assert.match(md, /\| :---: \| :---: \| :---: \|/);
});

test('pure GFM table without merged cells stays clean pipe syntax, preserves alignments, and exports <br> properly (CR-07)', () => {
  const doc: JSONContent = {
    type: 'doc',
    content: [
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [
              { type: 'tableHeader', attrs: { align: 'left' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '项目' }] }] },
              { type: 'tableHeader', attrs: { align: 'center' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '状态' }] }] },
              { type: 'tableHeader', attrs: { align: 'right' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '耗时' }] }] },
            ],
          },
          {
            type: 'tableRow',
            content: [
              { type: 'tableCell', attrs: { align: 'left' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A' }, { type: 'hardBreak' }, { type: 'text', text: 'B' }] }] },
              { type: 'tableCell', attrs: { align: 'center' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'OK' }] }] },
              { type: 'tableCell', attrs: { align: 'right' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '12ms' }] }] },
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
  const editorHtml = markdownToEditorHtml(md);
  assert.match(editorHtml, /A<br \/>B/);

  // CR-07: HTML export must render real <br /> instead of literal &lt;br&gt;
  const exportedHtml = renderMarkdownToHtml(md);
  assert.match(exportedHtml, /A<br \/>B/);
  assert.ok(!exportedHtml.includes('A&lt;br&gt;B'));
});

test('CR-01: TOTP inside GFM pipe table round-trips cleanly (JSON -> MD -> editor HTML) without backslash corruption', () => {
  const doc: JSONContent = {
    type: 'doc',
    content: [
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [
              { type: 'tableHeader', attrs: { align: 'center' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '平台' }] }] },
              { type: 'tableHeader', attrs: { align: 'center' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '动态口令' }] }] },
            ],
          },
          {
            type: 'tableRow',
            content: [
              { type: 'tableCell', attrs: { align: 'center' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'GitHub' }] }] },
              {
                type: 'tableCell',
                attrs: { align: 'center' },
                content: [
                  {
                    type: 'paragraph',
                    content: [
                      {
                        type: 'totpToken',
                        attrs: {
                          secret: 'JBSWY3DPEHPK3PXP',
                          label: 'GitHub',
                          digits: 8,
                          period: 60,
                          algorithm: 'SHA256',
                        },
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
  assert.ok(!md.includes('<table>'), 'GFM table with TOTP stays clean pipe table');

  const reloadedHtml = markdownToEditorHtml(md);
  assert.ok(
    reloadedHtml.includes(
      'data-type="totp-token" data-secret="JBSWY3DPEHPK3PXP" data-label="GitHub" data-digits="8" data-period="60" data-algorithm="SHA256"'
    ),
    `Expected clean TOTP attrs after reload, got: ${reloadedHtml}`
  );
  assert.ok(!reloadedHtml.includes('JBSWY3DPEHPK3PXP\\'), 'secret must never gain a trailing backslash');
});

test('CR-02: column widths emit colwidth, map rowspan accurately, and parse via real CustomTableHeader/CustomTableCell', () => {
  // Merged table with rowspan="2" on col 0: row 1 only has 1 cell which belongs to col 1 (width 260, NOT 180!)
  const md = [
    '<table>',
    '  <thead>',
    '    <tr><th style="text-align:center">列0</th><th style="text-align:center">列1</th></tr>',
    '  </thead>',
    '  <tbody>',
    '    <tr><td rowspan="2">跨行</td><td>行1列1</td></tr>',
    '    <tr><td>行2列1</td></tr>',
    '  </tbody>',
    '</table>',
    '<!-- mojian-table: {"widths":[180,260]} -->',
  ].join('\n');

  const html = markdownToEditorHtml(md);
  assert.ok(html.includes('colwidth="180"'));
  assert.ok(html.includes('colwidth="260"'));
  assert.ok(!html.includes('mojian-table'));
  // The cell in row 2 (after rowspan="2" in col 0) MUST receive col 1's width (260), NOT col 0's width (180)
  assert.match(html, /<tr><td colwidth="260">行2列1<\/td><\/tr>/);

  // Verify real CustomTableCell / CustomTableHeader parseHTML reads both `colwidth` and legacy `data-colwidth`
  const headerAttrs = (
    CustomTableHeader.config.addAttributes as (this: { parent: () => Record<string, unknown> }) => Record<
      string,
      { parseHTML?: (el: HTMLElement) => unknown }
    >
  ).call({ parent: () => ({}) });
  const cellAttrs = (
    CustomTableCell.config.addAttributes as (this: { parent: () => Record<string, unknown> }) => Record<
      string,
      { parseHTML?: (el: HTMLElement) => unknown }
    >
  ).call({ parent: () => ({}) });

  const mockEl = (attrs: Record<string, string>) =>
    ({
      getAttribute: (k: string) => attrs[k] ?? null,
      parentElement: null,
      closest: () => null,
    }) as unknown as HTMLElement;

  assert.deepEqual(headerAttrs.colwidth.parseHTML?.(mockEl({ colwidth: '180,260' })), [180, 260]);
  assert.deepEqual(cellAttrs.colwidth.parseHTML?.(mockEl({ 'data-colwidth': '240' })), [240]);
});

test('CR-03 & CR-04: TotpTokenExtension redacts clipboard HTML/text, print CSS hides live pill, and HTML export redacts otpauth & multiline TOTP (CR-06)', () => {
  // Verify clipboard renderHTML and renderText NEVER leak secret
  const fakeNode = {
    attrs: {
      secret: 'JBSWY3DPEHPK3PXP',
      label: 'GitHub',
      digits: 6,
      period: 30,
      algorithm: 'SHA1',
    },
  };
  const rendered = (
    TotpTokenExtension.config.renderHTML as unknown as (args: {
      node: typeof fakeNode;
      HTMLAttributes: Record<string, unknown>;
    }) => unknown
  )({ node: fakeNode, HTMLAttributes: {} });
  const serializedHtml = JSON.stringify(rendered);
  assert.ok(!serializedHtml.includes('JBSWY3DPEHPK3PXP'), 'renderHTML must NEVER leak secret to clipboard');
  assert.ok(serializedHtml.includes('[2FA: GitHub]'));

  const renderedText = (
    TotpTokenExtension.config.renderText as unknown as (args: { node: typeof fakeNode }) => string
  )({ node: fakeNode });
  assert.equal(renderedText, formatRedactedTotpBadge('GitHub'));
  assert.ok(!renderedText.includes('JBSWY3DPEHPK3PXP'));

  // Verify print CSS & TotpNodeView print-only redaction wiring exist
  const css = fs.readFileSync(path.resolve(import.meta.dirname, '../index.css'), 'utf8');
  assert.match(css, /\.print-only-inline\s*\{\s*display:\s*none;/);
  assert.match(css, /@media print[\s\S]*\.print-only-inline\s*\{\s*display:\s*inline-flex !important;/);

  // Verify HTML export redacts {{totp:...}}, malformed multiline {{totp:...}}, and raw otpauth:// URIs
  const md = [
    '常规：{{totp:JBSWY3DPEHPK3PXP|GitHub}}',
    '',
    '跨行恶意标签：{{totp:GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ|Line1\nLine2}}',
    '',
    '裸链接：otpauth://totp/Admin:root?secret=MFRGGZDFMZTWQ2LK&issuer=Admin',
    '',
    'Markdown 链接：[2FA](otpauth://totp/Cloud?secret=KRSXG5CTMVRXEZLU)',
    '',
    '行内代码保留：`{{totp:CODEONLYSECRET123|Code}}`',
  ].join('\n');

  const exportedHtml = renderMarkdownToHtml(md);
  assert.ok(exportedHtml.includes('[2FA: GitHub]'));
  assert.ok(exportedHtml.includes('[2FA: Line1 Line2]'));
  assert.ok(exportedHtml.includes('[2FA: Admin:root]'));

  const outsideCode = exportedHtml.replace(/<code>[\s\S]*?<\/code>/g, '');
  assert.ok(!outsideCode.includes('JBSWY3DPEHPK3PXP'));
  assert.ok(!outsideCode.includes('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'));
  assert.ok(!outsideCode.includes('MFRGGZDFMZTWQ2LK'));
  assert.ok(!outsideCode.includes('KRSXG5CTMVRXEZLU'));
  assert.ok(!outsideCode.includes('otpauth://'));
  assert.ok(exportedHtml.includes('<code>{{totp:CODEONLYSECRET123|Code}}</code>'));
});

test('merged-cell table progressively serializes to standard HTML <table> and sanitizes data-type & scripts', () => {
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
                attrs: { colspan: 2, align: 'center' },
                content: [{ type: 'paragraph', content: [{ type: 'text', text: '合并表头' }] }],
              },
            ],
          },
          {
            type: 'tableRow',
            content: [
              { type: 'tableCell', attrs: { align: 'center' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '左格' }] }] },
              {
                type: 'tableCell',
                attrs: { align: 'right' },
                content: [
                  {
                    type: 'paragraph',
                    content: [
                      {
                        type: 'totpToken',
                        attrs: { secret: 'JBSWY3DPEHPK3PXP', label: 'GitHub', digits: 6, period: 30, algorithm: 'SHA1' },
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

  const injected = `${md}\n\n<table><tr><td onclick="alert(1)"><span data-type="evil-node">x</span><script>evil()</script>Safe</td></tr></table>`;
  const editorHtml = markdownToEditorHtml(injected);
  assert.ok(editorHtml.includes('colspan="2"'));
  assert.ok(editorHtml.includes('data-type="totp-token"'));
  assert.ok(!editorHtml.includes('data-type="evil-node"'));
  assert.ok(!editorHtml.includes('<script>'));
  assert.ok(!editorHtml.includes('onclick='));
});
