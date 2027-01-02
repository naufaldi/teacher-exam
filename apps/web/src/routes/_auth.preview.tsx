import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router"
import type { ExamType } from "@teacher-exam/shared"
import { kopLabelFor, resolveExamSchoolName, resolveExamSubjectLabel } from "@teacher-exam/shared"
import { Badge, PageHeader } from "@teacher-exam/ui"
import { useState } from "react"
import { type ExamSheetTab, ExamSheetTabs } from "../components/exam-sheet/exam-sheet-controls.js"
import { ExamSheetBody, ExamSheetPrintStyles } from "../components/exam-sheet/index.js"
import { ExportSectionMenu } from "../components/export-section-menu.js"
import { EditExamButton } from "../components/preview/edit-exam-button.js"
import { PembahasanSection } from "../components/preview/pembahasan-section.js"
import { api, unwrapApiEither } from "../lib/api.js"
import { examDraftStore, useExamDraft } from "../lib/exam-draft-store.js"

export const Route = createFileRoute("/_auth/preview")({
  component: PreviewPage,
  validateSearch: (search): { examId?: string } => {
    const examId = search["examId"]
    return typeof examId === "string" ? { examId } : {}
  },
  loaderDeps: ({ search }) => ({ examId: search.examId }),
  loader: async ({ deps }) => {
    if (!deps.examId) throw redirect({ to: "/dashboard" })
    const profileRequest = api.me.get()
    profileRequest.catch(() => undefined)
    const exam = unwrapApiEither(await api.exams.get(deps.examId))
    if (exam.status === "draft") {
      throw redirect({ to: "/review", search: { examId: exam.id, mode: exam.reviewMode }, replace: true })
    }
    examDraftStore.setQuestions([...exam.questions])
    examDraftStore.setReviewMode(exam.reviewMode as "fast" | "slow")
    examDraftStore.setConfig({
      subject: exam.subject,
      subjectLabel: resolveExamSubjectLabel({
        subject: exam.subject,
        subjectLabel: exam.subjectLabel
      }),
      grade: exam.grade,
      topic: exam.topics.join(", "),
      examType: exam.examType as ExamType,
      classContext: exam.classContext ?? ""
    })
    let schoolName = exam.schoolName ?? ""
    let schoolAddress: string
    let schoolLogo: string | null
    try {
      const profile = unwrapApiEither(await profileRequest)
      schoolName = resolveExamSchoolName(exam, profile.school)
      schoolAddress = profile.schoolAddress?.trim() ?? ""
      schoolLogo = profile.schoolLogo ?? null
    } catch {
      schoolAddress = ""
      schoolLogo = null
    }
    examDraftStore.setMetadata({
      schoolName,
      schoolAddress,
      schoolLogo,
      academicYear: exam.academicYear ?? "",
      examDate: exam.examDate ?? "",
      durationMinutes: exam.durationMinutes ?? 60,
      instructions: exam.instructions ?? ""
    })
    return exam
  }
})

function PreviewPage() {
  const navigate = useNavigate()
  const draft = useExamDraft()
  const exam = Route.useLoaderData()
  const [tab, setTab] = useState<ExamSheetTab>("semua")
  const [pembahasanGenerated, setPembahasanGenerated] = useState(false)

  const { grade, metadata, questions, subjectLabel } = draft
  const topicsLabel = exam?.topics?.join(" · ") ?? ""

  return (
    <div className="space-y-6">
      <PageHeader
        data-screen-only
        data-no-print
        title="Preview Lembar"
        subtitle={`${kopLabelFor(metadata.examType)} · ${subjectLabel} — Kelas ${grade} SD`}
        onBack={() => {
          void navigate({ to: "/history" })
        }}
        backLabel="Kembali ke Riwayat"
      >
        <Badge variant="secondary">{questions.length} soal</Badge>
      </PageHeader>

      <div
        data-screen-only
        data-no-print
        className="flex flex-col md:flex-row md:items-center md:justify-between gap-4"
      >
        <ExamSheetTabs tab={tab} onTabChange={setTab} />
        <div className="flex flex-wrap gap-2">
          {exam?.userId ? <EditExamButton examId={exam.id} /> : null}
          <ExportSectionMenu
            activeTab={tab}
            hasPembahasan={pembahasanGenerated || Boolean(exam?.discussionMd?.trim())}
            onExport={(format, variant) => api.exams.export(exam.id, format, variant)}
            sheet={{ grade, questions, subjectLabel }}
          />
        </div>
      </div>

      {(tab === "soal" || tab === "semua") && questions.length > 0 ?
        (
          <div
            data-screen-only
            data-no-print
            className="rounded-md border border-border-default bg-bg-surface p-4"
          >
            <span className="text-body-sm text-text-secondary">
              {questions.length} soal tersimpan otomatis di{" "}
              <Link to="/bank-soal" className="font-medium text-text-primary underline underline-offset-2">
                Bank Soal
              </Link>
            </span>
          </div>
        ) :
        null}

      <ExamSheetPrintStyles />

      <div data-print-content data-screen-tab={tab} className="space-y-6">
        <ExamSheetBody
          grade={grade}
          metadata={metadata}
          questions={questions}
          subjectLabel={subjectLabel}
          topicsLabel={topicsLabel}
        />
        {exam ?
          <PembahasanSection key={exam.id} exam={exam} onSaved={() => setPembahasanGenerated(true)} /> :
          null}
      </div>
    </div>
  )
}
