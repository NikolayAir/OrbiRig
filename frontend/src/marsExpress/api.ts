export const INVESTIGATION_FILE_LIMIT = { bytes: 512 * 1024, label: "512 KiB" };

export type Span = readonly [number, number];
export type Sample = readonly [number, ...(number | null)[]];
export type RecordedEvent = readonly [number, string];
export type Pointing = readonly [number, number, string, boolean];
export type Consistency = "consistent" | "inconsistent" | "insufficient";
export type Phase = "before" | "umbra" | "after";

export interface CurrentSummary {
  count: number;
  mean_a: number | null;
  median_a: number | null;
  min_a: number | null;
  max_a: number | null;
}

export interface PhaseSummary {
  windows_ms: readonly Span[];
  rows: number;
  coverage: "observed" | "partial" | "unavailable";
  channels: Record<string, CurrentSummary>;
}

export interface Eclipse extends Record<Phase, PhaseSummary> {
  penumbra_ms: Span;
  penumbra_markers: readonly number[];
  umbra_ms: readonly Span[];
  umbra_markers: readonly (readonly number[])[];
  pointing_at_entry: readonly number[];
}

export interface Investigation {
  schema_version: 1;
  document_type: "mars_express_investigation";
  analysis_version: 1;
  matches_bundled_snapshot: boolean;
  snapshot_sha256: string;
  configuration: { before_and_after_ms: number; nearest_angle_ms: number; display_gap_after_ms: number };
  snapshot: {
    window_ms: Span;
    source: {
      mission: string;
      dataset: string;
      version: string;
      doi: string;
      attribution: string;
      licence: string;
      changes: string;
      channels: readonly { id: string; unit: string; group: string }[];
      archive: { name: string; publisher_md5: string; sha256: string };
      members: Record<string, string>;
    };
    currents: readonly Sample[];
    angles: readonly Sample[];
    commands: readonly RecordedEvent[];
    events: readonly RecordedEvent[];
    pointings: readonly Pointing[];
  };
  results: {
    eclipses: readonly Eclipse[];
    eclipse_check: {
      status: Consistency;
      paired_phases: number;
      issues: readonly { status: Consistency; code: string; marker_indices: readonly number[] }[];
    };
    geometry: {
      status: Consistency;
      evaluated: number;
      supported_at_ms: number | null;
      missing_ms: readonly number[];
      inconsistent_ms: readonly number[];
      out_of_range_ms: readonly number[];
      panel_missing_ms: readonly number[];
      panel_out_of_range_ms: readonly number[];
    };
    coverage: {
      day_current_rows: number;
      day_angle_rows: number;
      matched_current_rows: number;
      largest_offset_ms: number | null;
      alignment: readonly (readonly [number, number | null, number | null])[];
      current_gaps_ms: readonly Span[];
      angle_gaps_ms: readonly Span[];
    };
    daily_eclipse_context: { ltdata_minutes: number | null; evtf_mars_penumbra_ms_in_day: number };
  };
}

export interface OpenInvestigation {
  document: Investigation;
  json: string;
  fromFile: boolean;
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function arrayOf(value: unknown, matches: (item: unknown) => boolean): value is unknown[] {
  return Array.isArray(value) && value.every(matches);
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function nullableNumber(value: unknown): boolean {
  return value === null || (typeof value === "number" && Number.isFinite(value));
}

function time(value: unknown): value is number {
  return count(value) && Number.isFinite(new Date(value).getTime());
}

function span(value: unknown): value is Span {
  return Array.isArray(value) && value.length === 2 && time(value[0]) && time(value[1]) && value[0] < value[1];
}

function sample(value: unknown, width: number) {
  return Array.isArray(value) && value.length === width && time(value[0]) && value.slice(1).every(nullableNumber);
}

function event(value: unknown) {
  return Array.isArray(value) && value.length === 2 && time(value[0]) && typeof value[1] === "string";
}

function pointing(value: unknown) {
  return Array.isArray(value) && value.length === 4 && time(value[0]) && time(value[1]) && value[0] < value[1]
    && typeof value[2] === "string" && typeof value[3] === "boolean";
}

function sourceFields(value: unknown): value is Investigation["snapshot"]["source"] {
  if (!object(value)) return false;
  const { archive, channels, members } = value;
  return ["mission", "dataset", "version", "doi", "attribution", "changes"].every(field => typeof value[field] === "string")
    && typeof value.licence === "string" && value.licence.startsWith("https://")
    && object(archive) && ["name", "publisher_md5", "sha256"].every(field => typeof archive[field] === "string")
    && object(members) && Object.values(members).every(member => typeof member === "string")
    && arrayOf(channels, channel => object(channel) && ["id", "unit", "group"].every(
      field => typeof channel[field] === "string",
    )) && channels.length === 3;
}

function snapshotFields(value: unknown): value is Investigation["snapshot"] {
  return object(value) && sourceFields(value.source) && span(value.window_ms)
    && arrayOf(value.currents, row => sample(row, 4)) && arrayOf(value.angles, row => sample(row, 5))
    && arrayOf(value.events, event) && arrayOf(value.commands, event) && arrayOf(value.pointings, pointing);
}

function phaseFields(value: unknown, channels: readonly string[]) {
  if (!object(value) || !object(value.channels)) return false;
  const summaries = value.channels;
  return arrayOf(value.windows_ms, span) && count(value.rows)
    && (value.coverage === "observed" || value.coverage === "partial" || value.coverage === "unavailable")
    && channels.every(channel => {
      const current = summaries[channel];
      return Object.hasOwn(summaries, channel) && object(current) && count(current.count)
        && ["mean_a", "median_a", "min_a", "max_a"].every(field => nullableNumber(current[field]));
    });
}

function consistency(value: unknown) {
  return value === "consistent" || value === "inconsistent" || value === "insufficient";
}

function geometryFields(value: unknown) {
  return object(value) && consistency(value.status) && count(value.evaluated)
    && (value.supported_at_ms === null || time(value.supported_at_ms))
    && ["missing_ms", "inconsistent_ms", "out_of_range_ms", "panel_missing_ms", "panel_out_of_range_ms"]
      .every(field => arrayOf(value[field], time));
}

function coverageFields(value: unknown) {
  return object(value)
    && ["day_current_rows", "day_angle_rows", "matched_current_rows"].every(field => count(value[field]))
    && (value.largest_offset_ms === null || count(value.largest_offset_ms))
    && arrayOf(value.alignment, row => Array.isArray(row) && row.length === 3 && time(row[0])
      && (row[1] === null || time(row[1])) && nullableNumber(row[2]))
    && arrayOf(value.current_gaps_ms, span) && arrayOf(value.angle_gaps_ms, span);
}

// Validate the structure and links the view uses. Python supplies the analysis.
function supportedView(value: unknown): value is Investigation {
  if (!object(value) || value.schema_version !== 1 || value.analysis_version !== 1
    || value.document_type !== "mars_express_investigation" || typeof value.snapshot_sha256 !== "string"
    || typeof value.matches_bundled_snapshot !== "boolean") return false;
  const { snapshot, results, configuration } = value;
  if (!snapshotFields(snapshot) || !object(results) || !object(configuration)
    || !count(configuration.before_and_after_ms) || !count(configuration.nearest_angle_ms)
    || !count(configuration.display_gap_after_ms)) return false;

  const margin = configuration.before_and_after_ms;
  const channels = snapshot.source.channels.map(channel => channel.id);
  const eventIndices = (indices: unknown) => arrayOf(indices, index => count(index) && index < snapshot.events.length)
    && indices.length > 0;
  const { eclipse_check: check, daily_eclipse_context: daily } = results;
  return arrayOf(results.eclipses, eclipse => object(eclipse) && span(eclipse.penumbra_ms)
    && time(eclipse.penumbra_ms[0] - margin) && time(eclipse.penumbra_ms[1] + margin)
    && arrayOf(eclipse.umbra_ms, span) && eventIndices(eclipse.penumbra_markers)
    && arrayOf(eclipse.umbra_markers, eventIndices)
    && arrayOf(eclipse.pointing_at_entry, index => count(index) && index < snapshot.pointings.length)
    && ["before", "umbra", "after"].every(phase => phaseFields(eclipse[phase], channels)))
    && object(check) && consistency(check.status) && count(check.paired_phases)
    && arrayOf(check.issues, issue => object(issue) && consistency(issue.status)
      && typeof issue.code === "string" && eventIndices(issue.marker_indices))
    && geometryFields(results.geometry) && coverageFields(results.coverage)
    && object(daily) && nullableNumber(daily.ltdata_minutes) && count(daily.evtf_mars_penumbra_ms_in_day);
}

export async function openInvestigation(signal: AbortSignal, saved?: string): Promise<OpenInvestigation> {
  const base = "/api/telemetry/mars-express";
  const response = await fetch(base + (saved === undefined ? "/example" : "/inspect"), {
    signal,
    ...(saved === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: saved }),
  });
  // Send the original file text to Python so it can reject duplicate keys and
  // retain the returned JSON so downloading preserves the server's UTF-8 bytes.
  const json = await response.text();
  let decoded: unknown;
  try {
    decoded = JSON.parse(json);
  } catch {
    throw new Error("The investigation service returned an unreadable response.");
  }
  if (!response.ok) {
    const detail = object(decoded) ? decoded.detail : null;
    throw new Error(object(detail) && typeof detail.message === "string"
      ? detail.message : "The investigation could not be opened.");
  }
  if (!supportedView(decoded)) throw new Error("The investigation uses an unsupported format.");
  return { document: decoded, json, fromFile: saved !== undefined };
}
