import type { ChargingSession, SessionInput, SessionPage } from "@/features/sessions/types"
import { ApiError, apiRequest } from "@/lib/http"

/**
 * Charging-session client. Requests are same-origin with the browser's
 * HttpOnly session cookie; POST and DELETE carry the CSRF header (see
 * @/lib/http). The backend returns only the signed-in user's records.
 */
export class SessionApiError extends Error {
  status: number
  code: string | null
  constructor(message: string, status = 0, code: string | null = null) { super(message); this.status = status; this.code = code }
}
export const disabledMessage = "The charging journal is turned off on this backend. It works only in local development, with the backend's development session and authentication APIs enabled."
export const expiredMessage = "Your sign-in has ended. Sign in again to continue."
export const csrfMessage = "This request was blocked by cross-site protection. Open the app at its configured local address (http://localhost:5173 by default) and try again."

/** True when the journal cannot be used at all with this backend configuration. */
export function isJournalDisabled(error: unknown) {
  return error instanceof SessionApiError && error.status === 403 && error.code !== "csrf_rejected"
}

async function request(path: string, init: { method?: "POST" | "DELETE"; body?: unknown; signal: AbortSignal }): Promise<unknown> {
  try {
    return await apiRequest(`/api/sessions${path}`, init)
  } catch (error) {
    if (init.signal.aborted || !(error instanceof ApiError)) throw error
    if (error.kind === "network") throw new SessionApiError("Could not reach the session service. Check your connection. If saving, check the list before submitting again.")
    if (error.kind === "malformed") throw new SessionApiError("The session service returned an unexpected response.", error.status)
    const { status, code } = error
    const message =
      status === 401 ? expiredMessage
        : status === 403 && code === "csrf_rejected" ? csrfMessage
          : status === 403 ? disabledMessage
            : status === 422 ? "The session details were not accepted. Check the date, numeric limits, and required fields."
              : status === 404 ? "This session no longer exists. Refresh the list."
                : "The session service is unavailable. Try again later; check the list before repeating a save."
    throw new SessionApiError(message, status, code)
  }
}
function session(value: unknown): ChargingSession {
  const item = value as ChargingSession | null
  if (!item || typeof item.id !== "string" || typeof item.station_name !== "string" || !item.station_name.trim() || item.station_name.length > 200 ||
    ![item.charged_at, item.created_at, item.updated_at].every(value => typeof value === "string" && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value))) ||
    typeof item.energy_kwh !== "string" || !/^\d{1,9}(\.\d{1,3})?$/.test(item.energy_kwh) || Number(item.energy_kwh) <= 0 ||
    typeof item.total_cost_inr !== "string" || !/^\d{1,10}(\.\d{1,2})?$/.test(item.total_cost_inr) ||
    !Number.isInteger(item.duration_minutes) || item.duration_minutes <= 0 || item.duration_minutes > 2147483647 ||
    !(item.notes == null || (typeof item.notes === "string" && item.notes.length <= 2000)) ||
    !(item.external_station_id == null || (Number.isInteger(item.external_station_id) && item.external_station_id > 0 && item.external_station_id <= 2147483647))) {
    throw new SessionApiError("The session service returned an unexpected response.")
  }
  return item
}
export async function listSessions(offset: number, signal: AbortSignal): Promise<SessionPage> {
  const data = await request(`?limit=10&offset=${offset}`, { signal }) as SessionPage | null
  if (!data || !Array.isArray(data.sessions) || data.count !== data.sessions.length || data.limit !== 10 || data.offset !== offset || data.count > 10) throw new SessionApiError("The session service returned an unexpected response.")
  return { ...data, sessions: data.sessions.map(session) }
}
export async function createSession(input: SessionInput, signal: AbortSignal) {
  return session(await request("", { method: "POST", body: input, signal }))
}
export async function deleteSession(id: string, signal: AbortSignal) {
  await request(`/${encodeURIComponent(id)}`, { method: "DELETE", signal })
}
