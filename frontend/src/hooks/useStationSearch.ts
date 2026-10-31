import { useEffect, useRef, useState } from "react"
import { searchStations } from "@/api/stations"
import type { StationSearch, StationSearchResponse } from "@/types/station"

type SearchState =
  | { status: "idle" }
  | { status: "loading"; query: StationSearch }
  | { status: "success"; query: StationSearch; result: StationSearchResponse }
  | { status: "error"; query: StationSearch; message: string }

export function useStationSearch() {
  const [state, setState] = useState<SearchState>({ status: "idle" })
  const active = useRef<{ controller: AbortController; key: string } | null>(null)

  useEffect(() => () => { active.current?.controller.abort() }, [])

  async function search(query: StationSearch) {
    const key = JSON.stringify(query)
    if (active.current?.key === key) return
    active.current?.controller.abort()
    const controller = new AbortController()
    active.current = { controller, key }
    setState({ status: "loading", query })
    try {
      const result = await searchStations(query, controller.signal)
      if (!controller.signal.aborted) setState({ status: "success", query, result })
    } catch (error) {
      if (!controller.signal.aborted) {
        setState({ status: "error", query, message: error instanceof Error ? error.message : "Station search failed. Please try again." })
      }
    } finally {
      if (active.current?.controller === controller) active.current = null
    }
  }

  function cancel() {
    active.current?.controller.abort()
    active.current = null
    setState({ status: "idle" })
  }

  return { state, search, cancel }
}
