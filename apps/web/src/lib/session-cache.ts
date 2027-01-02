import { clearSessionCache, readCache, writeCache } from "./api/cache"
import { prefetchApi } from "./api/core"
import { curriculumApi } from "./api/curriculum"
import { authClient } from "./auth-client"

const SESSION_KEY = "session"
const SESSION_TTL_MS = 30_000

const fetchSession = () => authClient.getSession({ query: { disableCookieCache: true } })
type RouteSession = Awaited<ReturnType<typeof fetchSession>>

/** Reuses a completed teacher's session briefly between navigations; the API stays authoritative. */
export function getRouteSession(): Promise<RouteSession> {
  const hit = readCache<RouteSession>(SESSION_KEY)
  if (hit) return hit
  const pending = Promise.resolve(fetchSession())
  const handle = writeCache(SESSION_KEY, pending, SESSION_TTL_MS)
  pending.then((result) => {
    const user = result?.data?.user
    if (!user || user.profileCompleted === false) {
      handle.drop()
      return
    }
    const expiresAt = result?.data?.session?.expiresAt
    if (expiresAt) handle.expireAt(Math.min(Date.now() + SESSION_TTL_MS, new Date(expiresAt).getTime()))
  }, () => handle.drop())
  return pending
}

/** Checks the session for `pathname`, starting independent dashboard requests alongside a cold check. */
export async function getSessionForRoute(pathname: string): Promise<RouteSession> {
  const prefetching = pathname === "/dashboard" && readCache(SESSION_KEY) === undefined
  if (prefetching) {
    prefetchApi("/exams")
    curriculumApi.catalog().catch(() => undefined)
  }
  try {
    const session = await getRouteSession()
    const user = session?.data?.user
    if (prefetching && (!user || user.profileCompleted === false)) clearSessionCache()
    return session
  } catch (error) {
    if (prefetching) clearSessionCache()
    throw error
  }
}
