import { hasD1Binding, missingD1BindingMessage, type WorkerBindings } from "./worker-env"
import { handleWorkerRequest, runWorkerJobs } from "./worker-runtime"

export type WorkerEnv = WorkerBindings

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url)
    if (!url.pathname.startsWith("/api/")) {
      return Response.json({ error: "Not found" }, { status: 404 })
    }
    if (!hasD1Binding(env)) {
      return Response.json({ error: missingD1BindingMessage }, { status: 503 })
    }
    if (url.pathname === "/api/health") {
      await env.DB.prepare("SELECT 1").first()
      return Response.json({
        status: "ok",
        service: "teacher-exam-api",
        timestamp: new Date().toISOString()
      })
    }
    return handleWorkerRequest(request, env)
  },

  async scheduled(_controller: unknown, env: WorkerEnv): Promise<void> {
    if (!hasD1Binding(env)) {
      throw new Error(missingD1BindingMessage)
    }
    await runWorkerJobs(env)
  }
}
