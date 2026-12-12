import { ArrowUpRight, BatteryCharging, ClipboardList, MapPin, Route } from "lucide-react"
import { Link } from "react-router"

export default function HomePage() {
  return (
    <section className="grid items-center gap-12 lg:grid-cols-[1.25fr_1fr] lg:gap-16" aria-labelledby="home-heading">
      <div>
        <p className="text-xs font-semibold tracking-[0.2em] text-teal-300">YOUR NEXT CHARGE STARTS HERE</p>
        <h1 id="home-heading" className="mt-6 text-4xl leading-tight font-semibold tracking-tight sm:text-6xl">Find your next<br className="hidden sm:block" /> charging stop.<br /><span className="text-teal-300">Plan with confidence.</span></h1>
        <p className="mt-6 max-w-lg text-lg leading-relaxed text-slate-400">Find a charging station, estimate your charge, and keep a manual record after charging.</p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <Link to="/stations" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-teal-300 px-5 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-teal-200 motion-reduce:transition-none"><MapPin aria-hidden="true" className="size-4" />Find Stations<ArrowUpRight aria-hidden="true" className="size-4" /></Link>
          <Link to="/planner" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-slate-700 px-5 py-3 text-sm font-semibold transition-colors hover:bg-slate-800 motion-reduce:transition-none"><Route aria-hidden="true" className="size-4" />Charging Planner</Link>
          <Link to="/sessions" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-slate-700 px-5 py-3 text-sm font-semibold transition-colors hover:bg-slate-800 motion-reduce:transition-none"><ClipboardList aria-hidden="true" className="size-4" />Charging Journal</Link>
        </div>
        <p className="mt-5 text-xs leading-relaxed text-slate-400">The journal is available only in explicitly enabled local development. Records are shared development data, not private account history.</p>
      </div>
      <div className="rounded-3xl border border-teal-300/15 bg-gradient-to-br from-teal-300/10 via-slate-900 to-slate-900 p-6 sm:p-8">
        <div className="flex items-center justify-between gap-4"><BatteryCharging aria-hidden="true" className="size-8 shrink-0 text-teal-300" /><span className="text-xs font-medium tracking-widest text-slate-400">BUILT AROUND YOUR DRIVE</span></div>
        <h2 className="mt-10 text-2xl font-semibold tracking-tight">Find. Estimate. Record.</h2>
        <p className="mt-3 text-sm leading-relaxed text-slate-400">Find a station → optionally estimate charging → charge outside the application → record the completed session.</p>
        <div className="mt-8 space-y-6">
          <div className="border-t border-white/10 pt-6"><h3 className="flex items-center gap-3 font-medium"><MapPin aria-hidden="true" className="size-5 shrink-0 text-teal-300" />Discover your next stop</h3><p className="mt-2 text-sm leading-relaxed text-slate-400">Explore Open Charge Map listings and connector details on a map. Provider status does not establish real-time availability.</p></div>
          <div className="border-t border-white/10 pt-6"><h3 className="flex items-center gap-3 font-medium"><Route aria-hidden="true" className="size-5 shrink-0 text-teal-300" />Estimate before charging</h3><p className="mt-2 text-sm leading-relaxed text-slate-400">Estimate energy, idealized charging time, and electricity cost from values you enter. Planning is optional; estimates are not actual measurements.</p></div>
          <div className="border-t border-white/10 pt-6"><h3 className="flex items-center gap-3 font-medium"><ClipboardList aria-hidden="true" className="size-5 shrink-0 text-teal-300" />Record after charging</h3><p className="mt-2 text-sm leading-relaxed text-slate-400">In enabled local development, choose Record a charge here on a station card or open a blank journal form. Enter the completed charge’s details yourself; charging is not detected automatically.</p></div>
        </div>
      </div>
    </section>
  )
}
