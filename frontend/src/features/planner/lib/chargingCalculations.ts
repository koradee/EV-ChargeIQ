export interface ChargingInputs {
  batteryCapacityKwh: number
  currentSoc: number
  targetSoc: number
  chargerPowerKw: number
  tariffInrPerKwh: number
  efficiencyPercent: number
}

export type ChargingFields = Record<keyof ChargingInputs, string>
export type ChargingErrors = Partial<Record<keyof ChargingInputs, string>>

export interface ChargingEstimate {
  batteryEnergyKwh: number
  inputEnergyKwh: number
  durationHours: number
  costInr: number
}

export const exampleChargingFields: ChargingFields = {
  batteryCapacityKwh: "60",
  currentSoc: "20",
  targetSoc: "80",
  chargerPowerKw: "30",
  tariffInrPerKwh: "12",
  efficiencyPercent: "90",
}

export function validateChargingInputs(inputs: ChargingInputs): ChargingErrors {
  const errors: ChargingErrors = {}
  for (const key of Object.keys(inputs) as (keyof ChargingInputs)[]) {
    if (!Number.isFinite(inputs[key])) errors[key] = "Enter a finite number."
  }
  if (!(inputs.batteryCapacityKwh > 0)) errors.batteryCapacityKwh = "Battery capacity must be greater than 0 kWh."
  if (!(inputs.currentSoc >= 0 && inputs.currentSoc <= 100)) errors.currentSoc = "Current charge must be between 0 and 100%."
  if (!(inputs.targetSoc > inputs.currentSoc && inputs.targetSoc <= 100)) errors.targetSoc = "Target charge must be greater than current charge and at most 100%."
  if (!(inputs.chargerPowerKw > 0)) errors.chargerPowerKw = "Charger power must be greater than 0 kW."
  if (!(inputs.tariffInrPerKwh >= 0)) errors.tariffInrPerKwh = "Electricity tariff must be zero or greater."
  if (!(inputs.efficiencyPercent > 0 && inputs.efficiencyPercent <= 100)) errors.efficiencyPercent = "Efficiency must be greater than 0% and at most 100%."
  return errors
}

export function parseChargingInputs(fields: ChargingFields):
  | { ok: true; inputs: ChargingInputs }
  | { ok: false; errors: ChargingErrors } {
  const inputs = {} as ChargingInputs
  const errors: ChargingErrors = {}
  for (const key of Object.keys(exampleChargingFields) as (keyof ChargingInputs)[]) {
    const value = fields[key].trim()
    // Decimal notation only: no partial parsing, commas, hexadecimal, or exponents.
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) || !Number.isFinite(Number(value))) {
      errors[key] = "Enter a finite decimal number (for example, 12.5)."
    }
    inputs[key] = Number(value)
  }
  const combined = { ...validateChargingInputs(inputs), ...errors }
  return Object.keys(combined).length ? { ok: false, errors: combined } : { ok: true, inputs }
}

export function calculateCharging(inputs: ChargingInputs): ChargingEstimate {
  const errors = validateChargingInputs(inputs)
  if (Object.keys(errors).length) throw new Error(Object.values(errors)[0])
  const batteryEnergyKwh = inputs.batteryCapacityKwh * ((inputs.targetSoc - inputs.currentSoc) / 100)
  const inputEnergyKwh = batteryEnergyKwh / (inputs.efficiencyPercent / 100)
  const durationHours = inputEnergyKwh / inputs.chargerPowerKw
  const costInr = inputEnergyKwh * inputs.tariffInrPerKwh
  const result = { batteryEnergyKwh, inputEnergyKwh, durationHours, costInr }
  if (!Object.values(result).every(Number.isFinite)
    || batteryEnergyKwh <= 0 || inputEnergyKwh <= 0 || durationHours <= 0
    || !Number.isSafeInteger(Math.round(durationHours * 60))
    || (inputs.tariffInrPerKwh > 0 && costInr === 0)) {
    throw new Error("These values exceed the calculator's numerical range. Review the inputs.")
  }
  return result
}

const decimalFormatter = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const currencyFormatter = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 })

export const formatEnergy = (value: number) => `${decimalFormatter.format(value)} kWh`
export const formatCost = (value: number) => currencyFormatter.format(value)

export function formatDuration(hours: number): string {
  if (hours < 1 / 60) return "Less than 1 minute"
  const totalMinutes = Math.round(hours * 60)
  const wholeHours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return `${wholeHours.toLocaleString("en-IN")} ${wholeHours === 1 ? "hour" : "hours"} ${minutes} ${minutes === 1 ? "minute" : "minutes"}`
}
