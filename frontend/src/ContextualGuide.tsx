import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";

import { focusOutlineOutset, scrollDeltaToReveal, scrollFocusedControlIntoView } from "./helpSectionScroll";
import { OutlineIcon } from "./OutlineIcon";

function revealFocusedControl(scroller: HTMLElement | null) {
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && focused.matches("button, a[href], summary") && scroller?.contains(focused)) {
    scrollFocusedControlIntoView(scroller, focused);
  }
}

export function ContextualGuide<Category extends string>({
  title, introduction, categories, initialCategory, onClose, className,
}: {
  title: string;
  introduction?: ReactNode;
  categories: readonly { id: Category; label: string; content: ReactNode }[];
  initialCategory: NoInfer<Category>;
  onClose: () => void;
  className?: string;
}) {
  const id = useId();
  // Topic IDs and the initial selection stay fixed while this guide is mounted.
  const [category, setCategory] = useState(initialCategory);
  const [scrollWholeDialog, setScrollWholeDialog] = useState(false);
  const [verticalTabs, setVerticalTabs] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const header = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const tabList = useRef<HTMLDivElement>(null);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  useLayoutEffect(() => {
    if (!dialog.current || dialog.current.open) return;
    dialog.current.showModal();
    dialog.current.scrollTop = 0;
    if (content.current) content.current.scrollTop = 0;
  }, []);

  useLayoutEffect(() => {
    const modal = dialog.current;
    const heading = header.current;
    const body = content.current;
    const topics = tabList.current;
    const tabControls = tabs.current.filter(tab => tab !== null);
    if (!modal || !heading || !body || !topics || tabControls.length === 0) return;
    const measureAvailableSpace = () => {
      if (!modal.open) return;
      const style = getComputedStyle(body);
      // Keep space for a topic control and a line of guidance below the heading.
      const tallestControl = Math.max(...tabControls.map(tab => tab.getBoundingClientRect().height));
      const minimumContentHeight = tallestControl + parseFloat(style.lineHeight)
        + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      const whole = heading.getBoundingClientRect().height + minimumContentHeight > modal.clientHeight;
      setScrollWholeDialog(whole);
      // The container query can stack topics without a change to the window width.
      setVerticalTabs(getComputedStyle(topics).gridTemplateColumns.split(" ").length === 1);
      // A shorter window can hide focus without changing either layout setting.
      if (modal.dataset.scrollWhole === String(whole)) revealFocusedControl(whole ? modal : body);
    };
    measureAvailableSpace();
    const observer = new ResizeObserver(measureAvailableSpace);
    observer.observe(modal);
    observer.observe(heading);
    tabControls.forEach(tab => observer.observe(tab));
    return () => observer.disconnect();
  }, []);

  // The selected label can wrap differently once its font weight changes.
  useLayoutEffect(() => {
    revealFocusedControl(scrollWholeDialog ? dialog.current : content.current);
  }, [scrollWholeDialog, category, verticalTabs]);

  function closeGuide() {
    // The trigger can receive Enter before the browser dispatches the close event.
    dialog.current?.close();
    onClose();
  }

  function selectTab(index: number) {
    setCategory(categories[index].id);
    tabs.current[index]?.focus({ preventScroll: true });
  }

  function navigateTabs(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const count = categories.length;
    let next: number;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowUp":
        if (event.key === "ArrowUp" && !verticalTabs) return;
        next = (index + count - 1) % count;
        break;
      case "ArrowRight":
      case "ArrowDown":
        if (event.key === "ArrowDown" && !verticalTabs) return;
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

  function scrollToGuideEdge(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== "Home" && event.key !== "End") return;
    const scroller = scrollWholeDialog ? dialog.current : content.current;
    if (!scroller) return;
    // Finish the jump before Tab can move focus to a link in its path.
    event.preventDefault();
    scroller.scrollTop = event.key === "Home" ? 0 : scroller.scrollHeight;
  }

  function revealOpenedDetails(event: MouseEvent<HTMLDivElement>) {
    const summary = event.target instanceof Element ? event.target.closest("summary") : null;
    const section = summary?.parentElement;
    if (event.defaultPrevented || !summary || !(section instanceof HTMLDetailsElement) || section.open) return;

    // Let native activation expand the section before measuring the dialog's current scroller.
    requestAnimationFrame(() => {
      const scroller = dialog.current?.dataset.scrollWhole === "true" ? dialog.current : content.current;
      if (!section.open || !scroller || !summary.getClientRects().length) return;
      const area = scroller.getBoundingClientRect();
      const bounds = section.getBoundingClientRect();
      const top = Math.min(bounds.top,
        summary.getBoundingClientRect().top - focusOutlineOutset(getComputedStyle(summary)));
      scroller.scrollTop += scrollDeltaToReveal({
        areaTop: area.top + scroller.clientTop, areaHeight: scroller.clientHeight,
        sectionTop: top, sectionHeight: bounds.bottom - top,
        margin: 8, preferBottomClearance: false,
      });
    });
  }

  return (
    <dialog ref={dialog} className={["workflow-help-dialog", "contextual-guide", className].filter(Boolean).join(" ")}
      data-scroll-whole={scrollWholeDialog} aria-labelledby={`${id}-title`}
      onFocus={event => {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        // The entire dialog scrolls in short windows. Otherwise only the body scrolls.
        const scroller = scrollWholeDialog ? event.currentTarget : content.current;
        if (!scroller?.contains(target)) return;
        if (target.getAttribute("role") === "tabpanel" && tabList.current?.contains(event.relatedTarget)) {
          // Browsers can centre a long panel on Tab, skipping the start of the topic.
          target.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" });
        } else if (target instanceof HTMLButtonElement || target instanceof HTMLAnchorElement || target.matches("summary")) {
          if (target instanceof HTMLAnchorElement) {
            // Interrupt keyboard scrolling before revealing the link and its outline.
            target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
          }
          scrollFocusedControlIntoView(scroller, target);
        }
      }}
      onCancel={event => {
        event.preventDefault();
        closeGuide();
      }}>
      <div ref={header} className="workflow-help-header workflow-help-heading">
        <h2 id={`${id}-title`}>{title}</h2>
        <button type="button" className="workflow-help-close" aria-label="Close" onClick={closeGuide}>
          <OutlineIcon name="close" />
        </button>
      </div>
      <div ref={content} className="workflow-help-content" tabIndex={-1} onClick={revealOpenedDetails}>
        {introduction && <p>{introduction}</p>}
        <div ref={tabList} className="workflow-help-workflows contextual-guide-tabs" role="tablist"
          aria-label="Reading guide categories" aria-orientation={verticalTabs ? "vertical" : "horizontal"}>
          {categories.map(({ id: topic, label }, index) => (
            <button key={topic} ref={button => { tabs.current[index] = button; }} type="button" role="tab"
              id={`${id}-${topic}-tab`} aria-controls={`${id}-${topic}-panel`}
              aria-selected={category === topic} tabIndex={category === topic ? 0 : -1}
              onClick={() => selectTab(index)} onKeyDown={event => navigateTabs(event, index)}>
              {label}
            </button>
          ))}
        </div>
        {categories.map(({ id: topic, content }) => (
          <div key={topic} className="workflow-help-instructions" role="tabpanel"
            id={`${id}-${topic}-panel`} aria-labelledby={`${id}-${topic}-tab`} hidden={category !== topic} tabIndex={0}
            onKeyDown={scrollToGuideEdge}>
            {content}
          </div>
        ))}
      </div>
    </dialog>
  );
}
