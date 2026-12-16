import { MapPin, PlugZap } from "lucide-react"
import { Link } from "react-router"
import type { Station } from "@/features/stations/types"
import { Button } from "@/components/ui/button"
import { hasMapCoordinates } from "./mapGeometry"
import { canRecordSessions, savePendingStation } from "@/features/sessions/lib/sessionStation"
import {
  classifyStatus, connectorKey, groupConnectors, hasConnectionFilters, matchingConnections, maxReportedPower, stationConnections,
  type ConnectorGroup, type StationFilters,
} from "@/features/stations/lib/stationFilters"

const STATUS_STYLES = {
  operational: "border-teal-300/30 bg-teal-300/10 text-teal-100",
  non_operational: "border-amber-300/30 bg-amber-300/10 text-amber-100",
  unknown: "border-slate-600 bg-slate-800/60 text-slate-300",
} as const
const STATUS_DOTS = { operational: "bg-teal-300", non_operational: "bg-amber-300", unknown: "bg-slate-400" } as const

function formatKm(value: number) {
  return `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })} km`
}

/** One connection: the provider's value as reported. Several: "up to" the highest known value. */
function groupPower(group: ConnectorGroup) {
  const [first] = group.rawPowers
  if (group.rawPowers.every(power => power === first)) return first != null ? `${first} kW` : "Power not provided"
  return group.maxPower != null ? `up to ${group.maxPower} kW` : "Power not provided"
}

type Props = {
  station: Station
  selected?: boolean
  onSelect?: () => void
  /** The number shown on this station's map marker, when it has one. */
  markerNumber?: number
  /** Active filters, used only to highlight the connectors that matched. */
  filters?: StationFilters
}

export default function StationCard({ station, selected = false, onSelect, markerNumber, filters }: Props) {
  const name = station.name || `Station #${station.id}`
  const address = [station.address, station.city, station.country].filter(Boolean).join(", ")
  const status = classifyStatus(station.provider_status)
  const maxPower = maxReportedPower(stationConnections(station))
  const groups = groupConnectors(station)
  const matchingKeys = filters && hasConnectionFilters(filters) ? new Set(matchingConnections(station, filters).map(connectorKey)) : null
  return (
    <article aria-labelledby={`station-${station.id}`} aria-current={selected ? "true" : undefined} className={`flex min-w-0 flex-col rounded-2xl border bg-slate-900/60 p-5 [overflow-wrap:anywhere] transition-colors motion-reduce:transition-none sm:p-6 ${selected ? "border-teal-300 ring-1 ring-teal-300" : "border-white/10 hover:border-white/20"}`}>
      <div className="flex items-start gap-3">
        {markerNumber != null
          ? <span title={`Map marker ${markerNumber}`} className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-teal-300 text-sm font-bold text-slate-950"><span aria-hidden="true">{markerNumber}</span><span className="sr-only">Map marker {markerNumber}</span></span>
          : <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-teal-400/10 text-teal-300"><MapPin aria-hidden="true" className="size-5" /></span>}
        <div className="min-w-0 flex-1">
          <h3 id={`station-${station.id}`} className="text-lg font-semibold leading-snug">{name}</h3>
          <p className="mt-1 text-sm leading-relaxed text-slate-400">{address || "Address not provided"}</p>
        </div>
      </div>
      <p className={`mt-4 inline-flex w-fit items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${STATUS_STYLES[status.group]}`}>
        <span aria-hidden="true" className={`size-2 rounded-full ${STATUS_DOTS[status.group]}`} />{status.label}
      </p>
      <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 text-sm">
        <div><dt className="text-slate-400">From search center</dt><dd className="mt-1 font-medium text-slate-100">{station.distance_km != null ? formatKm(station.distance_km) : "Not provided"}</dd></div>
        <div><dt className="text-slate-400">Max reported power</dt><dd className="mt-1 font-medium text-teal-200">{maxPower != null ? `${maxPower} kW` : "Not provided"}</dd></div>
        <div><dt className="text-slate-400">Operator</dt><dd className="mt-1 text-slate-200">{station.operator_name || "Not provided"}</dd></div>
        <div><dt className="text-slate-400">Charging points</dt><dd className="mt-1 text-slate-200">{station.number_of_charging_points ?? "Not provided"}</dd></div>
      </dl>
      <div className="mt-5 border-t border-white/10 pt-4">
        <h4 className="flex items-center gap-2 text-sm font-medium"><PlugZap aria-hidden="true" className="size-4 text-teal-300" />Connectors</h4>
        {groups.length ? (
          <ul className="mt-3 flex flex-wrap gap-2">
            {groups.map(group => {
              const matched = matchingKeys?.has(group.key) ?? false
              return (
                <li key={group.key} className={`rounded-lg border px-3 py-2 text-xs leading-relaxed ${matched ? "border-teal-300/60 bg-teal-300/10 text-teal-50" : "border-slate-700 text-slate-300"}`}>
                  <span>{group.label} · {groupPower(group)}</span>
                  {group.count > 1 && <><span aria-hidden="true" className="ml-1 text-slate-400">×{group.count}</span><span className="sr-only">, {group.count} connectors</span></>}
                  {matched && <span className="sr-only"> (matches your filters)</span>}
                </li>
              )
            })}
          </ul>
        ) : <p className="mt-3 text-sm text-slate-400">Connector details not provided</p>}
      </div>
      <div className="mt-auto pt-5 text-xs leading-relaxed text-slate-400">
        {onSelect && (hasMapCoordinates(station) ? <Button type="button" onClick={onSelect} aria-pressed={selected} aria-label={`Show ${name} on map`} className="mb-4 min-h-11 bg-teal-300 px-4 text-slate-950 hover:bg-teal-200">{selected ? "Selected on map" : "Show on map"}</Button> : <p className="mb-4">Map location not available</p>)}
        {canRecordSessions() && <div className="mb-4"><Link to="/sessions" state={{ sessionStation: { station_name: station.name, external_station_id: station.id } }} onClick={() => savePendingStation({ station_name: station.name ?? "", external_station_id: station.id })} className="inline-flex min-h-11 items-center justify-center rounded-lg border border-teal-300/30 px-4 py-2 text-sm font-medium text-teal-200 hover:bg-teal-300/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-300">Record a charge here</Link><p className="mt-2">For completed charges only · Sign-in required</p></div>}
        <p>Source: {station.data_source}{station.data_provider ? ` · ${station.data_provider}` : ""}</p>
        {station.data_provider_license && <details className="mt-2"><summary className="cursor-pointer rounded text-slate-300 focus-visible:outline-2 focus-visible:outline-teal-300">Data license</summary><p className="mt-2 whitespace-pre-wrap">{station.data_provider_license}</p></details>}
      </div>
    </article>
  )
}
