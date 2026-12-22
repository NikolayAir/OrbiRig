import { Fragment, type ReactNode, type Ref, useId, useLayoutEffect, useMemo, useRef, useState } from "react";

import { focusAndScrollToResult } from "../feedbackScroll";
import { OutlineIcon } from "../OutlineIcon";
import { useResultReveal } from "../useResultReveal";
import type { Investigation, Pointing, RecordedEvent, Span } from "./api";
import { numberText, utcTimeForDay } from "./format";
import { inView, type SourceSelection } from "./timelineSelection";

const CATEGORIES = { pointing: "Pointing", command: "Commands", event: "Events" };
const PAGE_SIZE = 6;

type Category = keyof typeof CATEGORIES;
type Operation = Pointing | RecordedEvent;
type PageAction = "First" | "Earlier" | "Later" | "Last";

function operationPosition(
  rows: readonly Operation[], source: readonly Operation[], category: Category, cursor?: SourceSelection,
) {
  if (!cursor) return { nearest: -1, selectedIndex: -1 };
  // A list selection refers to the same snapshot row after filtering or reloading.
  if (cursor.kind === category && cursor.sourceIndex !== undefined) {
    const index = rows.indexOf(source[cursor.sourceIndex]);
    if (index >= 0) return { nearest: index, selectedIndex: index };
  }
  // A plot selection can identify a mark only if its time and label are unique.
  if (cursor.kind === category && "label" in cursor) {
    const matches = (row: Operation) => row[0] === cursor.time && row[1] === cursor.label;
    const nearest = rows.findIndex(matches);
    if (nearest >= 0) {
      const duplicate = rows.some((row, i) => i !== nearest && matches(row));
      return { nearest, selectedIndex: duplicate ? -1 : nearest };
    }
  }
  return { nearest: nearestOperation(rows, cursor.time), selectedIndex: -1 };
}

function nearestOperation(rows: readonly Operation[], time: number) {
  let nearest = -1;
  let distance = Infinity;
  for (const [index, row] of rows.entries()) {
    // At a shared boundary the interval starting here covers the cursor.
    // An interval ending here is equally close but no longer covers it.
    if (row.length === 4 && row[0] <= time && time < row[1]) return index;
    const end = row.length === 4 ? row[1] : row[0];
    const delta = Math.min(Math.abs(time - row[0]), Math.abs(time - end));
    if (delta < distance) {
      nearest = index;
      distance = delta;
    }
  }
  return nearest;
}

function operationBadge(row: Operation, time: number | undefined, nearest: boolean, selected: boolean) {
  if (time === undefined) return null;
  if (selected) return "Selected";
  if (row.length === 4) {
    if (row[0] <= time && time < row[1]) return "At selected time";
    if (!nearest) return null;
    // The end boundary itself is outside the half-open pointing interval.
    if (time === row[1]) return "Nearest · ends at selected time";
    if (time > row[1]) return `Nearest · ended ${(time - row[1]) / 1000} s earlier`;
    return `Nearest · starts ${(row[0] - time) / 1000} s later`;
  }
  if (row[0] === time) return "At selected time";
  if (!nearest) return null;
  const seconds = Math.abs(row[0] - time) / 1000;
  return `Nearest · ${seconds} s ${row[0] < time ? "earlier" : "later"}`;
}

interface PageProps {
  page: number;
  onPage: (page: number, action: PageAction, button: HTMLButtonElement) => void;
  onNearest: () => void;
  nearestButton: Ref<HTMLButtonElement>;
  shortcut: ReactNode;
  shortcutAfter: PageAction | null;
  rows: readonly Operation[];
  selectedIndex: number;
  category: Category;
  nearest: number;
  day: Span;
  cursor?: SourceSelection;
  onSelect: (row: Operation) => void;
}

function OperationPage({
  rows, selectedIndex, category, page, nearest, day, cursor, onSelect, onPage, onNearest, nearestButton, shortcut, shortcutAfter,
}: PageProps) {
  const badgeId = useId();
  const first = page * PAGE_SIZE;
  const lastPage = Math.ceil(rows.length / PAGE_SIZE) - 1;
  const pageActions: readonly [PageAction, number][] = [
    ["First", 0], ["Earlier", Math.max(0, page - 1)],
    ["Later", Math.min(lastPage, page + 1)], ["Last", lastPage],
  ];

  const status = rows.length > 0
    ? `${CATEGORIES[category]} ${numberText(first + 1)}–${numberText(Math.min(first + PAGE_SIZE, rows.length))} of ${numberText(rows.length)}`
    : "No records of this type in the visible interval.";
  return (
    <>
      <div className="mars-operation-pages">
        <span role="status" tabIndex={-1} aria-label="Operation records" aria-atomic="true">{status}</span>
        {lastPage > 0 && <div role="group" aria-label="Browse operation records">
          {pageActions.map(([action, next]) => (
            <Fragment key={action}>
              <button type="button" className="mars-text-button" aria-disabled={next === page}
                onClick={event => onPage(next, action, event.currentTarget)}>{action}</button>
              {shortcutAfter === action && shortcut && <div className="mars-operation-page-shortcut">{shortcut}</div>}
            </Fragment>
          ))}
        </div>}
        {nearest >= 0 && <button type="button" className="mars-text-button" onClick={onNearest}>
          Near selected time
        </button>}
      </div>
      {rows.length > 0 && <ol className="mars-operation-records" start={first + 1} aria-label={CATEGORIES[category]}>
        {rows.slice(first, first + PAGE_SIZE).map((row, index) => {
          const position = first + index;
          const near = position === nearest;
          const selected = position === selectedIndex;
          const badge = operationBadge(row, cursor?.time, near, selected);
          return (
            <li key={position} aria-setsize={rows.length} aria-posinset={position + 1}>
              <button type="button" className="mars-text-button" ref={near ? nearestButton : undefined}
                aria-current={selected || undefined} aria-describedby={badge ? badgeId + position : undefined} onClick={() => onSelect(row)}>
                <span className="mars-operation-time">{row.length === 4
                  ? <>{utcTimeForDay(row[0], day)}–{utcTimeForDay(row[1], day)} UTC</>
                  : <>{utcTimeForDay(row[0], day, "millisecond")} UTC</>}</span>{" "}
                <span className="mars-operation-name">{row.length === 4
                  ? <>{row[2]}{row[3] && " · communications flagged"}</> : row[1]}</span>
                {badge && <span id={badgeId + position} className="mars-nearest" aria-hidden="true">{badge}</span>}
              </button>
            </li>
          );
        })}
      </ol>}
    </>
  );
}

export function OperationRecords({ snapshot, domain, selection, headingId, onSelect }: {
  snapshot: Pick<Investigation["snapshot"], "pointings" | "events" | "commands" | "window_ms">;
  domain: Span;
  selection: SourceSelection | undefined;
  headingId: string;
  onSelect: (target: SourceSelection) => void;
}) {
  const section = useRef<HTMLElement>(null);
  const [category, setCategory] = useState<Category>("pointing");
  const records = useMemo(() => ({
    pointing: snapshot.pointings.filter(([start, end]) => start < domain[1] && end > domain[0]),
    command: snapshot.commands.filter(([time]) => inView(time, domain)),
    event: snapshot.events.filter(([time]) => inView(time, domain)),
  }), [snapshot, domain]);
  const rows = records[category];
  const source: readonly Operation[] = {
    pointing: snapshot.pointings, command: snapshot.commands, event: snapshot.events,
  }[category];
  const cursor = selection && inView(selection.time, domain) ? selection : undefined;
  const { nearest, selectedIndex } = operationPosition(rows, source, category, cursor);
  // A new view or cursor opens the page near that time. Paging alone never moves the cursor.
  const pageContext = [category, ...domain, cursor?.time, nearest].join(":");

  const nearPage = Math.floor(Math.max(0, nearest) / PAGE_SIZE);
  const [page, setPage] = useState(nearPage);
  const [previousContext, setPreviousContext] = useState(pageContext);
  const trigger = useRef<HTMLButtonElement>(null);
  const pendingJump = useRef(false);
  const nearestButton = useRef<HTMLButtonElement>(null);
  const [pageAction, setPageAction] = useState<PageAction | null>(null);

  const navigation = useResultReveal(() => {
    const results = section.current?.querySelectorAll(rows.length ? ".mars-operation-records > li" : '[role="status"]');
    return {
      control: trigger.current,
      result: results?.[0],
      context: results && { start: section.current, results },
    };
  }, rows.length ? "Go to records" : "Go to status", () => {
    const first = section.current?.querySelector<HTMLElement>(rows.length ? "li button" : '[role="status"]');
    if (!first) return;
    const inline = first.getBoundingClientRect().left < (window.visualViewport?.offsetLeft ?? 0) ? "start" : "nearest";
    focusAndScrollToResult(first, first, { inline, smooth: false });
  });

  function clearPageShortcut() {
    setPageAction(null);
    navigation.clearShortcut();
  }

  // Reset the page while keeping the live status mounted for assistive technology.
  if (pageContext !== previousContext) {
    setPreviousContext(pageContext);
    setPage(nearPage);
    clearPageShortcut();
  }

  function showPage(next: number, action: PageAction, button: HTMLButtonElement) {
    if (next === page) return;
    setPageAction(action);
    trigger.current = button;
    navigation.requestReveal();
    setPage(next);
  }

  function focusNearest() {
    const list = section.current;
    const record = nearestButton.current;
    if (!list || !record) return;
    const viewport = window.visualViewport;
    const height = viewport?.height ?? document.documentElement.clientHeight;
    const width = viewport?.width ?? document.documentElement.clientWidth;
    const bounds = list.getBoundingClientRect();
    const fits = bounds.height <= height && bounds.width <= width;
    const target = fits ? list : record;
    const targetBounds = fits ? bounds : record.getBoundingClientRect();
    // Reveal the whole page when it fits. Start at the record's time when
    // the record itself is larger than the visible area.
    focusAndScrollToResult(target, record, {
      block: targetBounds.height > height ? "start" : "nearest",
      inline: targetBounds.width > width ? "start" : "nearest",
      smooth: false,
    });
  }

  useLayoutEffect(() => {
    if (!pendingJump.current) return;
    pendingJump.current = false;
    focusNearest();
  });

  function showNearest() {
    clearPageShortcut();
    if (page === nearPage && !navigation.shortcut) focusNearest();
    else {
      // Wait until the old shortcut is removed, even on the current page.
      pendingJump.current = true;
      setPage(nearPage);
    }
  }

  function select(row: Operation) {
    clearPageShortcut();
    const sourceIndex = source.indexOf(row);
    if (row.length === 4) onSelect({ kind: "pointing", time: Math.max(row[0], domain[0]), sourceIndex });
    else if (category !== "pointing") onSelect({ kind: category, time: row[0], label: row[1], sourceIndex });
  }

  return (
    <section ref={section} className="mars-section mars-operations" aria-labelledby={headingId}>
      <div className="mars-operation-heading">
        <h4 id={headingId} tabIndex={-1} className="mars-icon-heading mars-jump-target">
          <OutlineIcon name="layers" /> Recorded operations
        </h4>
        <div className="mars-operation-categories" role="group" aria-label="Record type">
          {(Object.keys(CATEGORIES) as Category[]).map(kind => (
            <div className="mars-operation-choice" key={kind}>
              <button type="button" className="secondary-action" aria-pressed={kind === category}
                onClick={event => {
                  if (kind === category) return;
                  setPageAction(null);
                  trigger.current = event.currentTarget;
                  navigation.requestReveal();
                  setCategory(kind);
                }}>{CATEGORIES[kind]} <span>({numberText(records[kind].length)})</span></button>
              {/* Keep the shortcut adjacent when the categories stack in a short window. */}
              {pageAction === null && kind === category && navigation.shortcut}
            </div>
          ))}
        </div>
      </div>
      {cursor && <p className="mars-note">Selected time · {utcTimeForDay(cursor.time, snapshot.window_ms, "millisecond")} UTC</p>}
      <OperationPage rows={rows} category={category} page={page} onPage={showPage} onNearest={showNearest} nearest={nearest}
        nearestButton={nearestButton} shortcut={navigation.shortcut} shortcutAfter={pageAction}
        selectedIndex={selectedIndex} cursor={cursor} day={snapshot.window_ms} onSelect={select} />
    </section>
  );
}
