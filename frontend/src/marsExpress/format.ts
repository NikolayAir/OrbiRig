export function utcTime(time: number, precision: "minute" | "second" | "millisecond" = "second") {
  const end = precision === "minute" ? 16 : precision === "second" ? 19 : 23;
  return new Date(time).toISOString().slice(11, end);
}
