import type { Span } from "./api";

type TimePrecision = "minute" | "second" | "millisecond";
const SHORT_UTC_DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export function utcTime(time: number, precision: TimePrecision = "second") {
  const end = precision === "minute" ? 16 : precision === "second" ? 19 : 23;
  return new Date(time).toISOString().slice(11, end);
}

export function utcTimeForDay(
  time: number,
  [start, end]: Span,
  precision: TimePrecision = time % 1000 === 0 ? "second" : "millisecond",
) {
  const clock = utcTime(time, precision);
  return start <= time && time < end ? clock : SHORT_UTC_DATE.format(time) + " " + clock;
}

export function utcTimestamp(time: number) {
  const iso = new Date(time).toISOString();
  return iso.slice(0, 10) + " " + iso.slice(11, 23) + " UTC";
}

export function numberText(value: number | null | undefined, digits = 4) {
  if (value == null) return "Unavailable";
  if (value !== 0 && Math.abs(value) < 10 ** -digits) return value.toExponential(3);
  return value.toLocaleString("en-GB", { maximumFractionDigits: digits });
}
