import { useRef, useState, type FormEvent } from "react"
import { MailCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { resendVerification } from "@/features/auth/api/auth"
import { describeAuthError } from "@/features/auth/lib/errors"
import { Notice, TextField } from "@/features/auth/components/AuthUi"

const GENERIC_SENT = "If this address has an account that still needs verification, we've sent a new link. It expires in 24 hours."

/**
 * Asks the backend to send a new verification link. The reply is always the
 * same generic message, so it never reveals whether an account exists.
 * With `email`, the address is fixed (e.g. just entered on another form);
 * without it, the user types one.
 */
export default function ResendVerification({ email }: { email?: string }) {
  const [typed, setTyped] = useState("")
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ tone: "success" | "error"; message: string } | null>(null)
  const pending = useRef(false)
  const address = (email ?? typed).trim()

  async function send(event?: FormEvent) {
    event?.preventDefault()
    if (pending.current) return
    if (!address.includes("@")) { setResult({ tone: "error", message: "Enter the email address you registered with." }); return }
    pending.current = true
    setBusy(true)
    setResult(null)
    try {
      await resendVerification(address)
      setResult({ tone: "success", message: GENERIC_SENT })
    } catch (error) {
      setResult({ tone: "error", message: describeAuthError(error, "resend").message })
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const button = (
    <Button type={email ? "button" : "submit"} onClick={email ? () => void send() : undefined} disabled={busy}
      className="min-h-11 border border-teal-300/30 bg-transparent text-teal-200 hover:bg-teal-300/10">
      <MailCheck aria-hidden="true" className="size-4" />{busy ? "Sending…" : "Send a new verification link"}
    </Button>
  )
  return (
    <div className="space-y-3">
      {email ? button : (
        <form onSubmit={send} noValidate className="space-y-3" aria-label="Resend verification email">
          <TextField label="Email address" type="email" name="email" autoComplete="email" inputMode="email" value={typed} onChange={event => setTyped(event.target.value)} required />
          {button}
        </form>
      )}
      {result && <Notice tone={result.tone}>{result.message}</Notice>}
    </div>
  )
}
