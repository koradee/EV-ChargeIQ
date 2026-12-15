import { vi } from "vitest"

export type ApiCall = {
  method: string
  url: string
  path: string
  body: unknown
  headers: Record<string, string>
  credentials?: RequestCredentials
  cache?: RequestCache
  signal?: AbortSignal
}
type Route = (call: ApiCall) => Response | undefined | Promise<Response | undefined>

/**
 * Stub global fetch with a router. Unmatched requests fail the test loudly
 * via `unexpected`, instead of silently looking like network errors.
 */
export function stubApi(route: Route) {
  const calls: ApiCall[] = []
  const unexpected: string[] = []
  const fetcher = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input)
    const call: ApiCall = {
      method: init.method ?? "GET", url, path: url.split("?")[0],
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
      headers: { ...(init.headers as Record<string, string> | undefined) },
      credentials: init.credentials, cache: init.cache, signal: init.signal ?? undefined,
    }
    calls.push(call)
    const response = await route(call)
    if (!response) {
      unexpected.push(`${call.method} ${url}`)
      throw new TypeError("Unexpected request in test")
    }
    return response
  })
  vi.stubGlobal("fetch", fetcher)
  return { fetcher, calls, unexpected, of: (method: string, path: string) => calls.filter(c => c.method === method && c.path === path) }
}

export function json(body: unknown, status = 200, headers?: Record<string, string>) {
  return Response.json(body, { status, headers })
}

/** A backend error in its real shape: {"detail": {"code", "message"}}. */
export function apiError(status: number, code: string | null, headers?: Record<string, string>) {
  return Response.json({ detail: code ? { code, message: "Server-side message that must never be shown" } : "Server text" }, { status, headers })
}

export function noContent() {
  return new Response(null, { status: 204 })
}

/** A response the test resolves by hand, for in-flight and stale-response scenarios. */
export function deferred() {
  let resolve!: (response: Response) => void
  const promise = new Promise<Response>(done => { resolve = done })
  return { promise, resolve }
}
