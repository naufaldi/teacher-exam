import { type ChildProcess, spawn, spawnSync } from "node:child_process"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"
import {
  buildRehearsalConfig,
  buildRehearsalEnv,
  REHEARSAL_D1_DATABASE,
  writeRehearsalConfig
} from "../d1-rehearsal/rehearsal-config.mjs"

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../..")
const wranglerBin = join(repoRoot, "node_modules/.bin/wrangler")
const wrapper = join(repoRoot, "scripts/d1-rehearsal/wrangler-isolated.sh")
const syntheticSecret = "rehearsal-session-secret-0123456789abcdef"

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      if (address === null || typeof address === "string") {
        server.close()
        reject(new Error("no port"))
        return
      }
      const { port } = address
      server.close(() => resolve(port))
    })
  })
}

function baseEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  delete env["CLOUDFLARE_ENV"]
  delete env["CLOUDFLARE_INCLUDE_PROCESS_ENV"]
  delete env["CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV"]
  delete env["NODE_ENV"]
  return { ...env, WRANGLER_SEND_METRICS: "false", WRANGLER_SEND_ERROR_REPORTS: "false" }
}

function wrapperEnv(tmp: string, configPath: string, envPath: string, realWrangler = wranglerBin) {
  return {
    ...baseEnv(),
    REHEARSAL_REAL_WRANGLER: realWrangler,
    REHEARSAL_WRANGLER_CONFIG: configPath,
    REHEARSAL_WRANGLER_CWD: tmp,
    REHEARSAL_WRANGLER_ENV_FILE: envPath
  }
}

function startWrangler(
  command: string,
  args: Array<string>,
  options: { cwd: string; env: NodeJS.ProcessEnv; logPath: string }
): ChildProcess {
  const child = spawn("bash", ["-c", `exec "$@" >"$LOG_PATH" 2>&1`, "wrangler", command, ...args], {
    cwd: options.cwd,
    env: { ...options.env, LOG_PATH: options.logPath },
    detached: true,
    stdio: "ignore"
  })
  return child
}

async function waitForHealth(base: string, child: ChildProcess, logPath: string): Promise<void> {
  const deadline = Date.now() + 45_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`wrangler exited ${child.exitCode}\n${readFileSync(logPath, "utf8").slice(-4000)}`)
    }
    try {
      const response = await fetch(`${base}/api/health`)
      if (response.ok) return
    } catch {
      // still starting
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`wrangler did not become healthy\n${readFileSync(logPath, "utf8").slice(-4000)}`)
}

async function waitForRoot(base: string, child: ChildProcess, logPath: string): Promise<Response> {
  const deadline = Date.now() + 45_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`wrangler exited ${child.exitCode}\n${readFileSync(logPath, "utf8").slice(-4000)}`)
    }
    try {
      const response = await fetch(`${base}/`)
      if (response.ok) return response
    } catch {
      // still starting
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`wrangler did not answer\n${readFileSync(logPath, "utf8").slice(-4000)}`)
}

async function stopWrangler(child: ChildProcess | undefined): Promise<void> {
  if (child === undefined || child.pid === undefined) return
  try {
    process.kill(-child.pid, "SIGTERM")
  } catch {
    child.kill("SIGTERM")
  }
  const deadline = Date.now() + 5000
  while (child.exitCode === null && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  if (child.exitCode === null) {
    try {
      process.kill(-child.pid, "SIGKILL")
    } catch {
      child.kill("SIGKILL")
    }
  }
}

describe("D1 rehearsal isolation", () => {
  test("synthetic config uses absolute repo paths and synthetic targets only", () => {
    const config = buildRehearsalConfig({ root: "/repo" })
    expect(config.main).toBe("/repo/apps/api/src/worker.ts")
    expect(config.assets.directory).toBe("/repo/apps/web/dist")
    expect(config.d1_databases[0]).toMatchObject({
      binding: "DB",
      database_name: "teacher-exam-rehearsal",
      migrations_dir: "/repo/packages/db/src/migrations"
    })
    expect(config.r2_buckets[0]).toMatchObject({ binding: "FILES", bucket_name: "teacher-exam-rehearsal-files" })
    expect(config.alias.playwright).toBe("/repo/apps/api/src/worker-stubs/playwright.ts")
    expect(config).not.toHaveProperty("env")
    expect(config).not.toHaveProperty("vars")
    expect(JSON.stringify(config)).not.toMatch(/DEV_AUTH|SESSION_SECRET|PASSWORD|API_KEY/)

    const rootConfig = JSON.parse(readFileSync(join(repoRoot, "wrangler.jsonc"), "utf8")) as {
      compatibility_date: string
      compatibility_flags: Array<string>
      triggers: { crons: Array<string> }
      browser: { binding: string }
      assets: { run_worker_first: Array<string> }
    }
    expect(config.compatibility_date).toBe(rootConfig.compatibility_date)
    expect(config.compatibility_flags).toEqual(rootConfig.compatibility_flags)
    expect(config.triggers).toEqual(rootConfig.triggers)
    expect(config.browser).toEqual(rootConfig.browser)
    expect(config.assets.run_worker_first).toEqual(rootConfig.assets.run_worker_first)
  })

  test("synthetic env file carries only rehearsal values and is written owner-only", () => {
    const env = buildRehearsalEnv({ port: 8787, aiPort: 9911, sessionSecret: syntheticSecret })
    expect(env).toContain(`SESSION_SECRET=${syntheticSecret}`)
    expect(env).toContain("APP_URL=http://127.0.0.1:8787")
    expect(env).toContain("OPENAI_BASE_URL=http://127.0.0.1:9911/v1")
    expect(env).toContain("AI_PROVIDER=openai")
    expect(env).not.toMatch(/DEV_AUTH|NODE_ENV|CLOUDFLARE_/)

    const tmp = mkdtempSync(join(tmpdir(), "teacher-exam-d1-config-"))
    try {
      const { configPath, envPath } = writeRehearsalConfig({
        root: repoRoot,
        work: tmp,
        port: 8787,
        aiPort: 9911,
        sessionSecret: syntheticSecret
      })
      expect(statSync(configPath).mode & 0o777).toBe(0o600)
      expect(statSync(envPath).mode & 0o777).toBe(0o600)
      expect(existsSync(configPath)).toBe(true)
      expect(existsSync(envPath)).toBe(true)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  test("wrapper strips caller config flags, refuses remote/env, and clears shell overrides", () => {
    const tmp = mkdtempSync(join(tmpdir(), "teacher-exam-d1-wrapper-"))
    try {
      const fake = join(tmp, "fake-wrangler.sh")
      writeFileSync(
        fake,
        `#!/usr/bin/env bash
printf 'ARG:%s\\n' "$@"
for name in CLOUDFLARE_ENV CLOUDFLARE_INCLUDE_PROCESS_ENV CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV CLOUDFLARE_API_TOKEN WRANGLER_CI_OVERRIDE_NAME WRANGLER_LOG WRANGLER_SEND_METRICS WRANGLER_SEND_ERROR_REPORTS NODE_ENV; do
  printf 'ENV:%s=%s\\n' "$name" "\${!name-<unset>}"
done
`,
        { mode: 0o755 }
      )
      chmodSync(fake, 0o755)
      const configPath = join(tmp, "wrangler.rehearsal.jsonc")
      const envPath = join(tmp, "rehearsal.env")
      const env = {
        ...wrapperEnv(tmp, configPath, envPath, fake),
        CLOUDFLARE_ENV: "production",
        CLOUDFLARE_INCLUDE_PROCESS_ENV: "true",
        CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: "false",
        CLOUDFLARE_API_TOKEN: "canary-token",
        WRANGLER_CI_OVERRIDE_NAME: "canary-name",
        WRANGLER_LOG: "debug",
        NODE_ENV: "production"
      }
      const result = spawnSync(
        wrapper,
        [
          "d1",
          "execute",
          REHEARSAL_D1_DATABASE,
          "--config",
          "/root/wrangler.jsonc",
          "--config=/root/wrangler.jsonc",
          "-c",
          "/root/wrangler.jsonc",
          "--cwd",
          "/root",
          "--cwd=/root",
          "--env-file",
          "/root/.env",
          "--env-file=/root/.env",
          "--local",
          "--persist-to",
          "/tmp/state",
          "--json",
          "--command",
          "SELECT 1"
        ],
        { env, encoding: "utf8" }
      )
      expect(result.status).toBe(0)
      const lines = result.stdout.trim().split("\n")
      const argv = lines.filter((line) => line.startsWith("ARG:")).map((line) => line.slice(4))
      const envValues = Object.fromEntries(
        lines.filter((line) => line.startsWith("ENV:")).map((line) => {
          const [key, ...rest] = line.slice(4).split("=")
          return [key, rest.join("=")]
        })
      )
      expect(argv).not.toContain("/root/wrangler.jsonc")
      expect(argv).not.toContain("/root/.env")
      expect(argv).not.toContain("/root")
      expect(argv).toContain(`--config=${configPath}`)
      expect(argv).toContain(`--cwd=${tmp}`)
      expect(argv).toContain(`--env-file=${envPath}`)
      expect(argv).toContain("--local")
      expect(argv).toContain("SELECT 1")
      expect(envValues).toMatchObject({
        CLOUDFLARE_ENV: "<unset>",
        CLOUDFLARE_INCLUDE_PROCESS_ENV: "<unset>",
        CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: "<unset>",
        CLOUDFLARE_API_TOKEN: "<unset>",
        WRANGLER_CI_OVERRIDE_NAME: "<unset>",
        WRANGLER_LOG: "<unset>",
        WRANGLER_SEND_METRICS: "false",
        WRANGLER_SEND_ERROR_REPORTS: "false",
        NODE_ENV: "<unset>"
      })

      for (
        const args of [
          ["dev", "--remote"],
          ["dev", "--env", "production"],
          ["dev", "-e", "production"],
          ["d1", "execute", REHEARSAL_D1_DATABASE, "--env=production"]
        ]
      ) {
        const refused = spawnSync(wrapper, args, { env, encoding: "utf8" })
        expect(refused.status).toBe(2)
        expect(refused.stderr).toContain("refusing")
        expect(refused.stdout).toBe("")
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  test("real Wrangler ignores a conflicting .env and .dev.vars through the wrapper", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "teacher-exam-d1-tiny-"))
    let child: ChildProcess | undefined
    try {
      const root = join(tmp, "root")
      const work = join(tmp, "work")
      mkdirSync(root, { recursive: true })
      mkdirSync(work, { recursive: true })
      writeFileSync(
        join(root, "worker.js"),
        `export default { fetch(_request, env) { return Response.json({
  dev: env.DEV_AUTH_ENABLED ?? null,
  openai: env.OPENAI_BASE_URL ?? null,
  secret: env.SESSION_SECRET ?? null,
  app: env.APP_URL ?? null
}) } }\n`
      )
      writeFileSync(
        join(root, "wrangler.jsonc"),
        JSON.stringify({ name: "tiny", main: join(root, "worker.js"), compatibility_date: "2026-12-20" })
      )
      writeFileSync(
        join(root, ".env"),
        "DEV_AUTH_ENABLED=true\nOPENAI_BASE_URL=http://127.0.0.1:1/v1\nSESSION_SECRET=canary-session-secret\nAPP_URL=http://localhost:5173\n"
      )

      const oldPort = await freePort()
      const oldLog = join(tmp, "old.log")
      child = startWrangler(
        wranglerBin,
        ["dev", "--config", join(root, "wrangler.jsonc"), "--local", "--ip", "127.0.0.1", "--port", String(oldPort)],
        { cwd: root, env: baseEnv(), logPath: oldLog }
      )
      const oldBody = (await (await waitForRoot(`http://127.0.0.1:${oldPort}`, child, oldLog)).json()) as Record<
        string,
        unknown
      >
      expect(oldBody).toMatchObject({
        dev: "true",
        openai: "http://127.0.0.1:1/v1",
        secret: "canary-session-secret",
        app: "http://localhost:5173"
      })
      await stopWrangler(child)
      child = undefined
      writeFileSync(join(root, ".dev.vars"), "DEV_AUTH_ENABLED=true\nOPENAI_BASE_URL=http://127.0.0.1:1/v1\n")

      writeFileSync(
        join(work, "wrangler.jsonc"),
        JSON.stringify({ name: "tiny", main: join(root, "worker.js"), compatibility_date: "2026-12-20" })
      )
      writeFileSync(
        join(work, "rehearsal.env"),
        "SESSION_SECRET=synthetic-secret\nAPP_URL=http://127.0.0.1:8787\nOPENAI_BASE_URL=http://127.0.0.1:9911/v1\n"
      )
      const newPort = await freePort()
      const newLog = join(tmp, "new.log")
      child = startWrangler(
        wrapper,
        ["dev", "--local", "--ip", "127.0.0.1", "--port", String(newPort)],
        {
          cwd: work,
          env: wrapperEnv(work, join(work, "wrangler.jsonc"), join(work, "rehearsal.env")),
          logPath: newLog
        }
      )
      const newBody = (await (await waitForRoot(`http://127.0.0.1:${newPort}`, child, newLog)).json()) as Record<
        string,
        unknown
      >
      expect(newBody).toEqual({
        dev: null,
        openai: "http://127.0.0.1:9911/v1",
        secret: "synthetic-secret",
        app: "http://127.0.0.1:8787"
      })
      const log = readFileSync(newLog, "utf8")
      expect(log).not.toContain("Using secrets defined in .env")
      expect(log).not.toContain("Using secrets defined in .dev.vars")
      expect(log).not.toContain("canary-session-secret")
    } finally {
      await stopWrangler(child)
      rmSync(tmp, { recursive: true, force: true })
    }
  }, 90_000)

  test("dev login stays closed with a conflicting root .env: old invocation 401, isolated 403", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "teacher-exam-d1-worker-"))
    let child: ChildProcess | undefined
    try {
      const root = join(tmp, "root")
      const work = join(tmp, "work")
      const state = join(tmp, "state")
      mkdirSync(join(root, "apps/web/dist"), { recursive: true })
      mkdirSync(join(root, "packages/db/src"), { recursive: true })
      mkdirSync(work, { recursive: true })
      writeFileSync(join(root, "apps/web/dist/index.html"), "<!doctype html><html><body></body></html>\n")
      symlinkSync(join(repoRoot, "apps/api"), join(root, "apps/api"))
      symlinkSync(join(repoRoot, "packages/db/src/migrations"), join(root, "packages/db/src/migrations"))
      symlinkSync(join(repoRoot, "node_modules"), join(root, "node_modules"))

      const oldPort = await freePort()
      const newPort = await freePort()
      const aiPort = await freePort()
      const { configPath, envPath } = writeRehearsalConfig({
        root,
        work,
        port: newPort,
        aiPort,
        sessionSecret: syntheticSecret
      })
      const env = wrapperEnv(work, configPath, envPath)
      const migrate = spawnSync(
        wrapper,
        ["d1", "migrations", "apply", REHEARSAL_D1_DATABASE, "--local", "--persist-to", state],
        { cwd: root, env, encoding: "utf8" }
      )
      expect(migrate.status, migrate.stderr).toBe(0)

      writeFileSync(join(root, "wrangler.jsonc"), JSON.stringify(buildRehearsalConfig({ root })))
      writeFileSync(
        join(root, ".env"),
        "DEV_AUTH_ENABLED=true\nDEV_AUTH_EMAIL=dev@guru.local\nDEV_AUTH_PASSWORD=change-me-dev-only\n"
      )
      const oldLog = join(tmp, "old-worker.log")
      child = startWrangler(
        wranglerBin,
        [
          "dev",
          "--config",
          join(root, "wrangler.jsonc"),
          "--local",
          "--persist-to",
          state,
          "--ip",
          "127.0.0.1",
          "--port",
          String(oldPort),
          "--var",
          `SESSION_SECRET:${syntheticSecret}`,
          "--var",
          `APP_URL:http://127.0.0.1:${oldPort}`,
          "--var",
          "GOOGLE_CLIENT_ID:rehearsal-google-client",
          "--var",
          "GOOGLE_CLIENT_SECRET:rehearsal-google-secret",
          "--var",
          "AI_PROVIDER:openai",
          "--var",
          "OPENAI_API_KEY:sk-rehearsal-not-used",
          "--var",
          `OPENAI_BASE_URL:http://127.0.0.1:${aiPort}/v1`
        ],
        { cwd: root, env: baseEnv(), logPath: oldLog }
      )
      await waitForHealth(`http://127.0.0.1:${oldPort}`, child, oldLog)
      const oldLogin = await fetch(`http://127.0.0.1:${oldPort}/api/dev/login`, {
        method: "POST",
        headers: { origin: `http://127.0.0.1:${oldPort}` }
      })
      expect(oldLogin.status).toBe(401)
      await stopWrangler(child)
      child = undefined

      const newLog = join(tmp, "new-worker.log")
      child = startWrangler(
        wrapper,
        ["dev", "--local", "--persist-to", state, "--ip", "127.0.0.1", "--port", String(newPort)],
        { cwd: work, env, logPath: newLog }
      )
      await waitForHealth(`http://127.0.0.1:${newPort}`, child, newLog)
      const newLogin = await fetch(`http://127.0.0.1:${newPort}/api/dev/login`, {
        method: "POST",
        headers: { origin: `http://127.0.0.1:${newPort}` }
      })
      expect([403, 404]).toContain(newLogin.status)
      const log = readFileSync(newLog, "utf8")
      expect(log).not.toContain("Using secrets defined in .env")
      expect(log).not.toContain("DEV_AUTH_ENABLED")
    } finally {
      await stopWrangler(child)
      rmSync(tmp, { recursive: true, force: true })
    }
  }, 120_000)
})
