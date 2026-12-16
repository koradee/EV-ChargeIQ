/**
 * Filtering for the stations already returned by a search. Pure functions:
 * no network requests, no mutation of the API response.
 *
 * Matching rules:
 * - Connector types (multi-select) use OR: a station matches if it has ANY
 *   selected type. No selection means every type.
 * - Connector type and power must be satisfied by the SAME connection, never
 *   the type of one connection and the power of another.
 * - A station with no connector list is treated as one connection with an
 *   unknown type and unknown power.
 * - Power is the provider-reported maximum of a connection. Only finite values
 *   above 0 count as known; unknown power never matches a power range (it is
 *   not treated as 0 kW).
 * - Status is the provider's reported operational status, not real-time
 *   availability or occupancy.
 */
import type { Connector, Station } from "@/features/stations/types"

export const UNKNOWN_CONNECTOR = "unknown"

export type PowerFilter = "all" | "up_to_22" | "above_22" | "50_plus" | "100_plus"
export type StatusFilter = "all" | "operational" | "non_operational" | "unknown"
export type SortOrder = "distance" | "power" | "name"
export type StatusGroup = Exclude<StatusFilter, "all">

export interface StationFilters {
  /** Normalized connector labels, or UNKNOWN_CONNECTOR. Empty = all types. */
  connectors: string[]
  power: PowerFilter
  status: StatusFilter
}

export const DEFAULT_FILTERS: StationFilters = { connectors: [], power: "all", status: "all" }

export const POWER_OPTIONS: { value: PowerFilter; label: string }[] = [
  { value: "all", label: "Any power" },
  { value: "up_to_22", label: "Up to 22 kW" },
  { value: "above_22", label: "Above 22 kW" },
  { value: "50_plus", label: "50 kW and above" },
  { value: "100_plus", label: "100 kW and above" },
]

export const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "Any status" },
  { value: "operational", label: "Reported operational" },
  { value: "unknown", label: "Status unknown" },
  { value: "non_operational", label: "Reported non-operational" },
]

/**
 * Group Open Charge Map connection titles into familiar names, e.g.
 * "CCS (Type 2)" → "CCS2" and "Type 2 (Tethered Connector)" → "Type 2".
 * Unrecognized titles are kept as the provider wrote them (trimmed).
 * Missing or "Unknown" titles return null.
 */
export function connectorLabel(type: string | null | undefined): string | null {
  const title = type?.trim().replace(/\s+/g, " ") ?? ""
  if (!title || /^unknown$/i.test(title)) return null
  const lower = title.toLowerCase()
  if (lower.includes("ccs") || lower.includes("combo")) {
    if (/type ?2|mennekes/.test(lower)) return "CCS2"
    if (/type ?1|j1772/.test(lower)) return "CCS1"
    return "CCS"
  }
  if (lower.includes("chademo")) return "CHAdeMO"
  if (lower.includes("bharat") || /\b(ac|dc)-?001\b/.test(lower)) return /\bac-?001\b|\bac\b/.test(lower) ? "Bharat AC-001" : "Bharat DC-001"
  if (/\bgb\s?[-/]?\s?t\b/.test(lower)) return /\bac\b/.test(lower) ? "GB/T AC" : "GB/T DC"
  if (/^type 2\b/.test(lower) || lower.includes("mennekes")) return "Type 2"
  if (/^type 1\b/.test(lower) || lower.includes("j1772")) return "Type 1 (J1772)"
  if (lower.includes("tesla") || lower.includes("nacs")) return "Tesla / NACS"
  if (lower.includes("iec 60309")) return "IEC 60309"
  return title
}

export function connectorKey(connector: Connector): string {
  return connectorLabel(connector.type) ?? UNKNOWN_CONNECTOR
}

export function displayConnectorLabel(key: string): string {
  return key === UNKNOWN_CONNECTOR ? "Type not reported" : key
}

/** Provider power in kW when it is a usable rating; otherwise null (unknown). */
export function knownPower(power: number | null | undefined): number | null {
  return typeof power === "number" && Number.isFinite(power) && power > 0 ? power : null
}

const UNKNOWN_CONNECTION: Connector = { type: null, power_kw: null }

export function stationConnections(station: Station): Connector[] {
  return station.connectors?.length ? station.connectors : [UNKNOWN_CONNECTION]
}

function matchesPower(power: number | null, filter: PowerFilter): boolean {
  if (filter === "all") return true
  if (power === null) return false
  switch (filter) {
    case "up_to_22": return power <= 22
    case "above_22": return power > 22
    case "50_plus": return power >= 50
    case "100_plus": return power >= 100
  }
}

/** True when a connector or power filter narrows which connections count. */
export function hasConnectionFilters(filters: StationFilters): boolean {
  return filters.connectors.length > 0 || filters.power !== "all"
}

/** Connections that satisfy the connector AND power filters together. */
export function matchingConnections(station: Station, filters: StationFilters): Connector[] {
  return stationConnections(station).filter(connection =>
    (filters.connectors.length === 0 || filters.connectors.includes(connectorKey(connection)))
    && matchesPower(knownPower(connection.power_kw), filters.power))
}

const NON_OPERATIONAL = /not operational|non-operational|unavailable|removed|decommission|duplicate|planned|future/
const OPERATIONAL = /operational|available|in use/

/**
 * Classify the provider's status wording. Checked in this order so that
 * "Not Operational" and "Temporarily Unavailable" are never read as
 * operational. Even "Currently Available" is only shown as reported
 * operational: this app never claims a charger is free.
 */
export function classifyStatus(status: string | null | undefined): { group: StatusGroup; label: string } {
  const lower = status?.trim().toLowerCase() ?? ""
  if (!lower || lower === "unknown") return { group: "unknown", label: "Status unknown" }
  if (NON_OPERATIONAL.test(lower)) return { group: "non_operational", label: "Reported non-operational" }
  if (lower.includes("partly operational")) return { group: "operational", label: "Reported partly operational" }
  if (OPERATIONAL.test(lower)) return { group: "operational", label: "Reported operational" }
  return { group: "unknown", label: "Status unknown" }
}

export function matchesFilters(station: Station, filters: StationFilters): boolean {
  if (filters.status !== "all" && classifyStatus(station.provider_status).group !== filters.status) return false
  return matchingConnections(station, filters).length > 0
}

export function filterStations(stations: readonly Station[], filters: StationFilters): Station[] {
  return stations.filter(station => matchesFilters(station, filters))
}

export interface ConnectorOption { key: string; label: string; count: number }

/**
 * Connector types present in the returned stations, with how many stations
 * have each. Selected keys absent from these results stay listed (count 0) so
 * they can be deselected. Most common first; "Type not reported" last.
 */
export function connectorOptions(stations: readonly Station[], selected: readonly string[] = []): ConnectorOption[] {
  const counts = new Map<string, number>()
  for (const station of stations) {
    for (const key of new Set(stationConnections(station).map(connectorKey))) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  for (const key of selected) if (!counts.has(key)) counts.set(key, 0)
  return [...counts]
    .map(([key, count]) => ({ key, label: displayConnectorLabel(key), count }))
    .sort((a, b) => Number(a.key === UNKNOWN_CONNECTOR) - Number(b.key === UNKNOWN_CONNECTOR)
      || b.count - a.count || a.label.localeCompare(b.label))
}

export function activeFilterCount(filters: StationFilters): number {
  return filters.connectors.length + Number(filters.power !== "all") + Number(filters.status !== "all")
}

/** Highest known power across the station's connections (null if none). */
export function maxReportedPower(connections: readonly Connector[]): number | null {
  let best: number | null = null
  for (const connection of connections) {
    const power = knownPower(connection.power_kw)
    if (power !== null && (best === null || power > best)) best = power
  }
  return best
}

export interface ConnectorGroup { key: string; label: string; count: number; maxPower: number | null; rawPowers: (number | null)[] }

/** Collapse a station's connections by normalized type for compact display. */
export function groupConnectors(station: Station): ConnectorGroup[] {
  const groups = new Map<string, ConnectorGroup>()
  for (const connection of station.connectors ?? []) {
    const key = connectorKey(connection)
    const group = groups.get(key) ?? { key, label: displayConnectorLabel(key), count: 0, maxPower: null, rawPowers: [] }
    group.count += 1
    group.rawPowers.push(connection.power_kw)
    const power = knownPower(connection.power_kw)
    if (power !== null && (group.maxPower === null || power > group.maxPower)) group.maxPower = power
    groups.set(key, group)
  }
  return [...groups.values()]
}
