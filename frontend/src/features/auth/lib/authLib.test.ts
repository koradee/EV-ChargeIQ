import { expect, it } from "vitest"
import { DEFAULT_RETURN_PATH, readRedirectReason, readReturnPath, safeReturnPath } from "./returnTo"
import { readVerificationToken } from "./verificationToken"
import { passwordLength } from "./password"

it.each(["/", "/stations", "/planner", "/sessions"])("accepts the internal path %s", path => {
  expect(safeReturnPath(path)).toBe(path)
})

it.each([
  "//example.com", "///example.com", "/\\example.com", "\\\\example.com", "/\\/example.com",
  "https://example.com/sessions", "http:/example.com", "javascript:alert(1)", "data:text/html,x",
  "%2F%2Fexample.com", "/%2F%2Fexample.com", "/sessions?next=//example.com", "/sessions#x",
  "/sessions/../login", "/login", "/register", "/verify-email", "sessions", " /sessions", "/sessions ",
  "/SESSIONS", "", null, undefined, 42, {}, ["/sessions"],
])("rejects unsafe or looping return path %j", value => {
  expect(safeReturnPath(value)).toBe(DEFAULT_RETURN_PATH)
})

it("prefers router state over the returnTo query parameter and validates both", () => {
  expect(readReturnPath({ from: "/planner" }, "?returnTo=/stations")).toBe("/planner")
  expect(readReturnPath(null, "?returnTo=/stations")).toBe("/stations")
  expect(readReturnPath({ from: "//evil.example" }, "?returnTo=/stations")).toBe("/sessions")
  expect(readReturnPath(undefined, "?returnTo=%2F%2Fevil.example")).toBe("/sessions")
  expect(readReturnPath(undefined, "")).toBe("/sessions")
})

it("reads only the expected redirect reason", () => {
  expect(readRedirectReason({ reason: "expired" })).toBe("expired")
  expect(readRedirectReason({ reason: "anything" })).toBeNull()
  expect(readRedirectReason(null)).toBeNull()
})

const TOKEN = "A".repeat(20) + "b_-" + "9".repeat(20)

it("reads a well-formed verification token from the fragment", () => {
  expect(TOKEN).toHaveLength(43)
  expect(readVerificationToken(`#token=${TOKEN}`)).toBe(TOKEN)
  expect(readVerificationToken(`#other=1&token=${TOKEN}`)).toBe(TOKEN)
})

it.each(["", "#", "#token=", `#token=${TOKEN}x`, `#token=${TOKEN.slice(1)}`, "#token=" + "a".repeat(42) + "!", `token=${TOKEN}`, `#token=${TOKEN.slice(0, 40)}%3D%3D%3D`])("rejects malformed fragment %j", hash => {
  expect(readVerificationToken(hash)).toBeNull()
})

it("counts password length in normalized characters, like the backend", () => {
  expect(passwordLength("a".repeat(15))).toBe(15)
  expect(passwordLength("🔋⚡🚗")).toBe(3)
  expect(passwordLength("é")).toBe(1) // decomposed é normalizes to one character
  expect(passwordLength("  spaces count  ")).toBe(16)
})
