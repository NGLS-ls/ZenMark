import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeBase32,
  formatTotpCode,
  formatTotpMarkdown,
  generateTotpSync,
  normalizeBase32Secret,
  parseOtpAuthUri,
  parseTotpDeclaration,
  validateTotpSecret,
} from './totpUtils.ts';

// Official RFC 6238 Appendix B SHA-1 test vector key: ASCII "12345678901234567890"
const RFC6238_SHA1_BASE32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

test('generateTotpSync matches official RFC 6238 SHA-1 test vectors exactly', () => {
  const vectors: Array<[number, string, string]> = [
    [59, '94287082', '287082'],
    [1111111109, '07081804', '081804'],
    [1111111111, '14050471', '050471'],
    [1234567890, '89005924', '005924'],
    [2000000000, '69279037', '279037'],
  ];

  for (const [epochSec, expected8, expected6] of vectors) {
    const snap8 = generateTotpSync(RFC6238_SHA1_BASE32, {
      digits: 8,
      period: 30,
      timestampMs: epochSec * 1000,
    });
    assert.ok(snap8, `should generate 8-digit TOTP at t=${epochSec}`);
    assert.equal(snap8.code, expected8);
    assert.equal(snap8.formattedCode, `${expected8.slice(0, 4)} ${expected8.slice(4)}`);

    const snap6 = generateTotpSync(RFC6238_SHA1_BASE32, {
      digits: 6,
      period: 30,
      timestampMs: epochSec * 1000,
    });
    assert.ok(snap6, `should generate 6-digit TOTP at t=${epochSec}`);
    assert.equal(snap6.code, expected6);
    assert.equal(snap6.formattedCode, `${expected6.slice(0, 3)} ${expected6.slice(3)}`);
  }
});

test('Base32 normalization and validation accept formatted secrets and reject invalid inputs', () => {
  assert.equal(normalizeBase32Secret(' jbsw-y3dp ehpk 3pxp=== '), 'JBSWY3DPEHPK3PXP');
  assert.equal(validateTotpSecret('jbsw y3dp-ehpk 3pxp').valid, true);
  assert.ok(decodeBase32('JBSWY3DPEHPK3PXP'));

  // Illegal Base32 chars (0, 1, 8, 9) and too-short secrets must fail
  assert.equal(validateTotpSecret('JBSWY3DPEHPK3PX8').valid, false);
  assert.equal(validateTotpSecret('ABCD').valid, false);
  assert.equal(validateTotpSecret('').valid, false);
  assert.equal(generateTotpSync('INVALID_KEY_0189'), null);
});

test('parseOtpAuthUri and parseTotpDeclaration handle otpauth URIs, labels, digits, and periods', () => {
  const uri =
    'otpauth://totp/GitHub:alice@example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&digits=8&period=60';
  const parsedUri = parseOtpAuthUri(uri);
  assert.ok(parsedUri);
  assert.equal(parsedUri.valid, true);
  assert.equal(parsedUri.secret, 'JBSWY3DPEHPK3PXP');
  assert.equal(parsedUri.label, 'GitHub:alice@example.com');
  assert.equal(parsedUri.digits, 8);
  assert.equal(parsedUri.period, 60);

  const decl = parseTotpDeclaration('{{totp: jbsw y3dp ehpk 3pxp | 生产后台 }}');
  assert.equal(decl.valid, true);
  assert.equal(decl.secret, 'JBSWY3DPEHPK3PXP');
  assert.equal(decl.label, '生产后台');
  assert.equal(decl.digits, 6);
  assert.equal(decl.period, 30);

  assert.equal(
    formatTotpMarkdown({ secret: 'jbsw-y3dp-ehpk-3pxp', label: '生产后台' }),
    '{{totp:JBSWY3DPEHPK3PXP|生产后台}}'
  );
  assert.equal(
    formatTotpMarkdown({ secret: 'JBSWY3DPEHPK3PXP', digits: 8, period: 60 }),
    '{{totp:JBSWY3DPEHPK3PXP|digits=8|period=60}}'
  );
  assert.equal(formatTotpCode('482915'), '482 915');
});
