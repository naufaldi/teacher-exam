# Super admin

Teacher Exam has exactly one super admin, who manages every teacher's data from `/admin`. The super admin is a separate account that signs in with **email and password** at `/masuk-admin`. Teachers keep signing in with Google and can only touch their own records (`user.role = 'teacher'`).

## How the single admin is enforced

- `user.role` is `teacher` (the default for every existing and new account) or `super_admin`. A partial unique index, `user_single_super_admin ON user(role) WHERE role = 'super_admin'`, lets the database hold at most one super admin.
- The super admin account has exactly one sign-in method: a better-auth `credential` account holding a scrypt hash. Every `/api/admin/*` call checks the session against the database, skipping the 5-minute cookie cache, so sign-out takes effect immediately. Without a session the call gets 401. It then requires `role = 'super_admin'`, a credential account and **no other provider**. Anything else gets 403.
- Google can never confer admin:
  - better-auth refuses to create or link any account for the super admin, so Google sign-in with the admin's email fails instead of linking.
  - better-auth also refuses any admin session that does not come from password sign-in (`/sign-in/email`, or `/change-password` while signed in).
  - A holder left over from the old Google bootstrap (#312) gets 403, even with a live session.
- Password sign-in is for the super admin only. Outside local dev auth (`DEV_AUTH_ENABLED`), a teacher who somehow has a password still gets the same generic `INVALID_EMAIL_OR_PASSWORD` 401 as a wrong password. Password sign-up is disabled and there is no reset email.
- Brute force: `POST /api/auth/sign-in/email` is limited in the persisted `rate_limit_counters` store, which is shared across processes and Worker isolates:
  - 5 per minute and 30 per hour per client.
  - 10 per 15 minutes per submitted email.
  - Further attempts get 429 with `Retry-After`. If the store is unavailable, sign-in is refused with 503.
  - On Workers the client is `cf-connecting-ip`. On the VPS it is the socket peer, or `cf-connecting-ip` from a trusted proxy (`TRUSTED_PROXY_IPS` / `TRUSTED_PROXY_HOSTS`).
  - The real defence is the password itself: at least 16 characters, ideally 32 random ones.
- Role and sign-up fields cannot be set by users: better-auth declares `role` with `input: false`. The super admin cannot delete their own account (409).

## Bootstrap (one time per environment)

The bootstrap creates the admin account itself. Pick an email that **no teacher account uses** (for example a dedicated `admin@…` address) and a generated password.

- Input: `SUPER_ADMIN_EMAIL` from the environment. The password is read from **stdin**, or from `SUPER_ADMIN_PASSWORD` (for `sops exec-env`). Never pass it as a command argument.
- The password must be 16–128 characters. The script never prints it. The database and the D1 SQL only ever hold the scrypt hash.
- Results:
  - **Created:** one user (`role = super_admin`, email verified, profile complete), one credential account and one `super_admin.bootstrap` audit row (one transaction on SQLite; on D1 each statement is guarded on its own).
  - **Already exists:** if the email is already the password super admin, nothing changes and the password is **not** replaced. A rerun is safe.
  - **Refused, nothing written:**
    - The email belongs to a teacher (`email_in_use`).
    - Another super admin exists (`another_super_admin`).
    - A Google-linked holder from the old bootstrap exists (`legacy_google_holder`, see Transition).
    - The password is too short or too long (`weak_password`).

### Node and SQLite (local, VPS)

Generate the password straight into your password manager or an owner-only file, then pipe it in:

```bash
# local example: keep the password only in a file readable by you
umask 077 && openssl rand -base64 32 > ~/.super-admin-password
SUPER_ADMIN_EMAIL=admin@example.com pnpm --filter @teacher-exam/api admin:bootstrap < ~/.super-admin-password
```

On the VPS, run it inside the API container so it uses the production `DATABASE_URL`, and pipe the password over stdin (`docker compose exec -T api … < file`) rather than putting it on the command line. Apply migrations first. The normal release path (Build and Deploy) runs them.

### Cloudflare D1

The Worker has no shell, so the script prints guarded SQL that Wrangler runs. The SQL contains only the hash. Delete the file afterwards.

```bash
umask 077
sql=$(mktemp)
SUPER_ADMIN_EMAIL=admin@example.com pnpm --silent --filter @teacher-exam/api admin:bootstrap --d1-sql \
  < ~/.super-admin-password > "$sql"
npx wrangler d1 execute <database> --remote --file "$sql"
rm -f "$sql"
```

Every statement repeats the rules in its `WHERE` clause: no existing user with that email, no existing super admin. The unique index still blocks a second admin. The file ends with `SELECT id, email, role, credentials, otherProviders FROM user WHERE role = 'super_admin'`. A healthy result is one row with `credentials = 1` and `otherProviders = 0`. D1 cannot report a refusal, so if that row is missing or shows a different email, nothing was created; read the reasons above. If the row shows `credentials = 0`, the run stopped after creating the user: run the same command with `--reset-password` to set its password. The local rehearsal (`scripts/d1-rehearsal/admin-bootstrap.mjs`) runs exactly this flow against local D1.

## Signing in

1. Open `/masuk-admin` (a signed-out visit to `/admin` redirects there).
2. Enter the admin email and password. Success opens `/admin`. A wrong email or password shows one generic message, and repeated failures show a wait message.
3. **Keluar** in the header signs out and revokes the session on the server.

Teachers use the normal landing page and **Masuk dengan Google**. Nothing changes for them.

## Recovery: forgotten or leaked password

There is no reset email. An operator with database access runs the bootstrap with `--reset-password` (same input rules, same `--d1-sql` option for D1):

```bash
umask 077 && openssl rand -base64 32 > ~/.super-admin-password
SUPER_ADMIN_EMAIL=admin@example.com pnpm --filter @teacher-exam/api admin:bootstrap --reset-password < ~/.super-admin-password
```

It works only for the existing password-only super admin with that email. It replaces the hash, deletes **all** of that admin's sessions and writes a `super_admin.password_reset` audit row. Teachers are never touched.

If repeated wrong guesses lock the email out (10 per 15 minutes), wait out the window. An operator can also delete the `credential-sign-in:%` rows from `rate_limit_counters`.

## Transition from the Google bootstrap (#312)

#312 made an existing Google-linked teacher the super admin. That path is removed:

- After this change ships, such a holder immediately gets 403 on `/api/admin/*`. Their teacher data and Google sign-in are untouched.
- The new bootstrap refuses to run while that holder still has the role (`legacy_google_holder`). Demote them first, then bootstrap the new admin:

```sql
UPDATE user SET role = 'teacher' WHERE role = 'super_admin'
  AND EXISTS (SELECT 1 FROM account WHERE account.user_id = user.id AND account.provider_id <> 'credential');
```

(SQLite: `sqlite3 $DATABASE_FILE`. D1: `wrangler d1 execute <database> --remote --command "…"`.)

Production never ran the Google bootstrap, so a fresh environment only needs the Bootstrap section.

## Changing the super admin

There is no UI for this, on purpose. An operator demotes the current holder (`UPDATE user SET role = 'teacher' WHERE role = 'super_admin'`), removes or keeps that account as needed, then bootstraps the new email. Record why in `admin_audit_log` by hand if needed.

## What the super admin can do

Every edit carries the version (`updatedAt`) the admin saw. If someone changed the record in the meantime, the API answers 409 and writes nothing. Each write and its `admin_audit_log` row commit in one batch (a D1 batch on Workers, one transaction on SQLite), and the audit row's `detail` keeps the values from before the change. Ownership never moves: every record stays with the teacher who made it.

| Data | View | Create | Edit | Delete | Notes |
| --- | --- | --- | --- | --- | --- |
| Teacher accounts | All, with sign-in providers, counts, last login | No | Name, school, school address | Yes, typed email, cascades their data | No edits to email, role, username, password, sign-in accounts or sessions, and no impersonation. Cannot edit or delete self or the super admin here |
| Exams / sheets | All, with owner, question count and metadata | No | Title, exam type, school, academic year, semester, date, instructions. Publish or hide a banked sheet | Yes, typed title | Edits are refused while a session for the sheet is scheduled or open |
| Questions | Inside an exam, with the lock state | No | Text, options, answer key, true/false statements, using the same merge rules as the teacher editor | Only by deleting the exam | Refused while a session is scheduled or open, and once any student has joined a session for the sheet, so recorded results never disagree with the key |
| Classes and students | All, with the full roster and which students have answers | Add a student | Class name and grade; student name and NIS | Class with typed name (students and sessions cascade). Student with typed name | A student who has joined any session cannot be removed, because removal would cascade to their answers. The teacher's own roster changes (adding or removing students) also move the class version, so an admin edit based on an older roster is refused with 409 and the teacher's change stays |
| Exam sessions | All, with participation counts | No | Close. Reschedule a session that has not opened yet (close must be after open) | Only through the class or exam | |
| Submissions and grades | Per session | No | Correct a score with a required reason | Only through the session's class or exam | The student's submitted answers and the auto-graded per-question breakdown stay untouched. The result becomes `manual`; the audit keeps the old score, status, grading time and the reason |
| Materials (PDF uploads) | All | No | No | Permanent, with typed file name | Extracted text, chunks and the stored file are erased and cannot be recovered. The record (file name, size) stays, so exams that used it keep their link. A failed file removal is retried automatically; see [Permanent deletion](PRODUCTION.md#permanent-deletion) |
| Templates | All, with owner and usage | No | Name and description | Yes, typed name | Template settings stay with the teacher |
| Audit log | All, newest first, with the reason for grade corrections | Automatic | No | No | |

Every list pages in steps of 200 (`?offset=200`, `400`, …; responses are `{ items, nextOffset }`) and supports a text search; the panel shows "Muat lagi" when there is more. Deletes from the teacher, exam and class rows are plain database deletes like the teacher's own delete: they cascade to sessions and submissions after the typed confirmation, and uploaded question images in object storage are not cleaned up. Deleting a teacher also erases all their PDF text, chunks and files.
