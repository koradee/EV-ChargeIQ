import { StrictMode, type ReactElement } from "react"
import { render } from "@testing-library/react"
import { MemoryRouter, type InitialEntry } from "react-router"
import LocationProbe from "@/test/LocationProbe"
import AuthProvider from "@/features/auth/AuthProvider"
import { AppRoutes } from "@/app/App"
import { clearPendingStation } from "@/features/sessions/lib/sessionStation"
import type { AuthUser } from "@/features/auth/types"

export const alice: AuthUser = {
  id: "0b6f1c3e-6a55-4b1f-9f0e-3c2d1a4b5c6d", email: "alice@example.com",
  email_verified_at: "2026-12-14T09:00:00Z", created_at: "2026-12-14T08:59:00Z",
}
export const bob: AuthUser = {
  id: "7e1a2b3c-4d5e-4f60-8a9b-0c1d2e3f4a5b", email: "bob@example.com",
  email_verified_at: "2026-12-14T09:10:00Z", created_at: "2026-12-14T09:09:00Z",
}
export const meResponse = (user: AuthUser) => ({ user })

/** Render the real routes, layout and AuthProvider (StrictMode by default, like main.tsx). */
export function renderApp(entry: InitialEntry = "/", { strict = true, extra }: { strict?: boolean; extra?: ReactElement } = {}) {
  const tree = (
    <MemoryRouter initialEntries={[entry]}>
      <AuthProvider onSignedOut={clearPendingStation}>
        <AppRoutes />
        <LocationProbe />
        {extra}
      </AuthProvider>
    </MemoryRouter>
  )
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree)
}
