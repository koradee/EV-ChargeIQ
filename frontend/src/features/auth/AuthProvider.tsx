import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { getCurrentUser, login, logout, logoutAll } from "@/features/auth/api/auth"
import { AuthContext, type AuthContextValue } from "@/features/auth/authContext"
import { describeAuthError } from "@/features/auth/lib/errors"
import type { AuthState } from "@/features/auth/types"
import { ApiError } from "@/lib/http"
import { accountFeaturesEnabled } from "@/lib/localDevelopment"

function stateAfterFailedCheck(error: unknown): AuthState {
  if (error instanceof ApiError && error.status === 401) return { status: "anonymous" }
  if (error instanceof ApiError && error.status === 403 && error.code !== "csrf_rejected") return { status: "disabled" }
  // Network failures, 503 and malformed replies are *unknown*, never "signed out".
  return { status: "error", message: describeAuthError(error, "check").message }
}

/**
 * Holds the signed-in user in memory only. The session itself lives in an
 * HttpOnly cookie that JavaScript cannot read; nothing is written to storage.
 *
 * `identity` increases whenever the identity may have changed (sign-in,
 * sign-out, expiry, re-check). A response is applied only if no change
 * happened while it was in flight, so a slow /me reply can never restore a
 * previous user.
 */
export default function AuthProvider({ children, onSignedOut }: { children: ReactNode; onSignedOut?: () => void }) {
  const available = accountFeaturesEnabled()
  const [state, setState] = useState<AuthState>(available ? { status: "loading" } : { status: "unavailable" })
  const [checkRequest, setCheckRequest] = useState(0)
  const startedCheck = useRef<number | null>(null)
  const identity = useRef(0)
  const signedOut = useRef(onSignedOut)
  useEffect(() => { signedOut.current = onSignedOut }, [onSignedOut])

  useEffect(() => {
    // One GET /api/auth/me per logical check: StrictMode's second effect run
    // sees the request already started and leaves it to finish.
    if (!available || startedCheck.current === checkRequest) return
    startedCheck.current = checkRequest
    const mine = ++identity.current
    getCurrentUser().then(
      user => { if (identity.current === mine) setState({ status: "authenticated", user }) },
      error => { if (identity.current === mine) setState(stateAfterFailedCheck(error)) },
    )
  }, [available, checkRequest])

  const retry = useCallback(() => {
    identity.current++
    setState({ status: "loading" })
    setCheckRequest(previous => previous + 1)
  }, [])

  const signIn = useCallback(async (email: string, password: string) => {
    const user = await login(email, password)
    identity.current++
    setState({ status: "authenticated", user })
    return user
  }, [])

  const signOut = useCallback(async ({ everywhere = false }: { everywhere?: boolean } = {}) => {
    try {
      await (everywhere ? logoutAll() : logout())
    } catch (error) {
      // An already-invalid session is signed out as far as the server is concerned.
      if (!(error instanceof ApiError && error.status === 401)) throw error
    }
    identity.current++
    signedOut.current?.()
    setState({ status: "anonymous", reason: "signed_out" })
  }, [])

  const expireSession = useCallback(() => {
    identity.current++
    setState({ status: "anonymous", reason: "expired" })
  }, [])

  const endSession = useCallback((reason: "password_changed" | "account_deleted") => {
    identity.current++
    signedOut.current?.()
    setState({ status: "anonymous", reason })
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({ state, retry, signIn, signOut, expireSession, endSession }),
    [state, retry, signIn, signOut, expireSession, endSession],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
