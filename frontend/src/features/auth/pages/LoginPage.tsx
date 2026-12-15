import { useRef, useState, type FormEvent } from "react"
import { Link, Navigate, useLocation } from "react-router"
import { LogIn } from "lucide-react"
import { useAuth } from "@/features/auth/useAuth"
import { describeAuthError, type AuthProblem } from "@/features/auth/lib/errors"
import { readRedirectReason, readReturnPath } from "@/features/auth/lib/returnTo"
import { AccountsUnavailable, AuthCard, AuthCheckStatus, AuthDisabledNotice, Notice, PasswordField, SubmitButton, TextField } from "@/features/auth/components/AuthUi"
import ResendVerification from "@/features/auth/components/ResendVerification"

export default function LoginPage() {
  const auth = useAuth()
  const location = useLocation()
  const returnTo = readReturnPath(location.state, location.search)
  const reason = readRedirectReason(location.state)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({})
  const [problem, setProblem] = useState<(AuthProblem & { email: string }) | null>(null)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const form = useRef<HTMLFormElement>(null)

  const { state } = auth
  if (state.status === "unavailable") return <AccountsUnavailable />
  if (state.status === "disabled") return <AuthDisabledNotice />
  // Already signed in (including right after a successful submit): go on, replacing this page in history.
  if (state.status === "authenticated") return <Navigate to={returnTo} replace />
  if (state.status === "loading") return <AuthCard eyebrow="ACCOUNT" title="Sign in"><AuthCheckStatus status="loading" /></AuthCard>

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (pending.current) return
    const address = email.trim()
    const found: typeof errors = {}
    if (!address || !address.includes("@")) found.email = "Enter the email address for your account."
    if (!password) found.password = "Enter your password."
    setErrors(found)
    if (found.email || found.password) {
      form.current?.querySelector<HTMLInputElement>(`[name="${found.email ? "email" : "password"}"]`)?.focus()
      return
    }
    pending.current = true
    setBusy(true)
    setProblem(null)
    try {
      await auth.signIn(address, password)
      // State is now authenticated; the redirect above takes over.
    } catch (error) {
      setProblem({ ...describeAuthError(error, "login"), email: address })
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <AuthCard eyebrow="ACCOUNT" title="Sign in" description="Sign in to see and add to your private charging journal.">
      <div className="space-y-4">
        {reason === "expired" && <Notice tone="warning">Your session has ended. Sign in again to continue.</Notice>}
        {reason === "password_changed" && <Notice tone="success">Your password was changed and every device was signed out. Sign in with your new password.</Notice>}
        {reason === "account_deleted" && <Notice tone="success">Your account and its charging history were deleted.</Notice>}
        {state.status === "error" && <Notice tone="warning">We couldn't confirm your sign-in status. {state.message}</Notice>}
        <form ref={form} onSubmit={submit} noValidate className="space-y-5" aria-describedby={problem ? "login-problem" : undefined}>
          <TextField label="Email address" type="email" name="email" autoComplete="username" inputMode="email" spellCheck={false} autoCapitalize="none"
            value={email} onChange={event => setEmail(event.target.value)} error={errors.email} required disabled={busy} />
          <div>
            <PasswordField label="Password" name="password" autoComplete="current-password"
              value={password} onChange={event => setPassword(event.target.value)} error={errors.password} required disabled={busy} />
            <p className="mt-2 text-right text-sm"><Link to="/forgot-password" className="font-medium text-teal-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-teal-300">Forgot password?</Link></p>
          </div>
          <div id="login-problem" className="space-y-3">
            {problem && <Notice tone="error">{problem.message}</Notice>}
            {problem?.needsVerification && <ResendVerification email={problem.email} />}
          </div>
          <SubmitButton busy={busy} busyLabel="Signing in…"><LogIn aria-hidden="true" className="size-4" />Sign in</SubmitButton>
        </form>
        <p className="text-sm text-slate-400">New to EV ChargeIQ? <Link to="/register" state={{ from: returnTo }} className="font-medium text-teal-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-teal-300">Create an account</Link></p>
      </div>
    </AuthCard>
  )
}
