import { createContext, useContext, useEffect, useId, useRef } from "react";

/*
 * The shadcn/ui Sheet is a Base UI dialog with a `side` and a header, title and
 * footer. This app carries no Tailwind, Radix or Base UI, so the parts are plain
 * elements dressed by styles.css, and only the dialog behaviour lives here:
 * focus moves in, stays trapped, Escape closes, the page behind stops scrolling
 * and focus goes back to the trigger.
 *
 * Below 900px SheetContent *is* the controls panel (position: fixed bottom
 * sheet); on a desktop it is the static column, and since the trigger only
 * exists in the mobile dock it never opens there.
 */

const SheetContext = createContext(null);

const useSheet = (part) => {
  const ctx = useContext(SheetContext);
  if (!ctx) throw new Error(`<${part}> must be rendered inside <Sheet>`);
  return ctx;
};

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

const shown = (el) => el.getClientRects().length > 0;

/* a portaled popover (the colour picker) is outside the sheet's DOM on purpose */
const escapesSheet = (el) => el instanceof Element && !!el.closest("[data-sheet-escape]");

const join = (...parts) => parts.filter(Boolean).join(" ") || undefined;

export function Sheet({ open = false, onOpenChange, children }) {
  const titleId = useId();
  const contentId = useId();
  return (
    <SheetContext.Provider value={{ open, setOpen: onOpenChange, titleId, contentId }}>
      {children}
    </SheetContext.Provider>
  );
}

export function SheetTrigger({ className, onClick, children, ...props }) {
  const { open, setOpen, contentId } = useSheet("SheetTrigger");
  return (
    <button
      type="button"
      {...props}
      className={className}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls={contentId}
      onClick={(event) => {
        onClick?.(event);
        setOpen(true);
      }}
    >
      {children}
    </button>
  );
}

export function SheetContent({ className, children, ...props }) {
  const { open, setOpen, titleId, contentId } = useSheet("SheetContent");
  const ref = useRef(null);
  const returnTo = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const node = ref.current;
    returnTo.current = document.activeElement;

    const stops = () => (node ? [...node.querySelectorAll(FOCUSABLE)].filter(shown) : []);

    /*
     * Focus is asserted rather than set once. Chromium hands focus back to the
     * button that opened the sheet when that click finishes, which undid a
     * focus set inside the click's own effects, so the first focus is retried
     * over the next few frames until it holds.
     */
    const focusIn = () => {
      if (!node || node.contains(document.activeElement)) return;
      (stops()[0] || node).focus({ preventScroll: true });
    };
    focusIn();
    const frame = requestAnimationFrame(focusIn);
    const timers = [0, 60, 180].map((delay) => window.setTimeout(focusIn, delay));

    /*
     * A dialog owns focus while it is open: anything focused outside it (a
     * keyboard Tab, a script, the browser restoring the trigger) is pulled back
     * in. Without this the first Tabs walked the page behind the sheet.
     */
    const onFocusIn = (event) => {
      if (!node || node.contains(event.target)) return;
      if (escapesSheet(event.target)) return;
      focusIn();
    };

    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        return;
      }
      if (event.key !== "Tab" || !node) return;
      /* the picker keeps its own tab order while it is open */
      if (escapesSheet(document.activeElement)) return;
      const items = stops();
      if (!items.length) {
        event.preventDefault();
        node.focus({ preventScroll: true });
        return;
      }
      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      const active = document.activeElement;
      if (!node.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? lastItem : firstItem).focus({ preventScroll: true });
      } else if (event.shiftKey && active === firstItem) {
        event.preventDefault();
        lastItem.focus({ preventScroll: true });
      } else if (!event.shiftKey && active === lastItem) {
        event.preventDefault();
        firstItem.focus({ preventScroll: true });
      }
    };

    /* a sheet over a scrolling page would let the page drift under the thumb */
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusin", onFocusIn, true);

    return () => {
      cancelAnimationFrame(frame);
      timers.forEach((timer) => window.clearTimeout(timer));
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", onFocusIn, true);
      document.body.style.overflow = previousOverflow;
      const back = returnTo.current;
      if (back && typeof back.focus === "function" && document.contains(back)) {
        back.focus({ preventScroll: true });
      }
    };
  }, [open, setOpen]);

  /* closing the sheet must also dismiss anything portaled out of it */
  useEffect(() => {
    if (open) return;
    document.dispatchEvent(new Event("sheet:close"));
  }, [open]);

  return (
    <>
      <div
        className={join("scrim", open && "on")}
        aria-hidden="true"
        onClick={() => setOpen(false)}
      />
      <section
        {...props}
        ref={ref}
        id={contentId}
        className={join(className, open && "open")}
        role={open ? "dialog" : undefined}
        aria-modal={open ? "true" : undefined}
        aria-labelledby={open ? titleId : undefined}
        tabIndex={-1}
      >
        {children}
      </section>
    </>
  );
}

export function SheetHeader({ className, children }) {
  return <div className={join("sheet-head", className)}>{children}</div>;
}

export function SheetTitle({ className, children }) {
  const { titleId } = useSheet("SheetTitle");
  return (
    <h2 id={titleId} className={join("sheet-title", className)}>
      {children}
    </h2>
  );
}

export function SheetDescription({ className, children }) {
  return <p className={join("sheet-desc", className)}>{children}</p>;
}

export function SheetFooter({ className, children }) {
  return <div className={join("sheet-foot", className)}>{children}</div>;
}

export function SheetClose({ className, onClick, children, ...props }) {
  const { setOpen } = useSheet("SheetClose");
  return (
    <button
      type="button"
      {...props}
      className={className}
      onClick={(event) => {
        onClick?.(event);
        setOpen(false);
      }}
    >
      {children}
    </button>
  );
}
