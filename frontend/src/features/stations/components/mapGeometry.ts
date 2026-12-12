import type { Station, StationSearch } from "@/features/stations/types"

export const MAX_MAP_LATITUDE = 85.051129

export function hasMapCoordinates(station: Station): station is Station & { latitude: number; longitude: number } {
  return typeof station.latitude === "number" && Number.isFinite(station.latitude)
    && Math.abs(station.latitude) <= MAX_MAP_LATITUDE
    && typeof station.longitude === "number" && Number.isFinite(station.longitude)
    && Math.abs(station.longitude) <= 180
}

export function mapLatitude(latitude: number) {
  return Math.max(-MAX_MAP_LATITUDE, Math.min(MAX_MAP_LATITUDE, latitude))
}

// Keep neighboring stations together across the antimeridian.
export function nearbyLongitude(longitude: number, center: number) {
  return center + ((longitude - center + 540) % 360) - 180
}

export function searchBounds(query: StationSearch, stations: Station[]): [[number, number], [number, number]] {
  const latitude = mapLatitude(query.latitude)
  const latitudeSpan = query.radius_km / 111.32
  const longitudeSpan = Math.min(180, latitudeSpan / Math.cos(latitude * Math.PI / 180))
  let west = query.longitude - longitudeSpan
  let east = query.longitude + longitudeSpan
  let south = mapLatitude(latitude - latitudeSpan)
  let north = mapLatitude(latitude + latitudeSpan)
  for (const station of stations.filter(hasMapCoordinates)) {
    const longitude = nearbyLongitude(station.longitude, query.longitude)
    west = Math.min(west, longitude)
    east = Math.max(east, longitude)
    south = Math.min(south, station.latitude)
    north = Math.max(north, station.latitude)
  }
  return [[west, south], [east, north]]
}
