import { Schema } from "effect"

export const UserRoleSchema = Schema.Literal("teacher", "super_admin")
export type UserRole = typeof UserRoleSchema.Type

export const AdminAuditIdSchema = Schema.String.pipe(Schema.brand("AdminAuditId"))
export type AdminAuditId = typeof AdminAuditIdSchema.Type

const IsoDate = Schema.String

export const AdminOverviewSchema = Schema.Struct({
  teachers: Schema.Number,
  exams: Schema.Number,
  publicSheets: Schema.Number,
  questions: Schema.Number,
  classes: Schema.Number,
  students: Schema.Number,
  templates: Schema.Number,
  sessions: Schema.Number,
  submissions: Schema.Number,
  materials: Schema.Number
})
export type AdminOverview = typeof AdminOverviewSchema.Type

export const AdminUserSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  email: Schema.String,
  role: UserRoleSchema,
  school: Schema.NullOr(Schema.String),
  emailVerified: Schema.Boolean,
  providers: Schema.Array(Schema.String),
  examCount: Schema.Number,
  classCount: Schema.Number,
  lastLoginAt: Schema.NullOr(IsoDate),
  createdAt: IsoDate
})
export type AdminUser = typeof AdminUserSchema.Type

export const AdminExamSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  ownerId: Schema.String,
  ownerEmail: Schema.String,
  subject: Schema.NullOr(Schema.String),
  grade: Schema.Number,
  status: Schema.String,
  isPublic: Schema.Boolean,
  inBank: Schema.Boolean,
  questionCount: Schema.Number,
  createdAt: IsoDate
})
export type AdminExam = typeof AdminExamSchema.Type

export const AdminQuestionSchema = Schema.Struct({
  id: Schema.String,
  number: Schema.Number,
  type: Schema.String,
  text: Schema.String,
  status: Schema.String
})
export type AdminQuestion = typeof AdminQuestionSchema.Type

export const AdminExamDetailSchema = Schema.Struct({
  exam: AdminExamSchema,
  questions: Schema.Array(AdminQuestionSchema)
})
export type AdminExamDetail = typeof AdminExamDetailSchema.Type

export const AdminClassSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  ownerId: Schema.String,
  ownerEmail: Schema.String,
  grade: Schema.NullOr(Schema.Number),
  studentCount: Schema.Number,
  students: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
  createdAt: IsoDate
})
export type AdminClass = typeof AdminClassSchema.Type

export const AdminSessionSchema = Schema.Struct({
  id: Schema.String,
  sessionCode: Schema.String,
  examId: Schema.String,
  examTitle: Schema.String,
  ownerEmail: Schema.String,
  className: Schema.String,
  status: Schema.String,
  opensAt: IsoDate,
  closesAt: IsoDate,
  participantCount: Schema.Number,
  submittedCount: Schema.Number
})
export type AdminSession = typeof AdminSessionSchema.Type

export const AdminSubmissionSchema = Schema.Struct({
  id: Schema.String,
  studentName: Schema.String,
  submittedAt: Schema.NullOr(IsoDate),
  score: Schema.NullOr(Schema.Number),
  correctCount: Schema.NullOr(Schema.Number),
  totalCount: Schema.NullOr(Schema.Number),
  gradedStatus: Schema.NullOr(Schema.String)
})
export type AdminSubmission = typeof AdminSubmissionSchema.Type

export const AdminMaterialSchema = Schema.Struct({
  id: Schema.String,
  fileName: Schema.String,
  ownerEmail: Schema.String,
  fileSize: Schema.Number,
  status: Schema.String,
  pageCount: Schema.NullOr(Schema.Number),
  uploadedAt: IsoDate,
  deleted: Schema.Boolean
})
export type AdminMaterial = typeof AdminMaterialSchema.Type

export const AdminAuditEntrySchema = Schema.Struct({
  id: AdminAuditIdSchema,
  actorEmail: Schema.NullOr(Schema.String),
  action: Schema.String,
  targetType: Schema.String,
  targetId: Schema.String,
  targetLabel: Schema.String,
  createdAt: IsoDate
})
export type AdminAuditEntry = typeof AdminAuditEntrySchema.Type

export const AdminConfirmInputSchema = Schema.Struct({
  confirm: Schema.String
})
export type AdminConfirmInput = typeof AdminConfirmInputSchema.Type

export const AdminExamVisibilityInputSchema = Schema.Struct({
  isPublic: Schema.Boolean
})
export type AdminExamVisibilityInput = typeof AdminExamVisibilityInputSchema.Type

export const AdminListQuerySchema = Schema.Struct({
  q: Schema.optional(Schema.String)
})
export type AdminListQuery = typeof AdminListQuerySchema.Type
