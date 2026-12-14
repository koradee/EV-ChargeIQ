/**
 * End-to-end journeys through the real routes, layout, AuthProvider and
 * journal, with the backend stubbed by a small in-memory fake that follows
 * the real API contract (cookie-identified user, per-user records).
 */
import { act, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { apiError, deferred, json, noContent, stubApi, type ApiCall } from "@/test/api"
import { alice, bob, meResponse, renderApp } from "@/test/authFixture"
import { sessionFixture, sessionPage } from "@/test/sessionFixture"
import { stationResponse } from "@/test/stationFixture"
import StationCard from "@/features/stations/components/StationCard"
import { PENDING_STATION_KEY } from "@/features/sessions/lib/sessionStation"
import type { AuthUser } from "@/features/auth/types"

const PASSWORD = "plug in, charge up, drive far"
const TOKEN = "Vt8Qm3x_K2pL9nR4sW7yZ1aB5cD6eF0gH-jM2kN8oPq"
const location = () => screen.getByTestId("location").textContent

/** Fake backend: the "cookie" is the signed-in user; records are kept per user. */
function fakeBackend({ signedIn = null as AuthUser | null, me }: { signedIn?: AuthUser | null; me?: (call: ApiCall) => Response | Promise<Response> | undefined } = {}) {
  let current = signedIn
  const records: Record<string, typeof sessionFixture[]> = { [alice.id]: [{ ...sessionFixture, station_name: "Alice's private station" }], [bob.id]: [] }
  const accounts: Record<string, AuthUser> = { [alice.email]: alice, [bob.email]: bob }
  const api = stubApi(call => {
    if (call.path === "/api/auth/me") return me?.(call) ?? (current ? json(meResponse(current)) : apiError(401, "not_authenticated"))
    if (call.path === "/api/auth/login") {
      const { email, password } = call.body as { email: string; password: string }
      if (password !== PASSWORD || !accounts[email]) return apiError(401, "invalid_credentials")
      current = accounts[email]
      return json(meResponse(current))
    }
    if (call.path === "/api/auth/logout") { current = null; return noContent() }
    if (call.path === "/api/auth/register") return json({ status: "accepted", message: "x" }, 202)
    if (call.path === "/api/auth/verify-email") return json({ status: "verified" })
    if (call.path.startsWith("/api/sessions")) {
      if (!current) return apiError(401, "not_authenticated")
      if (call.method !== "GET" && call.headers["X-EVCIQ-CSRF"] !== "1") return apiError(403, "csrf_rejected")
      if (call.method === "POST") {
        const created = { ...sessionFixture, ...(call.body as object), id: crypto.randomUUID() }
        records[current.id] = [created, ...records[current.id]]
        return json(created, 201)
      }
      return json(sessionPage(records[current.id]))
    }
    return undefined
  })
  return { api, expire: () => { current = null }, get current() { return current } }
}

async function signIn(email = alice.email) {
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText("Email address"), email)
  await user.type(screen.getByLabelText("Password"), PASSWORD)
  await user.click(screen.getByRole("button", { name: "Sign in" }))
  return user
}

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

it("redirects anonymous visitors from the journal to sign-in, then back, without a flash of private content", async () => {
  const backend = fakeBackend()
  renderApp("/sessions")
  await waitFor(() => expect(location()).toBe("/login"))
  expect(backend.api.of("GET", "/api/sessions")).toHaveLength(0)
  expect(screen.queryByRole("heading", { name: "My Charging Sessions" })).not.toBeInTheDocument()
  await signIn()
  await waitFor(() => expect(location()).toBe("/sessions"))
  expect(await screen.findByText("Alice's private station")).toBeVisible()
})

it("shows an accessible checking state (and nothing private) while sign-in is being confirmed", async () => {
  const slow = deferred()
  const backend = fakeBackend({ signedIn: alice, me: () => slow.promise })
  renderApp("/sessions")
  expect(screen.getByRole("status")).toHaveTextContent("Checking your sign-in…")
  expect(screen.queryByRole("heading", { name: "My Charging Sessions" })).not.toBeInTheDocument()
  expect(screen.getByTestId("account-placeholder")).toBeInTheDocument()
  expect(backend.api.of("GET", "/api/sessions")).toHaveLength(0)
  await act(async () => slow.resolve(json(meResponse(alice))))
  expect(await screen.findByText("Alice's private station")).toBeVisible()
})

it("keeps the journal closed, without signing out, when the sign-in check fails; retry recovers", async () => {
  let offline = true
  const backend = fakeBackend({ signedIn: alice, me: () => (offline ? (() => { throw new TypeError("offline") })() : undefined) })
  const user = userEvent.setup()
  renderApp("/sessions")
  expect(await screen.findByRole("alert")).toHaveTextContent("couldn't check whether you're signed in")
  expect(location()).toBe("/sessions")
  expect(screen.getByText(/Station search and the charging planner still work/)).toBeVisible()
  offline = false
  await user.click(screen.getByRole("button", { name: "Try again" }))
  expect(await screen.findByText("Alice's private station")).toBeVisible()
  expect(backend.api.of("GET", "/api/auth/me")).toHaveLength(2)
})

it("keeps public pages working while accounts are unreachable", async () => {
  fakeBackend({ me: () => { throw new TypeError("offline") } })
  renderApp("/planner")
  expect(await screen.findByRole("heading", { level: 1 })).toBeVisible()
  expect(await within(screen.getByRole("banner")).findByRole("button", { name: "Retry sign-in check" })).toBeVisible()
})

it("sends an expired session back to sign-in with an explanation, then returns to the journal", async () => {
  const backend = fakeBackend({ signedIn: alice })
  const user = userEvent.setup()
  renderApp("/sessions")
  await screen.findByText("Alice's private station")
  backend.expire()
  await user.click(screen.getByRole("button", { name: "Refresh" }))
  await waitFor(() => expect(location()).toBe("/login"))
  expect(screen.getByText("Your session has ended. Sign in again to continue.")).toBeVisible()
  expect(screen.queryByText("Alice's private station")).not.toBeInTheDocument()
  await signIn()
  await waitFor(() => expect(location()).toBe("/sessions"))
})

it("signs out from the account menu, leaves no private data on screen, and clears the pending station", async () => {
  const backend = fakeBackend({ signedIn: alice })
  const user = userEvent.setup()
  renderApp("/sessions")
  await screen.findByText("Alice's private station")
  localStorage.setItem(PENDING_STATION_KEY, JSON.stringify({ station_name: "x", external_station_id: null, saved_at: Date.now() }))
  await user.click(screen.getByRole("button", { name: /Account menu for alice@example.com/ }))
  await user.click(screen.getByRole("button", { name: "Sign out" }))
  await waitFor(() => expect(location()).toBe("/"))
  expect(backend.api.of("POST", "/api/auth/logout")[0].headers["X-EVCIQ-CSRF"]).toBe("1")
  expect(screen.queryByText("Alice's private station")).not.toBeInTheDocument()
  expect(within(screen.getByRole("banner")).getByRole("link", { name: "Sign in" })).toBeVisible()
  expect(localStorage.getItem(PENDING_STATION_KEY)).toBeNull()
})

it("never shows the previous user's journal after switching accounts", async () => {
  fakeBackend({ signedIn: alice })
  const user = userEvent.setup()
  renderApp("/sessions")
  await screen.findByText("Alice's private station")
  await user.click(screen.getByRole("button", { name: /Account menu for/ }))
  await user.click(screen.getByRole("button", { name: "Sign out" }))
  await waitFor(() => expect(location()).toBe("/"))
  await user.click(within(screen.getByRole("banner")).getByRole("link", { name: "Sign in" }))
  await signIn(bob.email)
  await waitFor(() => expect(location()).toBe("/sessions"))
  expect(await screen.findByText("No sessions recorded yet")).toBeVisible()
  expect(within(screen.getByRole("main")).getByText(bob.email)).toBeVisible()
  expect(screen.queryByText("Alice's private station")).not.toBeInTheDocument()
})

it("carries a chosen station through sign-in and saves only after explicit submission", async () => {
  const backend = fakeBackend()
  const station = stationResponse.stations[0]
  const user = userEvent.setup()
  renderApp("/", { extra: <StationCard station={station} /> })
  await within(screen.getByRole("banner")).findByRole("link", { name: "Sign in" })
  await user.click(screen.getByRole("link", { name: "Record a charge here" }))
  await waitFor(() => expect(location()).toBe("/login"))
  expect(JSON.parse(localStorage.getItem(PENDING_STATION_KEY)!)).toMatchObject({ station_name: station.name, external_station_id: station.id })
  await signIn()
  await waitFor(() => expect(location()).toBe("/sessions"))
  expect(await screen.findByLabelText("Station name")).toHaveValue(station.name)
  expect(screen.getByLabelText("Open Charge Map station ID (optional)")).toHaveValue(String(station.id))
  expect(localStorage.getItem(PENDING_STATION_KEY)).toBeNull()
  expect(backend.api.of("POST", "/api/sessions")).toHaveLength(0)
  for (const [label, value] of [["Charging date and time (local time)", "2026-11-05T10:30"], ["Energy delivered (kWh)", "12.5"], ["Duration (minutes)", "40"], ["Total paid (INR)", "150"]]) {
    await user.type(screen.getByLabelText(label), value)
  }
  await user.click(screen.getByRole("button", { name: "Save session" }))
  await screen.findByText(/Session saved/)
  expect(backend.api.of("POST", "/api/sessions")).toHaveLength(1)
  expect(backend.api.of("POST", "/api/sessions")[0].body).toMatchObject({ station_name: station.name, external_station_id: station.id, energy_kwh: "12.5" })
})

it("carries a chosen station through registration and an email link opened in a new tab", async () => {
  fakeBackend()
  const station = stationResponse.stations[0]
  const user = userEvent.setup()
  const firstTab = renderApp("/", { extra: <StationCard station={station} /> })
  await within(screen.getByRole("banner")).findByRole("link", { name: "Create account" })
  await user.click(screen.getByRole("link", { name: "Record a charge here" }))
  await waitFor(() => expect(location()).toBe("/login"))
  await user.click(screen.getByRole("link", { name: "Create an account" }))
  await user.type(await screen.findByLabelText("Email address"), alice.email)
  await user.type(screen.getByLabelText("Password"), PASSWORD)
  await user.type(screen.getByLabelText("Confirm password"), PASSWORD)
  await user.click(screen.getByRole("button", { name: "Create account" }))
  expect(await screen.findByRole("heading", { name: "Check your email" })).toBeVisible()
  firstTab.unmount()

  // The verification link opens a fresh tab: no router state, only the 30-minute pending station.
  renderApp(`/verify-email#token=${TOKEN}`)
  expect(await screen.findByRole("heading", { name: "Email verified" })).toBeVisible()
  expect(location()).toBe("/verify-email")
  await user.click(screen.getByRole("link", { name: "Continue to sign in" }))
  await signIn()
  await waitFor(() => expect(location()).toBe("/sessions"))
  expect(await screen.findByLabelText("Station name")).toHaveValue(station.name)
  expect(localStorage.getItem(PENDING_STATION_KEY)).toBeNull()
})

it("never writes passwords, tokens or journal records to browser storage or the console", async () => {
  const spies = (["log", "info", "warn", "error", "debug"] as const).map(level => vi.spyOn(console, level))
  fakeBackend()
  const user = userEvent.setup()
  const view = renderApp("/register")
  await user.type(await screen.findByLabelText("Email address"), alice.email)
  await user.type(screen.getByLabelText("Password"), PASSWORD)
  await user.type(screen.getByLabelText("Confirm password"), PASSWORD)
  await user.click(screen.getByRole("button", { name: "Create account" }))
  await screen.findByRole("heading", { name: "Check your email" })
  view.unmount()
  renderApp(`/verify-email#token=${TOKEN}`)
  await screen.findByRole("heading", { name: "Email verified" })
  await user.click(screen.getByRole("link", { name: "Continue to sign in" }))
  await signIn()
  await screen.findByText("Alice's private station")
  const stored = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.cookie
  for (const secret of [PASSWORD, TOKEN, "Alice's private station", alice.id]) expect(stored).not.toContain(secret)
  for (const spy of spies) for (const secret of [PASSWORD, TOKEN]) expect(JSON.stringify(spy.mock.calls)).not.toContain(secret)
})
