import type { Auth } from "better-auth"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { logError } from "../../lib/server-log"
import { nodeRequestToWebRequest, writeWebResponse } from "./node-http"
import { nodePdfUploads } from "./pdf-upload-route"
import { routeApiRequest } from "./route-request"

export type BridgeServer = {
  readonly server: ReturnType<typeof createServer>
  readonly dispose: () => Promise<void>
}

export function createBridgeServer(opts: {
  port: number
  authHandler: Auth["handler"]
  httpApiHandler: (request: Request) => Promise<Response>
  disposeHttpApi: () => Promise<void>
  onListen?: () => void
}): BridgeServer {
  const server = createServer(async (req, res) => {
    try {
      await handleRequest(req, res, opts)
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "application/json" })
        res.end(JSON.stringify({ error: "Internal server error", code: "INTERNAL_ERROR" }))
      }
      logError("bridge.unhandled_request", {
        method: req.method ?? "UNKNOWN",
        url: req.url ?? "UNKNOWN",
        cause: err instanceof Error ? err.message : String(err)
      })
    }
  })

  server.listen(opts.port, opts.onListen)

  return {
    server,
    dispose: opts.disposeHttpApi
  }
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  opts: {
    authHandler: Auth["handler"]
    httpApiHandler: (request: Request) => Promise<Response>
  }
): Promise<void> {
  const pathname = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`).pathname

  if (pathname.startsWith("/api/")) {
    const response = await routeApiRequest(await nodeRequestToWebRequest(req), {
      auth: (request) => opts.authHandler(request),
      pdfUploads: nodePdfUploads,
      api: opts.httpApiHandler
    })
    await writeWebResponse(res, response)
    return
  }

  res.writeHead(404, { "Content-Type": "application/json" })
  res.end(JSON.stringify({ error: "Not found" }))
}
