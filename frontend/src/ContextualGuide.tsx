import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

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
  const dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  useLayoutEffect(() => {
    if (!dialog.current || dialog.current.open) return;
    dialog.current.showModal();
    dialog.current.scrollTop = 0;
    if (content.current) content.current.scrollTop = 0;
  }, []);

  function closeGuide() {
    // The trigger can receive Enter before the browser dispatches the close event.
    dialog.current?.close();
    onClose();
  }

  function selectTab(index: number) {
    setCategory(categories[index].id);
    tabs.current[index]?.focus();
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
    <dialog ref={dialog} className={["workflow-help-dialog", "contextual-guide", className].filter(Boolean).join(" ")} aria-labelledby={`${id}-title`}
      onCancel={event => {
        event.preventDefault();
        closeGuide();
      }}>
      <div className="workflow-help-header workflow-help-heading">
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
