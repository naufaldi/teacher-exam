export type AiOperation = "generate" | "regenerate" | "validation" | "discussion" | "image"

/** Default deadline per model call, in milliseconds. */
export const AI_TIMEOUT_DEFAULTS_MS: Readonly<Record<AiOperation, number>> = {
  generate: 300_000,
  regenerate: 120_000,
  validation: 120_000,
  discussion: 180_000,
  image: 120_000
}

/** Default cap on one whole generation, retries and repairs included. */
export const AI_GENERATION_BUDGET_DEFAULT_MS = 480_000

/** Reads a positive integer setting from the environment. */
export function readPositiveInt(env: NodeJS.ProcessEnv, key: string): number | undefined {
  const value = Number(env[key]?.trim())
  return Number.isInteger(value) && value > 0 ? value : undefined
}

/** Deadline for one call: `AI_TIMEOUT_<OPERATION>_MS`, then `AI_TIMEOUT_MS`, then the default. */
export function aiTimeoutMs(operation: AiOperation, env: NodeJS.ProcessEnv = process.env): number {
  return readPositiveInt(env, `AI_TIMEOUT_${operation.toUpperCase()}_MS`) ??
    readPositiveInt(env, "AI_TIMEOUT_MS") ??
    AI_TIMEOUT_DEFAULTS_MS[operation]
}

/** Overall generation budget from `AI_GENERATION_BUDGET_MS`. */
export function generationBudgetMs(env: NodeJS.ProcessEnv = process.env): number {
  return readPositiveInt(env, "AI_GENERATION_BUDGET_MS") ?? AI_GENERATION_BUDGET_DEFAULT_MS
}
