// Writes the disposable Wrangler config and synthetic env file for the local D1 rehearsal.
// Usage: node scripts/d1-rehearsal/rehearsal-config.mjs <root> <work> <port> <ai-port>
// REHEARSAL_SESSION_SECRET must be set. Writes <work>/wrangler.rehearsal.jsonc and
// <work>/rehearsal.env (mode 0600). Never reads a developer's .env or .dev.vars.
import { chmodSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"

export const REHEARSAL_D1_DATABASE = "teacher-exam-rehearsal"
export const REHEARSAL_R2_BUCKET = "teacher-exam-rehearsal-files"

export function buildRehearsalConfig({ root }) {
  const absoluteRoot = resolve(root)
  return {
    name: "teacher-exam-rehearsal",
    main: join(absoluteRoot, "apps/api/src/worker.ts"),
    compatibility_date: "2026-12-20",
    compatibility_flags: ["nodejs_compat"],
    alias: {
      playwright: join(absoluteRoot, "apps/api/src/worker-stubs/playwright.ts"),
      "better-sqlite3": join(absoluteRoot, "apps/api/src/worker-stubs/better-sqlite3.ts"),
      "@sentry/node": join(absoluteRoot, "apps/api/src/worker-stubs/sentry-node.ts")
    },
    observability: {
      enabled: true,
      traces: { enabled: true }
    },
    assets: {
      directory: join(absoluteRoot, "apps/web/dist"),
      binding: "ASSETS",
      not_found_handling: "single-page-application",
      run_worker_first: ["/api/*"]
    },
    triggers: {
      crons: ["* * * * *"]
    },
    d1_databases: [
      {
        binding: "DB",
        database_name: REHEARSAL_D1_DATABASE,
        database_id: "00000000-0000-0000-0000-000000000000",
        migrations_dir: join(absoluteRoot, "packages/db/src/migrations")
      }
    ],
    r2_buckets: [
      {
        binding: "FILES",
        bucket_name: REHEARSAL_R2_BUCKET
      }
    ],
    browser: {
      binding: "BROWSER"
    }
  }
}

export function buildRehearsalEnv({ aiPort, port, sessionSecret }) {
  return [
    `SESSION_SECRET=${sessionSecret}`,
    `APP_URL=http://127.0.0.1:${port}`,
    "GOOGLE_CLIENT_ID=rehearsal-google-client",
    "GOOGLE_CLIENT_SECRET=rehearsal-google-secret",
    "AI_PROVIDER=openai",
    "OPENAI_API_KEY=sk-rehearsal-not-used",
    `OPENAI_BASE_URL=http://127.0.0.1:${aiPort}/v1`,
    ""
  ].join("\n")
}

export function writeRehearsalConfig({ aiPort, port, root, sessionSecret, work }) {
  if (typeof sessionSecret !== "string" || sessionSecret.length < 32) {
    throw new Error("REHEARSAL_SESSION_SECRET (32+ characters) is required")
  }
  const absoluteWork = resolve(work)
  const configPath = join(absoluteWork, "wrangler.rehearsal.jsonc")
  const envPath = join(absoluteWork, "rehearsal.env")
  writeFileSync(
    configPath,
    `${JSON.stringify(buildRehearsalConfig({ root }), null, 2)}\n`,
    { mode: 0o600 }
  )
  writeFileSync(envPath, buildRehearsalEnv({ aiPort, port, sessionSecret }), { mode: 0o600 })
  chmodSync(configPath, 0o600)
  chmodSync(envPath, 0o600)
  return { configPath, envPath }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [root, work, port, aiPort] = process.argv.slice(2)
  if (root === undefined || work === undefined || port === undefined || aiPort === undefined) {
    console.error("usage: node scripts/d1-rehearsal/rehearsal-config.mjs <root> <work> <port> <ai-port>")
    process.exit(2)
  }
  writeRehearsalConfig({
    root,
    work,
    port,
    aiPort,
    sessionSecret: process.env["REHEARSAL_SESSION_SECRET"] ?? ""
  })
}
