import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router"
import type { ExamType, UpdateExamInput } from "@teacher-exam/shared"
import { academicYearFor, resolveExamSchoolName, resolveExamSubjectLabel } from "@teacher-exam/shared"
import { Badge, Button, PageHeader, TooltipProvider, useToast } from "@teacher-exam/ui"
import { Either, Schema } from "effect"
import { ArrowLeftRight, ChevronRight, RefreshCw } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { QuestionComposePanel } from "../components/review/question-compose-panel.js"
import { QuestionEditDialog } from "../components/review/question-edit-dialog.js"
import { ReviewConfirmDialog } from "../components/review/review-confirm-dialog.js"
import { ReviewExamTitle } from "../components/review/review-exam-title.js"
import { FastQuestionList, SlowQuestionList } from "../components/review/review-question-list.js"
import { ReviewSheetDetails } from "../components/review/review-sheet-details.js"
import { TolakRegenerateDialog } from "../components/review/tolak-regenerate-dialog.js"
import { errorText, useReviewAction } from "../components/review/use-review-action.js"
import { useReviewQuestions } from "../components/review/use-review-questions.js"
import { ApiClientError } from "../lib/api-errors.js"
import { api, unwrapApiEither } from "../lib/api.js"
import { examDraftStore, useExamDraft } from "../lib/exam-draft-store.js"
import { previewMetadataBlockReason } from "../lib/preview-block-reason.js"
import {
  countQualityPending,
  fastModeSummary,
  hasCurriculumValidation,
  needsCurriculumReview
} from "../lib/review-selectors.js"

type Mode = "fast" | "slow"
type Search = { mode: Mode; from?: "generate"; examId?: string }

const SWITCH_TARGETS: Record<Mode, { name: string; desc: string }> = {
  fast: { name: "Cepat", desc: "Semua soal akan auto-diterima dan Anda langsung ke layar konfirmasi paket." },
  slow: { name: "Detail", desc: "Anda dapat me-review dan mengubah setiap soal satu per satu." }
}

const hasFailedQuestions = Schema.is(Schema.Struct({ failedQuestionNumbers: Schema.NonEmptyArray(Schema.Number) }))

function finalizeError(err: unknown): string {
  const code = err != null && typeof err === "object" && "code" in err ? err.code : undefined
  if (code === "FINALIZE_NOT_ALLOWED" && !(err instanceof ApiClientError && hasFailedQuestions(err.details))) {
    return "Semua soal harus diterima sebelum finalisasi."
  }
  return errorText(err)
}

async function reviewSchoolName(exam: { status: string; schoolName: string | null }): Promise<string> {
  const saved = resolveExamSchoolName(exam, null)
  if (saved !== "" || exam.status === "final") return saved
  const profile = await api.me.get()
  return Either.isRight(profile) ? resolveExamSchoolName(exam, profile.right.school) : ""
}

export const Route = createFileRoute("/_auth/review")({
  component: ReviewPage,
  pendingComponent: ReviewSkeleton,
  validateSearch: (search): Search => ({
    mode: (search["mode"] as Mode) ?? "fast",
    ...(search["from"] === "generate" ? { from: "generate" as const } : {}),
    ...(typeof search["examId"] === "string" ? { examId: search["examId"] } : {})
  }),
  loaderDeps: ({ search }) => ({ examId: search.examId }),
  loader: async ({ deps: { examId } }) => {
    if (!examId) throw redirect({ to: "/dashboard" })
    const exam = unwrapApiEither(await api.exams.get(examId))
    examDraftStore.setQuestions([...exam.questions])
    examDraftStore.setReviewMode(exam.reviewMode as Mode)
    examDraftStore.setConfig({
      subject: exam.subject,
      subjectLabel: resolveExamSubjectLabel({ subject: exam.subject, subjectLabel: exam.subjectLabel }),
      grade: exam.grade,
      topic: exam.topics.join(", "),
      examType: exam.examType as ExamType,
      classContext: exam.classContext ?? ""
    })
    examDraftStore.setMetadata({
      schoolName: await reviewSchoolName(exam),
      academicYear: exam.academicYear?.trim() || academicYearFor(new Date()),
      semester: exam.semester ?? "",
      examDate: exam.examDate ?? "",
      durationMinutes: exam.durationMinutes ?? 60,
      instructions: exam.instructions ?? ""
    })
    examDraftStore.setGenerationState({
      generationIncomplete: exam.generationIncomplete === true,
      failedQuestionNumbers: [...(exam.failedQuestionNumbers ?? [])]
    })
    return exam
  }
})

function ReviewPage() {
  const search = Route.useSearch()
  const { from, mode } = search
  const exam = Route.useLoaderData()
  const examId = search.examId ?? exam.id
  const navigate = useNavigate()
  const { metadata } = useExamDraft()
  const { toast } = useToast()
  const curriculum = useReviewAction()
  const finalize = useReviewAction()
  const [filtered, setFiltered] = useState(false)
  const [confirming, setConfirming] = useState<"switch" | "regenerate" | "retry" | null>(null)
  const review = useReviewQuestions({
    exam,
    mode,
    locked: curriculum.busy || finalize.busy,
    filtered,
    setFiltered
  })
  const { questions } = review

  useEffect(() => {
    examDraftStore.setReviewMode(mode)
  }, [mode])

  const handledArrival = useRef(false)
  useEffect(() => {
    if (handledArrival.current) return
    handledArrival.current = true
    if (from !== "generate") return
    const failedCount = exam.failedQuestionNumbers?.length ??
      questions.filter((q) => q.generationFailed === true).length
    if (exam.generationIncomplete === true && failedCount > 0) {
      toast({
        variant: "warning",
        title: `${failedCount} soal perlu dibuat ulang`,
        description:
          "Sebagian soal gagal dibuat otomatis. Gunakan Regenerate pada baris yang bermasalah sebelum lanjut."
      })
      setFiltered(true)
    } else {
      toast({
        variant: "success",
        title: "Lembar berhasil dibuat",
        description: `${questions.length} soal berhasil dibuat — siap di-review.`
      })
    }
    void navigate({ to: "/review", search: { mode, examId }, replace: true })
  }, [questions, exam, examId, from, mode, navigate, toast])

  const flagged = questions.filter((q) => needsCurriculumReview(q.validationStatus))
  const visible = filtered ? flagged : questions
  const failedCount = questions.filter((q) => q.generationFailed === true).length
  const acceptedCount = Object.values(review.statuses).filter((s) => s === "accepted").length
  const pendingCount = mode === "fast" ? countQualityPending(questions, review.statuses) : 0
  const { academicYear, durationMinutes, examDate, examType, schoolName } = metadata
  const blockReason = previewMetadataBlockReason(metadata)
  const canPreview = acceptedCount + pendingCount === questions.length &&
    Boolean(schoolName && academicYear && examType && examDate && durationMinutes) &&
    failedCount === 0

  const otherMode: Mode = mode === "fast" ? "slow" : "fast"
  const target = SWITCH_TARGETS[otherMode]
  const switchMode = () => void navigate({ to: "/review", search: (prev) => ({ ...prev, mode: otherMode }) })
  const onSwitch = () => (review.isDirty ? setConfirming("switch") : switchMode())
  const closeConfirm = () => setConfirming(null)
  const reviewedCount = acceptedCount + review.editedIds.size

  const validateCurriculum = () => {
    const count = questions.length - failedCount
    if (curriculum.busy || count === 0) return
    toast({ title: "Memeriksa kurikulum…", description: `Memeriksa ${count} soal (bisa ~2 menit).` })
    void curriculum.run(api.exams.validateCurriculum(examId), {
      failure: "Pemeriksaan kurikulum gagal",
      onDone: (updated) => {
        examDraftStore.setQuestions([...updated.questions])
        const found = updated.questions.filter((q) => needsCurriculumReview(q.validationStatus)).length
        toast({
          variant: found > 0 ? "warning" : "success",
          title: "Pemeriksaan selesai",
          description: found > 0 ? `${found} soal perlu review kurikulum.` : "Semua soal sesuai kurikulum."
        })
      }
    })
  }

  const finalizeExam = async () => {
    const prefilled: Partial<UpdateExamInput> = {
      ...(schoolName !== (exam.schoolName ?? "") ? { schoolName } : {}),
      ...(academicYear !== (exam.academicYear ?? "") ? { academicYear } : {})
    }
    if (Object.keys(prefilled).length > 0) unwrapApiEither(await api.exams.patch(examId, prefilled))
    if (mode === "fast") {
      await Promise.allSettled(
        questions
          .filter((q) => q.status !== "accepted")
          .map((q) => api.questions.patch(q.id, { status: "accepted" }))
      )
    }
    return api.exams.finalize(examId)
  }

  const onPreview = () => {
    if (pendingCount > 0) {
      toast({
        variant: "warning",
        title: "Masih ada soal yang perlu ditinjau",
        description: `Terima atau ganti ${pendingCount} soal yang menunggu persetujuan sebelum preview.`
      })
      return
    }
    void finalize.run(finalizeExam(), {
      failure: "Gagal finalisasi",
      describe: finalizeError,
      onDone: () => void navigate({ to: "/preview", search: { examId } })
    })
  }

  return (
    <TooltipProvider delayDuration={250}>
      <div className="space-y-6">
        <PageHeader
          title={mode === "fast" ? "Konfirmasi Paket" : `Review (${questions.length} soal)`}
          subtitle={mode === "fast" ? fastModeSummary(questions.length, pendingCount) : ""}
          onBack={() => void navigate({ to: "/generate" })}
        >
          <Badge variant="secondary">
            {mode === "fast" ? "Mode Cepat" : `${acceptedCount} dari ${questions.length} siap`}
          </Badge>
        </PageHeader>

        <ReviewExamTitle key={exam.id} exam={exam} />

        {failedCount > 0 ?
          (
            <div
              className="rounded-sm border border-warning-border bg-warning-bg px-4 py-3 text-body-sm text-warning-fg"
              data-testid="generation-incomplete-banner"
            >
              <p className="font-medium">{failedCount} soal gagal dibuat otomatis</p>
              <p className="text-caption mt-1 text-warning-fg/90">
                Gunakan Regenerate pada soal yang bermasalah sebelum melanjutkan ke preview.
              </p>
            </div>
          ) :
          null}

        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={curriculum.busy || questions.length === 0}
            onClick={validateCurriculum}
            data-testid="validate-curriculum-btn"
          >
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${curriculum.busy ? "animate-spin" : ""}`} aria-hidden />
            {hasCurriculumValidation(questions) ? "Periksa ulang kurikulum" : "Periksa kurikulum"}
          </Button>
          {exam.subject === null && (exam.subjectLabel?.trim().length ?? 0) > 0 ?
            (
              <p className="text-caption text-text-tertiary max-w-md">
                Mode PDF: pemeriksaan mengacu topik/PDF yang diunggah, bukan klaim Capaian Pembelajaran Buku Siswa.
              </p>
            ) :
            null}
          <label className="inline-flex items-center gap-2 text-body-sm text-text-secondary cursor-pointer">
            <input
              type="checkbox"
              className="rounded-xs border-border-default"
              checked={filtered}
              onChange={(e) => setFiltered(e.target.checked)}
              data-testid="review-only-filter"
            />
            Perlu review only
          </label>
          {flagged.length > 0 ?
            <Badge variant="warning" className="text-caption">{flagged.length} perlu review</Badge> :
            null}
          {filtered && visible.length === 0 ?
            <span className="text-caption text-text-tertiary">Semua soal sesuai kurikulum.</span> :
            null}
        </div>

        {mode === "fast" && (
          <FastQuestionList review={review} visible={visible} pendingCount={pendingCount} onSwitch={onSwitch} />
        )}
        {mode === "slow" && (
          <SlowQuestionList
            review={review}
            visible={visible}
            onSwitch={onSwitch}
            onRetryAll={() => setConfirming("retry")}
          />
        )}

        <QuestionComposePanel compose={review.compose} />
        <ReviewSheetDetails examId={examId} />

        <div className="flex items-center justify-between mt-8 pt-6 border-t border-border-default">
          <div className="flex gap-3">
            <Button variant="secondary" onClick={() => setConfirming("regenerate")}>
              <RefreshCw className="h-4 w-4 mr-2" /> Regenerate
            </Button>
          </div>
          <div className="flex items-center gap-3">
            {blockReason !== null ?
              <p className="text-body-sm text-text-tertiary text-right">{blockReason}</p> :
              null}
            <Button disabled={!canPreview || finalize.busy} onClick={onPreview}>
              {finalize.busy ? "Menyimpan..." : "Finalisasi & Preview"}
              <ChevronRight className="h-4 w-4 ml-1.5" />
            </Button>
          </div>
        </div>

        {review.editing !== null ?
          (
            <QuestionEditDialog
              question={review.editing}
              subject={exam.subject ?? undefined}
              imageControls={review.imageControls(review.editing)}
              onClose={() => review.edit(null)}
              onSave={review.saveEdit}
            />
          ) :
          null}
        <TolakRegenerateDialog
          replacing={review.replacing}
          onConfirm={review.confirmReplace}
          onClose={review.closeReplace}
        />
        <ReviewConfirmDialog
          open={confirming === "regenerate"}
          icon={RefreshCw}
          iconClass="text-primary-600"
          title="Regenerate seluruh paket?"
          description={`Halaman Generate akan dibuka dengan pengaturan yang sama. Anda bisa mengubahnya sebelum membuat paket baru. Draft ini tetap tersimpan di Riwayat${
            reviewedCount > 0 ? `, termasuk ${reviewedCount} soal yang sudah diterima/diedit.` : "."
          }`}
          action="Regenerate paket"
          onConfirm={() => {
            closeConfirm()
            examDraftStore.reset()
            void navigate({ to: "/generate", search: { from: examId } })
          }}
          onClose={closeConfirm}
        />
        <ReviewConfirmDialog
          open={confirming === "switch"}
          icon={ArrowLeftRight}
          iconClass="text-primary-700"
          title={`Pindah ke Mode ${target.name}?`}
          description={target.desc}
          action={`Pindah ke Mode ${target.name}`}
          onConfirm={switchMode}
          onClose={closeConfirm}
        >
          <div className="rounded-sm bg-bg-muted border border-border-default p-3 text-caption text-text-secondary">
            Status terima/tolak/edit yang sudah Anda set akan tetap dipertahankan.
          </div>
        </ReviewConfirmDialog>
        <ReviewConfirmDialog
          open={confirming === "retry"}
          title={`Coba lagi ${review.failedIds.size} regenerate yang gagal?`}
          description="Setiap soal yang gagal akan dicoba ulang dengan petunjuk yang sama. Soal yang berhasil diganti akan kembali ke status pending dan ditandai sebagai “Soal baru”."
          action="Coba lagi semua"
          onConfirm={review.retryFailed}
          onClose={closeConfirm}
        />
      </div>
    </TooltipProvider>
  )
}

function ReviewSkeleton() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="flex items-center gap-4">
        <div className="h-8 w-8 rounded bg-kertas-100" />
        <div className="space-y-2">
          <div className="h-6 w-48 rounded bg-kertas-100" />
          <div className="h-4 w-32 rounded bg-kertas-100" />
        </div>
      </div>
      <div className="flex items-center justify-between">
        <div className="h-4 w-40 rounded bg-kertas-100" />
        <div className="flex gap-2">
          <div className="h-8 w-24 rounded bg-kertas-100" />
          <div className="h-8 w-32 rounded bg-kertas-100" />
        </div>
      </div>
      <div className="space-y-3">
        {Array.from({ length: 5 }, (_, i) => <div key={i} className="h-28 rounded-md bg-kertas-100" />)}
      </div>
    </div>
  )
}
