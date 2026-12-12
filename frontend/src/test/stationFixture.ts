import type { StationSearchResponse } from "@/features/stations/types"

// Synthetic data for tests only. Never used as a UI fallback.
export const stationResponse: StationSearchResponse = {
  count: 1,
  stations: [{
    id: 123,
    name: "Fixture charging station",
    latitude: 18.52,
    longitude: 73.85,
    address: "Fixture Road",
    city: "Pune",
    country: "India",
    operator_name: "Fixture operator",
    connectors: [{ type: "CCS", power_kw: 50 }, { type: null, power_kw: null }],
    number_of_charging_points: 2,
    provider_status: "Operational",
    distance_km: 1.25,
    data_source: "Open Charge Map",
    data_provider: "Fixture data provider",
    data_provider_license: "Fixture license",
  }],
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
}
