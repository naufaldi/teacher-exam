import { createRequire } from "node:module"
import { availableParallelism } from "node:os"
import { defineConfig } from "vitest/config"

const parallelism = availableParallelism()
const anthropicRequire = createRequire(createRequire(import.meta.url).resolve("@effect/ai-anthropic"))

// Its tokenizer reads a .wasm file next to itself, so it cannot be bundled.
const externalTokenizer = {
  name: "external-anthropic-tokenizer",
  resolveId(id: string) {
    return id === "@anthropic-ai/tokenizer" ? { id: anthropicRequire.resolve(id), external: true } : null
  }
}

export default defineConfig({
  test: {
    include: ["src/**/__test__/**/*.test.ts", "scripts/__test__/**/*.test.ts", "evals/__test__/**/*.test.ts"],
    environment: "node",
    setupFiles: ["./vitest.setup.ts"],
    maxWorkers: parallelism <= 2 || process.env["CI"] !== undefined ? parallelism : parallelism - 1,
    experimental: {
      fsModuleCache: true
    },
    deps: {
      optimizer: {
        // Every test file runs in its own process. Bundling these packages once per run saves each process
        // from resolving hundreds of files. Keep entries that import effect or drizzle-orm in this list, so
        // a test file loads a single copy of each.
        ssr: {
          enabled: true,
          include: [
            "effect",
            "@effect/ai",
            "@effect/ai/*",
            "@effect/ai-anthropic",
            "@effect/ai-anthropic/*",
            "@effect/experimental/Reactivity",
            "@effect/opentelemetry",
            "@effect/platform",
            "@effect/platform/*",
            "@effect/platform-node",
            "@effect/platform-node/*",
            "@effect/sql",
            "@effect/sql/*",
            "@effect/sql-drizzle/Sqlite",
            "@effect/sql-sqlite-node",
            "@effect/vitest",
            "better-auth",
            "better-auth/adapters/drizzle",
            "better-auth/api",
            "better-auth/crypto",
            "better-auth/minimal",
            "drizzle-orm",
            "drizzle-orm/better-sqlite3",
            "drizzle-orm/better-sqlite3/migrator",
            "drizzle-orm/migrator",
            "drizzle-orm/sqlite-core",
            "drizzle-orm/sqlite-proxy"
          ],
          exclude: ["better-sqlite3", "vitest"],
          rolldownOptions: { plugins: [externalTokenizer] }
        }
      }
    },
    coverage: {
      provider: "v8",
      include: ["src/api/handlers/bank*.ts", "src/api/services/bank-service.ts"],
      reporter: ["text", "text-summary"]
    }
  }
})
