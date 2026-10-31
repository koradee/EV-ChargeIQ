import { ArrowUpRight, BatteryCharging, MapPin, Route } from "lucide-react"
import { Link } from "react-router"

export default function HomePage() {
  return (
    <section className="grid items-center gap-12 lg:grid-cols-[1.25fr_1fr] lg:gap-16" aria-labelledby="home-heading">
      <div>
        <p className="text-xs font-semibold tracking-[0.2em] text-teal-300">YOUR NEXT CHARGE STARTS HERE</p>
        <h1 id="home-heading" className="mt-6 text-4xl leading-tight font-semibold tracking-tight sm:text-6xl">Meet EV ChargeIQ.<br /><span className="text-teal-300">Make room for<br className="hidden sm:block" /> the journey.</span></h1>
        <p className="mt-6 max-w-lg text-lg leading-relaxed text-slate-400">A simpler way to discover EV charging stations and plan your charging sessions. Built for the road ahead.</p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <Link to="/stations" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-teal-300 px-5 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-teal-200 motion-reduce:transition-none"><MapPin aria-hidden="true" className="size-4" />Find Stations<ArrowUpRight aria-hidden="true" className="size-4" /></Link>
          <Link to="/planner" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-slate-700 px-5 py-3 text-sm font-semibold transition-colors hover:bg-slate-800 motion-reduce:transition-none"><Route aria-hidden="true" className="size-4" />Charging Planner</Link>
        </div>
        <p className="mt-5 text-xs leading-relaxed text-slate-400">In development. Station discovery and planning tools are coming soon.</p>
      </div>
      <div className="rounded-3xl border border-teal-300/15 bg-gradient-to-br from-teal-300/10 via-slate-900 to-slate-900 p-6 sm:p-8">
        <div className="flex items-center justify-between gap-4"><BatteryCharging aria-hidden="true" className="size-8 shrink-0 text-teal-300" /><span className="text-xs font-medium tracking-widest text-slate-400">BUILT AROUND YOUR DRIVE</span></div>
        <h2 className="mt-10 text-2xl font-semibold tracking-tight">Two tools. One journey.</h2>
        <p className="mt-3 text-sm leading-relaxed text-slate-400">From finding a place to plug in to planning your next charge.</p>
        <div className="mt-8 space-y-6">
          <div className="border-t border-white/10 pt-6"><h3 className="flex items-center gap-3 font-medium"><MapPin aria-hidden="true" className="size-5 shrink-0 text-teal-300" />Discover your next stop</h3><p className="mt-2 text-sm leading-relaxed text-slate-400">Station exploration and interactive maps, coming soon.</p></div>
          <div className="border-t border-white/10 pt-6"><h3 className="flex items-center gap-3 font-medium"><Route aria-hidden="true" className="size-5 shrink-0 text-teal-300" />Plan with more clarity</h3><p className="mt-2 text-sm leading-relaxed text-slate-400">Charging time, energy, and cost estimates, coming soon.</p></div>
        </div>
      </div>
    </section>
  )
}
