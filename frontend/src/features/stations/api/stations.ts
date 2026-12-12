import type { Station, StationSearch, StationSearchResponse } from "@/features/stations/types"

const invalidResponse = "The station service returned an unexpected response. Please try again."

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(invalidResponse)
  return value as Record<string, unknown>
}

function text(value: unknown): string | null {
  if (value == null) return null
  if (typeof value !== "string") throw new Error(invalidResponse)
  return value.trim() || null
}

function number(value: unknown, min = 0, max = Infinity): number | null {
  if (value == null) return null
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(invalidResponse)
  }
  return value
}

function station(value: unknown): Station {
  const item = object(value)
  if (!Number.isInteger(item.id) || Number(item.id) <= 0 || item.data_source !== "Open Charge Map") {
    throw new Error(invalidResponse)
  }
  if (item.connectors != null && !Array.isArray(item.connectors)) throw new Error(invalidResponse)
  const points = number(item.number_of_charging_points)
  if (points !== null && !Number.isInteger(points)) throw new Error(invalidResponse)
  return {
    id: Number(item.id),
    name: text(item.name),
    latitude: number(item.latitude, -90, 90),
    longitude: number(item.longitude, -180, 180),
    address: text(item.address),
    city: text(item.city),
    country: text(item.country),
    operator_name: text(item.operator_name),
    connectors: item.connectors == null ? null : item.connectors.map((value: unknown) => {
      const connector = object(value)
      return { type: text(connector.type), power_kw: number(connector.power_kw) }
    }),
    number_of_charging_points: points,
    provider_status: text(item.provider_status),
    distance_km: number(item.distance_km),
    data_source: "Open Charge Map",
    data_provider: text(item.data_provider),
    data_provider_license: text(item.data_provider_license),
  }
}

export async function searchStations(search: StationSearch, signal: AbortSignal): Promise<StationSearchResponse> {
  const params = new URLSearchParams({
    latitude: String(search.latitude),
    longitude: String(search.longitude),
    radius_km: String(search.radius_km),
    limit: String(search.limit),
  })
  let response: Response
  try {
    response = await fetch(`/api/stations?${params}`, { signal, headers: { Accept: "application/json" } })
  } catch (error) {
    if (signal.aborted) throw error
    throw new Error("Could not reach the station service. Check your connection and try again.", { cause: error })
  }
  if (!response.ok) {
    // Do not expose arbitrary response bodies (including proxy error pages).
    const messages: Record<number, string> = {
      422: "The search details were not accepted. Check your coordinates and radius.",
      429: "Too many searches. Please wait a moment before trying again.",
      502: "The station provider could not complete this search. Please try again later.",
      503: "Station search is temporarily unavailable. Please try again later.",
      504: "The station search timed out. Please try again.",
    }
    throw new Error(messages[response.status] ?? "Station search failed. Please try again.")
  }
  let payload: unknown
  try {
    payload = await response.json()
  } catch (error) {
    if (signal.aborted) throw error
    throw new Error(invalidResponse, { cause: error })
  }
  const result = object(payload)
  if (!Array.isArray(result.stations) || !Number.isInteger(result.count) || result.count !== result.stations.length || result.stations.length > search.limit) {
    throw new Error(invalidResponse)
  }
  return { stations: result.stations.map(station), count: Number(result.count) }
}
