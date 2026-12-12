import { Component, lazy, Suspense, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import type { StationSearch, StationSearchResponse } from "@/features/stations/types"
import StationCard from "./StationCard"
import { hasMapCoordinates, MAX_MAP_LATITUDE } from "./mapGeometry"

const StationMap = lazy(() => import("./StationMap"))

class MapBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    return this.state.failed
      ? <p role="alert" className="p-6 text-sm text-slate-300">The map could not load. Station details remain available in List view.</p>
      : this.props.children
  }
}

type Props = {
  data: { query: StationSearch; result: StationSearchResponse }
  selectedId: number | null
  onSelect: (id: number | null) => void
  view: "list" | "map"
  onViewChange: (view: "list" | "map") => void
  visible: boolean
}

export default function StationResults({ data, selectedId, onSelect, view, onViewChange, visible }: Props) {
  const unmappedCount = data.result.stations.filter((station) => !hasMapCoordinates(station)).length
  return (
    <div hidden={!visible} className="mt-6">
      <div role="group" aria-label="Station results view" className="mb-5 flex gap-2 lg:hidden">
        {(["list", "map"] as const).map((item) => <Button key={item} aria-pressed={view === item} aria-controls={`station-${item}-view`} onClick={() => onViewChange(item)} className={`min-h-12 px-6 ${view === item ? "bg-teal-300 text-slate-950 hover:bg-teal-200" : "bg-slate-800 text-white hover:bg-slate-700"}`}>{item === "list" ? "List" : "Map"}</Button>)}
      </div>
      <div className="grid min-w-0 gap-6 lg:grid-cols-2">
        <div id="station-list-view" className={`${view === "list" ? "block" : "hidden"} min-w-0 lg:block`}>
          {data.result.count === 0 ? <div className="rounded-2xl border border-white/10 p-8 text-center"><h3 className="font-semibold">No stations found in this area</h3><p className="mt-2 text-sm leading-relaxed text-slate-400">Try a different place, different coordinates, or a larger radius, up to 100 km. Provider coverage varies by location.</p></div> : <div className="grid gap-5">{data.result.stations.map((station) => <StationCard key={station.id} station={station} selected={station.id === selectedId} onSelect={() => onSelect(station.id)} />)}</div>}
        </div>
        <div id="station-map-view" className={`${view === "map" ? "block" : "hidden"} min-w-0 self-start rounded-2xl border border-white/10 p-3 lg:sticky lg:top-4 lg:block`}>
          <h2 className="px-1 pb-3 text-lg font-semibold">Stations on the map</h2>
          <MapBoundary><Suspense fallback={<p className="p-6 text-sm text-slate-400">Loading map tools…</p>}>
            <StationMap stations={data.result.stations} query={data.query} selectedId={selectedId} onSelect={onSelect} visible={visible && view === "map"} />
          </Suspense></MapBoundary>
          <p className="mt-3 px-1 text-xs leading-relaxed text-slate-400">Blue dot: search center. Station data: Open Charge Map. Distances are from the search center, not driving distances.</p>
          {Math.abs(data.query.latitude) > MAX_MAP_LATITUDE && <p className="mt-2 px-1 text-xs text-slate-400">The search center is beyond this map's latitude range. The blue dot is shown at the nearest map edge.</p>}
          {unmappedCount > 0 && <p className="mt-2 px-1 text-xs text-slate-400">{unmappedCount} {unmappedCount === 1 ? "station has" : "stations have"} no coordinates supported by this map. See the list for details.</p>}
        </div>
      </div>
    </div>
  )
}
