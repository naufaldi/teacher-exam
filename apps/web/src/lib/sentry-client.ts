import type { captureMessage, init } from "@sentry/react"
import { createSentryFunnel, type FunnelSink } from "@teacher-exam/shared/funnel"

type SentryClient = {
  init: typeof init
  captureMessage: typeof captureMessage
}

function readDsn(value: string | undefined): string | undefined {
  if (value === undefined || value.length === 0) return undefined
  return value
}

const funnel = createSentryFunnel(
  () => readDsn(import.meta.env["VITE_SENTRY_DSN"]),
  () => import("@sentry/react") as Promise<SentryClient>
)

export function initWebSentry(): Promise<void> {
  return funnel.init()
}

export function installFunnelSink(sink: FunnelSink): void {
  funnel.install(sink)
}

export function resetFunnelSink(): void {
  funnel.reset()
}

export function activeFunnelSink(): FunnelSink {
  return funnel.active()
}
