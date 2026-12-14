import { useEffect, useRef, useState } from "react"
import { BatteryCharging, ClipboardList, Home, MapPin, Menu, Route, X } from "lucide-react"
import { Link, NavLink } from "react-router"
import { Button } from "@/components/ui/button"
import AccountArea from "@/features/auth/components/AccountMenu"

const links = [
  { to: "/", label: "Home", icon: Home },
  { to: "/stations", label: "Find Stations", icon: MapPin },
  { to: "/planner", label: "Charging Planner", icon: Route },
  { to: "/sessions", label: "My Sessions", icon: ClipboardList },
]

export default function AppHeader() {
  const [open, setOpen] = useState(false)
  const toggleRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 768px)")
    const closeOnDesktop = () => { if (desktop.matches) setOpen(false) }
    desktop.addEventListener("change", closeOnDesktop)
    return () => desktop.removeEventListener("change", closeOnDesktop)
  }, [])

  return (
    <header className="border-b border-white/10 bg-[#08111f]/95" onKeyDown={(event) => {
      if (event.key === "Escape" && open) {
        setOpen(false)
        toggleRef.current?.focus()
      }
    }}>
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 px-5 py-4 sm:px-8">
        <Link to="/" onClick={() => setOpen(false)} className="flex min-h-11 items-center gap-3 rounded-lg text-lg font-semibold tracking-tight" aria-label="EV ChargeIQ home">
          <span className="flex size-10 items-center justify-center rounded-xl border border-teal-400/25 bg-teal-400/10 text-teal-300"><BatteryCharging aria-hidden="true" className="size-6" /></span>
          <span>EV Charge<span className="text-teal-300">IQ</span></span>
        </Link>
        <Button ref={toggleRef} variant="ghost" size="icon" className="size-11 text-slate-200 hover:bg-slate-800 hover:text-white md:hidden" aria-label={open ? "Close navigation" : "Open navigation"} aria-expanded={open} aria-controls="primary-navigation" onClick={() => setOpen(!open)}>
          {open ? <X aria-hidden="true" className="size-5" /> : <Menu aria-hidden="true" className="size-5" />}
        </Button>
        <nav id="primary-navigation" aria-label="Primary navigation" className={`${open ? "flex" : "hidden"} mt-4 w-full flex-col gap-1 border-t border-white/10 pt-4 md:mt-0 md:flex md:w-auto md:flex-row md:items-center md:border-0 md:pt-0`}>
          {links.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} end={to === "/"} onClick={() => setOpen(false)} className={({ isActive }) => `flex min-h-11 items-center gap-2 rounded-lg px-4 py-3 text-sm font-medium transition-colors motion-reduce:transition-none ${isActive ? "bg-teal-400/10 text-teal-300" : "text-slate-400 hover:bg-white/5 hover:text-white"}`}>
              <Icon aria-hidden="true" className="size-4" />{label}
            </NavLink>
          ))}
          <div className="mt-2 border-t border-white/10 pt-3 md:ml-2 md:mt-0 md:border-0 md:pt-0">
            <AccountArea onNavigate={() => setOpen(false)} />
          </div>
        </nav>
      </div>
    </header>
  )
}
