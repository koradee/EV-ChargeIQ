import { BatteryCharging, Clock3, IndianRupee, Zap } from "lucide-react"
import { formatCost, formatDuration, formatEnergy, type ChargingEstimate } from "@/features/planner/lib/chargingCalculations"

export default function ChargingResults({ estimate }: { estimate: ChargingEstimate | null }) {
  const cards = estimate ? [
    { label: "Estimated energy added", value: formatEnergy(estimate.batteryEnergyKwh), icon: BatteryCharging },
    { label: "Estimated electricity drawn", value: formatEnergy(estimate.inputEnergyKwh), icon: Zap },
    { label: "Idealized duration estimate", value: formatDuration(estimate.durationHours), icon: Clock3 },
    { label: "Estimated electricity cost", value: formatCost(estimate.costInr), icon: IndianRupee },
  ] : []

  return (
    <section aria-labelledby="planner-results-heading" className="min-w-0 rounded-2xl border border-teal-300/15 bg-slate-900/60 p-5 sm:p-6">
      <h2 id="planner-results-heading" className="text-xl font-semibold">Your charging estimate</h2>
      <div role="status" aria-live="polite" aria-atomic="true">
        {estimate ? (
          <dl className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            {cards.map(({ label, value, icon: Icon }) => (
              <div key={label} className="min-w-0 rounded-xl border border-white/10 bg-[#08111f] p-4">
                <dt className="flex items-start gap-2 text-sm text-slate-400"><Icon aria-hidden="true" className="size-5 shrink-0 text-teal-300" />{label}</dt>
                <dd className="mt-3 text-2xl font-semibold tracking-tight text-white [overflow-wrap:anywhere]">{value}</dd>
              </div>
            ))}
          </dl>
        ) : <p className="mt-6 rounded-xl border border-dashed border-slate-700 p-6 text-sm leading-relaxed text-slate-400">Submit your inputs to calculate an estimate. Results clear whenever an input changes; calculate again to update them.</p>}
      </div>
      <div className="mt-6 border-t border-white/10 pt-5 text-sm leading-relaxed text-slate-400">
        <h3 className="font-medium text-slate-200">Understand the estimate</h3>
        <p className="mt-2">Duration assumes constant charger power and efficiency. Actual charging time can be longer because of battery charging curves, vehicle power limits, temperature, and charger behavior.</p>
        <p className="mt-3">This is not a prediction of real charging time. Electricity cost uses only your entered tariff and excludes session fees, parking, and any additional taxes or charges.</p>
        <p className="mt-3 text-xs">Energy and cost are rounded to two decimal places for display. Time is rounded to the nearest minute; durations below one minute are shown explicitly.</p>
      </div>
    </section>
  )
}
