import { ContextualGuide } from "../ContextualGuide";

const CATEGORIES = [
  {
    id: "eclipses",
    label: "Eclipses",
    content: (
      <dl>
        <dt>Eclipse phases</dt>
        <dd>In penumbra, Mars partly blocks sunlight. In umbra, Mars blocks it completely.
          {" "}The interval from penumbra entry to penumbra exit includes any time in full shadow.</dd>
        <dt>Coverage</dt>
        <dd>Coverage describes all three channels in a time window. A gap or a missing value can make coverage
          partial even when the selected channel has readings at every sample. Missing readings do not count as zero.</dd>
      </dl>
    ),
  },
  {
    id: "measurements",
    label: "Measurements",
    content: (
      <dl>
        <dt>Thermal current</dt>
        <dd>Each channel measures the electrical current in one spacecraft thermal power line, in amperes (A).
          {" "}The comparison shows the mean and the number of readings for that channel.</dd>
        <dt>Solar aspect angles</dt>
        <dd>These angles measure the direction of the Sun relative to the solar panel normal
          (perpendicular to the panel) and the spacecraft axes X, Y and Z. Angles are in degrees.
          {" "}A positive time offset means the matched angles were recorded after the current sample.</dd>
      </dl>
    ),
  },
  {
    id: "operations",
    label: "Operations",
    content: (
      <dl>
        <dt>Recorded operations</dt>
        <dd>Pointing describes the spacecraft’s orientation. Pointing intervals can overlap.
          {" "}The <strong>Near selected time</strong> button focuses the closest record in the chosen category
          while the timeline cursor stays at the selected time. Opening a command or flight event selects
          its timestamp. Opening a pointing interval selects the start of its visible portion.
          {" "}Timing alone cannot explain why a current changed.</dd>
      </dl>
    ),
  },
  {
    id: "checks",
    label: "Checks & source",
    content: (
      <dl>
        <dt>Recorded data checks</dt>
        <dd>The checks describe the internal consistency of eclipse events and spacecraft-axis angles.
          {" "}OrbiRig’s verification workflows use requirements for simplified spacecraft scenarios.</dd>
        <dt>Snapshot identity</dt>
        <dd>This tells you whether the observations match the bundled excerpt. A saved investigation
          can reproduce the calculations even when the observations contain inconsistencies.</dd>
      </dl>
    ),
  },
] as const;

export type GuideCategory = (typeof CATEGORIES)[number]["id"];

export function ObservationGuide({ initialCategory, onClose }: { initialCategory: GuideCategory; onClose: () => void }) {
  return <ContextualGuide title="How to read this"
    introduction="These terms explain how to interpret the Mars Express observations and what the recorded data checks can tell you."
    categories={CATEGORIES} initialCategory={initialCategory} onClose={onClose} />;
}
