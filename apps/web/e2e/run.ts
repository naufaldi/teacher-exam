import { type ChildProcess, spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { realpathSync } from "node:fs"
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import process from "node:process"
import { setTimeout as sleep } from "node:timers/promises"
import { fileURLToPath, pathToFileURL } from "node:url"
import type { Browser, chromium as Chromium } from "playwright"
import { type FakeAi, type FakeAiCall, startFakeAi } from "./fake-openai"
import { runSpec, type Spec } from "./harness"

const e2eDir = path.dirname(fileURLToPath(import.meta.url))
const webDir = path.dirname(e2eDir)
const rootDir = path.resolve(webDir, "../..")
const apiDir = path.join(rootDir, "apps/api")

const port = (name: string, fallback: number) => Number(process.env[name] ?? fallback)
const apiPort = port("E2E_API_PORT", 3410)
const webPort = port("E2E_WEB_PORT", 5410)
const aiPort = port("E2E_AI_PORT", 8410)
const baseUrl = `http://localhost:${webPort}`

const children = new Set<ChildProcess>()
const logs: Array<string> = []
const secret = () => randomBytes(24).toString("hex")

/** Builds an isolated environment so neither the shell nor a root .env can reach the app under test. */
function isolatedEnv(scratch: string): Record<string, string> {
  const inherited = ["PATH", "HOME", "TMPDIR", "LANG", "PLAYWRIGHT_BROWSERS_PATH", "XDG_CACHE_HOME"]
  return {
    ...Object.fromEntries(inherited.flatMap((key) => (process.env[key] ? [[key, process.env[key]]] : []))),
    NODE_ENV: "development",
    DATABASE_URL: `file:${path.join(scratch, "e2e.sqlite")}`,
    UPLOAD_DIR: path.join(scratch, "uploads"),
    OBJECT_STORAGE_BACKEND: "filesystem",
    API_PORT: String(apiPort),
    WEB_PORT: String(webPort),
    APP_URL: baseUrl,
    SESSION_SECRET: secret(),
    GOOGLE_CLIENT_ID: "e2e",
    GOOGLE_CLIENT_SECRET: "e2e",
    DEV_AUTH_ENABLED: "true",
    DEV_AUTH_EMAIL: "guru@e2e.local",
    DEV_AUTH_PASSWORD: secret(),
    AI_PROVIDER: "openai",
    OPENAI_API_KEY: "e2e-fake-key",
    OPENAI_BASE_URL: `http://127.0.0.1:${aiPort}/v1`,
    VITE_DEV_AUTH: "true",
    VITE_API_URL: "/api",
    VITE_APP_ORIGIN: baseUrl,
    VITE_SENTRY_DSN: "",
    VITE_ASYNC_GENERATE: "false",
    VITE_DELIVERY_ENABLED: "false"
  }
}

function start(name: string, cwd: string, args: Array<string>, env: Record<string, string>): ChildProcess {
  const child = spawn(process.execPath, args, { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] })
  children.add(child)
  for (const stream of [child.stdout, child.stderr]) stream?.on("data", (data) => logs.push(`[${name}] ${data}`))
  child.once("exit", () => children.delete(child))
  return child
}

const exited = (child: ChildProcess) => new Promise<number | null>((done) => child.once("exit", done))

async function runOnce(name: string, cwd: string, args: Array<string>, env: Record<string, string>): Promise<void> {
  const code = await exited(start(name, cwd, args, env))
  if (code !== 0) throw new Error(`${name} exited with ${code}`)
}

/**
 * Bundles the app in development mode, which keeps dev login, and serves it with the API proxy.
 * A bundle avoids the dev server's dependency optimizer, which can answer 504 and leave a blank page.
 */
async function startWeb(outDir: string, env: Record<string, string>): Promise<ChildProcess> {
  const vite = "node_modules/vite/bin/vite.js"
  const shared = ["--mode", "development", "--outDir", outDir]
  await runOnce("build", webDir, [vite, "build", ...shared, "--minify", "false", "--logLevel", "warn"], env)
  const port = ["--host", "localhost", "--port", String(webPort), "--strictPort"]
  return start("web", webDir, [vite, "preview", ...shared, ...port], env)
}

async function reachable(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(5_000) })).ok
  } catch {
    return false
  }
}

async function waitFor(name: string, child: ChildProcess, url: string): Promise<void> {
  const deadline = Date.now() + 90_000
  while (Date.now() < deadline) {
    if (!children.has(child)) throw new Error(`${name} exited during startup`)
    if (await reachable(url)) return
    await sleep(250)
  }
  throw new Error(`${name} did not answer on ${url}`)
}

function signal(child: ChildProcess, name: NodeJS.Signals): void {
  try {
    if (child.pid !== undefined) process.kill(-child.pid, name)
  } catch {
    child.kill(name)
  }
}

async function stopChildren(): Promise<void> {
  await Promise.all([...children].map(async (child) => {
    const done = exited(child)
    signal(child, "SIGTERM")
    await Promise.race([done, sleep(3_000, undefined, { ref: false })])
    if (children.has(child)) signal(child, "SIGKILL")
  }))
}

export interface Stack {
  baseUrl: string
  browser: Browser
  aiCalls: ReadonlyArray<FakeAiCall>
}

/**
 * Boots a seeded database, the API, the web app, the fake AI and Chromium, then runs `run`.
 * Failures set a non-zero exit code and leave server logs in `artifacts`.
 */
export async function withStack(
  run: (stack: Stack) => Promise<void>,
  options: { artifacts?: string; env?: Record<string, string> } = {}
): Promise<void> {
  const artifacts = options.artifacts ?? path.join(e2eDir, "artifacts")
  const scratch = await mkdtemp(path.join(tmpdir(), "teacher-exam-e2e-"))
  let ai: FakeAi | undefined
  let browser: Browser | undefined
  const cleanup = async () => {
    await browser?.close().catch(() => undefined)
    await stopChildren()
    await ai?.close()
    await rm(scratch, { recursive: true, force: true })
  }
  process.on("exit", () => children.forEach((child) => signal(child, "SIGKILL")))
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(name, () => void cleanup().finally(() => process.exit(130)))
  }

  try {
    const health = `http://127.0.0.1:${apiPort}/api/health`
    for (const url of [health, baseUrl]) {
      if (await reachable(url)) throw new Error(`${url} is already in use`)
    }
    const { chromium } = createRequire(path.join(apiDir, "package.json"))("playwright") as { chromium: typeof Chromium }
    const env = { ...isolatedEnv(scratch), ...options.env }
    ai = await startFakeAi(aiPort)

    const web = startWeb(path.join(scratch, "web"), env).then((child) => waitFor("web", child, baseUrl))
    const api = (async () => {
      await runOnce("migrate", path.join(rootDir, "packages/db"), ["--import", "tsx/esm", "src/migrate-cli.ts"], env)
      await runOnce("seed", apiDir, ["--import", "tsx/esm", "scripts/seed-dev-guru.ts"], env)
      await waitFor("api", start("api", apiDir, ["--import", "tsx/esm", "src/index.ts"], env), health)
    })()
    const launched = chromium.launch({ handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false })
      .then((instance) => (browser = instance))
    for (const result of await Promise.allSettled([web, api, launched])) {
      if (result.status === "rejected") throw result.reason
    }
    await run({ baseUrl, browser: await launched, aiCalls: ai.calls })
  } catch (error) {
    process.exitCode = 1
    process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`)
    process.stderr.write(`\nServer logs:\n${logs.join("").slice(-8_000)}\n`)
    await mkdir(artifacts, { recursive: true })
    await writeFile(path.join(artifacts, "servers.log"), logs.join(""))
    await writeFile(path.join(artifacts, "ai-calls.json"), JSON.stringify(ai?.calls ?? [], null, 2))
    process.stderr.write(`Artifacts saved in ${artifacts}\n`)
  } finally {
    await cleanup()
  }
}

async function main(): Promise<void> {
  const artifacts = path.join(e2eDir, "artifacts")
  await rm(artifacts, { recursive: true, force: true })
  await withStack(async ({ aiCalls, browser }) => {
    for (const file of (await readdir(e2eDir)).filter((entry) => entry.endsWith(".spec.ts")).sort()) {
      process.stdout.write(`${file}\n`)
      const spec = (await import(pathToFileURL(path.join(e2eDir, file)).href)) as { default: Spec }
      await runSpec(browser, spec.default, { name: file.replace(".spec.ts", ""), baseUrl, aiCalls, artifacts })
    }
  })
  process.exit()
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main()
}
