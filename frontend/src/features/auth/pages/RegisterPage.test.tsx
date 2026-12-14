import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, expect, it } from "vitest"
import { apiError, deferred, json, stubApi, type ApiCall } from "@/test/api"
import { alice, meResponse, renderApp } from "@/test/authFixture"

const PASSWORD = "a long passphrase for charging"

function backend(registerReply: (call: ApiCall) => Response | Promise<Response>) {
  return stubApi(call => {
    if (call.path === "/api/auth/me") return apiError(401, "not_authenticated")
    if (call.path === "/api/auth/register") return registerReply(call)
    if (call.path === "/api/auth/resend-verification") return json({ status: "accepted", message: "generic" }, 202)
    return undefined
  })
}
async function fill({ email = alice.email, password = PASSWORD, confirm = PASSWORD } = {}) {
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText("Email address"), email)
  if (password) await user.type(screen.getByLabelText("Password"), password)
  if (confirm) await user.type(screen.getByLabelText("Confirm password"), confirm)
  return user
}
const submit = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: "Create account" }))

beforeEach(() => localStorage.clear())

it("explains the password rules simply and uses new-password autocomplete", async () => {
  backend(() => json({ status: "accepted", message: "x" }, 202))
  renderApp("/register")
  const password = await screen.findByLabelText("Password")
  expect(password).toHaveAttribute("autocomplete", "new-password")
  expect(screen.getByLabelText("Confirm password")).toHaveAttribute("autocomplete", "new-password")
  expect(screen.getByLabelText("Email address")).toHaveAttribute("autocomplete", "email")
  expect(password).toHaveAccessibleDescription(/Use 15–128 characters/)
  expect(screen.getByText(/No special symbols are required/)).toBeVisible()
  expect(password).not.toHaveAttribute("maxlength")
})

it.each([
  [{ email: "not-an-email" }, "Enter a valid email address."],
  [{ password: "short pass", confirm: "short pass" }, "Use at least 15 characters (currently 10)."],
  [{ password: "x".repeat(129), confirm: "x".repeat(129) }, "Use 128 characters or fewer (currently 129)."],
  [{ confirm: "a different passphrase entirely" }, "The passwords don't match."],
  [{ confirm: "" }, "Enter the same password again."],
])("validates %j before calling the server", async (values, message) => {
  const api = backend(() => json({ status: "accepted", message: "x" }, 202))
  renderApp("/register")
  const user = await fill(values)
  await submit(user)
  expect(screen.getByText(message)).toBeVisible()
  expect(api.of("POST", "/api/auth/register")).toHaveLength(0)
  expect(document.activeElement).toHaveAttribute("aria-invalid", "true")
})

it("registers once, shows a generic check-your-email state, and forgets the password", async () => {
  const reply = deferred()
  const api = backend(() => reply.promise)
  const view = renderApp("/register")
  const user = await fill()
  await submit(user)
  expect(screen.getByRole("button", { name: /Creating account/ })).toBeDisabled()
  await user.keyboard("{Enter}")
  reply.resolve(json({ status: "accepted", message: "If this email address can be registered…" }, 202))
  expect(await screen.findByRole("heading", { name: "Check your email" })).toBeVisible()
  expect(screen.getByText(/If this email address can be registered, we've sent a verification link/)).toBeVisible()
  expect(screen.getByText(/backend\/\.dev-outbox\//)).toBeVisible()
  expect(screen.getByRole("link", { name: "Go to sign in" })).toHaveAttribute("href", "/login")
  expect(api.of("POST", "/api/auth/register")).toHaveLength(1)
  expect(api.of("POST", "/api/auth/register")[0].body).toEqual({ email: alice.email, password: PASSWORD })
  expect(view.container.innerHTML).not.toContain(PASSWORD)
  expect(screen.queryByLabelText("Password")).not.toBeInTheDocument()
  expect(localStorage.length + sessionStorage.length).toBe(0)
  await user.click(screen.getByRole("button", { name: "Send a new verification link" }))
  expect(await screen.findByText(/we've sent a new link/)).toBeVisible()
  expect(api.of("POST", "/api/auth/resend-verification")[0].body).toEqual({ email: alice.email })
})

it.each([
  ["password_too_common", "too common or too predictable"],
  ["password_too_short", "Use at least 15 characters."],
  ["invalid_email", "Enter a valid email address."],
])("shows the backend's %s rejection on the right field", async (code, text) => {
  backend(() => apiError(422, code))
  renderApp("/register")
  const user = await fill()
  await submit(user)
  expect(await screen.findByText(new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))).toBeVisible()
  expect(screen.getByLabelText(code === "invalid_email" ? "Email address" : "Password")).toHaveAttribute("aria-invalid", "true")
  expect(screen.getByLabelText("Password")).toHaveValue(PASSWORD)
})

it("explains rate limiting", async () => {
  backend(() => apiError(429, "rate_limited", { "Retry-After": "3600" }))
  renderApp("/register")
  const user = await fill()
  await submit(user)
  expect(await screen.findByRole("alert")).toHaveTextContent("try again in about 60 minutes")
})

it("sends signed-in users on instead of showing registration", async () => {
  stubApi(call => (call.path === "/api/auth/me" ? json(meResponse(alice)) : undefined))
  renderApp("/register?returnTo=/stations")
  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/stations"))
})
