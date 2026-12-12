import { useEffect, useRef, useState } from "react"
import { searchStations } from "@/features/stations/api/stations"
import type { StationSearch, StationSearchResponse } from "@/features/stations/types"

type SearchState =
  | { status: "idle" }
  | { status: "loading"; query: StationSearch }
  | { status: "success"; query: StationSearch }
  | { status: "error"; query: StationSearch; message: string }

export function useStationSearch() {
  const [state, setState] = useState<SearchState>({ status: "idle" })
  // Retain the last completed response so the map survives intervening requests.
  const [data, setData] = useState<{ query: StationSearch; result: StationSearchResponse } | null>(null)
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
      if (!controller.signal.aborted) {
        setData({ query, result })
        setState({ status: "success", query })
      }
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

  return { state, data, search, cancel }
}
