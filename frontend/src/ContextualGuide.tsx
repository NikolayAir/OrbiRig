import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { scrollFocusedControlIntoView } from "./helpSectionScroll";
import { OutlineIcon } from "./OutlineIcon";

export function ContextualGuide<Category extends string>({
  title, introduction, categories, initialCategory, onClose, className,
}: {
  title: string;
  introduction?: ReactNode;
  categories: readonly { id: Category; label: string; content: ReactNode }[];
  initialCategory: Category;
  onClose: () => void;
  className?: string;
}) {
  const id = useId();
  const [category, setCategory] = useState(initialCategory);
  const [scrollWhole, setScrollWhole] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const header = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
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
    const controls = tabs.current.filter(tab => tab !== null);
    if (!modal || !heading || !body || controls.length === 0) return;
    const measureAvailableSpace = () => {
      if (!modal.open) return;
      const style = getComputedStyle(body);
      // Keep space for a topic control and a line of guidance below the heading.
      const tallestControl = Math.max(...controls.map(tab => tab.getBoundingClientRect().height));
      const minimum = tallestControl + parseFloat(style.lineHeight)
        + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      setScrollWhole(heading.getBoundingClientRect().height + minimum > modal.clientHeight);
    };
    measureAvailableSpace();
    const observer = new ResizeObserver(measureAvailableSpace);
    observer.observe(modal);
    observer.observe(heading);
    controls.forEach(tab => observer.observe(tab));
    return () => observer.disconnect();
  }, []);

  // The selected label can wrap differently once its font weight changes.
  useLayoutEffect(() => {
    const focused = document.activeElement;
    const scroller = scrollWhole ? dialog.current : content.current;
    if (focused instanceof HTMLElement && focused.matches("button, a[href]") && scroller?.contains(focused)) {
      scrollFocusedControlIntoView(scroller, focused);
    }
  }, [scrollWhole, category]);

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
    <dialog ref={dialog} className={["workflow-help-dialog", "contextual-guide", className].filter(Boolean).join(" ")}
      data-scroll-whole={scrollWhole} aria-labelledby={`${id}-title`}
      onFocus={event => {
        const target = event.target;
        if (!(target instanceof HTMLElement) || !target.matches("button, a[href]")) return;
        // The entire dialog scrolls in short windows. Otherwise only the body scrolls.
        const scroller = scrollWhole ? event.currentTarget : content.current;
        if (!scroller?.contains(target)) return;
        if (target instanceof HTMLAnchorElement) {
          // Interrupt keyboard scrolling and keep the link's scroll margin around its outline.
          target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
        } else {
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
      <div ref={content} className="workflow-help-content" tabIndex={-1}>
        {introduction && <p>{introduction}</p>}
        <div className="workflow-help-workflows contextual-guide-tabs" role="tablist" aria-label="Reading guide categories">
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
            id={`${id}-${topic}-panel`} aria-labelledby={`${id}-${topic}-tab`} hidden={category !== topic} tabIndex={0}>
            {content}
          </div>
        ))}
      </div>
    </dialog>
  );
}
