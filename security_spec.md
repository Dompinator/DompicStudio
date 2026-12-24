# DompicSTUDIO Firestore Security Specification

## Data Invariants
1. Every document in `/users/{userId}` belongs strictly to `request.auth.uid == userId` and requires `email_verified == true`.
2. PII (`email`) is isolated inside `/users/{userId}/private/{infoId}` and is never readable or listable by any user other than `userId`.
3. Every document in `/projects/{projectId}` has an immutable `ownerId` matching `request.auth.uid`, an `id` matching `{projectId}`, valid bounds (`bpm` 40–240, `tracks.size() <= 64`, `vstLibrary.size() <= 100`, `name.size()` 1–80), and server-generated `createdAt`/`updatedAt` timestamps.
4. No client may list `/users` or `/users/{userId}/private` or list `/projects` belonging to another user.
5. No shadow/extra fields are allowed on create or update.

6. Every document in `/publicInstruments/{instrumentId}` is readable by all users when `isPublic == true`, has an immutable `authorId == request.auth.uid`, an `id == instrumentId`, contains NO PII (only `authorName`), enforces bounded lengths (`name` 1–50, `category` 1–36, `detail` 0–80, `authorName` 1–60, `waveParamsJson` 20–65536), and ONLY the verified studio owner (`request.auth.token.email == 'codompic@gmail.com' && request.auth.token.email_verified == true`) can create, update, or delete documents.

## Dirty Dozen Adversarial Payloads
1. Unauthenticated read on `/projects/proj_1` → PERMISSION_DENIED
2. Unverified email user writing `/users/uid1` → PERMISSION_DENIED
3. User A reading User B's `/users/uidB/private/profile` → PERMISSION_DENIED
4. User A creating `/projects/proj_1` with `ownerId: "uidB"` → PERMISSION_DENIED
5. User A creating `/projects/proj_1` with ghost field `isAdmin: true` → PERMISSION_DENIED
6. User A creating `/projects/proj_1` with forged `createdAt` (not `request.time`) → PERMISSION_DENIED
7. User A updating `/projects/proj_1` to reassign `ownerId` to `"uidB"` → PERMISSION_DENIED
8. User A updating `/projects/proj_1` with `bpm: 9999` → PERMISSION_DENIED
9. User A creating `/projects/bad$id!` (invalid ID regex) → PERMISSION_DENIED
10. User A listing `/projects` without `where('ownerId', '==', uid)` → PERMISSION_DENIED
11. User A deleting User B's `/projects/projB` → PERMISSION_DENIED
12. User A updating `/projects/proj_1` with `name: ""` or `name` > 80 chars → PERMISSION_DENIED
13. Normal verified user (not `codompic@gmail.com`) creating, updating, or deleting `/publicInstruments/inst_1` → PERMISSION_DENIED
14. Unverified user with spoofed email claim `codompic@gmail.com` (`email_verified: false`) writing `/publicInstruments/inst_1` → PERMISSION_DENIED
15. Creator admin publishing `/publicInstruments/inst_1` with `authorId: "uidB"` or `waveParamsJson` > 65536 chars or empty `category` → PERMISSION_DENIED
16. Unauthenticated query listing `/publicInstruments` without `where('isPublic', '==', true)` → PERMISSION_DENIED

