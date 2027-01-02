# Evidence format reference

**Evidence** is JSON that stores observations and, where applicable, the results of checking them. This reference covers the three forms of command evidence that the readers in `orbirig.evidence` validate. A verified execution adds the scenario, execution details, checks and outcome to the observation.

Validation checks a document's format and whether any saved results agree with its inputs. [Verification](verification.md) compares an observation with a chosen scenario and gives a `PASS` or `FAIL` result.

Choose the reader for the form of evidence you have. The version fields describe the JSON format independently of the OrbiRig package version.

| Evidence form | Version field | Current version | Python model |
| --- | --- | --- | --- |
| Observation | `evidence_format_version` | `1` | `CommandExecutionObservation` |
| Verified execution | `schema_version` | `1` | `VerifiedExecutionRecord` |
| Verified execution sequence | `schema_version` | `1` | `VerifiedExecutionSequence` |

[Simulation-run evidence](simulation-verification.md#versioned-run-evidence) uses schema 1 for `eps_eclipse`, schema 2 for `eps_eclipse_partial_shadow` and schema 3 for `eps_eclipse_circular`. The simulation reader checks the [supported version combinations](simulation-verification.md#version-compatibility) and recomputes completed runs under their recorded rules.

[Mars Express investigation evidence](mars-express.md#save-and-recheck-an-investigation) records archived observations, analysis settings and findings in its own versioned format.

## What validation establishes

Evidence is unsigned, so a document can pass validation if someone edits the observation and updates the results to match. Confirming that a command ran, who provided the data, or whether someone changed it requires independent information about its source.

## Shared JSON rules

Readers reject malformed JSON and repeated field names within any object, including nested objects. They also reject unsupported versions, missing or extra fields, incorrect JSON types and unsupported enum values. Version fields must be JSON integers, not booleans. Modes are exactly `NOMINAL` or `SAFE`; the only command type is `SET_OPERATING_MODE`.

Serialisers return JSON text with 2-space indentation, a stable field and array order, and 1 final LF newline. The same input models produce the same text. Reading JSON does not require object fields in a particular order, but result arrays must follow the order defined below. See [saving and reopening evidence](python.md#reopen-saved-verified-evidence) to write the text to UTF-8 files.

Before writing a verified execution or sequence, the serialiser recalculates the results using the same rules as the reader. It raises `ValueError` if the model's checks or outcomes disagree with those results.

## Observation evidence

The bundled [nominal-to-safe.json](examples/nominal-to-safe.json) contains a complete observation v1 document.

```json
{
  "evidence_format_version": 1,
  "command": {
    "command_type": "SET_OPERATING_MODE",
    "target_mode": "SAFE"
  },
  "pre_state": {"operating_mode": "NOMINAL"},
  "acknowledgement": {"accepted": true},
  "post_state": {"operating_mode": "SAFE"},
  "telemetry": {"operating_mode": "SAFE"}
}
```

`accepted` is a JSON boolean. The meaning of each reported value is explained in [verification concepts](verification.md#what-an-observation-records).

`serialize_execution_evidence(...)` returns JSON in this form. `deserialize_execution_evidence(...)` validates the format, fields and values and returns a `CommandExecutionObservation`. To [verify an existing observation in Python](python.md#verify-an-existing-observation), provide a separate scenario, execution ID and UTC execution time.

## Verified execution evidence

See [verified-execution.json](examples/verified-execution.json) for a complete record with 4 passing checks. The top-level object contains exactly:

| Field | Contents |
| --- | --- |
| `schema_version` | Integer `1` |
| `execution` | `execution_id`, `scenario_id` and `executed_at` |
| `observation` | The command, pre-state, acknowledgement, post-state and telemetry; no nested version field |
| `invariant_results` | Ordered checks, each with `invariant_id`, `passed`, `expected` and `actual` |
| `outcome` | `PASS` or `FAIL`, derived from all checks |

Scenario strings are listed in the [scenario table](verification.md#supported-scenarios). Each result's `passed` field is a boolean. Its `expected` and `actual` values are booleans for acknowledgement checks and mode strings for state and telemetry checks.

The checks appear in this order, using these `invariant_id` values:

| Position | Accepted transition | Expected rejection |
| --- | --- | --- |
| 1 | `pre_state_matches_expected` | `pre_state_matches_expected` |
| 2 | `acknowledgement_is_accepted` | `acknowledgement_is_rejected` |
| 3 | `post_state_matches_requested_mode` | `post_state_matches_pre_state` |
| 4 | `telemetry_matches_post_state` | `telemetry_matches_post_state` |

Their expected behaviour is defined in [verification concepts](verification.md#supported-scenarios).

`serialize_verified_execution_evidence(...)` returns a record's JSON representation. `deserialize_verified_execution_evidence(...)` validates the execution ID and timestamp, loads the observation and recalculates the checks. The saved check IDs, order, values, pass flags and outcome must match the recalculated results. This rule also allows a correctly recorded `FAIL`.

The [CLI example](cli.md#verify-the-bundled-example) produces this form of record and calculates the checks and outcome for you.

### Execution IDs

`execution_id` must be a string containing at least 1 non-whitespace character. Unicode surrogate code points (U+D800–U+DFFF) are rejected because they cannot be encoded as valid UTF-8 text. Other valid Unicode characters, including emoji, are preserved without replacement or normalisation.

For a Python subclass of `str`, such as `StrEnum`, the verified record and sequence continuity checks keep the ID's underlying text, including any leading and trailing spaces.

Paired surrogate escapes in JSON, such as `\ud83d\ude80`, decode to the valid character `🚀` and are accepted. Decoded IDs containing unpaired surrogates are rejected. The validation applies to new records, saved records and nested sequence members.

### UTC execution timestamps

`executed_at` describes when the recorded execution took place, not when verification ran. New Python records require a timezone-aware `datetime` with a zero UTC offset. The Python workflows check the ID and timestamp before sending a command to `ReferenceSpacecraft` or starting an external program. A UTC time without a date is invalid.

Saved evidence, the HTTP verification endpoint and the CLI share the same timestamp-text validation.

Use `YYYY-MM-DDTHH:MM:SS[.fraction](Z|+00:00)`, for example `2026-10-21T10:00:00Z`. Dates and times must be valid, hours must be `00`–`23` and the timezone must be explicitly zero. Non-zero offsets are rejected rather than converted.

Fractional seconds must be exactly representable in microseconds. Digits after the sixth decimal place are accepted only when all are zero: `.1234560` preserves `.123456`, while `.1234567` is rejected.

The following lossless input forms are also accepted:

- Compact calendar dates and ISO week dates.
- A single Unicode scalar value, such as a space or `🚀`, in place of `T`. Scalar values are Unicode code points outside the surrogate range U+D800–U+DFFF. In JSON, the paired escapes `\ud83d\ude80` represent the same single character as `🚀`.
- Compact times, omitted minutes or seconds, and a decimal comma.
- Zero offsets with either sign, with hours alone or with minutes and optional seconds, with or without colons. Fractional offset digits must all be zero.
- Fractions after hours or minutes only when all their digits are zero.

Serialised timestamps use `Z` and at most 6 fractional digits. Timestamps that would lose precision, non-zero offsets and unsupported forms are rejected across supported Python versions.

**Compatibility in v0.14.0** — Earlier versions could accept an unpaired surrogate such as `\ud800` or `\udfff` between the date and time in `executed_at`. OrbiRig now rejects affected execution records, sequences and saved EPS runs. Files downloaded from **Inspect evidence** before v0.14.0 may contain the original escape because inspection downloads preserve the submitted bytes. OrbiRig’s evidence writers always use `T` and never produce the affected form.

## Verified sequence evidence

See [verified-sequence.json](examples/verified-sequence.json) for a complete sequence that changes to `SAFE` and back to `NOMINAL`. The top-level object contains exactly `schema_version`, `records`, `continuity_results` and `outcome`.

`records` is an ordered array of at least 2 complete verified-execution documents. Each has its own `schema_version`. `continuity_results` has 1 result for every adjacent pair, in the same order. Each result contains exactly:

- `previous_execution_id` and `next_execution_id`;
- `expected_operating_mode` (the previous post-state mode) and `observed_operating_mode` (the next pre-state mode);
- `passed`, a boolean stating whether those modes match.

The sequence outcome is `PASS` only when every record and every continuity result passes. Records remain in the order they appear in the JSON. Execution IDs and timestamps may repeat, and timestamps do not have to increase.

`serialize_verified_execution_sequence_evidence(...)` returns JSON in this form. `deserialize_verified_execution_sequence_evidence(...)` reconstructs each record through the verified-execution reader. It then recomputes continuity in saved order and calculates the overall sequence outcome. The saved continuity checks and outcome must match these results exactly, including for `FAIL` sequences.

See [Python sequence verification](python.md#verify-an-ordered-sequence) for a complete example.
