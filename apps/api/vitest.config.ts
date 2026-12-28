import { availableParallelism } from "node:os"
import { defineConfig } from "vitest/config"

const parallelism = availableParallelism()

export default defineConfig({
  test: {
    include: ["src/**/__test__/**/*.test.ts", "scripts/__test__/**/*.test.ts"],
    environment: "node",
    setupFiles: ["./vitest.setup.ts"],
    maxWorkers: parallelism <= 2 ? parallelism : parallelism - 1,
    experimental: {
      fsModuleCache: true
    },
    coverage: {
      provider: "v8",
      include: ["src/api/handlers/bank*.ts", "src/api/services/bank-service.ts"],
      reporter: ["text", "text-summary"]
    }
  }
})
