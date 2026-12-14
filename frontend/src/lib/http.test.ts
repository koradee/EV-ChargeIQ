import { expect, it } from "vitest"
import { apiError, json, noContent, stubApi } from "@/test/api"
import { ApiError, apiRequest, describeRetryAfter, parseRetryAfter } from "./http"

const failure = (promise: Promise<unknown>) => promise.then(() => { throw new Error("expected a rejection") }, (error: unknown) => error as ApiError)

it("sends same-origin, uncached JSON requests and adds the CSRF header only to mutations", async () => {
  const api = stubApi(() => json({ ok: true }))
  await apiRequest("/api/thing")
  await apiRequest("/api/thing", { method: "POST", body: { a: 1 } })
  await apiRequest("/api/thing/1", { method: "DELETE" })
  const [get, post, del] = api.calls
  for (const call of api.calls) {
    expect(call.credentials).toBe("same-origin")
    expect(call.cache).toBe("no-store")
    expect(call.headers.Accept).toBe("application/json")
  }
  expect(get.method).toBe("GET")
  expect(get.headers).not.toHaveProperty("X-EVCIQ-CSRF")
  expect(get.headers).not.toHaveProperty("Content-Type")
  expect(post.headers).toMatchObject({ "X-EVCIQ-CSRF": "1", "Content-Type": "application/json" })
  expect(post.body).toEqual({ a: 1 })
  expect(del.headers).toMatchObject({ "X-EVCIQ-CSRF": "1" })
  expect(del.headers).not.toHaveProperty("Content-Type")
})

it("returns null for 204 and parsed JSON otherwise", async () => {
  stubApi(call => (call.method === "DELETE" ? noContent() : json({ value: 1 })))
  expect(await apiRequest("/x", { method: "DELETE" })).toBeNull()
  expect(await apiRequest("/x")).toEqual({ value: 1 })
})

it.each([400, 401, 403, 404, 422, 429, 500, 503])("exposes only status and code for HTTP %s, never server text", async status => {
  stubApi(() => apiError(status, "some_code", { "Retry-After": "120" }))
  const error = await failure(apiRequest("/x"))
  expect(error).toBeInstanceOf(ApiError)
  expect(error).toMatchObject({ kind: "http", status, code: "some_code", retryAfterSeconds: 120 })
  expect(String(error.message)).not.toContain("Server-side message")
})

it("ignores non-string, oversized or odd error codes and list-shaped validation errors", async () => {
  stubApi(() => Response.json({ detail: [{ loc: ["body"], msg: "secret" }] }, { status: 422 }))
  expect(await failure(apiRequest("/x"))).toMatchObject({ status: 422, code: null })
  stubApi(() => Response.json({ detail: { code: "<script>" } }, { status: 403 }))
  expect(await failure(apiRequest("/x"))).toMatchObject({ status: 403, code: null })
  stubApi(() => new Response("not json", { status: 503 }))
  expect(await failure(apiRequest("/x"))).toMatchObject({ status: 503, code: null, retryAfterSeconds: null })
})

it("turns network failures into a sanitized network error", async () => {
  stubApi(() => { throw new TypeError("SECRET connection details") })
  const error = await failure(apiRequest("/x"))
  expect(error).toMatchObject({ kind: "network", status: 0 })
  expect(error.message).not.toContain("SECRET")
})

it("reports malformed success bodies", async () => {
  stubApi(() => new Response("{oops", { status: 200 }))
  expect(await failure(apiRequest("/x"))).toMatchObject({ kind: "malformed", status: 200 })
})

it("passes cancellation through instead of reporting a network error", async () => {
  const controller = new AbortController()
  stubApi(() => { controller.abort(); throw new DOMException("Aborted", "AbortError") })
  const error = await failure(apiRequest("/x", { signal: controller.signal }))
  expect(error).not.toBeInstanceOf(ApiError)
  expect(error.name).toBe("AbortError")
})

it.each([
  ["120", 120], ["0", 1], ["999999", 86400], ["", null], ["soon", null], [null, null],
])("parses Retry-After %s", (value, expected) => {
  expect(parseRetryAfter(value)).toBe(expected)
})

it("parses HTTP-date Retry-After values", () => {
  const now = Date.parse("2026-12-14T10:00:00Z")
  expect(parseRetryAfter("Mon, 14 Dec 2026 10:05:00 GMT", now)).toBe(300)
})

it.each([[null, "later"], [1, "in about 1 second"], [45, "in about 45 seconds"], [600, "in about 10 minutes"], [7200, "in about 2 hours"]])("describes a wait of %s seconds", (seconds, text) => {
  expect(describeRetryAfter(seconds)).toBe(text)
})
