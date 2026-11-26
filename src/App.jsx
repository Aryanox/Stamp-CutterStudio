import { useCallback, useEffect, useRef, useState } from "react";
import {
  CANVAS_H,
  CANVAS_W,
  DEFAULT_FRAME,
  DEFAULT_STATE,
  POSTMARK_DEFAULTS,
  clampCenter,
  clampUnit,
  createSampleImage,
  pieceBounds,
  postmarkLayout,
  renderExportCanvas,
  renderSheet,
  renderStamp,
  sheetPlan,
} from "./lib/stamp.js";
import { loadPresets, loadSession, loadTheme, savePresets, saveSession, saveTheme } from "./lib/storage.js";

const SHAPES = [
  { label: "Landscape", value: 1.3333 },
  { label: "Square", value: 1 },
  { label: "Portrait", value: 0.75 },
];

const PAPERS = [
  { label: "Cream", value: "#efe9dd" },
  { label: "Pure White", value: "#f8f6f1" },
  { label: "Vintage Kraft", value: "#cdb592" },
  { label: "Charcoal", value: "#222725" },
];

const BACKGROUNDS = [
  { label: "Paper Stock", value: "paper" },
  { label: "Transparent", value: "clear" },
];

const POSTMARK_INKS = ["#1f2933", "#111111", "#8c2f2f", "#31543f"];

const SCALES = [1, 2, 3];
const DPIS = [150, 300, 600];

const SAMPLE_NOTE = "Sample loaded. Drag photo preview to adjust cutout.";

const MAX_HISTORY = 60;

/* travel (px) a finger needs before we call it a drag rather than a scroll */
const TOUCH_SLOP = 8;

/* browsers refuse canvases much beyond this on either axis */
const MAX_EXPORT_PX = 8192;

const EXPORT_DEFAULTS = { trim: true, scale: 2, print: false, mm: 40, dpi: 300 };
const SHEET_DEFAULTS = { page: "a4", mm: 40 };

const makeId = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `id-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;

const canvasClass = (...extra) => extra.filter(Boolean).join(" ") || undefined;

/* a collapsible chapter of the controls panel */
function Group({ id, title, meta, open, onToggle, children }) {
  return (
    <section className="acc" data-open={open ? "true" : "false"}>
      <button
        type="button"
        className="acc-head"
        aria-expanded={open}
        aria-controls={`group-${id}`}
        onClick={onToggle}
      >
        <span className="acc-title">{title}</span>
        {meta ? <span className="acc-meta">{meta}</span> : null}
        <svg
          className="acc-chev"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      <div className="acc-body" id={`group-${id}`} hidden={!open}>
        {children}
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- looks ----- */

const encodeLook = (state) => {
  const bytes = new TextEncoder().encode(JSON.stringify(state));
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const decodeLook = (value) => {
  try {
    const base64 =
      value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
};

const readSharedLook = () => {
  const match = /#look=([^&]+)/.exec(window.location.hash || "");
  if (!match) return { look: null, present: false };
  return { look: decodeLook(match[1]), present: true };
};

/*
 * A shared look is a one-time gift: once it has been applied the hash leaves the
 * address bar, so later edits belong to this browser's saved session instead of
 * being overwritten by the link on every reload.
 */
const clearLookHash = () => {
  if (!/#look=/.test(window.location.hash || "")) return;
  try {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  } catch {
    /* history.replaceState can be blocked in odd embeddings */
  }
};

function hydrate(saved) {
  if (!saved || typeof saved !== "object") return DEFAULT_STATE;
  return {
    ...DEFAULT_STATE,
    ...saved,
    frame: { ...DEFAULT_FRAME, ...(saved.frame || {}) },
    postmarks: Array.isArray(saved.postmarks)
      ? saved.postmarks.map((pm) => ({ ...POSTMARK_DEFAULTS, ...pm, id: pm?.id || makeId() }))
      : [],
  };
}

export default function App() {
  const boot = useRef(null);
  if (!boot.current) {
    const shared = readSharedLook();
    boot.current = { look: shared.look, hadLook: shared.present, session: loadSession() };
  }

  const [stamp, setStamp] = useState(() =>
    hydrate(boot.current.look || boot.current.session?.stamp),
  );
  const [image, setImage] = useState(() => ({
    el: createSampleImage(),
    name: SAMPLE_NOTE,
  }));
  const [presets, setPresets] = useState(() => loadPresets());
  const [presetName, setPresetName] = useState("");
  const [selectedPostmark, setSelectedPostmark] = useState(() =>
    boot.current.look ? null : (boot.current.session?.selectedPostmark ?? null),
  );
  const [exportOpts, setExportOpts] = useState(() => ({
    ...EXPORT_DEFAULTS,
    ...(boot.current.session?.exportOpts || {}),
  }));
  const [sheetOpts, setSheetOpts] = useState(() => ({
    ...SHEET_DEFAULTS,
    ...(boot.current.session?.sheetOpts || {}),
  }));
  const [dragActive, setDragActive] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [pinching, setPinching] = useState(false);
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [theme, setTheme] = useState(() => loadTheme());
  const [openGroups, setOpenGroups] = useState({
    photo: true,
    postmark: true,
    stamp: false,
    export: true,
    sheet: false,
    presets: false,
  });
  const [toast, setToast] = useState(null);

  const photoRef = useRef(null);
  const stampRef = useRef(null);
  const fileRef = useRef(null);
  const dragRef = useRef(null);
  const stampRefState = useRef(stamp);
  const historyRef = useRef([]);
  const redoRef = useRef([]);
  const lastChangeRef = useRef(0);
  const pointersRef = useRef(new Map());
  const pinchRef = useRef(null);
  const ctxRef = useRef({ photo: null, stamp: null });
  const drawKeysRef = useRef({ photo: "", stamp: "" });
  const rafRef = useRef(0);
  const toastTimer = useRef(0);
  const imageIdsRef = useRef({ map: new WeakMap(), next: 1 });
  const imageNameRef = useRef(image.name);

  stampRefState.current = stamp;
  imageNameRef.current = image.name;

  /*
   * Feedback used to live inside the panel, which on a phone is a sheet that is
   * pulled down when you export — so the confirmation was never on screen.
   * A single toast is readable from either layout.
   */
  const showToast = useCallback((text, bad = false) => {
    if (!text) return;
    const id = `${Date.now()}-${Math.random()}`;
    setToast({ id, text, bad });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => {
      setToast((current) => (current && current.id === id ? null : current));
    }, 4500);
  }, []);

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  const toggleGroup = useCallback(
    (id) => setOpenGroups((groups) => ({ ...groups, [id]: !groups[id] })),
    [],
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    saveTheme(theme);
  }, [theme]);

  /* --------------------------------------------------------- canvas setup -- */

  useEffect(() => {
    const photo = photoRef.current;
    const piece = stampRef.current;
    if (!photo || !piece) return;
    ctxRef.current = { photo: photo.getContext("2d"), stamp: piece.getContext("2d") };
  }, []);

  const imageId = (el) => {
    if (!el) return 0;
    const store = imageIdsRef.current;
    let id = store.map.get(el);
    if (!id) {
      id = store.next++;
      store.map.set(el, id);
    }
    return id;
  };

  /*
   * One redraw per animation frame, and only the canvases whose inputs actually
   * changed: dragging the cut window no longer repaints the isolated stamp, and
   * dragging a postmark no longer repaints the photo, which is what made phones
   * stutter.
   */
  const drawNow = useCallback(() => {
    const state = stampRefState.current;
    const { photo: photoCtx, stamp: stampCtx } = ctxRef.current;
    const id = imageId(image.el);
    const photoKey = [
        id,
        state.cx,
        state.cy,
        state.shape,
        state.size,
        state.perf,
        state.rotation,
        state.paper,
        state.frame.zoom,
        state.frame.rotate,
        state.frame.flipX,
      ].join("|");
    const stampKey = [
      id,
      state.rotation,
      state.paper,
      state.bg,
      state.cx,
      state.cy,
      state.shape,
      state.size,
      state.perf,
      JSON.stringify(state.postmarks),
      selectedPostmark,
    ].join("|");

    const drawPhoto = photoKey !== drawKeysRef.current.photo;
    const drawStamp = stampKey !== drawKeysRef.current.stamp;
    if (!drawPhoto && !drawStamp) return;

    renderStamp({
      photoCtx: drawPhoto ? photoCtx : null,
      stampCtx: drawStamp ? stampCtx : null,
      state,
      image: image.el,
      selectedId: selectedPostmark,
    });
    drawKeysRef.current = {
      photo: drawPhoto ? photoKey : drawKeysRef.current.photo,
      stamp: drawStamp ? stampKey : drawKeysRef.current.stamp,
    };
  }, [image, selectedPostmark]);

  useEffect(() => {
    /* a hidden tab never runs animation frames, so paint straight away there */
    if (document.visibilityState === "hidden") {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      drawNow();
      return;
    }
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      drawNow();
    });
  }, [stamp, drawNow]);

  useEffect(
    () => () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    },
    [],
  );

  /* the latest draw, reachable without re-triggering the one-shot repaint below */
  const drawNowRef = useRef(drawNow);
  drawNowRef.current = drawNow;

  /* the postmark text is drawn in Plus Jakarta Sans: repaint once it lands */
  useEffect(() => {
    if (!document.fonts?.ready) return undefined;
    let alive = true;
    document.fonts.ready.then(() => {
      if (!alive) return;
      drawKeysRef.current = { photo: "", stamp: "" };
      drawNowRef.current();
    });
    return () => {
      alive = false;
    };
  }, []);

  /* the bundled sample photo replaces the placeholder once it arrives */
  useEffect(() => {
    if (imageNameRef.current !== SAMPLE_NOTE) return undefined;
    let alive = true;
    const img = new Image();
    img.onload = () => {
      if (alive && imageNameRef.current === SAMPLE_NOTE) setImage({ el: img, name: SAMPLE_NOTE });
    };
    img.src = `${import.meta.env.BASE_URL}sample.jpg`;
    return () => {
      alive = false;
    };
  }, []);

  /* once a drag owns the gesture, keep the page from scrolling under the finger */
  useEffect(() => {
    const canvases = [stampRef.current, photoRef.current].filter(Boolean);
    const hold = (event) => {
      if (!event.cancelable) return;
      const drag = dragRef.current;
      if (pointersRef.current.size >= 2 || (drag?.touch && drag.intent === "drag")) {
        event.preventDefault();
      }
    };
    canvases.forEach((canvas) => canvas.addEventListener("touchmove", hold, { passive: false }));
    return () => canvases.forEach((canvas) => canvas.removeEventListener("touchmove", hold));
  }, []);

  /* keep the current look between visits */
  useEffect(() => {
    const timer = setTimeout(
      () => saveSession({ stamp, exportOpts, sheetOpts, selectedPostmark }),
      250,
    );
    return () => clearTimeout(timer);
  }, [stamp, exportOpts, sheetOpts, selectedPostmark]);

  /* a link loads once; after that this browser's session is the source of truth */
  useEffect(() => {
    if (!boot.current.hadLook) return;
    clearLookHash();
    showToast(
      boot.current.look
        ? "Shared look loaded — it's saved in this browser now, so your edits stick."
        : "That share link couldn't be read, so your saved look was used instead.",
      !boot.current.look,
    );
  }, []);

  useEffect(() => {
    if (selectedPostmark && !stamp.postmarks.some((pm) => pm.id === selectedPostmark)) {
      setSelectedPostmark(null);
    }
  }, [stamp.postmarks, selectedPostmark]);

  /* ------------------------------------------------------------- history -- */

  const commit = useCallback((producer, { coalesce = false } = {}) => {
    clearLookHash();
    const current = stampRefState.current;
    const next = typeof producer === "function" ? producer(current) : { ...current, ...producer };
    if (!next || next === current) return;

    const now = Date.now();
    const gap = now - lastChangeRef.current;
    if (!coalesce || gap > 450) {
      historyRef.current = [...historyRef.current.slice(-(MAX_HISTORY - 1)), current];
      redoRef.current = [];
      setUndoCount(historyRef.current.length);
      setRedoCount(0);
    }
    lastChangeRef.current = now;
    stampRefState.current = next;
    setStamp(next);
  }, []);

  const undo = useCallback(() => {
    const past = historyRef.current;
    if (!past.length) return;
    const previous = past[past.length - 1];
    historyRef.current = past.slice(0, -1);
    redoRef.current = [stampRefState.current, ...redoRef.current].slice(0, MAX_HISTORY);
    lastChangeRef.current = Date.now();
    setUndoCount(historyRef.current.length);
    setRedoCount(redoRef.current.length);
    stampRefState.current = previous;
    setStamp(previous);
  }, []);

  const redo = useCallback(() => {
    const future = redoRef.current;
    if (!future.length) return;
    const [next, ...rest] = future;
    historyRef.current = [...historyRef.current.slice(-(MAX_HISTORY - 1)), stampRefState.current];
    redoRef.current = rest;
    lastChangeRef.current = Date.now();
    setUndoCount(historyRef.current.length);
    setRedoCount(rest.length);
    stampRefState.current = next;
    setStamp(next);
  }, []);

  const resetAll = () => {
    commit(() => DEFAULT_STATE);
    setSelectedPostmark(null);
  };

  useEffect(() => {
    const onKeyDown = (event) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const tag = (event.target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      const key = event.key.toLowerCase();
      if (key === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if (key === "y") {
        event.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [undo, redo]);

  /* ---------------------------------------------------------------- photo -- */

  const notifyUpload = (text, bad = false) => {
    if (text) showToast(text, bad);
  };

  const loadFile = useCallback((file) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      notifyUpload(`“${file.name}” isn’t an image the browser can open. Try JPEG, PNG or WebP.`, true);
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      notifyUpload("That file is over 25 MB — a smaller copy will be quicker to edit.", true);
    }
    const reader = new FileReader();
    reader.onerror = () => notifyUpload("That file couldn’t be read. Try uploading it again.", true);
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        setImage({ el: img, name: file.name });
        notifyUpload("Photo loaded — drag the preview to frame the cutout.");
      };
      img.onerror = () =>
        notifyUpload(
          "That image couldn’t be decoded. HEIC and RAW files need converting to JPEG or PNG first.",
          true,
        );
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }, []);

  const onFileChange = (event) => {
    loadFile(event.target.files[0]);
    event.target.value = "";
  };

  const clientToCanvas = (canvas, clientX, clientY) => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * CANVAS_W,
      y: ((clientY - rect.top) / rect.height) * CANVAS_H,
      scaleX: CANVAS_W / rect.width,
      scaleY: CANVAS_H / rect.height,
    };
  };

  const moveCut = (clientX, clientY) => {
    const canvas = photoRef.current;
    if (!canvas) return;
    const { x, y } = clientToCanvas(canvas, clientX, clientY);
    commit((prev) => {
      const { cx, cy } = clampCenter(prev, x, y);
      return cx === prev.cx && cy === prev.cy ? prev : { ...prev, cx, cy };
    });
  };

  /*
   * A finger on a canvas is ambiguous: it can mean "move this" or "scroll the
   * page". `touch-action: pan-y` leaves vertical swipes to the browser, and a
   * touch gesture stays undecided until it has travelled far enough sideways
   * to count as a drag. Mouse and pen claim the gesture immediately, as before.
   */
  const startDrag = (event, drag, { claim = false } = {}) => {
    const touch = event.pointerType === "touch";
    dragRef.current = { ...drag, touch, intent: touch && !claim ? "pending" : "drag" };
    return touch;
  };

  const resolveIntent = (event) => {
    const drag = dragRef.current;
    if (!drag) return "scroll";
    if (drag.intent === "pending") {
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (Math.hypot(dx, dy) < TOUCH_SLOP) return "pending";
      drag.intent = Math.abs(dx) > Math.abs(dy) ? "drag" : "scroll";
      if (drag.intent === "drag") {
        setDragging(true);
      } else {
        /* the browser owns this swipe: drop the gesture so nothing moves */
        dragRef.current = null;
        setDragging(false);
      }
    }
    return drag.intent;
  };

  /* ---------------------------------------------------------------- pinch -- */

  const pinchStart = () => {
    const points = [...pointersRef.current.values()];
    if (points.length < 2) return;
    const [a, b] = points;
    const state = stampRefState.current;
    pinchRef.current = {
      dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      angle: Math.atan2(b.y - a.y, b.x - a.x),
      zoom: state.frame.zoom,
      rotate: state.frame.rotate,
    };
    dragRef.current = null;
    setDragging(false);
    setPinching(true);
  };

  const pinchMove = () => {
    const pinch = pinchRef.current;
    if (!pinch) return false;
    const points = [...pointersRef.current.values()];
    if (points.length < 2) return true;
    const [a, b] = points;
    const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    const turned = ((Math.atan2(b.y - a.y, b.x - a.x) - pinch.angle) * 180) / Math.PI;
    const zoom = Math.min(3, Math.max(1, pinch.zoom * (dist / pinch.dist)));
    const rotate = Math.min(15, Math.max(-15, pinch.rotate + turned));
    commit(
      (prev) => ({
        ...prev,
        frame: {
          ...prev.frame,
          zoom: Math.round(zoom * 1000) / 1000,
          rotate: Math.round(rotate * 10) / 10,
        },
      }),
      { coalesce: true },
    );
    return true;
  };

  /* ---------------------------------------------------------------- photo -- */

  const onPhotoPointerDown = (event) => {
    if (event.button > 0) return;
    if (event.pointerType === "touch") {
      pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointersRef.current.size >= 2) {
        pinchStart();
        return;
      }
    }
    if (pinchRef.current) return;
    const touch = startDrag(event, {
      mode: "cut",
      startX: event.clientX,
      startY: event.clientY,
    });
    if (touch) return;
    pointerCapture(event);
    setDragging(true);
    moveCut(event.clientX, event.clientY);
  };

  const onPhotoPointerMove = (event) => {
    if (event.pointerType === "touch" && pointersRef.current.has(event.pointerId)) {
      pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    }
    if (pinchMove()) return;
    if (dragRef.current?.mode !== "cut") return;
    if (resolveIntent(event) !== "drag") return;
    moveCut(event.clientX, event.clientY);
  };

  const pointerCapture = (event) => {
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* pointer capture is best-effort */
    }
  };

  const endPointer = (event) => {
    pointersRef.current.delete(event.pointerId);
    if (pinchRef.current && pointersRef.current.size < 2) {
      pinchRef.current = null;
      setPinching(false);
    }
    dragRef.current = null;
    setDragging(false);
  };

  /* ------------------------------------------------------------- postmark -- */

  const hitPostmark = (clientX, clientY) => {
    const canvas = stampRef.current;
    if (!canvas) return null;
    const { x, y } = clientToCanvas(canvas, clientX, clientY);
    const rad = (-stamp.rotation * Math.PI) / 180;
    const cx = CANVAS_W / 2;
    const cy = CANVAS_H / 2;
    const dx = x - cx;
    const dy = y - cy;

    /* undo the stamp rotation so hit-testing happens in unrotated canvas space */
    const px = cx + dx * Math.cos(rad) - dy * Math.sin(rad);
    const py = cy + dx * Math.sin(rad) + dy * Math.cos(rad);

    for (let i = stamp.postmarks.length - 1; i >= 0; i--) {
      const pm = stamp.postmarks[i];
      const layout = postmarkLayout(pm);
      if (Math.hypot(px - layout.cx, py - layout.cy) <= layout.r * 1.16) return pm;
    }
    return null;
  };

  const onStampPointerDown = (event) => {
    if (event.button > 0) return;
    const pm = hitPostmark(event.clientX, event.clientY);
    if (!pm) {
      setSelectedPostmark(null);
      return;
    }
    setSelectedPostmark(pm.id);
    /* a finger that lands on a postmark means business: claim it in every direction */
    const touch = startDrag(
      event,
      {
        mode: "postmark",
        id: pm.id,
        startX: event.clientX,
        startY: event.clientY,
        clientX: event.clientX,
        clientY: event.clientY,
        x: pm.x,
        y: pm.y,
      },
      { claim: true },
    );
    if (!touch) pointerCapture(event);
  };

  const onStampPointerMove = (event) => {
    const drag = dragRef.current;
    if (drag?.mode !== "postmark") return;
    if (resolveIntent(event) !== "drag") return;
    const canvas = stampRef.current;
    if (!canvas) return;

    const { scaleX, scaleY } = clientToCanvas(canvas, event.clientX, event.clientY);
    const dx = (event.clientX - drag.clientX) * scaleX;
    const dy = (event.clientY - drag.clientY) * scaleY;

    /* screen delta -> unrotated canvas space */
    const rad = (-stamp.rotation * Math.PI) / 180;
    const rx = dx * Math.cos(rad) - dy * Math.sin(rad);
    const ry = dx * Math.sin(rad) + dy * Math.cos(rad);

    updatePostmark(
      drag.id,
      {
        x: clampUnit(drag.x + rx / CANVAS_W),
        y: clampUnit(drag.y + ry / CANVAS_H),
      },
      { coalesce: true },
    );
  };

  const addPostmark = () => {
    const pm = { ...POSTMARK_DEFAULTS, id: makeId() };
    commit((prev) => ({ ...prev, postmarks: [...prev.postmarks, pm] }));
    setSelectedPostmark(pm.id);
  };

  const updatePostmark = (id, patch, opts) => {
    commit(
      (prev) => ({
        ...prev,
        postmarks: prev.postmarks.map((pm) => (pm.id === id ? { ...pm, ...patch } : pm)),
      }),
      opts,
    );
  };

  const duplicatePostmark = (pm) => {
    const copy = {
      ...pm,
      id: makeId(),
      x: clampUnit((pm.x ?? 0.5) + 0.05),
      y: clampUnit((pm.y ?? 0.5) + 0.04),
    };
    commit((prev) => ({ ...prev, postmarks: [...prev.postmarks, copy] }));
    setSelectedPostmark(copy.id);
  };

  const removePostmark = (id) => {
    commit((prev) => ({ ...prev, postmarks: prev.postmarks.filter((pm) => pm.id !== id) }));
    if (selectedPostmark === id) setSelectedPostmark(null);
  };

  /* --------------------------------------------------------------- layout -- */

  const nudgeCut = (event) => {
    const step = event.shiftKey ? 0.02 : 0.005;
    const delta = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    }[event.key];
    if (!delta) return;
    event.preventDefault();
    commit(
      (prev) => ({
        ...prev,
        cx: clampUnit(prev.cx + delta[0]),
        cy: clampUnit(prev.cy + delta[1]),
      }),
      { coalesce: true },
    );
  };

  const nudgePostmark = (event) => {
    if (!selectedPostmark) return;
    const step = event.shiftKey ? 0.02 : 0.006;
    const delta = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    }[event.key];
    if (!delta) return;
    event.preventDefault();
    const pm = stamp.postmarks.find((item) => item.id === selectedPostmark);
    if (!pm) return;
    updatePostmark(
      pm.id,
      { x: clampUnit(pm.x + delta[0]), y: clampUnit(pm.y + delta[1]) },
      { coalesce: true },
    );
  };

  /* --------------------------------------------------------------- export -- */

  const baseName = () => {
    if (!image.name || image.name === SAMPLE_NOTE) return "stamp";
    return image.name.replace(/\.[^.]+$/, "") || "stamp";
  };

  /*
   * PNGs go out as a Blob with an object URL: toDataURL would build a base64
   * string the size of the image, which a 600 dpi export can push past what a
   * phone will hold in memory.
   */
  const saveCanvas = (canvas, filename) =>
    new Promise((resolve) => {
      if (!canvas) {
        resolve(false);
        return;
      }
      canvas.toBlob((blob) => {
        if (!blob) {
          showToast("That PNG couldn’t be encoded — try a smaller size.", true);
          resolve(false);
          return;
        }
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.download = filename;
        link.href = url;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 20000);
        resolve(true);
      }, "image/png");
    });

  const trimBounds = pieceBounds(stamp, { includePostmarks: true });
  const sheetPlanNow = sheetPlan({
    page: sheetOpts.page,
    mm: sheetOpts.mm,
    aspect: trimBounds.h / Math.max(1, trimBounds.w),
  });
  const frameBounds = exportOpts.trim ? trimBounds : { w: CANVAS_W, h: CANVAS_H };
  const printPx = ((exportOpts.mm / 25.4) * exportOpts.dpi) / 1;
  const wantedScale = exportOpts.print
    ? printPx / Math.max(1, frameBounds.w)
    : exportOpts.scale;
  const exportScale = Math.min(wantedScale, MAX_EXPORT_PX / Math.max(frameBounds.w, frameBounds.h));
  const exportSides = {
    w: Math.max(1, Math.round(frameBounds.w * exportScale)),
    h: Math.max(1, Math.round(frameBounds.h * exportScale)),
  };
  const printHeightMm = (exportOpts.mm * frameBounds.h) / Math.max(1, frameBounds.w);
  const printCapped = exportOpts.print && wantedScale > exportScale + 0.001;

  const buildCanvas = (kind) =>
    renderExportCanvas({
      state: stamp,
      image: image.el,
      kind,
      trim: exportOpts.trim,
      scale: exportScale,
    });

  const downloadStamp = async () => {
    const saved = await saveCanvas(buildCanvas("stamp"), `${baseName()}-stamp.png`);
    if (saved) showToast(`Saved ${exportSides.w} × ${exportSides.h} px PNG.`);
  };

  const downloadPhoto = async () => {
    const saved = await saveCanvas(buildCanvas("photo"), `${baseName()}-cutout.png`);
    if (saved) showToast("Saved the photo cutout PNG.");
  };

  const downloadBoth = async () => {
    const stampSaved = await saveCanvas(buildCanvas("stamp"), `${baseName()}-stamp.png`);
    /* a beat between the two files keeps browsers from dropping the second */
    await new Promise((resolve) => window.setTimeout(resolve, 400));
    const photoSaved = await saveCanvas(buildCanvas("photo"), `${baseName()}-cutout.png`);
    const both = stampSaved && photoSaved;
    showToast(
      both
        ? "Saved the stamp, then the cutout."
        : "One of the two files couldn’t be saved — try each download separately.",
      !both,
    );
  };

  const downloadSheet = async () => {
    const { canvas, plan } = renderSheet({
      state: stamp,
      image: image.el,
      page: sheetOpts.page,
      mm: sheetOpts.mm,
    });
    const saved = await saveCanvas(canvas, `${baseName()}-sheet-${plan.page}.png`);
    if (saved) {
      showToast(
        `Saved ${plan.label} sheet — ${plan.cols} × ${plan.rows} tiles at ${plan.tileMm} mm, ${plan.dpi} dpi.`,
      );
    }
  };

  const copyStamp = async () => {
    try {
      if (!navigator.clipboard?.write || typeof window.ClipboardItem === "undefined") {
        throw new Error("unsupported");
      }
      const blob = await new Promise((resolve) => buildCanvas("stamp").toBlob(resolve, "image/png"));
      if (!blob) throw new Error("empty");
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      showToast("Stamp copied — paste it anywhere.");
    } catch {
      showToast("This browser won’t copy images to the clipboard — use Download instead.", true);
    }
  };

  /* -------------------------------------------------------------- presets -- */

  const savePreset = () => {
    const name = presetName.trim() || `Look ${presets.length + 1}`;
    const next = [
      ...presets.filter((preset) => preset.name !== name),
      { id: makeId(), name, stamp },
    ];
    setPresets(next);
    savePresets(next);
    setPresetName("");
  };

  const loadPreset = (preset) => commit(() => hydrate(preset.stamp));

  const deletePreset = (id) => {
    const next = presets.filter((preset) => preset.id !== id);
    setPresets(next);
    savePresets(next);
  };

  const shareLook = async () => {
    const url = `${window.location.origin}${window.location.pathname}#look=${encodeLook(stamp)}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast("Share link copied to the clipboard.");
    } catch {
      /* no clipboard access: put the link in the bar, but only until the next edit */
      try {
        window.history.replaceState(null, "", url);
      } catch {
        /* replaceState can be blocked in odd embeddings */
      }
      showToast("Link is in the address bar — copy it while it's there (it clears on your next edit).");
    }
  };

  /* ------------------------------------------------------------------ ui -- */

  const dropHandlers = {
    onDragOver: (event) => {
      event.preventDefault();
      setDragActive(true);
    },
    onDragLeave: () => setDragActive(false),
    onDrop: (event) => {
      event.preventDefault();
      setDragActive(false);
      loadFile(event.dataTransfer.files[0]);
    },
  };

  const activePostmark = stamp.postmarks.find((pm) => pm.id === selectedPostmark) || null;
  const frame = stamp.frame || DEFAULT_FRAME;
  const touchHint = "On touch: drag sideways (or from a postmark) to move, swipe to scroll, pinch the photo to zoom.";
  const closeSheet = () => setSheetOpen(false);

  return (
    <main className="app">
      <header>
        <div className="title-wrap">
          <h1>Stamp Cutter Studio</h1>
          <p>
            Interactive postage generator — drag, rotate and scale cutouts, cancel them with a
            postmark, then export trimmed PNGs, a print-ready file or a printable sheet.
          </p>
        </div>
        <div className="head-actions">
          <button
            type="button"
            className="theme-toggle"
            aria-pressed={theme === "paper"}
            title="Switch between the studio and the paper theme"
            onClick={() => setTheme(theme === "paper" ? "dark" : "paper")}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              {theme === "paper" ? (
                <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
              ) : (
                <>
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
                </>
              )}
            </svg>
            {theme === "paper" ? "Studio" : "Paper"}
          </button>
          <div className="tagline">
            <span>✦ Live Canvas Preview</span>
          </div>
        </div>
      </header>

      <div className="stage">
        <figure>
          <div className="canvas-frame">
            <canvas
              ref={stampRef}
              width={CANVAS_W}
              height={CANVAS_H}
              tabIndex={0}
              aria-label="Stamp preview. Select a postmark in the panel, then drag it here or use the arrow keys to move it."
              className={canvasClass(stamp.bg === "clear" && "chk", dragActive && "over")}
              onPointerDown={onStampPointerDown}
              onPointerMove={onStampPointerMove}
              onPointerUp={endPointer}
              onPointerCancel={endPointer}
              onKeyDown={nudgePostmark}
              {...dropHandlers}
            />
          </div>
          <figcaption>Isolated Stamp</figcaption>
        </figure>

        <figure>
          <div className="canvas-frame">
            <canvas
              ref={photoRef}
              width={CANVAS_W}
              height={CANVAS_H}
              tabIndex={0}
              aria-label="Photo with cutout preview. Drag to move the cut window, pinch to zoom and straighten, or use the arrow keys."
              className={canvasClass(dragActive && "over")}
              style={{ cursor: pinching ? "zoom-in" : dragging ? "grabbing" : "grab" }}
              onPointerDown={onPhotoPointerDown}
              onPointerMove={onPhotoPointerMove}
              onPointerUp={endPointer}
              onPointerCancel={endPointer}
              onKeyDown={nudgeCut}
              {...dropHandlers}
            />
          </div>
          <figcaption>Photo with Stamp Hole</figcaption>
        </figure>
      </div>

      <button
        type="button"
        className={canvasClass("scrim", sheetOpen && "on")}
        aria-label="Close controls"
        onClick={closeSheet}
      />

      <section className={canvasClass("panel", sheetOpen && "open")} aria-label="Controls">
        <div className="sheet-head">
          <span>Controls</span>
          <button type="button" aria-label="Close controls" onClick={closeSheet}>
            ×
          </button>
        </div>

        <Group
          id="photo"
          title="Photo"
          open={openGroups.photo}
          onToggle={() => toggleGroup("photo")}
        >
          <input
            ref={fileRef}
            id="file"
            type="file"
            accept="image/*"
            hidden
            onChange={onFileChange}
          />
          <button className="btn" type="button" onClick={() => fileRef.current?.click()}>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            Upload Custom Photo
          </button>
          <p className="note" title={image.name}>
            {image.name}
          </p>
        </Group>

        <Group
          id="postmark"
          title="Postmark"
          meta={stamp.postmarks.length ? `${stamp.postmarks.length} placed` : "none"}
          open={openGroups.postmark}
          onToggle={() => toggleGroup("postmark")}
        >
          <button className="btn ghost" type="button" onClick={addPostmark}>
            + Add Postmark
          </button>

          {stamp.postmarks.length > 0 && (
            <div className="pm-list">
              {stamp.postmarks.map((pm, index) => (
                <div className="pm-item" key={pm.id} aria-pressed={pm.id === selectedPostmark}>
                  <span className="dot" style={{ background: pm.color }} />
                  <button
                    type="button"
                    className="pm-name"
                    onClick={() => setSelectedPostmark(pm.id)}
                  >
                    {pm.top?.trim() || pm.line1?.trim() || `Postmark ${index + 1}`}
                  </button>
                  <button
                    type="button"
                    className="pm-del"
                    aria-label={`Remove postmark ${index + 1}`}
                    onClick={() => removePostmark(pm.id)}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          {activePostmark && (
            <>
              <div className="field-grid">
                <input
                  className="text-input"
                  aria-label="Postmark top arc text"
                  placeholder="Arc top text"
                  value={activePostmark.top}
                  onChange={(event) =>
                    updatePostmark(activePostmark.id, { top: event.target.value }, { coalesce: true })
                  }
                />
                <input
                  className="text-input"
                  aria-label="Postmark bottom arc text"
                  placeholder="Arc bottom text"
                  value={activePostmark.bottom}
                  onChange={(event) =>
                    updatePostmark(
                      activePostmark.id,
                      { bottom: event.target.value },
                      { coalesce: true },
                    )
                  }
                />
                <input
                  className="text-input"
                  aria-label="Postmark centre line one"
                  placeholder="Centre line 1"
                  value={activePostmark.line1}
                  onChange={(event) =>
                    updatePostmark(
                      activePostmark.id,
                      { line1: event.target.value },
                      { coalesce: true },
                    )
                  }
                />
                <input
                  className="text-input"
                  aria-label="Postmark centre line two"
                  placeholder="Centre line 2"
                  value={activePostmark.line2}
                  onChange={(event) =>
                    updatePostmark(
                      activePostmark.id,
                      { line2: event.target.value },
                      { coalesce: true },
                    )
                  }
                />
              </div>

              <div className="sw" role="group" aria-label="Postmark ink colour">
                {POSTMARK_INKS.map((ink) => (
                  <button
                    key={ink}
                    type="button"
                    aria-label={`Ink ${ink}`}
                    title={`Ink ${ink}`}
                    aria-pressed={activePostmark.color === ink}
                    style={{ background: ink }}
                    onClick={() => updatePostmark(activePostmark.id, { color: ink })}
                  />
                ))}
                <input
                  type="color"
                  className="ink-picker"
                  aria-label="Custom ink colour"
                  title="Custom ink colour"
                  value={activePostmark.color}
                  onChange={(event) =>
                    updatePostmark(
                      activePostmark.id,
                      { color: event.target.value },
                      { coalesce: true },
                    )
                  }
                />
              </div>

              <div className="row">
                <button
                  className="btn ghost mini"
                  type="button"
                  aria-pressed={!!activePostmark.bars}
                  onClick={() =>
                    updatePostmark(activePostmark.id, { bars: !activePostmark.bars })
                  }
                >
                  Killer Bars
                </button>
                <button
                  className="btn ghost mini"
                  type="button"
                  onClick={() => duplicatePostmark(activePostmark)}
                >
                  Duplicate
                </button>
              </div>

              <label className="lab" htmlFor="pmOpacity">
                Ink Opacity: <span>{Math.round(activePostmark.opacity * 100)}%</span>
              </label>
              <input
                id="pmOpacity"
                type="range"
                min="10"
                max="100"
                value={Math.round(activePostmark.opacity * 100)}
                aria-valuetext={`${Math.round(activePostmark.opacity * 100)} percent`}
                onChange={(event) =>
                  updatePostmark(
                    activePostmark.id,
                    { opacity: Number(event.target.value) / 100 },
                    { coalesce: true },
                  )
                }
              />

              <label className="lab" htmlFor="pmScale">
                Mark Size: <span>{activePostmark.scale.toFixed(2)}×</span>
              </label>
              <input
                id="pmScale"
                type="range"
                min="40"
                max="220"
                value={Math.round(activePostmark.scale * 100)}
                aria-valuetext={`${activePostmark.scale.toFixed(2)} times`}
                onChange={(event) =>
                  updatePostmark(
                    activePostmark.id,
                    { scale: Number(event.target.value) / 100 },
                    { coalesce: true },
                  )
                }
              />

              <label className="lab" htmlFor="pmRotation">
                Mark Rotation: <span>{activePostmark.rotation}°</span>
              </label>
              <input
                id="pmRotation"
                type="range"
                min="-180"
                max="180"
                value={activePostmark.rotation}
                aria-valuetext={`${activePostmark.rotation} degrees`}
                onChange={(event) =>
                  updatePostmark(
                    activePostmark.id,
                    { rotation: Number(event.target.value) },
                    { coalesce: true },
                  )
                }
              />

              <p className="hint">Drag the mark on the isolated stamp to place it.</p>
            </>
          )}
        </Group>

        <Group id="stamp" title="Stamp" open={openGroups.stamp} onToggle={() => toggleGroup("stamp")}>

        <div className="grp">
          <label className="lab" htmlFor="rot">
            Stamp Rotation Angle: <span>{stamp.rotation}°</span>
          </label>
          <input
            id="rot"
            type="range"
            min="-45"
            max="45"
            value={stamp.rotation}
            aria-valuetext={`${stamp.rotation} degrees`}
            onChange={(event) =>
              commit({ rotation: Number(event.target.value) }, { coalesce: true })
            }
          />
        </div>

        <div className="grp">
          <span className="lab">Stamp Aspect</span>
          <div className="seg" role="group" aria-label="Stamp shape">
            {SHAPES.map((shape) => (
              <button
                key={shape.label}
                type="button"
                aria-pressed={stamp.shape === shape.value}
                onClick={() => commit({ shape: shape.value })}
              >
                {shape.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grp">
          <label className="lab" htmlFor="size">
            Stamp Scale: <span>{Math.round(stamp.size * 100)}%</span>
          </label>
          <input
            id="size"
            type="range"
            min="20"
            max="70"
            value={Math.round(stamp.size * 100)}
            aria-valuetext={`${Math.round(stamp.size * 100)} percent`}
            onChange={(event) =>
              commit({ size: Number(event.target.value) / 100 }, { coalesce: true })
            }
          />
        </div>

        <div className="grp">
          <label className="lab" htmlFor="perf">
            Tooth Density: <span>{stamp.perf}</span>
          </label>
          <input
            id="perf"
            type="range"
            min="3"
            max="14"
            value={stamp.perf}
            aria-valuetext={`${stamp.perf} teeth`}
            onChange={(event) => commit({ perf: Number(event.target.value) }, { coalesce: true })}
          />
        </div>

        <div className="grp">
          <label className="lab" htmlFor="px">
            Horizontal Position: <span>{Math.round(stamp.cx * 100)}%</span>
          </label>
          <input
            id="px"
            type="range"
            min="0"
            max="100"
            value={Math.round(stamp.cx * 100)}
            aria-valuetext={`${Math.round(stamp.cx * 100)} percent`}
            onChange={(event) =>
              commit({ cx: Number(event.target.value) / 100 }, { coalesce: true })
            }
          />
          <label className="lab" htmlFor="py" style={{ marginTop: "0.3rem" }}>
            Vertical Position: <span>{Math.round(stamp.cy * 100)}%</span>
          </label>
          <input
            id="py"
            type="range"
            min="0"
            max="100"
            value={Math.round(stamp.cy * 100)}
            aria-valuetext={`${Math.round(stamp.cy * 100)} percent`}
            onChange={(event) =>
              commit({ cy: Number(event.target.value) / 100 }, { coalesce: true })
            }
          />
          <p className="hint">
            Tip: drag either preview to move the cut window; arrow keys nudge it (Shift is faster).
          </p>
          <p className="hint">{touchHint}</p>
        </div>

        <div className="grp">
          <span className="lab">Photo Framing</span>
          <label className="lab" htmlFor="zoom">
            Zoom: <span>{Math.round(frame.zoom * 100)}%</span>
          </label>
          <input
            id="zoom"
            type="range"
            min="100"
            max="300"
            value={Math.round(frame.zoom * 100)}
            aria-valuetext={`${Math.round(frame.zoom * 100)} percent`}
            onChange={(event) =>
              commit(
                (prev) => ({
                  ...prev,
                  frame: { ...prev.frame, zoom: Number(event.target.value) / 100 },
                }),
                { coalesce: true },
              )
            }
          />

          <label className="lab" htmlFor="straighten">
            Straighten: <span>{frame.rotate}°</span>
          </label>
          <input
            id="straighten"
            type="range"
            min="-15"
            max="15"
            value={frame.rotate}
            aria-valuetext={`${frame.rotate} degrees`}
            onChange={(event) =>
              commit(
                (prev) => ({
                  ...prev,
                  frame: { ...prev.frame, rotate: Number(event.target.value) },
                }),
                { coalesce: true },
              )
            }
          />

          <div className="row">
            <button
              className="btn ghost mini"
              type="button"
              aria-pressed={frame.flipX}
              onClick={() =>
                commit((prev) => ({
                  ...prev,
                  frame: { ...prev.frame, flipX: !prev.frame.flipX },
                }))
              }
            >
              Flip Horizontal
            </button>
            <button
              className="btn ghost mini"
              type="button"
              onClick={() =>
                commit((prev) => ({ ...prev, frame: { ...DEFAULT_FRAME, zoom: prev.frame.zoom } }))
              }
            >
              Reset Framing
            </button>
          </div>
        </div>

        <div className="grp">
          <span className="lab">Paper Stock Tint</span>
          <div className="sw" role="group" aria-label="Paper colour">
            {PAPERS.map((paper) => (
              <button
                key={paper.value}
                type="button"
                aria-label={paper.label}
                title={paper.label}
                aria-pressed={stamp.paper === paper.value}
                style={{ background: paper.value }}
                onClick={() => commit({ paper: paper.value })}
              />
            ))}
          </div>
        </div>

        <div className="grp">
          <span className="lab">Stamp Background</span>
          <div className="seg" role="group" aria-label="Stamp image background">
            {BACKGROUNDS.map((background) => (
              <button
                key={background.value}
                type="button"
                aria-pressed={stamp.bg === background.value}
                onClick={() => commit({ bg: background.value })}
              >
                {background.label}
              </button>
            ))}
          </div>
        </div>
        </Group>

        <Group
          id="export"
          title="Export"
          open={openGroups.export}
          onToggle={() => toggleGroup("export")}
        >
          <div className="seg" role="group" aria-label="Crop">
            <button
              type="button"
              aria-pressed={exportOpts.trim}
              onClick={() => setExportOpts((opts) => ({ ...opts, trim: true }))}
            >
              Trim to stamp
            </button>
            <button
              type="button"
              aria-pressed={!exportOpts.trim}
              onClick={() => setExportOpts((opts) => ({ ...opts, trim: false }))}
            >
              Full frame
            </button>
          </div>

          <div className="seg" role="group" aria-label="Sizing">
            <button
              type="button"
              aria-pressed={!exportOpts.print}
              onClick={() => setExportOpts((opts) => ({ ...opts, print: false }))}
            >
              Pixels
            </button>
            <button
              type="button"
              aria-pressed={exportOpts.print}
              onClick={() => setExportOpts((opts) => ({ ...opts, print: true }))}
            >
              Print size
            </button>
          </div>

          {exportOpts.print ? (
            <div className="field-grid">
              <label className="field" htmlFor="mmWidth">
                <span className="lab">Width (mm)</span>
                <input
                  id="mmWidth"
                  className="text-input"
                  type="number"
                  min="10"
                  max="120"
                  step="1"
                  value={exportOpts.mm}
                  onChange={(event) => {
                    const mm = Number(event.target.value);
                    if (!Number.isFinite(mm)) return;
                    setExportOpts((opts) => ({ ...opts, mm: Math.min(120, Math.max(10, mm)) }));
                  }}
                />
              </label>
              <label className="field" htmlFor="dpi">
                <span className="lab">DPI</span>
                <select
                  id="dpi"
                  className="text-input"
                  value={exportOpts.dpi}
                  onChange={(event) =>
                    setExportOpts((opts) => ({ ...opts, dpi: Number(event.target.value) }))
                  }
                >
                  {DPIS.map((dpi) => (
                    <option key={dpi} value={dpi}>
                      {dpi}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : (
            <div className="seg" role="group" aria-label="Resolution">
              {SCALES.map((scale) => (
                <button
                  key={scale}
                  type="button"
                  aria-pressed={exportOpts.scale === scale}
                  onClick={() => setExportOpts((opts) => ({ ...opts, scale }))}
                >
                  {scale}×
                </button>
              ))}
            </div>
          )}

          <p className="hint">
            Stamp PNG: {exportSides.w} × {exportSides.h} px
            {exportOpts.trim ? " (cropped)" : ""}
            {exportOpts.print
              ? ` · ${exportOpts.mm} × ${printHeightMm.toFixed(1)} mm at ${exportOpts.dpi} dpi`
              : ""}
          </p>
          {printCapped && (
            <p className="hint warn">
              Capped at {MAX_EXPORT_PX} px — lower the width or DPI for the size you asked for.
            </p>
          )}

          <div className="row export-actions">
            <button className="btn" type="button" onClick={downloadStamp}>
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              Download Stamp
            </button>
            <button className="btn ghost mini" type="button" onClick={copyStamp}>
              Copy
            </button>
          </div>
          <button className="btn ghost" type="button" onClick={downloadPhoto}>
            Download Photo Cutout
          </button>
          <button className="btn ghost" type="button" onClick={downloadBoth}>
            Download Both
          </button>
        </Group>

        <Group
          id="sheet"
          title="Print Sheet"
          meta={`${sheetPlanNow.count} tiles`}
          open={openGroups.sheet}
          onToggle={() => toggleGroup("sheet")}
        >
          <div className="seg" role="group" aria-label="Sheet page size">
            <button
              type="button"
              aria-pressed={sheetOpts.page === "a4"}
              onClick={() => setSheetOpts((opts) => ({ ...opts, page: "a4" }))}
            >
              A4
            </button>
            <button
              type="button"
              aria-pressed={sheetOpts.page === "letter"}
              onClick={() => setSheetOpts((opts) => ({ ...opts, page: "letter" }))}
            >
              Letter
            </button>
          </div>

          <label className="lab" htmlFor="sheetMm">
            Tile Width: <span>{sheetPlanNow.tileMm} mm</span>
          </label>
          <input
            id="sheetMm"
            type="range"
            min="20"
            max="90"
            step="1"
            value={sheetOpts.mm}
            aria-valuetext={`${sheetPlanNow.tileMm} millimetres`}
            onChange={(event) =>
              setSheetOpts((opts) => ({ ...opts, mm: Number(event.target.value) }))
            }
          />

          <p className="hint">
            {sheetPlanNow.label} · 300 dpi · {sheetPlanNow.cols} × {sheetPlanNow.rows} ={" "}
            {sheetPlanNow.count} tiles · {sheetPlanNow.tileMm} × {sheetPlanNow.tileMmH} mm · cut
            marks
          </p>
          {sheetPlanNow.clamped && (
            <p className="hint warn">
              Tiles shrink to {sheetPlanNow.tileMm} mm so the grid fits the page.
            </p>
          )}

          <button className="btn ghost" type="button" onClick={downloadSheet}>
            Download Print Sheet
          </button>
        </Group>

        <Group
          id="presets"
          title="Presets & History"
          open={openGroups.presets}
          onToggle={() => toggleGroup("presets")}
        >
          <div className="row">
            <input
              className="text-input"
              aria-label="Preset name"
              placeholder="Preset name"
              value={presetName}
              onChange={(event) => setPresetName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") savePreset();
              }}
            />
            <button className="btn mini" type="button" onClick={savePreset}>
              Save
            </button>
          </div>

          {presets.length > 0 ? (
            <div className="preset-list">
              {presets.map((preset) => (
                <span className="preset-chip" key={preset.id}>
                  <button type="button" className="pm-name" onClick={() => loadPreset(preset)}>
                    {preset.name}
                  </button>
                  <button
                    type="button"
                    className="pm-del"
                    aria-label={`Delete preset ${preset.name}`}
                    onClick={() => deletePreset(preset.id)}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="hint">Saved looks appear here and survive a refresh.</p>
          )}

          <div className="row">
            <button
              className="btn ghost mini"
              type="button"
              onClick={undo}
              disabled={undoCount === 0}
            >
              Undo
            </button>
            <button
              className="btn ghost mini"
              type="button"
              onClick={redo}
              disabled={redoCount === 0}
            >
              Redo
            </button>
            <button className="btn ghost mini" type="button" onClick={resetAll}>
              Reset All
            </button>
          </div>

          <button className="btn ghost mini" type="button" onClick={shareLook}>
            Copy Share Link
          </button>
          <p className="hint">
            The link carries this look once; after it loads, changes are saved to your own
            browser.
          </p>
        </Group>
      </section>

      <div className="dock" role="toolbar" aria-label="Quick actions">
        <button type="button" onClick={() => fileRef.current?.click()}>
          Photo
        </button>
        <button type="button" onClick={addPostmark}>
          + Mark
        </button>
        <button type="button" onClick={undo} disabled={undoCount === 0}>
          Undo
        </button>
        <button type="button" className="primary" onClick={downloadStamp}>
          Save
        </button>
        <button type="button" onClick={() => setSheetOpen(true)}>
          Controls
        </button>
      </div>

      {toast && (
        <div className={canvasClass("toast", toast.bad && "bad")} role="status">
          {toast.text}
        </div>
      )}
    </main>
  );
}
