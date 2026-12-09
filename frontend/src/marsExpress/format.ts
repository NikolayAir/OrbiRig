export function utcTime(time: number, precision: "minute" | "second" | "millisecond" = "second") {
  const end = precision === "minute" ? 16 : precision === "second" ? 19 : 23;
  return new Date(time).toISOString().slice(11, end);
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
