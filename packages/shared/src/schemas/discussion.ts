import { Schema } from "effect"

export const DISCUSSION_MAX_CHARS = 100_000

export const DiscussionUrlParamsSchema = Schema.Struct({
  replace: Schema.optional(Schema.Literal("true"))
})
export type DiscussionUrlParams = typeof DiscussionUrlParamsSchema.Type

export const UpdateDiscussionInputSchema = Schema.Struct({
  discussionMd: Schema.Trim.pipe(Schema.minLength(1), Schema.maxLength(DISCUSSION_MAX_CHARS))
})
export type UpdateDiscussionInput = typeof UpdateDiscussionInputSchema.Type
