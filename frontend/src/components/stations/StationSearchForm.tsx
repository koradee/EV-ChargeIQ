import { useRef, useState, type FormEvent } from "react"
import { LoaderCircle, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { StationSearch } from "@/types/station"
import type { SearchLocation } from "@/types/location"
import LocationSearch from "./LocationSearch"

type Fields = { latitude: string; longitude: string; radius_km: string }
type Props = { loading: boolean; onSearch: (query: StationSearch) => void; onCancel: () => void }
const inputClass = "mt-2 min-h-12 w-full min-w-0 rounded-lg border border-slate-700 bg-[#08111f] px-3 text-base text-white outline-none focus-visible:border-teal-300 focus-visible:ring-2 focus-visible:ring-teal-300/40 aria-invalid:border-rose-400"

export default function StationSearchForm({ loading, onSearch, onCancel }: Props) {
  const [fields, setFields] = useState<Fields>({ latitude: "18.5204", longitude: "73.8567", radius_km: "10" })
  const [errors, setErrors] = useState<Partial<Fields>>({})
  const [advanced, setAdvanced] = useState(false)
  const [selected, setSelected] = useState<SearchLocation | null>(null)
  const [selectionError, setSelectionError] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (loading) return
    const nextErrors: Partial<Fields> = {}
    if (!advanced && !selected) {
      setSelectionError(true)
      formRef.current?.querySelector<HTMLInputElement>("#place-query")?.focus()
      return
    }
    setSelectionError(false)
    const latitude = advanced ? Number(fields.latitude) : selected!.latitude
    const longitude = advanced ? Number(fields.longitude) : selected!.longitude
    const radius = Number(fields.radius_km)
    if (advanced && (!fields.latitude.trim() || !Number.isFinite(latitude) || latitude < -90 || latitude > 90)) nextErrors.latitude = "Enter a latitude from -90 to 90."
    if (advanced && (!fields.longitude.trim() || !Number.isFinite(longitude) || longitude < -180 || longitude > 180)) nextErrors.longitude = "Enter a longitude from -180 to 180."
    if (!fields.radius_km.trim() || !Number.isFinite(radius) || radius <= 0 || radius > 100) nextErrors.radius_km = "Enter a radius greater than 0 and at most 100 km."
    setErrors(nextErrors)
    const firstInvalid = Object.keys(nextErrors)[0]
    if (firstInvalid) {
      formRef.current?.querySelector<HTMLInputElement>(`[name="${firstInvalid}"]`)?.focus()
      return
    }
    onSearch({ latitude, longitude, radius_km: radius, limit: 20, ...(!advanced && selected ? { location_label: selected.label } : {}) })
  }

  function renderInput(name: keyof Fields, label: string, min: number, max: number) {
    return <div className="min-w-0">
      <label htmlFor={name} className="text-sm font-medium text-slate-200">{label}</label>
      <input id={name} name={name} type="number" step="any" min={min} max={max} required value={fields[name]} className={inputClass}
        aria-invalid={Boolean(errors[name])} aria-describedby={errors[name] ? `${name}-error` : advanced && name !== "radius_km" ? "search-help" : undefined}
        onChange={event => { setFields({ ...fields, [name]: event.target.value }); setErrors({ ...errors, [name]: undefined }) }} />
      {errors[name] && <p id={`${name}-error`} className="mt-2 text-sm text-rose-300">{errors[name]}</p>}
    </div>
  }

  return (
    <form ref={formRef} onSubmit={submit} noValidate aria-label="Station search" className="mt-8 rounded-2xl border border-white/10 bg-slate-900/60 p-5 sm:p-6">
      <h2 className="font-semibold">Choose a search center</h2>
      <p className="mt-2 text-sm text-slate-400">Search mode: {advanced ? "manual coordinates" : "city or place name"}.</p>
      {!advanced && <LocationSearch selected={selected} onSelect={location => { setSelected(location); setSelectionError(false) }} />}
      {selectionError && <p role="alert" className="mt-3 text-sm text-rose-300">Find a location and select a matching place before searching for stations.</p>}
      <Button type="button" variant="ghost" aria-expanded={advanced} aria-controls="advanced-search" className="mt-4 min-h-12 max-w-full whitespace-normal text-teal-300" onClick={() => { setAdvanced(!advanced); setSelected(null); setErrors({}); setSelectionError(false) }}>Advanced Search {advanced ? "— use place search instead" : "— enter coordinates"}</Button>
      <div id="advanced-search" hidden={!advanced}>
        <p id="search-help" className="mt-2 text-sm leading-relaxed text-slate-400">Pune example: 18.5204, 73.8567. These coordinates are not your current location. Edit them or search the example.</p>
        {advanced && <div className="mt-5 grid gap-4 sm:grid-cols-2">
          {renderInput("latitude", "Latitude", -90, 90)}
          {renderInput("longitude", "Longitude", -180, 180)}
        </div>}
      </div>
      <div className="mt-5 max-w-xs">{renderInput("radius_km", "Radius (km)", 0.01, 100)}</div>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={loading} className="h-auto min-h-12 bg-teal-300 px-5 py-3 font-semibold text-slate-950 hover:bg-teal-200">
          {loading ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" /> : <Search aria-hidden="true" className="size-4" />}
          {loading ? "Searching…" : "Search stations"}
        </Button>
        {loading && <Button type="button" variant="ghost" onClick={onCancel} className="min-h-12 px-4 text-slate-200 hover:bg-slate-800 hover:text-white">Cancel search</Button>}
        <p className="text-xs text-slate-400">Up to 20 stations per search · Maximum radius 100 km</p>
      </div>
    </form>
  )
}
