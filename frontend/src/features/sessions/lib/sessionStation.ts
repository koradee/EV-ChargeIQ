import { accountFeaturesEnabled } from "@/lib/localDevelopment"

export type SessionStation = { station_name: string; external_station_id: number | null }

export function canRecordSessions() {
  return accountFeaturesEnabled()
}

function validId(id: unknown): number | null {
  return typeof id === "number" && Number.isInteger(id) && id > 0 && id <= 2147483647 ? id : null
}

// Router state is a convenience, never proof of a transaction or station identity.
export function readSessionStation(state: unknown): SessionStation | null {
  if (!state || typeof state !== "object" || !("sessionStation" in state)) return null
  const value = state.sessionStation
  if (!value || typeof value !== "object") return null
  const name = "station_name" in value ? value.station_name : null
  const id = "external_station_id" in value ? value.external_station_id : null
  return {
    station_name: typeof name === "string" && name.length <= 200 ? name : "",
    external_station_id: validId(id),
  }
}

/*
 * Pending station handoff: when "Record a charge here" leads through sign-in
 * or registration (whose verification link may open a new tab), the selected
 * station survives in localStorage for at most 30 minutes.
 *
 * Only the public station name, its public Open Charge Map ID and a timestamp
 * are stored: never credentials, tokens or charging records. The value is
 * validated on every read and removed once used, once expired, or on sign-out.
 */
export const PENDING_STATION_KEY = "evciq.pendingStation"
export const PENDING_STATION_MAX_AGE_MS = 30 * 60 * 1000
const CLOCK_SKEW_MS = 60 * 1000

function validName(name: unknown): name is string {
  // Reject blank names and control characters; the form re-validates anyway.
  // eslint-disable-next-line no-control-regex
  return typeof name === "string" && name.trim().length > 0 && name.length <= 200 && !/[\u0000-\u001f\u007f]/.test(name)
}

export function savePendingStation(station: SessionStation, now = Date.now()) {
  if (!validName(station.station_name)) return
  try {
    localStorage.setItem(PENDING_STATION_KEY, JSON.stringify({
      station_name: station.station_name, external_station_id: validId(station.external_station_id), saved_at: now,
    }))
  } catch {
    // Storage may be unavailable (private mode, quota). The in-tab router state still works.
  }
}

export function clearPendingStation() {
  try { localStorage.removeItem(PENDING_STATION_KEY) } catch { /* storage unavailable */ }
}

export function readPendingStation(now = Date.now()): SessionStation | null {
  let raw: string | null
  try { raw = localStorage.getItem(PENDING_STATION_KEY) } catch { return null }
  if (raw === null) return null
  try {
    const value: unknown = JSON.parse(raw)
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const keys = Object.keys(value).sort().join(",")
      const { station_name: name, external_station_id: id, saved_at: savedAt } = value as Record<string, unknown>
      const fresh = typeof savedAt === "number" && Number.isFinite(savedAt)
        && now - savedAt <= PENDING_STATION_MAX_AGE_MS && savedAt <= now + CLOCK_SKEW_MS
      if (keys === "external_station_id,saved_at,station_name" && fresh && validName(name) && (id === null || validId(id) !== null)) {
        return { station_name: name, external_station_id: validId(id) }
      }
    }
  } catch {
    // Fall through: unreadable data is discarded.
  }
  clearPendingStation()
  return null
}
