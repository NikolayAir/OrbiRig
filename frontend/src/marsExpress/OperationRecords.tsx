import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";

import { OutlineIcon } from "../OutlineIcon";
import type { Investigation, Pointing, RecordedEvent, Span } from "./api";
import { numberText, utcTimeForDay } from "./format";
import { inView, type SourceSelection } from "./timelineSelection";

const CATEGORIES = { pointing: "Pointing", command: "Commands", event: "Events" };
const PAGE_SIZE = 6;

type Category = keyof typeof CATEGORIES;
type Operation = Pointing | RecordedEvent;

function nearestOperation(rows: readonly Operation[], category: Category, selection?: SourceSelection) {
  if (!selection) return -1;
  const { time } = selection;
  let nearest = -1;
  let distance = Infinity;
  for (const [index, row] of rows.entries()) {
    // At a shared boundary the interval starting here covers the cursor.
    // An interval ending here is equally close but no longer covers it.
    if (row.length === 4 && row[0] <= time && time < row[1]) return index;
    // Coincident marks can represent different events. Prefer the one the reader opened.
    if (row.length === 2 && row[0] === time && "label" in selection
        && selection.kind === category && selection.label === row[1]) return index;
    const end = row.length === 4 ? row[1] : row[0];
    const delta = Math.min(Math.abs(time - row[0]), Math.abs(time - end));
    if (delta < distance) {
      nearest = index;
      distance = delta;
    }
  }
  return nearest;
}

interface PageProps {
  rows: readonly Operation[];
  category: Category;
  nearest: number;
  day: Span;
  start: number;
  cursorTime?: number;
  onSelect: (target: SourceSelection) => void;
}

function OperationPage({ rows, category, nearest, day, start, cursorTime, onSelect }: PageProps) {
  const badgeId = useId();
  const nearPage = Math.floor(Math.max(0, nearest) / PAGE_SIZE);
  const [page, setPage] = useState(nearPage);
  const first = page * PAGE_SIZE;
  const lastPage = Math.ceil(rows.length / PAGE_SIZE) - 1;
  const nearestButton = useRef<HTMLButtonElement>(null);
  const pendingJump = useRef(false);

  useLayoutEffect(() => {
    if (!pendingJump.current) return;
    pendingJump.current = false;
    nearestButton.current?.focus();
  }, [page]);

  function showNearest() {
    if (page === nearPage) nearestButton.current?.focus();
    else {
      pendingJump.current = true;
      setPage(nearPage);
    }
  }

  function select(row: Operation) {
    if (row.length === 4) onSelect({ kind: "pointing", time: Math.max(row[0], start) });
    else if (category !== "pointing") onSelect({ kind: category, time: row[0], label: row[1] });
  }

  if (!rows.length) return <p role="status" aria-label="Operation records">No records of this type in the visible interval.</p>;
  return (
    <>
      <div className="mars-operation-pages">
        <span role="status" aria-label="Operation records">
          {CATEGORIES[category]} {numberText(first + 1)}–{numberText(Math.min(first + PAGE_SIZE, rows.length))}
          {" of "}{numberText(rows.length)}
        </span>
        {lastPage > 0 && <div role="group" aria-label="Browse operation records">
          <button type="button" className="mars-text-button" aria-disabled={page === 0} onClick={() => setPage(0)}>First</button>
          <button type="button" className="mars-text-button" aria-disabled={page === 0}
            onClick={() => setPage(Math.max(0, page - 1))}>Earlier</button>
          <button type="button" className="mars-text-button" aria-disabled={page === lastPage}
            onClick={() => setPage(Math.min(lastPage, page + 1))}>Later</button>
          <button type="button" className="mars-text-button" aria-disabled={page === lastPage}
            onClick={() => setPage(lastPage)}>Last</button>
        </div>}
        {nearest >= 0 && <button type="button" className="mars-text-button" onClick={showNearest}>
          Near selected time
        </button>}
      </div>
      <ol className="mars-operation-records" start={first + 1} aria-label={CATEGORIES[category]}>
        {rows.slice(first, first + PAGE_SIZE).map((row, index) => {
          const position = first + index;
          const near = position === nearest;
          const atCursor = cursorTime !== undefined && (row.length === 4
            ? row[0] <= cursorTime && cursorTime < row[1] : row[0] === cursorTime);
          const badge = atCursor ? "At selected time" : near ? "Nearest" : null;
          return (
            <li key={position} aria-setsize={rows.length} aria-posinset={position + 1}>
              <button type="button" className="mars-text-button" ref={near ? nearestButton : undefined}
                aria-describedby={badge ? badgeId + position : undefined} onClick={() => select(row)}>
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
      </ol>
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
  const [category, setCategory] = useState<Category>("pointing");
  const records = useMemo(() => ({
    pointing: snapshot.pointings.filter(([start, end]) => start < domain[1] && end > domain[0]),
    command: snapshot.commands.filter(([time]) => inView(time, domain)),
    event: snapshot.events.filter(([time]) => inView(time, domain)),
  }), [snapshot, domain]);
  const rows = records[category];
  const cursor = selection && inView(selection.time, domain) ? selection : undefined;
  const nearest = nearestOperation(rows, category, cursor);
  return (
    <section className="mars-section mars-operations" aria-labelledby={headingId}>
      <div className="mars-operation-heading">
        <h4 id={headingId} tabIndex={-1} className="mars-icon-heading mars-jump-target">
          <OutlineIcon name="layers" /> Recorded operations
        </h4>
        <div className="mars-operation-categories" role="group" aria-label="Record type">
          {(Object.keys(CATEGORIES) as Category[]).map(kind => (
            <button type="button" key={kind} className="secondary-action" aria-pressed={kind === category}
              onClick={() => setCategory(kind)}>{CATEGORIES[kind]} <span>({numberText(records[kind].length)})</span></button>
          ))}
        </div>
      </div>
      {cursor && <p className="mars-note">Selected time · {utcTimeForDay(cursor.time, snapshot.window_ms, "millisecond")} UTC</p>}
      {/* A new view or cursor opens the page near that time. Paging alone never moves the cursor. */}
      <OperationPage key={[category, ...domain, cursor?.time, nearest].join(":")}
        rows={rows} category={category} nearest={nearest} start={domain[0]} cursorTime={cursor?.time}
        day={snapshot.window_ms} onSelect={onSelect} />
    </section>
  );
}
