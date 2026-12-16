import type { Station } from "@/features/stations/types"

// Synthetic stations for filter/sort tests. Connection titles, power values and
// statuses mirror shapes seen in real Open Charge Map results (Pune, Mumbai,
// Bengaluru), including a trailing space and the literal "Unknown" type.
function station(id: number, fields: Partial<Station>): Station {
  return {
    id, name: `Station ${id}`, latitude: 18.5 + id / 100, longitude: 73.8 + id / 100,
    address: `${id} Charging Road`, city: "Pune", country: "India", operator_name: null,
    connectors: null, number_of_charging_points: null, provider_status: "Operational", distance_km: id,
    data_source: "Open Charge Map", data_provider: null, data_provider_license: null, ...fields,
  }
}

export const filterStations: Station[] = [
  // CCS2 fast + Type 2 slow on different connections
  station(1, { name: "Alpha Fast Hub", distance_km: 1.2, operator_name: "Alpha Energy",
    connectors: [{ type: "CCS (Type 2)", power_kw: 60 }, { type: "Type 2 (Tethered Connector) ", power_kw: 7.4 }] }),
  station(2, { name: "bravo Mall", distance_km: 0.8, connectors: [{ type: "Type 2 (Tethered Connector) ", power_kw: 22 }] }),
  // CHAdeMO with no power + CCS2 30 kW; reported not operational
  station(3, { name: "Charlie Depot", distance_km: 3.5, provider_status: "Not Operational",
    connectors: [{ type: "CHAdeMO", power_kw: null }, { type: "CCS (Type 2)", power_kw: 30 }] }),
  // Unknown type with a power value; no status; no distance
  station(4, { name: "Delta Point", distance_km: null, provider_status: null, connectors: [{ type: "Unknown", power_kw: 120 }] }),
  station(5, { name: "Echo Plaza", distance_km: 2, provider_status: "Partly Operational (Mixed)",
    connectors: [{ type: "IEC 60309 3-pin", power_kw: 3.3 }] }),
  // No name, no connectors, no coordinates, temporarily unavailable
  station(6, { name: null, distance_km: 5, latitude: null, longitude: null, provider_status: "Temporarily Unavailable", connectors: null }),
  station(7, { name: "Foxtrot Highway", distance_km: 4.1, connectors: [{ type: "CCS (Type 2)", power_kw: 150 }] }),
]
