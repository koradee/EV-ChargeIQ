import { useRef, useState, type FormEvent, type ReactNode } from "react"
import { useNavigate } from "react-router"
import { AlertTriangle, BadgeCheck, KeyRound, MonitorSmartphone, Trash2, UserRound } from "lucide-react"
import { Button } from "@/components/ui/button"
import { changePassword, deleteAccount } from "@/features/auth/api/auth"
import { useAuth } from "@/features/auth/useAuth"
import { describeAuthError } from "@/features/auth/lib/errors"
import { passwordLength, PASSWORD_MAX, PASSWORD_MIN } from "@/features/auth/lib/password"
import { Notice, PasswordField, SubmitButton, TextField } from "@/features/auth/components/AuthUi"
import type { AuthUser } from "@/features/auth/types"
import { ApiError } from "@/lib/http"

const UNKNOWN_RESULT = "We couldn't confirm the result because the server couldn't be reached."

function Section({ id, icon, title, description, children, danger = false }: { id: string; icon: ReactNode; title: string; description: ReactNode; children: ReactNode; danger?: boolean }) {
  return (
    <section aria-labelledby={id} className={`rounded-2xl border p-5 sm:p-6 ${danger ? "border-rose-400/30 bg-rose-400/[0.04]" : "border-white/10 bg-slate-900/60"}`}>
      <h2 id={id} className={`flex items-center gap-2 text-lg font-semibold ${danger ? "text-rose-200" : ""}`}>{icon}{title}</h2>
      <div className="mt-2 text-sm leading-relaxed text-slate-400">{description}</div>
      <div className="mt-5">{children}</div>
    </section>
  )
}

function formatDate(value: string | null) {
  return value ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(value)) : null
}

/** Protected account settings. `user` comes from RequireAuth (the server-confirmed session). */
export default function AccountPage({ user }: { user: AuthUser }) {
  const verifiedOn = formatDate(user.email_verified_at)
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <p className="text-xs font-semibold tracking-[0.2em] text-teal-300">ACCOUNT{import.meta.env.DEV ? " · LOCAL DEVELOPMENT" : ""}</p>
        <h1 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">Account settings</h1>
      </div>
      <Section id="account-details" icon={<UserRound aria-hidden="true" className="size-5 text-teal-300" />} title="Your account" description="Signed in with this email address.">
        <dl className="grid gap-4 sm:grid-cols-2">
          <div><dt className="text-xs text-slate-400">Email</dt><dd className="mt-1 break-all font-medium text-slate-100">{user.email}</dd></div>
          <div><dt className="text-xs text-slate-400">Email verification</dt>
            <dd className="mt-1 flex items-center gap-2 font-medium">{verifiedOn
              ? <><BadgeCheck aria-hidden="true" className="size-4 text-teal-300" />Verified on {verifiedOn}</>
              : "Not verified"}</dd></div>
        </dl>
      </Section>
      <ChangePassword email={user.email} />
      <SignOutEverywhere />
      <DeleteAccount />
    </div>
  )
}

function ChangePassword({ email }: { email: string }) {
  const { endSession, expireSession } = useAuth()
  const [current, setCurrent] = useState("")
  const [next, setNext] = useState("")
  const [confirm, setConfirm] = useState("")
  const [errors, setErrors] = useState<{ current?: string; next?: string; confirm?: string }>({})
  const [problem, setProblem] = useState("")
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const form = useRef<HTMLFormElement>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (pending.current) return
    const found: typeof errors = {}
    if (!current) found.current = "Enter your current password."
    const length = passwordLength(next)
    if (length < PASSWORD_MIN) found.next = `Use at least ${PASSWORD_MIN} characters (currently ${length}).`
    else if (length > PASSWORD_MAX) found.next = `Use ${PASSWORD_MAX} characters or fewer (currently ${length}).`
    else if (next.trim().toLowerCase() === email.toLowerCase()) found.next = "Don't use your email address as your password."
    if (!confirm) found.confirm = "Enter the new password again."
    else if (confirm !== next) found.confirm = "The passwords don't match."
    setErrors(found)
    const first = (["current", "next", "confirm"] as const).find(key => found[key])
    if (first) { form.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus(); return }
    pending.current = true
    setBusy(true)
    setProblem("")
    try {
      await changePassword(current, next)
      // Confirmed by the server: every session, this one included, is revoked.
      endSession("password_changed")
    } catch (failure) {
      const described = describeAuthError(failure, "change")
      if (described.signedOut) { expireSession(); return }
      if (described.field === "current") setErrors({ current: described.message })
      else if (described.field === "password") setErrors({ next: described.message })
      else if (failure instanceof ApiError && failure.kind === "network") {
        setProblem(`${UNKNOWN_RESULT} Your password may or may not have changed. Try again; if your current password is no longer accepted, sign in with the new one.`)
      } else setProblem(described.message)
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <Section id="change-password" icon={<KeyRound aria-hidden="true" className="size-5 text-teal-300" />} title="Change password"
      description="You'll be signed out on every device, including this one, and can then sign in with your new password.">
      <form ref={form} onSubmit={submit} noValidate className="grid gap-5">
        <PasswordField label="Current password" name="current" autoComplete="current-password" value={current} onChange={event => setCurrent(event.target.value)} error={errors.current} required disabled={busy} />
        <PasswordField label="New password" name="next" autoComplete="new-password" value={next} onChange={event => setNext(event.target.value)} error={errors.next} required disabled={busy}
          hint={<p>Use {PASSWORD_MIN}–{PASSWORD_MAX} characters. A few unrelated words make a strong passphrase; no special symbols are required.</p>} />
        <PasswordField label="Confirm new password" name="confirm" autoComplete="new-password" value={confirm} onChange={event => setConfirm(event.target.value)} error={errors.confirm} required disabled={busy} />
        {problem && <Notice tone="error">{problem}</Notice>}
        <div className="sm:max-w-xs"><SubmitButton busy={busy} busyLabel="Changing password…"><KeyRound aria-hidden="true" className="size-4" />Change password</SubmitButton></div>
      </form>
    </Section>
  )
}

function SignOutEverywhere() {
  const { signOut } = useAuth()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState("")
  async function run() {
    if (busy) return
    setBusy(true)
    setProblem("")
    try {
      await signOut({ everywhere: true })
      navigate("/", { replace: true })
    } catch (failure) {
      setProblem(`Couldn't sign out. ${describeAuthError(failure, "logout").message}`)
      setBusy(false)
    }
  }
  return (
    <Section id="sign-out-everywhere" icon={<MonitorSmartphone aria-hidden="true" className="size-5 text-teal-300" />} title="Signed-in devices"
      description="Sign out of EV ChargeIQ everywhere, for example after using a shared computer.">
      <div className="space-y-3">
        <Button onClick={() => void run()} disabled={busy} className="min-h-11 border border-slate-600 bg-slate-900 text-slate-100 hover:bg-slate-800">
          <MonitorSmartphone aria-hidden="true" className="size-4" />{busy ? "Signing out everywhere…" : "Sign out of all devices"}
        </Button>
        {problem && <Notice tone="error">{problem}</Notice>}
      </div>
    </Section>
  )
}

function DeleteAccount() {
  const { endSession, expireSession } = useAuth()
  const [password, setPassword] = useState("")
  const [confirmation, setConfirmation] = useState("")
  const [errors, setErrors] = useState<{ password?: string; confirmation?: string }>({})
  const [problem, setProblem] = useState("")
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const ready = confirmation === "DELETE" && password.length > 0

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (pending.current || !ready) return
    pending.current = true
    setBusy(true)
    setProblem("")
    setErrors({})
    try {
      await deleteAccount(password, confirmation)
      // Only after the server confirmed: the account and its journal are gone.
      endSession("account_deleted")
    } catch (failure) {
      const described = describeAuthError(failure, "delete")
      if (described.signedOut) { expireSession(); return }
      if (described.field === "current") setErrors({ password: described.message })
      else if (described.field === "confirmation") setErrors({ confirmation: described.message })
      else if (failure instanceof ApiError && failure.kind === "network") {
        setProblem(`${UNKNOWN_RESULT} Your account may or may not have been deleted. Refresh the page to check before trying again.`)
      } else setProblem(described.message)
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <Section id="delete-account" danger icon={<AlertTriangle aria-hidden="true" className="size-5" />} title="Delete account"
      description={<>
        <p>This permanently deletes your account <strong className="text-rose-100">and every charging session in your journal</strong>. It can't be undone, and you'll be signed out everywhere.</p>
        <p className="mt-2">Copies inside database backups made before deletion are not removed by this action; they disappear only when those backups are deleted.</p>
      </>}>
      <form onSubmit={submit} noValidate className="grid gap-5" aria-label="Delete account">
        <PasswordField label="Current password" name="delete-password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} error={errors.password} required disabled={busy} />
        <TextField label='Type "DELETE" to confirm' name="confirmation" autoComplete="off" spellCheck={false} autoCapitalize="characters"
          value={confirmation} onChange={event => setConfirmation(event.target.value)} error={errors.confirmation} required disabled={busy} />
        {problem && <Notice tone="error">{problem}</Notice>}
        <div>
          <Button type="submit" disabled={!ready || busy} className="min-h-11 bg-rose-500 text-sm font-semibold text-white hover:bg-rose-400">
            <Trash2 aria-hidden="true" className="size-4" />{busy ? "Deleting account…" : "Delete my account"}
          </Button>
        </div>
      </form>
    </Section>
  )
}
