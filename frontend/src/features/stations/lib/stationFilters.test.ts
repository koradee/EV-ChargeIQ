import { describe, expect, it } from "vitest"
import { filterStations as fixtures } from "@/test/stationFilterFixture"
import type { Station } from "@/features/stations/types"
import {
  activeFilterCount, classifyStatus, connectorLabel, connectorOptions, DEFAULT_FILTERS, filterStations,
  groupConnectors, knownPower, matchingConnections, maxReportedPower, UNKNOWN_CONNECTOR, type StationFilters,
} from "./stationFilters"

const ids = (stations: Station[]) => stations.map(station => station.id)
const filters = (overrides: Partial<StationFilters>): StationFilters => ({ ...DEFAULT_FILTERS, ...overrides })

describe("connector labels", () => {
  it.each([
    ["CCS (Type 2)", "CCS2"], ["CCS (Type 1)", "CCS1"], ["CCS", "CCS"], ["Type 2 (Tethered Connector) ", "Type 2"],
    ["Type 2 (Socket Only)", "Type 2"], ["CHAdeMO", "CHAdeMO"], ["Bharat DC-001", "Bharat DC-001"], ["Bharat AC-001", "Bharat AC-001"],
    ["Type 1 (J1772)", "Type 1 (J1772)"], ["GB-T DC - GB/T 20234.3", "GB/T DC"], ["IEC 60309 3-pin", "IEC 60309"],
    ["Tesla (Model S/X)", "Tesla / NACS"], ["Type M", "Type M"], ["Blue Commando (2P+E)", "Blue Commando (2P+E)"],
    ["  Odd   spacing  ", "Odd spacing"],
  ])("normalizes %j to %j", (raw, label) => {
    expect(connectorLabel(raw)).toBe(label)
  })

  it.each([null, undefined, "", "   ", "Unknown", "UNKNOWN"])("treats %j as an unknown type", raw => {
    expect(connectorLabel(raw)).toBeNull()
  })
})

describe("power", () => {
  it.each([[60, 60], [0.5, 0.5], [0, null], [-3, null], [null, null], [undefined, null], [NaN, null], [Infinity, null]])(
    "only treats positive finite values as known (%s)", (raw, expected) => {
      expect(knownPower(raw)).toBe(expected)
    })

  it("finds the maximum known power and ignores unknowns", () => {
    expect(maxReportedPower([{ type: null, power_kw: null }, { type: "x", power_kw: 7.4 }, { type: "y", power_kw: 60 }])).toBe(60)
    expect(maxReportedPower([{ type: null, power_kw: null }])).toBeNull()
  })
})

describe("filtering returned stations", () => {
  it("returns every station, unchanged and in order, with no active filters", () => {
    const result = filterStations(fixtures, DEFAULT_FILTERS)
    expect(ids(result)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(result).not.toBe(fixtures)
    expect(result[0]).toBe(fixtures[0])
  })

  it("filters by a single connector type", () => {
    expect(ids(filterStations(fixtures, filters({ connectors: ["CCS2"] })))).toEqual([1, 3, 7])
  })

  it("uses OR matching across several connector types", () => {
    expect(ids(filterStations(fixtures, filters({ connectors: ["CHAdeMO", "Type 2"] })))).toEqual([1, 2, 3])
  })

  it("matches unknown connector types, including stations with no connector list", () => {
    expect(ids(filterStations(fixtures, filters({ connectors: [UNKNOWN_CONNECTOR] })))).toEqual([4, 6])
  })

  it.each([
    ["up_to_22", [1, 2, 5]], ["above_22", [1, 3, 4, 7]], ["50_plus", [1, 4, 7]], ["100_plus", [4, 7]],
  ] as const)("applies the %s power range to known connection power only", (power, expected) => {
    expect(ids(filterStations(fixtures, filters({ power })))).toEqual(expected)
  })

  it("never matches stations whose power is unknown when a power range is set", () => {
    expect(ids(filterStations(fixtures, filters({ power: "up_to_22" })))).not.toContain(6)
    expect(ids(filterStations(fixtures, filters({ connectors: ["CHAdeMO"], power: "up_to_22" })))).toEqual([])
  })

  it("requires the connector type and the power on the same connection", () => {
    // Station 1 has CCS2 at 60 kW and Type 2 at 7.4 kW: Type 2 + 50 kW must not match.
    expect(ids(filterStations(fixtures, filters({ connectors: ["Type 2"], power: "50_plus" })))).toEqual([])
    // Station 3 has CHAdeMO (no power) and CCS2 at 30 kW: CHAdeMO + above 22 kW must not match.
    expect(ids(filterStations(fixtures, filters({ connectors: ["CHAdeMO"], power: "above_22" })))).toEqual([])
    expect(ids(filterStations(fixtures, filters({ connectors: ["CCS2"], power: "50_plus" })))).toEqual([1, 7])
    expect(matchingConnections(fixtures[0], filters({ connectors: ["Type 2"], power: "up_to_22" }))).toEqual([fixtures[0].connectors![1]])
  })

  it.each([
    ["operational", [1, 2, 5, 7]], ["non_operational", [3, 6]], ["unknown", [4]],
  ] as const)("filters by reported %s status", (status, expected) => {
    expect(ids(filterStations(fixtures, filters({ status })))).toEqual(expected)
  })

  it("combines connector, power and status filters", () => {
    expect(ids(filterStations(fixtures, filters({ connectors: ["CCS2", "CHAdeMO"], power: "above_22", status: "operational" })))).toEqual([1, 7])
    expect(ids(filterStations(fixtures, filters({ connectors: ["CCS2"], status: "non_operational" })))).toEqual([3])
  })

  it("handles empty result sets", () => {
    expect(filterStations([], filters({ connectors: ["CCS2"] }))).toEqual([])
    expect(connectorOptions([])).toEqual([])
  })
})

describe("provider status", () => {
  it.each([
    ["Operational", "operational", "Reported operational"],
    ["Partly Operational (Mixed)", "operational", "Reported partly operational"],
    ["Currently Available (Automated Status)", "operational", "Reported operational"],
    ["Not Operational", "non_operational", "Reported non-operational"],
    ["Temporarily Unavailable", "non_operational", "Reported non-operational"],
    ["Planned For Future Date", "non_operational", "Reported non-operational"],
    ["Removed (Decommissioned)", "non_operational", "Reported non-operational"],
    ["Unknown", "unknown", "Status unknown"], [null, "unknown", "Status unknown"], ["", "unknown", "Status unknown"],
    ["Something new", "unknown", "Status unknown"],
  ])("classifies %j", (raw, group, label) => {
    expect(classifyStatus(raw)).toEqual({ group, label })
  })

  it("never describes a station as free or available", () => {
    for (const raw of ["Currently Available (Automated Status)", "Currently In Use (Automated Status)", "Operational"]) {
      expect(classifyStatus(raw).label).not.toMatch(/available|free/i)
    }
  })
})

describe("connector options and counts", () => {
  it("lists only types present in the results, de-duplicated, most common first, unknown last", () => {
    expect(connectorOptions(fixtures)).toEqual([
      { key: "CCS2", label: "CCS2", count: 3 },
      { key: "Type 2", label: "Type 2", count: 2 },
      { key: "CHAdeMO", label: "CHAdeMO", count: 1 },
      { key: "IEC 60309", label: "IEC 60309", count: 1 },
      { key: UNKNOWN_CONNECTOR, label: "Type not reported", count: 2 },
    ])
  })

  it("keeps a selected type that is absent from new results so it can be cleared", () => {
    expect(connectorOptions([fixtures[1]], ["CHAdeMO"])).toEqual([
      { key: "Type 2", label: "Type 2", count: 1 }, { key: "CHAdeMO", label: "CHAdeMO", count: 0 },
    ])
  })

  it("counts active filters", () => {
    expect(activeFilterCount(DEFAULT_FILTERS)).toBe(0)
    expect(activeFilterCount(filters({ connectors: ["CCS2", "Type 2"], power: "50_plus", status: "operational" }))).toBe(4)
  })

  it("groups a station's connections by type with their highest known power", () => {
    const stationWithPair: Station = { ...fixtures[0], connectors: [
      { type: "CCS (Type 2)", power_kw: 30 }, { type: "CCS (Type 2)", power_kw: 60 }, { type: "Type 2 (Tethered Connector) ", power_kw: null },
    ] }
    expect(groupConnectors(stationWithPair)).toEqual([
      { key: "CCS2", label: "CCS2", count: 2, maxPower: 60, rawPowers: [30, 60] },
      { key: "Type 2", label: "Type 2", count: 1, maxPower: null, rawPowers: [null] },
    ])
    expect(groupConnectors(fixtures[5])).toEqual([])
  })
})
