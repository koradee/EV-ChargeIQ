export type SessionInput = {
  station_name: string
  charged_at: string
  energy_kwh: string
  duration_minutes: number
  total_cost_inr: string
  notes: string | null
  external_station_id: number | null
}
export type ChargingSession = SessionInput & { id: string; created_at: string; updated_at: string }
export type SessionPage = { sessions: ChargingSession[]; count: number; limit: number; offset: number }
export class SessionApiError extends Error {
  status: number
  constructor(message: string, status = 0) { super(message); this.status = status }
}
export const disabledMessage = "Charging sessions are available only in local development. The backend must explicitly enable its development-only session API. These unauthenticated records are shared, not private per-user history."

async function request(path: string, init: RequestInit): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(`/api/sessions${path}`, { ...init, cache: "no-store", headers: { Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}) } })
  } catch (error) {
    if (init.signal?.aborted) throw error
    throw new SessionApiError("Could not reach the session service. Check your connection. If saving, check the list before submitting again.")
  }
  if (!response.ok) {
    const messages: Record<number, string> = {
      403: disabledMessage,
      422: "The session details were not accepted. Check the date, numeric limits, and required fields.",
      404: "This session no longer exists. Refresh the list.",
    }
    throw new SessionApiError(messages[response.status] ?? "The session service is unavailable. Try again later; check the list before repeating a save.", response.status)
  }
  if (response.status === 204) return null
  try { return await response.json() } catch { throw new SessionApiError("The session service returned an unexpected response.") }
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
  return session(await request("", { method: "POST", body: JSON.stringify(input), signal }))
}
export async function deleteSession(id: string, signal: AbortSignal) {
  await request(`/${encodeURIComponent(id)}`, { method: "DELETE", signal })
}
