/*
 * The undo stack is plain data: the component keeps the arrays in refs and only
 * mirrors their length into state, so every rule about what an undo, a redo or a
 * jump means lives here and can be tested without React.
 */
export const MAX_HISTORY = 60;

/* steps closer together than this belong to one gesture, not two edits */
export const COALESCE_MS = 450;

/* history entries are labelled by what actually changed */
export const CHANGE_LABELS = {
  layout: "Layout",
  margin: "Frame margin",
  rotation: "Stamp rotation",
  shape: "Stamp aspect",
  size: "Stamp scale",
  perf: "Tooth density",
  teeth: "Teeth",
  teethSize: "Teeth size",
  paper: "Paper tint",
  bg: "Background",
  cx: "Position",
  cy: "Position",
  frame: "Framing",
  tone: "Photo tone",
  edge: "Outline",
  label: "Stamp label",
  caption: "Caption",
  postmarks: "Postmarks",
};

export const describeChange = (prev, next) => {
  const keys = Object.keys(next).filter((key) => next[key] !== prev[key]);
  if (!keys.length) return "Change";
  const labels = [...new Set(keys.map((key) => CHANGE_LABELS[key] || key))];
  return labels.slice(0, 2).join(" + ") + (labels.length > 2 ? "…" : "");
};

/*
 * Recording a step stores the state *before* the edit. A coalesced edit inside
 * the gesture window keeps the stack as it is, so a drag leaves one step behind.
 */
export function recordStep({
  past = [],
  future = [],
  state,
  label,
  coalesce = false,
  gap = Infinity,
  limit = MAX_HISTORY,
} = {}) {
  if (coalesce && gap <= COALESCE_MS) return { past, future, recorded: false };
  return {
    past: [...past.slice(-(limit - 1)), { state, label }],
    future: [],
    recorded: true,
  };
}

export function undoStep({ past = [], future = [], current, limit = MAX_HISTORY } = {}) {
  if (!past.length) return null;
  const step = past[past.length - 1];
  return {
    past: past.slice(0, -1),
    future: [{ state: current, label: step.label }, ...future].slice(0, limit),
    state: step.state,
  };
}

export function redoStep({ past = [], future = [], current, limit = MAX_HISTORY } = {}) {
  if (!future.length) return null;
  const [step, ...rest] = future;
  return {
    past: [...past.slice(-(limit - 1)), { state: current, label: step.label }],
    future: rest,
    state: step.state,
  };
}

/* jumping to a row in the history list is an undo of everything above it */
export function jumpStep({ past = [], future = [], current, index, limit = MAX_HISTORY } = {}) {
  const target = past[index];
  if (!target) return null;
  const newer = past.slice(index + 1).reverse();
  return {
    past: past.slice(0, index),
    future: [{ state: current, label: target.label }, ...newer, ...future].slice(0, limit),
    state: target.state,
  };
}
