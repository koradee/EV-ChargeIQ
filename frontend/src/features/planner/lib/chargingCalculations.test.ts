import { describe, expect, it } from "vitest"
import { calculateCharging, exampleChargingFields, formatCost, formatDuration, formatEnergy, parseChargingInputs, type ChargingInputs } from "./chargingCalculations"

const example: ChargingInputs = { batteryCapacityKwh: 60, currentSoc: 20, targetSoc: 80, chargerPowerKw: 30, tariffInrPerKwh: 12, efficiencyPercent: 90 }

it("calculates the documented example without intermediate rounding", () => {
  expect(calculateCharging(example)).toEqual({ batteryEnergyKwh: 36, inputEnergyKwh: 40, durationHours: 4 / 3, costInr: 480 })
  expect(formatDuration(4 / 3)).toBe("1 hour 20 minutes")
  expect(formatEnergy(36)).toBe("36.00 kWh")
  expect(formatCost(480)).toBe("₹480.00")
})

it("preserves full precision until display", () => {
  const result = calculateCharging({ ...example, batteryCapacityKwh: 62.7, currentSoc: 13.2, targetSoc: 77.4, efficiencyPercent: 87 })
  const energy = 62.7 * ((77.4 - 13.2) / 100)
  expect(result.batteryEnergyKwh).toBe(energy)
  expect(result.inputEnergyKwh).toBe(energy / 0.87)
  expect(result.costInr).toBe(result.inputEnergyKwh * 12)
  expect(result.inputEnergyKwh).not.toBe(Number(result.inputEnergyKwh.toFixed(2)))
})

it("allows zero tariff and 100% efficiency", () => {
  const result = calculateCharging({ ...example, tariffInrPerKwh: 0, efficiencyPercent: 100 })
  expect(result.costInr).toBe(0)
  expect(result.inputEnergyKwh).toBe(36)
  expect(result.durationHours).toBe(1.2)
})

it("allows full-battery charging, low-power charging, and large EV batteries", () => {
  expect(calculateCharging({ ...example, batteryCapacityKwh: 1000, currentSoc: 0, targetSoc: 100, chargerPowerKw: 0.5 }).batteryEnergyKwh).toBe(1000)
})

describe("input validation", () => {
  it.each([
    ["batteryCapacityKwh", 0], ["batteryCapacityKwh", -1],
    ["currentSoc", -1], ["currentSoc", 101],
    ["targetSoc", 20], ["targetSoc", 19], ["targetSoc", 101],
    ["efficiencyPercent", 0], ["efficiencyPercent", -1], ["efficiencyPercent", 101],
    ["chargerPowerKw", 0], ["chargerPowerKw", -1], ["tariffInrPerKwh", -1],
  ])("rejects %s=%s", (key, value) => {
    expect(() => calculateCharging({ ...example, [key]: value })).toThrow()
  })

  it.each(Object.keys(example) as (keyof ChargingInputs)[])("rejects every non-finite value for %s", (key) => {
    for (const value of [NaN, Infinity, -Infinity]) {
      expect(() => calculateCharging({ ...example, [key]: value })).toThrow()
    }
  })

  it.each(["", " ", "NaN", "Infinity", "-Infinity", "0x10", "1e2", "1,000", "12kWh", "1.2.3", "--2", "9".repeat(400)])("rejects invalid numeric text %s", (value) => {
    for (const key of Object.keys(exampleChargingFields)) {
      const result = parseChargingInputs({ ...exampleChargingFields, [key]: value })
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.errors).toHaveProperty(key)
    }
  })

  it("accepts trimmed decimal inputs without clamping", () => {
    const result = parseChargingInputs({ ...exampleChargingFields, chargerPowerKw: " .5 ", tariffInrPerKwh: "0" })
    expect(result).toMatchObject({ ok: true, inputs: { chargerPowerKw: 0.5, tariffInrPerKwh: 0 } })
    expect(parseChargingInputs({ ...exampleChargingFields, targetSoc: "100.1" }).ok).toBe(false)
  })

  it("rejects overflow, underflow, and durations beyond safe minute precision", () => {
    expect(() => calculateCharging({ ...example, batteryCapacityKwh: Number.MAX_VALUE })).toThrow(/numerical range/)
    expect(() => calculateCharging({ ...example, batteryCapacityKwh: Number.MIN_VALUE, targetSoc: 21 })).toThrow(/numerical range/)
    expect(() => calculateCharging({ ...example, chargerPowerKw: 1e-20 })).toThrow(/numerical range/)
  })
})

it("never reports zero minutes for a positive sub-minute duration", () => {
  expect(formatDuration(0.00001)).toBe("Less than 1 minute")
  expect(formatDuration(0.016)).toBe("Less than 1 minute")
  expect(formatDuration(1 / 60)).toBe("0 hours 1 minute")
  expect(formatDuration(59.6 / 60)).toBe("1 hour 0 minutes")
})
