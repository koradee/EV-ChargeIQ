import { vi } from "vitest"

export const maps: MockMap[] = []
export const markers: MockMarker[] = []
export const popups: MockPopup[] = []
export const observers: MockResizeObserver[] = []
export const behavior = { failConstructor: false }
export const setWorkerUrl = vi.fn<(url: string) => void>()

export class MockMap {
  workerUrlAtCreation = setWorkerUrl.mock.lastCall?.[0]
  container: HTMLElement
  handlers = new globalThis.Map<string, Set<() => void>>()
  addControl = vi.fn()
  fitBounds = vi.fn()
  easeTo = vi.fn()
  resize = vi.fn()
  getZoom = vi.fn(() => 10)
  remove = vi.fn()
  constructor(options: { container: HTMLElement }) {
    if (behavior.failConstructor) throw new Error("Private style URL")
    this.container = options.container
    maps.push(this)
  }
  on = vi.fn((name: string, handler: () => void) => {
    if (!this.handlers.has(name)) this.handlers.set(name, new Set())
    this.handlers.get(name)?.add(handler)
  })
  off = vi.fn((name: string, handler: () => void) => { this.handlers.get(name)?.delete(handler) })
  emit(name: string) { this.handlers.get(name)?.forEach((handler) => handler()) }
}

export class MockMarker {
  element: HTMLElement
  setLngLat = vi.fn(() => this)
  remove = vi.fn(() => { this.element.remove() })
  constructor(options: { element: HTMLElement }) {
    this.element = options.element
    markers.push(this)
  }
  addTo(map: MockMap) { map.container.append(this.element); return this }
}

export class MockPopup {
  element?: HTMLElement
  setLngLat = vi.fn(() => this)
  remove = vi.fn(() => { this.element?.remove() })
  constructor() { popups.push(this) }
  setDOMContent(element: HTMLElement) { this.element = element; return this }
  addTo(map: MockMap) { if (this.element) map.container.append(this.element); return this }
}

export class MockResizeObserver {
  callback: () => void
  observe = vi.fn()
  disconnect = vi.fn()
  constructor(callback: () => void) { this.callback = callback; observers.push(this) }
}

export function resetMapMocks() {
  maps.length = 0
  markers.length = 0
  popups.length = 0
  observers.length = 0
  behavior.failConstructor = false
  vi.stubGlobal("ResizeObserver", MockResizeObserver)
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })))
  vi.stubEnv("VITE_MAP_STYLE_URL", "https://tiles.example.test/style.json")
}

export const maplibreMock = {
  setWorkerUrl,
  Map: MockMap,
  Marker: MockMarker,
  Popup: MockPopup,
  NavigationControl: class {},
}
