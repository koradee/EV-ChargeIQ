import type { ReactNode } from "react"
import { Navigate, useLocation } from "react-router"
import { useAuth } from "@/features/auth/useAuth"
import { safeReturnPath } from "@/features/auth/lib/returnTo"
import { AuthCheckStatus, AuthDisabledNotice } from "@/features/auth/components/AuthUi"
import type { AuthUser } from "@/features/auth/types"

export type SignedIn = { user: AuthUser; expireSession: () => void }

/**
 * Renders `children` only for a confirmed, signed-in user. While the sign-in
 * state is loading or unknown nothing private is rendered (no flash of
 * protected content). Anonymous visitors are sent to /login with a validated
 * return path; after signing out they go home instead.
 *
 * This is a convenience for the UI only: the backend authorizes every request.
 */
export default function RequireAuth({ children, unavailable }: { children: (session: SignedIn) => ReactNode; unavailable: ReactNode }) {
  const { state, retry, expireSession } = useAuth()
  const location = useLocation()
  switch (state.status) {
    case "unavailable":
      return <>{unavailable}</>
    case "loading":
      return <AuthCheckStatus status="loading" />
    case "error":
      return <AuthCheckStatus status="error" message={state.message} onRetry={retry} />
    case "disabled":
      return <AuthDisabledNotice />
    case "anonymous":
      if (state.reason === "signed_out") return <Navigate to="/" replace />
      if (state.reason === "account_deleted") return <Navigate to="/login" replace state={{ reason: "account_deleted" }} />
      return <Navigate to="/login" replace state={{ from: safeReturnPath(location.pathname), ...(state.reason ? { reason: state.reason } : {}) }} />
    case "authenticated":
      return <>{children({ user: state.user, expireSession })}</>
  }
}
