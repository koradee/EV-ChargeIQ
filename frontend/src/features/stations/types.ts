// Matches backend/app/schemas/station.py. Unknown provider values stay null.
export interface Connector {
  type: string | null
  power_kw: number | null
}

export interface Station {
  id: number
  name: string | null
  latitude: number | null
  longitude: number | null
  address: string | null
  city: string | null
  country: string | null
  operator_name: string | null
  connectors: Connector[] | null
  number_of_charging_points: number | null
  provider_status: string | null
  distance_km: number | null
  data_source: "Open Charge Map"
  data_provider: string | null
  data_provider_license: string | null
}

export interface StationSearch {
  // Display context only; never sent to the station API.
  location_label?: string
  latitude: number
  longitude: number
  radius_km: number
  limit: number
}

export interface StationSearchResponse {
  stations: Station[]
  count: number
}

// A geocoded place chosen in place search (MapTiler), used as a search center.
export interface SearchLocation {
  id: string
  label: string
  latitude: number
  longitude: number
}
