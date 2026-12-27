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

| Data | View | Create | Edit | Delete | Notes |
| --- | --- | --- | --- | --- | --- |
| Teacher accounts | All, with sign-in providers, counts, last login | No | No | Yes, typed email, audited, cascades their data | Cannot delete self or a super admin |
| Exams / sheets | All, with owner and question count | No | Publish or hide a banked sheet (audited) | Yes, typed title, audited | |
| Questions | Read inside an exam | No | No | Only by deleting the exam | Content stays the teacher's |
| Classes and students | All, with roster preview | No | No | Class, typed name, audited (students and sessions cascade) | |
| Exam sessions | All, with participation counts | No | Close (audited) | Only through the class or exam | |
| Submissions and grades | Per session | No | No | Only through the session's class or exam | Grade corrections stay with the teacher |
| Materials (PDF uploads) | All | No | No | No | |
| Templates | Count only | No | No | No | |
| Audit log | Newest 200 | Automatic | No | No | |

Lists return the newest 200 rows and support a text search. Deletes are plain database deletes, like the teacher's own delete: uploaded images in object storage are not cleaned up.
