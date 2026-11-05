export type SessionStation = { station_name: string; external_station_id: number | null }

export function canRecordSessions() {
  return import.meta.env.DEV && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname)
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
    external_station_id: typeof id === "number" && Number.isInteger(id) && id > 0 && id <= 2147483647 ? id : null,
  }
}
