const SAFE_EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/

export function superAdminBootstrapSql(email: string): string {
  const normalized = email.trim().toLowerCase()
  if (!SAFE_EMAIL.test(normalized)) {
    throw new Error("SUPER_ADMIN_EMAIL must be a plain email address")
  }
  const match = `lower(email) = '${normalized}'`
  return [
    `UPDATE user SET role = 'super_admin' WHERE ${match} AND email_verified = 1`,
    `  AND EXISTS (SELECT 1 FROM account WHERE account.user_id = user.id AND account.provider_id = 'google')`,
    `  AND NOT EXISTS (SELECT 1 FROM user AS holder WHERE holder.role = 'super_admin');`,
    `INSERT INTO admin_audit_log (id, actor_user_id, action, target_type, target_id, target_label)`,
    `  SELECT lower(hex(randomblob(16))), id, 'super_admin.bootstrap', 'user', id, email FROM user`,
    `  WHERE ${match} AND role = 'super_admin'`,
    `  AND NOT EXISTS (SELECT 1 FROM admin_audit_log WHERE action = 'super_admin.bootstrap' AND target_id = user.id);`,
    `SELECT email, role FROM user WHERE role = 'super_admin';`,
    ``
  ].join("\n")
}
