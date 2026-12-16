import { useMemo, useState } from "react"
import { Info, MapPin, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import StationFilters from "@/features/stations/components/StationFilters"
import StationResults from "@/features/stations/components/StationResults"
import StationResultsSummary from "@/features/stations/components/StationResultsSummary"
import StationSearchForm from "@/features/stations/components/StationSearchForm"
import { useStationSearch } from "@/features/stations/hooks/useStationSearch"
import {
  activeFilterCount, connectorOptions, DEFAULT_FILTERS, filterStations,
  type SortOrder, type StationFilters as Filters,
} from "@/features/stations/lib/stationFilters"
import { sortStations } from "@/features/stations/lib/stationSorting"

export default function StationsPage() {
  const { state, data, search, cancel } = useStationSearch()
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [view, setView] = useState<"list" | "map">("list")
  // Filters and sort persist across searches and apply only to returned results.
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS)
  const [sort, setSort] = useState<SortOrder>("distance")

  const returned = data?.result.stations
  // Derived, never stored: changing a filter or the sort order re-computes from
  // the last response and sends no new request.
  const visibleStations = useMemo(() => returned ? sortStations(filterStations(returned, filters), sort, filters) : [], [returned, filters, sort])
  const options = useMemo(() => connectorOptions(returned ?? [], filters.connectors), [returned, filters.connectors])
  const filtersActive = activeFilterCount(filters) > 0
  // A station hidden by the current filters is no longer selected, so its popup
  // closes and it stays unselected when the filters are relaxed again.
  // (React's "adjust state while rendering" pattern: no effect, no extra paint.)
  if (selectedId !== null && state.status === "success" && !visibleStations.some(station => station.id === selectedId)) setSelectedId(null)

  function selectStation(id: number | null) {
    setSelectedId(id)
    if (id !== null) setView("map")
  }
  function changeFilters(update: (previous: Filters) => Filters) {
    setFilters(update)
  }
  const clearFilters = () => changeFilters(() => DEFAULT_FILTERS)

  return (
    <section aria-labelledby="stations-heading">
      <p className="text-xs font-semibold tracking-[0.2em] text-teal-300">STATION EXPLORER</p>
      <h1 id="stations-heading" className="mt-4 text-3xl font-semibold tracking-tight sm:text-5xl">Find your next charging stop.</h1>
      <p className="mt-5 max-w-2xl text-lg leading-relaxed text-slate-400">Explore charging stations around a location you choose, with connector details and data from Open Charge Map.</p>
      <StationSearchForm loading={state.status === "loading"} onSearch={(query) => { setSelectedId(null); void search(query) }} onCancel={cancel} />
      <p className="mt-5 flex items-start gap-2 text-sm leading-relaxed text-slate-400"><Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-teal-300" />Provider-reported status does not establish real-time charger availability. Details may be incomplete or out of date.</p>
      <div role="status" aria-live="polite" aria-atomic="true" className="mt-10">
        {state.status === "loading" && <p className="text-slate-300">Searching for stations…</p>}
        {state.status === "success" && data && <StationResultsSummary query={data.query} returned={data.result.count} matching={visibleStations.length} filtersActive={filtersActive} />}
      </div>
      {state.status === "idle" && <div className="rounded-2xl border border-dashed border-slate-700 px-6 py-12 text-center"><MapPin aria-hidden="true" className="mx-auto size-8 text-teal-300" /><h2 className="mt-4 text-lg font-semibold">Where would you like to charge?</h2><p className="mt-2 text-sm text-slate-400">Find and select a place above, then select Search stations. You can also enter coordinates in Advanced Search.</p></div>}
      {state.status === "error" && <div className="rounded-2xl border border-rose-400/25 bg-rose-400/5 p-6"><div role="alert"><h2 className="font-semibold">We couldn’t load stations</h2><p className="mt-2 text-sm text-slate-300">{state.message}</p></div><Button type="button" onClick={() => search(state.query)} className="mt-5 min-h-11 bg-teal-300 px-4 text-slate-950 hover:bg-teal-200"><RotateCcw aria-hidden="true" className="size-4" />Retry last search</Button></div>}
      {data && state.status === "success" && data.result.count > 0 && (
        <StationFilters filters={filters} sort={sort} options={options} onFiltersChange={changeFilters} onSortChange={setSort} onClear={clearFilters} />
      )}
      {data && <StationResults query={data.query} returnedCount={data.result.count} stations={visibleStations} filters={filters}
        onClearFilters={clearFilters} selectedId={selectedId} onSelect={selectStation}
        view={view} onViewChange={setView} visible={state.status === "success"} />}
    </section>
  )
}
