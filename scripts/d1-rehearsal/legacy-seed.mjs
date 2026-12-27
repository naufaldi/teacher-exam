// Prints synthetic rows for the legacy Postgres schema (production commit ed5bf63) as SQL.
// Invented data only: two Google-linked teachers with live sessions (the first also has a legacy password,
// which must stay unusable once dev auth is off), a final public exam with a graded session, a draft exam,
// a class. The legacy schema has no role column; the super admin is created later by admin:bootstrap.
// Usage: node scripts/d1-rehearsal/legacy-seed.mjs <guru-email> <guru-password> <other-email>
import { createRequire } from "node:module"

const require = createRequire(new URL("../../apps/api/package.json", import.meta.url))
const { hashPassword } = await import(require.resolve("better-auth/crypto"))

const [email, password, otherEmail] = process.argv.slice(2)
if (!email || !password || !otherEmail) {
  console.error("usage: legacy-seed.mjs <guru-email> <guru-password> <other-email>")
  process.exit(2)
}

const q = (value) => (value === null ? "NULL" : `'${String(value).replace(/'/g, "''")}'`)
const hash = await hashPassword(password)

const ids = {
  finalExam: "10000000-0000-4000-8000-000000000001",
  draftExam: "10000000-0000-4000-8000-000000000002",
  klass: "20000000-0000-4000-8000-000000000001",
  session: "30000000-0000-4000-8000-000000000001",
  sessionStudent: "40000000-0000-4000-8000-000000000001",
  result: "50000000-0000-4000-8000-000000000001"
}
const students = [
  ["21000000-0000-4000-8000-000000000001", "Ani O'Hara", "NIS-001"],
  ["21000000-0000-4000-8000-000000000002", "Budi Ñandú", "NIS-002"],
  ["21000000-0000-4000-8000-000000000003", "Citra 😀", null]
]
const finalQuestions = [
  ["Berapa 1/2 + 1/4?", "3/4", "2/6", "1/6", "2/4", "a"],
  ["Berapa 0,5 dalam pecahan?", "1/5", "1/2", "5/1", "2/5", "b"],
  ["Pecahan senilai 2/4 adalah…", "1/4", "4/2", "1/2", "3/4", "c"],
  ["Hasil 3/5 - 1/5 adalah…", "4/5", "1/5", "3/10", "2/5", "d"],
  ["Tulis \"setengah\" sebagai pecahan.\nPilih satu.", "1/2", "2/1", "1/3", "3/1", "a"]
]

const questionId = (index) => `11000000-0000-4000-8000-00000000000${index + 1}`
const studentAnswers = Object.fromEntries(
  finalQuestions.map((
    question,
    index
  ) => [questionId(index), { _tag: "mcq_single", answer: index === 3 ? "a" : question[5] }])
)
const gradedAnswers = finalQuestions.map((_, index) => ({
  questionId: questionId(index),
  number: index + 1,
  type: "mcq_single",
  isCorrect: index !== 3
}))

const lines = [
  "BEGIN;",
  `INSERT INTO "user" (id, name, email, email_verified, username, school, grades_taught, subjects_taught, profile_completed, created_at, updated_at)
   VALUES ('u-guru', 'Bu Guru Rehearsal', ${
    q(email)
  }, true, 'guru.rehearsal', 'SD Contoh 01', '{5}', '{matematika}', true, '2026-09-01T08:30:00.123456+07:00', '2026-09-02T00:00:00+07:00'),
          ('u-other', 'Pak Guru Google', ${
    q(otherEmail)
  }, true, 'pak.google', NULL, NULL, NULL, false, '2026-09-03T01:00:00Z', '2026-09-03T01:00:00Z');`,
  `INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at)
   VALUES ('acc-guru', 'u-guru', 'credential', 'u-guru', ${q(hash)}, now(), now()),
          ('acc-guru-google', 'google-sub-guru', 'google', 'u-guru', NULL, now(), now()),
          ('acc-other', 'google-sub-1', 'google', 'u-other', NULL, now(), now());`,
  `INSERT INTO session (id, expires_at, token, user_id, created_at, updated_at)
   VALUES ('sess-other', '2099-01-01T00:00:00Z', 'synthetic-session-token', 'u-other', now(), now()),
          ('sess-guru', '2099-01-01T00:00:00Z', 'synthetic-guru-session-token', 'u-guru', now(), now());`,
  `INSERT INTO exams (id, user_id, title, subject, grade, difficulty, status, school_name, academic_year, exam_type, exam_date, duration_minutes, topics, is_public, public_share_slug, published_at, semester)
   VALUES (${
    q(ids.finalExam)
  }, 'u-guru', 'Ulangan Pecahan Kelas 5', 'matematika', 5, 'sedang', 'final', 'SD Contoh 01', '2026/2027', 'TKA', '2026-10-10', 60, '["Pecahan","Desimal"]', true, 'rehearsal-pecahan', '2026-10-01T02:00:00Z', 'ganjil'),
          (${
    q(ids.draftExam)
  }, 'u-guru', 'Draf Bahasa Indonesia', 'bahasa_indonesia', 4, 'mudah', 'draft', NULL, NULL, 'TKA', NULL, NULL, '[]', false, NULL, NULL, NULL);`,
  ...finalQuestions.map(([text, a, b, c, d, answer], index) =>
    `INSERT INTO questions (id, exam_id, number, text, option_a, option_b, option_c, option_d, correct_answer, type, status, topic, difficulty)
     VALUES (${q(questionId(index))}, ${q(ids.finalExam)}, ${index + 1}, ${q(text)}, ${q(a)}, ${q(b)}, ${q(c)}, ${
      q(d)
    }, '${answer}', 'mcq_single', 'accepted', 'Pecahan', 'sedang');`
  ),
  `INSERT INTO questions (exam_id, number, text, option_a, option_b, option_c, option_d, correct_answer, type, status)
   VALUES (${
    q(ids.draftExam)
  }, 1, 'Sinonim kata "besar" adalah…', 'kecil', 'agung', 'pendek', 'tipis', 'b', 'mcq_single', 'pending');`,
  `INSERT INTO classes (id, user_id, name, grade, subject, school_name, academic_year, default_exam_type, semester)
   VALUES (${q(ids.klass)}, 'u-guru', '5A', 5, 'matematika', 'SD Contoh 01', '2026/2027', 'TKA', 'ganjil');`,
  ...students.map(([id, name, identifier]) =>
    `INSERT INTO students (id, class_id, name, identifier) VALUES (${q(id)}, ${q(ids.klass)}, ${q(name)}, ${
      q(identifier)
    });`
  ),
  `INSERT INTO exam_sessions (id, exam_id, class_id, session_code, opens_at, closes_at, duration_minutes, status)
   VALUES (${q(ids.session)}, ${q(ids.finalExam)}, ${
    q(ids.klass)
  }, 'LAMA01', '2026-10-10T01:00:00Z', '2026-10-10T03:00:00Z', 60, 'closed');`,
  `INSERT INTO session_students (id, session_id, student_id, student_name, identifier, token, joined_at, submitted_at, answers)
   VALUES (${q(ids.sessionStudent)}, ${q(ids.session)}, ${q(students[0][0])}, ${
    q(students[0][1])
  }, 'NIS-001', 'legacy-token-ani', '2026-10-10T01:05:00Z', '2026-10-10T01:40:00Z', ${
    q(JSON.stringify(studentAnswers))
  });`,
  `INSERT INTO session_results (id, session_student_id, session_id, exam_id, student_name, score, correct_count, total_count, graded_status, answers, graded_at)
   VALUES (${q(ids.result)}, ${q(ids.sessionStudent)}, ${q(ids.session)}, ${q(ids.finalExam)}, ${
    q(students[0][1])
  }, 80, 4, 5, 'auto', ${q(JSON.stringify(gradedAnswers))}, '2026-10-10T01:41:00Z');`,
  `INSERT INTO rate_limit_counters (bucket_key, hits) VALUES ('ip:203.0.113.9', '{"60000":[1]}');`,
  "COMMIT;"
]
console.log(lines.join("\n"))
