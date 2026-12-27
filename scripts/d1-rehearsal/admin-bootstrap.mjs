// Runs the password super-admin bootstrap SQL (admin:bootstrap --d1-sql, password on stdin) against the
// rehearsal's local D1 and asserts the single-admin rules: imported users stay teachers, a teacher's email
// is refused, the first run creates one password-only admin, a rerun keeps the original password, a second
// email is refused, and the unique index blocks a direct second grant. The SQL file holds only the scrypt
// hash and is deleted after each run.
// Usage: node scripts/d1-rehearsal/admin-bootstrap.mjs <persist-dir> <admin-email> <teacher-email>
//   with REHEARSAL_ADMIN_PASSWORD in the environment. WRANGLER_BIN and REHEARSAL_D1_DATABASE are set
//   by run.sh so every Wrangler call uses the rehearsal's isolated synthetic config.
import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const [persist, adminEmail, teacherEmail] = process.argv.slice(2)
const adminPassword = process.env["REHEARSAL_ADMIN_PASSWORD"] ?? ""
assert.ok(adminPassword.length >= 16, "REHEARSAL_ADMIN_PASSWORD (16+ characters) is required")
const root = resolve(new URL("../..", import.meta.url).pathname)
const wrangler = process.env["WRANGLER_BIN"] ?? join(root, "node_modules/.bin/wrangler")
const database = process.env["REHEARSAL_D1_DATABASE"] ?? "teacher-exam-rehearsal"
const d1 = ["d1", "execute", database, "--local", "--persist-to", persist]
const scratch = mkdtempSync(join(tmpdir(), "teacher-exam-admin-"))

function rows(sql) {
  const out = execFileSync(wrangler, [...d1, "--json", "--command", sql], { cwd: root, encoding: "utf8" })
  return JSON.parse(out).flatMap((result) => result.results ?? [])
}

function roles() {
  return Object.fromEntries(rows("SELECT email, role FROM user ORDER BY email").map((row) => [row.email, row.role]))
}

function adminAccounts() {
  return rows(
    "SELECT u.email AS email, a.provider_id AS provider, a.password AS hash FROM user u JOIN account a ON a.user_id = u.id WHERE u.role = 'super_admin'"
  )
}

function bootstrapAudits() {
  return rows("SELECT count(*) AS n FROM admin_audit_log WHERE action = 'super_admin.bootstrap'")[0].n
}

function bootstrap(email, password) {
  const sql = execFileSync("node", ["--import", "tsx/esm", "scripts/bootstrap-super-admin.ts", "--d1-sql"], {
    cwd: join(root, "apps/api"),
    encoding: "utf8",
    input: password,
    env: { ...process.env, SUPER_ADMIN_EMAIL: email, SUPER_ADMIN_PASSWORD: "" }
  })
  assert.ok(!sql.includes(password), "bootstrap SQL must never contain the password")
  const file = join(scratch, "bootstrap.sql")
  writeFileSync(file, sql, { mode: 0o600 })
  try {
    execFileSync(wrangler, [...d1, "--yes", "--file", file], { cwd: root, stdio: "pipe" })
  } finally {
    rmSync(file, { force: true })
  }
}

const imported = roles()
assert.ok(Object.keys(imported).length >= 2 && Object.values(imported).every((role) => role === "teacher"))
assert.equal(imported[teacherEmail], "teacher")
assert.equal(imported[adminEmail], undefined)
console.log("ok  imported users start as teachers and nobody is super admin")

bootstrap(teacherEmail, adminPassword)
assert.deepEqual(roles(), imported)
assert.equal(bootstrapAudits(), 0)
console.log(`ok  bootstrap refuses ${teacherEmail}, an existing Google teacher`)

bootstrap(adminEmail, adminPassword)
const created = adminAccounts()
assert.deepEqual(created.map(({ email, provider }) => ({ email, provider })), [{
  email: adminEmail,
  provider: "credential"
}])
assert.match(created[0].hash, /^[0-9a-f]{32}:[0-9a-f]{128}$/)
assert.equal(bootstrapAudits(), 1)
console.log(`ok  first run creates ${adminEmail} as the password-only super admin with one audit row`)

bootstrap(adminEmail, `${adminPassword}-changed`)
assert.deepEqual(adminAccounts(), created)
assert.equal(bootstrapAudits(), 1)
console.log("ok  rerun is a no-op and keeps the original password hash")

bootstrap("second.admin@example.test", adminPassword)
assert.equal(roles()["second.admin@example.test"], undefined)
assert.deepEqual(adminAccounts(), created)
console.log("ok  a second admin email is refused")

const direct = spawnSync(
  wrangler,
  [...d1, "--command", `UPDATE user SET role = 'super_admin' WHERE email = '${teacherEmail}'`],
  { cwd: root, encoding: "utf8" }
)
assert.notEqual(direct.status, 0)
assert.match(`${direct.stdout}${direct.stderr}`, /UNIQUE constraint failed/)
assert.equal(roles()[teacherEmail], "teacher")
console.log("ok  unique index blocks a direct second super admin")
