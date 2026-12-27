import { sql } from "drizzle-orm"
import { index, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core"
import { boolInt, createdAtMs, jsonText, timestampMs, updatedAtMs } from "./columns"
import { type examSubjects, userRoles } from "./enums"

export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolInt("email_verified").default(false).notNull(),

  image: text("image"),

  username: text("username").notNull().unique(),
  school: text("school"),
  schoolAddress: text("school_address"),
  schoolLogo: text("school_logo"),
  gradesTaught: jsonText<Array<number>>("grades_taught"),
  subjectsTaught: jsonText<Array<(typeof examSubjects)[number]>>("subjects_taught"),
  profileCompleted: boolInt("profile_completed").default(false).notNull(),
  locale: text("locale").default("id-ID").notNull(),
  timezone: text("timezone").default("Asia/Jakarta").notNull(),
  lastLoginAt: timestampMs("last_login_at"),
  role: text("role", { enum: userRoles }).notNull().default("teacher"),

  createdAt: createdAtMs(),
  updatedAt: updatedAtMs()
}, (t) => [uniqueIndex("user_single_super_admin").on(t.role).where(sql`role = 'super_admin'`)])

export const session = sqliteTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestampMs("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: createdAtMs(),
  updatedAt: updatedAtMs(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" })
}, (t) => [index("session_user_id_idx").on(t.userId)])

export const account = sqliteTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestampMs("access_token_expires_at"),
  refreshTokenExpiresAt: timestampMs("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: createdAtMs(),
  updatedAt: updatedAtMs()
}, (t) => [index("account_user_id_idx").on(t.userId)])

export const verification = sqliteTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestampMs("expires_at").notNull(),
  createdAt: createdAtMs(),
  updatedAt: updatedAtMs()
}, (t) => [index("verification_identifier_idx").on(t.identifier)])
