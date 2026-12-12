import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { locationQueryError, searchLocations } from "./locations"

const provider = { features: [{ id: "place.pune", place_name: "Pune, Maharashtra, India", center: [73.8567, 18.5204] }] }
const fetcher = vi.fn<typeof fetch>()
beforeEach(() => { vi.stubEnv("VITE_MAPTILER_API_KEY", "fixture-public-key"); vi.stubGlobal("fetch", fetcher); fetcher.mockReset() })
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers() })
const search = (query = "Pune") => searchLocations(query, new AbortController().signal)

it("encodes Unicode and punctuation, caps results, disables autocomplete, and converts longitude/latitude ordering", async () => {
  fetcher.mockResolvedValue(Response.json(provider))
  expect(await search("  पुणे & Mumbai/India  ")).toEqual([{ id: "place.pune", label: "Pune, Maharashtra, India", latitude: 18.5204, longitude: 73.8567 }])
  const [url, options] = fetcher.mock.calls[0]
  expect(String(url)).toBe("https://api.maptiler.com/geocoding/%E0%A4%AA%E0%A5%81%E0%A4%A3%E0%A5%87%20%26%20Mumbai%2FIndia.json?key=fixture-public-key&limit=5&autocomplete=false")
  expect(options).toMatchObject({ credentials: "omit" })
  expect(new URL(String(url)).searchParams.has("proximity")).toBe(false)
})

it.each(["", "   ", "a", "x".repeat(121), "Pune\nIndia"])("rejects invalid query %j without requesting", async query => {
  await expect(search(query)).rejects.toThrow("between 2 and 120")
  expect(fetcher).not.toHaveBeenCalled()
})
it.each(["पुणे", "बेंगलुरु", "Gurugram", "Pimpri-Chinchwad"])("accepts place name %s", query => expect(locationQueryError(query)).toBeNull())
it("does not read the public key from the map style URL", async () => {
  vi.stubEnv("VITE_MAPTILER_API_KEY", "")
  vi.stubEnv("VITE_MAP_STYLE_URL", "https://api.maptiler.com/maps/example/style.json?key=not-for-extraction")
  await expect(search()).rejects.toThrow("not configured")
  expect(fetcher).not.toHaveBeenCalled()
})
it("accepts empty results", async () => {
  fetcher.mockResolvedValue(Response.json({ features: [] }))
  expect(await search()).toEqual([])
})
it.each([{}, null, { features: [null] }, { features: [{}] }, { features: [{ ...provider.features[0], center: [181, 20] }] }, { features: [{ ...provider.features[0], center: [73, -91] }] }, { features: [{ ...provider.features[0], place_name: "" }] }, { features: Array(6).fill(provider.features[0]) }])("rejects malformed response %j", async payload => {
  fetcher.mockResolvedValue(Response.json(payload))
  await expect(search()).rejects.toThrow("unexpected response")
})
it("rejects non-JSON responses without exposing contents", async () => {
  fetcher.mockResolvedValue(new Response("private upstream text"))
  await expect(search()).rejects.toThrow("unexpected response")
})
it.each([[429, "Too many"], [401, "unavailable for this site"], [403, "unavailable for this site"], [500, "temporarily unavailable"]])("sanitizes HTTP %i", async (code, message) => {
  fetcher.mockResolvedValue(new Response("private upstream text", { status: Number(code) }))
  await expect(search()).rejects.toThrow(String(message))
})
it("does not expose an authenticated URL from a network error", async () => {
  fetcher.mockRejectedValue(new Error("https://provider/?key=private"))
  await expect(search()).rejects.toThrow("Check your connection")
})
it("times out and aborts the request", async () => {
  vi.useFakeTimers()
  fetcher.mockImplementation((_url, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))))
  const result = expect(search()).rejects.toThrow("timed out")
  await vi.advanceTimersByTimeAsync(10_000)
  await result
  expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true)
})
it("propagates explicit cancellation separately from a network failure", async () => {
  fetcher.mockImplementation((_url, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))))
  const controller = new AbortController()
  const result = expect(searchLocations("Pune", controller.signal)).rejects.toMatchObject({ name: "AbortError" })
  controller.abort()
  await result
})
