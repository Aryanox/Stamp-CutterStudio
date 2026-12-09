import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/*
 * A colour picker in the ReUI mould: a popover holding a saturation and
 * brightness area, hue and opacity sliders, a format field and a row of
 * presets. The app carries no Tailwind or Radix, so the parts are plain
 * elements dressed by styles.css; the colour maths is small enough to live
 * here.
 *
 * Every place that used the browser's `input[type="color"]` (paper stock,
 * postmark ink, framed outline) renders this instead, so all three share one
 * geometry and one set of keyboard rules.
 *
 * Values are hex. Opacity rides along as an eighth hex digit (`#rrggbbaa`)
 * only when it is below 100%, so untouched colours keep the plain shape the
 * rest of the app compares against.
 */

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

/* the eight presets the reference picker ships with */
const DEFAULT_SWATCHES = [
  { label: "Red", value: "#ef4444" },
  { label: "Orange", value: "#f97316" },
  { label: "Yellow", value: "#eab308" },
  { label: "Green", value: "#22c55e" },
  { label: "Cyan", value: "#06b6d4" },
  { label: "Blue", value: "#3b82f6" },
  { label: "Violet", value: "#8b5cf6" },
  { label: "Pink", value: "#ec4899" },
];

const FORMATS = [
  { value: "hex", label: "HEX" },
  { value: "rgb", label: "RGB" },
  { value: "hsl", label: "HSL" },
];

function parseHex(input) {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(
    String(input ?? "").trim(),
  );
  if (!match) return null;
  let hex = match[1].toLowerCase();
  if (hex.length === 3 || hex.length === 4) hex = hex.replace(/./g, (char) => char + char);
  return `#${hex}`;
}

/* the opaque #rrggbb head of a value that may carry an alpha byte */
const rgbPart = (hex) => (parseHex(hex) || "#000000").slice(0, 7);

function alphaOf(hex) {
  const parsed = parseHex(hex);
  return parsed && parsed.length === 9 ? Number.parseInt(parsed.slice(7, 9), 16) / 255 : 1;
}

function withAlpha(hex6, alpha) {
  if (alpha >= 0.999) return hex6;
  const byte = Math.round(clamp(alpha, 0, 1) * 255)
    .toString(16)
    .padStart(2, "0");
  return `${hex6}${byte}`;
}

function hexToRgb(hex) {
  const safe = rgbPart(hex);
  const value = Number.parseInt(safe.slice(1), 16);
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

function rgbToHex({ r, g, b }) {
  const part = (n) =>
    Math.round(clamp(n, 0, 255))
      .toString(16)
      .padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}

/* the ink a check mark reads best in on a given swatch */
function inkOn(hex) {
  const { r, g, b } = hexToRgb(hex);
  const linear = [r, g, b].map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  return luminance > 0.36 ? "#000000" : "#ffffff";
}

/* hue 0–360, saturation and value 0–1 */
function rgbToHsv({ r, g, b }) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;

  let h = 0;
  if (delta) {
    if (max === rn) h = ((gn - bn) / delta) % 6;
    else if (max === gn) h = (bn - rn) / delta + 2;
    else h = (rn - gn) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }

  return { h, s: max ? delta / max : 0, v: max };
}

function hsvToRgb({ h, s, v }) {
  const hue = ((h % 360) + 360) % 360;
  const chroma = v * s;
  const x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = v - chroma;

  let rgb;
  if (hue < 60) rgb = [chroma, x, 0];
  else if (hue < 120) rgb = [x, chroma, 0];
  else if (hue < 180) rgb = [0, chroma, x];
  else if (hue < 240) rgb = [0, x, chroma];
  else if (hue < 300) rgb = [x, 0, chroma];
  else rgb = [chroma, 0, x];

  return { r: (rgb[0] + m) * 255, g: (rgb[1] + m) * 255, b: (rgb[2] + m) * 255 };
}

/* hue 0–360, saturation and lightness 0–1 */
function rgbToHsl({ r, g, b }) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const delta = max - min;

  if (!delta) return { h: 0, s: 0, l };

  const s = delta / (1 - Math.abs(2 * l - 1));
  let h;
  if (max === rn) h = ((gn - bn) / delta) % 6;
  else if (max === gn) h = (bn - rn) / delta + 2;
  else h = (rn - gn) / delta + 4;
  h *= 60;
  if (h < 0) h += 360;

  return { h, s, l };
}

function hslToRgb({ h, s, l }) {
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = chroma * (1 - Math.abs((hp % 2) - 1));

  let rgb;
  if (hp < 1) rgb = [chroma, x, 0];
  else if (hp < 2) rgb = [x, chroma, 0];
  else if (hp < 3) rgb = [0, chroma, x];
  else if (hp < 4) rgb = [0, x, chroma];
  else if (hp < 5) rgb = [x, 0, chroma];
  else rgb = [chroma, 0, x];

  const m = l - chroma / 2;
  return { r: (rgb[0] + m) * 255, g: (rgb[1] + m) * 255, b: (rgb[2] + m) * 255 };
}

const hexFromHsv = (hsv) => rgbToHex(hsvToRgb(hsv));

const pct = (fraction) => `${Math.round(fraction * 100)}%`;

function displayValue(hex6, format) {
  const rgb = hexToRgb(hex6);
  if (format === "rgb") return `${rgb.r} ${rgb.g} ${rgb.b}`;
  if (format === "hsl") {
    const hsl = rgbToHsl(rgb);
    return `${Math.round(hsl.h)} ${Math.round(hsl.s * 100)}% ${Math.round(hsl.l * 100)}%`;
  }
  return hex6.slice(1).toUpperCase();
}

/* a pointer drag that keeps following outside the element */
function beginDrag(element, event, onMove, onEnd) {
  const move = (next) => {
    const rect = element.getBoundingClientRect();
    onMove((next.clientX - rect.left) / rect.width, (next.clientY - rect.top) / rect.height);
  };
  try {
    element.setPointerCapture?.(event.pointerId);
  } catch {
    /* a synthetic or already-released pointer: the element listeners still work */
  }
  move(event);

  const stop = () => {
    element.removeEventListener("pointermove", move);
    element.removeEventListener("pointerup", stop);
    element.removeEventListener("pointercancel", stop);
    onEnd?.();
  };
  element.addEventListener("pointermove", move);
  element.addEventListener("pointerup", stop);
  element.addEventListener("pointercancel", stop);
}

const ARROW_STEP = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, 1],
  ArrowDown: [0, -1],
};

/* how often a live drag reaches the canvas while it is being dragged */
const EMIT_MS = 1000 / 30;

export default function ColorPicker({ id, label, value, onChange, presets = DEFAULT_SWATCHES }) {
  const safe = parseHex(value) || "#000000";
  const base = rgbPart(safe);
  const initialAlpha = alphaOf(safe);

  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState("hex");
  const [hsv, setHsv] = useState(() => rgbToHsv(hexToRgb(base)));
  const [alpha, setAlpha] = useState(initialAlpha);
  const [draft, setDraft] = useState(() => displayValue(base, "hex"));
  const [pos, setPos] = useState(null);
  const [copied, setCopied] = useState(false);

  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const lastHex = useRef(safe);
  const fieldFocused = useRef(false);
  const pending = useRef(null);
  const sent = useRef(safe);
  const frame = useRef(0);
  const lastEmit = useRef(0);
  const hsvRef = useRef(hsv);
  const alphaRef = useRef(alpha);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  /* the stamp is a full repaint, so a drag tells the parent thirty times a
     second at most; the picker itself still follows every pointer move */
  const flush = useCallback(() => {
    if (frame.current) {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    }
    const hex = pending.current;
    pending.current = null;
    if (!hex || hex === sent.current) return;
    sent.current = hex;
    lastEmit.current = performance.now();
    onChangeRef.current?.(hex);
  }, []);

  const schedule = useCallback(() => {
    if (frame.current) return;
    const step = () => {
      const hex = pending.current;
      if (!hex || hex === sent.current) {
        frame.current = 0;
        return;
      }
      if (performance.now() - lastEmit.current < EMIT_MS) {
        frame.current = requestAnimationFrame(step);
        return;
      }
      pending.current = null;
      sent.current = hex;
      lastEmit.current = performance.now();
      frame.current = 0;
      onChangeRef.current?.(hex);
    };
    frame.current = requestAnimationFrame(step);
  }, []);

  const emitHsv = useCallback(
    (nextHsv, nextAlpha = alphaRef.current, immediate = false) => {
      const hex6 = hexFromHsv(nextHsv);
      const hex = withAlpha(hex6, nextAlpha);
      const alphaChanged = nextAlpha !== alphaRef.current;
      hsvRef.current = nextHsv;
      alphaRef.current = nextAlpha;
      setHsv(nextHsv);
      if (alphaChanged) setAlpha(nextAlpha);
      lastHex.current = hex;
      if (!fieldFocused.current) setDraft(displayValue(hex6, format));
      pending.current = hex;
      if (immediate) flush();
      else schedule();
    },
    [format, flush, schedule],
  );

  const emitHex = useCallback(
    (hex, nextAlpha) => {
      const parsed = parseHex(hex);
      if (!parsed) return;
      const rgb = rgbPart(parsed);
      const alphaValue = nextAlpha ?? alphaOf(parsed);
      const nextHex = withAlpha(rgb, alphaValue);
      if (nextHex === safe) return;
      const next = rgbToHsv(hexToRgb(rgb));
      const nextHsv = {
        h: next.s < 0.02 ? hsvRef.current.h : next.h,
        s: next.s,
        v: next.v,
      };
      hsvRef.current = nextHsv;
      alphaRef.current = alphaValue;
      setHsv(nextHsv);
      setAlpha(alphaValue);
      lastHex.current = nextHex;
      if (!fieldFocused.current) setDraft(displayValue(rgb, format));
      pending.current = nextHex;
      flush();
    },
    [flush, format, safe],
  );

  /* The parent owns the value: follow it, but never fight a drag's own emit. */
  useEffect(() => {
    if (safe === lastHex.current) return;
    lastHex.current = safe;
    const next = rgbToHsv(hexToRgb(base));
    const nextAlpha = alphaOf(safe);
    const nextHsv = { h: next.s < 0.02 ? hsv.h : next.h, s: next.s, v: next.v };
    setHsv(nextHsv);
    setAlpha(nextAlpha);
    if (!fieldFocused.current) setDraft(displayValue(base, format));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [safe, base, format]);

  const close = useCallback(
    (refocus = true) => {
      flush();
      setOpen(false);
      setPos(null);
      if (refocus) triggerRef.current?.focus({ preventScroll: true });
    },
    [flush],
  );

  /* the mobile sheet owns the page while it is open, so it closes us with it */
  useEffect(() => {
    const onSheetClose = () => {
      setOpen(false);
      setPos(null);
    };
    document.addEventListener("sheet:close", onSheetClose);
    return () => document.removeEventListener("sheet:close", onSheetClose);
  }, []);

  useEffect(() => {
    if (!open) return undefined;

    const onPointerDown = (event) => {
      if (panelRef.current?.contains(event.target)) return;
      if (triggerRef.current?.contains(event.target)) return;
      close(false);
    };
    /* capture, so the sheet's own Escape handler never sees the key */
    const onKeyDown = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    };

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, close]);

  /* Keep the popover beside its trigger: below by default, above when the
     viewport runs out, always inside the window. */
  useLayoutEffect(() => {
    if (!open) return undefined;

    const place = () => {
      const trigger = triggerRef.current;
      const panel = panelRef.current;
      if (!trigger || !panel) return;
      const anchor = trigger.getBoundingClientRect();
      const width = panel.offsetWidth;
      const height = panel.offsetHeight;
      const margin = 8;
      const gap = 8;

      /* a sheet that is still sliding in can measure zero; centre instead of
         stacking the popover in the corner */
      if (anchor.width < 1 && anchor.height < 1) {
        setPos({
          left: Math.max(margin, (window.innerWidth - width) / 2),
          top: Math.max(margin, (window.innerHeight - height) / 2),
        });
        return;
      }

      let left = anchor.right - width;
      left = clamp(left, margin, Math.max(margin, window.innerWidth - width - margin));

      let top = anchor.bottom + gap;
      if (top + height > window.innerHeight - margin) {
        const above = anchor.top - gap - height;
        top = above >= margin ? above : Math.max(margin, window.innerHeight - height - margin);
      }

      setPos((prev) =>
        prev && Math.abs(prev.left - left) < 0.5 && Math.abs(prev.top - top) < 0.5
          ? prev
          : { left, top },
      );
    };

    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  /* the popover mounts at the end of <body>, so keyboard focus has to be
     brought to it rather than tabbed to through the rest of the page */
  useEffect(() => {
    if (!open) return;
    if (!window.matchMedia?.("(pointer: fine)").matches) return;
    panelRef.current?.querySelector(".cp-area")?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), 1200);
    return () => window.clearTimeout(timer);
  }, [copied]);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const canEyedrop = typeof window !== "undefined" && "EyeDropper" in window;

  const eyedrop = async () => {
    try {
      const result = await new window.EyeDropper().open();
      if (result?.sRGBHex) emitHex(result.sRGBHex, alpha);
    } catch {
      /* dismissed by the user: nothing to change */
    }
  };

  const copy = async () => {
    const hex = withAlpha(hexFromHsv(hsv), alpha);
    try {
      await navigator.clipboard.writeText(hex.toUpperCase());
      setCopied(true);
    } catch {
      /* clipboard denied: leave the picker alone */
    }
  };

  const applyDraft = (text) => {
    if (format === "hex") {
      const parsed = parseHex(text);
      if (parsed) emitHex(parsed);
      return true;
    }
    const parts = text
      .split(/[\s,]+/)
      .filter(Boolean)
      .map((part) => Number.parseFloat(part.replace("%", "")));
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return false;

    if (format === "rgb") {
      emitHex(rgbToHex({ r: parts[0], g: parts[1], b: parts[2] }), alpha);
    } else {
      emitHex(
        rgbToHex(
          hslToRgb({
            h: parts[0],
            s: clamp(parts[1] / 100, 0, 1),
            l: clamp(parts[2] / 100, 0, 1),
          }),
        ),
        alpha,
      );
    }
    return true;
  };

  const onAreaKeyDown = (event) => {
    const step = ARROW_STEP[event.key];
    if (!step) return;
    event.preventDefault();
    const size = event.shiftKey ? 10 : 1;
    emitHsv({
      h: hsv.h,
      s: clamp(hsv.s + (step[0] * size) / 100, 0, 1),
      v: clamp(hsv.v + (step[1] * size) / 100, 0, 1),
    });
  };

  const onHueKeyDown = (event) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const size = event.shiftKey ? 10 : 1;
    const direction = event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 1;
    emitHsv({ ...hsv, h: (hsv.h + direction * size + 360) % 360 });
  };

  const onAlphaKeyDown = (event) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const size = (event.shiftKey ? 10 : 1) / 100;
    const direction = event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 1;
    emitHsv(hsv, clamp(alpha + direction * size, 0, 1));
  };

  const rgb = hexToRgb(base);
  const hueStop = `rgb(${rgb.r} ${rgb.g} ${rgb.b})`;

  const popover = open ? (
    <div
      ref={panelRef}
      className="cp-pop"
      role="dialog"
      aria-label={`${label} picker`}
      data-sheet-escape=""
      style={
        pos
          ? { left: `${pos.left}px`, top: `${pos.top}px` }
          : { left: "0px", top: "0px", visibility: "hidden" }
      }
    >
      <div
        className="cp-area"
        role="slider"
        tabIndex={0}
        aria-label="Saturation and brightness"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(hsv.s * 100)}
        aria-valuetext={`Saturation ${pct(hsv.s)}, brightness ${pct(hsv.v)}`}
        style={{ backgroundColor: `hsl(${hsv.h} 100% 50%)` }}
        onPointerDown={(event) => {
          event.preventDefault();
          beginDrag(
            event.currentTarget,
            event,
            (x, y) => emitHsv({ h: hsv.h, s: clamp(x, 0, 1), v: clamp(1 - y, 0, 1) }),
            flush,
          );
        }}
        onKeyDown={onAreaKeyDown}
      >
        <span
          className="cp-thumb"
          aria-hidden="true"
          style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }}
        />
      </div>

      <div className="cp-slider-row">
        <button
          className="cp-tool"
          type="button"
          aria-label="Pick a colour from the screen"
          title={canEyedrop ? "Pick a colour from the screen" : "Not available in this browser"}
          disabled={!canEyedrop}
          onClick={eyedrop}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m2 22 1-1h3l9-9" />
            <path d="M3 21v-3l9-9" />
            <path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z" />
          </svg>
        </button>

        <div className="cp-sliders">
          <div
            className="cp-hue"
            role="slider"
            tabIndex={0}
            aria-label="Hue"
            aria-valuemin={0}
            aria-valuemax={360}
            aria-valuenow={Math.round(hsv.h)}
            aria-valuetext={`${Math.round(hsv.h)} degrees`}
            onPointerDown={(event) => {
              event.preventDefault();
              beginDrag(
                event.currentTarget,
                event,
                (x) => emitHsv({ ...hsv, h: clamp(x, 0, 1) * 360 }),
                flush,
              );
            }}
            onKeyDown={onHueKeyDown}
          >
            <span
              className="cp-thumb cp-thumb--bar"
              aria-hidden="true"
              style={{ left: `calc(${(hsv.h / 360) * 100}% + ${8 - (16 * hsv.h) / 360}px)` }}
            />
          </div>

          <div
            className="cp-alpha"
            role="slider"
            tabIndex={0}
            aria-label="Opacity"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(alpha * 100)}
            aria-valuetext={`${Math.round(alpha * 100)} percent`}
            style={{ "--cp-stop": hueStop }}
            onPointerDown={(event) => {
              event.preventDefault();
              beginDrag(event.currentTarget, event, (x) => emitHsv(hsv, clamp(x, 0, 1)), flush);
            }}
            onKeyDown={onAlphaKeyDown}
          >
            <span
              className="cp-thumb cp-thumb--bar"
              aria-hidden="true"
              style={{ left: `calc(${alpha * 100}% + ${8 - 16 * alpha}px)` }}
            />
          </div>
        </div>

        <button
          className="cp-tool"
          type="button"
          aria-label={copied ? "Colour copied" : "Copy colour"}
          title={copied ? "Copied" : "Copy colour"}
          onClick={copy}
        >
          {copied ? (
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <polyline points="20 6 9 17 4 12" />
            </svg>
          ) : (
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="9" y="9" width="11" height="11" rx="2" />
              <path d="M5 15V6a2 2 0 0 1 2-2h9" />
            </svg>
          )}
        </button>
      </div>

      <div className="cp-fields">
        <span className="cp-format">
          <select
            aria-label="Colour format"
            value={format}
            onChange={(event) => {
              const next = event.target.value;
              setFormat(next);
              setDraft(displayValue(base, next));
            }}
          >
            {FORMATS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </span>

        <span className="cp-divider" aria-hidden="true" />

        <input
          className="cp-hex"
          type="text"
          inputMode={format === "hex" ? "text" : "numeric"}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          aria-label="Colour value"
          value={draft}
          onFocus={() => {
            fieldFocused.current = true;
          }}
          onBlur={() => {
            fieldFocused.current = false;
            if (!applyDraft(draft)) {
              setDraft(displayValue(base, format));
            }
          }}
          onChange={(event) => {
            const next = event.target.value;
            setDraft(next);
            if (format === "hex") {
              const cleaned = next.replace(/[^0-9a-f]/gi, "").slice(0, 8);
              if (cleaned !== next) setDraft(cleaned);
              if (cleaned.length === 6 || cleaned.length === 8) applyDraft(cleaned);
            } else {
              const parts = next.split(/[\s,]+/).filter(Boolean);
              if (parts.length === 3) applyDraft(next);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              applyDraft(draft);
            }
          }}
        />

        <span className="cp-divider" aria-hidden="true" />

        <span className="cp-alpha-readout">{Math.round(alpha * 100)}%</span>
      </div>

      <div className="cp-swatches" role="group" aria-label="Preset colours">
        {presets.map((preset) => {
          const pressed = parseHex(preset.value) === base;
          return (
            <button
              key={`${preset.label}-${preset.value}`}
              type="button"
              className="cp-swatch"
              aria-label={preset.label}
              aria-pressed={pressed}
              style={{ background: preset.value, color: inkOn(preset.value) }}
              onClick={() => emitHex(preset.value, alpha)}
            >
              {pressed ? (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  ) : null;

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className="ink-picker color-trigger"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        style={{ "--pick": base, "--pick-alpha": `${alpha}` }}
        onClick={() => (open ? close(false) : setOpen(true))}
      />
      {popover && createPortal(popover, document.body)}
    </>
  );
}
