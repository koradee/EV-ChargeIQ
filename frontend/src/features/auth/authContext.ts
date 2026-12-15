import { createContext } from "react"
import type { AuthState, AuthUser, SignedOutReason } from "@/features/auth/types"

export type AuthContextValue = {
  state: AuthState
  /** Check the sign-in state again after it could not be determined. */
  retry: () => void
  /** Throws ApiError on failure; on success the state becomes authenticated. */
  signIn: (email: string, password: string) => Promise<AuthUser>
  /** Ends this session (or every session). Throws ApiError if the server could not be told. */
  signOut: (options?: { everywhere?: boolean }) => Promise<void>
  /** Call when a protected request returns 401: the session expired or was revoked. */
  expireSession: () => void
  /** The server confirmed the session is gone (password changed, account deleted). */
  endSession: (reason: Extract<SignedOutReason, "password_changed" | "account_deleted">) => void
}

export const AuthContext = createContext<AuthContextValue | null>(null)
