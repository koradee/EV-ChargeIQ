import type { StationSearch } from "@/features/stations/types"

/**
 * Plain-language summary of a search and its filters. Rendered inside the
 * page's live status region, so changes are announced politely.
 * Filters only ever narrow the stations the provider returned for this
 * search; they never search the whole radius again.
 */
export default function StationResultsSummary({ query, returned, matching, filtersActive }: {
  query: StationSearch
  returned: number
  matching: number
  filtersActive: boolean
}) {
  const place = query.location_label ? `${query.location_label} (${query.latitude}, ${query.longitude})` : `${query.latitude}, ${query.longitude}`
  return (
    <>
      <h2 className="text-xl font-semibold">{returned} {returned === 1 ? "station" : "stations"} found</h2>
      <p className="mt-2 text-sm text-slate-400">Within {query.radius_km} km of {place} · Showing up to {query.limit} results</p>
      {filtersActive && returned > 0 && (
        <p className="mt-2 text-sm font-medium text-teal-200">{matching} of {returned} returned {returned === 1 ? "station matches" : "stations match"} your filters</p>
      )}
      {returned > 0 && returned >= query.limit && (
        <p className="mt-2 text-xs leading-relaxed text-slate-400">The provider returned its limit of {query.limit} stations, so more may exist within {query.radius_km} km. Filters apply only to these results.</p>
      )}
    </>
  )
}
