# Super admin

Teacher Exam has exactly one super admin, who manages every teacher's data from `/admin`. Everyone else is an ordinary teacher (`user.role = 'teacher'`) and can only touch their own records.

## How the single admin is enforced

- `user.role` is `teacher` (the default for every existing and new account) or `super_admin`.
- A partial unique index, `user_single_super_admin ON user(role) WHERE role = 'super_admin'`, lets the database hold at most one super admin. Two bootstraps racing each other cannot both win.
- Sign-up and profile updates cannot set the role: better-auth declares the field with `input: false`.
- Every `/api/admin/*` call checks the session (401 without one) and then reads the role fresh from the database (403 for teachers). The UI hides the Admin link and shows "Tidak punya akses" to teachers, but the server enforces it regardless.
- The super admin cannot delete their own account, either from `/admin` or from Akun → Hapus akun (both return 409). They also cannot delete another super admin.

## Bootstrap (one time per environment)

Requirements for the email you pass:

1. An account with that email already exists, meaning the person has signed in with Google at least once.
2. `email_verified = 1`. Google sign-in sets this.
3. A linked `google` account row.
4. Nobody else is super admin yet.

If any requirement fails, nothing changes and the command says why. A repeat run for the same person is a no-op. Credentials, sessions and other records are never touched. A successful grant writes one `super_admin.bootstrap` row to `admin_audit_log`.

### Node and SQLite (local, VPS)

```bash
SUPER_ADMIN_EMAIL=you@example.com pnpm --filter @teacher-exam/api admin:bootstrap
```

On the VPS, run it inside the API container so it uses the production `DATABASE_URL`. Apply migration `0002_super_admin` first. The normal release path (Build and Deploy) runs it.

### Cloudflare D1

The Worker has no shell, so the same guarded statements run through Wrangler:

```bash
SUPER_ADMIN_EMAIL=you@example.com pnpm --silent --filter @teacher-exam/api admin:bootstrap --d1-sql > /tmp/super-admin.sql
npx wrangler d1 execute <database> --remote --file /tmp/super-admin.sql
```

The generated SQL repeats every requirement in its `WHERE` clauses, refuses any email that is not a plain address, and ends with `SELECT email, role FROM user WHERE role = 'super_admin'` so you can see the result. The unique index still blocks a second admin. Migration `0002_super_admin` must already be applied to D1 (`wrangler d1 migrations apply`).

## Changing or removing the super admin

There is no UI for this, on purpose. An operator with database access does it in two steps: set the current holder back to `teacher`, then run the bootstrap for the new person. Record why in `admin_audit_log` by hand if needed.

## What the super admin can do

Every edit carries the version (`updatedAt`) the admin saw. If someone changed the record in the meantime, the API answers 409 and writes nothing. Each write and its `admin_audit_log` row commit in one batch (a D1 batch on Workers, one transaction on SQLite), and the audit row's `detail` keeps the values from before the change. Ownership never moves: every record stays with the teacher who made it.

| Data | View | Create | Edit | Delete | Notes |
| --- | --- | --- | --- | --- | --- |
| Teacher accounts | All, with sign-in providers, counts, last login | No | Name, school, school address | Yes, typed email, cascades their data | No edits to email, role, username, password, sign-in accounts or sessions, and no impersonation. Cannot edit or delete self or the super admin here |
| Exams / sheets | All, with owner, question count and metadata | No | Title, exam type, school, academic year, semester, date, instructions. Publish or hide a banked sheet | Yes, typed title | Edits are refused while a session for the sheet is scheduled or open |
| Questions | Inside an exam, with the lock state | No | Text, options, answer key, true/false statements, using the same merge rules as the teacher editor | Only by deleting the exam | Refused while a session is scheduled or open, and once any student has joined a session for the sheet, so recorded results never disagree with the key |
| Classes and students | All, with the full roster and which students have answers | Add a student | Class name and grade; student name and NIS | Class with typed name (students and sessions cascade). Student with typed name | A student who has joined any session cannot be removed, because removal would cascade to their answers |
| Exam sessions | All, with participation counts | No | Close. Reschedule a session that has not opened yet (close must be after open) | Only through the class or exam | |
| Submissions and grades | Per session | No | Correct a score with a required reason | Only through the session's class or exam | The student's submitted answers and the auto-graded per-question breakdown stay untouched. The result becomes `manual`; the audit keeps the old score, status, grading time and the reason |
| Materials (PDF uploads) | All | No | No | Soft delete with typed file name | The record stays, so exams that used it keep their link. The stored file is removed like the teacher's own delete; if removing the file fails, the record stays deleted and a warning is logged |
| Templates | All, with owner and usage | No | Name and description | Yes, typed name | Template settings stay with the teacher |
| Audit log | All, newest first, with the reason for grade corrections | Automatic | No | No | |

Every list pages in steps of 200 (`?offset=200`, `400`, …; responses are `{ items, nextOffset }`) and supports a text search; the panel shows "Muat lagi" when there is more. Deletes from the teacher, exam and class rows are plain database deletes like the teacher's own delete: they cascade to sessions and submissions after the typed confirmation, and uploaded question images in object storage are not cleaned up.
