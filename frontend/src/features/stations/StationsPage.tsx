import { useState } from "react"
import { Info, MapPin, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import StationResults from "@/features/stations/components/StationResults"
import StationSearchForm from "@/features/stations/components/StationSearchForm"
import { useStationSearch } from "@/features/stations/hooks/useStationSearch"

export default function StationsPage() {
  const { state, data, search, cancel } = useStationSearch()
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [view, setView] = useState<"list" | "map">("list")

  function selectStation(id: number | null) {
    setSelectedId(id)
    if (id !== null) setView("map")
  }
  return (
    <section aria-labelledby="stations-heading">
      <p className="text-xs font-semibold tracking-[0.2em] text-teal-300">STATION EXPLORER</p>
      <h1 id="stations-heading" className="mt-4 text-3xl font-semibold tracking-tight sm:text-5xl">Find your next charging stop.</h1>
      <p className="mt-5 max-w-2xl text-lg leading-relaxed text-slate-400">Explore charging stations around a location you choose, with connector details and data from Open Charge Map.</p>
      <StationSearchForm loading={state.status === "loading"} onSearch={(query) => { setSelectedId(null); void search(query) }} onCancel={cancel} />
      <p className="mt-5 flex items-start gap-2 text-sm leading-relaxed text-slate-400"><Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-teal-300" />Provider-reported status does not establish real-time charger availability. Details may be incomplete or out of date.</p>
      <div role="status" aria-live="polite" aria-atomic="true" className="mt-10">
        {state.status === "loading" && <p className="text-slate-300">Searching for stations…</p>}
        {state.status === "success" && data && <><h2 className="text-xl font-semibold">{data.result.count} {data.result.count === 1 ? "station" : "stations"} found</h2><p className="mt-2 text-sm text-slate-400">Within {data.query.radius_km} km of {data.query.location_label ? `${data.query.location_label} (${data.query.latitude}, ${data.query.longitude})` : `${data.query.latitude}, ${data.query.longitude}`} · Showing up to {data.query.limit} results</p></>}
      </div>
      {state.status === "idle" && <div className="rounded-2xl border border-dashed border-slate-700 px-6 py-12 text-center"><MapPin aria-hidden="true" className="mx-auto size-8 text-teal-300" /><h2 className="mt-4 text-lg font-semibold">Where would you like to charge?</h2><p className="mt-2 text-sm text-slate-400">Find and select a place above, then select Search stations. You can also enter coordinates in Advanced Search.</p></div>}
      {state.status === "error" && <div className="rounded-2xl border border-rose-400/25 bg-rose-400/5 p-6"><div role="alert"><h2 className="font-semibold">We couldn’t load stations</h2><p className="mt-2 text-sm text-slate-300">{state.message}</p></div><Button type="button" onClick={() => search(state.query)} className="mt-5 min-h-11 bg-teal-300 px-4 text-slate-950 hover:bg-teal-200"><RotateCcw aria-hidden="true" className="size-4" />Retry last search</Button></div>}
      {data && <StationResults data={data} selectedId={selectedId} onSelect={selectStation} view={view} onViewChange={setView} visible={state.status === "success"} />}
    </section>
  )
}
