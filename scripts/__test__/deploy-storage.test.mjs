import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8")
const deploy = read("../../.github/workflows/deploy.yml")
const compose = read("../../docker-compose.prod.yml")
const apiDockerfile = read("../../apps/api/Dockerfile")

function topLevelBlock(text, key) {
  const lines = text.split("\n")
  const start = lines.findIndex((line) => line === `${key}:`)
  if (start === -1) return ""
  const end = lines.findIndex((line, index) => index > start && /^\S/.test(line))
  return lines.slice(start, end === -1 ? undefined : end).join("\n")
}

function service(name) {
  const services = topLevelBlock(compose, "services")
  const lines = services.split("\n")
  const start = lines.findIndex((line) => line === `  ${name}:`)
  assert.notEqual(start, -1, `compose defines ${name}`)
  const end = lines.findIndex((line, index) => index > start && /^ {2}\S/.test(line))
  return lines.slice(start, end === -1 ? undefined : end).join("\n")
}

test("a push to main never starts a deploy", () => {
  const on = topLevelBlock(deploy, "on")
  assert.match(on, /workflow_dispatch:/)
  assert.doesNotMatch(on, /\bpush:/)
  assert.doesNotMatch(on, /pull_request/)
})

test("a manual deploy needs a typed confirmation and runs one at a time", () => {
  assert.match(deploy, /confirm:/)
  assert.match(deploy, /inputs\.confirm == 'deploy'/)
  const jobs = topLevelBlock(deploy, "jobs")
  for (const job of ["quality", "commit-hash"]) {
    const start = jobs.indexOf(`\n  ${job}:\n`)
    assert.notEqual(start, -1, `${job} job exists`)
    const next = jobs.slice(start + 1).search(/\n {2}\S/)
    const block = jobs.slice(start, next === -1 ? undefined : start + 1 + next)
    assert.match(block, /needs: \[guard\]/, `${job} waits for the confirmed guard`)
  }
  assert.match(topLevelBlock(deploy, "concurrency"), /cancel-in-progress: false/)
})

test("a failed migration stops the deploy before the new tag is saved", () => {
  assert.doesNotMatch(deploy, /\|\s*tee/)
  const migrateAt = deploy.indexOf("run --rm migrate")
  const tagAt = deploy.indexOf("echo \"IMAGE_TAG=")
  const upAt = deploy.indexOf("up -d")
  assert.ok(migrateAt > 0 && tagAt > migrateAt && upAt > tagAt)
  assert.match(deploy.slice(migrateAt, tagAt), /\|\|\s*\{[^}]*exit 1/)
})

test("api and migrate use one SQLite file on a named volume and refuse to create it", () => {
  for (const name of ["api", "migrate"]) {
    const block = service(name)
    assert.match(block, /DATABASE_URL: file:\/data\/teacher-exam\.sqlite/, `${name} database path`)
    assert.match(block, /SQLITE_REQUIRE_EXISTING: "true"/, `${name} refuses an empty database`)
    assert.match(block, /- sqlite_data:\/data/, `${name} mounts the volume`)
    assert.doesNotMatch(block, /\$\{DATABASE_URL\}/, `${name} ignores the legacy URL`)
    assert.doesNotMatch(block, /\bdb:\s*\n\s*condition/, `${name} does not wait on Postgres`)
  }
})

test("legacy Postgres stays defined with its volume but only starts on request", () => {
  assert.match(service("db"), /profiles:\s*\n\s*- legacy/)
  assert.match(service("db"), /- db_data:\/var\/lib\/postgresql\/data/)
  const importer = service("legacy-import")
  assert.match(importer, /profiles:\s*\n\s*- legacy/)
  assert.match(importer, /legacy-import-cli\.ts", "\/dev\/stdin"/)
  assert.doesNotMatch(importer, /:\/import/)
  assert.match(importer, /DATABASE_URL: file:\/data\/teacher-exam\.sqlite/)
  const volumes = topLevelBlock(compose, "volumes")
  assert.match(volumes, /db_data:/)
  assert.match(volumes, /sqlite_data:/)
})

test("one-shot database jobs run without the network or a run-time pnpm download", () => {
  for (const name of ["migrate", "legacy-import"]) {
    const block = service(name)
    assert.match(block, /network_mode: none/, `${name} has no network`)
    assert.doesNotMatch(block, /"pnpm"/, `${name} does not call pnpm`)
  }
})

test("the API image owns the data directory so a fresh volume is writable", () => {
  const dataAt = apiDockerfile.indexOf("chown node:node /data")
  const userAt = apiDockerfile.indexOf("USER node")
  assert.ok(dataAt > 0 && userAt > dataAt)
})
