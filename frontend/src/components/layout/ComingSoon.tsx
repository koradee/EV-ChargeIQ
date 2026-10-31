import type { LucideIcon } from "lucide-react"
import { ArrowLeft } from "lucide-react"
import { Link } from "react-router"

type ComingSoonProps = { eyebrow: string; title: string; description: string; icon: LucideIcon }

export default function ComingSoon({ eyebrow, title, description, icon: Icon }: ComingSoonProps) {
  return (
    <section aria-labelledby="page-heading" className="max-w-3xl">
      <p className="text-xs font-semibold tracking-[0.2em] text-teal-300">{eyebrow}</p>
      <h1 id="page-heading" className="mt-4 text-3xl font-semibold tracking-tight sm:text-5xl">{title}</h1>
      <p className="mt-5 text-lg leading-relaxed text-slate-400">{description}</p>
      <div className="mt-10 rounded-2xl border border-white/10 bg-slate-900/60 p-6 sm:p-10">
        <span className="flex size-12 items-center justify-center rounded-xl bg-teal-400/10 text-teal-300"><Icon aria-hidden="true" className="size-6" /></span>
        <h2 className="mt-6 text-xl font-semibold">Coming soon</h2>
        <p className="mt-3 max-w-lg text-sm leading-relaxed text-slate-400">This feature is still in development. No live station data or charging estimates are available yet.</p>
        <Link to="/" className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-lg text-sm font-medium text-teal-300 hover:text-teal-200"><ArrowLeft aria-hidden="true" className="size-4" />Back to Home</Link>
      </div>
    </section>
  )
}
