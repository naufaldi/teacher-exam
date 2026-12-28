import { logAiEvent } from "../ai-log"

export interface GenerateTextLogMeta {
  model: string
  event: string
  durationMs: number
  finishReason?: string
  usage?: TokenUsage
  status?: number
  message?: string
}

export interface TokenUsage {
  readonly inputTokens?: number | undefined
  readonly outputTokens?: number | undefined
  readonly totalTokens?: number | undefined
  readonly reasoningTokens?: number | undefined
  readonly cachedInputTokens?: number | undefined
}

const usageFields = ["inputTokens", "outputTokens", "totalTokens", "reasoningTokens", "cachedInputTokens"] as const

function tokenCounts(usage: TokenUsage): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const field of usageFields) {
    const value = usage[field]
    if (typeof value === "number" && Number.isFinite(value)) counts[field] = value
  }
  return counts
}

export function logGenerateTextSuccess(meta: GenerateTextLogMeta): void {
  logAiEvent(meta.event, "info", {
    model: meta.model,
    durationMs: meta.durationMs,
    ...(meta.finishReason !== undefined ? { finishReason: meta.finishReason } : {}),
    ...(meta.usage !== undefined ? { usage: tokenCounts(meta.usage) } : {})
  })
}

export function logGenerateTextFailure(meta: GenerateTextLogMeta): void {
  logAiEvent(meta.event, "warn", {
    model: meta.model,
    durationMs: meta.durationMs,
    ...(meta.status !== undefined ? { status: meta.status } : {}),
    ...(meta.message !== undefined ? { message: meta.message } : {}),
    ...(meta.finishReason !== undefined ? { finishReason: meta.finishReason } : {})
  })
}
