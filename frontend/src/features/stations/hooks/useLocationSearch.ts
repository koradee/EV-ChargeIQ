import { useEffect, useRef, useState } from "react"
import { searchLocations } from "@/features/stations/api/locations"
import type { SearchLocation } from "@/features/stations/types"

type State =
  | { status: "idle" }
  | { status: "loading"; query: string }
  | { status: "success"; query: string; locations: SearchLocation[] }
  | { status: "error"; query: string; message: string }

export function useLocationSearch() {
  const [state, setState] = useState<State>({ status: "idle" })
  const active = useRef<{ query: string; controller: AbortController } | null>(null)
  useEffect(() => () => { active.current?.controller.abort() }, [])

  function cancel() {
    active.current?.controller.abort()
    active.current = null
    setState({ status: "idle" })
  }

  async function search(value: string) {
    const query = value.trim()
    if (active.current?.query === query) return
    active.current?.controller.abort()
    const controller = new AbortController()
    active.current = { query, controller }
    setState({ status: "loading", query })
    try {
      const locations = await searchLocations(query, controller.signal)
      if (!controller.signal.aborted) setState({ status: "success", query, locations })
    } catch (error) {
      if (!controller.signal.aborted) setState({ status: "error", query, message: error instanceof Error ? error.message : "Location search failed. Please try again." })
    } finally {
      if (active.current?.controller === controller) active.current = null
    }
  }
  return { state, search, cancel }
}
