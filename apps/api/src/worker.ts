type D1PreparedStatement = {
  first: <T = unknown>() => Promise<T | null>
}

type D1Database = {
  prepare: (query: string) => D1PreparedStatement
}

export type WorkerEnv = {
  readonly DB: D1Database
}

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

    return Response.json(
      {
        error: "Cloudflare Worker API adapter is not fully wired yet",
        hint: "Local Node API uses SQLite via DATABASE_URL. D1 is bound for deploy prep only."
      },
      { status: 501 }
    )
  }
}
