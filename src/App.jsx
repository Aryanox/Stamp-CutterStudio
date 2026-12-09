import { useCallback, useEffect, useRef, useState } from "react";
import SpaceBackground from "./components/SpaceBackground.jsx";
import ColorPicker from "./components/ColorPicker.jsx";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "./components/Sheet.jsx";
import {
  DEFAULT_EDGE,
  DEFAULT_FRAME,
  DEFAULT_LABEL,
  DEFAULT_PAPER_COLOR,
  DEFAULT_RATIO,
  DEFAULT_STATE,
  DEFAULT_TONE,
  MAX_RATIO,
  MAX_TEETH,
  MIN_RATIO,
  MIN_TEETH,
  borderPercentFromMargin,
  marginFromBorderPercent,
  contrastingInk,
  PRINT_DPI,
  POSTMARK_DEFAULTS,
  clampUnit,
  createSampleImage,
  cutHandles,
  frameSize,
  geometry,
  hitsPiece,
  paintLayoutThumbnail,
  pairLayout,
  pieceBounds,
  postmarkLayout,
  renderExportCanvas,
  renderSheet,
  renderStamp,
  stampCanvasSize,
} from "./lib/stamp.js";
import { decodeLook, encodeLook, sanitizeLook } from "./lib/look.js";
import { loadPhoto, savePhoto } from "./lib/photoStore.js";
import {
  loadPresets,
  loadSession,
  loadTheme,
  savePresets,
  saveSession,
  saveTheme,
} from "./lib/storage.js";
import { describeChange, jumpStep, recordStep, redoStep, undoStep } from "./lib/history.js";

const PAPERS = [
  { label: "Midnight Violet", value: DEFAULT_PAPER_COLOR },
  { label: "Cream", value: "#efe9dd" },
  { label: "Pure White", value: "#f8f6f1" },
  { label: "Bright White", value: "#ffffff" },
  { label: "Vintage Kraft", value: "#cdb592" },
  { label: "Charcoal", value: "#222725" },
];

const BACKGROUNDS = [
  { label: "Paper Stock", value: "paper" },
  { label: "Transparent", value: "clear" },
];

/*
 * Outline colours for the framed edge glow. "auto" is drawn from the paper at
 * render time, so the swatch previews it with the current paper and its
 * contrasting ink instead of a fixed colour.
 */
const OUTLINE_SWATCHES = [
  { label: "Auto, contrasts with the paper", value: "auto" },
  { label: "Ink", value: "#1f2933" },
  { label: "White", value: "#ffffff" },
];

const POSTMARK_INKS = ["#1f2933", "#111111", "#8c2f2f", "#31543f"];

/*
 * The four layouts, in the order the picker shows them. `short` is the chip
 * caption; `label` becomes the accessible name, e.g. "Layout: Framed stamp".
 */
const LAYOUT_OPTIONS = [
  { id: "cut", label: "Cut from photo", short: "Cut" },
  { id: "framed", label: "Framed stamp", short: "Framed" },
  { id: "polaroid", label: "Polaroid", short: "Polaroid" },
  { id: "postcard", label: "Postcard", short: "Postcard" },
];

/* the classic white stock a card layout starts on */
const CARD_PAPER = "#f8f6f1";

const PREVIEW_LABELS = {
  cut: "Isolated stamp",
  framed: "Framed stamp",
  polaroid: "Polaroid print",
  postcard: "Postcard",
};

const SCALES = [1, 2, 3];
const DPIS = [150, 300, 600];

/* the frame shapes a photo can be cropped to; 16:9 matches a phone video still */
const FRAME_RATIOS = [
  { label: "4:5", value: DEFAULT_RATIO },
  { label: "1:1", value: 1 },
  { label: "16:9", value: 16 / 9 },
  { label: "9:16", value: 9 / 16 },
];

/* a photo's own shape, clamped to what the renderer accepts */
const shotRatio = (el) => {
  const w = el?.naturalWidth || el?.width || 0;
  const h = el?.naturalHeight || el?.height || 0;
  if (!w || !h) return null;
  return +Math.min(MAX_RATIO, Math.max(MIN_RATIO, w / h)).toFixed(4);
};

/* the trim ratios real stamps are cut to */
const RATIOS = [
  { label: "Free", value: null },
  { label: "1:1", value: 1 },
  { label: "4:3", value: 4 / 3 },
  { label: "5:4", value: 1.25 },
  { label: "3:2", value: 1.5 },
];

/*
 * Every frame redraws the photo, so a 48 MP phone shot is pure cost for a
 * 1080 px preview: it is decoded once and kept at this long edge instead.
 */
const MAX_PHOTO_PX = 2000;

/* how close, in canvas pixels, a pointer has to be to a corner grip */
const HANDLE_HIT = 34;

const SAMPLE_NOTE = "Sample photo — drag to adjust";

/* travel (px) a finger needs before we call it a drag rather than a scroll */
const TOUCH_SLOP = 8;

/* browsers refuse canvases much beyond this on either axis */
const MAX_EXPORT_PX = 8192;

const EXPORT_DEFAULTS = {
  trim: true,
  scale: 2,
  print: false,
  mm: 40,
  dpi: 300,
  /* the pair ships at a shareable size unless the full resolution is asked for */
  pairSize: "share",
  pairGap: 0,
  pierce: false,
};
const SHEET_DEFAULTS = { layout: "2x3", gapMm: 6, cutMarks: false };

const makeId = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `id-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;

const dateStamp = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

const canvasClass = (...extra) => extra.filter(Boolean).join(" ") || undefined;

function canvasBlob(source, type = "image/jpeg", quality = 0.92) {
  return new Promise((resolve) => {
    if (!source?.toBlob) {
      resolve(null);
      return;
    }
    source.toBlob((blob) => resolve(blob), type, quality);
  });
}

/*
 * Decode once, and downscale anything bigger than the preview can use. The
 * downscaled copy is what gets stored, so a reload never re-reads a 12 MB file.
 */
async function preparePhoto(file) {
  if (typeof createImageBitmap !== "function") return null;

  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return null;
  }

  const long = Math.max(bitmap.width || 0, bitmap.height || 0);
  if (!long) return null;
  const sourceWidth = bitmap.width;
  const sourceHeight = bitmap.height;
  if (long <= MAX_PHOTO_PX) {
    return { el: bitmap, blob: file, file, sourceWidth, sourceHeight, downscaled: false };
  }

  const fit = MAX_PHOTO_PX / long;
  const w = Math.max(1, Math.round(bitmap.width * fit));
  const h = Math.max(1, Math.round(bitmap.height * fit));

  /* ask the decoder to resize: cheaper than decoding full size and sampling */
  try {
    const small = await createImageBitmap(file, {
      resizeWidth: w,
      resizeHeight: h,
      resizeQuality: "high",
    });
    const copy = document.createElement("canvas");
    copy.width = small.width;
    copy.height = small.height;
    copy.getContext("2d").drawImage(small, 0, 0);
    const blob = await canvasBlob(copy);
    bitmap.close?.();
    return { el: small, blob: blob || file, file, sourceWidth, sourceHeight, downscaled: true };
  } catch {
    /* resize options are newer than the API itself: fall through to a canvas */
  }

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();
  const blob = await canvasBlob(canvas);
  return { el: canvas, blob: blob || file, file, sourceWidth, sourceHeight, downscaled: true };
}

/* one close glyph for the sheet, the postmark rows and the presets */
function CloseIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

/* a collapsible chapter of the controls panel */
function Group({ id, title, meta, open, onToggle, children }) {
  return (
    <section className="acc" data-open={open ? "true" : "false"}>
      <h3 className="acc-heading">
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
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
      </h3>
      <div className="acc-body" id={`group-${id}`} hidden={!open}>
        {children}
      </div>
    </section>
  );
}

/*
 * A layout chip miniature, painted by the layout itself so it cannot drift from
 * the canvas. `version` carries only the look fields that change the drawing:
 * repainting four small canvases on every drag frame would be wasted work.
 */
function LayoutThumb({ layout, state, version }) {
  const ref = useRef(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    paintLayoutThumbnail(ref.current, { layout, state: stateRef.current });
  }, [layout, version]);

  return <canvas ref={ref} width={56} height={56} aria-hidden="true" />;
}

/* --------------------------------------------------------------- looks ----- */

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

/*
 * sanitizeLook rebuilds the state from a fixed shape and clamps every number, so
 * a shared link or an imported preset cannot place the cut window off-canvas.
 * Postmarks still need an id before they can be selected and edited.
 */
function hydrate(saved) {
  const look = sanitizeLook(saved);
  return {
    ...look,
    postmarks: look.postmarks.map((pm) => (pm.id ? pm : { ...pm, id: makeId() })),
  };
}

export default function App({ onOpenShortcuts, shortcutsOpen }) {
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
    sourceWidth: 1200,
    sourceHeight: 1500,
    /* the untouched upload, kept for high-resolution exports */
    file: null,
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
  const [ratio, setRatio] = useState(() => boot.current.session?.ratio ?? null);
  const [photoReady, setPhotoReady] = useState(false);
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetPreparing, setSheetPreparing] = useState(false);
  /* on phones the cut layout shows one preview at a time: the stamp or the hole */
  const [cutView, setCutView] = useState("stamp");
  const [theme, setTheme] = useState(() => loadTheme());
  const [openGroups, setOpenGroups] = useState({
    photo: true,
    tone: true,
    postmark: true,
    label: true,
    stamp: false,
    export: true,
    presets: false,
  });
  const [toast, setToast] = useState(null);
  const [nudgeNote, setNudgeNote] = useState("");

  const photoRef = useRef(null);
  const stampRef = useRef(null);
  const fileRef = useRef(null);
  const printSheetButtonRef = useRef(null);
  const sheetBusyRef = useRef(false);
  const keyboardActionsRef = useRef(null);
  const dragRef = useRef(null);
  const stampRefState = useRef(stamp);
  const ratioRef = useRef(ratio);
  const presetFileRef = useRef(null);
  const exportImageRef = useRef({ file: null, el: null });

  const releaseExportImage = useCallback(() => {
    const cache = exportImageRef.current;
    if (cache.el && typeof cache.el.close === "function") cache.el.close();
    exportImageRef.current = { file: null, el: null };
  }, []);
  const historyRef = useRef([]);
  const redoRef = useRef([]);
  const lastChangeRef = useRef(0);
  const pointersRef = useRef(new Map());
  const pinchRef = useRef(null);
  const ctxRef = useRef({ photo: null, stamp: null });
  const drawKeysRef = useRef({ photo: "", stamp: "" });
  const lastPostmarksRef = useRef(null);
  const imageElRef = useRef(image.el);
  const exportTimerRef = useRef(0);
  const pierceRef = useRef(exportOpts.pierce);
  const rafRef = useRef(0);
  const toastTimer = useRef(0);
  const imageIdsRef = useRef({ map: new WeakMap(), next: 1 });
  const imageNameRef = useRef(image.name);

  stampRefState.current = stamp;
  ratioRef.current = ratio;
  imageNameRef.current = image.name;
  pierceRef.current = exportOpts.pierce;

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

  useEffect(
    () => () => {
      window.clearTimeout(toastTimer.current);
      window.clearTimeout(exportTimerRef.current);
    },
    [],
  );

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
    if (!piece) return;
    ctxRef.current = {
      photo: photo?.getContext("2d") ?? null,
      stamp: piece.getContext("2d"),
    };
  }, [stamp.layout]);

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
   * changed. Both panes show the same cut from different angles, so a step of
   * the cut reaches both of them.
   */
  const drawNow = useCallback(() => {
    const state = stampRefState.current;
    const { photo: photoCtx, stamp: stampCtx } = ctxRef.current;
    const id = imageId(image.el);
    const photoKey = [
      id,
      state.layout,
      state.margin,
      /* a new frame ratio resizes both canvases, so both must repaint */
      state.ratio,
      state.cx,
      state.cy,
      state.shape,
      state.size,
      state.perf,
      state.teeth,
      state.teethSize,
      state.rotation,
      state.paper,
      state.frame.zoom,
      state.frame.rotate,
      state.frame.flipX,
      state.tone?.brightness,
      state.tone?.contrast,
      state.tone?.saturation,
      state.edge?.color,
      state.edge?.strength,
      state.edge?.width,
      pierceRef.current ? "pierce" : "paper",
    ].join("|");
    const stampKey = [
      id,
      state.layout,
      state.margin,
      state.ratio,
      state.rotation,
      state.paper,
      state.bg,
      state.cx,
      state.cy,
      state.shape,
      state.size,
      state.perf,
      state.teeth,
      state.teethSize,
      state.frame.zoom,
      state.frame.rotate,
      state.frame.flipX,
      state.tone?.brightness,
      state.tone?.contrast,
      state.tone?.saturation,
      state.edge?.color,
      state.edge?.strength,
      state.edge?.width,
      state.label?.show,
      state.label?.country,
      state.label?.value,
      state.label?.fontSize,
      state.caption,
      selectedPostmark,
    ].join("|");

    const drawPhoto = photoKey !== drawKeysRef.current.photo;
    /* postmarks are replaced immutably, so identity beats stringifying them */
    const marksMoved = lastPostmarksRef.current !== state.postmarks;
    /*
     * The stamp pane is never skipped during a gesture: the cut position is the
     * stamp position, so the hole slides over the photo and the isolated pane
     * has to follow it frame by frame.
     */
    const drawStamp = stampKey !== drawKeysRef.current.stamp || marksMoved;

    if (!drawPhoto && !drawStamp) return;

    renderStamp({
      photoCtx: state.layout === "cut" && drawPhoto ? photoCtx : null,
      stampCtx: drawStamp ? stampCtx : null,
      state,
      image: image.el,
      selectedId: selectedPostmark,
      showHandles: true,
      pierce: pierceRef.current,
    });
    drawKeysRef.current = {
      photo: drawPhoto ? photoKey : drawKeysRef.current.photo,
      stamp: drawStamp ? stampKey : drawKeysRef.current.stamp,
    };
    if (drawStamp) lastPostmarksRef.current = state.postmarks;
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
    /* the window fill is an export option, but the preview has to show it */
  }, [stamp, drawNow, exportOpts.pierce]);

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

  /*
   * The uploaded photo comes back from IndexedDB: the look already survived a
   * reload, so restoring the framing around a placeholder was the odd part.
   */
  useEffect(() => {
    let alive = true;
    (async () => {
      const record = await loadPhoto();
      if (!alive) return;
      if (record) {
        try {
          const el =
            typeof createImageBitmap === "function"
              ? await createImageBitmap(record.blob)
              : await new Promise((resolve, reject) => {
                  const img = new Image();
                  const url = URL.createObjectURL(record.blob);
                  img.onload = () => {
                    URL.revokeObjectURL(url);
                    resolve(img);
                  };
                  img.onerror = () => {
                    URL.revokeObjectURL(url);
                    reject(new Error("decode-failed"));
                  };
                  img.src = url;
                });
          if (!alive) return;
          /*
           * Only the downscaled copy is stored, so reloads export from it. A
           * session written before frame ratios existed has no ratio to honour,
           * so its photo sets the frame shape on the way back in.
           */
          applyImage({
            el,
            name: record.name || "Restored photo",
            file: null,
            matchRatio: !boot.current.hadLook && !boot.current.session?.stamp?.ratio,
          });
        } catch {
          /* a stale record falls back to the sample rather than blocking boot */
        }
      }
      if (alive) setPhotoReady(true);
    })();
    return () => {
      alive = false;
    };
  }, []);

  /* the bundled sample photo fills in only when nothing was restored */
  useEffect(() => {
    if (!photoReady || imageNameRef.current !== SAMPLE_NOTE) return undefined;
    let alive = true;
    const img = new Image();
    img.onload = () => {
      if (alive && imageNameRef.current === SAMPLE_NOTE)
        applyImage({ el: img, name: SAMPLE_NOTE, file: null });
    };
    img.src = `${import.meta.env.BASE_URL}sample.jpg`;
    return () => {
      alive = false;
    };
  }, [photoReady]);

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
  }, [stamp.layout]);

  /* keep the current look between visits */
  useEffect(() => {
    const timer = setTimeout(
      () => saveSession({ stamp, exportOpts, sheetOpts, selectedPostmark, ratio }),
      250,
    );
    return () => clearTimeout(timer);
  }, [stamp, exportOpts, sheetOpts, selectedPostmark, ratio]);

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
    const { past, future, recorded } = recordStep({
      past: historyRef.current,
      future: redoRef.current,
      state: current,
      label: describeChange(current, next),
      coalesce,
      gap: now - lastChangeRef.current,
    });
    if (recorded) {
      historyRef.current = past;
      redoRef.current = future;
      setUndoCount(past.length);
      setRedoCount(0);
    }
    lastChangeRef.current = now;
    stampRefState.current = next;
    setStamp(next);
  }, []);

  /*
   * Replacing the photo releases the old ImageBitmap: one 2000 px preview is
   * several megabytes of decoded pixels, and a session can load a few of them.
   *
   * An upload sets the frame to the photo's own shape, so a 16:9 or 3:2 shot is
   * not forced through the default 4:5 crop. A session saved before ratios
   * existed asks for the same match on restore (`matchRatio`); otherwise the
   * restored photo keeps the ratio it was saved with. The panel can override
   * either, and the next upload matches again.
   */
  const applyImage = useCallback(
    (next) => {
      const old = imageElRef.current;
      if (old && old !== next.el && typeof old.close === "function" && !old.getContext) {
        old.close();
      }
      const photo = {
        ...next,
        sourceWidth: next.sourceWidth || next.el.naturalWidth || next.el.width,
        sourceHeight: next.sourceHeight || next.el.naturalHeight || next.el.height,
      };
      imageElRef.current = photo.el;
      releaseExportImage();
      setImage(photo);

      const shot = photo.file || photo.matchRatio ? shotRatio(photo.el) : null;
      if (!shot) return;
      if (next.file) {
        commit({ ratio: shot });
        return;
      }
      /* restoring is not an edit: match the frame without a history step */
      if (Math.abs((stampRefState.current.ratio ?? DEFAULT_RATIO) - shot) < 0.001) return;
      const matched = { ...stampRefState.current, ratio: shot };
      stampRefState.current = matched;
      setStamp(matched);
    },
    [commit],
  );

  /* every stack move comes from src/lib/history.js, so the rules have tests */
  const applyStep = useCallback((step) => {
    if (!step) return;
    historyRef.current = step.past;
    redoRef.current = step.future;
    lastChangeRef.current = Date.now();
    setUndoCount(step.past.length);
    setRedoCount(step.future.length);
    stampRefState.current = step.state;
    setStamp(step.state);
  }, []);

  const undo = useCallback(() => {
    applyStep(
      undoStep({
        past: historyRef.current,
        future: redoRef.current,
        current: stampRefState.current,
      }),
    );
  }, [applyStep]);

  const redo = useCallback(() => {
    applyStep(
      redoStep({
        past: historyRef.current,
        future: redoRef.current,
        current: stampRefState.current,
      }),
    );
  }, [applyStep]);

  const jumpTo = useCallback(
    (index) => {
      applyStep(
        jumpStep({
          past: historyRef.current,
          future: redoRef.current,
          current: stampRefState.current,
          index,
        }),
      );
    },
    [applyStep],
  );

  const setTone = (patch) =>
    commit((prev) => ({ ...prev, tone: { ...DEFAULT_TONE, ...prev.tone, ...patch } }), {
      coalesce: true,
    });

  const setLabel = (patch) =>
    commit(
      (prev) => ({
        ...prev,
        label: { ...DEFAULT_LABEL, ...prev.label, ...patch },
      }),
      { coalesce: true },
    );

  /*
   * Switching to a card layout lands on white stock, the way a real stamp
   * reads — but only while the look still carries the cut layout's default
   * paper, so a tint the user picked is never overridden.
   */
  const chooseLayout = (layout) => {
    commit((prev) => {
      if (prev.layout === layout) return prev;
      const next = { ...prev, layout };
      if (layout !== "cut" && prev.paper === DEFAULT_PAPER_COLOR) next.paper = CARD_PAPER;
      return next;
    });
  };

  const resetAll = () => {
    commit(() => DEFAULT_STATE);
    setSelectedPostmark(null);
  };

  /* ---------------------------------------------------------------- photo -- */

  const notifyUpload = useCallback(
    (text, bad = false) => {
      if (text) showToast(text, bad);
    },
    [showToast],
  );

  const loadFile = useCallback(
    (file) => {
      if (!file) return;
      if (!file.type.startsWith("image/")) {
        notifyUpload("That file isn't an image", true);
        return;
      }

      const heavy = file.size > 25 * 1024 * 1024;

      /* formats createImageBitmap refuses still have a chance through <img> */
      const fallback = () => {
        const reader = new FileReader();
        reader.onerror = () =>
          notifyUpload("That file couldn’t be read. Try uploading it again.", true);
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            applyImage({ el: img, name: file.name, file });
            savePhoto(file, file.name);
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
      };

      preparePhoto(file)
        .then((prepared) => {
          if (!prepared) {
            fallback();
            return;
          }
          applyImage({
            el: prepared.el,
            name: file.name,
            file: prepared.file,
            sourceWidth: prepared.sourceWidth,
            sourceHeight: prepared.sourceHeight,
          });
          savePhoto(prepared.blob, file.name);
          notifyUpload(
            heavy
              ? "Photo loaded and scaled down — dragging stays smooth."
              : "Photo loaded — drag the preview to frame the cutout.",
          );
        })
        .catch(fallback);
    },
    [applyImage, notifyUpload],
  );

  /*
   * A screenshot is usually already on the clipboard, so pasting it skips the
   * trip through a file. Text pastes carry no image file, which keeps the
   * preset name field and other inputs working as before.
   */
  useEffect(() => {
    const onPaste = (event) => {
      const clipboard = event.clipboardData;
      const fromFiles = Array.from(clipboard?.files || []).find((item) =>
        item.type.startsWith("image/"),
      );
      const fromItems = Array.from(clipboard?.items || [])
        .find((item) => item.kind === "file" && item.type.startsWith("image/"))
        ?.getAsFile();
      const file = fromFiles || fromItems;
      if (!file) return;
      event.preventDefault();
      loadFile(file);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [loadFile]);

  const onFileChange = (event) => {
    loadFile(event.target.files[0]);
    event.target.value = "";
  };

  const clientToCanvas = (canvas, clientX, clientY) => {
    const rect = canvas.getBoundingClientRect();
    const W = canvas.width;
    const H = canvas.height;
    return {
      x: ((clientX - rect.left) / rect.width) * W,
      y: ((clientY - rect.top) / rect.height) * H,
      scaleX: W / rect.width,
      scaleY: H / rect.height,
    };
  };

  /*
   * A drag moves the window by how far the pointer travelled, not to where the
   * pointer is: grabbing the window should not snap its centre under the finger.
   * The start point and centre are captured on pointerdown, so a coalesced
   * stream of moves cannot accumulate drift.
   */
  const moveCut = (clientX, clientY) => {
    const canvas = photoRef.current;
    const drag = dragRef.current;
    if (!canvas || drag?.mode !== "cut") return;
    const { scaleX, scaleY } = clientToCanvas(canvas, clientX, clientY);
    const g = geometry(stampRefState.current);
    const spanX = Math.max(1, g.W - g.sw - 2 * g.m);
    const spanY = Math.max(1, g.H - g.sh - 2 * g.m);
    const cx = clampUnit(drag.cx + ((clientX - drag.clientX) * scaleX) / spanX);
    const cy = clampUnit(drag.cy + ((clientY - drag.clientY) * scaleY) / spanY);
    commit((prev) => (prev.cx === cx && prev.cy === cy ? prev : { ...prev, cx, cy }), {
      coalesce: true,
    });
  };

  const hitsCut = (clientX, clientY) => {
    const canvas = photoRef.current;
    if (!canvas) return false;
    const { x, y } = clientToCanvas(canvas, clientX, clientY);
    return hitsPiece(stampRefState.current, x, y);
  };

  const hitsCutHandle = (clientX, clientY) => {
    const canvas = photoRef.current;
    if (!canvas) return false;
    const { x, y } = clientToCanvas(canvas, clientX, clientY);
    return cutHandles(stampRefState.current).some(
      (handle) => Math.hypot(handle.x - x, handle.y - y) <= HANDLE_HIT,
    );
  };

  /*
   * Corner drags resize about the middle of the cut window: the opposite corner
   * mirrors the one under the finger, and cx/cy are re-derived so the window
   * grows outwards instead of drifting under the pointer.
   */
  const resizeCut = (clientX, clientY) => {
    const canvas = photoRef.current;
    if (!canvas) return;
    const { x, y } = clientToCanvas(canvas, clientX, clientY);
    const state = stampRefState.current;
    const g = geometry(state);
    const rad = (state.rotation * Math.PI) / 180;
    const dx = x - g.hx;
    const dy = y - g.hy;
    const localX = dx * Math.cos(rad) + dy * Math.sin(rad);
    const localY = -dx * Math.sin(rad) + dy * Math.cos(rad);

    const lock = ratioRef.current;
    let sw = Math.min(g.W * 0.92, Math.max(g.W * 0.1, Math.abs(localX) * 2));
    let sh = Math.max(1, Math.abs(localY) * 2);

    if (lock) {
      sh = sw / lock;
      if (sh > g.H * 0.6) {
        sh = g.H * 0.6;
        sw = sh * lock;
      }
    } else {
      sh = Math.min(g.H * 0.6, Math.max(g.H * 0.08, sh));
    }

    const size = Math.min(0.92, Math.max(0.1, sw / g.W));
    const shape = lock || Math.min(5, Math.max(0.2, sw / sh));
    const fitted = geometry({ ...state, size, shape });
    const spanX = Math.max(1, fitted.W - fitted.sw - 2 * fitted.m);
    const spanY = Math.max(1, fitted.H - fitted.sh - 2 * fitted.m);
    const cx = clampUnit((g.hx - fitted.m - fitted.sw / 2) / spanX);
    const cy = clampUnit((g.hy - fitted.m - fitted.sh / 2) / spanY);

    commit(
      (prev) =>
        prev.size === size && prev.shape === shape && prev.cx === cx && prev.cy === cy
          ? prev
          : { ...prev, size, shape, cx, cy },
      { coalesce: true },
    );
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
    if (hitsCutHandle(event.clientX, event.clientY)) {
      const grabbed = startDrag(
        event,
        { mode: "resize", startX: event.clientX, startY: event.clientY },
        { claim: true },
      );
      if (!grabbed) {
        pointerCapture(event);
        setDragging(true);
      }
      return;
    }
    /* a press on the photo outside the window is not a grab: nothing moves */
    if (!hitsCut(event.clientX, event.clientY)) return;
    const touch = startDrag(event, {
      mode: "cut",
      startX: event.clientX,
      startY: event.clientY,
      clientX: event.clientX,
      clientY: event.clientY,
      cx: stampRefState.current.cx,
      cy: stampRefState.current.cy,
    });
    if (touch) return;
    pointerCapture(event);
    setDragging(true);
  };

  const onPhotoPointerMove = (event) => {
    if (event.pointerType === "touch" && pointersRef.current.has(event.pointerId)) {
      pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    }
    if (pinchMove()) return;
    if (dragRef.current?.mode === "resize") {
      if (resolveIntent(event) !== "drag") return;
      resizeCut(event.clientX, event.clientY);
      return;
    }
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
    const rad = stamp.layout === "cut" ? (-stamp.rotation * Math.PI) / 180 : 0;
    const W = canvas.width;
    const H = canvas.height;
    const cx = W / 2;
    const cy = H / 2;
    const dx = x - cx;
    const dy = y - cy;

    /* undo the stamp rotation so hit-testing happens in unrotated canvas space */
    const px = cx + dx * Math.cos(rad) - dy * Math.sin(rad);
    const py = cy + dx * Math.sin(rad) + dy * Math.cos(rad);

    for (let i = stamp.postmarks.length - 1; i >= 0; i--) {
      const pm = stamp.postmarks[i];
      const layout = postmarkLayout(pm, W, H);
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
    const rad = stamp.layout === "cut" ? (-stamp.rotation * Math.PI) / 180 : 0;
    const rx = dx * Math.cos(rad) - dy * Math.sin(rad);
    const ry = dx * Math.sin(rad) + dy * Math.cos(rad);

    const W = canvas.width;
    const H = canvas.height;
    updatePostmark(
      drag.id,
      {
        x: clampUnit(drag.x + rx / W),
        y: clampUnit(drag.y + ry / H),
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
    const step = event.shiftKey ? 0.05 : 0.01;
    const delta = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    }[event.key];
    if (!delta) return;
    event.preventDefault();
    const cx = clampUnit(stampRefState.current.cx + delta[0]);
    const cy = clampUnit(stampRefState.current.cy + delta[1]);
    commit((prev) => ({ ...prev, cx, cy }), { coalesce: true });
    /* a keyboard nudge changes nothing on screen for a screen reader: say it */
    setNudgeNote(`Cut window at ${Math.round(cx * 100)}% across, ${Math.round(cy * 100)}% down.`);
  };

  const nudgePostmark = (event) => {
    if (!selectedPostmark) return;
    const step = event.shiftKey ? 0.05 : 0.01;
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
  const saveBlob = (blob, filename) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.download = filename;
    link.href = url;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 20000);
  };

  const canvasPng = (canvas, { quiet = false } = {}) =>
    new Promise((resolve) => {
      if (!canvas) {
        resolve(null);
        return;
      }
      canvas.toBlob((blob) => {
        if (!blob && !quiet) showToast("That PNG couldn’t be encoded — try a smaller size.", true);
        resolve(blob);
      }, "image/png");
    });

  const frameShape = frameSize(stamp);
  const stampCanvasShape = stampCanvasSize(stamp, image.el);
  /*
   * The framed preview keeps the photo at a fixed on-screen size while the
   * paper band grows. The viewport is sized for the widest border, then the
   * canvas is scaled down for narrower ones — otherwise the old fit-to-height
   * rule made Border look like a photo-size control.
   */
  const framedFit =
    stamp.layout === "framed"
      ? (() => {
          const { innerW, innerH, W } = stampCanvasShape;
          const maxMargin = marginFromBorderPercent(100);
          const maxBand = (maxMargin * Math.min(innerW, innerH)) / (1 - 2 * maxMargin);
          const refW = innerW + maxBand * 2;
          const refH = innerH + maxBand * 2;
          return { scale: W / refW, aspect: refW / refH };
        })()
      : null;
  const exportStampShape = stampCanvasSize(stamp, {
    width: image.sourceWidth || image.el?.naturalWidth || image.el?.width,
    height: image.sourceHeight || image.el?.naturalHeight || image.el?.height,
  });
  const trimBounds =
    stamp.layout !== "cut"
      ? { x: 0, y: 0, w: exportStampShape.W, h: exportStampShape.H }
      : pieceBounds(stamp, { includePostmarks: true });
  const sheetCount = sheetOpts.layout === "3x4" ? 12 : 6;
  /* the loaded photo's own shape, offered as a one-click frame ratio */
  const photoW = image.el?.naturalWidth || image.el?.width || 0;
  const photoH = image.el?.naturalHeight || image.el?.height || 0;
  const photoRatio = shotRatio(image.el);
  const frameBounds =
    exportOpts.trim && stamp.layout === "cut"
      ? trimBounds
      : { w: exportStampShape.W, h: exportStampShape.H };
  const printPx = ((exportOpts.mm / 25.4) * exportOpts.dpi) / 1;
  const wantedScale = exportOpts.print ? printPx / Math.max(1, frameBounds.w) : exportOpts.scale;
  /* a print size describes the trimmed stamp tile; a pane is always a full frame */
  const paneWanted = exportOpts.print ? exportOpts.scale : wantedScale;
  const exportScale = Math.min(wantedScale, MAX_EXPORT_PX / Math.max(frameBounds.w, frameBounds.h));
  /* the cutout is always the whole photo frame, so it is capped against that */
  const cutoutScale = Math.min(paneWanted, MAX_EXPORT_PX / Math.max(frameShape.W, frameShape.H));
  const cutoutSides = {
    w: Math.max(1, Math.round(frameShape.W * cutoutScale)),
    h: Math.max(1, Math.round(frameShape.H * cutoutScale)),
  };
  /*
   * The pair defaults to a shareable 1080 px wide image: two panes at 2× is a
   * 4.7 MB PNG, which most chat apps refuse. "Full" follows the resolution above.
   */
  const pairGap = Math.max(0, exportOpts.pairGap);
  const pairWanted = exportOpts.pairSize === "share" ? Math.min(1, paneWanted) : paneWanted;
  const pairStampH =
    stamp.layout !== "cut"
      ? (exportStampShape.H * frameShape.W) / exportStampShape.W
      : frameShape.H;
  const bothScale = Math.min(
    Math.max(0.05, pairWanted),
    MAX_EXPORT_PX / (pairStampH + frameShape.H + pairGap),
  );
  const bothSides = pairLayout({
    scale: bothScale,
    gap: pairGap,
    frameH: frameShape.H,
    stampH: pairStampH,
  });
  const exportSides = {
    w: Math.max(1, Math.round(frameBounds.w * exportScale)),
    h: Math.max(1, Math.round(frameBounds.h * exportScale)),
  };
  const printHeightMm = (exportOpts.mm * frameBounds.h) / Math.max(1, frameBounds.w);
  const printCapped = exportOpts.print && wantedScale > exportScale + 0.001;
  const cutoutCapped = paneWanted > cutoutScale + 0.001;
  const bothCapped = pairWanted > bothScale + 0.001;
  /* the download buttons carry their own size, so the panel needs no readout lines */
  const stampSizeLabel = exportOpts.print
    ? `${exportOpts.mm} × ${printHeightMm.toFixed(1)} mm`
    : `${exportSides.w} × ${exportSides.h} px`;
  const cutoutSizeLabel = `${cutoutSides.w} × ${cutoutSides.h} px`;
  const pairSizeLabel = `${bothSides.width} × ${bothSides.height} px`;

  /*
   * The preview draws the 2000 px copy, but an export must not upscale it: the
   * original upload is decoded on demand and cached. Only the downscaled copy
   * is kept between visits, so after a reload exports fall back to it.
   */
  const exportImage = async () => {
    const file = image.file;
    if (!file || typeof createImageBitmap !== "function") return image.el;
    const cache = exportImageRef.current;
    if (cache.file === file) {
      window.clearTimeout(exportTimerRef.current);
      exportTimerRef.current = window.setTimeout(releaseExportImage, 10000);
      return cache.el;
    }
    try {
      const el = await createImageBitmap(file);
      if (cache.el && typeof cache.el.close === "function") cache.el.close();
      exportImageRef.current = { file, el };
      /* a full-resolution decode is tens of megabytes: hold it long enough for a
         second download, then hand the memory back */
      window.clearTimeout(exportTimerRef.current);
      exportTimerRef.current = window.setTimeout(releaseExportImage, 10000);
      return el;
    } catch {
      return image.el;
    }
  };

  const scaleFor = (kind) =>
    kind === "photo" ? cutoutScale : kind === "both" ? bothScale : exportScale;

  const buildCanvas = async (kind, factor = 1) =>
    renderExportCanvas({
      state: stamp,
      image: await exportImage(),
      kind,
      trim: exportOpts.trim,
      scale: scaleFor(kind) * factor,
      gap: pairGap,
      pierce: exportOpts.pierce && kind !== "stamp",
    });

  /*
   * A phone can refuse a canvas the size of a full-resolution pair, and toBlob
   * answers with null instead of throwing. Half size is still a usable image, so
   * an export falls back to it rather than failing outright.
   */
  const saveBuilt = async (kind, filename) => {
    let blob = await canvasPng(await buildCanvas(kind), { quiet: true });
    let halved = false;
    if (!blob) {
      blob = await canvasPng(await buildCanvas(kind, 0.5), { quiet: true });
      halved = true;
    }
    if (!blob) {
      showToast("This browser couldn’t encode that PNG, even at half size.", true);
      return { ok: false, halved };
    }
    saveBlob(blob, filename);
    return { ok: true, halved };
  };

  const halfSizeNote = "Saved at half size — the full-size PNG was too big for this browser.";

  const downloadStamp = async () => {
    const { ok, halved } = await saveBuilt("stamp", `stamp-${dateStamp()}.png`);
    if (!ok) return;
    showToast(halved ? halfSizeNote : `Saved ${exportSides.w} × ${exportSides.h} px PNG.`);
  };

  const downloadPhoto = async () => {
    const { ok, halved } = await saveBuilt("photo", `${baseName()}-cutout.png`);
    if (!ok) return;
    showToast(
      halved
        ? halfSizeNote
        : `Saved the photo cutout PNG — ${cutoutSides.w} × ${cutoutSides.h} px.`,
    );
  };

  /*
   * The pair as one file, the way it is meant to be seen: the stamp on its paper
   * above the print it was lifted from. One download, because a second click in
   * the same tick is the one browsers drop.
   */
  const downloadPair = async () => {
    const { ok, halved } = await saveBuilt("both", `${baseName()}-stamp-and-cutout.png`);
    if (!ok) return;
    showToast(
      halved
        ? halfSizeNote
        : `Saved the pair as one PNG — ${bothSides.width} × ${bothSides.height} px.`,
    );
  };

  const downloadSheet = async () => {
    if (sheetBusyRef.current) return;
    sheetBusyRef.current = true;
    setSheetPreparing(true);
    let canvas = null;
    const filename = `stamp-sheet-${dateStamp()}.png`;

    const renderAndSave = async (dpi) => {
      const result = renderSheet({
        state: stamp,
        image: await exportImage(),
        layout: sheetOpts.layout,
        gapMm: sheetOpts.gapMm,
        cutMarks: sheetOpts.cutMarks,
        dpi,
      });
      canvas = result.canvas;
      const blob = await canvasPng(canvas, { quiet: true });
      if (!blob) throw new Error("print-sheet-encoding-failed");
      saveBlob(blob, filename);
      canvas = null;
    };

    try {
      try {
        await renderAndSave(PRINT_DPI);
        showToast("Saved A4 print sheet at 300 DPI.");
      } catch {
        if (canvas) {
          canvas.width = 1;
          canvas.height = 1;
          canvas = null;
        }
        await renderAndSave(150);
        showToast("Full-resolution rendering failed; saved the sheet at 150 DPI.");
      }
    } catch {
      if (canvas) {
        canvas.width = 1;
        canvas.height = 1;
      }
      showToast("The print sheet could not be rendered, even at 150 DPI.", true);
    } finally {
      sheetBusyRef.current = false;
      setSheetPreparing(false);
    }
  };

  const openPrintSheet = () => {
    setOpenGroups((groups) => ({ ...groups, export: true }));
    if (window.matchMedia("(max-width: 900px)").matches) setSheetOpen(true);
    window.requestAnimationFrame(() => {
      printSheetButtonRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      printSheetButtonRef.current?.focus({ preventScroll: true });
    });
  };

  keyboardActionsRef.current = {
    commit,
    downloadStamp,
    onOpenShortcuts,
    openPrintSheet,
    redo,
    shortcutsOpen,
    stamp,
    undo,
  };

  useEffect(() => {
    const onKeyDown = (event) => {
      const actions = keyboardActionsRef.current;
      if (actions.shortcutsOpen) return;
      const target = event.target;
      const tag = target?.tagName?.toLowerCase();
      const key = event.key.toLowerCase();
      const isRange = tag === "input" && target.type === "range";
      const isEditable =
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        target?.isContentEditable === true;

      if (event.ctrlKey || event.metaKey) {
        if (isEditable && !(isRange && key === "z" && !event.shiftKey)) return;
        if (key === "z") {
          event.preventDefault();
          if (event.shiftKey) actions.redo();
          else actions.undo();
        } else if (key === "y") {
          event.preventDefault();
          actions.redo();
        }
        return;
      }
      if (isEditable) return;

      if (key.startsWith("arrow") && tag === "canvas") return;
      if (key.startsWith("arrow") && actions.stamp.layout === "cut") {
        event.preventDefault();
        const step = event.shiftKey ? 0.05 : 0.01;
        const delta = {
          arrowleft: [-step, 0],
          arrowright: [step, 0],
          arrowup: [0, -step],
          arrowdown: [0, step],
        }[key];
        actions.commit(
          (prev) => ({
            ...prev,
            cx: clampUnit(prev.cx + delta[0]),
            cy: clampUnit(prev.cy + delta[1]),
          }),
          { coalesce: true },
        );
      } else if (key === "[" || key === "]") {
        if (actions.stamp.layout !== "cut") return;
        event.preventDefault();
        actions.commit(
          {
            rotation: Math.max(-45, Math.min(45, actions.stamp.rotation + (key === "]" ? 1 : -1))),
          },
          { coalesce: true },
        );
      } else if (key === "e") {
        event.preventDefault();
        actions.downloadStamp();
      } else if (key === "p") {
        event.preventDefault();
        actions.openPrintSheet();
      } else if (event.key === "?") {
        event.preventDefault();
        actions.onOpenShortcuts?.();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const copyImage = async (kind, label) => {
    try {
      if (!navigator.clipboard?.write || typeof window.ClipboardItem === "undefined") {
        throw new Error("unsupported");
      }
      const canvas = await buildCanvas(kind);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("empty");
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      showToast(`${label} copied — paste it anywhere.`);
    } catch {
      showToast("This browser won’t copy images to the clipboard — use Download instead.", true);
    }
  };

  const copyStamp = () => copyImage("stamp", "Stamp");

  /* the pair is the file people actually paste into a chat or a design app */
  const copyPair = () => copyImage("both", "Pair");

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
      showToast(
        "Link is in the address bar — copy it while it's there (it clears on your next edit).",
      );
    }
  };

  const exportPresets = () => {
    if (!presets.length) {
      showToast("Save a preset first — there's nothing to export yet.", true);
      return;
    }
    const blob = new Blob(
      [JSON.stringify({ app: "stamp-cutter-studio", version: 1, presets }, null, 2)],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.download = "stamp-presets.json";
    link.href = url;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 20000);
    showToast(`Exported ${presets.length} preset${presets.length === 1 ? "" : "s"}.`);
  };

  const importPresets = async (file) => {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const incoming = Array.isArray(parsed) ? parsed : parsed?.presets;
      if (!Array.isArray(incoming)) throw new Error("not-a-preset-file");
      const clean = incoming
        .filter((preset) => preset && typeof preset === "object" && preset.stamp)
        .map((preset) => ({
          id: makeId(),
          name: String(preset.name || "Imported look").slice(0, 60),
          stamp: hydrate(preset.stamp),
        }))
        .slice(0, 50);
      if (!clean.length) throw new Error("empty");
      /* same name means same preset: the imported one wins */
      const names = new Set(clean.map((preset) => preset.name));
      const next = [...presets.filter((preset) => !names.has(preset.name)), ...clean];
      setPresets(next);
      savePresets(next);
      showToast(`Imported ${clean.length} preset${clean.length === 1 ? "" : "s"}.`);
    } catch {
      showToast("That file isn’t a presets export from this app.", true);
    }
  };

  /* ------------------------------------------------------------------ ui -- */

  const dropHandlers = {
    onDragEnter: (event) => {
      if (!Array.from(event.dataTransfer?.types || []).includes("Files")) return;
      event.preventDefault();
      setDragActive(true);
    },
    onDragOver: (event) => {
      if (!Array.from(event.dataTransfer?.types || []).includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      setDragActive(true);
    },
    onDragLeave: (event) => {
      if (!event.relatedTarget || !event.currentTarget.contains(event.relatedTarget)) {
        setDragActive(false);
      }
    },
    onDrop: (event) => {
      if (!Array.from(event.dataTransfer?.types || []).includes("Files")) return;
      event.preventDefault();
      setDragActive(false);
      const files = Array.from(event.dataTransfer.files || []);
      loadFile(files.find((file) => file.type.startsWith("image/")) || files[0]);
    },
  };

  const activePostmark = stamp.postmarks.find((pm) => pm.id === selectedPostmark) || null;
  const frame = stamp.frame || DEFAULT_FRAME;
  const tone = { ...DEFAULT_TONE, ...(stamp.tone || {}) };
  const edge = { ...DEFAULT_EDGE, ...(stamp.edge || {}) };
  /* the framed panel speaks 0–100 for the paper band; margin is the fraction */
  const borderPercent = borderPercentFromMargin(stamp.margin);
  const toneIsDefault = Object.keys(DEFAULT_TONE).every((key) => tone[key] === DEFAULT_TONE[key]);
  /* resetting the framing keeps the zoom, so only rotate and flip decide if it does anything */
  const framingIsDefault =
    frame.rotate === DEFAULT_FRAME.rotate && frame.flipX === DEFAULT_FRAME.flipX;
  const historySteps = historyRef.current;
  const single = stamp.layout !== "cut";
  /*
   * Everything that changes what a layout thumbnail looks like. Postmarks are
   * deliberately absent: at 56 px they would read as noise.
   */
  const thumbVersion = [
    stamp.paper,
    stamp.bg,
    stamp.perf,
    stamp.teeth,
    stamp.teethSize,
    stamp.margin,
    stamp.caption,
    stamp.label.show,
    stamp.label.country,
    stamp.label.value,
    frame.zoom,
    frame.rotate,
    frame.flipX,
    tone.brightness,
    tone.contrast,
    tone.saturation,
    edge.color,
    edge.strength,
    edge.width,
  ].join("|");

  /*
   * The panel is rebuilt with the rest of the app. A hand-maintained version
   * string used to memoise it, but a drag changes the position readouts the
   * panel shows, so it re-rendered on every drag frame regardless: the memo
   * only skipped unrelated updates and could silently freeze a missed field.
   */
  const panel = (
    <SheetContent className="panel" aria-label="Controls">
      <SheetHeader>
        <SheetTitle>Controls</SheetTitle>
        <SheetClose aria-label="Close controls">
          <CloseIcon />
        </SheetClose>
      </SheetHeader>

      {/* the photo comes first: uploading is the start of every session, so it
          sits above the layout presets instead of inside the Photo accordion */}
      <div className="grp upload-first">
        <input
          ref={fileRef}
          id="file"
          type="file"
          accept="image/*"
          hidden
          aria-label="Upload photo"
          onChange={onFileChange}
        />
        <button className="btn upload-photo" type="button" onClick={() => fileRef.current?.click()}>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="17 8 12 3 7 8" />
            <line x1="12" y1="3" x2="12" y2="15" />
          </svg>
          Upload photo
        </button>
        <p className="note">{image.name}</p>
      </div>

      <div className="grp layout-control">
        <span className="lab">Layout</span>
        <div className="layout-grid" role="group" aria-label="Stamp layout">
          {LAYOUT_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              className="layout-option"
              aria-label={`Layout: ${option.label}`}
              aria-pressed={stamp.layout === option.id}
              onClick={() => chooseLayout(option.id)}
            >
              <LayoutThumb layout={option.id} state={stamp} version={thumbVersion} />
              <span className="layout-option__name">{option.short}</span>
            </button>
          ))}
        </div>
      </div>

      <Group
        id="photo"
        title="Framing"
        open={openGroups.photo}
        onToggle={() => toggleGroup("photo")}
      >
        {stamp.layout === "cut" && (
          <>
            {/* the frame follows the photo: an upload picks its shape automatically */}
            <div className="grp">
              <span className="lab">Frame ratio</span>
              <div className="seg" role="group" aria-label="Frame ratio">
                {FRAME_RATIOS.map((option) => (
                  <button
                    key={option.label}
                    type="button"
                    aria-pressed={Math.abs((stamp.ratio ?? DEFAULT_RATIO) - option.value) < 1e-6}
                    onClick={() => commit({ ratio: option.value })}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <button
                className="btn ghost mini"
                type="button"
                disabled={!photoRatio}
                aria-pressed={
                  photoRatio ? Math.abs((stamp.ratio ?? DEFAULT_RATIO) - photoRatio) < 0.01 : false
                }
                onClick={() => photoRatio && commit({ ratio: +photoRatio.toFixed(4) })}
              >
                Match Photo{photoRatio ? ` · ${photoW} × ${photoH}` : ""}
              </button>
            </div>
          </>
        )}

        <div className="grp">
          <span className="lab">Photo framing</span>
          <label className="lab" htmlFor="zoom">
            Zoom <span>{Math.round(frame.zoom * 100)}%</span>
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
            Straighten <span>{frame.rotate}°</span>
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
              Flip horizontal
            </button>
            <button
              className="btn ghost mini"
              type="button"
              disabled={framingIsDefault}
              onClick={() =>
                commit((prev) => ({ ...prev, frame: { ...DEFAULT_FRAME, zoom: prev.frame.zoom } }))
              }
            >
              Reset framing
            </button>
          </div>
        </div>
      </Group>

      <Group id="tone" title="Tone" open={openGroups.tone} onToggle={() => toggleGroup("tone")}>
        <div className="grp">
          <label className="lab" htmlFor="toneBright">
            Brightness <span>{tone.brightness}%</span>
          </label>
          <input
            id="toneBright"
            type="range"
            min="50"
            max="150"
            value={tone.brightness}
            aria-valuetext={`${tone.brightness} percent`}
            onChange={(event) => setTone({ brightness: Number(event.target.value) })}
          />
          <label className="lab" htmlFor="toneContrast">
            Contrast <span>{tone.contrast}%</span>
          </label>
          <input
            id="toneContrast"
            type="range"
            min="50"
            max="150"
            value={tone.contrast}
            aria-valuetext={`${tone.contrast} percent`}
            onChange={(event) => setTone({ contrast: Number(event.target.value) })}
          />
          <label className="lab" htmlFor="toneSaturation">
            Saturation <span>{tone.saturation}%</span>
          </label>
          <input
            id="toneSaturation"
            type="range"
            min="0"
            max="200"
            value={tone.saturation}
            aria-valuetext={`${tone.saturation} percent`}
            onChange={(event) => setTone({ saturation: Number(event.target.value) })}
          />
          <button
            className="btn ghost mini"
            type="button"
            disabled={toneIsDefault}
            onClick={() => commit((prev) => ({ ...prev, tone: { ...DEFAULT_TONE } }))}
          >
            Reset tone
          </button>
        </div>
      </Group>

      <Group
        id="postmark"
        title="Postmark"
        meta={stamp.postmarks.length ? `${stamp.postmarks.length} placed` : "none"}
        open={openGroups.postmark}
        onToggle={() => toggleGroup("postmark")}
      >
        <button className="btn ghost" type="button" onClick={addPostmark}>
          Add postmark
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
                  <CloseIcon />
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
                  aria-pressed={activePostmark.color === ink}
                  style={{ background: ink }}
                  onClick={() => updatePostmark(activePostmark.id, { color: ink })}
                />
              ))}
              <ColorPicker
                id="postmark-colour"
                label="Custom ink colour"
                value={activePostmark.color}
                onChange={(color) =>
                  updatePostmark(activePostmark.id, { color }, { coalesce: true })
                }
              />
            </div>

            <div className="row">
              <button
                className="btn ghost mini"
                type="button"
                aria-pressed={!!activePostmark.bars}
                onClick={() => updatePostmark(activePostmark.id, { bars: !activePostmark.bars })}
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
              Ink opacity <span>{Math.round(activePostmark.opacity * 100)}%</span>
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
              Mark size <span>{activePostmark.scale.toFixed(2)}×</span>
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
              Mark rotation <span>{activePostmark.rotation}°</span>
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
          </>
        )}
      </Group>

      {stamp.layout === "framed" && (
        <Group
          id="label"
          title="Label"
          open={openGroups.label}
          onToggle={() => toggleGroup("label")}
        >
          <button
            className="btn ghost mini"
            type="button"
            aria-pressed={stamp.label.show}
            onClick={() => setLabel({ show: !stamp.label.show })}
          >
            {stamp.label.show ? "Hide label" : "Show label"}
          </button>
          <div className="field-grid">
            <label className="field" htmlFor="label-country">
              <span className="lab">Country</span>
              <input
                id="label-country"
                className="text-input"
                type="text"
                maxLength={12}
                value={stamp.label.country}
                onChange={(event) => setLabel({ country: event.target.value })}
              />
            </label>
            <label className="field" htmlFor="label-value">
              <span className="lab">Value</span>
              <input
                id="label-value"
                className="text-input"
                type="text"
                maxLength={12}
                value={stamp.label.value}
                onChange={(event) => setLabel({ value: event.target.value })}
              />
            </label>
          </div>
          <div className="grp">
            <label className="lab" htmlFor="label-font-size">
              Font size <span>{stamp.label.fontSize}%</span>
            </label>
            <input
              id="label-font-size"
              type="range"
              min="60"
              max="160"
              step="5"
              value={stamp.label.fontSize}
              aria-valuetext={`${stamp.label.fontSize} percent`}
              onChange={(event) => setLabel({ fontSize: Number(event.target.value) })}
            />
          </div>
        </Group>
      )}

      <Group id="stamp" title="Stamp" open={openGroups.stamp} onToggle={() => toggleGroup("stamp")}>
        {stamp.layout === "cut" && (
          <>
            <div className="grp">
              <label className="lab" htmlFor="rot">
                Stamp rotation <span>{stamp.rotation}°</span>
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
              <span className="lab">Cut window ratio</span>
              <div className="seg" role="group" aria-label="Cut window ratio lock">
                {RATIOS.map((option) => (
                  <button
                    key={option.label}
                    type="button"
                    aria-pressed={ratio === option.value}
                    onClick={() => {
                      setRatio(option.value);
                      if (option.value) commit({ shape: option.value });
                    }}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grp">
              <label className="lab" htmlFor="size">
                Stamp scale <span>{Math.round(stamp.size * 100)}%</span>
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
          </>
        )}

        {stamp.layout === "cut" && (
          <div className="grp">
            <label className="lab" htmlFor="perf">
              Tooth density <span>{stamp.perf}</span>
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
        )}

        {stamp.layout === "polaroid" && (
          <div className="grp margin-control">
            <label className="lab" htmlFor="margin">
              Margin <span>{Math.round(stamp.margin * 100)}%</span>
            </label>
            <input
              id="margin"
              type="range"
              min="2"
              max="28"
              value={Math.round(stamp.margin * 100)}
              aria-valuetext={`${Math.round(stamp.margin * 100)} percent`}
              onChange={(event) =>
                commit({ margin: Number(event.target.value) / 100 }, { coalesce: true })
              }
            />
          </div>
        )}

        {(stamp.layout === "polaroid" || stamp.layout === "postcard") && (
          <div className="grp">
            <label className="lab" htmlFor="caption">
              Caption <span>{stamp.caption.length}/40</span>
            </label>
            <input
              id="caption"
              className="text-input"
              type="text"
              maxLength={40}
              value={stamp.caption}
              placeholder="A handwritten line under the photo"
              onChange={(event) => commit({ caption: event.target.value }, { coalesce: true })}
            />
          </div>
        )}

        {stamp.layout === "cut" && (
          <div className="grp">
            <label className="lab" htmlFor="px">
              Horizontal position <span>{Math.round(stamp.cx * 100)}%</span>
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
            <label className="lab" htmlFor="py">
              Vertical position <span>{Math.round(stamp.cy * 100)}%</span>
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
          </div>
        )}

        <div className="grp">
          <span className="lab">Paper stock</span>
          <div className="sw" role="group" aria-label="Paper colour">
            {PAPERS.map((paper) => (
              <button
                key={paper.value}
                type="button"
                aria-label={paper.label}
                aria-pressed={stamp.paper === paper.value}
                style={{ background: paper.value }}
                onClick={() => commit({ paper: paper.value })}
              />
            ))}
            <ColorPicker
              id="paper-colour"
              label="Custom paper colour"
              value={stamp.paper}
              onChange={(paper) => commit({ paper }, { coalesce: true })}
            />
          </div>
          <p className="note">Custom paper colour · {stamp.paper.toUpperCase()}</p>
        </div>

        <div className="grp">
          <span className="lab">Background</span>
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

        {stamp.layout === "framed" && (
          <>
            <div className="grp">
              <label className="lab" htmlFor="teeth">
                Teeth (long edge) <span>{stamp.teeth}</span>
              </label>
              <input
                id="teeth"
                type="range"
                min={MIN_TEETH}
                max={MAX_TEETH}
                step="1"
                value={stamp.teeth}
                aria-valuetext={`${stamp.teeth} teeth along the long edge`}
                onChange={(event) =>
                  commit({ teeth: Number(event.target.value) }, { coalesce: true })
                }
              />
              <label className="lab" htmlFor="teethSize">
                Teeth size <span>{stamp.teethSize}</span>
              </label>
              <input
                id="teethSize"
                type="range"
                min="0"
                max="100"
                step="1"
                value={stamp.teethSize}
                aria-valuetext={`${stamp.teethSize} percent`}
                onChange={(event) =>
                  commit({ teethSize: Number(event.target.value) }, { coalesce: true })
                }
              />
              <label className="lab" htmlFor="border">
                Border <span>{borderPercent}</span>
              </label>
              <input
                id="border"
                type="range"
                min="0"
                max="100"
                step="1"
                value={borderPercent}
                aria-valuetext={`${borderPercent} percent`}
                onChange={(event) =>
                  commit(
                    { margin: marginFromBorderPercent(Number(event.target.value)) },
                    { coalesce: true },
                  )
                }
              />
            </div>

            <div className="grp">
              <span className="lab">Outline</span>
              <div className="sw" role="group" aria-label="Outline colour">
                {OUTLINE_SWATCHES.map((swatch) => (
                  <button
                    key={swatch.value}
                    type="button"
                    aria-label={swatch.label}
                    aria-pressed={edge.color === swatch.value}
                    style={
                      swatch.value === "auto"
                        ? {
                            background: `linear-gradient(135deg, ${stamp.paper} 0 50%, ${contrastingInk(stamp.paper)} 50% 100%)`,
                          }
                        : { background: swatch.value }
                    }
                    onClick={() => commit({ edge: { ...edge, color: swatch.value } })}
                  />
                ))}
                <ColorPicker
                  id="outline-colour"
                  label="Custom outline colour"
                  value={edge.color === "auto" ? contrastingInk(stamp.paper) : edge.color}
                  onChange={(color) => commit({ edge: { ...edge, color } }, { coalesce: true })}
                />
              </div>
              <p className="note">
                {edge.color === "auto"
                  ? "Auto follows the paper"
                  : `Outline · ${edge.color.toUpperCase()}`}
              </p>

              <label className="lab" htmlFor="edgeStrength">
                Outline strength <span>{edge.strength}%</span>
              </label>
              <input
                id="edgeStrength"
                type="range"
                min="0"
                max="100"
                step="1"
                value={edge.strength}
                aria-valuetext={`${edge.strength} percent`}
                onChange={(event) =>
                  commit(
                    { edge: { ...edge, strength: Number(event.target.value) } },
                    { coalesce: true },
                  )
                }
              />
              <label className="lab" htmlFor="edgeWidth">
                Outline width <span>{edge.width}%</span>
              </label>
              <input
                id="edgeWidth"
                type="range"
                min="0"
                max="100"
                step="1"
                value={edge.width}
                aria-valuetext={`${edge.width} percent`}
                onChange={(event) =>
                  commit(
                    { edge: { ...edge, width: Number(event.target.value) } },
                    { coalesce: true },
                  )
                }
              />
              <button
                className="btn ghost mini"
                type="button"
                disabled={
                  edge.color === DEFAULT_EDGE.color &&
                  edge.strength === DEFAULT_EDGE.strength &&
                  edge.width === DEFAULT_EDGE.width
                }
                onClick={() => commit({ edge: { ...DEFAULT_EDGE } })}
              >
                Reset outline
              </button>
            </div>
          </>
        )}
      </Group>

      <Group
        id="export"
        title="Output"
        meta={`${sheetCount} stamps`}
        open={openGroups.export}
        onToggle={() => toggleGroup("export")}
      >
        {stamp.layout === "cut" && (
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
        )}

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

        {stamp.layout === "cut" && (
          <>
            <span className="lab">Pair file</span>
            <div className="seg" role="group" aria-label="Pair resolution">
              <button
                type="button"
                aria-pressed={exportOpts.pairSize === "share"}
                onClick={() => setExportOpts((opts) => ({ ...opts, pairSize: "share" }))}
              >
                Share
              </button>
              <button
                type="button"
                aria-pressed={exportOpts.pairSize === "full"}
                onClick={() => setExportOpts((opts) => ({ ...opts, pairSize: "full" }))}
              >
                Full
              </button>
            </div>

            <label className="lab" htmlFor="pairGap">
              Pair gap <span>{pairGap} px</span>
            </label>
            <input
              id="pairGap"
              type="range"
              min="0"
              max="80"
              step="4"
              value={pairGap}
              aria-valuetext={`${pairGap} pixel gap`}
              onChange={(event) =>
                setExportOpts((opts) => ({ ...opts, pairGap: Number(event.target.value) }))
              }
            />

            <span className="lab">Cut window</span>
            <div className="seg" role="group" aria-label="Cut window fill">
              <button
                type="button"
                aria-pressed={!exportOpts.pierce}
                onClick={() => setExportOpts((opts) => ({ ...opts, pierce: false }))}
              >
                Paper
              </button>
              <button
                type="button"
                aria-pressed={exportOpts.pierce}
                onClick={() => setExportOpts((opts) => ({ ...opts, pierce: true }))}
              >
                Transparent
              </button>
            </div>
          </>
        )}

        {printCapped && (
          <p className="hint warn">
            Stamp capped at {MAX_EXPORT_PX} px — lower the width or DPI for the size you asked for.
          </p>
        )}
        {stamp.layout === "cut" && cutoutCapped && (
          <p className="hint warn">
            Cutout capped at {MAX_EXPORT_PX} px tall — it is always the whole photo frame.
          </p>
        )}
        {stamp.layout === "cut" && bothCapped && (
          <p className="hint warn">
            Pair capped at {MAX_EXPORT_PX} px tall — choose Share, a smaller gap or a lower
            resolution.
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
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            <span className="btn-text">
              Download Stamp
              <span className="btn-size">{stampSizeLabel}</span>
            </span>
          </button>
          <button className="btn ghost mini" type="button" onClick={copyStamp}>
            Copy
          </button>
        </div>
        {stamp.layout === "cut" && (
          <>
            <button className="btn ghost" type="button" onClick={downloadPhoto}>
              <span className="btn-text">
                Download photo cutout
                <span className="btn-size">{cutoutSizeLabel}</span>
              </span>
            </button>
            <div className="row export-actions">
              <button className="btn ghost" type="button" onClick={downloadPair}>
                <span className="btn-text">
                  Download Pair
                  <span className="btn-size">{pairSizeLabel}</span>
                </span>
              </button>
              <button className="btn ghost mini" type="button" onClick={copyPair}>
                Copy
              </button>
            </div>
          </>
        )}
        <span className="lab">Print sheet · A4 portrait</span>
        <div className="seg" role="group" aria-label="Print sheet layout">
          <button
            type="button"
            aria-pressed={sheetOpts.layout === "2x3"}
            onClick={() => setSheetOpts((opts) => ({ ...opts, layout: "2x3" }))}
          >
            2 × 3 · 6
          </button>
          <button
            type="button"
            aria-pressed={sheetOpts.layout === "3x4"}
            onClick={() => setSheetOpts((opts) => ({ ...opts, layout: "3x4" }))}
          >
            3 × 4 · 12
          </button>
        </div>

        <label className="lab" htmlFor="sheet-gap">
          Gap <span>{sheetOpts.gapMm} mm</span>
        </label>
        <input
          id="sheet-gap"
          type="range"
          min="2"
          max="10"
          step="1"
          value={sheetOpts.gapMm}
          aria-valuetext={`${sheetOpts.gapMm} millimetres`}
          onChange={(event) =>
            setSheetOpts((opts) => ({ ...opts, gapMm: Number(event.target.value) }))
          }
        />

        <button
          className="btn ghost mini"
          type="button"
          aria-pressed={sheetOpts.cutMarks}
          onClick={() => setSheetOpts((opts) => ({ ...opts, cutMarks: !opts.cutMarks }))}
        >
          Cut marks: {sheetOpts.cutMarks ? "On" : "Off"}
        </button>

        <button
          ref={printSheetButtonRef}
          className="btn ghost"
          type="button"
          disabled={sheetPreparing}
          aria-busy={sheetPreparing}
          onClick={downloadSheet}
        >
          {sheetPreparing ? "Preparing sheet..." : "Download print sheet"}
        </button>
      </Group>

      <Group
        id="presets"
        title="Presets and history"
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
                  <CloseIcon />
                </button>
              </span>
            ))}
          </div>
        ) : null}

        <input
          ref={presetFileRef}
          type="file"
          accept="application/json,.json"
          hidden
          aria-label="Import presets"
          onChange={(event) => {
            importPresets(event.target.files[0]);
            event.target.value = "";
          }}
        />
        <div className="row">
          <button className="btn ghost mini" type="button" onClick={exportPresets}>
            Export file
          </button>
          <button
            className="btn ghost mini"
            type="button"
            onClick={() => presetFileRef.current?.click()}
          >
            Import file
          </button>
        </div>

        <div className="row">
          <button className="btn ghost mini" type="button" onClick={resetAll}>
            Reset all
          </button>
        </div>

        {historySteps.length > 0 ? (
          <div className="hist-list">
            {historySteps
              .slice(-5)
              .reverse()
              .map((step, offset) => {
                const index = historySteps.length - 1 - offset;
                return (
                  <button
                    key={`${index}-${step.label}`}
                    type="button"
                    className="hist-item"
                    onClick={() => jumpTo(index)}
                    title={`Go back to before “${step.label}”`}
                  >
                    <span>{step.label}</span>
                    <span className="hist-n">{index + 1}</span>
                  </button>
                );
              })}
          </div>
        ) : null}

        <button className="btn ghost mini" type="button" onClick={shareLook}>
          Copy share link
        </button>
        <p className="shortcut-hint">Press ? for keyboard shortcuts</p>
      </Group>

      <SheetFooter>
        <button className="btn" type="button" onClick={downloadStamp}>
          Download stamp
        </button>
      </SheetFooter>
    </SheetContent>
  );

  return (
    <>
      <main className="app" {...dropHandlers}>
        <SpaceBackground lightMode={theme === "paper"} />
        {dragActive && (
          <div className="drop-zone" aria-hidden="true">
            Drop a photo to make a stamp
          </div>
        )}
        <header>
          <div className="title-wrap">
            <h1>
              <img
                className="brand-logo"
                src={`${import.meta.env.BASE_URL}stamp-cutter-studio-logo.svg`}
                alt="Stamp Cutter Studio"
              />
            </h1>
          </div>
          <div className="head-actions">
            <button
              type="button"
              className="btn head-download"
              onClick={downloadStamp}
              title="Download the stamp as a PNG"
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              Download
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label="Undo"
              title="Undo (Ctrl+Z)"
              onClick={undo}
              disabled={undoCount === 0}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M9 14L4 9l5-5" />
                <path d="M4 9h9a6 6 0 0 1 0 12H9" />
              </svg>
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label="Redo"
              title="Redo (Ctrl+Shift+Z)"
              onClick={redo}
              disabled={redoCount === 0}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M15 14l5-5-5-5" />
                <path d="M20 9h-9a6 6 0 0 0 0 12h4" />
              </svg>
            </button>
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
                strokeWidth="1.5"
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
          </div>
        </header>

        <div
          className={canvasClass("stage", single && "stage--single")}
          data-cut-view={stamp.layout === "cut" ? cutView : undefined}
        >
          {stamp.layout === "cut" && (
            <div className="stage-switch" role="group" aria-label="Preview">
              <button
                type="button"
                aria-pressed={cutView === "stamp"}
                onClick={() => setCutView("stamp")}
              >
                Stamp
              </button>
              <button
                type="button"
                aria-pressed={cutView === "hole"}
                onClick={() => setCutView("hole")}
              >
                Hole
              </button>
            </div>
          )}
          <figure className={canvasClass(single && "stage-stamp--single")}>
            <div
              className={canvasClass(
                "canvas-frame",
                stamp.layout === "framed" && "canvas-frame--paper",
              )}
            >
              <div
                className={canvasClass("stamp-fit", framedFit && "stamp-fit--framed")}
                style={
                  framedFit
                    ? { "--fit-aspect": framedFit.aspect, "--stamp-scale": framedFit.scale }
                    : undefined
                }
              >
                <canvas
                  ref={stampRef}
                  width={stampCanvasShape.W}
                  height={stampCanvasShape.H}
                  tabIndex={0}
                  aria-label={
                    single
                      ? `${PREVIEW_LABELS[stamp.layout]} preview. Drag a postmark to move it or use the arrow keys.`
                      : "Stamp preview. Select a postmark in the panel, then drag it here or use the arrow keys to move it."
                  }
                  className={canvasClass(stamp.bg === "clear" && "chk")}
                  onPointerDown={onStampPointerDown}
                  onPointerMove={onStampPointerMove}
                  onPointerUp={endPointer}
                  onPointerCancel={endPointer}
                  onKeyDown={nudgePostmark}
                />
              </div>
            </div>
            <figcaption>{PREVIEW_LABELS[stamp.layout]}</figcaption>
          </figure>

          {stamp.layout === "cut" && (
            <figure className="stage-photo">
              <div className="canvas-frame">
                <canvas
                  ref={photoRef}
                  width={frameShape.W}
                  height={frameShape.H}
                  tabIndex={0}
                  aria-label="Photo with cutout preview. Drag the cut window to move it, pinch to zoom and straighten, or use the arrow keys."
                  style={{ cursor: pinching ? "zoom-in" : dragging ? "grabbing" : "grab" }}
                  onPointerDown={onPhotoPointerDown}
                  onPointerMove={onPhotoPointerMove}
                  onPointerUp={endPointer}
                  onPointerCancel={endPointer}
                  onKeyDown={nudgeCut}
                />
              </div>
              <figcaption>Photo with stamp hole</figcaption>
            </figure>
          )}
        </div>

        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          {panel}

          <div className="dock" role="toolbar" aria-label="Quick actions">
            <button type="button" onClick={() => fileRef.current?.click()}>
              Photo
            </button>
            <button type="button" onClick={addPostmark}>
              + Mark
            </button>
            <button type="button" className="primary" onClick={downloadStamp}>
              Download
            </button>
            <SheetTrigger>Controls</SheetTrigger>
          </div>
        </Sheet>

        {/* the cut window moves with the arrow keys, so say where it is */}
        <p className="sr-only" role="status" aria-live="polite">
          {nudgeNote}
        </p>

        {toast && (
          <div
            className={canvasClass("toast", toast.bad && "bad")}
            role="status"
            aria-live="polite"
          >
            {toast.text}
          </div>
        )}
      </main>
    </>
  );
}
