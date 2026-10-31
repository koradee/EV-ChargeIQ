import type { Station } from "@/types/station"

export default function StationMapPopup({ station, onClose }: { station: Station; onClose: () => void }) {
  return (
    <section aria-label="Selected station details" className="text-sm [overflow-wrap:anywhere]">
      <h3 className="pr-4 text-base font-semibold">{station.name || `Station #${station.id}`}</h3>
      <p className="mt-2 text-slate-300">{[station.address, station.city, station.country].filter(Boolean).join(", ") || "Address not provided"}</p>
      <p className="mt-2">Operator: {station.operator_name || "Not provided"}</p>
      <p className="mt-2">{station.connectors?.length ? station.connectors.map((connector) => `${connector.type || "Unknown connector"}${connector.power_kw != null ? ` (${connector.power_kw} kW)` : " (power not provided)"}`).join(", ") : "Connector details not provided"}</p>
      {station.distance_km != null && <p className="mt-2">{station.distance_km} km from search center; not road distance.</p>}
      <p className="mt-2 text-xs text-slate-400">Source: {station.data_source}{station.data_provider ? ` / ${station.data_provider}` : ""}</p>
      <button type="button" onClick={onClose} className="mt-3 min-h-11 rounded-lg px-2 font-medium text-teal-300">Close station details</button>
    </section>
  )
}
