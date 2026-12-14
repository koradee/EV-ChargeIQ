/**
 * Same-origin JSON requests to the EV ChargeIQ API.
 *
 * - The browser sends the HttpOnly session cookie (credentials: "same-origin");
 *   JavaScript never reads or stores it.
 * - Every non-GET request carries the backend's CSRF header.
 * - Responses are never cached.
 * - Errors expose only the HTTP status, the backend's error code and
 *   Retry-After. Server messages and bodies are never surfaced or logged.
 */
export const CSRF_HEADER = "X-EVCIQ-CSRF"

export type ApiErrorKind = "network" | "http" | "malformed"

export class ApiError extends Error {
  readonly kind: ApiErrorKind
  /** HTTP status, or 0 when the server could not be reached. */
  readonly status: number
  /** The backend's `detail.code`, when it sent one. */
  readonly code: string | null
  /** Seconds from a Retry-After header, when supplied. */
  readonly retryAfterSeconds: number | null

  constructor(kind: ApiErrorKind, status = 0, code: string | null = null, retryAfterSeconds: number | null = null) {
    super(kind === "network" ? "Network request failed" : `Request failed (${status})`)
    this.name = "ApiError"
    this.kind = kind
    this.status = status
    this.code = code
    this.retryAfterSeconds = retryAfterSeconds
  }
}

type RequestOptions = {
  method?: "GET" | "POST" | "DELETE"
  body?: unknown
  signal?: AbortSignal
}

const MAX_RETRY_AFTER_SECONDS = 24 * 60 * 60

export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (!value) return null
  const trimmed = value.trim()
  let seconds: number
  if (/^\d+$/.test(trimmed)) seconds = Number(trimmed)
  else {
    const date = Date.parse(trimmed)
    if (!Number.isFinite(date)) return null
    seconds = Math.ceil((date - now) / 1000)
  }
  if (!Number.isFinite(seconds)) return null
  return Math.min(Math.max(seconds, 1), MAX_RETRY_AFTER_SECONDS)
}

async function errorCode(response: Response): Promise<string | null> {
  try {
    const data: unknown = await response.json()
    if (data && typeof data === "object" && "detail" in data) {
      const detail = data.detail
      if (detail && typeof detail === "object" && "code" in detail && typeof detail.code === "string" && /^[a-z_]{1,64}$/.test(detail.code)) {
        return detail.code
      }
    }
  } catch {
    // No JSON body: the status alone describes the error.
  }
  return null
}

export async function apiRequest(url: string, { method = "GET", body, signal }: RequestOptions = {}): Promise<unknown> {
  const headers: Record<string, string> = { Accept: "application/json" }
  if (body !== undefined) headers["Content-Type"] = "application/json"
  if (method !== "GET") headers[CSRF_HEADER] = "1"
  const init: RequestInit = { headers, signal, cache: "no-store", credentials: "same-origin" }
  if (method !== "GET") init.method = method
  if (body !== undefined) init.body = JSON.stringify(body)

  let response: Response
  try {
    response = await fetch(url, init)
  } catch (error) {
    if (signal?.aborted) throw error
    throw new ApiError("network")
  }
  if (!response.ok) {
    const code = await errorCode(response)
    if (signal?.aborted) throw signal.reason
    throw new ApiError("http", response.status, code, parseRetryAfter(response.headers.get("Retry-After")))
  }
  if (response.status === 204) return null
  try {
    return await response.json()
  } catch (error) {
    if (signal?.aborted) throw error
    throw new ApiError("malformed", response.status)
  }
}

export function describeRetryAfter(seconds: number | null): string {
  if (!seconds) return "later"
  if (seconds < 90) return `in about ${seconds} second${seconds === 1 ? "" : "s"}`
  const minutes = Math.ceil(seconds / 60)
  if (minutes < 90) return `in about ${minutes} minutes`
  return `in about ${Math.ceil(minutes / 60)} hours`
}
