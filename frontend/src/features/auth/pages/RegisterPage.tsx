import { useRef, useState, type FormEvent } from "react"
import { Link, Navigate, useLocation } from "react-router"
import { MailCheck, UserPlus } from "lucide-react"
import { register } from "@/features/auth/api/auth"
import { useAuth } from "@/features/auth/useAuth"
import { describeAuthError } from "@/features/auth/lib/errors"
import { passwordLength, PASSWORD_MAX, PASSWORD_MIN } from "@/features/auth/lib/password"
import { readReturnPath } from "@/features/auth/lib/returnTo"
import { AccountsUnavailable, AuthCard, AuthCheckStatus, AuthDisabledNotice, DevOutboxHint, Notice, PasswordField, SubmitButton, TextField } from "@/features/auth/components/AuthUi"
import ResendVerification from "@/features/auth/components/ResendVerification"

type Errors = { email?: string; password?: string; confirm?: string }

export default function RegisterPage() {
  const { state } = useAuth()
  const location = useLocation()
  const returnTo = readReturnPath(location.state, location.search)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [errors, setErrors] = useState<Errors>({})
  const [problem, setProblem] = useState("")
  const [busy, setBusy] = useState(false)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const pending = useRef(false)
  const form = useRef<HTMLFormElement>(null)

  if (state.status === "unavailable") return <AccountsUnavailable />
  if (state.status === "disabled") return <AuthDisabledNotice />
  if (state.status === "authenticated") return <Navigate to={returnTo} replace />
  if (state.status === "loading") return <AuthCard eyebrow="ACCOUNT" title="Create your account"><AuthCheckStatus status="loading" /></AuthCard>

  if (sentTo) {
    return (
      <AuthCard eyebrow="ACCOUNT" title="Check your email" description="Email verification is required before you can sign in.">
        <div className="space-y-5">
          <Notice tone="success">
            <p className="flex items-center gap-2 font-medium"><MailCheck aria-hidden="true" className="size-4" />Registration received</p>
            <p className="mt-1">If this email address can be registered, we've sent a verification link to it. Open the link to confirm your address, then sign in. The link expires in 24 hours.</p>
          </Notice>
          {import.meta.env.DEV && <DevOutboxHint />}
          <div>
            <h2 className="text-sm font-semibold text-slate-200">Didn't get it?</h2>
            <div className="mt-3"><ResendVerification email={sentTo} /></div>
          </div>
          <Link to="/login" state={{ from: returnTo }} className="inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-slate-600 px-4 text-sm font-medium text-slate-100 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-teal-300">Go to sign in</Link>
        </div>
      </AuthCard>
    )
  }

  function validate(address: string): Errors {
    const found: Errors = {}
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) found.email = "Enter a valid email address."
    const length = passwordLength(password)
    if (length < PASSWORD_MIN) found.password = `Use at least ${PASSWORD_MIN} characters (currently ${length}).`
    else if (length > PASSWORD_MAX) found.password = `Use ${PASSWORD_MAX} characters or fewer (currently ${length}).`
    if (!confirm) found.confirm = "Enter the same password again."
    else if (confirm !== password) found.confirm = "The passwords don't match."
    return found
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (pending.current) return
    const address = email.trim()
    const found = validate(address)
    setErrors(found)
    const first = (["email", "password", "confirm"] as const).find(key => found[key])
    if (first) { form.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus(); return }
    pending.current = true
    setBusy(true)
    setProblem("")
    try {
      await register(address, password)
      setPassword("")
      setConfirm("")
      setSentTo(address)
    } catch (error) {
      const described = describeAuthError(error, "register")
      if (described.field) setErrors({ [described.field]: described.message })
      else setProblem(described.message)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <AuthCard eyebrow="ACCOUNT" title="Create your account" description="Keep a private record of your charging sessions. You'll confirm your email address before signing in.">
      <div className="space-y-4">
        <form ref={form} onSubmit={submit} noValidate className="space-y-5">
          <TextField label="Email address" type="email" name="email" autoComplete="email" inputMode="email" spellCheck={false} autoCapitalize="none"
            value={email} onChange={event => setEmail(event.target.value)} error={errors.email} required disabled={busy} />
          <PasswordField label="Password" name="password" autoComplete="new-password"
            value={password} onChange={event => setPassword(event.target.value)} error={errors.password} required disabled={busy}
            hint={<>
              <p>Use {PASSWORD_MIN}–{PASSWORD_MAX} characters. A few unrelated words make a strong, memorable passphrase; spaces and emoji are fine.</p>
              <p className="mt-1">No special symbols are required. Very common passwords are rejected. A password manager works great here.</p>
            </>} />
          <PasswordField label="Confirm password" name="confirm" autoComplete="new-password"
            value={confirm} onChange={event => setConfirm(event.target.value)} error={errors.confirm} required disabled={busy} />
          {problem && <Notice tone="error">{problem}</Notice>}
          <SubmitButton busy={busy} busyLabel="Creating account…"><UserPlus aria-hidden="true" className="size-4" />Create account</SubmitButton>
        </form>
        <p className="text-sm text-slate-400">Already have an account? <Link to="/login" state={{ from: returnTo }} className="font-medium text-teal-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-teal-300">Sign in</Link></p>
      </div>
    </AuthCard>
  )
}
