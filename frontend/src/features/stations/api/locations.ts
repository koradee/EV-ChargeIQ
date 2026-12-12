import type { SearchLocation } from "@/features/stations/types"

export function locationQueryError(query: string): string | null {
  const length = [...query.trim()].length
  return length < 2 || length > 120 || [...query].some(character => character.codePointAt(0)! < 32 || character.codePointAt(0) === 127)
    ? "Enter a city or place name between 2 and 120 characters." : null
}

export function locationSearchConfigured(): boolean {
  return Boolean(import.meta.env.VITE_MAPTILER_API_KEY?.trim())
}

const malformed = "The location service returned an unexpected response. Please try again."
function parseLocations(payload: unknown): SearchLocation[] {
  if (!payload || typeof payload !== "object" || !("features" in payload) || !Array.isArray(payload.features)) throw new Error(malformed)
  if (payload.features.length > 5) throw new Error(malformed)
  return payload.features.map((feature: unknown) => {
    if (!feature || typeof feature !== "object") throw new Error(malformed)
    const item = feature as Record<string, unknown>
    if (typeof item.id !== "string" || !item.id || typeof item.place_name !== "string" || !item.place_name.trim() || !Array.isArray(item.center) || item.center.length !== 2) throw new Error(malformed)
    const [longitude, latitude] = item.center
    if (typeof latitude !== "number" || !Number.isFinite(latitude) || Math.abs(latitude) > 90 || typeof longitude !== "number" || !Number.isFinite(longitude) || Math.abs(longitude) > 180) throw new Error(malformed)
    return { id: item.id, label: item.place_name.trim(), latitude, longitude }
  }).filter((item, index, all) => all.findIndex(other => other.id === item.id) === index)
}

export async function searchLocations(query: string, signal: AbortSignal): Promise<SearchLocation[]> {
  const invalid = locationQueryError(query)
  if (invalid) throw new Error(invalid)
  const key = import.meta.env.VITE_MAPTILER_API_KEY?.trim()
  if (!key) throw new Error("Place search is not configured. Use Advanced Search to enter coordinates.")
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener("abort", abort, { once: true })
  if (signal.aborted) controller.abort()
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, 10_000)
  try {
    const params = new URLSearchParams({ key, limit: "5", autocomplete: "false" })
    let response: Response
    try {
      response = await fetch(`https://api.maptiler.com/geocoding/${encodeURIComponent(query.trim())}.json?${params}`, {
        signal: controller.signal, credentials: "omit", headers: { Accept: "application/json" },
      })
    } catch {
      throw new Error("Could not reach the location service. Check your connection and try again.")
    }
    if (!response.ok) {
      if (response.status === 429) throw new Error("Too many location searches. Wait a moment before retrying.")
      if (response.status === 401 || response.status === 403) throw new Error("Place search is unavailable for this site. Use Advanced Search or contact the site administrator.")
      throw new Error("The location service is temporarily unavailable. Please try again later.")
    }
    let payload: unknown
    try { payload = await response.json() } catch { throw new Error(malformed) }
    return parseLocations(payload)
  } catch (error) {
    if (signal.aborted) throw new DOMException("Location search cancelled", "AbortError")
    if (timedOut) throw new Error("Location search timed out. Please try again.", { cause: error })
    throw error
  } finally {
    clearTimeout(timer)
    signal.removeEventListener("abort", abort)
  }
}
