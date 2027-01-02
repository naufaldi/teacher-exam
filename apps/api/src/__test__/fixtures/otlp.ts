type OtlpValue = { stringValue?: string; intValue?: string | number; doubleValue?: number; boolValue?: boolean }

export interface ExportedSpan {
  readonly name: string
  readonly traceId: string
  readonly spanId: string
  readonly parentSpanId?: string
  readonly error: boolean
  readonly attrs: Record<string, unknown>
}

/** Flattens an OTLP/JSON trace payload for assertions. */
export function decodeOtlp(body: string): Array<ExportedSpan> {
  const payload = JSON.parse(body)
  return payload.resourceSpans.flatMap((resource: any) =>
    resource.scopeSpans.flatMap((scope: any) =>
      scope.spans.map((span: any) => ({
        name: span.name,
        traceId: span.traceId,
        spanId: span.spanId,
        parentSpanId: span.parentSpanId,
        error: span.status?.code === 2,
        attrs: Object.fromEntries(
          span.attributes.map(({ key, value }: { key: string; value: OtlpValue }) => [
            key.replace(/^langfuse\.(trace|observation)\.metadata\./, ""),
            value.intValue !== undefined ? Number(value.intValue) : Object.values(value)[0]
          ])
        )
      }))
    )
  )
}

export function openAiReply(text: string, status = "completed"): Response {
  return Response.json({
    status,
    output: [{ type: "message", content: [{ type: "output_text", text }] }],
    usage: {
      input_tokens: 1000,
      input_tokens_details: { cached_tokens: 400 },
      output_tokens: 500,
      output_tokens_details: { reasoning_tokens: 200 },
      total_tokens: 1500
    }
  })
}
