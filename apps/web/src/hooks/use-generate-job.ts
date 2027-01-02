import { useNavigate } from "@tanstack/react-router"
import type { GenerateExamInput, PdfUploadId } from "@teacher-exam/shared"
import { Either } from "effect"
import { useCallback, useEffect, useRef, useState } from "react"
import { api, ApiError, RateLimitedError, unwrapApiEither } from "../lib/api.js"
import { type GenerateTeacher, rememberGenerateChoice } from "../lib/generate-defaults.js"
import { GENERATE_DURATION_MS } from "../lib/generate-exam-config.js"
import type { PdfLibrary } from "./use-pdf-library.js"

const SERVER_CONNECTION_ERROR_MESSAGE = "Tidak dapat menghubungi server. Periksa koneksi Anda lalu coba lagi."

type Job = { running: boolean; progress: number; questionsCount: number | null }

/** A failed run: shown in a dialog while `open`, and inline on the form when `inline`. */
type JobError = { message: string | undefined; open: boolean; inline: boolean }

type Timers = { run: number; interval?: ReturnType<typeof setInterval>; timeout?: ReturnType<typeof setTimeout> }

function failureMessage(error: unknown): string | undefined {
  if (error instanceof ApiError) return error.message
  return error instanceof Error && /failed to fetch|load failed|network/i.test(error.message)
    ? SERVER_CONNECTION_ERROR_MESSAGE
    : undefined
}

function stopTimers(timers: Timers) {
  timers.run++
  clearInterval(timers.interval)
  clearTimeout(timers.timeout)
}

/** Runs one Generate request, tracking its progress and failure, and opens Review when it finishes. */
export function useGenerateJob(teacher: GenerateTeacher | undefined) {
  const navigate = useNavigate()
  const [job, setJob] = useState<Job>({ running: false, progress: 0, questionsCount: null })
  const [error, setError] = useState<JobError | null>(null)
  const timers = useRef<Timers>({ run: 0 })
  const clearTimers = useCallback(() => stopTimers(timers.current), [])
  useEffect(() => clearTimers, [clearTimers])

  const update = (change: Partial<Job>) => setJob((prev) => ({ ...prev, ...change }))
  const later = (ms: number, next: () => void) => {
    timers.current.timeout = setTimeout(next, ms)
  }
  const sleep = (ms: number) => new Promise<void>((resolve) => later(ms, resolve))

  const fail = (message: string | undefined, inline = false) => {
    clearTimers()
    update({ running: false, progress: 0 })
    setError({ message, open: true, inline })
  }

  async function start(input: GenerateExamInput, preparePdf?: PdfLibrary["prepare"]) {
    const complete = (examId: string) => {
      clearTimers()
      update({ progress: 100 })
      later(450, () => {
        update({ running: false })
        void navigate({ to: "/review", search: { examId, mode: input.reviewMode, from: "generate" } })
      })
    }

    const poll = async (examId: string) => {
      const result = await api.exams.pollGenerateStream(examId)
      if (Either.isLeft(result)) return
      const { done, questionsCount, targetCount } = result.right
      const ratio = targetCount > 0 ? questionsCount / targetCount : 0
      update({ questionsCount, progress: Math.min(99, Math.max(5, ratio * 100)) })
      if (done) complete(examId)
      else later(1000, () => void poll(examId))
    }

    setError(null)
    update({ running: true, progress: 0 })
    const startedAt = Date.now()
    timers.current.interval = setInterval(() => {
      const ratio = Math.min(1, (Date.now() - startedAt) / GENERATE_DURATION_MS)
      update({ progress: Math.min((1 - Math.pow(1 - ratio, 1.6)) * 100, 99) })
    }, 120)

    let request = input
    if (preparePdf !== undefined) {
      const run = timers.current.run
      try {
        const pdf = await preparePdf(sleep, () => timers.current.run === run)
        if (pdf === null) return
        if ("failure" in pdf) return fail(pdf.failure)
        request = { ...input, pdfUploadId: pdf.id as PdfUploadId }
      } catch (err) {
        return fail(failureMessage(err))
      }
    }

    try {
      const result = unwrapApiEither(await api.ai.generate(request))
      rememberGenerateChoice(teacher, { grade: input.grade, subject: input.subject })
      if (result.kind === "sync") return complete(result.exam.id)
      update({ questionsCount: 0 })
      void poll(result.examId)
    } catch (err) {
      if (err instanceof RateLimitedError) {
        fail(`Terlalu banyak permintaan. Coba lagi dalam ${err.retryAfterSec} detik.`, true)
      } else {
        fail(failureMessage(err))
      }
    }
  }

  return {
    ...job,
    error,
    start: (input: GenerateExamInput, preparePdf?: PdfLibrary["prepare"]) => void start(input, preparePdf),
    closeError: () => setError((prev) => prev?.inline ? { ...prev, open: false } : null),
    dismissError: () => setError(null)
  }
}
