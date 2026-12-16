import { Component, lazy, Suspense, type ReactNode } from "react"
import { SearchX } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { Station, StationSearch } from "@/features/stations/types"
import type { StationFilters } from "@/features/stations/lib/stationFilters"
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
  query: StationSearch
  /** How many stations the provider returned for this search. */
  returnedCount: number
  /** The filtered, sorted stations. The list and the map both show exactly these. */
  stations: Station[]
  filters: StationFilters
  onClearFilters: () => void
  selectedId: number | null
  onSelect: (id: number | null) => void
  view: "list" | "map"
  onViewChange: (view: "list" | "map") => void
  visible: boolean
}

export default function StationResults({ query, returnedCount, stations, filters, onClearFilters, selectedId, onSelect, view, onViewChange, visible }: Props) {
  // Marker numbers follow the list order, counting only stations the map can show.
  const markerNumbers = new Map(stations.filter(hasMapCoordinates).map((station, index) => [station.id, index + 1]))
  const unmappedCount = stations.length - markerNumbers.size
  return (
    <div hidden={!visible} className="mt-6">
      <div role="group" aria-label="Station results view" className="mb-5 flex gap-2 lg:hidden">
        {(["list", "map"] as const).map((item) => <Button key={item} aria-pressed={view === item} aria-controls={`station-${item}-view`} onClick={() => onViewChange(item)} className={`min-h-12 px-6 ${view === item ? "bg-teal-300 text-slate-950 hover:bg-teal-200" : "bg-slate-800 text-white hover:bg-slate-700"}`}>{item === "list" ? "List" : "Map"}</Button>)}
      </div>
      <div className="grid min-w-0 gap-6 lg:grid-cols-2">
        <div id="station-list-view" className={`${view === "list" ? "block" : "hidden"} min-w-0 lg:block`}>
          {returnedCount === 0
            ? <div className="rounded-2xl border border-white/10 p-8 text-center"><h3 className="font-semibold">No stations found in this area</h3><p className="mt-2 text-sm leading-relaxed text-slate-400">Try a different place, different coordinates, or a larger radius, up to 100 km. Provider coverage varies by location.</p></div>
            : stations.length === 0
              ? <div className="rounded-2xl border border-dashed border-slate-700 p-8 text-center">
                  <SearchX aria-hidden="true" className="mx-auto size-8 text-teal-300" />
                  <h3 className="mt-4 font-semibold">No returned stations match your filters</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-400">Filters only narrow the {returnedCount} {returnedCount === 1 ? "station" : "stations"} returned for this search. Remove a filter, or search again with a larger radius or another place.</p>
                  <Button type="button" onClick={onClearFilters} className="mt-5 min-h-11 bg-teal-300 px-4 text-slate-950 hover:bg-teal-200">Clear all filters</Button>
                </div>
              : <div className="grid gap-5">{stations.map((station) => <StationCard key={station.id} station={station} markerNumber={markerNumbers.get(station.id)} filters={filters} selected={station.id === selectedId} onSelect={() => onSelect(station.id)} />)}</div>}
        </div>
        <div id="station-map-view" className={`${view === "map" ? "block" : "hidden"} min-w-0 self-start rounded-2xl border border-white/10 p-3 lg:sticky lg:top-4 lg:block`}>
          <h2 className="px-1 pb-3 text-lg font-semibold">Stations on the map</h2>
          <MapBoundary><Suspense fallback={<p className="p-6 text-sm text-slate-400">Loading map tools…</p>}>
            <StationMap stations={stations} query={query} selectedId={selectedId} onSelect={onSelect} visible={visible && view === "map"} />
          </Suspense></MapBoundary>
          <p className="mt-3 px-1 text-xs leading-relaxed text-slate-400">Numbers match the list. Blue dot: search center. Station data: Open Charge Map. Distances are from the search center, not driving distances.</p>
          {stations.length < returnedCount && <p className="mt-2 px-1 text-xs text-slate-400">Showing {stations.length} of {returnedCount} returned stations that match your filters.</p>}
          {Math.abs(query.latitude) > MAX_MAP_LATITUDE && <p className="mt-2 px-1 text-xs text-slate-400">The search center is beyond this map's latitude range. The blue dot is shown at the nearest map edge.</p>}
          {unmappedCount > 0 && <p className="mt-2 px-1 text-xs text-slate-400">{unmappedCount} {unmappedCount === 1 ? "station has" : "stations have"} no coordinates supported by this map. See the list for details.</p>}
        </div>
      </div>
    </div>
  )
}
