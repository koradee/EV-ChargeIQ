import { useEffect, useId, useRef, useState } from "react"
import { Link, NavLink, useNavigate } from "react-router"
import { ChevronDown, ClipboardList, LogIn, LogOut, MonitorSmartphone, RotateCcw, Settings, UserPlus, UserRound } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/features/auth/useAuth"
import { describeAuthError } from "@/features/auth/lib/errors"
import type { AuthUser } from "@/features/auth/types"

const itemClass = "flex min-h-11 w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-200 hover:bg-white/5 hover:text-white focus-visible:outline-2 focus-visible:outline-teal-300 disabled:opacity-50"

/**
 * Account controls for the header. Shows nothing misleading while the sign-in
 * state is loading (a fixed-size placeholder prevents layout shift) and
 * nothing at all when accounts are unavailable or disabled.
 */
export default function AccountArea({ onNavigate }: { onNavigate?: () => void }) {
  const { state, retry } = useAuth()
  switch (state.status) {
    case "unavailable":
    case "disabled":
      return null
    case "loading":
      return <div aria-hidden="true" data-testid="account-placeholder" className="h-11 w-full rounded-lg bg-white/[0.03] md:w-40" />
    case "error":
      return (
        <Button variant="ghost" className="min-h-11 justify-start gap-2 px-4 text-sm text-amber-200 hover:bg-white/5" onClick={retry}>
          <RotateCcw aria-hidden="true" className="size-4" />Retry sign-in check
        </Button>
      )
    case "anonymous":
      return (
        <div className="flex flex-col gap-1 md:flex-row md:items-center md:gap-2">
          <NavLink to="/login" onClick={onNavigate} className={({ isActive }) => `flex min-h-11 items-center gap-2 rounded-lg px-4 py-3 text-sm font-medium ${isActive ? "bg-teal-400/10 text-teal-300" : "text-slate-300 hover:bg-white/5 hover:text-white"}`}>
            <LogIn aria-hidden="true" className="size-4" />Sign in
          </NavLink>
          {/* Hidden only between tablet and wide desktop to keep one header row; the sign-in page links to registration. */}
          <Link to="/register" onClick={onNavigate} className="flex min-h-11 items-center justify-center gap-2 rounded-lg bg-teal-300 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-teal-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-300 md:hidden xl:flex">
            <UserPlus aria-hidden="true" className="size-4" />Create account
          </Link>
        </div>
      )
    case "authenticated":
      return <AccountMenu user={state.user} onNavigate={onNavigate} />
  }
}

function AccountMenu({ user, onNavigate }: { user: AuthUser; onNavigate?: () => void }) {
  const { signOut } = useAuth()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<"one" | "all" | null>(null)
  const [error, setError] = useState("")
  const panelId = useId()
  const container = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: MouseEvent) => {
      if (container.current && !container.current.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", closeOutside)
    return () => document.removeEventListener("mousedown", closeOutside)
  }, [open])

  async function end(everywhere: boolean) {
    if (busy) return
    setBusy(everywhere ? "all" : "one")
    setError("")
    try {
      await signOut({ everywhere })
      onNavigate?.()
      navigate("/", { replace: true })
    } catch (failure) {
      setError(`Couldn't sign out. ${describeAuthError(failure, "logout").message}`)
      setBusy(null)
    }
  }

  return (
    <div ref={container} className="relative" onKeyDown={event => {
      if (event.key === "Escape" && open) {
        event.stopPropagation()
        setOpen(false)
        toggle.current?.focus()
      }
    }}>
      <Button ref={toggle} variant="ghost" aria-expanded={open} aria-controls={panelId} aria-label={`Account menu for ${user.email}`} onClick={() => setOpen(!open)}
        className="min-h-11 w-full justify-start gap-2 rounded-lg border border-white/10 px-3 text-sm text-slate-200 hover:bg-white/5 hover:text-white aria-expanded:bg-white/10 aria-expanded:text-white md:w-auto">
        <span className="flex size-7 items-center justify-center rounded-full bg-teal-300/15 text-teal-200"><UserRound aria-hidden="true" className="size-4" /></span>
        {/* Compact on mid-size screens so the navigation stays on one line; the label and panel always carry the email. */}
        <span className="max-w-[14rem] truncate md:hidden xl:inline xl:max-w-[10rem]">{user.email}</span>
        <ChevronDown aria-hidden="true" className={`size-4 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />
      </Button>
      <div id={panelId} hidden={!open}
        className="mt-2 w-full rounded-xl border border-white/10 bg-slate-900 p-2 shadow-2xl shadow-black/40 md:absolute md:right-0 md:z-50 md:w-72">
        <p className="px-3 py-2 text-xs text-slate-400">Signed in as<span className="mt-0.5 block break-all text-sm font-medium text-slate-100">{user.email}</span></p>
        <div className="my-1 border-t border-white/10" />
        <Link to="/sessions" onClick={() => { setOpen(false); onNavigate?.() }} className={itemClass}><ClipboardList aria-hidden="true" className="size-4" />My Sessions</Link>
        <Link to="/account" onClick={() => { setOpen(false); onNavigate?.() }} className={itemClass}><Settings aria-hidden="true" className="size-4" />Account settings</Link>
        <button type="button" className={itemClass} disabled={busy !== null} onClick={() => void end(false)}>
          <LogOut aria-hidden="true" className="size-4" />{busy === "one" ? "Signing out…" : "Sign out"}
        </button>
        <button type="button" className={itemClass} disabled={busy !== null} onClick={() => void end(true)}>
          <MonitorSmartphone aria-hidden="true" className="size-4" />{busy === "all" ? "Signing out everywhere…" : "Sign out of all devices"}
        </button>
        {error && <p role="alert" className="px-3 py-2 text-sm text-rose-300">{error}</p>}
      </div>
    </div>
  )
}
