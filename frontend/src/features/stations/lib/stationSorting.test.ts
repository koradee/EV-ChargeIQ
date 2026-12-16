import { expect, it } from "vitest"
import { filterStations as fixtures } from "@/test/stationFilterFixture"
import type { Station } from "@/features/stations/types"
import { DEFAULT_FILTERS, filterStations } from "./stationFilters"
import { rankingPower, sortStations } from "./stationSorting"

const ids = (stations: Station[]) => stations.map(station => station.id)

it("sorts nearest first with unknown distance last, without mutating the input", () => {
  const input = [...fixtures]
  const snapshot = ids(input)
  expect(ids(sortStations(input, "distance", DEFAULT_FILTERS))).toEqual([2, 1, 5, 3, 7, 6, 4])
  expect(ids(input)).toEqual(snapshot)
})

it("sorts by highest reported power, unknown power last, ties nearer first", () => {
  expect(ids(sortStations(fixtures, "power", DEFAULT_FILTERS))).toEqual([7, 4, 1, 3, 2, 5, 6])
  const tie = [{ ...fixtures[6], id: 70, distance_km: 9 }, fixtures[6]]
  expect(ids(sortStations(tie, "power", DEFAULT_FILTERS))).toEqual([7, 70])
})

it("ranks by the matching connection's power while connector filters are active", () => {
  const typeTwo = { ...DEFAULT_FILTERS, connectors: ["Type 2"] }
  // Station 1 ranks by its Type 2 (7.4 kW), not its CCS2 (60 kW), so station 2 (22 kW) comes first.
  expect(rankingPower(fixtures[0], typeTwo)).toBe(7.4)
  expect(ids(sortStations(filterStations(fixtures, typeTwo), "power", typeTwo))).toEqual([2, 1])
  expect(rankingPower(fixtures[0], DEFAULT_FILTERS)).toBe(60)
})

it("sorts names A–Z ignoring case and accents, with numbers in natural order and unnamed stations last", () => {
  const named: Station[] = [
    { ...fixtures[0], id: 10, name: "Station 10", distance_km: 1 },
    { ...fixtures[0], id: 9, name: "station 9", distance_km: 2 },
    { ...fixtures[0], id: 8, name: "Éclair Charging", distance_km: 3 },
    { ...fixtures[0], id: 11, name: null, distance_km: 0 },
    { ...fixtures[0], id: 12, name: "   ", distance_km: 0.5 },
  ]
  // Both unnamed stations (null and blank) sort last, the nearer one first.
  expect(ids(sortStations(named, "name", DEFAULT_FILTERS))).toEqual([8, 9, 10, 11, 12])
  expect(ids(sortStations(fixtures, "name", DEFAULT_FILTERS))).toEqual([1, 2, 3, 4, 5, 7, 6])
})

it("is deterministic: equal keys keep the provider's original order", () => {
  const same = [1, 2, 3].map(id => ({ ...fixtures[1], id, distance_km: null }))
  for (const order of ["distance", "power", "name"] as const) {
    expect(ids(sortStations(same, order, DEFAULT_FILTERS))).toEqual([1, 2, 3])
    expect(ids(sortStations(sortStations(same, order, DEFAULT_FILTERS), order, DEFAULT_FILTERS))).toEqual([1, 2, 3])
  }
})

it("handles empty input", () => {
  expect(sortStations([], "power", DEFAULT_FILTERS)).toEqual([])
})
