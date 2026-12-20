import type { WorkerBindings } from "./worker-env"
import { handleWorkerRequest, runWorkerJobs } from "./worker-runtime"

export type WorkerEnv = WorkerBindings

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname === "/api/health") {
      await env.DB.prepare("SELECT 1").first()
      return Response.json({
        status: "ok",
        service: "teacher-exam-api",
        timestamp: new Date().toISOString()
      })
    }
    if (url.pathname.startsWith("/api/")) {
      return handleWorkerRequest(request, env)
    }
    return Response.json({ error: "Not found" }, { status: 404 })
  },

  async scheduled(_controller: unknown, env: WorkerEnv): Promise<void> {
    await runWorkerJobs(env)
  }
}
