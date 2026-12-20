const DEFAULT_PUBLIC_ORIGIN = "https://ujian-sekolah.naufaldi.com"

export function resolvePreviewOrigin(input: {
  publicOrigin?: string | undefined
  forwardedHost?: string | undefined
  host?: string | undefined
}): string {
  const configured = input.publicOrigin?.trim() ?? ""
  if (configured.length > 0) return configured.replace(/\/$/, "")
  return DEFAULT_PUBLIC_ORIGIN
}
