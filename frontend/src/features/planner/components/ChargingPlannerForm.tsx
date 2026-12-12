import { useRef, useState, type FormEvent } from "react"
import { Calculator, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { calculateCharging, exampleChargingFields, parseChargingInputs, type ChargingErrors, type ChargingEstimate, type ChargingFields } from "@/features/planner/lib/chargingCalculations"

const fields: { key: keyof ChargingFields; label: string; hint: string }[] = [
  { key: "batteryCapacityKwh", label: "Battery capacity (kWh)", hint: "Use your vehicle's usable battery capacity." },
  { key: "currentSoc", label: "Current charge (%)", hint: "From 0 to 100%." },
  { key: "targetSoc", label: "Target charge (%)", hint: "Above current charge, up to 100%." },
  { key: "chargerPowerKw", label: "Charger power (kW)", hint: "Assumed constant power supplied by the charger." },
  { key: "tariffInrPerKwh", label: "Electricity tariff (₹/kWh)", hint: "Enter your own tariff; zero is allowed." },
  { key: "efficiencyPercent", label: "Charging efficiency (%)", hint: "Energy reaching the battery; greater than 0, up to 100%." },
]

type Props = { onCalculate: (estimate: ChargingEstimate) => void; onClear: () => void }

export default function ChargingPlannerForm({ onCalculate, onClear }: Props) {
  const [values, setValues] = useState<ChargingFields>({ ...exampleChargingFields })
  const [errors, setErrors] = useState<ChargingErrors>({})
  const [calculationError, setCalculationError] = useState<string | null>(null)
  const formRef = useRef<HTMLFormElement>(null)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    onClear()
    setCalculationError(null)
    const parsed = parseChargingInputs(values)
    if (!parsed.ok) {
      setErrors(parsed.errors)
      const first = fields.find(({ key }) => parsed.errors[key])
      formRef.current?.querySelector<HTMLInputElement>(`[name="${first?.key}"]`)?.focus()
      return
    }
    setErrors({})
    try {
      onCalculate(calculateCharging(parsed.inputs))
    } catch (error) {
      setCalculationError(error instanceof Error ? error.message : "Unable to calculate. Review your inputs.")
    }
  }

  function reset() {
    setValues({ ...exampleChargingFields })
    setErrors({})
    setCalculationError(null)
    onClear()
  }

  return (
    <form ref={formRef} aria-labelledby="planner-form-heading" onSubmit={submit} onReset={reset} noValidate className="min-w-0 rounded-2xl border border-white/10 bg-slate-900/60 p-5 sm:p-6">
      <h2 id="planner-form-heading" className="text-xl font-semibold">Your charging inputs</h2>
      <p className="mt-2 text-sm leading-relaxed text-slate-400">Prefilled values are an example, not your vehicle specifications or a live tariff. Replace them with your own values.</p>
      <div className="mt-6 grid gap-5 sm:grid-cols-2">
        {fields.map(({ key, label, hint }) => (
          <div key={key} className="min-w-0">
            <label htmlFor={`planner-${key}`} className="text-sm font-medium text-slate-200">{label}</label>
            <input
              id={`planner-${key}`} name={key} type="text" inputMode="decimal" required
              value={values[key]} aria-invalid={Boolean(errors[key])}
              aria-describedby={`planner-${key}-hint${errors[key] ? ` planner-${key}-error` : ""}`}
              className="mt-2 min-h-12 w-full min-w-0 rounded-lg border border-slate-700 bg-[#08111f] px-3 text-base text-white outline-none focus-visible:border-teal-300 focus-visible:ring-2 focus-visible:ring-teal-300/40 aria-invalid:border-rose-400"
              onChange={(event) => {
                setValues({ ...values, [key]: event.target.value })
                setErrors({})
                setCalculationError(null)
                onClear()
              }}
            />
            <p id={`planner-${key}-hint`} className="mt-2 text-xs leading-relaxed text-slate-400">{hint}</p>
            {errors[key] && <p id={`planner-${key}-error`} className="mt-2 text-sm text-rose-300">{errors[key]}</p>}
          </div>
        ))}
      </div>
      {(Object.keys(errors).length > 0 || calculationError) && <p role="alert" className="mt-5 text-sm text-rose-300">{calculationError || "Review the highlighted fields before calculating."}</p>}
      <div className="mt-6 flex flex-wrap gap-3">
        <Button type="submit" className="h-auto min-h-12 bg-teal-300 px-5 py-3 font-semibold text-slate-950 hover:bg-teal-200"><Calculator aria-hidden="true" />Calculate estimate</Button>
        <Button type="reset" className="h-auto min-h-12 border border-slate-700 bg-slate-800 px-5 py-3 text-white hover:bg-slate-700"><RotateCcw aria-hidden="true" />Reset example</Button>
      </div>
    </form>
  )
}
