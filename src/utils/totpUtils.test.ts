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
  sanitizeTotpLabel,
  validateTotpSecret,
} from './totpUtils.ts';

// Official RFC 6238 Appendix B test vector keys:
// SHA-1:   ASCII "12345678901234567890" (20 bytes)
// SHA-256: ASCII "12345678901234567890123456789012" (32 bytes)
// SHA-512: ASCII "1234567890123456789012345678901234567890123456789012345678901234" (64 bytes)
const RFC6238_SHA1_BASE32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const RFC6238_SHA256_BASE32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA';
const RFC6238_SHA512_BASE32 =
  'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA';

test('generateTotpSync matches official RFC 6238 SHA-1, SHA-256, and SHA-512 test vectors exactly', () => {
  const vectors: Array<[number, string, string, string]> = [
    [59, '94287082', '46119246', '90693936'],
    [1111111109, '07081804', '68084774', '25091201'],
    [1111111111, '14050471', '67062674', '99943326'],
    [1234567890, '89005924', '91819424', '93441116'],
    [2000000000, '69279037', '90698825', '38618901'],
  ];

  for (const [epochSec, expectedSha1, expectedSha256, expectedSha512] of vectors) {
    const s1 = generateTotpSync(RFC6238_SHA1_BASE32, {
      digits: 8,
      period: 30,
      algorithm: 'SHA1',
      timestampMs: epochSec * 1000,
    });
    assert.ok(s1, `SHA1 failed at t=${epochSec}`);
    assert.equal(s1.code, expectedSha1);

    const s256 = generateTotpSync(RFC6238_SHA256_BASE32, {
      digits: 8,
      period: 30,
      algorithm: 'SHA256',
      timestampMs: epochSec * 1000,
    });
    assert.ok(s256, `SHA256 failed at t=${epochSec}`);
    assert.equal(s256.code, expectedSha256);

    const s512 = generateTotpSync(RFC6238_SHA512_BASE32, {
      digits: 8,
      period: 30,
      algorithm: 'SHA512',
      timestampMs: epochSec * 1000,
    });
    assert.ok(s512, `SHA512 failed at t=${epochSec}`);
    assert.equal(s512.code, expectedSha512);
  }
});

test('Base32 normalization, strict algorithm/digits validation, and error reporting (CR-05)', () => {
  assert.equal(normalizeBase32Secret(' jbsw-y3dp ehpk 3pxp=== '), 'JBSWY3DPEHPK3PXP');
  assert.equal(validateTotpSecret('jbsw y3dp-ehpk 3pxp').valid, true);
  assert.ok(decodeBase32('JBSWY3DPEHPK3PXP'));

  // Illegal Base32 chars (0, 1, 8, 9) and too-short secrets must fail
  assert.equal(validateTotpSecret('JBSWY3DPEHPK3PX8').valid, false);
  assert.equal(validateTotpSecret('ABCD').valid, false);
  assert.equal(validateTotpSecret('').valid, false);
  assert.equal(generateTotpSync('INVALID_KEY_0189'), null);

  // CR-05: algorithm=SHA256/SHA512 parsed & kept; unsupported algorithm=MD5 and digits=7 must fail explicitly
  const sha256Uri = parseOtpAuthUri(
    `otpauth://totp/Sec?secret=${RFC6238_SHA256_BASE32}&algorithm=SHA256&digits=8`
  );
  assert.ok(sha256Uri);
  assert.equal(sha256Uri.valid, true);
  assert.equal(sha256Uri.algorithm, 'SHA256');
  assert.equal(sha256Uri.digits, 8);

  const md5Uri = parseOtpAuthUri('otpauth://totp/Bad?secret=JBSWY3DPEHPK3PXP&algorithm=MD5');
  assert.ok(md5Uri);
  assert.equal(md5Uri.valid, false);
  assert.match(md5Uri.error || '', /不支持的哈希算法/);

  const badDigits = parseOtpAuthUri('otpauth://totp/Bad?secret=JBSWY3DPEHPK3PXP&digits=7');
  assert.ok(badDigits);
  assert.equal(badDigits.valid, false);
  assert.match(badDigits.error || '', /仅支持 6 位或 8 位/);

  assert.equal(generateTotpSync('JBSWY3DPEHPK3PXP', { digits: 7 }), null);
  assert.equal(generateTotpSync('JBSWY3DPEHPK3PXP', { algorithm: 'MD5' }), null);
});

test('label sanitization strips %0A/%0D/control chars and GFM escaped \\| parses cleanly (CR-01, CR-06)', () => {
  // CR-06: %0A newline in otpauth label must be collapsed to single line
  const newlineUri = parseOtpAuthUri(
    'otpauth://totp/foo%0Abar%0Dbaz?secret=JBSWY3DPEHPK3PXP&issuer=X'
  );
  assert.ok(newlineUri);
  assert.equal(newlineUri.valid, true);
  assert.equal(newlineUri.label.includes('\n'), false);
  assert.equal(newlineUri.label.includes('\r'), false);
  assert.equal(sanitizeTotpLabel('A\nB\r\tC|{}'), 'A B C');

  const formatted = formatTotpMarkdown({
    secret: 'JBSWY3DPEHPK3PXP',
    label: 'Line1\nLine2',
    digits: 8,
    period: 60,
    algorithm: 'SHA256',
  });
  assert.equal(formatted, '{{totp:JBSWY3DPEHPK3PXP|Line1 Line2|digits=8|period=60|alg=SHA256}}');
  assert.equal(formatted.includes('\n'), false);

  // CR-01: GFM table escaped `\|` separators must round-trip cleanly without trailing backslash in secret
  const gfmEscaped = '{{totp:JBSWY3DPEHPK3PXP\\|GitHub\\|digits=8\\|period=60\\|alg=SHA512}}';
  const parsedEscaped = parseTotpDeclaration(gfmEscaped);
  assert.equal(parsedEscaped.valid, true);
  assert.equal(parsedEscaped.secret, 'JBSWY3DPEHPK3PXP');
  assert.equal(parsedEscaped.label, 'GitHub');
  assert.equal(parsedEscaped.digits, 8);
  assert.equal(parsedEscaped.period, 60);
  assert.equal(parsedEscaped.algorithm, 'SHA512');
  assert.equal(formatTotpCode('482915'), '482 915');
});
