import { Schema } from "effect"
import { UpdateQuestionInputSchema } from "./api.js"
import { QuestionSchema } from "./entities.js"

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
  schoolAddress: Schema.NullOr(Schema.String),
  lastLoginAt: Schema.NullOr(IsoDate),
  createdAt: IsoDate,
  updatedAt: IsoDate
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
  instructions: Schema.NullOr(Schema.String),
  schoolName: Schema.NullOr(Schema.String),
  academicYear: Schema.NullOr(Schema.String),
  examType: Schema.String,
  examDate: Schema.NullOr(Schema.String),
  semester: Schema.NullOr(Schema.String),
  createdAt: IsoDate,
  updatedAt: IsoDate
})
export type AdminExam = typeof AdminExamSchema.Type

export const AdminEditLockSchema = Schema.Literal("none", "active_session", "attempts")
export type AdminEditLock = typeof AdminEditLockSchema.Type

export const AdminExamDetailSchema = Schema.Struct({
  exam: AdminExamSchema,
  questions: Schema.Array(QuestionSchema),
  examLock: AdminEditLockSchema,
  questionLock: AdminEditLockSchema
})
export type AdminExamDetail = typeof AdminExamDetailSchema.Type

export const AdminClassSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  ownerId: Schema.String,
  ownerEmail: Schema.String,
  grade: Schema.NullOr(Schema.Number),
  studentCount: Schema.Number,
  students: Schema.Array(Schema.Struct({
    id: Schema.String,
    name: Schema.String,
    identifier: Schema.NullOr(Schema.String),
    hasSubmissions: Schema.Boolean
  })),
  createdAt: IsoDate,
  updatedAt: IsoDate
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
  submittedCount: Schema.Number,
  updatedAt: IsoDate
})
export type AdminSession = typeof AdminSessionSchema.Type

export const AdminSubmissionSchema = Schema.Struct({
  id: Schema.String,
  resultId: Schema.NullOr(Schema.String),
  resultUpdatedAt: Schema.NullOr(IsoDate),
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
  detail: Schema.NullOr(Schema.Record({ key: Schema.String, value: Schema.Unknown })),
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
  q: Schema.optional(Schema.String),
  offset: Schema.optional(Schema.NumberFromString.pipe(Schema.int(), Schema.between(0, 1_000_000)))
})
export type AdminListQuery = typeof AdminListQuerySchema.Type

export const ADMIN_PAGE_SIZE = 200

export const AdminPageSchema = <A, I, R>(item: Schema.Schema<A, I, R>) =>
  Schema.Struct({
    items: Schema.Array(item),
    nextOffset: Schema.NullOr(Schema.Int)
  })

export const AdminTemplateSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  ownerId: Schema.String,
  ownerEmail: Schema.String,
  usageCount: Schema.Number,
  createdAt: IsoDate,
  updatedAt: IsoDate
})
export type AdminTemplate = typeof AdminTemplateSchema.Type

const strict = { parseOptions: { onExcessProperty: "error" } } as const
const Version = Schema.String.pipe(Schema.minLength(1))
const Text = (max: number) => Schema.Trim.pipe(Schema.minLength(1), Schema.maxLength(max))
const OptionalText = (max: number) => Schema.NullOr(Schema.Trim.pipe(Schema.maxLength(max)))

export const AdminUpdateTeacherInputSchema = Schema.Struct({
  expectedUpdatedAt: Version,
  name: Text(120),
  school: OptionalText(200),
  schoolAddress: OptionalText(300)
}).annotations(strict)
export type AdminUpdateTeacherInput = typeof AdminUpdateTeacherInputSchema.Type

export const AdminUpdateExamInputSchema = Schema.Struct({
  expectedUpdatedAt: Version,
  title: Text(200),
  instructions: OptionalText(4000),
  schoolName: OptionalText(200),
  academicYear: OptionalText(20),
  examType: Text(40),
  examDate: OptionalText(40),
  semester: OptionalText(20)
}).annotations(strict)
export type AdminUpdateExamInput = typeof AdminUpdateExamInputSchema.Type

export const AdminUpdateQuestionInputSchema = Schema.Struct({
  expectedUpdatedAt: Version,
  changes: UpdateQuestionInputSchema
}).annotations(strict)
export type AdminUpdateQuestionInput = typeof AdminUpdateQuestionInputSchema.Type

export const AdminUpdateClassInputSchema = Schema.Struct({
  expectedUpdatedAt: Version,
  name: Text(80),
  grade: Schema.NullOr(Schema.Int.pipe(Schema.between(1, 6)))
}).annotations(strict)
export type AdminUpdateClassInput = typeof AdminUpdateClassInputSchema.Type

export const AdminStudentInputSchema = Schema.Struct({
  expectedUpdatedAt: Version,
  name: Text(120),
  identifier: OptionalText(60)
}).annotations(strict)
export type AdminStudentInput = typeof AdminStudentInputSchema.Type

export const AdminVersionedConfirmInputSchema = Schema.Struct({
  expectedUpdatedAt: Version,
  confirm: Schema.String
}).annotations(strict)
export type AdminVersionedConfirmInput = typeof AdminVersionedConfirmInputSchema.Type

export const AdminUpdateTemplateInputSchema = Schema.Struct({
  expectedUpdatedAt: Version,
  name: Text(120),
  description: OptionalText(500)
}).annotations(strict)
export type AdminUpdateTemplateInput = typeof AdminUpdateTemplateInputSchema.Type

export const AdminRescheduleSessionInputSchema = Schema.Struct({
  expectedUpdatedAt: Version,
  opensAt: Schema.String,
  closesAt: Schema.String
}).annotations(strict)
export type AdminRescheduleSessionInput = typeof AdminRescheduleSessionInputSchema.Type

export const AdminCorrectGradeInputSchema = Schema.Struct({
  expectedUpdatedAt: Version,
  score: Schema.Int.pipe(Schema.between(0, 100)),
  reason: Schema.Trim.pipe(Schema.minLength(5), Schema.maxLength(500))
}).annotations(strict)
export type AdminCorrectGradeInput = typeof AdminCorrectGradeInputSchema.Type
