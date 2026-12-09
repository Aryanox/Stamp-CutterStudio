/*
 * A look travels in the URL hash and inside preset files, so whatever arrives
 * on those paths is untrusted: a hand-edited link, a link from an older build,
 * or a stranger's export. sanitizeLook rebuilds a complete state from a fixed
 * shape and clamps every number to the range the panel can produce, instead of
 * spreading the input in wholesale.
 *
 * That matters because the renderer trusts the state: geometry() places the cut
 * window straight from cx/cy, so a look asking for 300% would draw somewhere
 * off-canvas with no way back except undo — and the hash is cleared as soon as
 * it is read, so the link cannot be re-fetched.
 */

import {
  DEFAULT_EDGE,
  DEFAULT_FRAME,
  DEFAULT_LABEL,
  DEFAULT_STATE,
  DEFAULT_TONE,
  LAYOUT_IDS,
  MAX_MARGIN,
  MAX_RATIO,
  MIN_MARGIN,
  MIN_RATIO,
  POSTMARK_DEFAULTS,
  clampEdgeAmount,
  clampTeeth,
  clampTeethSize,
} from "./stamp.js";

const MAX_POSTMARKS = 12;
const MAX_TEXT = 60;
const MAX_CAPTION = 40;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const num = (value, fallback, min, max) => {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? clamp(n, min, max) : fallback;
};

/* colour inputs hand back #rrggbb, or #rrggbbaa when opacity is dialled down */
const color = (value, fallback) => {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(trimmed)
    ? trimmed
    : fallback;
};

const text = (value, fallback) => (typeof value === "string" ? value.slice(0, MAX_TEXT) : fallback);

const sanitizePostmark = (postmark) => {
  const saved = postmark && typeof postmark === "object" ? postmark : {};
  return {
    id: typeof saved.id === "string" && saved.id ? saved.id : null,
    top: text(saved.top, POSTMARK_DEFAULTS.top),
    bottom: text(saved.bottom, POSTMARK_DEFAULTS.bottom),
    line1: text(saved.line1, POSTMARK_DEFAULTS.line1),
    line2: text(saved.line2, POSTMARK_DEFAULTS.line2),
    color: color(saved.color, POSTMARK_DEFAULTS.color),
    opacity: num(saved.opacity, POSTMARK_DEFAULTS.opacity, 0.1, 1),
    scale: num(saved.scale, POSTMARK_DEFAULTS.scale, 0.4, 2.2),
    bars: saved.bars === true,
    rotation: num(saved.rotation, POSTMARK_DEFAULTS.rotation, -180, 180),
    x: num(saved.x, POSTMARK_DEFAULTS.x, 0, 1),
    y: num(saved.y, POSTMARK_DEFAULTS.y, 0, 1),
  };
};

export function sanitizeLook(saved) {
  const look = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  const frame = look.frame && typeof look.frame === "object" ? look.frame : {};
  const tone = look.tone && typeof look.tone === "object" ? look.tone : {};
  const edge = look.edge && typeof look.edge === "object" ? look.edge : {};
  const label = look.label && typeof look.label === "object" ? look.label : {};
  return {
    layout: LAYOUT_IDS.includes(look.layout) ? look.layout : DEFAULT_STATE.layout,
    margin: num(look.margin, DEFAULT_STATE.margin, MIN_MARGIN, MAX_MARGIN),
    ratio: num(look.ratio, DEFAULT_STATE.ratio, MIN_RATIO, MAX_RATIO),
    shape: num(look.shape, DEFAULT_STATE.shape, 0.4, 2.5),
    size: num(look.size, DEFAULT_STATE.size, 0.2, 0.7),
    perf: num(look.perf, DEFAULT_STATE.perf, 3, 14),
    teeth: clampTeeth(look.teeth ?? DEFAULT_STATE.teeth),
    teethSize: clampTeethSize(look.teethSize ?? DEFAULT_STATE.teethSize),
    rotation: num(look.rotation, DEFAULT_STATE.rotation, -45, 45),
    paper: color(look.paper, DEFAULT_STATE.paper),
    bg: look.bg === "clear" ? "clear" : "paper",
    cx: num(look.cx, DEFAULT_STATE.cx, 0, 1),
    cy: num(look.cy, DEFAULT_STATE.cy, 0, 1),
    frame: {
      zoom: num(frame.zoom, DEFAULT_FRAME.zoom, 1, 3),
      rotate: num(frame.rotate, DEFAULT_FRAME.rotate, -15, 15),
      flipX: frame.flipX === true,
    },
    tone: {
      brightness: num(tone.brightness, DEFAULT_TONE.brightness, 50, 150),
      contrast: num(tone.contrast, DEFAULT_TONE.contrast, 50, 150),
      saturation: num(tone.saturation, DEFAULT_TONE.saturation, 0, 200),
    },
    edge: {
      color: edge.color === "auto" ? "auto" : color(edge.color, DEFAULT_EDGE.color),
      strength: clampEdgeAmount(edge.strength ?? DEFAULT_EDGE.strength),
      width: clampEdgeAmount(edge.width ?? DEFAULT_EDGE.width),
    },
    label: {
      value: text(label.value, DEFAULT_LABEL.value).slice(0, 12),
      country: text(label.country, DEFAULT_LABEL.country).slice(0, 12),
      show: label.show === true,
      fontSize: num(label.fontSize, DEFAULT_LABEL.fontSize, 60, 160),
    },
    caption: text(look.caption, DEFAULT_STATE.caption).slice(0, MAX_CAPTION),
    postmarks: Array.isArray(look.postmarks)
      ? look.postmarks.slice(0, MAX_POSTMARKS).map(sanitizePostmark)
      : [],
  };
}

/* --------------------------------------------------------------- share ----- */

export const encodeLook = (state) => {
  const bytes = new TextEncoder().encode(JSON.stringify(state));
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

export const decodeLook = (value) => {
  try {
    const base64 =
      value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
};
