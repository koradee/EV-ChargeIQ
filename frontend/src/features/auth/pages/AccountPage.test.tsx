import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { apiError, deferred, json, noContent, stubApi, type ApiCall } from "@/test/api"
import { alice, meResponse, renderApp } from "@/test/authFixture"
import { sessionFixture, sessionPage } from "@/test/sessionFixture"
import { PENDING_STATION_KEY } from "@/features/sessions/lib/sessionStation"

const CURRENT = "plug in, charge up, drive far"
const NEXT = "a brand new passphrase for alice"
const location = () => screen.getByTestId("location").textContent

/** Signed in as Alice until a credential change or deletion succeeds. */
function backend(route: (call: ApiCall) => Response | Promise<Response> | undefined = () => undefined) {
  let signedIn = true
  const api = stubApi(async call => {
    if (call.path === "/api/auth/me") return signedIn ? json(meResponse(alice)) : apiError(401, "not_authenticated")
    if (call.path === "/api/sessions") return signedIn ? json(sessionPage([{ ...sessionFixture, station_name: "Alice's private station" }])) : apiError(401, "not_authenticated")
    const response = await route(call)
    if (response && response.status === 204) signedIn = false
    return response
  })
  return api
}
async function openAccount() {
  renderApp("/account")
  await screen.findByRole("heading", { name: "Account settings" })
  return userEvent.setup()
}
const changeSection = () => within(screen.getByRole("region", { name: "Change password" }))
const deleteSection = () => within(screen.getByRole("region", { name: "Delete account" }))

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

it("is protected: anonymous visitors are sent to sign in and come back afterwards", async () => {
  stubApi(call => (call.path === "/api/auth/me" ? apiError(401, "not_authenticated") : call.path === "/api/auth/login" ? json(meResponse(alice)) : undefined))
  const user = userEvent.setup()
  renderApp("/account")
  await waitFor(() => expect(location()).toBe("/login"))
  await user.type(await screen.findByLabelText("Email address"), alice.email)
  await user.type(screen.getByLabelText("Password"), CURRENT)
  await user.click(screen.getByRole("button", { name: "Sign in" }))
  await waitFor(() => expect(location()).toBe("/account"))
})

it("shows the email, verification status, and a clearly separated danger zone", async () => {
  backend()
  await openAccount()
  const details = within(screen.getByRole("region", { name: "Your account" }))
  expect(details.getByText(alice.email)).toBeVisible()
  expect(details.getByText(/Verified on/)).toBeVisible()
  for (const name of ["Your account", "Change password", "Signed-in devices", "Delete account"]) expect(screen.getByRole("region", { name })).toBeVisible()
  expect(deleteSection().getByText(/every charging session in your journal/)).toBeVisible()
  expect(deleteSection().getByText(/database backups made before deletion/)).toBeVisible()
  expect(screen.queryByText(/avatar|profile picture/i)).not.toBeInTheDocument()
})

it("changes the password once, then requires signing in again and clears private data", async () => {
  const reply = deferred()
  const api = backend(call => (call.path === "/api/auth/change-password" ? reply.promise : undefined))
  localStorage.setItem(PENDING_STATION_KEY, JSON.stringify({ station_name: "x", external_station_id: null, saved_at: Date.now() }))
  const user = await openAccount()
  await user.type(changeSection().getByLabelText("Current password"), CURRENT)
  await user.type(changeSection().getByLabelText("New password"), NEXT)
  await user.type(changeSection().getByLabelText("Confirm new password"), NEXT)
  await user.click(changeSection().getByRole("button", { name: "Change password" }))
  expect(changeSection().getByRole("button", { name: /Changing password/ })).toBeDisabled()
  await user.keyboard("{Enter}")
  reply.resolve(noContent())
  await waitFor(() => expect(location()).toBe("/login"))
  expect(screen.getByText(/Your password was changed and every device was signed out/)).toBeVisible()
  expect(api.of("POST", "/api/auth/change-password")).toEqual([expect.objectContaining({
    body: { current_password: CURRENT, new_password: NEXT }, headers: expect.objectContaining({ "X-EVCIQ-CSRF": "1" }),
  })])
  expect(localStorage.getItem(PENDING_STATION_KEY)).toBeNull()
  expect(document.body.innerHTML).not.toContain(NEXT)
})

it.each([
  [apiError(400, "current_password_incorrect"), "Current password", "Your current password is incorrect."],
  [apiError(422, "password_unchanged"), "New password", "Choose a password different from your current one."],
  [apiError(422, "password_too_common"), "New password", "too common"],
])("shows change-password rejections on the right field and stays signed in (%#)", async (response, field, text) => {
  backend(call => (call.path === "/api/auth/change-password" ? response.clone() : undefined))
  const user = await openAccount()
  await user.type(changeSection().getByLabelText("Current password"), CURRENT)
  await user.type(changeSection().getByLabelText("New password"), NEXT)
  await user.type(changeSection().getByLabelText("Confirm new password"), NEXT)
  await user.click(changeSection().getByRole("button", { name: "Change password" }))
  expect(await changeSection().findByText(new RegExp(text))).toBeVisible()
  expect(changeSection().getByLabelText(field)).toHaveAttribute("aria-invalid", "true")
  expect(location()).toBe("/account")
})

it("validates the change-password form before sending", async () => {
  const api = backend()
  const user = await openAccount()
  await user.type(changeSection().getByLabelText("New password"), "short")
  await user.click(changeSection().getByRole("button", { name: "Change password" }))
  expect(changeSection().getByLabelText("Current password")).toHaveFocus()
  expect(changeSection().getByText("Use at least 15 characters (currently 5).")).toBeVisible()
  expect(api.of("POST", "/api/auth/change-password")).toHaveLength(0)
})

it("never claims success when the change result is unknown", async () => {
  backend(call => { if (call.path === "/api/auth/change-password") throw new TypeError("offline"); return undefined })
  const user = await openAccount()
  await user.type(changeSection().getByLabelText("Current password"), CURRENT)
  await user.type(changeSection().getByLabelText("New password"), NEXT)
  await user.type(changeSection().getByLabelText("Confirm new password"), NEXT)
  await user.click(changeSection().getByRole("button", { name: "Change password" }))
  expect(await changeSection().findByRole("alert")).toHaveTextContent("may or may not have changed")
  expect(location()).toBe("/account")
})

it("treats a 401 or 409 during a change as a signed-out session", async () => {
  backend(call => (call.path === "/api/auth/change-password" ? apiError(409, "credentials_changed") : undefined))
  const user = await openAccount()
  await user.type(changeSection().getByLabelText("Current password"), CURRENT)
  await user.type(changeSection().getByLabelText("New password"), NEXT)
  await user.type(changeSection().getByLabelText("Confirm new password"), NEXT)
  await user.click(changeSection().getByRole("button", { name: "Change password" }))
  await waitFor(() => expect(location()).toBe("/login"))
  expect(screen.getByText("Your session has ended. Sign in again to continue.")).toBeVisible()
})

it("keeps the delete button disabled until DELETE and the password are entered", async () => {
  const api = backend()
  const user = await openAccount()
  const button = deleteSection().getByRole("button", { name: "Delete my account" })
  expect(button).toBeDisabled()
  await user.type(deleteSection().getByLabelText("Current password"), CURRENT)
  expect(button).toBeDisabled()
  await user.type(deleteSection().getByLabelText('Type "DELETE" to confirm'), "delete")
  expect(button).toBeDisabled()
  await user.clear(deleteSection().getByLabelText('Type "DELETE" to confirm'))
  await user.type(deleteSection().getByLabelText('Type "DELETE" to confirm'), "DELETE")
  expect(button).toBeEnabled()
  expect(api.of("DELETE", "/api/auth/account")).toHaveLength(0)
})

it("deletes the account only after server confirmation, then shows no private data", async () => {
  const api = backend(call => (call.path === "/api/auth/account" ? noContent() : undefined))
  const user = await openAccount()
  await user.type(deleteSection().getByLabelText("Current password"), CURRENT)
  await user.type(deleteSection().getByLabelText('Type "DELETE" to confirm'), "DELETE")
  await user.click(deleteSection().getByRole("button", { name: "Delete my account" }))
  await waitFor(() => expect(location()).toBe("/login"))
  expect(screen.getByText("Your account and its charging history were deleted.")).toBeVisible()
  expect(api.of("DELETE", "/api/auth/account")).toEqual([expect.objectContaining({
    body: { password: CURRENT, confirmation: "DELETE" }, headers: expect.objectContaining({ "X-EVCIQ-CSRF": "1" }),
  })])
  await user.click(within(screen.getByRole("banner")).getByRole("link", { name: "My Sessions" }))
  await waitFor(() => expect(location()).toBe("/login"))
  expect(screen.queryByText("Alice's private station")).not.toBeInTheDocument()
})

it("reports a wrong password without deleting, and never claims success when the result is unknown", async () => {
  let offline = false
  backend(call => {
    if (call.path !== "/api/auth/account") return undefined
    if (offline) throw new TypeError("offline")
    return apiError(400, "current_password_incorrect")
  })
  const user = await openAccount()
  await user.type(deleteSection().getByLabelText("Current password"), "the wrong password here")
  await user.type(deleteSection().getByLabelText('Type "DELETE" to confirm'), "DELETE")
  await user.click(deleteSection().getByRole("button", { name: "Delete my account" }))
  expect(await deleteSection().findByText("Your current password is incorrect.")).toBeVisible()
  offline = true
  await user.click(deleteSection().getByRole("button", { name: "Delete my account" }))
  expect(await deleteSection().findByRole("alert")).toHaveTextContent("may or may not have been deleted")
  expect(location()).toBe("/account")
})

it("signs out of all devices from the account page", async () => {
  const api = backend(call => (call.path === "/api/auth/logout-all" ? noContent() : undefined))
  const user = await openAccount()
  await user.click(screen.getByRole("button", { name: "Sign out of all devices" }))
  await waitFor(() => expect(location()).toBe("/"))
  expect(api.of("POST", "/api/auth/logout-all")).toHaveLength(1)
})

it("is reachable from the account menu and works with the keyboard", async () => {
  backend()
  const user = userEvent.setup()
  renderApp("/")
  await user.click(await within(screen.getByRole("banner")).findByRole("button", { name: /Account menu/ }))
  await user.click(screen.getByRole("link", { name: "Account settings" }))
  await screen.findByRole("heading", { name: "Account settings" })
  const current = changeSection().getByLabelText("Current password")
  current.focus()
  await user.tab()
  expect(changeSection().getByRole("button", { name: "Show current password" })).toHaveFocus()
  await user.tab()
  expect(changeSection().getByLabelText("New password")).toHaveFocus()
})
