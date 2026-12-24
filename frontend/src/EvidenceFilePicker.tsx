import { type ReactNode, type Ref, useId, useLayoutEffect, useRef, useState } from "react";
import { ReplaceInputsDialog } from "./ReplaceInputsDialog";
import { restoreButtonFocus } from "./formHelpers";

// Bound the local read by the same byte limit as the HTTP request.
const EVIDENCE_FILE_LIMIT = { bytes: 4 * 1024 * 1024, label: "4 MiB" };
const FILE_READ_ERROR = "The file could not be read. Choose another JSON file.";

type FileOpenState =
  | { kind: "idle" | "reading" | "opened" }
  | { kind: "error"; message: string }
  | { kind: "confirm"; text: string };

type FilePickerOptions = {
  limit?: typeof EVIDENCE_FILE_LIMIT;
  active?: boolean;
  onReadStart?: () => void;
  onReject?: () => void;
};

export function useEvidenceFilePicker(
  requiresConfirmation: (text: string) => boolean,
  onOpen: (text: string) => void,
  { limit = EVIDENCE_FILE_LIMIT, active = true, onReadStart, onReject }: FilePickerOptions = {},
) {
  const readerRef = useRef<FileReader | null>(null);
  const [state, setState] = useState<FileOpenState>({ kind: "idle" });

  useLayoutEffect(() => {
    if (!active) setState(current => current.kind === "reading" ? { kind: "idle" } : current);

    return () => {
      const reader = readerRef.current;
      readerRef.current = null;
      reader?.abort();
    };
  }, [active]);

  function applyFile(text: string) {
    onOpen(text);
    setState({ kind: "opened" });
  }

  function rejectFile(message: string) {
    setState({ kind: "error", message });
    onReject?.();
  }

  function readFile(file: File) {
    if (readerRef.current) return;
    if (file.size > limit.bytes) {
      rejectFile(`The JSON file exceeds ${limit.label}. Choose a smaller evidence document.`);
      return;
    }

    const reader = new FileReader();
    readerRef.current = reader;
    setState({ kind: "reading" });

    function reportReadError(message: string) {
      if (readerRef.current !== reader) return;
      readerRef.current = null;
      rejectFile(message);
    }

    reader.onerror = () => reportReadError(FILE_READ_ERROR);
    reader.onload = () => {
      // An abandoned read may still deliver a queued callback.
      if (readerRef.current !== reader) return;
      const bytes = reader.result;
      if (bytes === null || typeof bytes === "string") {
        reportReadError(FILE_READ_ERROR);
        return;
      }

      let text: string;
      try {
        // Keep a leading BOM visible for the file check below.
        text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
      } catch {
        reportReadError("The file is not valid UTF-8. Save it as UTF-8 and try again.");
        return;
      }
      if (text.startsWith("\ufeff")) {
        reportReadError("The file starts with a UTF-8 byte-order mark (BOM). Save it as UTF-8 without a BOM and try again.");
        return;
      }
      if (!text.trim()) {
        reportReadError("The file contains no JSON text. Choose an evidence document.");
        return;
      }

      readerRef.current = null;
      if (requiresConfirmation(text)) {
        setState({ kind: "confirm", text });
      } else {
        applyFile(text);
      }
    };

    try {
      onReadStart?.();
      reader.readAsArrayBuffer(file);
    } catch {
      reportReadError(FILE_READ_ERROR);
    }
  }

  function clearFeedback() {
    if (readerRef.current) return false;
    setState({ kind: "idle" });
    return true;
  }

  function closeConfirmation() {
    setState(current => current.kind === "confirm" ? { kind: "idle" } : current);
  }

  return { state, readFile, applyFile, clearFeedback, closeConfirmation };
}

type Props = {
  picker: ReturnType<typeof useEvidenceFilePicker>;
  fieldLabel: string;
  disabled: boolean;
  keepFocusWhileDisabled?: boolean;
  children?: ReactNode;
  actionRef?: Ref<HTMLDivElement>;
  actionClassName?: string;
  openLabel?: string;
  fileLabel?: string;
  openedMessage?: string;
  rejectionContext?: string;
};

export function EvidenceFilePicker({
  picker, fieldLabel, disabled, keepFocusWhileDisabled = false, children, actionRef,
  actionClassName = "evidence-editor-heading", openLabel = "Open JSON file",
  fileLabel = "Evidence file", openedMessage = "File opened.", rejectionContext,
}: Props) {
  const { state } = picker;
  const errorId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const openFileButtonRef = useRef<HTMLButtonElement>(null);
  const reading = state.kind === "reading";
  const unavailable = disabled || reading;
  // An ARIA-disabled button can retain keyboard focus during the file check.
  const nativeDisabled = disabled && !keepFocusWhileDisabled;
  const actionLabel = reading ? "Opening file…" : openLabel;

  return (
    <>
      <div className={actionClassName} ref={actionRef}>
        <button
          type="button"
          className="secondary-action evidence-file-action"
          ref={openFileButtonRef}
          title={actionLabel}
          data-reading={reading || undefined}
          disabled={nativeDisabled}
          aria-label={actionLabel}
          aria-disabled={(!nativeDisabled && unavailable) || undefined}
          aria-describedby={state.kind === "error" ? errorId : undefined}
          onClick={event => {
            if (unavailable) return;
            event.currentTarget.focus({ preventScroll: true });
            fileInputRef.current?.click();
          }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
            <path d="M3 18V6a2 2 0 0 1 2-2h4l3 3h6a2 2 0 0 1 2 2v2" />
            <path d="m3 18 3-7h15a1 1 0 0 1 .94 1.35l-2.3 6.35A2 2 0 0 1 17.76 20H5a2 2 0 0 1-2-2Z" />
          </svg>
          <span className="evidence-file-action-label">{actionLabel}</span>
        </button>
        <input
          type="file"
          aria-label={fileLabel}
          accept=".json,application/json"
          ref={fileInputRef}
          onChange={event => {
            const input = event.currentTarget;
            const file = input.files?.[0];
            // Choosing the same file again must dispatch a new change event.
            input.value = "";
            if (file && !disabled) picker.readFile(file);
          }}
          disabled={unavailable}
          hidden
        />
        {children}
      </div>
      <p
        aria-live="polite"
        aria-atomic="true"
        className={state.kind === "opened" && openedMessage ? "field-hint" : "visually-hidden"}
      >
        {state.kind === "opened" ? openedMessage : ""}
      </p>
      {state.kind === "error" && (
        <p id={errorId} className="field-error" role="alert">
          {state.message}{rejectionContext && ` ${rejectionContext}`}
        </p>
      )}
      {state.kind === "confirm" && (
        <ReplaceInputsDialog
          title={`Replace ${fieldLabel}?`}
          description={`Opening this file will replace your edited ${fieldLabel}.`}
          actionLabel={`Replace ${fieldLabel}`}
          onConfirm={() => picker.applyFile(state.text)}
          onClose={() => {
            picker.closeConfirmation();
            restoreButtonFocus(openFileButtonRef.current);
          }}
        />
      )}
    </>
  );
}
