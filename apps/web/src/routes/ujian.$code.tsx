import { createFileRoute } from "@tanstack/react-router"
import type { SessionAttempt, SessionDetailResponse, SessionQuestion, SubmitSessionInput } from "@teacher-exam/shared"
import { Button, Card } from "@teacher-exam/ui"
import { Either, Match } from "effect"
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react"
import { MathText } from "../components/math-text.js"
import type { ApiClientFailure } from "../lib/api-errors.js"
import { api } from "../lib/api.js"

export const Route = createFileRoute("/ujian/$code")({
  component: UjianTakeExamPage
})

type AnswerByQuestion = Record<
  string,
  | { _tag: "mcq_single"; answer: "a" | "b" | "c" | "d" }
  | { _tag: "mcq_multi"; answers: Array<"a" | "b" | "c" | "d"> }
  | { _tag: "true_false"; answers: Array<boolean | null> }
>

type SaveState = "idle" | "saving" | "saved" | "error"

const AUTOSAVE_DELAY_MS = 800
const SAVE_RETRY_MS = 3000

function tokenKey(code: string): string {
  return `ujian:${code}`
}

function readStoredToken(code: string): string | null {
  try {
    return window.localStorage.getItem(tokenKey(code))
  } catch {
    return null
  }
}

function storeToken(code: string, token: string): void {
  try {
    window.localStorage.setItem(tokenKey(code), token)
  } catch {
    return
  }
}

function forgetToken(code: string): void {
  try {
    window.localStorage.removeItem(tokenKey(code))
  } catch {
    return
  }
}

function failureCode(failure: ApiClientFailure): string | null {
  return failure._tag === "ApiClientError" ? failure.code : null
}

function failureStatus(failure: ApiClientFailure): number | null {
  return failure._tag === "ApiClientError" ? failure.status : null
}

function formatClock(iso: string): string {
  return new Date(iso).toLocaleString("id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit"
  })
}

function NoticeCard({ children, title }: { title: string; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-bg-app flex items-center justify-center px-6">
      <Card className="max-w-md w-full p-6 text-center space-y-2">
        <h1 className="text-h2 font-semibold text-text-primary">{title}</h1>
        {children}
      </Card>
    </div>
  )
}

function UjianTakeExamPage() {
  const { code } = Route.useParams()
  const [detail, setDetail] = useState<SessionDetailResponse | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState<SessionAttempt | null>(null)
  const [resuming, setResuming] = useState(() => readStoredToken(code) !== null)
  const [name, setName] = useState("")
  const [answers, setAnswers] = useState<AnswerByQuestion>({})
  const [current, setCurrent] = useState(0)
  const [submitted, setSubmitted] = useState(false)
  const [timeUp, setTimeUp] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null)
  const [saveState, setSaveState] = useState<SaveState>("idle")
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [resumeFailed, setResumeFailed] = useState(false)
  const [resumeTick, setResumeTick] = useState(0)
  const [saveRetryTick, setSaveRetryTick] = useState(0)
  const dirtyRef = useRef(false)
  const submittingRef = useRef(false)
  const answersRef = useRef<AnswerByQuestion>({})
  answersRef.current = answers

  const [detailTick, setDetailTick] = useState(0)

  useEffect(() => {
    let cancelled = false
    api.sessions.public.get(code).then((result) => {
      if (cancelled) return
      if (Either.isLeft(result)) {
        setLoadError("Sesi tidak ditemukan.")
        return
      }
      setDetail(result.right)
    })
    return () => {
      cancelled = true
    }
  }, [code, detailTick])

  const opensAtMs = detail === null ? null : Date.parse(detail.opensAt)
  const awaitingQuestions = detail !== null && detail.questions.length === 0
  useEffect(() => {
    if (opensAtMs === null || !awaitingQuestions) return
    const untilOpen = opensAtMs - Date.now()
    const delay = untilOpen > 0 ? untilOpen + 250 : 5_000
    const id = window.setTimeout(() => {
      setNowMs(Date.now())
      setDetailTick((tick) => tick + 1)
    }, delay)
    return () => window.clearTimeout(id)
  }, [opensAtMs, awaitingQuestions, detailTick])

  const adoptAttempt = useCallback((next: SessionAttempt) => {
    storeToken(code, next.token)
    setAttempt(next)
    setAnswers(next.answers as AnswerByQuestion)
    dirtyRef.current = false
    if (next.submittedAt !== null) setSubmitted(true)
  }, [code])

  useEffect(() => {
    const token = readStoredToken(code)
    if (token === null) return
    let cancelled = false
    api.sessions.public.start(code, { token }).then((result) => {
      if (cancelled) return
      setResuming(false)
      if (Either.isLeft(result)) {
        if (failureStatus(result.left) === 404) {
          forgetToken(code)
          return
        }
        setResumeFailed(true)
        return
      }
      setResumeFailed(false)
      adoptAttempt(result.right)
    })
    return () => {
      cancelled = true
    }
  }, [code, adoptAttempt, resumeTick])

  useEffect(() => {
    if (attempt !== null) return
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000)
    return () => window.clearInterval(id)
  }, [attempt])

  const submitAnswers = useCallback(async (): Promise<void> => {
    if (!attempt || submittingRef.current) return
    submittingRef.current = true
    setError(null)
    const input: SubmitSessionInput = { token: attempt.token, answers: answersRef.current }
    const result = await api.sessions.public.submit(code, input)
    submittingRef.current = false
    if (Either.isRight(result)) {
      dirtyRef.current = false
      setSubmitted(true)
      return
    }
    const status = failureStatus(result.left)
    if (status === 409) {
      setSubmitted(true)
      return
    }
    if (failureCode(result.left) === "SESSION_CLOSED") {
      setTimeUp(true)
      return
    }
    setError("Gagal mengumpulkan jawaban. Periksa koneksi lalu coba lagi.")
  }, [attempt, code])

  useEffect(() => {
    if (!attempt || submitted || timeUp) return
    const offset = Date.parse(attempt.serverNow) - Date.now()
    const deadline = Date.parse(attempt.deadlineAt)
    const tick = (): void => {
      const left = Math.max(0, Math.floor((deadline - (Date.now() + offset)) / 1000))
      setSecondsLeft(left)
      if (left === 0) {
        window.clearInterval(id)
        void submitAnswers()
      }
    }
    const id = window.setInterval(tick, 1000)
    tick()
    return () => window.clearInterval(id)
  }, [attempt, submitted, timeUp, submitAnswers])

  useEffect(() => {
    if (!attempt || submitted || timeUp || !dirtyRef.current) return
    const id = window.setTimeout(() => {
      setSaveState("saving")
      api.sessions.public.saveAnswers(code, { token: attempt.token, answers: answersRef.current }).then(
        (result) => {
          if (Either.isRight(result)) {
            setSaveState("saved")
            return
          }
          if (failureStatus(result.left) === 409) {
            setSubmitted(true)
            return
          }
          if (failureCode(result.left) === "SESSION_CLOSED") {
            setTimeUp(true)
            return
          }
          setSaveState("error")
          window.setTimeout(() => setSaveRetryTick((t) => t + 1), SAVE_RETRY_MS)
        }
      )
    }, AUTOSAVE_DELAY_MS)
    return () => window.clearTimeout(id)
  }, [answers, attempt, code, submitted, timeUp, saveRetryTick])

  // Anti-cheat: flag on tab hide, disable copy
  useEffect(() => {
    const onVisibility = (): void => {
      if (document.hidden) {
        setError("Jangan berpindah tab saat ujian berlangsung.")
      }
    }
    const onCopy = (e: ClipboardEvent): void => {
      e.preventDefault()
    }
    document.addEventListener("visibilitychange", onVisibility)
    document.addEventListener("copy", onCopy)
    return () => {
      document.removeEventListener("visibilitychange", onVisibility)
      document.removeEventListener("copy", onCopy)
    }
  }, [])

  const handleStart = async (): Promise<void> => {
    if (!detail) return
    setError(null)
    const result = await api.sessions.public.start(detail.sessionCode, { studentName: name.trim() })
    if (Either.isLeft(result)) {
      const message = Match.value(failureCode(result.left)).pipe(
        Match.when("SESSION_NOT_OPEN", () => "Ujian belum dibuka. Coba lagi saat waktunya tiba."),
        Match.when("SESSION_CLOSED", () => "Sesi ujian sudah ditutup."),
        Match.orElse(() => "Gagal memulai sesi. Periksa koneksi lalu coba lagi.")
      )
      setError(message)
      return
    }
    adoptAttempt(result.right)
  }

  const handleAnswer = (questionId: string, answer: AnswerByQuestion[string]): void => {
    dirtyRef.current = true
    setSaveState("idle")
    setAnswers((prev) =>
      Match.value(answer).pipe(
        Match.tag("mcq_single", (single) => ({ ...prev, [questionId]: single })),
        Match.tag("mcq_multi", (multi) => {
          if (multi.answers.length > 0) return { ...prev, [questionId]: multi }
          const next = { ...prev }
          delete next[questionId]
          return next
        }),
        Match.tag("true_false", (trueFalse) => ({ ...prev, [questionId]: trueFalse })),
        Match.exhaustive
      )
    )
  }

  if (loadError) {
    return (
      <NoticeCard title="Sesi tidak ditemukan">
        <p className="text-body-sm text-text-secondary">{loadError}</p>
      </NoticeCard>
    )
  }

  if (!detail || resuming) {
    return (
      <div className="min-h-screen bg-bg-app flex items-center justify-center px-6">
        <p className="text-body-sm text-text-secondary">Memuat sesi…</p>
      </div>
    )
  }

  if (resumeFailed && !attempt) {
    return (
      <NoticeCard title="Gagal memuat ujianmu">
        <p className="text-body-sm text-text-secondary">
          Jawabanmu masih tersimpan. Periksa koneksi lalu coba lagi.
        </p>
        <Button
          className="w-full"
          onClick={() => {
            setResuming(true)
            setResumeTick((t) => t + 1)
          }}
        >
          Coba lagi
        </Button>
      </NoticeCard>
    )
  }

  if (submitted) {
    return (
      <NoticeCard title="Jawaban terkumpul">
        <p className="text-body-sm text-text-secondary">Terima kasih telah mengerjakan ujian.</p>
      </NoticeCard>
    )
  }

  if (timeUp) {
    return (
      <NoticeCard title="Waktu habis">
        <p className="text-body-sm text-text-secondary">
          Waktu ujian sudah berakhir. Jawaban terakhir yang tersimpan akan dinilai oleh guru.
        </p>
      </NoticeCard>
    )
  }

  const windowClosed = detail.status === "closed" || nowMs >= Date.parse(detail.closesAt)
  const notOpenYet = nowMs < Date.parse(detail.opensAt)

  if (!attempt && windowClosed) {
    return (
      <NoticeCard title="Ujian berakhir">
        <p className="text-body-sm text-text-secondary">
          Sesi ujian ini telah ditutup dan tidak lagi menerima jawaban.
        </p>
      </NoticeCard>
    )
  }

  if (!attempt && notOpenYet) {
    return (
      <NoticeCard title="Ujian belum dibuka">
        <p className="text-body-sm text-text-secondary">{examHeading(detail)}</p>
        <p className="text-body-sm text-text-secondary">Dibuka {formatClock(detail.opensAt)}.</p>
      </NoticeCard>
    )
  }

  if (!attempt) {
    return (
      <div className="min-h-screen bg-bg-app flex items-center justify-center px-6">
        <Card className="max-w-md w-full p-6 space-y-4">
          <div>
            <h1 className="text-h2 font-semibold text-text-primary">{examHeading(detail)}</h1>
            <p className="text-body-sm text-text-secondary">
              Durasi {detail.durationMinutes ?? "-"} menit · {detail.questions.length} soal
            </p>
          </div>
          <label className="block space-y-1">
            <span className="text-body-sm font-medium text-text-primary">Nama</span>
            <input
              className="w-full rounded-sm border border-border-default bg-white px-3 py-2 text-body text-text-primary"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nama lengkap"
              autoComplete="name"
            />
          </label>
          {error ? <p className="text-body-sm text-primary-600">{error}</p> : null}
          <Button
            className="w-full"
            disabled={name.trim().length === 0 || detail.questions.length === 0}
            onClick={handleStart}
          >
            Mulai
          </Button>
        </Card>
      </div>
    )
  }

  const question = detail.questions[current]
  if (!question) return null

  return (
    <div className="min-h-screen bg-bg-app">
      <main className="max-w-2xl mx-auto px-6 py-8 space-y-6">
        <div className="flex items-start justify-between gap-4">
          <h1 className="text-h3 font-semibold text-text-primary min-w-0">{examHeading(detail)}</h1>
          <div className="shrink-0 text-right">
            <span className="block text-body-sm font-mono tabular-nums text-text-secondary">
              {secondsLeft !== null ? formatTime(secondsLeft) : "--:--"}
            </span>
            <span className="block text-caption text-text-tertiary" aria-live="polite">
              {Match.value(saveState).pipe(
                Match.when("saving", () => "Menyimpan…"),
                Match.when("saved", () => "Tersimpan"),
                Match.when("error", () => "Belum tersimpan"),
                Match.when("idle", () => "\u00a0"),
                Match.exhaustive
              )}
            </span>
          </div>
        </div>
        {error ? <p className="text-body-sm text-primary-600">{error}</p> : null}

        <QuestionCard
          index={current}
          total={detail.questions.length}
          question={question}
          answer={answers[question.id]}
          onAnswer={(a) => handleAnswer(question.id, a)}
        />

        <div className="flex items-center justify-between">
          <Button variant="secondary" disabled={current === 0} onClick={() => setCurrent((c) => c - 1)}>
            Sebelumnya
          </Button>
          {current < detail.questions.length - 1 ?
            <Button onClick={() => setCurrent((c) => c + 1)}>Berikutnya</Button> :
            <Button onClick={() => void submitAnswers()}>Kumpulkan</Button>}
        </div>
      </main>
    </div>
  )
}

const OPTION_ROW_CLASS = [
  "flex min-h-11 cursor-pointer items-start gap-3 rounded-sm border border-border-ui bg-bg-surface px-3 py-2.5",
  "transition-colors duration-[120ms] hover:bg-kertas-50",
  "has-[:checked]:border-primary-600 has-[:checked]:bg-primary-50",
  "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary-600/40"
].join(" ")

const TRUE_FALSE_CLASS = OPTION_ROW_CLASS.replace("items-start", "items-center")

const CHOICE_INPUT_CLASS = "mt-0.5 h-5 w-5 shrink-0 accent-primary-600"

function examHeading(detail: SessionDetailResponse): string {
  return `${detail.subject} · Kelas ${detail.grade}`
}

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
}

function QuestionCard({
  answer,
  index,
  onAnswer,
  question,
  total
}: {
  index: number
  total: number
  question: SessionQuestion
  answer: AnswerByQuestion[string] | undefined
  onAnswer: (a: AnswerByQuestion[string]) => void
}) {
  const statementPrefix = useId()
  return (
    <Card className="p-6 space-y-4">
      <p className="text-body-sm text-text-secondary">Soal {index + 1} dari {total}</p>
      <p className="text-body font-medium text-text-primary">
        <MathText text={question.text} />
      </p>
      {Match.value(question).pipe(
        Match.tag("mcq_single", (q) => (
          <div className="space-y-2">
            {(["a", "b", "c", "d"] as const).map((key) => (
              <label key={key} className={OPTION_ROW_CLASS}>
                <input
                  className={CHOICE_INPUT_CLASS}
                  type="radio"
                  name={q.id}
                  checked={answer?._tag === "mcq_single" && answer.answer === key}
                  onChange={() => onAnswer({ _tag: "mcq_single", answer: key })}
                />
                <span className="text-body text-text-primary">
                  {key.toUpperCase()}. <MathText text={q.options[key]} />
                </span>
              </label>
            ))}
          </div>
        )),
        Match.tag("mcq_multi", (q) => (
          <div className="space-y-2">
            {(["a", "b", "c", "d"] as const).map((key) => {
              const selected = answer?._tag === "mcq_multi" && answer.answers.includes(key)
              return (
                <label key={key} className={OPTION_ROW_CLASS}>
                  <input
                    className={CHOICE_INPUT_CLASS}
                    type="checkbox"
                    checked={selected}
                    onChange={() => {
                      const currentArr = answer?._tag === "mcq_multi" ? answer.answers : []
                      const next = selected
                        ? currentArr.filter((k) => k !== key)
                        : [...currentArr, key]
                      onAnswer({ _tag: "mcq_multi", answers: next })
                    }}
                  />
                  <span className="text-body text-text-primary">
                    {key.toUpperCase()}. <MathText text={q.options[key]} />
                  </span>
                </label>
              )
            })}
          </div>
        )),
        Match.tag("true_false", (q) => (
          <div className="space-y-2">
            {q.statements.map((statement, i) => {
              const answerAt = (value: boolean): void => {
                const currentArr = answer?._tag === "true_false" ? answer.answers : []
                const next = Array.from(
                  { length: q.statements.length },
                  (_, idx) => currentArr[idx] ?? null
                )
                next[i] = value
                onAnswer({ _tag: "true_false", answers: next })
              }
              const currentArr = answer?._tag === "true_false" ? answer.answers : []
              return (
                <div key={i} className="space-y-1">
                  <p id={`${statementPrefix}-${i}`} className="text-body text-text-primary">
                    <MathText text={statement.text} />
                  </p>
                  <div role="radiogroup" aria-labelledby={`${statementPrefix}-${i}`} className="grid grid-cols-2 gap-2">
                    <label className={TRUE_FALSE_CLASS}>
                      <input
                        className={CHOICE_INPUT_CLASS}
                        type="radio"
                        name={`${q.id}-${i}`}
                        checked={currentArr[i] === true}
                        onChange={() => answerAt(true)}
                      />
                      <span className="text-body-sm text-text-secondary">Benar</span>
                    </label>
                    <label className={TRUE_FALSE_CLASS}>
                      <input
                        className={CHOICE_INPUT_CLASS}
                        type="radio"
                        name={`${q.id}-${i}`}
                        checked={currentArr[i] === false}
                        onChange={() => answerAt(false)}
                      />
                      <span className="text-body-sm text-text-secondary">Salah</span>
                    </label>
                  </div>
                </div>
              )
            })}
          </div>
        )),
        Match.exhaustive
      )}
    </Card>
  )
}
