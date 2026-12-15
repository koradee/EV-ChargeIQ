import { useEffect, useRef, useState } from "react"
import { Link, useLocation, useNavigate } from "react-router"
import { CheckCircle2, Loader2, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { verifyEmail } from "@/features/auth/api/auth"
import { describeAuthError } from "@/features/auth/lib/errors"
import { readVerificationToken } from "@/features/auth/lib/verificationToken"
import { AccountsUnavailable, AuthCard, DevOutboxHint, Notice } from "@/features/auth/components/AuthUi"
import ResendVerification from "@/features/auth/components/ResendVerification"
import { accountFeaturesEnabled } from "@/lib/localDevelopment"

type VerifyState =
  | { status: "missing" }
  | { status: "verifying" }
  | { status: "verified" }
  | { status: "rejected"; message: string }
  | { status: "retryable"; message: string }

/**
 * Verification links look like /verify-email#token=…  The fragment never
 * reaches any server. The token is read once, kept only in memory (a ref),
 * removed from the address bar and history immediately, submitted once
 * (StrictMode-safe), and never rendered, stored or logged.
 */
export default function VerifyEmailPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const available = accountFeaturesEnabled()
  // Pure read during the first render; StrictMode's repeated initializer returns the same value.
  const [initialToken] = useState(() => readVerificationToken(location.hash))
  const token = useRef<string | null>(initialToken)
  const [state, setState] = useState<VerifyState>(() => (initialToken ? { status: "verifying" } : { status: "missing" }))
  const started = useRef(false)
  const alive = useRef(false)
  const inFlight = useRef(false)

  async function submit() {
    const value = token.current
    if (!value || inFlight.current) return
    inFlight.current = true
    try {
      await verifyEmail(value)
      token.current = null
      if (alive.current) setState({ status: "verified" })
    } catch (error) {
      const problem = describeAuthError(error, "verify")
      // A rejected token can never succeed; a network or busy error can be retried with the same token.
      if (problem.tokenRejected) token.current = null
      if (alive.current) setState(problem.tokenRejected ? { status: "rejected", message: problem.message } : { status: "retryable", message: problem.message })
    } finally {
      inFlight.current = false
    }
  }

  useEffect(() => {
    alive.current = true
    if (!started.current) {
      started.current = true
      if (location.hash) navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null })
      if (available && token.current) void submit()
    }
    return () => { alive.current = false }
    // Runs once per mount; StrictMode's second run is ignored via `started`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function retry() {
    setState({ status: "verifying" })
    void submit()
  }

  if (!available) return <AccountsUnavailable />

  if (state.status === "verified") {
    return (
      <AuthCard eyebrow="EMAIL VERIFICATION" title="Email verified">
        <div className="space-y-5">
          <Notice tone="success"><p className="flex items-center gap-2"><CheckCircle2 aria-hidden="true" className="size-4" />Your email address is confirmed. You can now sign in.</p></Notice>
          <Link to="/login" className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-teal-300 px-4 text-sm font-semibold text-slate-950 hover:bg-teal-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-300">Continue to sign in</Link>
        </div>
      </AuthCard>
    )
  }

  if (state.status === "verifying") {
    return (
      <AuthCard eyebrow="EMAIL VERIFICATION" title="Verifying your email">
        <p role="status" className="flex items-center gap-2 text-sm text-slate-300"><Loader2 aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />Confirming your email address…</p>
      </AuthCard>
    )
  }

  if (state.status === "retryable") {
    return (
      <AuthCard eyebrow="EMAIL VERIFICATION" title="We couldn't finish verifying">
        <div className="space-y-5">
          <Notice tone="error">{state.message}</Notice>
          <p className="text-sm text-slate-400">Your link is still held in this tab only. Keep the tab open and try again.</p>
          <Button className="min-h-11 w-full border border-slate-600 bg-slate-900 text-slate-100 hover:bg-slate-800" onClick={retry}><RotateCcw aria-hidden="true" className="size-4" />Try again</Button>
        </div>
      </AuthCard>
    )
  }

  const rejected = state.status === "rejected"
  return (
    <AuthCard eyebrow="EMAIL VERIFICATION" title={rejected ? "This link can't be used" : "Open your verification link"}
      description={rejected ? undefined : "To verify your email address, open the link from the email we sent you."}>
      <div className="space-y-5">
        {rejected && <Notice tone="error">{state.message} Request a new link below.</Notice>}
        {import.meta.env.DEV && <DevOutboxHint />}
        <div>
          <h2 className="text-sm font-semibold text-slate-200">Need a new link?</h2>
          <div className="mt-3"><ResendVerification /></div>
        </div>
        <p className="text-sm text-slate-400">Already verified? <Link to="/login" className="font-medium text-teal-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-teal-300">Sign in</Link></p>
      </div>
    </AuthCard>
  )
}
