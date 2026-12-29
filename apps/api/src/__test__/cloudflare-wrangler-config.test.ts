import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, test } from "vitest"
import { dryRunWorker, readWranglerConfig, repoRoot } from "./fixtures/workerd"

type Binding = { binding: string; database_id?: string; database_name?: string; bucket_name?: string }
type EnvConfig = {
  name: string
  vars?: Record<string, string>
  d1_databases?: Array<Binding>
  r2_buckets?: Array<Binding>
  routes?: Array<{ pattern: string; custom_domain?: boolean }>
  browser?: Binding
}

function envConfig(name: string): EnvConfig {
  const config = readWranglerConfig() as unknown as { env?: Record<string, EnvConfig> }
  const env = config.env?.[name]
  expect(env, `env.${name} in wrangler.jsonc`).toBeDefined()
  return env!
}

describe("Cloudflare deploy config", () => {
  test("wrangler config binds D1 and does not embed secrets", () => {
    const configPath = join(repoRoot, "wrangler.jsonc")
    expect(existsSync(configPath)).toBe(true)
    const source = readFileSync(configPath, "utf8")
    expect(source).toContain("d1_databases")
    expect(source).toContain("teacher-exam")
    expect(source).not.toMatch(/SESSION_SECRET\s*[:=]\s*["'][^"']+["']/)
    expect(source).not.toContain("postgresql://")
  })

  test.each(["staging", "production"])("%s binds its own D1, R2 and Browser Run and runs as production", (name) => {
    const env = envConfig(name)
    expect(env.name).toBe(`teacher-exam-${name}`)
    expect(env.d1_databases?.[0]).toMatchObject({ binding: "DB", database_name: `teacher-exam-${name}` })
    expect(env.r2_buckets?.[0]).toMatchObject({ binding: "FILES", bucket_name: `teacher-exam-${name}-files` })
    expect(env.browser?.binding).toBe("BROWSER")
    expect(env.vars?.["NODE_ENV"]).toBe("production")
  })

  test("production serves only ujian.naufaldi.com, signs in on that origin and binds a real D1", () => {
    const env = envConfig("production")
    expect(env.routes).toEqual([{ pattern: "ujian.naufaldi.com", custom_domain: true }])
    expect(env.vars?.["APP_URL"]).toBe("https://ujian.naufaldi.com")
    expect(env.d1_databases?.[0]?.database_id).toMatch(/^(?!0{8}-)[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
    expect(envConfig("staging").routes).toBeUndefined()
  })

  test.each(["staging", "production"])("%s vars hold no credentials or dev login", (name) => {
    const vars = envConfig(name).vars ?? {}
    for (const key of Object.keys(vars)) {
      expect(key).not.toMatch(/SECRET|PASSWORD|TOKEN|API_KEY|DEV_AUTH/)
    }
  })

  test.each(["staging", "production"])("wrangler deploy --dry-run --env %s lists the bindings", (name) => {
    const out = dryRunWorker({ env: name }).stdout
    expect(out).toContain(`env.DB (teacher-exam-${name})`)
    expect(out).toContain(`env.FILES (teacher-exam-${name}-files)`)
    expect(out).toContain("env.BROWSER")
  }, 120_000)
})
