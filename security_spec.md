# Security Specification & Payload-First Security TDD

## 1. Data Invariants & Relationship Mapping
- **Master Source of Truth**: Every document and preference record is strictly isolated under `/users/{userId}/...` where `{userId}` MUST equal `request.auth.uid` and `request.auth.token.email_verified == true`.
- **No PII Collection**: User emails, phones, and addresses are not stored in Firestore.
- **Document Invariants (`/users/{userId}/documents/{docId}`)**:
  - `id` MUST match `{docId}` and match `^[a-zA-Z0-9_\-]+$` (max 64 chars).
  - `ownerId` MUST match `{userId}` and `request.auth.uid`, and is immutable after creation.
  - `title` MUST be a non-empty string (`1..160` chars).
  - `content` MUST be a string (`0..500000` chars).
  - `folder` MUST be a non-empty string (`1..48` chars).
  - `pinned` MUST be a boolean.
  - `tags` MUST be a list of at most 10 strings (if non-empty, element 0 verified as string `<= 32` chars).
  - `createdAt` MUST equal `request.time` on create and remain immutable on update.
  - `updatedAt` MUST equal `request.time` on both create and update.
- **Preferences Invariants (`/users/{userId}/preferences/{prefId}`)**:
  - `prefId` MUST be `'workspace'`.
  - `ownerId` MUST match `{userId}` and `request.auth.uid`, and is immutable after creation.
  - `colorMode` in `['light', 'dark']`, `editorFont` in `['mono', 'sans', 'serif']`.
  - `fontSize` in `12..24`, `lineHeight` in `1.2..2.2`, `previewWidth` in `600..1200`.
  - `customTheme` map strictly allows `['bg', 'surface', 'text', 'accent']` hex strings (`<= 16` chars).
  - `shortcuts` map strictly bounded to `<= 20` keys.

## 2. The "Dirty Dozen" Attack Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Read/Write**: Reading `/users/alice/documents/doc1` with `auth == null`.
2. **Cross-User Read (PII/Private Data Leak)**: User `bob` reading `/users/alice/documents/doc1`.
3. **Unverified Email Write**: Authenticated user with `email_verified: false` creating a document.
4. **Identity Spoofing on Create**: User `alice` creating `/users/alice/documents/doc1` with `ownerId: "bob"`.
5. **Shadow / Ghost Field Injection**: Creating or updating a document with an extra `isAdmin: true` field.
6. **ID Poisoning**: Creating `/users/alice/documents/../../../evil$id` or a 200-char docId.
7. **Resource Exhaustion (Value Poisoning)**: Setting `title` to a 500-char string or `content` > 500,000 chars.
8. **Unbounded Array Attack**: Setting `tags` to an array of 15 items or non-string first item `[123]`.
9. **Immutable Field Tampering**: Updating `ownerId`, `id`, or `createdAt` on an existing document.
10. **Forged Timestamp Attack**: Passing a client-forged `updatedAt` timestamp instead of `request.time`.
11. **Invalid Enum Injection**: Updating `preferences/workspace` with `colorMode: "neon"` or `fontSize: 999`.
12. **Arbitrary Preference Path**: Creating `/users/alice/preferences/arbitraryId` instead of `workspace`.
