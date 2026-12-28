import { hashPassword } from "better-auth/crypto"
import { convertV4MiniflareOptions, Miniflare } from "miniflare"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { isAbsolute, join, resolve } from "node:path"

export const repoRoot = resolve(process.cwd(), "../..")

type WranglerConfig = {
  main: string
  compatibility_date: string
  compatibility_flags?: Array<string>
  alias?: Record<string, string>
  assets?: { directory: string }
  d1_databases: Array<{ migrations_dir: string }>
  env?: Record<string, { d1_databases?: Array<{ migrations_dir: string }> }>
}

export function readWranglerConfig(): WranglerConfig {
  return JSON.parse(readFileSync(join(repoRoot, "wrangler.jsonc"), "utf8")) as WranglerConfig
}

function absolute(path: string): string {
  return isAbsolute(path) ? path : resolve(repoRoot, path)
}

export type DryRun = { readonly out: string; readonly stdout: string }

/**
 * Runs `wrangler deploy --dry-run` on the repo config (paths made absolute, a stub assets folder so the
 * web build is not required) and returns the bundle directory and Wrangler's output. Wrangler bakes
 * NODE_ENV into the bundle: `wrangler deploy` uses production (dev login compiled off), `wrangler dev`
 * uses development.
 */
export function dryRunWorker(
  options: { readonly env?: string; readonly nodeEnv?: "development" | "production" } = {}
): DryRun {
  const work = mkdtempSync(join(tmpdir(), "teacher-exam-worker-"))
  const assets = join(work, "assets")
  mkdirSync(assets)
  writeFileSync(join(assets, "index.html"), "<!doctype html><title>test</title>")
  const config = readWranglerConfig()
  const derived = {
    ...config,
    main: absolute(config.main),
    ...(config.alias === undefined
      ? {}
      : {
        alias: Object.fromEntries(
          Object.entries(config.alias).map(([k, v]) => [k, v.startsWith(".") ? absolute(v) : v])
        )
      }),
    assets: { ...config.assets, directory: assets },
    d1_databases: config.d1_databases.map((d1) => ({ ...d1, migrations_dir: absolute(d1.migrations_dir) })),
    ...(config.env === undefined ? {} : {
      env: Object.fromEntries(
        Object.entries(config.env).map(([name, env]) => [name, {
          ...env,
          ...(env.d1_databases === undefined
            ? {}
            : { d1_databases: env.d1_databases.map((d1) => ({ ...d1, migrations_dir: absolute(d1.migrations_dir) })) })
        }])
      )
    })
  }
  const configPath = join(work, "wrangler.json")
  writeFileSync(configPath, JSON.stringify(derived))
  const out = join(work, "out")
  const stdout = execFileSync(
    join(repoRoot, "node_modules/.bin/wrangler"),
    [
      "deploy",
      "--dry-run",
      "--config",
      configPath,
      "--outdir",
      out,
      ...(options.env === undefined ? [] : ["--env", options.env])
    ],
    {
      cwd: repoRoot,
      encoding: "utf8",
      env: { ...process.env, NODE_ENV: options.nodeEnv ?? "production", WRANGLER_SEND_METRICS: "false" }
    }
  )
  return { out, stdout }
}

export function migrationStatements(): Array<string> {
  const dir = absolute(readWranglerConfig().d1_databases[0]!.migrations_dir)
  return readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .flatMap((name) => readFileSync(join(dir, name), "utf8").split("--> statement-breakpoint"))
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0)
}

export async function seedDevGuru(mf: Miniflare): Promise<void> {
  const db = await mf.getD1Database("DB")
  for (const statement of migrationStatements()) {
    await db.prepare(statement).run()
  }
  const now = Date.now()
  const password = await hashPassword(workerVars["DEV_AUTH_PASSWORD"]!)
  await db.batch([
    db.prepare(
      "INSERT INTO user (id, name, email, email_verified, username, profile_completed, created_at, updated_at) VALUES (?, ?, ?, 1, ?, 1, ?, ?)"
    ).bind("user-workerd", "Guru Workerd", workerVars["DEV_AUTH_EMAIL"], "guru.workerd", now, now),
    db.prepare(
      "INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES (?, ?, 'credential', ?, ?, ?, ?)"
    ).bind("account-workerd", "user-workerd", "user-workerd", password, now, now)
  ])
}

export const workerVars: Record<string, string> = {
  SESSION_SECRET: "workerd-test-session-secret-0123456789abcdef",
  APP_URL: "http://localhost:8787",
  GOOGLE_CLIENT_ID: "workerd-test-google-client",
  GOOGLE_CLIENT_SECRET: "workerd-test-google-secret",
  AI_PROVIDER: "openai",
  OPENAI_API_KEY: "sk-workerd-test-not-used",
  DEV_AUTH_ENABLED: "true",
  DEV_AUTH_EMAIL: "guru.workerd@example.com",
  DEV_AUTH_PASSWORD: "workerd-dev-password"
}

export function startWorker(
  out: string,
  options: {
    readonly d1?: boolean
    readonly r2?: boolean
    readonly vars?: Record<string, string>
    readonly persist?: string
    readonly outbound?: (request: Request) => Response | Promise<Response>
  } = {}
): Miniflare {
  const config = readWranglerConfig()
  return new Miniflare(convertV4MiniflareOptions({
    ...(options.persist === undefined ? {} : { resourcePersistencePath: options.persist }),
    workers: [{
      name: "teacher-exam",
      modules: [
        { type: "ESModule", path: join(out, "worker.js") },
        ...readdirSync(out)
          .filter((name) => name.endsWith(".wasm"))
          .map((name) => ({ type: "CompiledWasm" as const, path: join(out, name) }))
      ],
      modulesRoot: out,
      compatibilityDate: config.compatibility_date,
      compatibilityFlags: config.compatibility_flags ?? [],
      bindings: options.vars ?? workerVars,
      ...(options.d1 === false ? {} : { d1Databases: ["DB"] }),
      ...(options.r2 === false ? {} : { r2Buckets: ["FILES"] }),
      ...(options.outbound === undefined ? {} : { outboundService: options.outbound })
    }]
  }))
}
