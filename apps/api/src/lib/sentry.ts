import type { captureMessage, init } from "@sentry/node"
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
  () => readDsn(process.env["SENTRY_DSN"]),
  () => import("@sentry/node") as Promise<SentryClient>
)

export function initApiSentry(): Promise<void> {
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
