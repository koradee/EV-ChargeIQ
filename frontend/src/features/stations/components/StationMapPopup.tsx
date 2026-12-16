import type { Station } from "@/features/stations/types"
import { X } from "lucide-react"
import { classifyStatus } from "@/features/stations/lib/stationFilters"

export default function StationMapPopup({ station, onClose }: { station: Station; onClose: () => void }) {
  return (
    <section aria-label="Selected station details" className="relative text-sm [overflow-wrap:anywhere]">
      <button type="button" aria-label="Close station details" onClick={onClose} className="absolute -top-2 -right-2 flex size-11 items-center justify-center rounded-lg text-teal-300 hover:bg-white/10"><X aria-hidden="true" className="size-5" /></button>
      <h3 className="pr-10 text-base font-semibold">{station.name || `Station #${station.id}`}</h3>
      <p className="mt-2 text-slate-300">{[station.address, station.city, station.country].filter(Boolean).join(", ") || "Address not provided"}</p>
      <p className="mt-2">Operator: {station.operator_name || "Not provided"}</p>
      <p className="mt-2">{classifyStatus(station.provider_status).label}</p>
      <p className="mt-2">{station.connectors?.length ? station.connectors.map((connector) => `${connector.type || "Unknown connector"}${connector.power_kw != null ? ` (${connector.power_kw} kW)` : " (power not provided)"}`).join(", ") : "Connector details not provided"}</p>
      {station.distance_km != null && <p className="mt-2">{station.distance_km.toLocaleString(undefined, { maximumFractionDigits: 2 })} km from search center; not road distance.</p>}
      <p className="mt-2 text-xs text-slate-400">Source: {station.data_source}{station.data_provider ? ` / ${station.data_provider}` : ""}</p>
    </section>
  )
}
