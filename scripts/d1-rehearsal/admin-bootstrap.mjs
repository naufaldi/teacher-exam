// Runs the super-admin bootstrap SQL (admin:bootstrap --d1-sql) against the rehearsal's local D1 and
// asserts the single-admin rules: imported users start as teachers, the first grant works once, a repeat
// is a no-op, a second person is refused, and the unique index blocks a direct second grant.
// Usage: node scripts/d1-rehearsal/admin-bootstrap.mjs <persist-dir> <admin-email> <teacher-email>
import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const [persist, adminEmail, teacherEmail] = process.argv.slice(2)
const root = resolve(new URL("../..", import.meta.url).pathname)
const wrangler = join(root, "node_modules/.bin/wrangler")
const d1 = ["d1", "execute", "teacher-exam", "--local", "--persist-to", persist]
const scratch = mkdtempSync(join(tmpdir(), "teacher-exam-admin-"))

function rows(sql) {
  const out = execFileSync(wrangler, [...d1, "--json", "--command", sql], { cwd: root, encoding: "utf8" })
  return JSON.parse(out).flatMap((result) => result.results ?? [])
}

function roles() {
  return Object.fromEntries(rows("SELECT email, role FROM user ORDER BY email").map((row) => [row.email, row.role]))
}

function bootstrapAudits() {
  return rows("SELECT count(*) AS n FROM admin_audit_log WHERE action = 'super_admin.bootstrap'")[0].n
}

function bootstrap(email) {
  const sql = execFileSync("pnpm", ["--silent", "--filter", "@teacher-exam/api", "admin:bootstrap", "--d1-sql"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, SUPER_ADMIN_EMAIL: email }
  })
  const file = join(scratch, `${email}.sql`)
  writeFileSync(file, sql)
  execFileSync(wrangler, [...d1, "--yes", "--file", file], { cwd: root, stdio: "pipe" })
}

assert.deepEqual(roles(), { [adminEmail]: "teacher", [teacherEmail]: "teacher" })
console.log("ok  imported users start as teachers")

bootstrap(adminEmail)
assert.deepEqual(roles(), { [adminEmail]: "super_admin", [teacherEmail]: "teacher" })
assert.equal(bootstrapAudits(), 1)
console.log(`ok  first grant makes ${adminEmail} super admin with one audit row`)

bootstrap(adminEmail)
assert.deepEqual(roles(), { [adminEmail]: "super_admin", [teacherEmail]: "teacher" })
assert.equal(bootstrapAudits(), 1)
console.log("ok  repeat grant is a no-op")

bootstrap(teacherEmail)
assert.deepEqual(roles(), { [adminEmail]: "super_admin", [teacherEmail]: "teacher" })
assert.equal(bootstrapAudits(), 1)
console.log(`ok  second grant for a Google-verified ${teacherEmail} is refused`)

const direct = spawnSync(
  wrangler,
  [...d1, "--command", `UPDATE user SET role = 'super_admin' WHERE email = '${teacherEmail}'`],
  { cwd: root, encoding: "utf8" }
)
assert.notEqual(direct.status, 0)
assert.match(`${direct.stdout}${direct.stderr}`, /UNIQUE constraint failed/)
assert.deepEqual(roles(), { [adminEmail]: "super_admin", [teacherEmail]: "teacher" })
console.log("ok  unique index blocks a direct second super admin")
