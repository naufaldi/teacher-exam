import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const apiRoot = fileURLToPath(new URL("../..", import.meta.url))
const MARKER = "__LOADED_MODULES__"

function runTrace(code: string, env: Record<string, string>): Array<string> {
  const source = `
import { registerHooks } from "node:module"
const urls = []
registerHooks({
  load(url, context, nextLoad) {
    urls.push(url)
    return nextLoad(url, context)
  }
})
${code}
process.stdout.write(${JSON.stringify(MARKER)} + JSON.stringify(urls))
`
  const stdout = execFileSync(process.execPath, ["--import", "tsx/esm", "-e", source], {
    cwd: apiRoot,
    env: {
      ...process.env,
      NODE_ENV: "test",
      OTEL_EXPORTER_OTLP_ENDPOINT: "",
      SENTRY_DSN: "",
      OBJECT_STORAGE_BACKEND: "filesystem",
      UPLOAD_DIR: "/tmp/teacher-exam-startup-modules-test",
      AI_PROVIDER: "openai",
      OPENAI_API_KEY: "synthetic-not-a-real-key",
      ...env
    },
    encoding: "utf8",
    timeout: 60000,
    maxBuffer: 16 * 1024 * 1024
  })
  const markerAt = stdout.lastIndexOf(MARKER)
  if (markerAt === -1) {
    throw new Error(`module trace marker missing: ${stdout.slice(-500)}`)
  }
  return JSON.parse(stdout.slice(markerAt + MARKER.length)) as Array<string>
}

function matches(urls: ReadonlyArray<string>, pattern: string): Array<string> {
  return urls.filter((url) => url.includes(pattern))
}

describe("API startup module loading", () => {
  it("does not load unused conditional SDKs for filesystem storage, OpenAI provider, and OTEL disabled", () => {
    const urls = runTrace(
      `
await import("./src/api/telemetry.ts")
await import("./src/lib/auth.ts")
await import("./src/lib/effect-ai/layers.ts")
await import("./src/api/services/object-storage-live.ts")
await import("./src/jobs/poll-workers.ts")
`,
      {}
    )

    const forbidden = [
      "@opentelemetry/sdk-trace-base",
      "@opentelemetry/exporter-trace-otlp-http",
      "@effect/opentelemetry",
      "/kysely/",
      "/undici/",
      "@effect/cluster",
      "@effect/rpc",
      "@aws-sdk/client-s3",
      "@smithy/"
    ]
    for (const pattern of forbidden) {
      expect(matches(urls, pattern), `unexpected startup module matching ${pattern}`).toEqual([])
    }
  })

  it("loads the OpenTelemetry SDK when the exporter endpoint is configured", () => {
    const urls = runTrace(
      `
const { createTelemetryLayer } = await import("./src/api/telemetry.ts")
const { AppConfig } = await import("./src/api/services/app-config.ts")
const { Effect, Layer } = await import("effect")
const config = {
  databaseUrl: "file:synthetic.sqlite",
  sessionSecret: "synthetic-session-secret-0123456789abcdef",
  googleClientId: "synthetic-google-client-id",
  googleClientSecret: "synthetic-google-client-secret",
  appUrl: "http://localhost:5173",
  aiProvider: "openai",
  anthropicApiKey: undefined,
  openAiApiKey: "synthetic-not-a-real-key",
  openAiBaseUrl: undefined,
  minimaxApiKey: undefined,
  minimaxAnthropicBaseUrl: undefined,
  aiModel: undefined,
  aiDiscussionModel: undefined,
  otelExporterOtlpEndpoint: "http://localhost:4318/v1/traces"
}
const layer = createTelemetryLayer().pipe(Layer.provide(Layer.succeed(AppConfig, config)))
await Effect.runPromise(Effect.scoped(Layer.build(layer)))
`,
      { OTEL_EXPORTER_OTLP_ENDPOINT: "http://localhost:4318/v1/traces" }
    )

    expect(matches(urls, "@effect/opentelemetry").length).toBeGreaterThan(0)
    expect(matches(urls, "@opentelemetry/sdk-trace-base").length).toBeGreaterThan(0)
    expect(matches(urls, "@opentelemetry/exporter-trace-otlp-http").length).toBeGreaterThan(0)
  })

  it("loads the S3 SDK when the R2 object storage layer is built", () => {
    const urls = runTrace(
      `
const { createObjectStorageLayer } = await import("./src/api/services/object-storage-live.ts")
const { Effect, Layer } = await import("effect")
const layer = createObjectStorageLayer()
await Effect.runPromise(Effect.scoped(Layer.build(layer)))
`,
      {
        OBJECT_STORAGE_BACKEND: "r2",
        R2_ACCOUNT_ID: "synthetic-account",
        R2_ACCESS_KEY_ID: "synthetic-access-key",
        R2_SECRET_ACCESS_KEY: "synthetic-secret-key",
        R2_BUCKET_NAME: "synthetic-bucket"
      }
    )

    expect(matches(urls, "@aws-sdk/client-s3").length).toBeGreaterThan(0)
  })
})
