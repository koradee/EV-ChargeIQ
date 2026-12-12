import { useState } from "react"
import ChargingPlannerForm from "@/features/planner/components/ChargingPlannerForm"
import ChargingResults from "@/features/planner/components/ChargingResults"
import type { ChargingEstimate } from "@/features/planner/lib/chargingCalculations"

export default function PlannerPage() {
  const [estimate, setEstimate] = useState<ChargingEstimate | null>(null)
  return (
    <section aria-labelledby="planner-heading">
      <p className="text-xs font-semibold tracking-[0.2em] text-teal-300">CHARGING PLANNER</p>
      <h1 id="planner-heading" className="mt-4 text-3xl font-semibold tracking-tight sm:text-5xl">Plan your next charge.</h1>
      <p className="mt-5 max-w-2xl text-lg leading-relaxed text-slate-400">Estimate energy, idealized charging time, and electricity cost using values you provide.</p>
      <p className="mt-3 text-sm text-slate-400">No vehicle telemetry, charger connection, or real-time electricity tariffs are accessed.</p>
      <div className="mt-8 grid items-start gap-6 lg:grid-cols-2">
        <ChargingPlannerForm onCalculate={setEstimate} onClear={() => setEstimate(null)} />
        <ChargingResults estimate={estimate} />
      </div>
    </section>
  )
}
