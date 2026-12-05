import type { TelemetrySample } from "./contract";

export const NUMBER = new Intl.NumberFormat("en-GB");
const ONE_DECIMAL = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const JOULES_PER_WH = 3_600;
const JOULES_PER_TENTH_WH = BigInt(JOULES_PER_WH / 10);
// A displayed quantity and its unit belong on the same line.
const UNIT_SPACE = "\u00a0";

export const energyWh = (energyJ: number) => energyJ / JOULES_PER_WH;
export const formatWh = (energyJ: number) => `${ONE_DECIMAL.format(energyWh(energyJ))}${UNIT_SPACE}Wh`;
export const formatJ = (energyJ: number) => `${NUMBER.format(energyJ)}${UNIT_SPACE}J`;
export const formatW = (powerW: number | bigint) => `${powerW}${UNIT_SPACE}W`;
export const formatPercent = (part: number, whole: number) => `${ONE_DECIMAL.format(part / whole * 100)}%`;

// Use a true minus sign so negative values read correctly in assistive technology and print.
export function formatSigned(
  value: number | bigint,
  unit: string,
  format = (amount: number | bigint) => NUMBER.format(amount),
) {
  if (value === 0 || value === 0n) return `0${UNIT_SPACE}${unit}`;
  const negative = value < 0;
  return `${negative ? "−" : "+"}${format(negative ? -value : value)}${UNIT_SPACE}${unit}`;
}

export function formatEnergyDifference(energyJ: bigint) {
  const magnitudeJ = energyJ < 0n ? -energyJ : energyJ;
  // Round in whole joules so a large difference keeps the correct decimal digit.
  const tenthsWh = (magnitudeJ + JOULES_PER_TENTH_WH / 2n) / JOULES_PER_TENTH_WH;
  if (tenthsWh === 0n) return formatSigned(energyJ, "J");
  return formatSigned(energyJ, "Wh", () => `${NUMBER.format(tenthsWh / 10n)}.${tenthsWh % 10n}`);
}

export function timeLabel(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

export const isFresh = (sample: TelemetrySample) => sample.sampled_at_s === sample.t_s;
export const ageS = (sample: TelemetrySample) => sample.t_s - sample.sampled_at_s;
// Each field is a safe integer, but adding or subtracting readings can exceed that range.
export const totalLoadW = (sample: TelemetrySample) => BigInt(sample.base_load_w) + BigInt(sample.payload_power_w);
export const netPowerW = (sample: TelemetrySample) => BigInt(sample.solar_power_w) - totalLoadW(sample);
