import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { apiError, deferred, json, noContent, stubApi } from "@/test/api"
import { alice, meResponse, renderApp } from "@/test/authFixture"

const banner = () => within(screen.getByRole("banner"))

beforeEach(() => localStorage.clear())
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

it("keeps the existing navigation and offers Sign in and Create account when signed out", async () => {
  stubApi(() => apiError(401, "not_authenticated"))
  renderApp("/")
  for (const name of ["Home", "Find Stations", "Charging Planner", "My Sessions"]) expect(banner().getByRole("link", { name })).toBeVisible()
  expect(await banner().findByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login")
  expect(banner().getByRole("link", { name: "Create account" })).toHaveAttribute("href", "/register")
})

it("shows a fixed-size placeholder, not sign-in links, while the sign-in state loads", () => {
  const pending = deferred()
  stubApi(() => pending.promise)
  renderApp("/")
  expect(screen.getByTestId("account-placeholder")).toHaveAttribute("aria-hidden", "true")
  expect(banner().queryByRole("link", { name: "Sign in" })).not.toBeInTheDocument()
  expect(banner().queryByRole("button", { name: /Account menu/ })).not.toBeInTheDocument()
})

it.each([
  ["disabled backend", () => { stubApi(() => apiError(403, "auth_api_disabled")) }],
  ["production build", () => { vi.stubEnv("DEV", false); stubApi(() => json(meResponse(alice))) }],
])("makes no sign-up promise when accounts are unavailable (%s)", async (_, setup) => {
  setup()
  renderApp("/")
  await waitFor(() => expect(screen.queryByTestId("account-placeholder")).not.toBeInTheDocument())
  expect(banner().queryByRole("link", { name: "Sign in" })).not.toBeInTheDocument()
  expect(banner().queryByRole("link", { name: "Create account" })).not.toBeInTheDocument()
})

it("opens an account menu with the email, My Sessions and sign-out options; Escape closes it and restores focus", async () => {
  stubApi(() => json(meResponse(alice)))
  const user = userEvent.setup()
  renderApp("/")
  const toggle = await banner().findByRole("button", { name: "Account menu for alice@example.com" })
  expect(toggle).toHaveAttribute("aria-expanded", "false")
  await user.click(toggle)
  expect(toggle).toHaveAttribute("aria-expanded", "true")
  const panel = document.getElementById(toggle.getAttribute("aria-controls")!)!
  expect(within(panel).getByText("alice@example.com")).toBeVisible()
  expect(within(panel).getByRole("link", { name: "My Sessions" })).toHaveAttribute("href", "/sessions")
  expect(within(panel).getByRole("link", { name: "Account settings" })).toHaveAttribute("href", "/account")
  expect(within(panel).getByRole("button", { name: "Sign out" })).toBeVisible()
  expect(within(panel).getByRole("button", { name: "Sign out of all devices" })).toBeVisible()
  await user.tab()
  expect(within(panel).getByRole("link", { name: "My Sessions" })).toHaveFocus()
  await user.keyboard("{Escape}")
  expect(toggle).toHaveAttribute("aria-expanded", "false")
  expect(toggle).toHaveFocus()
})

it("closes the account menu when clicking elsewhere", async () => {
  stubApi(() => json(meResponse(alice)))
  const user = userEvent.setup()
  renderApp("/")
  const toggle = await banner().findByRole("button", { name: /Account menu/ })
  await user.click(toggle)
  await user.click(screen.getByRole("main"))
  expect(toggle).toHaveAttribute("aria-expanded", "false")
})

it("signs out of all devices", async () => {
  const api = stubApi(call => (call.path === "/api/auth/me" ? json(meResponse(alice)) : noContent()))
  const user = userEvent.setup()
  renderApp("/planner")
  await user.click(await banner().findByRole("button", { name: /Account menu/ }))
  await user.click(screen.getByRole("button", { name: "Sign out of all devices" }))
  expect(await banner().findByRole("link", { name: "Sign in" })).toBeVisible()
  expect(api.of("POST", "/api/auth/logout-all")).toHaveLength(1)
  await waitFor(() => expect(screen.getByTestId("location").textContent).toBe("/"))
})

it("reports a failed sign-out and stays signed in", async () => {
  stubApi(call => (call.path === "/api/auth/me" ? json(meResponse(alice)) : apiError(503, "auth_storage_unavailable")))
  const user = userEvent.setup()
  renderApp("/")
  await user.click(await banner().findByRole("button", { name: /Account menu/ }))
  await user.click(screen.getByRole("button", { name: "Sign out" }))
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't sign out. Accounts are temporarily unavailable")
  expect(banner().getByRole("button", { name: /Account menu/ })).toBeVisible()
})

it("shows account controls inside the mobile menu", async () => {
  stubApi(() => apiError(401, "not_authenticated"))
  const user = userEvent.setup()
  renderApp("/")
  const toggle = banner().getByRole("button", { name: "Open navigation" })
  const nav = screen.getByRole("navigation", { name: "Primary navigation", hidden: true })
  expect(nav).toHaveClass("hidden")
  await user.click(toggle)
  expect(nav).toHaveClass("flex")
  expect(await within(nav).findByRole("link", { name: "Sign in" })).toBeVisible()
  await user.keyboard("{Escape}")
  expect(nav).toHaveClass("hidden")
  expect(banner().getByRole("button", { name: "Open navigation" })).toHaveFocus()
})

it("offers a retry when the sign-in check fails", async () => {
  let fail = true
  stubApi(() => (fail ? apiError(503, "auth_storage_unavailable") : json(meResponse(alice))))
  const user = userEvent.setup()
  renderApp("/")
  const retry = await banner().findByRole("button", { name: "Retry sign-in check" })
  fail = false
  await user.click(retry)
  expect(await banner().findByRole("button", { name: /Account menu/ })).toBeVisible()
})
