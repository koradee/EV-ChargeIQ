import { useEffect, useRef, useState, type FormEvent } from "react"
import { Link, useLocation, useNavigate } from "react-router"
import { CheckCircle2, KeyRound } from "lucide-react"
import { resetPassword } from "@/features/auth/api/auth"
import { useAuth } from "@/features/auth/useAuth"
import { describeAuthError } from "@/features/auth/lib/errors"
import { passwordLength, PASSWORD_MAX, PASSWORD_MIN } from "@/features/auth/lib/password"
import { readVerificationToken } from "@/features/auth/lib/verificationToken"
import { AccountsUnavailable, AuthCard, AuthDisabledNotice, Notice, PasswordField, SubmitButton } from "@/features/auth/components/AuthUi"

type Errors = { password?: string; confirm?: string }

/**
 * Reset links look like /reset-password#token=…  As on the verification page,
 * the token is read once, removed from the address bar and history straight
 * away, kept only in memory, never rendered, stored or logged, and sent only
 * when the user submits a new password (so StrictMode cannot duplicate it).
 * A network failure keeps the token so the user can try again in this tab.
 * Resetting never signs the user in.
 */
export default function ResetPasswordPage() {
  const auth = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [initialToken] = useState(() => readVerificationToken(location.hash))
  const token = useRef<string | null>(initialToken)
  const [stage, setStage] = useState<"form" | "missing" | "rejected" | "done">(initialToken ? "form" : "missing")
  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [errors, setErrors] = useState<Errors>({})
  const [problem, setProblem] = useState("")
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const stripped = useRef(false)
  const form = useRef<HTMLFormElement>(null)

  useEffect(() => {
    if (stripped.current) return
    stripped.current = true
    if (location.hash) navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null })
    // Runs once per mount; StrictMode's second run is ignored via `stripped`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (auth.state.status === "unavailable") return <AccountsUnavailable />
  if (auth.state.status === "disabled") return <AuthDisabledNotice />

  async function submit(event: FormEvent) {
    event.preventDefault()
    const value = token.current
    if (pending.current || !value) return
    const found: Errors = {}
    const length = passwordLength(password)
    if (length < PASSWORD_MIN) found.password = `Use at least ${PASSWORD_MIN} characters (currently ${length}).`
    else if (length > PASSWORD_MAX) found.password = `Use ${PASSWORD_MAX} characters or fewer (currently ${length}).`
    if (!confirm) found.confirm = "Enter the same password again."
    else if (confirm !== password) found.confirm = "The passwords don't match."
    setErrors(found)
    const first = (["password", "confirm"] as const).find(key => found[key])
    if (first) { form.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus(); return }
    pending.current = true
    setBusy(true)
    setProblem("")
    try {
      await resetPassword(value, password)
      token.current = null
      setPassword("")
      setConfirm("")
      setStage("done")
      // Every session of that account was revoked; re-check this browser's sign-in state.
      if (auth.state.status === "authenticated") auth.retry()
    } catch (failure) {
      const described = describeAuthError(failure, "reset")
      if (described.tokenRejected) {
        token.current = null
        setPassword("")
        setConfirm("")
        setStage("rejected")
      } else if (described.field === "password") {
        setErrors({ password: described.message })
      } else {
        setProblem(`${described.message} Your link is still held in this tab; you can try again.`)
      }
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  if (stage === "done") {
    return (
      <AuthCard eyebrow="PASSWORD RESET" title="Password changed">
        <div className="space-y-5">
          <Notice tone="success"><p className="flex items-center gap-2"><CheckCircle2 aria-hidden="true" className="size-4" />Your password has been reset and every device was signed out.</p></Notice>
          <Link to="/login" className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-teal-300 px-4 text-sm font-semibold text-slate-950 hover:bg-teal-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-300">Continue to sign in</Link>
        </div>
      </AuthCard>
    )
  }

  if (stage !== "form") {
    return (
      <AuthCard eyebrow="PASSWORD RESET" title={stage === "rejected" ? "This link can't be used" : "Open your reset link"}
        description={stage === "rejected" ? undefined : "To reset your password, open the link from the email we sent you."}>
        <div className="space-y-5">
          {stage === "rejected" && <Notice tone="error">This password reset link is invalid, has expired, or was already used. Request a new one.</Notice>}
          <Link to="/forgot-password" className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-teal-300 px-4 text-sm font-semibold text-slate-950 hover:bg-teal-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-300">Request a new reset link</Link>
          <p className="text-sm text-slate-400">Remembered it? <Link to="/login" className="font-medium text-teal-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-teal-300">Sign in</Link></p>
        </div>
      </AuthCard>
    )
  }

  return (
    <AuthCard eyebrow="PASSWORD RESET" title="Choose a new password" description="Choosing a new password signs you out on every device.">
      <form ref={form} onSubmit={submit} noValidate className="space-y-5">
        <PasswordField label="New password" name="password" autoComplete="new-password"
          value={password} onChange={event => setPassword(event.target.value)} error={errors.password} required disabled={busy}
          hint={<p>Use {PASSWORD_MIN}–{PASSWORD_MAX} characters. A few unrelated words make a strong passphrase; no special symbols are required.</p>} />
        <PasswordField label="Confirm new password" name="confirm" autoComplete="new-password"
          value={confirm} onChange={event => setConfirm(event.target.value)} error={errors.confirm} required disabled={busy} />
        {problem && <Notice tone="error">{problem}</Notice>}
        <SubmitButton busy={busy} busyLabel="Saving…"><KeyRound aria-hidden="true" className="size-4" />Reset password</SubmitButton>
      </form>
    </AuthCard>
  )
}
