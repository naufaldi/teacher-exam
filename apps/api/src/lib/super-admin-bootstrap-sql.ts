const SAFE_EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/
const SCRYPT_HASH = /^[0-9a-f]{32}:[0-9a-f]{128}$/
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/

export interface SuperAdminCredentialInput {
  readonly email: string
  readonly passwordHash: string
  readonly userId: string
  readonly accountId: string
  readonly auditId: string
  readonly username: string
  readonly nowMs: number
}

type Checked = {
  readonly email: string
  readonly hash: string
  readonly userId: string
  readonly accountId: string
  readonly auditId: string
  readonly username: string
  readonly now: number
}

export function normalizeSuperAdminEmail(email: string): string {
  const normalized = email.trim().toLowerCase()
  if (!SAFE_EMAIL.test(normalized)) {
    throw new Error("SUPER_ADMIN_EMAIL must be a plain email address")
  }
  return normalized
}

function check(input: SuperAdminCredentialInput): Checked {
  const email = normalizeSuperAdminEmail(input.email)
  if (!SCRYPT_HASH.test(input.passwordHash)) {
    throw new Error("Password hash must be a better-auth scrypt hash")
  }
  for (const id of [input.userId, input.accountId, input.auditId, input.username]) {
    if (!SAFE_ID.test(id)) throw new Error("Bootstrap ids must be short url-safe strings")
  }
  if (!Number.isSafeInteger(input.nowMs) || input.nowMs <= 0) throw new Error("nowMs must be a positive integer")
  return {
    email,
    hash: input.passwordHash,
    userId: input.userId,
    accountId: input.accountId,
    auditId: input.auditId,
    username: input.username,
    now: input.nowMs
  }
}

const passwordOnlyHolder = (email: string) =>
  `SELECT id FROM user WHERE lower(email) = '${email}' AND role = 'super_admin'` +
  ` AND NOT EXISTS (SELECT 1 FROM account WHERE account.user_id = user.id AND account.provider_id <> 'credential')`

/**
 * Creates the single super admin as a password-only account. Every statement is
 * guarded, so a rerun, an email owned by a teacher, or an existing holder changes nothing.
 */
export function createSuperAdminStatements(input: SuperAdminCredentialInput): ReadonlyArray<string> {
  const c = check(input)
  return [
    `INSERT INTO user (id, name, email, email_verified, username, role, profile_completed, created_at, updated_at)` +
    ` SELECT '${c.userId}', 'Super Admin', '${c.email}', 1, '${c.username}', 'super_admin', 1, ${c.now}, ${c.now}` +
    ` WHERE NOT EXISTS (SELECT 1 FROM user WHERE lower(email) = '${c.email}')` +
    ` AND NOT EXISTS (SELECT 1 FROM user WHERE role = 'super_admin')`,
    `INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at)` +
    ` SELECT '${c.accountId}', id, 'credential', id, '${c.hash}', ${c.now}, ${c.now} FROM user` +
    ` WHERE id = '${c.userId}' AND NOT EXISTS (SELECT 1 FROM account WHERE account.user_id = user.id)`,
    `INSERT INTO admin_audit_log (id, actor_user_id, action, target_type, target_id, target_label, created_at)` +
    ` SELECT '${c.auditId}', id, 'super_admin.bootstrap', 'user', id, email, ${c.now} FROM user` +
    ` WHERE id = '${c.userId}' AND NOT EXISTS (SELECT 1 FROM admin_audit_log WHERE id = '${c.auditId}')`
  ]
}

/**
 * Explicit recovery: replaces the password of the existing password-only super admin,
 * signs that admin out everywhere and records it. Teachers and Google-linked holders are untouched.
 */
export function resetSuperAdminPasswordStatements(input: SuperAdminCredentialInput): ReadonlyArray<string> {
  const c = check(input)
  const holder = passwordOnlyHolder(c.email)
  return [
    `UPDATE account SET password = '${c.hash}', updated_at = ${c.now}` +
    ` WHERE provider_id = 'credential' AND user_id IN (${holder})`,
    `INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at)` +
    ` SELECT '${c.accountId}', id, 'credential', id, '${c.hash}', ${c.now}, ${c.now} FROM user` +
    ` WHERE id IN (${holder}) AND NOT EXISTS (SELECT 1 FROM account WHERE account.user_id = user.id)`,
    `DELETE FROM session WHERE user_id IN (${holder})`,
    `INSERT INTO admin_audit_log (id, actor_user_id, action, target_type, target_id, target_label, created_at)` +
    ` SELECT '${c.auditId}', id, 'super_admin.password_reset', 'user', id, email, ${c.now} FROM user` +
    ` WHERE id IN (${holder})`
  ]
}

export function superAdminStatusSql(): string {
  return `SELECT id, email, role,` +
    ` (SELECT count(*) FROM account WHERE account.user_id = user.id AND account.provider_id = 'credential') AS credentials,` +
    ` (SELECT count(*) FROM account WHERE account.user_id = user.id AND account.provider_id <> 'credential') AS otherProviders` +
    ` FROM user WHERE role = 'super_admin'`
}

export function superAdminD1Script(statements: ReadonlyArray<string>): string {
  return [...statements, superAdminStatusSql()].map((statement) => `${statement};`).join("\n") + "\n"
}
