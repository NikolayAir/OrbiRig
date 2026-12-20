import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";

import { DocLink } from "./DocLink";
import { scrollDeltaToReveal } from "./helpSectionScroll";
import {
  CommandLineHelpContent,
  InspectionHelpContent,
  SimulationHelpContent,
  TelemetryHelpContent,
  VerificationHelpContent,
  type ExpandableSection,
} from "./WorkflowHelpContent";
import { LINKS } from "./workflowContent";
import type { Workflow } from "./workflowTypes";

type HelpSection = "browser" | "cli";
const BROWSER_WORKFLOWS = ["verification", "inspection", "simulation", "telemetry"] as const;
const BROWSER_WORKFLOW_LABELS = {
  verification: "Verify observation",
  inspection: "Inspect evidence",
  simulation: "Simulation Lab",
  telemetry: "Telemetry investigation",
};

function HelpSectionIcon({ section }: { section: HelpSection }) {
  return (
    <svg
      className="workflow-help-icon"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d={section === "browser" ? "M3 9h18 M6.5 6.5h.01 M9.5 6.5h.01" : "m7 9 3 3-3 3m6 0h4"} />
    </svg>
  );
}

function HelpDocumentationLink() {
  return (
    <DocLink href={LINKS.documentation} className="workflow-help-trigger">
      <svg className="doc-link-icon" width="15" height="15" viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
        strokeLinejoin="round" aria-hidden="true" focusable="false">
        <path d="M12 6a5 5 0 0 0-4-2H3v15h5a5 5 0 0 1 4 2 5 5 0 0 1 4-2h5V4h-5a5 5 0 0 0-4 2Zm0 0v15" />
      </svg>
      <span className="workflow-help-label">Documentation</span>{" "}
    </DocLink>
  );
}

function HelpAction({ children, tooltip }: {
  children: ReactNode;
  tooltip: string;
}) {
  const actionRef = useRef<HTMLSpanElement>(null);
  const [tooltipDismissed, setTooltipDismissed] = useState(false);

  // Escape can dismiss this tooltip while the keyboard focus is elsewhere.
  useEffect(() => {
    function dismissTooltip(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape" && actionRef.current?.matches(":hover, :focus-within")) {
        setTooltipDismissed(true);
      }
    }

    document.addEventListener("keydown", dismissTooltip, true);
    return () => document.removeEventListener("keydown", dismissTooltip, true);
  }, []);

  function revealTooltip() {
    setTooltipDismissed(false);
  }

  return (
    <span
      ref={actionRef}
      className="workflow-help-action"
      data-tooltip-dismissed={tooltipDismissed || undefined}
      onPointerEnter={revealTooltip}
      onFocus={revealTooltip}
    >
      {children}
      <span className="workflow-help-tooltip" aria-hidden="true">{tooltip}</span>
    </span>
  );
}

function focusOutlineOutset(style: CSSStyleDeclaration) {
  if (style.outlineStyle === "none") return 0;
  return Math.max(0, (parseFloat(style.outlineWidth) || 0) + (parseFloat(style.outlineOffset) || 0));
}

function scrollFocusedControlIntoView(scroller: HTMLElement, element: HTMLElement) {
  const focused = element.getBoundingClientRect();
  const outline = focusOutlineOutset(getComputedStyle(element));
  const area = scroller.getBoundingClientRect();
  const viewportTop = area.top + scroller.clientTop;
  const top = viewportTop + outline;
  // clientHeight can round up past a fractional rendered edge, as on the content panel.
  const bottom = Math.min(viewportTop + scroller.clientHeight, area.bottom) - outline;
  // Some browsers scroll only by whole pixels.
  // Round the distance outwards so the entire focus outline stays visible.
  if (focused.top < top) {
    scroller.scrollTop += Math.floor(focused.top - top);
  } else if (focused.bottom > bottom) {
    scroller.scrollTop += Math.ceil(focused.bottom - bottom);
  }
}

export function WorkflowHelp({ activeWorkflow }: { activeWorkflow: Workflow }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openRequested = useRef(false);
  const backdropPress = useRef(false);
  const headerRef = useRef<HTMLDivElement>(null);
  const browserTabRef = useRef<HTMLButtonElement>(null);
  const cliTabRef = useRef<HTMLButtonElement>(null);
  const browserPanelRef = useRef<HTMLDivElement>(null);
  const cliPanelRef = useRef<HTMLDivElement>(null);
  const browserWorkflowsRef = useRef<HTMLDivElement>(null);
  const verificationTabRef = useRef<HTMLButtonElement>(null);
  const inspectionTabRef = useRef<HTMLButtonElement>(null);
  const simulationTabRef = useRef<HTMLButtonElement>(null);
  const telemetryTabRef = useRef<HTMLButtonElement>(null);
  const browserTaskTabs = {
    verification: verificationTabRef, inspection: inspectionTabRef, simulation: simulationTabRef, telemetry: telemetryTabRef,
  };
  const [help, setHelp] = useState<{
    section: HelpSection;
    browserWorkflow: Workflow;
    scrollToWorkflow: boolean;
    trigger: HTMLButtonElement;
  } | null>(null);
  const [scrollWholeDialog, setScrollWholeDialog] = useState(false);
  // Kept apart from `help` because changing `help` resets the scroll position.
  const [openSection, setOpenSection] = useState<ExpandableSection | null>(null);
  const previousOpenSection = useRef<ExpandableSection | null>(null);
  // Where a section that the browser opened by itself was on screen, so it can stay there.
  const browserOpened = useRef<{ id: ExpandableSection; top: number } | null>(null);
  const section = help?.section;
  const browserWorkflow = help?.browserWorkflow;

  // Only a guide button opens the dialog. A pending scroll-mode change can
  // arrive after the browser has closed it, before the close event is delivered.
  useLayoutEffect(() => {
    if (help !== null && dialogRef.current !== null) {
      if (openRequested.current && !dialogRef.current.open) {
        dialogRef.current.showModal();
        dialogRef.current.scrollTop = 0;
      }
      openRequested.current = false;
      if (!dialogRef.current.open) return;

      const panel = help.section === "browser" ? browserPanelRef.current : cliPanelRef.current;
      if (panel !== null) {
        const tabs = browserWorkflowsRef.current;
        if (scrollWholeDialog) {
          panel.scrollTop = 0;
          if (help.scrollToWorkflow && tabs !== null) {
            dialogRef.current.scrollTop = tabs.offsetTop;
            if (document.activeElement instanceof HTMLElement && tabs.contains(document.activeElement)) {
              scrollFocusedControlIntoView(dialogRef.current, document.activeElement);
            }
          } else if (document.activeElement instanceof HTMLElement && headerRef.current?.contains(document.activeElement)) {
            scrollFocusedControlIntoView(dialogRef.current, document.activeElement);
          }
        } else {
          dialogRef.current.scrollTop = 0;
          panel.scrollTop = help.scrollToWorkflow && tabs !== null
            ? tabs.offsetTop - panel.offsetTop
            : 0;
        }
      }
    }
  }, [help, scrollWholeDialog]);

  // Measure the open section before the browser paints. A change of scroll mode
  // uses the new layout after the effect above sets its scroll position.
  // On close, the browser can clamp the existing position as the content gets shorter.
  useLayoutEffect(() => {
    const sectionAlreadyOpen = previousOpenSection.current === openSection;
    previousOpenSection.current = openSection;
    const kept = browserOpened.current;
    browserOpened.current = null;
    const dialog = dialogRef.current;
    const details = openSection === null
      ? null
      : dialog?.querySelector<HTMLElement>(`details[data-help-section="${openSection}"]`);
    const summary = details?.querySelector("summary");
    if (!dialog || !details || !summary) return;
    // The dialog scrolls as a whole in short windows; otherwise only the content panel does.
    const scroller = dialog.dataset.scrollWhole === "true"
      ? dialog
      : details.closest<HTMLElement>(".workflow-help-content");
    if (scroller === null) return;
    if (kept?.id === openSection) {
      // The browser has already shown the text it found. Closing another section may have
      // moved it, so move the content back by the same distance instead of revealing the heading.
      scroller.scrollTop += details.getBoundingClientRect().top - kept.top;
      return;
    }
    // For an already open section, keep the control with a keyboard focus indicator
    // in view as the scroll area changes. Focus on the heading or its container
    // uses the normal section reveal.
    const focused = document.activeElement;
    if (
      sectionAlreadyOpen && focused instanceof HTMLElement && focused.matches(":focus-visible") &&
      scroller.contains(focused) && !focused.contains(summary)
    ) {
      scrollFocusedControlIntoView(scroller, focused);
      return;
    }
    // Measure from the heading so its divider and padding do not take up the scroll area.
    const headingTop = summary.getBoundingClientRect().top;
    const headingStyle = getComputedStyle(summary);
    const area = scroller.getBoundingClientRect();
    const areaTop = area.top + scroller.clientTop;
    // Measure the next heading on activation. Resizing keeps the open section as the target.
    const followingHeading = sectionAlreadyOpen
      ? null
      : details.nextElementSibling?.querySelector(":scope > summary");
    scroller.scrollTop += scrollDeltaToReveal({
      areaTop,
      areaHeight: Math.min(scroller.clientHeight, area.bottom - areaTop),
      sectionTop: headingTop,
      sectionHeight: details.getBoundingClientRect().bottom - headingTop,
      // The summary keeps room for its focus outline through its scroll margin.
      margin: parseFloat(headingStyle.scrollMarginTop) || 0,
      preferBottomClearance: !sectionAlreadyOpen,
      followingHeading: followingHeading ? {
        bottom: followingHeading.getBoundingClientRect().bottom,
        openHeadingOutline: focusOutlineOutset(headingStyle),
      } : undefined,
    });
  }, [openSection, scrollWholeDialog]);

  useEffect(() => {
    const dialog = dialogRef.current;
    const header = headerRef.current;
    const panel = help?.section === "browser" ? browserPanelRef.current : cliPanelRef.current;
    if (help === null || dialog === null || header === null || panel === null) return;

    const measureAvailableSpace = () => {
      if (!dialog.open) return;
      const style = getComputedStyle(panel);
      // Keep the header stationary only while the panel can show a full line.
      const minimumPanelHeight = parseFloat(style.lineHeight)
        + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      setScrollWholeDialog(header.getBoundingClientRect().height + minimumPanelHeight > dialog.clientHeight);
    };

    measureAvailableSpace();
    // Header wrapping and enlarged text can change the available space without a window resize.
    const observer = new ResizeObserver(measureAvailableSpace);
    observer.observe(dialog);
    observer.observe(header);
    return () => observer.disconnect();
  }, [help]);

  function openHelp(section: HelpSection, trigger: HTMLButtonElement) {
    // Create a new state object even when reopening the same guide.
    // This lets the effect reopen the dialog even if its close event has not been delivered yet.
    openRequested.current = true;
    setHelp({ section, trigger, browserWorkflow: activeWorkflow, scrollToWorkflow: false });
    setOpenSection(null);
  }

  function restoreTriggerFocus() {
    const trigger = help?.trigger;
    if (!trigger || dialogRef.current?.open) return;

    trigger.focus({ preventScroll: true });
    const bounds = trigger.getBoundingClientRect();
    const outline = focusOutlineOutset(getComputedStyle(trigger));
    if (bounds.top < outline || bounds.bottom > window.innerHeight - outline) {
      trigger.scrollIntoView({ block: "nearest", behavior: "instant" });
    }
  }

  function selectHelp(section: HelpSection) {
    setHelp((current) => current === null || current.section === section
      ? current
      : { ...current, section, scrollToWorkflow: false });
    // Switching tabs starts from the main instructions, not from earlier expanded text.
    if (help !== null && help.section !== section) setOpenSection(null);
  }

  function selectBrowserWorkflow(browserWorkflow: Workflow) {
    setHelp((current) => current === null || current.browserWorkflow === browserWorkflow
      ? current
      : { ...current, browserWorkflow, scrollToWorkflow: true });
    if (help !== null && help.browserWorkflow !== browserWorkflow) setOpenSection(null);
  }

  function changeOpenSection(id: ExpandableSection, open: boolean, browserTop?: number) {
    browserOpened.current = open && browserTop !== undefined ? { id, top: browserTop } : null;
    setOpenSection((current) => {
      if (open) return id;
      return current === id ? null : current;
    });
  }

  function navigateBrowserTabs(event: KeyboardEvent<HTMLButtonElement>, current: Workflow) {
    let next: Workflow;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowRight": {
        const direction = event.key === "ArrowLeft" ? -1 : 1;
        const index = BROWSER_WORKFLOWS.indexOf(current);
        const length = BROWSER_WORKFLOWS.length;
        next = BROWSER_WORKFLOWS[(index + direction + length) % length];
        break;
      }
      case "Home":
        next = "verification";
        break;
      case "End":
        next = "telemetry";
        break;
      default:
        return;
    }
    event.preventDefault();
    selectBrowserWorkflow(next);
    browserTaskTabs[next].current?.focus({ preventScroll: true });
  }

  function navigateTabs(event: KeyboardEvent<HTMLButtonElement>, current: HelpSection) {
    let next: HelpSection;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowRight":
        next = current === "browser" ? "cli" : "browser";
        break;
      case "Home":
        next = "browser";
        break;
      case "End":
        next = "cli";
        break;
      default:
        return;
    }
    event.preventDefault();
    selectHelp(next);
    (next === "browser" ? browserTabRef : cliTabRef).current?.focus({ preventScroll: true });
  }

  return (
    <section className="workflow-help" aria-label="How it works">
      <h2>How it works</h2>
      <div className="workflow-help-actions">
        <HelpAction tooltip="Open the browser guide">
          <button
            type="button"
            className="workflow-help-trigger"
            aria-haspopup="dialog"
            aria-controls="workflow-help-dialog"
            onClick={(event) => openHelp("browser", event.currentTarget)}
          >
            <HelpSectionIcon section="browser" />
            <span className="workflow-help-label">Browser guide</span>
          </button>
        </HelpAction>
        <HelpAction tooltip="Open the command-line guide">
          <button
            type="button"
            className="workflow-help-trigger"
            aria-haspopup="dialog"
            aria-controls="workflow-help-dialog"
            onClick={(event) => openHelp("cli", event.currentTarget)}
          >
            <HelpSectionIcon section="cli" />
            <span className="workflow-help-label">CLI guide</span>
          </button>
        </HelpAction>
        <HelpAction tooltip="Open documentation in a new tab">
          <HelpDocumentationLink />
        </HelpAction>
      </div>
      <dialog
        ref={dialogRef}
        id="workflow-help-dialog"
        className="workflow-help-dialog"
        data-scroll-whole={scrollWholeDialog}
        aria-labelledby="workflow-help-title"
        onFocus={(event) => {
          if (
            scrollWholeDialog && dialogRef.current !== null &&
            event.target instanceof HTMLElement && event.target.matches("a, summary") &&
            event.target.closest(".workflow-help-content") !== null
          ) {
            scrollFocusedControlIntoView(dialogRef.current, event.target);
          }
        }}
        onClose={restoreTriggerFocus}
        onPointerDown={(event) => {
          // A selection can start inside but produce a click outside on release.
          const bounds = event.currentTarget.getBoundingClientRect();
          backdropPress.current = event.target === event.currentTarget && event.isPrimary && event.button === 0 && (
            event.clientX < bounds.left || event.clientX > bounds.right ||
            event.clientY < bounds.top || event.clientY > bounds.bottom
          );
        }}
        onPointerCancel={() => { backdropPress.current = false; }}
        onClick={(event) => {
          const startedOnBackdrop = backdropPress.current;
          backdropPress.current = false;
          if (!startedOnBackdrop) return;
          if (event.target !== event.currentTarget) {
            return;
          }

          // Backdrop clicks also target the dialog; close only when the click is outside its bounds.
          const bounds = event.currentTarget.getBoundingClientRect();
          if (
            event.clientX < bounds.left || event.clientX > bounds.right ||
            event.clientY < bounds.top || event.clientY > bounds.bottom
          ) {
            event.currentTarget.close();
          }
        }}
      >
        <div
          ref={headerRef}
          className="workflow-help-header"
          onFocus={(event) => {
            if (scrollWholeDialog && dialogRef.current !== null) {
              scrollFocusedControlIntoView(dialogRef.current, event.target);
            }
          }}
        >
          <div className="workflow-help-heading">
            <h2 id="workflow-help-title">How it works</h2>
            <button
              type="button"
              className="workflow-help-close"
              aria-label="Close"
              autoFocus
              onClick={() => dialogRef.current?.close()}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                aria-hidden="true"
                focusable="false"
              >
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          <div className="workflow-help-tabs" role="tablist" aria-label="Help sections">
            <button
              ref={browserTabRef}
              type="button"
              role="tab"
              id="workflow-help-browser-tab"
              className="workflow-help-tab"
              aria-selected={section === "browser"}
              aria-controls="workflow-help-browser-panel"
              tabIndex={section === "browser" ? 0 : -1}
              onClick={() => selectHelp("browser")}
              onKeyDown={(event) => navigateTabs(event, "browser")}
            >
              <HelpSectionIcon section="browser" />
              <span>In the browser</span>
            </button>
            <button
              ref={cliTabRef}
              type="button"
              role="tab"
              id="workflow-help-cli-tab"
              className="workflow-help-tab"
              aria-selected={section === "cli"}
              aria-controls="workflow-help-cli-panel"
              tabIndex={section === "cli" ? 0 : -1}
              onClick={() => selectHelp("cli")}
              onKeyDown={(event) => navigateTabs(event, "cli")}
            >
              <HelpSectionIcon section="cli" />
              <span>From the command line</span>
            </button>
          </div>
        </div>
        <div
          ref={browserPanelRef}
          className="workflow-help-content"
          role="tabpanel"
          id="workflow-help-browser-panel"
          aria-labelledby="workflow-help-browser-tab"
          hidden={section !== "browser"}
          tabIndex={0}
        >
          {section === "browser" && (
            <>
              {(browserWorkflow === "verification" || browserWorkflow === "inspection") && (
                <>
                  <p>
                    An observation records the command, whether it was accepted, and the operating
                    mode before and after it ran. It also includes telemetry, a separate report of the mode.
                  </p>
                  <p>
                    For verification, choose the scenario that describes what you expect. For inspection,
                    provide the saved JSON document (evidence) you want to check.
                  </p>
                </>
              )}

              <div
                ref={browserWorkflowsRef}
                className="workflow-help-workflows"
                role="tablist"
                aria-label="Browser instructions"
              >
                {BROWSER_WORKFLOWS.map(workflow => (
                  <button
                    key={workflow}
                    ref={browserTaskTabs[workflow]}
                    type="button"
                    role="tab"
                    id={`workflow-help-${workflow}-tab`}
                    aria-selected={browserWorkflow === workflow}
                    aria-controls={`workflow-help-${workflow}-panel`}
                    tabIndex={browserWorkflow === workflow ? 0 : -1}
                    onClick={() => selectBrowserWorkflow(workflow)}
                    onKeyDown={event => navigateBrowserTabs(event, workflow)}
                  >
                    {BROWSER_WORKFLOW_LABELS[workflow]}
                  </button>
                ))}
              </div>
              <div
                className="workflow-help-instructions"
                role="tabpanel"
                id="workflow-help-verification-panel"
                aria-labelledby="workflow-help-verification-tab"
                hidden={browserWorkflow !== "verification"}
                tabIndex={0}
              >
                <VerificationHelpContent openSection={openSection} onOpenChange={changeOpenSection} />
              </div>
              <div
                className="workflow-help-instructions"
                role="tabpanel"
                id="workflow-help-inspection-panel"
                aria-labelledby="workflow-help-inspection-tab"
                hidden={browserWorkflow !== "inspection"}
                tabIndex={0}
              >
                <InspectionHelpContent openSection={openSection} onOpenChange={changeOpenSection} />
              </div>
              <div
                className="workflow-help-instructions"
                role="tabpanel"
                id="workflow-help-simulation-panel"
                aria-labelledby="workflow-help-simulation-tab"
                hidden={browserWorkflow !== "simulation"}
                tabIndex={0}
              >
                <SimulationHelpContent openSection={openSection} onOpenChange={changeOpenSection} />
              </div>
              <div
                className="workflow-help-instructions"
                role="tabpanel"
                id="workflow-help-telemetry-panel"
                aria-labelledby="workflow-help-telemetry-tab"
                hidden={browserWorkflow !== "telemetry"}
                tabIndex={0}
              >
                <TelemetryHelpContent openSection={openSection} onOpenChange={changeOpenSection} />
              </div>
            </>
          )}
        </div>
        <div
          ref={cliPanelRef}
          className="workflow-help-content"
          role="tabpanel"
          id="workflow-help-cli-panel"
          aria-labelledby="workflow-help-cli-tab"
          hidden={section !== "cli"}
          tabIndex={0}
        >
          {section === "cli" && (
            <CommandLineHelpContent openSection={openSection} onOpenChange={changeOpenSection} />
          )}
        </div>
      </dialog>
    </section>
  );
}
