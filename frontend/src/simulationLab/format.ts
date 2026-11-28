import type { TelemetrySample } from "./contract";

export const NUMBER = new Intl.NumberFormat("en-GB");
const ONE_DECIMAL = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const JOULES_PER_WH = 3_600;

export const energyWh = (energyJ: number) => energyJ / JOULES_PER_WH;
export const formatWh = (energyJ: number) => `${ONE_DECIMAL.format(energyWh(energyJ))} Wh`;
export const formatJ = (energyJ: number) => `${NUMBER.format(energyJ)} J`;
export const formatPercent = (part: number, whole: number) => `${ONE_DECIMAL.format(part / whole * 100)}%`;

// Use a true minus sign so negative values read correctly in assistive technology and print.
export function formatSigned(value: number, unit: string, format = (amount: number) => NUMBER.format(amount)) {
  if (value === 0) return `0 ${unit}`;
  return `${value > 0 ? "+" : "−"}${format(Math.abs(value))} ${unit}`;
}

export const formatSignedWh = (energyJ: number) =>
  formatSigned(energyJ, "Wh", amount => ONE_DECIMAL.format(energyWh(amount)));

export function timeLabel(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

export const isFresh = (sample: TelemetrySample) => sample.sampled_at_s === sample.t_s;
export const ageS = (sample: TelemetrySample) => sample.t_s - sample.sampled_at_s;
export const totalLoadW = (sample: TelemetrySample) => sample.base_load_w + sample.payload_power_w;
export const netPowerW = (sample: TelemetrySample) => sample.solar_power_w - totalLoadW(sample);
