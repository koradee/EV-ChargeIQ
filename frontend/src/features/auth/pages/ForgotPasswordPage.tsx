import { useRef, useState, type FormEvent } from "react"
import { Link } from "react-router"
import { KeyRound, MailCheck } from "lucide-react"
import { forgotPassword } from "@/features/auth/api/auth"
import { useAuth } from "@/features/auth/useAuth"
import { describeAuthError } from "@/features/auth/lib/errors"
import { AccountsUnavailable, AuthCard, AuthDisabledNotice, DevOutboxHint, Notice, SubmitButton, TextField } from "@/features/auth/components/AuthUi"

const GENERIC_SENT = "If an account exists for this email address, we've sent a link to reset its password. The link expires in 30 minutes and can be used once."

/** Always shows the same message, so it never reveals whether an address has an account. */
export default function ForgotPasswordPage() {
  const { state } = useAuth()
  const [email, setEmail] = useState("")
  const [error, setError] = useState("")
  const [problem, setProblem] = useState("")
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const input = useRef<HTMLFormElement>(null)

  if (state.status === "unavailable") return <AccountsUnavailable />
  if (state.status === "disabled") return <AuthDisabledNotice />

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (pending.current) return
    const address = email.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      setError("Enter the email address for your account.")
      input.current?.querySelector<HTMLInputElement>('[name="email"]')?.focus()
      return
    }
    pending.current = true
    setBusy(true)
    setError("")
    setProblem("")
    try {
      await forgotPassword(address)
      setSent(true)
    } catch (failure) {
      const described = describeAuthError(failure, "forgot")
      if (described.field === "email") setError(described.message)
      else setProblem(described.message)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  if (sent) {
    return (
      <AuthCard eyebrow="ACCOUNT" title="Check your email">
        <div className="space-y-5">
          <Notice tone="success"><p className="flex items-center gap-2 font-medium"><MailCheck aria-hidden="true" className="size-4" />Request received</p><p className="mt-1">{GENERIC_SENT}</p></Notice>
          {import.meta.env.DEV && <DevOutboxHint />}
          <p className="text-sm text-slate-400">Didn't get it? Wait a minute, then <button type="button" onClick={() => setSent(false)} className="font-medium text-teal-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-teal-300">try again</button>.</p>
          <Link to="/login" className="inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-slate-600 px-4 text-sm font-medium text-slate-100 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-teal-300">Back to sign in</Link>
        </div>
      </AuthCard>
    )
  }

  return (
    <AuthCard eyebrow="ACCOUNT" title="Forgot your password?" description="Enter your account's email address and we'll send you a link to choose a new password.">
      <div className="space-y-4">
        <form ref={input} onSubmit={submit} noValidate className="space-y-5">
          <TextField label="Email address" type="email" name="email" autoComplete="email" inputMode="email" spellCheck={false} autoCapitalize="none"
            value={email} onChange={event => setEmail(event.target.value)} error={error} required disabled={busy} />
          {problem && <Notice tone="error">{problem}</Notice>}
          <SubmitButton busy={busy} busyLabel="Sending…"><KeyRound aria-hidden="true" className="size-4" />Send reset link</SubmitButton>
        </form>
        <p className="text-sm text-slate-400">Remembered it? <Link to="/login" className="font-medium text-teal-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-teal-300">Back to sign in</Link></p>
      </div>
    </AuthCard>
  )
}
