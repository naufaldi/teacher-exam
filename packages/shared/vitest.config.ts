import { availableParallelism } from "node:os"
import { defineConfig } from "vitest/config"

const parallelism = availableParallelism()

export default defineConfig({
  test: {
    include: ["src/**/__test__/**/*.test.ts", "../../scripts/__test__/**/*.test.ts"],
    environment: "node",
    maxWorkers: parallelism <= 2 ? parallelism : parallelism - 1,
    experimental: {
      fsModuleCache: true
    }
  }
})
