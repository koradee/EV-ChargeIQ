/**
 * Deterministic sorting of filtered stations. Returns a new array and never
 * mutates the input. Unknown values always sort after known ones, and ties
 * fall back to the provider's original order (nearest first), so the same
 * input always gives the same output.
 *
 * - distance: nearest reported distance first.
 * - power: highest provider-reported connection power first. While a
 *   connector or power filter is active, only the matching connections count,
 *   so a station is ranked by the connector the user is actually filtering for.
 *   Ties go to the nearer station.
 * - name: A–Z (case- and accent-insensitive, numbers in natural order);
 *   stations without a name last. Ties go to the nearer station.
 */
import type { Station } from "@/features/stations/types"
import {
  hasConnectionFilters, matchingConnections, maxReportedPower, stationConnections,
  type SortOrder, type StationFilters,
} from "./stationFilters"

export const SORT_OPTIONS: { value: SortOrder; label: string }[] = [
  { value: "distance", label: "Nearest first" },
  { value: "power", label: "Highest reported power" },
  { value: "name", label: "Name (A–Z)" },
]

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true })

/** Known values first (ascending or descending), unknown (null) last. */
function compareKnown(a: number | null, b: number | null, direction: 1 | -1): number {
  if (a === null || b === null) return Number(a === null) - Number(b === null)
  return (a - b) * direction
}

/** Power used for ranking: matching connections only while connection filters are active. */
export function rankingPower(station: Station, filters: StationFilters): number | null {
  return maxReportedPower(hasConnectionFilters(filters) ? matchingConnections(station, filters) : stationConnections(station))
}

export function sortStations(stations: readonly Station[], order: SortOrder, filters: StationFilters): Station[] {
  const decorated = stations.map((station, index) => ({
    station, index,
    distance: typeof station.distance_km === "number" && Number.isFinite(station.distance_km) ? station.distance_km : null,
    power: order === "power" ? rankingPower(station, filters) : null,
    name: station.name?.trim() || null,
  }))
  decorated.sort((a, b) => {
    let result = 0
    if (order === "power") result = compareKnown(a.power, b.power, -1)
    else if (order === "name") {
      result = a.name === null || b.name === null ? Number(a.name === null) - Number(b.name === null) : collator.compare(a.name, b.name)
    }
    return result || compareKnown(a.distance, b.distance, 1) || a.index - b.index
  })
  return decorated.map(item => item.station)
}
