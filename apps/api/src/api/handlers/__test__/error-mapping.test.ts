import type { Context } from "effect"
import { Effect, Layer } from "effect"
import { describe, expect, it } from "vitest"
import { buildTestHandler } from "../../__test__/test-harness"
import { BankBuildError, BankNotFoundError, BankService } from "../../services/bank-service"
import { TemplateNotFoundError, TemplateSaveError, TemplateService } from "../../services/template-service"

const unused = () => Effect.die(new Error("unused in error-mapping contract test"))

const fakeService = <I, S extends object>(tag: Context.Tag<I, S>, overrides: Partial<S>): Layer.Layer<I> =>
  Layer.succeed(
    tag,
    new Proxy(overrides, {
      get: (target, prop) => prop in target ? target[prop as keyof S] : unused
    }) as S
  )

const failWith = (error: unknown) => () => Effect.fail(error as never)

const svc = <I, S extends object>(key: string, tag: Context.Tag<I, S>, method: keyof S, error: unknown) => ({
  [key]: fakeService(tag, { [method]: failWith(error) } as Partial<S>)
})

const notFoundBody = (error: string) => ({ error, code: "NOT_FOUND", _tag: "ApiNotFound" })
const databaseBody = (error: string) => ({ error, code: "DATABASE_ERROR", _tag: "ApiDatabaseError" })
const validationBody = (details: string) => ({
  error: "Validation failed",
  code: "VALIDATION_ERROR",
  details,
  _tag: "ApiValidationError422"
})
const TEMPLATE_INPUT = {
  name: "Template baru",
  config: {
    subject: "ipas",
    grade: 5,
    difficulty: "sedang",
    topics: ["Energi", "Gerak"],
    reviewMode: "fast",
    examType: "latihan",
    totalSoal: 20,
    composition: { mcqSingle: 15, mcqMulti: 0, trueFalse: 5 }
  }
}

type ErrorCase = {
  name: string
  method?: string
  path: string
  body?: unknown
  public?: boolean
  options?: Record<string, unknown>
  status: number
  expected: Record<string, unknown>
}

async function expectCase(c: ErrorCase) {
  const handler = buildTestHandler({
    ...(c.public ? { authenticated: false } : { userId: "teacher-1" }),
    rateLimit: { windows: [{ windowMs: 60_000, max: 10_000 }] },
    publicBankRateLimit: { windows: [{ windowMs: 60_000, max: 10_000 }] },
    ...c.options
  } as never)
  try {
    const headers: Record<string, string> = {}
    if (c.body !== undefined) headers["content-type"] = "application/json"
    const res = await handler.request(c.path, {
      method: c.method ?? (c.body !== undefined ? "POST" : "GET"),
      ...(c.body !== undefined ? { body: JSON.stringify(c.body) } : {}),
      ...(Object.keys(headers).length > 0 ? { headers } : {})
    })
    expect(res.status).toBe(c.status)
    expect(await res.json()).toEqual(c.expected)
  } finally {
    handler.dispose()
  }
}

const errorCases: Array<ErrorCase> = [
  {
    name: "createTemplate maps TemplateSaveError to 500",
    path: "/api/templates",
    body: TEMPLATE_INPUT,
    options: svc(
      "templateServiceLayer",
      TemplateService,
      "create",
      new TemplateSaveError({ cause: "No row returned" })
    ),
    status: 500,
    expected: databaseBody("Template save failed: No row returned")
  },
  {
    name: "updateTemplate maps TemplateNotFoundError to 404",
    method: "PATCH",
    path: "/api/templates/tpl-1",
    body: { name: "baru" },
    options: svc("templateServiceLayer", TemplateService, "update", new TemplateNotFoundError({ id: "tpl-1" })),
    status: 404,
    expected: notFoundBody("Template tpl-1 not found")
  },
  {
    name: "updateBankSheet maps BankNotFoundError to 404",
    method: "PATCH",
    path: "/api/bank/sheets/bank-1",
    body: { isPublic: true },
    options: svc("bankServiceLayer", BankService, "updateSheet", new BankNotFoundError({ id: "bank-1" })),
    status: 404,
    expected: notFoundBody("Bank sheet bank-1 not found")
  },
  {
    name: "useBankSheet maps BankBuildError to 422",
    path: "/api/bank/use-sheet",
    body: { sourceExamId: "exam-1" },
    options: svc(
      "bankServiceLayer",
      BankService,
      "useSheet",
      new BankBuildError({ code: "TOO_FEW", message: "Materi kurang" })
    ),
    status: 422,
    expected: validationBody("Materi kurang")
  }
]

describe("API handler error mapping contract", () => {
  for (const c of errorCases) {
    it(c.name, async () => {
      await expectCase(c)
    })
  }
})
