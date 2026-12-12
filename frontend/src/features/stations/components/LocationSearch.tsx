import { useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { locationQueryError, locationSearchConfigured } from "@/features/stations/api/locations"
import { useLocationSearch } from "@/features/stations/hooks/useLocationSearch"
import type { SearchLocation } from "@/features/stations/types"

type Props = { selected: SearchLocation | null; onSelect: (location: SearchLocation | null) => void }

export default function LocationSearch({ selected, onSelect }: Props) {
  const [query, setQuery] = useState("")
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const { state, search, cancel } = useLocationSearch()
  const configured = locationSearchConfigured()

  function find() {
    const invalid = locationQueryError(query)
    setError(invalid)
    if (invalid) { input.current?.focus(); return }
    onSelect(null)
    void search(query)
  }

  return <div className="mt-5 min-w-0">
    <label htmlFor="place-query" className="text-sm font-medium">City or place name</label>
    <input ref={input} id="place-query" value={query} placeholder="e.g. Pune, Maharashtra, India" autoComplete="off" type="search"
      aria-invalid={Boolean(error)} aria-describedby={error ? "place-error place-help" : "place-help"}
      className="mt-2 min-h-12 w-full min-w-0 rounded-lg border border-slate-700 bg-[#08111f] px-3 text-base text-white outline-none focus-visible:border-teal-300 focus-visible:ring-2 focus-visible:ring-teal-300/40 aria-invalid:border-rose-400"
      onChange={event => { setQuery(event.target.value); setError(null); onSelect(null); cancel() }}
      onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); if (configured && state.status !== "loading") find() } }} />
    <p id="place-help" className="mt-2 text-sm text-slate-400">Include a state or country to distinguish places with the same name. Search text is sent to MapTiler only when you select Find location.</p>
    {error && <p id="place-error" role="alert" className="mt-2 text-sm text-rose-300">{error}</p>}
    {!configured && <p className="mt-3 text-sm text-amber-200">Place search is not configured. Use Advanced Search to enter coordinates.</p>}
    <div className="mt-4 flex flex-wrap gap-3">
      <Button type="button" onClick={find} disabled={!configured || state.status === "loading"} className="min-h-12 bg-teal-300 px-4 text-slate-950 hover:bg-teal-200">{state.status === "loading" ? "Finding location…" : "Find location"}</Button>
      {state.status === "loading" && <Button type="button" onClick={cancel} variant="ghost" className="min-h-12">Cancel location search</Button>}
    </div>
    <p aria-live="polite" aria-atomic="true" className="mt-3 text-sm text-slate-300">
      {state.status === "loading" && "Searching for matching places…"}
      {state.status === "success" && (state.locations.length ? `${state.locations.length} matching places. Select one below.` : "No matching places. Try adding a state or country, or use Advanced Search.")}
    </p>
    {state.status === "error" && <div className="mt-3"><p role="alert" className="text-sm text-rose-300">{state.message}</p><Button type="button" variant="ghost" className="mt-2 min-h-12" onClick={() => { onSelect(null); void search(state.query) }}>Retry location search</Button></div>}
    {state.status === "success" && state.locations.length > 0 && <fieldset className="mt-3 space-y-2">
      <legend className="mb-2 text-sm font-medium">Choose the correct location</legend>
      {state.locations.map(location => <label key={location.id} className="flex min-h-12 cursor-pointer items-start gap-3 rounded-lg border border-slate-700 p-3 has-checked:border-teal-300 has-focus-visible:ring-2 has-focus-visible:ring-teal-300">
        <input type="radio" name="selected-location" checked={selected?.id === location.id} onChange={() => onSelect(location)} className="mt-1 size-4 shrink-0 accent-teal-300" />
        <span className="min-w-0 break-words text-sm">{location.label}</span>
      </label>)}
    </fieldset>}
    <p className="mt-3 text-xs text-slate-400">Place search: <a className="underline focus-visible:outline-2 focus-visible:outline-teal-300" href="https://www.maptiler.com/copyright/">© MapTiler</a> · <a className="underline focus-visible:outline-2 focus-visible:outline-teal-300" href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a></p>
  </div>
}
