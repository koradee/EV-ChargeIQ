import { useEffect, useEffectEvent, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Map, Marker, NavigationControl, Popup, setWorkerUrl } from "maplibre-gl"
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url"
import "maplibre-gl/dist/maplibre-gl.css"
import "./stationMap.css"
import type { Station, StationSearch } from "@/features/stations/types"
import { hasMapCoordinates, mapLatitude, nearbyLongitude, searchBounds } from "./mapGeometry"
import StationMapPopup from "./StationMapPopup"

export interface StationMapProps {
  stations: Station[]
  query: StationSearch
  selectedId: number | null
  onSelect: (id: number | null) => void
  visible: boolean
}

export default function StationMap({ stations, query, selectedId, onSelect, visible }: StationMapProps) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<Map | null>(null)
  const initialQuery = useRef(query)
  const markers = useRef<{ id: number; marker: Marker; button: HTMLButtonElement }[]>([])
  const [popupContent] = useState(() => document.createElement("div"))
  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading")
  const styleUrl = import.meta.env.VITE_MAP_STYLE_URL?.trim() || ""
  const select = useEffectEvent(onSelect)
  const selected = stations.find((station) => station.id === selectedId)
  const resizeMap = useEffectEvent(() => {
    const map = mapRef.current
    if (!map) return
    map.resize()
    if (!container.current?.clientWidth) return
    if (selected && hasMapCoordinates(selected)) {
      map.easeTo({ center: [nearbyLongitude(selected.longitude, query.longitude), selected.latitude], offset: [0, 70], duration: 0 })
    } else {
      map.fitBounds(searchBounds(query, stations), { padding: 55, maxZoom: 14, duration: 0 })
    }
  })
  // When the marker set changes (new search, filter or sort), keep a still-visible
  // selection in view; otherwise fit the search area. Filters never reinitialize the map.
  const frameMap = useEffectEvent((map: Map) => {
    if (selected && hasMapCoordinates(selected)) {
      map.easeTo({ center: [nearbyLongitude(selected.longitude, query.longitude), selected.latitude], offset: [0, 70], duration: 0 })
    } else {
      map.fitBounds(searchBounds(query, stations), { padding: 55, maxZoom: 14, duration: 0 })
    }
  })
  const isMapTiler = (() => {
    try { return new URL(styleUrl).hostname === "api.maptiler.com" } catch { return false }
  })()

  useEffect(() => {
    if (!styleUrl || !container.current) return
    let disposed = false
    let failed = false
    let map: Map | undefined
    let observer: ResizeObserver | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const onError = () => { failed = true; if (!disposed) setPhase("error") }
    const onLoad = () => {
      clearTimeout(timer)
      if (!disposed && !failed) setPhase("ready")
    }
    try {
      // MapLibre 6's runtime sibling lookup cannot follow Vite's relocated bundle.
      // Let Vite serve/bundle the worker and configure it before creating a map.
      setWorkerUrl(workerUrl)
      map = new Map({
        container: container.current,
        style: styleUrl,
        center: [initialQuery.current.longitude, mapLatitude(initialQuery.current.latitude)],
        zoom: 2,
        maxZoom: 18,
        attributionControl: { compact: false },
      })
      mapRef.current = map
      map.addControl(new NavigationControl({ showCompass: false }), "top-right")
      map.on("load", onLoad)
      map.on("error", onError)
      // A slow map may still finish successfully. Only actual map errors latch.
      timer = setTimeout(() => { if (!disposed) setPhase("error") }, 15000)
      observer = new ResizeObserver(() => resizeMap())
      observer.observe(container.current)
    } catch {
      // Report constructor/WebGL errors without leaking a configured URL or token.
      queueMicrotask(onError)
    }
    return () => {
      disposed = true
      clearTimeout(timer)
      observer?.disconnect()
      map?.off("load", onLoad)
      map?.off("error", onError)
      map?.remove()
      mapRef.current = null
    }
  }, [styleUrl])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const centerElement = document.createElement("span")
    centerElement.className = "station-search-center"
    centerElement.title = "Search center"
    centerElement.setAttribute("aria-label", "Search center")
    centerElement.setAttribute("role", "img")
    const centerMarker = new Marker({ element: centerElement })
      .setLngLat([query.longitude, mapLatitude(query.latitude)]).addTo(map)
    const entries = stations.filter(hasMapCoordinates).map((station, index) => {
      const button = document.createElement("button")
      button.type = "button"
      button.className = "station-map-marker"
      button.textContent = String(index + 1)
      button.setAttribute("aria-label", `Select ${station.name || `Station #${station.id}`}`)
      button.setAttribute("aria-pressed", "false")
      const click = () => select(station.id)
      button.addEventListener("click", click)
      const marker = new Marker({ element: button })
        .setLngLat([nearbyLongitude(station.longitude, query.longitude), station.latitude]).addTo(map)
      return { id: station.id, marker, button, click }
    })
    markers.current = entries
    frameMap(map)
    return () => {
      centerMarker.remove()
      for (const entry of entries) {
        entry.button.removeEventListener("click", entry.click)
        entry.marker.remove()
      }
      markers.current = []
    }
  }, [stations, query, styleUrl])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    for (const entry of markers.current) {
      entry.button.setAttribute("aria-pressed", String(entry.id === selectedId))
    }
    if (!selected || !hasMapCoordinates(selected)) return
    const coordinates: [number, number] = [nearbyLongitude(selected.longitude, query.longitude), selected.latitude]
    map.easeTo({
      center: coordinates,
      offset: [0, 70],
      zoom: Math.min(16, Math.max(map.getZoom(), 13)),
      duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 400,
    })
    const popup = new Popup({ anchor: "bottom", closeButton: false, closeOnClick: false, focusAfterOpen: false, offset: 26, maxWidth: "min(280px, calc(100% - 16px))" })
      .setLngLat(coordinates).setDOMContent(popupContent).addTo(map)
    return () => { popup.remove() }
  }, [selected, selectedId, query, popupContent, styleUrl])

  useEffect(() => {
    if (visible) resizeMap()
  }, [visible])

  if (!styleUrl) return <p className="rounded-xl border border-slate-700 p-6 text-sm text-slate-300">The basemap is not configured yet. Station details remain available in List view.</p>

  return (
    <div className="station-map min-w-0">
      {phase === "error" && <p role="alert" className="mb-3 rounded-lg border border-amber-300/30 p-3 text-sm text-amber-200">The map could not fully load. You can still use the station list. Check your connection or try again later.</p>}
      {phase === "loading" && <p className="mb-3 text-sm text-slate-400">Loading basemap…</p>}
      <div className="relative">
        <div ref={container} aria-label="Interactive station map" className="h-[420px] w-full overflow-hidden rounded-xl bg-slate-900 lg:h-[560px]" />
        {isMapTiler && <a href="https://www.maptiler.com/" target="_blank" rel="noreferrer" className="absolute bottom-20 left-2 rounded bg-white/90 p-1"><img src="https://api.maptiler.com/resources/logo.svg" alt="MapTiler logo" width="100" height="25" /></a>}
      </div>
      {selected && hasMapCoordinates(selected) && createPortal(<StationMapPopup station={selected} onClose={() => {
        markers.current.find(marker => marker.id === selectedId)?.button.focus()
        onSelect(null)
      }} />, popupContent)}
    </div>
  )
}
