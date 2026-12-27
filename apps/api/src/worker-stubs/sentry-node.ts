const unavailable = "@sentry/node cannot run on Cloudflare Workers. Leave SENTRY_DSN unset on the Worker."

export function init(): never {
  throw new Error(unavailable)
}

export function captureMessage(): never {
  throw new Error(unavailable)
}
