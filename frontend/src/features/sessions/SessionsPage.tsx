import { useEffect, useRef, useState } from "react"
import { useLocation } from "react-router"
import { ClipboardList, Info, Lock, RotateCcw, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import SessionForm from "@/features/sessions/components/SessionForm"
import { createSession, deleteSession, disabledMessage, isJournalDisabled, listSessions, SessionApiError } from "@/features/sessions/api/sessions"
import type { SessionInput, SessionPage } from "@/features/sessions/types"
import { formatSessionTime } from "@/features/sessions/lib/sessionForm"
import { canRecordSessions, clearPendingStation, readPendingStation, readSessionStation, type SessionStation } from "@/features/sessions/lib/sessionStation"

const actionClass = "min-h-11 border border-slate-600 bg-slate-900 text-slate-100 hover:bg-slate-800"
type ListState = { status: "loading" } | { status: "success"; data: SessionPage } | { status: "error"; message: string; disabled: boolean }
function message(error: unknown) { return error instanceof SessionApiError ? error.message : "Unable to complete the request. Please try again." }

/** The signed-in user whose journal is shown. Supplied by the app's auth guard, never by the client request. */
export type JournalOwner = { id: string; email: string }

function JournalIntro({ children }: { children?: React.ReactNode }) {
  return <>
    <p className="text-xs font-semibold tracking-[0.2em] text-teal-300">CHARGING JOURNAL{import.meta.env.DEV ? " · LOCAL DEVELOPMENT" : ""}</p>
    <h1 id="sessions-heading" className="mt-4 text-3xl font-semibold tracking-tight sm:text-5xl">My Charging Sessions</h1>
    <p className="mt-5 max-w-2xl text-lg leading-relaxed text-slate-400">Keep a manual record of energy delivered, time spent charging, and what you paid.</p>
    {children}
  </>
}

/** Shown where the journal cannot work at all (production builds, non-local hosts). Makes no requests. */
export function SessionsUnavailable() {
  return <section aria-labelledby="sessions-heading">
    <JournalIntro />
    <p className="mt-6 rounded-2xl border border-white/10 p-6 text-slate-300">Session controls are unavailable here. Use the local Vite development server with a locally configured backend. Production builds do not enable this feature.</p>
  </section>
}

export default function SessionsPage({ owner, onUnauthorized }: { owner: JournalOwner; onUnauthorized: () => void }) {
  const location = useLocation()
  const localDevelopment = canRecordSessions()
  // A station chosen before signing in (possibly in another tab) is used once, for this first visit only.
  const [pending] = useState(() => ({ key: location.key, station: readPendingStation() }))
  useEffect(() => { clearPendingStation() }, [])
  const station = readSessionStation(location.state) ?? (pending.key === location.key ? pending.station : null)
  if (!localDevelopment) return <SessionsUnavailable />
  return <section aria-labelledby="sessions-heading">
    <JournalIntro>
      <div className="my-6 space-y-3">
        <div className="flex gap-3 rounded-xl border border-teal-300/20 bg-teal-300/5 p-4 text-sm leading-relaxed text-teal-50"><Lock aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-teal-300" /><p>Your charging history is private to your account. Entries are manually reported and are not verified charging transactions.</p></div>
        {import.meta.env.DEV && <div className="flex gap-3 rounded-xl border border-amber-300/20 bg-amber-300/5 p-4 text-sm leading-relaxed text-amber-100"><Info aria-hidden="true" className="mt-0.5 size-5 shrink-0" /><p>Local development only. The journal needs the backend's development-only session and authentication APIs and is not publicly deployed.</p></div>}
        <p className="text-sm text-slate-400">Signed in as <span className="break-all font-medium text-slate-200">{owner.email}</span></p>
      </div>
    </JournalIntro>
    {/* Keyed by owner: switching accounts discards every piece of the previous user's state. */}
    <LocalSessions key={`${owner.id}:${location.key}`} station={station} onUnauthorized={onUnauthorized} />
  </section>
}

function LocalSessions({ station, onUnauthorized }: { station: SessionStation | null; onUnauthorized: () => void }) {
  const [query, setQuery] = useState({ offset: 0, revision: 0 })
  const [state, setState] = useState<ListState>({ status: "loading" })
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState("")
  const [failure, setFailure] = useState("")
  const mutation = useRef<AbortController | null>(null)
  const read = useRef<AbortController | null>(null)
  const resultsHeading = useRef<HTMLHeadingElement>(null)
  const unauthorized = useRef(onUnauthorized)
  useEffect(() => { unauthorized.current = onUnauthorized }, [onUnauthorized])
  // Unmounting (sign-out, account switch, navigation) aborts every request so no late response can render.
  useEffect(() => () => { mutation.current?.abort(); read.current?.abort() }, [])
  useEffect(() => {
    const controller = new AbortController()
    read.current = controller
    void listSessions(query.offset, controller.signal).then(data => {
      if (!controller.signal.aborted) setState({ status: "success", data })
    }).catch(error => {
      if (controller.signal.aborted) return
      if (error instanceof SessionApiError && error.status === 401) { unauthorized.current(); return }
      setState({ status: "error", message: message(error), disabled: isJournalDisabled(error) })
    })
    return () => controller.abort()
  }, [query])

  function refresh(offset = query.offset) {
    read.current?.abort()
    setState({ status: "loading" })
    setQuery(previous => ({ offset, revision: previous.revision + 1 }))
  }
  async function mutate(operation: (signal: AbortSignal) => Promise<unknown>, success: string, offset: number) {
    if (mutation.current) return false
    const controller = new AbortController()
    mutation.current = controller
    setBusy(true); setFailure(""); setFeedback("")
    read.current?.abort()
    try {
      await operation(controller.signal)
      if (controller.signal.aborted) return false
      setFeedback(success)
      refresh(offset)
      resultsHeading.current?.focus()
      return true
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error instanceof SessionApiError && error.status === 401) { unauthorized.current(); return false }
        setFailure(message(error))
        if (isJournalDisabled(error)) setState({ status: "error", message: disabledMessage, disabled: true })
        else if (error instanceof SessionApiError && error.status === 404) refresh(offset)
      }
      return false
    } finally {
      if (!controller.signal.aborted) { mutation.current = null; setBusy(false) }
    }
  }
  function save(input: SessionInput) { return mutate(signal => createSession(input, signal), "Session saved. The list is sorted by charging date, newest first.", 0) }
  const disabled = state.status === "error" && state.disabled
  return <div className={`grid min-w-0 gap-8 ${disabled ? "" : "xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]"}`}>
    <div className={disabled ? "hidden" : "min-w-0"}>
      {!disabled && <SessionForm busy={busy || state.status !== "success"} onSave={save} station={station} />}
      <p role="status" className="mt-4 text-sm text-teal-200">{feedback}</p>
      {failure && !disabled && <p role="alert" className="mt-4 text-sm text-rose-300">{failure}</p>}
    </div>
    <div className="min-w-0" aria-busy={busy || state.status === "loading"}>
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 ref={resultsHeading} tabIndex={-1} className="rounded text-xl font-semibold focus-visible:outline-2 focus-visible:outline-teal-300">Recorded sessions</h2><Button className={actionClass} disabled={busy || state.status === "loading"} onClick={() => refresh()}><RotateCcw aria-hidden="true" className="size-4" />Refresh</Button></div>
      <p className="mt-2 text-sm text-slate-400">Newest charging date first. Dates shown in local time ({Intl.DateTimeFormat().resolvedOptions().timeZone}).</p>
      {state.status === "loading" && <p role="status" className="mt-6 rounded-2xl border border-white/10 p-8 text-slate-300">Loading sessions…</p>}
      {state.status === "error" && <div className="mt-6 rounded-2xl border border-rose-300/20 bg-rose-300/5 p-6"><p role="alert" className="text-sm leading-relaxed text-slate-200">{state.message}</p><Button className={`${actionClass} mt-4`} onClick={() => { setFailure(""); refresh() }}>Retry loading sessions</Button></div>}
      {state.status === "success" && <>
        <p role="status" className="mt-6 text-sm text-slate-400">{state.data.count} records on this page · Page {query.offset / 10 + 1}</p>
        {state.data.count === 0 && <div className="mt-4 rounded-2xl border border-dashed border-slate-700 p-8 text-center"><ClipboardList aria-hidden="true" className="mx-auto size-8 text-teal-300" /><h3 className="mt-4 font-semibold">{query.offset === 0 ? "No sessions recorded yet" : "No more sessions on this page"}</h3><p className="mt-2 text-sm text-slate-400">{query.offset === 0 ? "Add details from a completed charge to start your journal." : "Return to the previous page or refresh the list."}</p></div>}
        <ul className="mt-4 space-y-4">
          {state.data.sessions.map(item => <li key={item.id} className="min-w-0 rounded-2xl border border-white/10 bg-slate-900/60 p-4 sm:p-5">
            <h3 className="break-words text-lg font-semibold">{item.station_name}</h3>
            <p className="mt-2 text-sm text-slate-400"><time dateTime={item.charged_at}>{formatSessionTime(item.charged_at)}</time> · local time</p>
            <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div><dt className="text-xs text-slate-400">Energy delivered</dt><dd className="mt-1 break-words font-medium text-teal-200">{item.energy_kwh} kWh</dd></div>
              <div><dt className="text-xs text-slate-400">Duration</dt><dd className="mt-1 break-words font-medium">{item.duration_minutes} min</dd></div>
              <div><dt className="text-xs text-slate-400">Total paid</dt><dd className="mt-1 break-words font-medium">{new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(Number(item.total_cost_inr))}</dd></div>
            </dl>
            {item.notes && <details className="mt-3 text-sm text-slate-300"><summary className="min-h-11 cursor-pointer rounded py-3 focus-visible:outline-2 focus-visible:outline-teal-300">Notes</summary><p className="whitespace-pre-wrap break-words">{item.notes}</p></details>}
            {item.external_station_id != null && <p className="mt-4 text-xs text-slate-400">Open Charge Map station ID: {item.external_station_id}</p>}
            <Button disabled={busy} className="mt-3 min-h-11 border border-rose-300/20 bg-transparent text-rose-300 hover:bg-rose-300/10" aria-label={`Delete session at ${item.station_name}`} onClick={() => {
              if (window.confirm(`Delete the recorded session at ${item.station_name} on ${formatSessionTime(item.charged_at)} (local time)? This cannot be undone.`)) {
                void mutate(signal => deleteSession(item.id, signal), "Session deleted.", state.data.count === 1 ? Math.max(0, query.offset - 10) : query.offset)
              }
            }}><Trash2 aria-hidden="true" className="size-4" />Delete</Button>
          </li>)}
        </ul>
        {(query.offset > 0 || state.data.count === 10) && <nav aria-label="Session pagination" className="mt-6 flex flex-wrap gap-3">
          <Button className={actionClass} disabled={busy || query.offset === 0} onClick={() => refresh(query.offset - 10)}>Previous page</Button>
          <Button className={actionClass} disabled={busy || state.data.count < 10 || query.offset >= 100000} onClick={() => refresh(query.offset + 10)}>Next page</Button>
        </nav>}
      </>}
    </div>
  </div>
}
