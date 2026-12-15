import { useId, useRef, useState, type KeyboardEvent } from "react";

import { OutlineIcon } from "../OutlineIcon";
import { restoreButtonFocus } from "../formHelpers";

const CATEGORIES = [
  {
    id: "eclipses",
    label: "Eclipses",
    definitions: (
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
    definitions: (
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
    definitions: (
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
    definitions: (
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

type GuideCategory = (typeof CATEGORIES)[number]["id"];

export function ObservationGuide({ initialCategory }: { initialCategory: GuideCategory }) {
  const id = useId();
  const [category, setCategory] = useState(initialCategory);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  function openGuide() {
    if (!dialog.current) return;
    setCategory(initialCategory);
    dialog.current.showModal();
    dialog.current.scrollTop = 0;
    if (content.current) content.current.scrollTop = 0;
  }

  function selectTab(index: number) {
    setCategory(CATEGORIES[index].id);
    tabs.current[index]?.focus();
  }

  function navigateTabs(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const count = CATEGORIES.length;
    let next: number;
    switch (event.key) {
      case "ArrowLeft":
        next = (index + count - 1) % count;
        break;
      case "ArrowRight":
        next = (index + 1) % count;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = count - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    selectTab(next);
  }

  return (
    <>
      <button ref={trigger} type="button" className="mars-text-button mars-guide-trigger"
        aria-haspopup="dialog" onClick={openGuide}>
        <OutlineIcon name="info" /> How to read this
      </button>
      <dialog ref={dialog} className="workflow-help-dialog mars-reading-guide" aria-labelledby={`${id}-title`}
        onClose={() => restoreButtonFocus(trigger.current)}>
        <div className="workflow-help-header workflow-help-heading">
          <h2 id={`${id}-title`}>How to read this</h2>
          <button type="button" className="workflow-help-close" aria-label="Close" onClick={() => dialog.current?.close()}>
            <OutlineIcon name="close" />
          </button>
        </div>
        <div ref={content} className="workflow-help-content" tabIndex={-1}>
          <p>These terms explain how to interpret the Mars Express observations and what the recorded data checks can tell you.</p>
          <div className="workflow-help-workflows mars-guide-tabs" role="tablist" aria-label="Reading guide categories">
            {CATEGORIES.map(({ id: topic, label }, index) => (
              <button key={topic} ref={button => { tabs.current[index] = button; }} type="button" role="tab"
                id={`${id}-${topic}-tab`} aria-controls={`${id}-${topic}-panel`}
                aria-selected={category === topic} tabIndex={category === topic ? 0 : -1}
                onClick={() => selectTab(index)} onKeyDown={event => navigateTabs(event, index)}>
                {label}
              </button>
            ))}
          </div>
          {CATEGORIES.map(({ id: topic, definitions }) => (
            <div key={topic} className="workflow-help-instructions" role="tabpanel"
              id={`${id}-${topic}-panel`} aria-labelledby={`${id}-${topic}-tab`} hidden={category !== topic} tabIndex={0}>
              {definitions}
            </div>
          ))}
        </div>
      </dialog>
    </>
  );
}
