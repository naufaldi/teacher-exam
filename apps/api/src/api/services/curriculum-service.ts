import type { CurriculumBabTopic, ExamSubject } from "@teacher-exam/shared"
import { Context, Data, Effect, Layer, Ref } from "effect"
import { listBabTopicsFromCorpusText } from "../../curriculum/bab-topics.js"
import { CURRICULUM_CORPUS } from "../../curriculum/corpus.js"
import { curriculumMdFilename, getCurriculumFallback, SUBJECT_SLUG } from "../../lib/curriculum"
import { logWarn } from "../../lib/server-log"

export class CurriculumReadError extends Data.TaggedError("CurriculumReadError")<{
  cause: unknown
}> {}

export interface CurriculumServiceApi {
  readonly getText: (
    subject: ExamSubject,
    grade: number
  ) => Effect.Effect<string, CurriculumReadError>
  readonly listBabTopics: (
    subject: ExamSubject,
    grade: number
  ) => Effect.Effect<ReadonlyArray<CurriculumBabTopic>, CurriculumReadError>
  readonly resetCache: () => Effect.Effect<void>
}

export class CurriculumService extends Context.Tag("CurriculumService")<
  CurriculumService,
  CurriculumServiceApi
>() {}

function loadCurriculumText(
  subject: ExamSubject,
  grade: number
): Effect.Effect<string, CurriculumReadError> {
  return Effect.sync(() => {
    const filename = curriculumMdFilename(subject, grade)
    const bundled = CURRICULUM_CORPUS[filename]
    if (bundled !== undefined && bundled.length > 0) {
      return bundled
    }
    logWarn(`[curriculum] missing ${filename} — using PRD §8 fallback`)
    return getCurriculumFallback(subject)
  })
}

export const CurriculumServiceLive = Layer.effect(
  CurriculumService,
  Effect.gen(function*() {
    const cacheRef = yield* Ref.make(new Map<string, string>())

    const getText = (
      subject: ExamSubject,
      grade: number
    ): Effect.Effect<string, CurriculumReadError> =>
      Effect.gen(function*() {
        const key = `${subject}-${grade}`
        const cache = yield* Ref.get(cacheRef)
        const cached = cache.get(key)
        if (cached !== undefined) {
          return cached
        }
        const text = yield* loadCurriculumText(subject, grade)
        yield* Ref.update(cacheRef, (current) => {
          const next = new Map(current)
          next.set(key, text)
          return next
        })
        return text
      })

    const resetCache = (): Effect.Effect<void> => Ref.set(cacheRef, new Map())

    const listBabTopics = (
      subject: ExamSubject,
      grade: number
    ): Effect.Effect<ReadonlyArray<CurriculumBabTopic>, CurriculumReadError> =>
      Effect.gen(function*() {
        const text = yield* getText(subject, grade)
        return listBabTopicsFromCorpusText(text)
      })

    return { getText, listBabTopics, resetCache }
  })
)

export function TestCurriculumLayer(text: string = "mock curriculum text") {
  return Layer.succeed(CurriculumService, {
    getText: () => Effect.succeed(text),
    listBabTopics: () => Effect.succeed(listBabTopicsFromCorpusText(text)),
    resetCache: () => Effect.void
  })
}

export function TestCurriculumFailingLayer() {
  return Layer.succeed(CurriculumService, {
    getText: () => Effect.fail(new CurriculumReadError({ cause: "curriculum unavailable" })),
    listBabTopics: () => Effect.fail(new CurriculumReadError({ cause: "curriculum unavailable" })),
    resetCache: () => Effect.void
  })
}

export { SUBJECT_SLUG }
