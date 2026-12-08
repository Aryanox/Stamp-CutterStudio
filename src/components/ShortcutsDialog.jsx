import { useEffect, useRef } from "react";

const SHORTCUTS = [
  ["Ctrl/Cmd + Z", "Undo"],
  ["Ctrl/Cmd + Shift + Z", "Redo"],
  ["Ctrl/Cmd + Y", "Redo"],
  ["Arrow keys", "Nudge stamp by 1%"],
  ["Shift + Arrow keys", "Nudge stamp by 5%"],
  ["[ / ]", "Rotate stamp by 1°"],
  ["E", "Export stamp"],
  ["P", "Open print sheet options"],
  ["?", "Open this shortcuts dialog"],
  ["Esc", "Close dialog"],
];

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

export default function ShortcutsDialog({ open, onClose }) {
  const dialogRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const dialog = dialogRef.current;
    const returnTo = document.activeElement;
    const focusable = () => [...dialog.querySelectorAll(FOCUSABLE)];
    const focusInitial = () => (focusable()[0] || dialog).focus({ preventScroll: true });
    const frame = requestAnimationFrame(focusInitial);
    const previousOverflow = document.body.style.overflow;

    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (!items.length) {
        event.preventDefault();
        dialog.focus({ preventScroll: true });
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    const onFocusIn = (event) => {
      if (!dialog.contains(event.target)) focusInitial();
    };

    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusin", onFocusIn, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", onFocusIn, true);
      document.body.style.overflow = previousOverflow;
      if (returnTo && document.contains(returnTo)) returnTo.focus({ preventScroll: true });
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="shortcuts-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        className="shortcuts-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
        tabIndex={-1}
      >
        <div className="shortcuts-dialog__head">
          <h2 id="shortcuts-title">Keyboard shortcuts</h2>
          <button className="icon-btn" type="button" aria-label="Close shortcuts" onClick={onClose}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <table className="shortcuts-table">
          <thead>
            <tr>
              <th scope="col">Shortcut</th>
              <th scope="col">Action</th>
            </tr>
          </thead>
          <tbody>
            {SHORTCUTS.map(([shortcut, action]) => (
              <tr key={shortcut}>
                <th scope="row">{shortcut}</th>
                <td>{action}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
