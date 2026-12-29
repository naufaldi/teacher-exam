import { createFileRoute, Link } from "@tanstack/react-router"
import type { Answer, SessionResultsResponse } from "@teacher-exam/shared"
import {
  Button,
  EmptyState,
  Input,
  Progress,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow
} from "@teacher-exam/ui"
import { Either, Match } from "effect"
import { ArrowLeft, Printer, Users } from "lucide-react"
import { memo, useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react"
import { api, unwrapApiEither } from "../lib/api.js"
import {
  type AnswerKeyEntry,
  calcScore,
  type CorrectionAnswer,
  correctionReducer,
  dispatchSelectAnswer,
  formatAnswerKey,
  gradeAnswer,
  invalidQuestionNumbers,
  makeInitialState,
  resolveAnswerKey,
  type StudentResult
} from "../lib/correction-state.js"
import { DELIVERY_ENABLED } from "../lib/feature-flags.js"

export const Route = createFileRoute("/_auth/correction/$examId")({
  loader: async ({ params }) => unwrapApiEither(await api.exams.getForCorrection(params.examId)),
  component: CorrectionPage
})

// ── Sub-components ────────────────────────────────────────────────────────────

type AnswerRowProps = {
  questionIndex: number
  isActive: boolean
  selectedAnswer: CorrectionAnswer | null
  answerKey: AnswerKeyEntry
  onSelectSingle: (questionIndex: number, answer: Answer) => void
  onToggleMulti: (questionIndex: number, letter: Answer) => void
  onSetTrueFalse: (questionIndex: number, statementIndex: number, value: boolean) => void
  onActivate: (questionIndex: number) => void
}

const ANSWER_OPTIONS: Array<Answer> = ["a", "b", "c", "d"]
const ANSWER_BUTTON_BASE = "w-10 h-10 sm:w-11 sm:h-11 rounded text-sm font-semibold uppercase transition-colors"
const ANSWER_BUTTON_SELECTED = "bg-primary-600 text-white"
const ANSWER_BUTTON_IDLE = "bg-kertas-50 border border-border-ui text-text-secondary hover:bg-kertas-200"

type SingleChoiceProps = {
  questionIndex: number
  selectedAnswer: CorrectionAnswer | null
  onSelectSingle: (questionIndex: number, answer: Answer) => void
}

function SingleChoice({ onSelectSingle, questionIndex, selectedAnswer }: SingleChoiceProps) {
  const selectedLetter = selectedAnswer?._tag === "mcq_single" ? selectedAnswer.answer : null
  return (
    <div className="flex gap-1">
      {ANSWER_OPTIONS.map((opt) => (
        <button
          key={opt}
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onSelectSingle(questionIndex, opt)
          }}
          className={[
            ANSWER_BUTTON_BASE,
            selectedLetter === opt ? ANSWER_BUTTON_SELECTED : ANSWER_BUTTON_IDLE
          ].join(" ")}
          aria-label={`Jawaban ${opt.toUpperCase()} untuk soal ${questionIndex + 1}`}
          aria-pressed={selectedLetter === opt}
        >
          {opt.toUpperCase()}
        </button>
      ))}
    </div>
  )
}

type MultiChoiceProps = {
  questionIndex: number
  selectedAnswer: CorrectionAnswer | null
  onToggleMulti: (questionIndex: number, letter: Answer) => void
}

function MultiChoice({ onToggleMulti, questionIndex, selectedAnswer }: MultiChoiceProps) {
  const selectedLetters = selectedAnswer?._tag === "mcq_multi" ? selectedAnswer.answers : []
  return (
    <div className="space-y-1">
      <div className="flex gap-1">
        {ANSWER_OPTIONS.map((opt) => {
          const isSelected = selectedLetters.includes(opt)
          return (
            <button
              key={opt}
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onToggleMulti(questionIndex, opt)
              }}
              className={[
                ANSWER_BUTTON_BASE,
                isSelected ? ANSWER_BUTTON_SELECTED : ANSWER_BUTTON_IDLE
              ].join(" ")}
              aria-label={`Jawaban ${opt.toUpperCase()} untuk soal ${questionIndex + 1}`}
              aria-pressed={isSelected}
            >
              {opt.toUpperCase()}
            </button>
          )
        })}
      </div>
      <p className="text-xs text-text-tertiary">Pilih semua yang benar</p>
    </div>
  )
}

type TrueFalseChoiceProps = {
  questionIndex: number
  selectedAnswer: CorrectionAnswer | null
  statementCount: number
  onSetTrueFalse: (questionIndex: number, statementIndex: number, value: boolean) => void
}

function TrueFalseChoice({
  onSetTrueFalse,
  questionIndex,
  selectedAnswer,
  statementCount
}: TrueFalseChoiceProps) {
  const answers = selectedAnswer?._tag === "true_false" ? selectedAnswer.answers : []
  return (
    <div className="space-y-1">
      <p className="text-xs text-text-tertiary">Tandai B/S tiap pernyataan</p>
      <div className="flex flex-col gap-1">
        {Array.from({ length: statementCount }, (_, statementIndex) => {
          const value = answers[statementIndex] ?? null
          return (
            <div key={statementIndex} className="flex items-center gap-1">
              <span className="w-4 text-xs text-text-tertiary tabular-nums">{statementIndex + 1}.</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onSetTrueFalse(questionIndex, statementIndex, true)
                }}
                className={[
                  ANSWER_BUTTON_BASE,
                  value === true ? ANSWER_BUTTON_SELECTED : ANSWER_BUTTON_IDLE
                ].join(" ")}
                aria-label={`Pernyataan ${statementIndex + 1} Benar untuk soal ${questionIndex + 1}`}
                aria-pressed={value === true}
              >
                B
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onSetTrueFalse(questionIndex, statementIndex, false)
                }}
                className={[
                  ANSWER_BUTTON_BASE,
                  value === false ? ANSWER_BUTTON_SELECTED : ANSWER_BUTTON_IDLE
                ].join(" ")}
                aria-label={`Pernyataan ${statementIndex + 1} Salah untuk soal ${questionIndex + 1}`}
                aria-pressed={value === false}
              >
                S
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function InvalidKeyNotice({ reason }: { reason: string }) {
  return (
    <div className="space-y-0.5">
      <p className="text-body-sm font-medium text-warning-700">Kunci tidak valid — periksa soal</p>
      <p className="text-xs text-text-tertiary">{reason}</p>
    </div>
  )
}

function AnswerResult({
  answerKey,
  selectedAnswer
}: {
  answerKey: AnswerKeyEntry
  selectedAnswer: CorrectionAnswer | null
}) {
  const verdict = gradeAnswer(selectedAnswer, answerKey)
  if (verdict === "invalid") {
    return <span className="text-warning-700 text-body-sm font-medium">Tidak dinilai</span>
  }
  if (verdict === "unanswered") {
    return <span className="text-text-disabled text-body-sm">—</span>
  }
  if (verdict === "correct") {
    return (
      <span className="inline-flex items-center gap-1 text-success-700 text-body-sm font-medium">
        <span aria-hidden="true">&#10003;</span> Benar
      </span>
    )
  }
  return (
    <span className="inline-flex items-start gap-1 text-danger-700 text-body-sm font-medium">
      <span aria-hidden="true">&#10007;</span>
      <span className="text-text-tertiary">(kunci: {formatAnswerKey(answerKey)})</span>
    </span>
  )
}

const AnswerRow = memo(function AnswerRow({
  answerKey,
  isActive,
  onActivate,
  onSelectSingle,
  onSetTrueFalse,
  onToggleMulti,
  questionIndex,
  selectedAnswer
}: AnswerRowProps) {
  return (
    <TableRow
      className={[
        "cursor-pointer",
        isActive ? "bg-kertas-100 hover:bg-kertas-100" : ""
      ].join(" ")}
      onClick={() => onActivate(questionIndex)}
    >
      <TableCell className="py-2 px-1.5 sm:px-3 text-body-sm text-text-tertiary font-medium w-6 sm:w-8 tabular-nums">
        {questionIndex + 1}.
      </TableCell>
      <TableCell className="py-2 px-1.5 sm:px-3">
        {Match.value(answerKey).pipe(
          Match.tag("mcq_single", () => (
            <SingleChoice
              questionIndex={questionIndex}
              selectedAnswer={selectedAnswer}
              onSelectSingle={onSelectSingle}
            />
          )),
          Match.tag("mcq_multi", () => (
            <MultiChoice
              questionIndex={questionIndex}
              selectedAnswer={selectedAnswer}
              onToggleMulti={onToggleMulti}
            />
          )),
          Match.tag("true_false", (key) => (
            <TrueFalseChoice
              questionIndex={questionIndex}
              selectedAnswer={selectedAnswer}
              statementCount={key.answers.length}
              onSetTrueFalse={onSetTrueFalse}
            />
          )),
          Match.tag("invalid", (key) => <InvalidKeyNotice reason={key.reason} />),
          Match.exhaustive
        )}
      </TableCell>
      <TableCell className="py-2 px-1.5 sm:px-3 w-20 sm:w-36">
        <AnswerResult answerKey={answerKey} selectedAnswer={selectedAnswer} />
      </TableCell>
    </TableRow>
  )
})

type ScoreDisplayProps = {
  correct: number
  invalidKeys: number
  score: number
  total: number
}

function ScoreDisplay({ correct, invalidKeys, score, total }: ScoreDisplayProps) {
  const percentage = total > 0 ? (correct / total) * 100 : 0

  return (
    <div className="space-y-2">
      <Progress aria-label="Persentase jawaban benar" value={percentage} className="h-3" />
      <div className="flex items-center justify-between text-body-sm">
        <span className="text-text-secondary">
          Benar: <span className="font-semibold text-text-primary tabular-nums">{correct}</span> / {total}
        </span>
        <span className="text-text-secondary">
          Nilai: <span className="font-semibold text-text-primary tabular-nums text-lg">{score}</span> / 100
        </span>
      </div>
      {invalidKeys > 0 && (
        <p className="text-xs text-warning-700">
          {invalidKeys} soal dengan kunci tidak valid tidak dihitung dalam nilai.
        </p>
      )}
    </div>
  )
}

type RekapTableProps = {
  rekapList: Array<StudentResult>
  activeStudentNumber: number
}

function RekapTable({ activeStudentNumber, rekapList }: RekapTableProps) {
  if (rekapList.length === 0) {
    return (
      <EmptyState
        title="Belum ada murid yang dikoreksi"
        description="Selesaikan koreksi murid pertama untuk melihat rekap kelas."
        className="py-8"
      />
    )
  }

  const scores = rekapList.map((r) => r.score)
  const avg = scores.length > 0
    ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
    : 0
  const max = scores.length > 0 ? Math.max(...scores) : 0
  const min = scores.length > 0 ? Math.min(...scores) : 0

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-10 px-2 text-xs">No</TableHead>
          <TableHead className="text-xs">Nama</TableHead>
          <TableHead className="text-xs text-center">Benar</TableHead>
          <TableHead className="text-xs text-center">Salah</TableHead>
          <TableHead className="text-xs text-center">Nilai</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rekapList.map((student) => (
          <TableRow
            key={student.studentNumber}
            className={student.studentNumber === activeStudentNumber ? "bg-kertas-100" : ""}
          >
            <TableCell className="px-2 py-2 text-body-sm text-text-tertiary tabular-nums">
              {student.studentNumber}.
            </TableCell>
            <TableCell className="py-2 text-body-sm font-medium text-text-primary">
              {student.name}
              {student.studentNumber === activeStudentNumber && (
                <span className="ml-1 text-xs text-primary-600">(aktif)</span>
              )}
            </TableCell>
            <TableCell className="py-2 text-center text-body-sm text-success-700 font-semibold tabular-nums">
              {student.correct}
            </TableCell>
            <TableCell className="py-2 text-center text-body-sm text-danger-700 font-semibold tabular-nums">
              {student.wrong}
            </TableCell>
            <TableCell className="py-2 text-center text-body-sm font-bold text-text-primary tabular-nums">
              {student.score}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
      <TableFooter>
        <TableRow>
          <TableCell colSpan={5} className="py-2 px-3 text-body-sm text-text-secondary">
            Rata-rata: <span className="font-semibold text-text-primary tabular-nums">{avg}</span>
            {" | "}Tertinggi: <span className="font-semibold text-text-primary tabular-nums">{max}</span>
            {" | "}Terendah: <span className="font-semibold text-text-primary tabular-nums">{min}</span>
          </TableCell>
        </TableRow>
      </TableFooter>
    </Table>
  )
}

type SessionResultsPanelProps = {
  data: SessionResultsResponse
}

function SessionResultsPanel({ data }: SessionResultsPanelProps) {
  const { results, stats } = data
  if (results.length === 0) {
    return (
      <EmptyState
        title="Belum ada hasil otomatis"
        description="Jawaban siswa dari sesi online muncul di sini setelah dinilai di halaman Ujian online."
        className="py-8"
      />
    )
  }
  return (
    <div className="space-y-3">
      <div className="rounded-sm border border-border-ui bg-bg-surface p-3 text-body-sm text-text-secondary">
        Peserta: <span className="font-semibold text-text-primary tabular-nums">{stats.participantCount}</span>
        {" | "}Rata-rata: <span className="font-semibold text-text-primary tabular-nums">{stats.averageScore}</span>
        {" | "}Lulus: <span className="font-semibold text-text-primary tabular-nums">{stats.passingCount}</span>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="text-xs">Nama</TableHead>
            <TableHead className="text-xs text-center">Benar</TableHead>
            <TableHead className="text-xs text-center">Nilai</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {results.map((r) => (
            <TableRow key={r.id}>
              <TableCell className="py-2 text-body-sm font-medium text-text-primary">{r.studentName}</TableCell>
              <TableCell className="py-2 text-center text-body-sm text-success-700 font-semibold tabular-nums">
                {r.correctCount}
              </TableCell>
              <TableCell className="py-2 text-center text-body-sm font-bold text-text-primary tabular-nums">
                {r.score}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

// ── Main Page ─────────────────────────────────────────────────────────────────

function CorrectionPage() {
  const exam = Route.useLoaderData()
  const answerKey: Array<AnswerKeyEntry> = useMemo(
    () => resolveAnswerKey(exam.questions, exam.invalidQuestions ?? []),
    [exam.questions, exam.invalidQuestions]
  )

  const [state, dispatch] = useReducer(correctionReducer, answerKey, makeInitialState)
  const nameInputRef = useRef<HTMLInputElement>(null)

  const totalQuestions = state.answerKey.length
  const invalidNumbers = useMemo(() => invalidQuestionNumbers(state.answerKey), [state.answerKey])

  const { correct, invalidKeys, score, total, wrong } = useMemo(
    () => calcScore(state.currentAnswers, state.answerKey),
    [state.currentAnswers, state.answerKey]
  )

  const handleNameChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => dispatch({ type: "SET_STUDENT_NAME", name: e.target.value }),
    [dispatch]
  )

  const handleSelectSingle = useCallback(
    (questionIndex: number, answer: Answer) => {
      dispatchSelectAnswer(
        dispatch,
        questionIndex,
        { _tag: "mcq_single", answer },
        questionIndex,
        totalQuestions
      )
    },
    [totalQuestions]
  )

  const handleToggleMulti = useCallback((questionIndex: number, letter: Answer) => {
    dispatch({ type: "SET_ACTIVE_INDEX", index: questionIndex })
    dispatch({ type: "TOGGLE_MULTI_ANSWER", questionIndex, letter })
  }, [])

  const handleSetTrueFalse = useCallback(
    (questionIndex: number, statementIndex: number, value: boolean) => {
      dispatch({ type: "SET_ACTIVE_INDEX", index: questionIndex })
      dispatch({ type: "SET_TRUE_FALSE_ANSWER", questionIndex, statementIndex, value })
    },
    []
  )

  const handleActivate = useCallback((questionIndex: number) => {
    dispatch({ type: "SET_ACTIVE_INDEX", index: questionIndex })
  }, [])

  const handleNextStudent = useCallback(() => {
    dispatch({ type: "NEXT_STUDENT" })
    nameInputRef.current?.focus()
  }, [])

  const handleReset = useCallback(() => {
    dispatch({ type: "RESET" })
  }, [])

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      const isTextInput = target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target.isContentEditable

      if (isTextInput) return

      const key = e.key.toLowerCase()
      const activeKey = state.answerKey[state.activeIndex]

      if (key === "a" || key === "b" || key === "c" || key === "d") {
        if (activeKey?._tag === "mcq_single") {
          e.preventDefault()
          dispatchSelectAnswer(
            dispatch,
            state.activeIndex,
            { _tag: "mcq_single", answer: key as Answer },
            state.activeIndex,
            totalQuestions
          )
        } else if (activeKey?._tag === "mcq_multi") {
          e.preventDefault()
          dispatch({ type: "TOGGLE_MULTI_ANSWER", questionIndex: state.activeIndex, letter: key as Answer })
        }
      } else if (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) {
        if (state.activeIndex < totalQuestions - 1) {
          e.preventDefault()
          dispatch({ type: "SET_ACTIVE_INDEX", index: state.activeIndex + 1 })
        }
      } else if (e.key === "Tab" && e.shiftKey) {
        if (state.activeIndex > 0) {
          e.preventDefault()
          dispatch({ type: "SET_ACTIVE_INDEX", index: state.activeIndex - 1 })
        }
      } else if (e.key === "ArrowDown") {
        e.preventDefault()
        if (state.activeIndex < totalQuestions - 1) {
          dispatch({ type: "SET_ACTIVE_INDEX", index: state.activeIndex + 1 })
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault()
        if (state.activeIndex > 0) {
          dispatch({ type: "SET_ACTIVE_INDEX", index: state.activeIndex - 1 })
        }
      }
    }

    document.addEventListener("keydown", handleKeyDown)
    return () => document.removeEventListener("keydown", handleKeyDown)
  }, [state.activeIndex, state.answerKey, totalQuestions])

  const handlePrintStudent = useCallback(() => {
    document.body.dataset["printMode"] = "student"
    window.print()
    delete document.body.dataset["printMode"]
  }, [])

  const handlePrintRekap = useCallback(() => {
    document.body.dataset["printMode"] = "rekap"
    window.print()
    delete document.body.dataset["printMode"]
  }, [])

  const [sessionResults, setSessionResults] = useState<SessionResultsResponse | null>(null)
  useEffect(() => {
    if (!DELIVERY_ENABLED) return
    void (async () => {
      const result = await api.results.listByExam(exam.id)
      if (Either.isRight(result)) {
        setSessionResults(result.right)
      }
    })()
  }, [exam.id])

  const suggestedPlaceholder = `Murid ${state.studentNumber}`

  return (
    <div className="space-y-4">
      {/* Page header */}
      <div className="flex items-center gap-3">
        <Link
          to="/history"
          className="inline-flex items-center gap-1 text-body-sm text-text-secondary hover:text-text-primary transition-colors"
        >
          <ArrowLeft size={16} />
          Riwayat
        </Link>
      </div>

      <div className="space-y-1">
        <h1 className="text-h2 font-bold text-text-primary">Koreksi Cepat</h1>
        <p className="text-body text-text-secondary">
          {exam.title} &bull; {totalQuestions} soal
        </p>
      </div>

      {invalidNumbers.length > 0 && (
        <div
          role="alert"
          className="rounded-sm border border-warning-200 bg-warning-50 px-4 py-3 text-body-sm text-warning-700"
        >
          Kunci jawaban tidak valid untuk soal{" "}
          {invalidNumbers.join(", ")}. Soal tersebut tidak dinilai otomatis; periksa kembali kunci di lembar soal.
        </div>
      )}

      {/* Warning banner — manual/offline mode only */}
      {!DELIVERY_ENABLED && (
        <div className="rounded-sm border border-warning-200 bg-warning-50 px-4 py-3 text-body-sm text-warning-700">
          ⚠ Data koreksi tersimpan di browser saja. Data akan hilang jika halaman ditutup. Cetak terlebih dahulu jika
          perlu.
        </div>
      )}

      {/* Two-panel layout */}
      <div className="flex flex-col lg:flex-row gap-6">
        {/* LEFT PANEL — grading area (60%) */}
        <div className="lg:w-[60%] space-y-4">
          {/* Student name input */}
          <div className="space-y-1">
            <label htmlFor="student-name" className="text-body-sm font-medium text-text-secondary">
              Nama Murid #{state.studentNumber}
            </label>
            <Input
              id="student-name"
              ref={nameInputRef}
              value={state.studentName}
              onChange={handleNameChange}
              placeholder={suggestedPlaceholder}
              className="max-w-xs"
            />
          </div>

          {/* Score display */}
          <ScoreDisplay correct={correct} total={total} score={score} invalidKeys={invalidKeys} />

          {/* Answer grid — Fix 6: use UI Table components */}
          <div className="rounded-sm border border-border-ui overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="py-2 px-1.5 sm:px-3 text-xs w-6 sm:w-8">No</TableHead>
                  <TableHead className="py-2 px-1.5 sm:px-3 text-xs">Pilihan</TableHead>
                  <TableHead className="py-2 px-1.5 sm:px-3 text-xs w-20 sm:w-36">Hasil</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {state.answerKey.map((key, idx) => (
                  <AnswerRow
                    key={idx}
                    questionIndex={idx}
                    isActive={state.activeIndex === idx}
                    selectedAnswer={state.currentAnswers[idx] ?? null}
                    answerKey={key}
                    onSelectSingle={handleSelectSingle}
                    onToggleMulti={handleToggleMulti}
                    onSetTrueFalse={handleSetTrueFalse}
                    onActivate={handleActivate}
                  />
                ))}
              </TableBody>
            </Table>
          </div>

          {/* Action buttons */}
          <div className="flex flex-wrap gap-2 pt-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={handleReset}
            >
              Reset
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={handleNextStudent}
            >
              Murid Berikutnya
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={handlePrintStudent}
              className="gap-1.5"
            >
              <Printer size={14} />
              Cetak Hasil Murid
            </Button>
          </div>

          {/* Current score summary card */}
          {(correct > 0 || wrong > 0) && (
            <div className="rounded-sm border border-border-ui bg-bg-surface p-4 space-y-1">
              <p className="text-body-sm font-semibold text-text-primary">
                {state.studentName.trim() || suggestedPlaceholder}
              </p>
              <div className="flex gap-4 text-body-sm">
                <span className="text-success-700">
                  Benar: <span className="font-bold tabular-nums">{correct}</span>
                </span>
                <span className="text-danger-700">
                  Salah: <span className="font-bold tabular-nums">{wrong}</span>
                </span>
                <span className="text-text-primary font-bold">
                  Nilai: <span className="tabular-nums">{score}</span>
                </span>
              </div>
            </div>
          )}
        </div>

        {/* RIGHT PANEL — rekap (40%) */}
        <div className="lg:w-[40%] space-y-4">
          {DELIVERY_ENABLED && sessionResults ?
            (
              <section className="space-y-3" aria-labelledby="online-results-heading">
                <div className="flex items-center justify-between gap-2">
                  <h2 id="online-results-heading" className="text-body font-semibold text-text-primary">
                    Hasil ujian online
                  </h2>
                  <Link
                    to="/ujian-online/$examId"
                    params={{ examId: exam.id }}
                    className="text-body-sm font-medium text-primary-700 hover:underline"
                  >
                    Kelola sesi
                  </Link>
                </div>
                <SessionResultsPanel data={sessionResults} />
              </section>
            ) :
            null}

          <div className="flex items-center gap-2">
            <Users size={16} className="text-text-tertiary" />
            <h2 className="text-body font-semibold text-text-primary">Rekap Kelas (sesi ini)</h2>
          </div>

          <RekapTable
            rekapList={state.rekapList}
            activeStudentNumber={state.studentNumber}
          />

          {state.rekapList.length > 0 && (
            <div className="space-y-2 pt-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={handlePrintRekap}
                className="w-full gap-1.5"
              >
                <Printer size={14} />
                Cetak Rekap Kelas
              </Button>
              <p className="text-center text-xs text-text-tertiary">
                Data hilang jika tab ditutup
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
