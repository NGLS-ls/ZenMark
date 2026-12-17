import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  bytesToBase64,
  createVerifier,
  decryptBlobPayload,
  decryptJson,
  deriveVaultKeys,
  encryptBlobWithId,
  encryptJson,
  extractBlobsFromMarkdown,
  generateSaltB64,
  hydrateBlobsInMarkdown,
  verifyPassphrase,
} from '../services/e2eeCrypto';
import {
  decodePairingCode,
  encodePairingCode,
  formatStorageBytes,
  normalizeServerUrl,
} from '../services/selfHostedSync';

describe('e2eeCrypto & selfHostedSync', () => {
  it('encrypts and decrypts JSON envelopes with zero plaintext leakage', async () => {
    const salt = generateSaltB64();
    const keys = await deriveVaultKeys('MySuperSecretVault#2026', salt);
    const payload = {
      title: '机密笔记 · TOTP 密钥',
      content: '```totp\nJBSWY3DPEHPK3PXP\n```\n中文内容与表格 | A | B |',
      tags: ['隐私', '同步'],
    };

    const env = await encryptJson(keys.encKey, payload);
    assert.equal(env.v, 1);
    assert.ok(env.iv.length >= 12);
    assert.ok(env.ct.length >= 16);
    assert.ok(!JSON.stringify(env).includes('JBSWY3DPEHPK3PXP'));
    assert.ok(!JSON.stringify(env).includes('机密笔记'));

    const decoded = await decryptJson<typeof payload>(keys.encKey, env);
    assert.deepEqual(decoded, payload);
  });

  it('verifies passphrase and rejects wrong passphrase cleanly', async () => {
    const salt = generateSaltB64();
    const goodKeys = await deriveVaultKeys('CorrectPassphrase!', salt);
    const wrongKeys = await deriveVaultKeys('WrongPassphrase!', salt);

    const verifier = await createVerifier(goodKeys.encKey);
    assert.equal(await verifyPassphrase(goodKeys.encKey, verifier), true);
    assert.equal(await verifyPassphrase(wrongKeys.encKey, verifier), false);

    const env = await encryptJson(goodKeys.encKey, { hello: 'world' });
    await assert.rejects(() => decryptJson(wrongKeys.encKey, env));
  });

  it('deduplicates images via keyed-HMAC IDs and isolates IDs across different passphrases', async () => {
    const salt = generateSaltB64();
    const keysA = await deriveVaultKeys('Passphrase-Alpha', salt);
    const keysB = await deriveVaultKeys('Passphrase-Beta', salt);

    const rawImg = new Uint8Array(10_000);
    for (let i = 0; i < rawImg.length; i++) rawImg[i] = i % 251;

    const enc1 = await encryptBlobWithId(keysA.encKey, keysA.macKey, 'image/png', rawImg);
    const enc2 = await encryptBlobWithId(keysA.encKey, keysA.macKey, 'image/png', rawImg);
    const encOther = await encryptBlobWithId(keysB.encKey, keysB.macKey, 'image/png', rawImg);

    assert.match(enc1.id, /^[a-f0-9]{64}$/);
    // Same user key -> deterministic ID for deduplication, but randomized IV ciphertext
    assert.equal(enc1.id, enc2.id);
    assert.notEqual(
      bytesToBase64(enc1.encrypted.slice(0, 12)),
      bytesToBase64(enc2.encrypted.slice(0, 12))
    );
    // Different passphrase -> uncorrelatable ID
    assert.notEqual(enc1.id, encOther.id);

    const decrypted = await decryptBlobPayload(keysA.encKey, enc1.encrypted);
    assert.equal(decrypted.mime, 'image/png');
    assert.deepEqual(decrypted.rawBytes, rawImg);
  });

  it('extracts large Base64 images into deduplicated blob refs and hydrates them back losslessly', async () => {
    const salt = generateSaltB64();
    const keys = await deriveVaultKeys('VaultKey-2026', salt);

    const largeBytes = new Uint8Array(9 * 1024);
    for (let i = 0; i < largeBytes.length; i++) largeBytes[i] = (i * 13) % 256;
    const largeDataUrl = `data:image/png;base64,${bytesToBase64(largeBytes)}`;

    const tinyBytes = new Uint8Array(64).fill(7);
    const tinyDataUrl = `data:image/png;base64,${bytesToBase64(tinyBytes)}`;

    const originalMd = `# 带图文档\n\n![图1](${largeDataUrl})\n\n重复引用：\n\n![图2](${largeDataUrl})\n\n小图标：![icon](${tinyDataUrl})\n`;

    const extracted = await extractBlobsFromMarkdown(originalMd, keys.encKey, keys.macKey);
    assert.equal(extracted.blobRefs.length, 1);
    assert.equal(extracted.blobs.size, 1);
    assert.ok(extracted.contentWithRefs.includes(`zenmark-blob://${extracted.blobRefs[0]}`));
    assert.ok(!extracted.contentWithRefs.includes(largeDataUrl));
    // Small image below 8 KB stays inline
    assert.ok(extracted.contentWithRefs.includes(tinyDataUrl));

    const hydrated = await hydrateBlobsInMarkdown(extracted.contentWithRefs, async (blobId) => {
      const cipher = extracted.blobs.get(blobId);
      if (!cipher) return null;
      const dec = await decryptBlobPayload(keys.encKey, cipher);
      return dec.dataUrl;
    });

    assert.equal(hydrated, originalMd);
  });

  it('encodes/decodes pairing codes and enforces HTTPS URL normalization', () => {
    const code = encodePairingCode({
      serverUrl: 'https://tw1.nglsls.site///',
      username: 'admin',
      passphrase: 'Secret#Passphrase',
    });
    assert.ok(code.startsWith('zenmark-sync://'));

    const decoded = decodePairingCode(code);
    assert.deepEqual(decoded, {
      serverUrl: 'https://tw1.nglsls.site',
      username: 'admin',
      passphrase: 'Secret#Passphrase',
    });

    assert.equal(normalizeServerUrl('https://tw1.nglsls.site/'), 'https://tw1.nglsls.site');
    assert.equal(normalizeServerUrl('http://127.0.0.1:8787/'), 'http://127.0.0.1:8787');
    assert.throws(() => normalizeServerUrl('http://tw1.nglsls.site'), /HTTPS/);
    assert.equal(formatStorageBytes(5 * 1024 * 1024), '5.0 MB');
  });
});
