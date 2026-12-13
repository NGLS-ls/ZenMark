import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const rules = fs.readFileSync('firestore.rules', 'utf8');

test('firestore.rules enforces default-deny catch-all and rules_version 2', () => {
  assert.match(rules, /rules_version\s*=\s*'2';/);
  assert.match(rules, /match\s+\/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('firestore.rules enforces verified user ownership, strict key whitelists, and server timestamps', () => {
  assert.match(rules, /request\.auth\.token\.email_verified == true/);
  assert.match(rules, /isValidDocument\(incoming\(\), userId, docId\)/);
  assert.match(rules, /isValidPreferences\(incoming\(\), userId\)/);
  assert.match(rules, /data\.keys\(\)\.hasAll\(/);
  assert.match(rules, /data\.keys\(\)\.hasOnly\(/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(/);
  assert.match(rules, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rules, /incoming\(\)\.updatedAt == request\.time/);
  assert.match(rules, /incoming\(\)\.createdAt == existing\(\)\.createdAt/);
  assert.match(rules, /incoming\(\)\.ownerId == existing\(\)\.ownerId/);
});

test('firestore.rules enforces secure list queries and size bounds on strings and arrays', () => {
  assert.match(rules, /allow list:[\s\S]*?isVerifiedOwner\(userId\)[\s\S]*?resource\.data\.ownerId == request\.auth\.uid/);
  assert.match(rules, /data\.title\.size\(\) <= 160/);
  assert.match(rules, /data\.content\.size\(\) <= 300000/);
  assert.match(rules, /tags\.size\(\) <= 10/);
  assert.match(rules, /isValidTag\(tags\[9\]\)/);
  assert.match(rules, /isValidHexColor\(theme\.bg\)/);
  assert.match(rules, /isValidShortcutMap\(data\.shortcuts\)/);
});
