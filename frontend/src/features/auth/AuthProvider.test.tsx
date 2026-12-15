import { StrictMode, useEffect } from "react"
import { act, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { apiError, deferred, json, noContent, stubApi } from "@/test/api"
import { alice, bob, meResponse } from "@/test/authFixture"
import AuthProvider from "./AuthProvider"
import { useAuth } from "./useAuth"
import type { AuthContextValue } from "./authContext"

const captured: { auth?: AuthContextValue } = {}
function Probe() {
  const value = useAuth()
  useEffect(() => { captured.auth = value })
  const { state } = value
  return <output data-testid="state">{state.status}{state.status === "authenticated" ? `:${state.user.email}` : ""}{state.status === "anonymous" && state.reason ? `:${state.reason}` : ""}</output>
}
function mount(onSignedOut = vi.fn(), strict = true) {
  const tree = <AuthProvider onSignedOut={onSignedOut}><Probe /></AuthProvider>
  render(strict ? <StrictMode>{tree}</StrictMode> : tree)
  return onSignedOut
}
const state = () => screen.getByTestId("state").textContent

beforeEach(() => localStorage.clear())
afterEach(() => vi.unstubAllEnvs())

it("checks /api/auth/me exactly once at startup, even under StrictMode", async () => {
  const api = stubApi(() => json(meResponse(alice)))
  mount()
  expect(state()).toBe("loading")
  await waitFor(() => expect(state()).toBe("authenticated:alice@example.com"))
  expect(api.of("GET", "/api/auth/me")).toHaveLength(1)
})

it("treats 401 as signed out", async () => {
  stubApi(() => apiError(401, "not_authenticated"))
  mount()
  await waitFor(() => expect(state()).toBe("anonymous"))
})

it("treats 403 as accounts disabled, not signed out", async () => {
  stubApi(() => apiError(403, "auth_api_disabled"))
  mount()
  await waitFor(() => expect(state()).toBe("disabled"))
})

it.each([
  ["network failure", () => { throw new TypeError("offline") }],
  ["503", () => apiError(503, "auth_storage_unavailable")],
  ["malformed reply", () => json({ user: { id: 1 } })],
])("never converts an unknown result (%s) into signed out, and can retry", async (_, failure) => {
  let fail = true
  const api = stubApi(() => (fail ? failure() : json(meResponse(alice))))
  mount()
  await waitFor(() => expect(state()).toBe("error"))
  fail = false
  act(() => captured.auth!.retry())
  expect(state()).toBe("loading")
  await waitFor(() => expect(state()).toBe("authenticated:alice@example.com"))
  expect(api.of("GET", "/api/auth/me")).toHaveLength(2)
})

it("makes no request and offers no accounts in a production build", () => {
  vi.stubEnv("DEV", false)
  const api = stubApi(() => json(meResponse(alice)))
  mount()
  expect(state()).toBe("unavailable")
  expect(api.calls).toEqual([])
})

it("signs in, then signs out (clearing pending data) and signs out everywhere", async () => {
  const api = stubApi(call => {
    if (call.path === "/api/auth/me") return apiError(401, "not_authenticated")
    if (call.path === "/api/auth/login") return json(meResponse(alice))
    return noContent()
  })
  const onSignedOut = mount()
  await waitFor(() => expect(state()).toBe("anonymous"))
  await act(() => captured.auth!.signIn(alice.email, "a long passphrase for testing"))
  expect(state()).toBe("authenticated:alice@example.com")
  await act(() => captured.auth!.signOut())
  expect(state()).toBe("anonymous:signed_out")
  expect(onSignedOut).toHaveBeenCalledOnce()
  await act(() => captured.auth!.signIn(alice.email, "a long passphrase for testing"))
  await act(() => captured.auth!.signOut({ everywhere: true }))
  expect(state()).toBe("anonymous:signed_out")
  expect(api.of("POST", "/api/auth/logout")).toHaveLength(1)
  expect(api.of("POST", "/api/auth/logout-all")).toHaveLength(1)
})

it("keeps the user signed in and reports the error when sign-out cannot reach the server", async () => {
  stubApi(call => (call.path === "/api/auth/me" ? json(meResponse(alice)) : (() => { throw new TypeError("offline") })()))
  const onSignedOut = mount()
  await waitFor(() => expect(state()).toBe("authenticated:alice@example.com"))
  await act(async () => { await expect(captured.auth!.signOut()).rejects.toMatchObject({ kind: "network" }) })
  expect(state()).toBe("authenticated:alice@example.com")
  expect(onSignedOut).not.toHaveBeenCalled()
})

it("treats a 401 from logout-all as already signed out", async () => {
  stubApi(call => (call.path === "/api/auth/me" ? json(meResponse(alice)) : apiError(401, "not_authenticated")))
  mount()
  await waitFor(() => expect(state()).toBe("authenticated:alice@example.com"))
  await act(() => captured.auth!.signOut({ everywhere: true }))
  expect(state()).toBe("anonymous:signed_out")
})

it("marks an expired session as anonymous with a reason", async () => {
  stubApi(() => json(meResponse(alice)))
  mount()
  await waitFor(() => expect(state()).toBe("authenticated:alice@example.com"))
  act(() => captured.auth!.expireSession())
  expect(state()).toBe("anonymous:expired")
})

it("ignores a slow startup check that resolves after the user signs in as someone else", async () => {
  const slowMe = deferred()
  stubApi(call => (call.path === "/api/auth/me" ? slowMe.promise : json(meResponse(bob))))
  mount()
  await act(() => captured.auth!.signIn(bob.email, "a long passphrase for testing"))
  expect(state()).toBe("authenticated:bob@example.com")
  await act(async () => slowMe.resolve(json(meResponse(alice))))
  expect(state()).toBe("authenticated:bob@example.com")
})

it("ignores a slow startup check that resolves after the session expired", async () => {
  const slowMe = deferred()
  stubApi(() => slowMe.promise)
  mount()
  act(() => captured.auth!.expireSession())
  await act(async () => slowMe.resolve(json(meResponse(alice))))
  expect(state()).toBe("anonymous:expired")
})

it("keeps no credentials or user data in browser storage", async () => {
  stubApi(call => (call.path === "/api/auth/me" ? apiError(401, "not_authenticated") : json(meResponse(alice))))
  mount()
  await waitFor(() => expect(state()).toBe("anonymous"))
  await act(() => captured.auth!.signIn(alice.email, "a long passphrase for testing"))
  expect(localStorage.length).toBe(0)
  expect(sessionStorage.length).toBe(0)
  expect(document.cookie).toBe("")
})

it.each(["password_changed", "account_deleted"] as const)("ends the session after a confirmed %s, clearing pending data and ignoring stale replies", async reason => {
  const slowRecheck = deferred()
  let calls = 0
  stubApi(() => (++calls === 1 ? json(meResponse(alice)) : slowRecheck.promise))
  const onSignedOut = mount()
  await waitFor(() => expect(state()).toBe("authenticated:alice@example.com"))
  act(() => captured.auth!.retry())
  act(() => captured.auth!.endSession(reason))
  expect(state()).toBe(`anonymous:${reason}`)
  expect(onSignedOut).toHaveBeenCalledOnce()
  await act(async () => slowRecheck.resolve(json(meResponse(alice))))
  expect(state()).toBe(`anonymous:${reason}`)
})

it("offers accounts in a production build only when explicitly enabled (the backend still decides access)", async () => {
  vi.stubEnv("DEV", false)
  vi.stubEnv("VITE_ACCOUNTS_ENABLED", "true")
  const api = stubApi(() => apiError(403, "auth_api_disabled"))
  mount()
  await waitFor(() => expect(state()).toBe("disabled"))
  expect(api.of("GET", "/api/auth/me")).toHaveLength(1)
})

it.each([undefined, "", "false", "TRUE", "1"])("keeps accounts off in a production build unless the flag is exactly \"true\" (%s)", value => {
  vi.stubEnv("DEV", false)
  if (value !== undefined) vi.stubEnv("VITE_ACCOUNTS_ENABLED", value)
  const api = stubApi(() => json(meResponse(alice)))
  mount()
  expect(state()).toBe("unavailable")
  expect(api.calls).toEqual([])
})

