import { useId, useState, type InputHTMLAttributes, type ReactNode } from "react"
import { AlertTriangle, Eye, EyeOff, Inbox, Info, Loader2, RotateCcw, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"

export function AuthCard({ eyebrow, title, description, children, wide = false }: { eyebrow: string; title: string; description?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <section aria-labelledby="auth-heading" className={`mx-auto w-full ${wide ? "max-w-2xl" : "max-w-md"}`}>
      <div className="rounded-3xl border border-teal-300/15 bg-gradient-to-br from-teal-300/10 via-slate-900 to-slate-900 p-6 shadow-2xl shadow-black/30 sm:p-8">
        <p className="flex items-center gap-2 text-xs font-semibold tracking-[0.2em] text-teal-300"><ShieldCheck aria-hidden="true" className="size-4" />{eyebrow}</p>
        <h1 id="auth-heading" className="mt-4 text-3xl font-semibold tracking-tight">{title}</h1>
        {description && <div className="mt-3 text-sm leading-relaxed text-slate-400">{description}</div>}
        <div className="mt-6">{children}</div>
      </div>
    </section>
  )
}

const inputClass = "mt-2 min-h-11 w-full min-w-0 rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-300 disabled:opacity-50 aria-invalid:border-rose-300/70"

type FieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "className"> & { label: string; hint?: ReactNode; error?: string }

export function TextField({ label, hint, error, ...input }: FieldProps) {
  const id = useId()
  const describedBy = [hint ? `${id}-hint` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="text-sm font-medium text-slate-200">{label}</label>
      <input id={id} className={inputClass} aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...input} />
      {hint && <p id={`${id}-hint`} className="mt-2 text-xs leading-relaxed text-slate-400">{hint}</p>}
      {error && <p id={`${id}-error`} className="mt-2 text-sm text-rose-300">{error}</p>}
    </div>
  )
}

export function PasswordField({ label, hint, error, ...input }: Omit<FieldProps, "type">) {
  const id = useId()
  const [visible, setVisible] = useState(false)
  const describedBy = [hint ? `${id}-hint` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="text-sm font-medium text-slate-200">{label}</label>
      <div className="relative">
        <input id={id} type={visible ? "text" : "password"} className={`${inputClass} pr-14`} aria-invalid={error ? true : undefined} aria-describedby={describedBy} spellCheck={false} autoCapitalize="none" autoCorrect="off" {...input} />
        <button type="button" onClick={() => setVisible(!visible)} aria-pressed={visible} aria-controls={id}
          aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          className="absolute right-1 top-[calc(50%+0.25rem)] flex size-11 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:text-white focus-visible:outline-2 focus-visible:outline-teal-300">
          {visible ? <EyeOff aria-hidden="true" className="size-5" /> : <Eye aria-hidden="true" className="size-5" />}
        </button>
      </div>
      {hint && <div id={`${id}-hint`} className="mt-2 text-xs leading-relaxed text-slate-400">{hint}</div>}
      {error && <p id={`${id}-error`} className="mt-2 text-sm text-rose-300">{error}</p>}
    </div>
  )
}

export function Notice({ tone = "info", children, live = true }: { tone?: "info" | "success" | "warning" | "error"; children: ReactNode; live?: boolean }) {
  const styles = {
    info: "border-sky-300/20 bg-sky-300/5 text-sky-100",
    success: "border-teal-300/25 bg-teal-300/10 text-teal-100",
    warning: "border-amber-300/20 bg-amber-300/5 text-amber-100",
    error: "border-rose-300/25 bg-rose-300/10 text-rose-100",
  }[tone]
  const Icon = tone === "error" || tone === "warning" ? AlertTriangle : tone === "success" ? ShieldCheck : Info
  const role = !live ? undefined : tone === "error" ? "alert" : "status"
  return (
    <div role={role} className={`flex gap-3 rounded-xl border p-4 text-sm leading-relaxed ${styles}`}>
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  )
}

export function SubmitButton({ busy, busyLabel, children }: { busy: boolean; busyLabel: string; children: ReactNode }) {
  return (
    <Button type="submit" disabled={busy} aria-disabled={busy} className="min-h-11 w-full bg-teal-300 text-sm font-semibold text-slate-950 hover:bg-teal-200">
      {busy ? <><Loader2 aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />{busyLabel}</> : children}
    </Button>
  )
}

export function DevOutboxHint() {
  return (
    <Notice tone="info" live={false}>
      <p className="flex items-center gap-2 font-medium"><Inbox aria-hidden="true" className="size-4" />Local development email</p>
      <p className="mt-1">No real email is sent. The backend saves each message as a file in <code className="rounded bg-slate-950 px-1 text-xs">backend/.dev-outbox/</code>. Open the newest file and follow its link in this browser.</p>
    </Notice>
  )
}

export function AuthCheckStatus({ status, message, onRetry }: { status: "loading" | "error"; message?: string; onRetry?: () => void }) {
  if (status === "loading") {
    return <p role="status" className="flex items-center gap-2 rounded-2xl border border-white/10 p-6 text-slate-300"><Loader2 aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />Checking your sign-in…</p>
  }
  return (
    <div className="rounded-2xl border border-rose-300/20 bg-rose-300/5 p-6">
      <p role="alert" className="text-sm leading-relaxed text-slate-200">We couldn't check whether you're signed in. {message}</p>
      <p className="mt-2 text-sm text-slate-400">Station search and the charging planner still work without an account.</p>
      {onRetry && <Button className="mt-4 min-h-11 border border-slate-600 bg-slate-900 text-slate-100 hover:bg-slate-800" onClick={onRetry}><RotateCcw aria-hidden="true" className="size-4" />Try again</Button>}
    </div>
  )
}

export function AccountsUnavailable() {
  return (
    <AuthCard eyebrow="ACCOUNTS" title="Accounts aren't available here yet" description="Sign-in currently works only in the local development build. Public accounts are not enabled.">
      <p className="text-sm leading-relaxed text-slate-300">You can still find charging stations and estimate charging costs without an account.</p>
    </AuthCard>
  )
}

export function AuthDisabledNotice() {
  return (
    <AuthCard eyebrow="ACCOUNTS" title="Accounts are turned off" description="The local backend has not enabled its development-only authentication API.">
      <p className="text-sm leading-relaxed text-slate-300">To try accounts locally, set <code className="rounded bg-slate-950 px-1 text-xs">ENABLE_DEV_AUTH_API=true</code> and the other auth settings in <code className="rounded bg-slate-950 px-1 text-xs">backend/.env</code>, then restart the backend. Station search and the planner work without an account.</p>
    </AuthCard>
  )
}
