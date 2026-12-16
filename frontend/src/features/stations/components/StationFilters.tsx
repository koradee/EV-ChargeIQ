import { useId, useState } from "react"
import { Check, SlidersHorizontal, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  activeFilterCount, POWER_OPTIONS, STATUS_OPTIONS,
  type ConnectorOption, type PowerFilter, type SortOrder, type StationFilters as Filters, type StatusFilter,
} from "@/features/stations/lib/stationFilters"
import { SORT_OPTIONS } from "@/features/stations/lib/stationSorting"

type Props = {
  filters: Filters
  sort: SortOrder
  options: ConnectorOption[]
  /** Receives an updater so rapid successive changes always build on the latest filters. */
  onFiltersChange: (update: (previous: Filters) => Filters) => void
  onSortChange: (sort: SortOrder) => void
  onClear: () => void
}

const chipBase = "inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-3 py-2 text-sm transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-300"
const chipOn = "border-teal-300 bg-teal-300/10 text-teal-100"
const chipOff = "border-slate-700 text-slate-300 hover:border-slate-500 hover:text-white"

/**
 * Filters and sorting for the stations already returned by a search. Every
 * change is applied locally; nothing here sends another provider request.
 * On small screens the filter groups sit behind a "Filters" toggle; sorting
 * and "Clear all" stay visible.
 */
export default function StationFilters({ filters, sort, options, onFiltersChange, onSortChange, onClear }: Props) {
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const connectorHeading = useId()
  const active = activeFilterCount(filters)

  function toggleConnector(key: string) {
    onFiltersChange(previous => ({
      ...previous,
      connectors: previous.connectors.includes(key) ? previous.connectors.filter(item => item !== key) : [...previous.connectors, key],
    }))
  }

  return (
    <section aria-label="Filter and sort stations" className="mt-6 rounded-2xl border border-white/10 bg-slate-900/40 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}
          className="min-h-11 border border-slate-600 bg-slate-900 px-4 text-slate-100 hover:bg-slate-800 lg:hidden">
          <SlidersHorizontal aria-hidden="true" className="size-4" />Filters
          {active > 0 && <><span aria-hidden="true" className="ml-1 rounded-full bg-teal-300 px-2 text-xs font-semibold text-slate-950">{active}</span><span className="sr-only">, {active} active</span></>}
        </Button>
        <h2 className="hidden items-center gap-2 text-sm font-semibold text-slate-200 lg:flex">
          <SlidersHorizontal aria-hidden="true" className="size-4 text-teal-300" />Filters
          {active > 0 && <span className="rounded-full bg-teal-300 px-2 text-xs text-slate-950">{active} active</span>}
        </h2>
        <label className="ml-auto flex items-center gap-2 text-sm text-slate-300">
          Sort by
          <select value={sort} onChange={event => onSortChange(event.target.value as SortOrder)}
            className="min-h-11 rounded-lg border border-slate-600 bg-slate-950 px-3 text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-300 [color-scheme:dark]">
            {SORT_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        {active > 0 && (
          <Button type="button" onClick={onClear} className="min-h-11 border border-slate-600 bg-transparent px-3 text-slate-200 hover:bg-slate-800">
            <X aria-hidden="true" className="size-4" />Clear all filters
          </Button>
        )}
      </div>

      <div id={panelId} className={`${open ? "grid" : "hidden"} mt-4 gap-5 border-t border-white/10 pt-4 lg:grid lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]`}>
        <div role="group" aria-labelledby={connectorHeading} className="min-w-0">
          <h3 id={connectorHeading} className="text-sm font-medium text-slate-200">Connector type</h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">Shows stations with any selected connector. None selected means all types.</p>
          {options.length === 0
            ? <p className="mt-3 text-sm text-slate-400">No connector details in these results.</p>
            : <div className="mt-3 flex flex-wrap gap-2">
              {options.map(option => {
                const selected = filters.connectors.includes(option.key)
                return (
                  <button key={option.key} type="button" aria-pressed={selected} onClick={() => toggleConnector(option.key)}
                    className={`${chipBase} ${selected ? chipOn : chipOff}`}>
                    {selected && <Check aria-hidden="true" className="size-4" />}
                    {option.label}
                    <span aria-hidden="true" className="text-xs text-slate-400">{option.count}</span>
                    <span className="sr-only">, {option.count} {option.count === 1 ? "station" : "stations"}</span>
                  </button>
                )
              })}
            </div>}
        </div>

        <RadioGroup legend="Reported charging power" hint="Provider-reported maximum per connector, not a guaranteed charging speed. Connectors without a reported power never match a range."
          name="power" value={filters.power} options={POWER_OPTIONS} onChange={power => onFiltersChange(previous => ({ ...previous, power: power as PowerFilter }))} />

        <RadioGroup legend="Provider-reported status" hint="Operational status from the data provider. Not real-time availability or occupancy."
          name="status" value={filters.status} options={STATUS_OPTIONS} onChange={status => onFiltersChange(previous => ({ ...previous, status: status as StatusFilter }))} />
      </div>
    </section>
  )
}

function RadioGroup({ legend, hint, name, value, options, onChange }: {
  legend: string; hint: string; name: string; value: string
  options: { value: string; label: string }[]; onChange: (value: string) => void
}) {
  const hintId = useId()
  const groupName = `${useId()}-${name}`
  return (
    <fieldset className="min-w-0" aria-describedby={hintId}>
      <legend className="text-sm font-medium text-slate-200">{legend}</legend>
      <p id={hintId} className="mt-1 text-xs leading-relaxed text-slate-400">{hint}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {options.map(option => (
          <label key={option.value} className={`${chipBase} cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-teal-300 ${value === option.value ? chipOn : chipOff}`}>
            <input type="radio" name={groupName} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} className="sr-only" />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}
