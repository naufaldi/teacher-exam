import { brandExamId, brandUserId, type ExamWithQuestions } from "@teacher-exam/shared"
import { describe, expect, it } from "vitest"
import { renderExamHtml } from "../export-render.js"

const NOW = "2024-01-01T00:00:00.000Z"

function makeExam(title: string): ExamWithQuestions {
  return {
    id: brandExamId("exam-export-1"),
    userId: brandUserId("test-user-id"),
    title,
    subject: "bahasa_indonesia",
    grade: 6,
    difficulty: "sedang",
    topics: ["Teks Narasi"],
    reviewMode: "fast",
    status: "final",
    schoolName: "SD Nusantara",
    academicYear: "2025/2026",
    examType: "formatif",
    examDate: "23 April 2026",
    durationMinutes: 60,
    instructions: "Pilih jawaban yang benar.",
    classContext: null,
    discussionMd: null,
    createdAt: NOW,
    updatedAt: NOW,
    questions: []
  }
}

describe("export HTML escaping", () => {
  it("encodes quotes in teacher-controlled strings", () => {
    const html = renderExamHtml(makeExam(`Ujian "khusus" & lanjutan`), "soal")
    expect(html).toContain("Ujian &quot;khusus&quot; &amp; lanjutan")
    expect(html).not.toContain(`Ujian "khusus"`)
  })
})
