import { useRef, useState, type FormEvent } from "react"
import { Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { SessionInput } from "@/api/sessions"
import { emptySession, parseSession, type SessionFields } from "@/lib/sessionForm"
import type { SessionStation } from "@/lib/sessionStation"

const fields: { key: keyof SessionFields; label: string; hint?: string; type?: string; optional?: boolean }[] = [
  { key: "station_name", label: "Station name" },
  { key: "charged_at", label: "Charging date and time (local time)", hint: "When this completed charge started, in your local time.", type: "datetime-local" },
  { key: "energy_kwh", label: "Energy delivered (kWh)", hint: "Energy added to the battery during this charge. Electricity drawn at the charger may be higher because of losses. Use your charging record, not a planner estimate." },
  { key: "duration_minutes", label: "Duration (minutes)" },
  { key: "total_cost_inr", label: "Total paid (INR)", hint: "The actual total you report paying for this charge, including applicable fees. Enter 0 for a free charge." },
  { key: "external_station_id", label: "Open Charge Map station ID (optional)", optional: true },
  { key: "notes", label: "Notes (optional)", optional: true },
]
export default function SessionForm({ busy, onSave, station }: { busy: boolean; onSave: (input: SessionInput) => Promise<boolean>; station: SessionStation | null }) {
  const [values, setValues] = useState(() => ({ ...emptySession, station_name: station?.station_name ?? "", external_station_id: station?.external_station_id?.toString() ?? "" }))
  const [showSource, setShowSource] = useState(station !== null)
  const [errors, setErrors] = useState<Partial<SessionFields>>({})
  const ref = useRef<HTMLFormElement>(null)
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    const parsed = parseSession(values)
    setErrors(parsed.errors)
    if (!parsed.input) { ref.current?.querySelector<HTMLInputElement>(`[name="${Object.keys(parsed.errors)[0]}"]`)?.focus(); return }
    if (await onSave(parsed.input)) { setValues({ ...emptySession }); setShowSource(false) }
  }
  return <form ref={ref} onSubmit={submit} noValidate aria-labelledby="add-session" className="rounded-2xl border border-white/10 bg-slate-900/60 p-5 sm:p-6">
    <h2 id="add-session" className="text-xl font-semibold">Add charging session</h2>
    <p className="mt-2 text-sm text-slate-400">Record details from your receipt or charging record. All fields are required unless marked optional.</p>
    {showSource && <p className="mt-4 rounded-lg border border-teal-300/20 bg-teal-300/5 p-3 text-sm leading-relaxed text-slate-300">Station details were copied from the selected Open Charge Map listing. Review and edit them below; add a name if the listing did not provide one. This does not verify that you charged there. Nothing is saved until you select Save session.</p>}
    <fieldset disabled={busy} className="mt-6 grid min-w-0 gap-5 sm:grid-cols-2">
      {fields.map(({ key, label, hint, type, optional }) => {
        const props = { id: `session-${key}`, name: key, value: values[key], required: !optional, "aria-invalid": !!errors[key], "aria-describedby": [hint ? `hint-${key}` : "", errors[key] ? `error-${key}` : ""].filter(Boolean).join(" ") || undefined, onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setValues({ ...values, [key]: event.target.value }), className: "mt-2 min-h-11 w-full min-w-0 rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-300 disabled:opacity-50 [color-scheme:dark]" }
        return <div key={key} className={`min-w-0 ${key === "notes" ? "sm:col-span-2" : ""}`}>
          <label htmlFor={props.id} className="text-sm font-medium">{label}</label>
          {key === "notes" ? <textarea {...props} rows={3} maxLength={2000} /> : <input {...props} type={type ?? "text"} maxLength={key === "station_name" ? 200 : undefined} inputMode={key === "energy_kwh" || key === "total_cost_inr" ? "decimal" : key === "duration_minutes" || key === "external_station_id" ? "numeric" : undefined} />}
          {hint && <p id={`hint-${key}`} className="mt-2 text-xs leading-relaxed text-slate-400">{hint}</p>}
          {errors[key] && <p id={`error-${key}`} className="mt-2 text-sm text-rose-300">{errors[key]}</p>}
        </div>
      })}
      <p className="text-xs leading-relaxed text-slate-400 sm:col-span-2">Dates use your browser’s local timezone. During a repeated daylight-saving hour, the browser selects the earlier occurrence. Energy allows 3 decimal places; INR allows 2.</p>
      <Button type="submit" className="min-h-11 bg-teal-300 text-slate-950 hover:bg-teal-200"><Plus aria-hidden="true" className="size-4" />{busy ? "Working…" : "Save session"}</Button>
    </fieldset>
  </form>
}
