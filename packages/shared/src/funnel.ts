export type FunnelStage = "signup" | "generate" | "print"

export type FunnelSink = {
  readonly dsn: string | undefined
  append: (stage: FunnelStage) => void
  network: (stage: FunnelStage) => void
}

export function recordFunnelStage(stage: FunnelStage, sink: FunnelSink): void {
  sink.append(stage)
  if (sink.dsn !== undefined && sink.dsn.length > 0) {
    sink.network(stage)
  }
}

type SentryModule = {
  init: (options: { dsn: string }) => void
  captureMessage: (message: string, options: { level: "info"; tags: { funnel_stage: FunnelStage } }) => void
}

export function createSentryFunnel(
  readDsn: () => string | undefined,
  importSentry: () => Promise<SentryModule>
) {
  let installed: FunnelSink | undefined
  let client: Promise<SentryModule> | undefined

  const loadSentry = (dsn: string): Promise<SentryModule> => {
    if (client === undefined) {
      client = importSentry().then((sentry) => {
        sentry.init({ dsn })
        return sentry
      })
    }
    return client
  }

  const sentrySink = (): FunnelSink => {
    const dsn = readDsn()
    return {
      dsn,
      append(_stage) {},
      network(stage) {
        if (dsn === undefined) return
        void loadSentry(dsn).then((sentry) => {
          sentry.captureMessage("funnel", {
            level: "info",
            tags: { funnel_stage: stage }
          })
        })
      }
    }
  }

  return {
    init(): Promise<void> {
      const dsn = readDsn()
      if (dsn === undefined) return Promise.resolve()
      return loadSentry(dsn).then(() => undefined)
    },
    install(sink: FunnelSink): void {
      installed = sink
    },
    reset(): void {
      installed = undefined
    },
    active(): FunnelSink {
      if (installed !== undefined) return installed
      return sentrySink()
    }
  }
}
