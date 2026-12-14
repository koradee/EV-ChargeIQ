import { MapPin, PlugZap } from "lucide-react"
import { Link } from "react-router"
import type { Station } from "@/features/stations/types"
import { Button } from "@/components/ui/button"
import { hasMapCoordinates } from "./mapGeometry"
import { canRecordSessions, savePendingStation } from "@/features/sessions/lib/sessionStation"

export default function StationCard({ station, selected = false, onSelect }: { station: Station; selected?: boolean; onSelect?: () => void }) {
  const address = [station.address, station.city, station.country].filter(Boolean).join(", ")
  return (
    <article aria-labelledby={`station-${station.id}`} aria-current={selected ? "true" : undefined} className={`flex min-w-0 flex-col rounded-2xl border bg-slate-900/60 p-5 [overflow-wrap:anywhere] sm:p-6 ${selected ? "border-teal-300 ring-1 ring-teal-300" : "border-white/10"}`}>
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-teal-400/10 text-teal-300"><MapPin aria-hidden="true" className="size-5" /></span>
        <div className="min-w-0">
          <h3 id={`station-${station.id}`} className="text-lg font-semibold">{station.name || `Station #${station.id}`}</h3>
          <p className="mt-1 text-sm leading-relaxed text-slate-400">{address || "Address not provided"}</p>
        </div>
      </div>
      <dl className="mt-6 grid grid-cols-2 gap-x-4 gap-y-5 text-sm">
        <div><dt className="text-slate-400">Operator</dt><dd className="mt-1 text-slate-200">{station.operator_name || "Not provided"}</dd></div>
        <div><dt className="text-slate-400">From search center</dt><dd className="mt-1 text-slate-200">{station.distance_km != null ? `${station.distance_km.toLocaleString(undefined, { maximumFractionDigits: 2 })} km` : "Not provided"}</dd></div>
        <div><dt className="text-slate-400">Charging points</dt><dd className="mt-1 text-slate-200">{station.number_of_charging_points ?? "Not provided"}</dd></div>
        <div><dt className="text-slate-400">Provider-reported status</dt><dd className="mt-1 text-slate-200">{station.provider_status || "Not provided"}</dd></div>
      </dl>
      <div className="mt-6 border-t border-white/10 pt-5">
        <h4 className="flex items-center gap-2 text-sm font-medium"><PlugZap aria-hidden="true" className="size-4 text-teal-300" />Connectors</h4>
        {station.connectors?.length ? (
          <ul className="mt-3 flex flex-wrap gap-2">
            {station.connectors.map((connector, index) => <li key={index} className="rounded-lg border border-slate-700 px-3 py-2 text-xs leading-relaxed text-slate-300">{connector.type || "Type not provided"} · {connector.power_kw != null ? `${connector.power_kw} kW` : "Power not provided"}</li>)}
          </ul>
        ) : <p className="mt-3 text-sm text-slate-400">Connector details not provided</p>}
      </div>
      <div className="mt-auto pt-6 text-xs leading-relaxed text-slate-400">
        {onSelect && (hasMapCoordinates(station) ? <Button type="button" onClick={onSelect} aria-pressed={selected} aria-label={`Show ${station.name || `Station #${station.id}`} on map`} className="mb-4 min-h-11 bg-teal-300 px-4 text-slate-950 hover:bg-teal-200">{selected ? "Selected on map" : "Show on map"}</Button> : <p className="mb-4">Map location not available</p>)}
        {canRecordSessions() && <div className="mb-4"><Link to="/sessions" state={{ sessionStation: { station_name: station.name, external_station_id: station.id } }} onClick={() => savePendingStation({ station_name: station.name ?? "", external_station_id: station.id })} className="inline-flex min-h-11 items-center justify-center rounded-lg border border-teal-300/30 px-4 py-2 text-sm font-medium text-teal-200 hover:bg-teal-300/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-300">Record a charge here</Link><p className="mt-2">For completed charges only · Sign-in and local development required</p></div>}
        <p>Source: {station.data_source}{station.data_provider ? ` · ${station.data_provider}` : ""}</p>
        {station.data_provider_license && <details className="mt-2"><summary className="cursor-pointer rounded text-slate-300 focus-visible:outline-2 focus-visible:outline-teal-300">Data license</summary><p className="mt-2 whitespace-pre-wrap">{station.data_provider_license}</p></details>}
      </div>
    </article>
  )
}
