import react from "@vitejs/plugin-react"
import { createRequire } from "node:module"
import { availableParallelism } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

const webRoot = path.dirname(fileURLToPath(import.meta.url))
const uiRequire = createRequire(path.resolve(webRoot, "../../packages/ui/package.json"))
const reactDayPicker = path.dirname(uiRequire.resolve("react-day-picker/package.json"))
const dateFns = path.dirname(uiRequire.resolve("date-fns/package.json"))
const parallelism = availableParallelism()

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      { find: "react-day-picker/locale", replacement: path.join(reactDayPicker, "dist/esm/locale/id.js") },
      { find: "date-fns/locale", replacement: path.join(dateFns, "locale.js") },
      { find: /^react-day-picker$/, replacement: reactDayPicker },
      { find: /^date-fns$/, replacement: dateFns }
    ]
  },
  test: {
    include: ["src/**/__test__/**/*.test.{ts,tsx}"],
    environment: "jsdom",
    globals: true,
    setupFiles: ["./vitest.setup.ts"],
    css: false,
    testTimeout: 20_000,
    hookTimeout: 20_000,
    maxWorkers: parallelism <= 2 ? parallelism : parallelism - 1,
    experimental: {
      fsModuleCache: true
    },
    deps: {
      optimizer: {
        client: {
          enabled: true,
          include: ["react-day-picker", "react-day-picker/locale", "date-fns", "date-fns/locale", "effect"]
        }
      }
    },
    // Match .github/workflows/ci.yml — delivery/analytics/correction tests expect enabled UI
    env: {
      VITE_DELIVERY_ENABLED: "true"
    }
  }
})
