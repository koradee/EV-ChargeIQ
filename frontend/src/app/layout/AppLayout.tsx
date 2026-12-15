import { useEffect, useRef } from "react"
import { Outlet, useLocation } from "react-router"
import AppHeader from "./AppHeader"

const titles: Record<string, string> = {
  "/stations": "Find Stations", "/planner": "Charging Planner", "/sessions": "My Charging Sessions",
  "/login": "Sign in", "/register": "Create account", "/verify-email": "Verify email",
  "/forgot-password": "Forgot password", "/reset-password": "Reset password", "/account": "Account settings",
}

export default function AppLayout() {
  const location = useLocation()
  const mainRef = useRef<HTMLElement>(null)
  const previousLocation = useRef(location)

  useEffect(() => {
    const title = titles[location.pathname] ?? "Home"
    document.title = `${title} | EV ChargeIQ`
    if (previousLocation.current !== location) {
      mainRef.current?.focus()
      window.scrollTo(0, 0)
      previousLocation.current = location
    }
  }, [location])

  return (
    <div className="flex min-h-dvh flex-col bg-[#08111f] text-slate-50">
      <a href="#main-content" className="sr-only z-50 rounded-lg bg-teal-300 p-3 text-slate-950 focus:not-sr-only focus:absolute focus:left-5 focus:top-3">Skip to content</a>
      <AppHeader key={location.key} />
      <main id="main-content" ref={mainRef} tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-5 py-12 focus:outline-none sm:px-8 sm:py-20">
        <Outlet />
      </main>
      <footer className="border-t border-white/10">
        <div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-2 px-5 py-6 text-xs text-slate-400 sm:px-8"><span>EV ChargeIQ</span><span>A clearer path to EV charging.</span></div>
      </footer>
    </div>
  )
}
