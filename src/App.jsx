import { useCallback, useEffect, useRef, useState } from "react";
import {
  CANVAS_H,
  CANVAS_W,
  DEFAULT_FRAME,
  DEFAULT_STATE,
  DEFAULT_TONE,
  POSTMARK_DEFAULTS,
  clampUnit,
  createSampleImage,
  cutHandles,
  geometry,
  hitsPiece,
  pairLayout,
  pieceBounds,
  postmarkLayout,
  renderCalibration,
  renderExportCanvas,
  renderSheet,
  renderStamp,
  sheetPlan,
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

const SAMPLE_NOTE = "Sample loaded. Drag photo preview to adjust cutout.";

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
const SHEET_DEFAULTS = { page: "a4", mm: 40, bleed: 0 };

/* enough photos to be useful, few enough decoded copies to hold at once */
const BATCH_MAX = 12;

/*
 * A decoded photo costs about four bytes a pixel, so twelve 2000 px squares is
 * close to 190 MB before any export decode — enough to kill a phone tab part
 * way through a batch. The budget keeps the queue inside what a mobile browser
 * will really hold; typical 3 MP photos still reach the full twelve.
 */
const BATCH_PIXEL_BUDGET = 40 * 1000 * 1000;

const photoPixels = (el) => Math.max(0, (el?.width || 0) * (el?.height || 0));

/* the pair preview in the panel is painted at this width */
const THUMB_W = 180;

const makeId = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `id-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;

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
  if (long <= MAX_PHOTO_PX) return { el: bitmap, blob: file, file, downscaled: false };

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
    return { el: small, blob: blob || file, file, downscaled: true };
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
  return { el: canvas, blob: blob || file, file, downscaled: true };
}

/*
 * What the pair file will be, painted small and refreshed only once the look
 * settles: repainting it on every drag frame would cost more than the previews.
 */
function PairThumb({ state, image, gap, pierce, sides }) {
  const ref = useRef(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || !image) return undefined;
    const timer = window.setTimeout(() => {
      const canvas = renderExportCanvas({
        state,
        image,
        kind: "both",
        scale: THUMB_W / CANVAS_W,
        gap,
        pierce,
      });
      el.width = canvas.width;
      el.height = canvas.height;
      el.getContext("2d").drawImage(canvas, 0, 0);
    }, 140);
    return () => window.clearTimeout(timer);
  }, [state, image, gap, pierce]);

  return (
    <figure className="pair-thumb">
      <canvas ref={ref} width={THUMB_W} height={THUMB_W * 2.5} aria-hidden="true" />
      <figcaption>
        Pair file · {sides.width} × {sides.height} px
      </figcaption>
    </figure>
  );
}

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
  const [theme, setTheme] = useState(() => loadTheme());
  const [openGroups, setOpenGroups] = useState({
    photo: true,
    postmark: true,
    stamp: false,
    export: true,
    sheet: false,
    presets: false,
    batch: false,
  });
  const [toast, setToast] = useState(null);
  const [nudgeNote, setNudgeNote] = useState("");
  const [batch, setBatch] = useState(() => []);
  const [batchBusy, setBatchBusy] = useState(false);

  const photoRef = useRef(null);
  const stampRef = useRef(null);
  const fileRef = useRef(null);
  const dragRef = useRef(null);
  const stampRefState = useRef(stamp);
  const ratioRef = useRef(ratio);
  const presetFileRef = useRef(null);
  const batchFileRef = useRef(null);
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

  /*
   * Replacing the photo releases the old ImageBitmap: one 2000 px preview is
   * several megabytes of decoded pixels, and a session can load a few of them.
   */
  const applyImage = useCallback((next) => {
    const old = imageElRef.current;
    if (old && old !== next.el && typeof old.close === "function" && !old.getContext) {
      old.close();
    }
    imageElRef.current = next.el;
    releaseExportImage();
    setImage(next);
  }, []);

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
   * changed. Both panes show the same cut from different angles, so a step of
   * the cut reaches both of them.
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
      state.tone?.brightness,
      state.tone?.contrast,
      state.tone?.saturation,
      pierceRef.current ? "pierce" : "paper",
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
      photoCtx: drawPhoto ? photoCtx : null,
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
          /* only the downscaled copy is stored, so reloads export from it */
          applyImage({ el, name: record.name || "Restored photo", file: null });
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
  }, []);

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
      notifyUpload(
        `“${file.name}” isn’t an image the browser can open. Try JPEG, PNG or WebP.`,
        true,
      );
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
        applyImage({ el: prepared.el, name: file.name, file: prepared.file });
        savePhoto(prepared.blob, file.name);
        notifyUpload(
          heavy
            ? "Photo loaded and scaled down — dragging stays smooth."
            : "Photo loaded — drag the preview to frame the cutout.",
        );
      })
      .catch(fallback);
  }, []);

  /*
   * A screenshot is usually already on the clipboard, so pasting it skips the
   * trip through a file. Text pastes carry no image file, which keeps the
   * preset name field and other inputs working as before.
   */
  useEffect(() => {
    const onPaste = (event) => {
      const file = Array.from(event.clipboardData?.files || []).find((item) =>
        item.type.startsWith("image/"),
      );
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
    return {
      x: ((clientX - rect.left) / rect.width) * CANVAS_W,
      y: ((clientY - rect.top) / rect.height) * CANVAS_H,
      scaleX: CANVAS_W / rect.width,
      scaleY: CANVAS_H / rect.height,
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
    const cx = clampUnit(stampRefState.current.cx + delta[0]);
    const cy = clampUnit(stampRefState.current.cy + delta[1]);
    commit((prev) => ({ ...prev, cx, cy }), { coalesce: true });
    /* a keyboard nudge changes nothing on screen for a screen reader: say it */
    setNudgeNote(`Cut window at ${Math.round(cx * 100)}% across, ${Math.round(cy * 100)}% down.`);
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

  const saveCanvas = async (canvas, filename) => {
    const blob = await canvasPng(canvas);
    if (!blob) return false;
    saveBlob(blob, filename);
    return true;
  };

  const trimBounds = pieceBounds(stamp, { includePostmarks: true });
  const sheetPlanNow = sheetPlan({
    page: sheetOpts.page,
    mm: sheetOpts.mm,
    aspect: trimBounds.h / Math.max(1, trimBounds.w),
  });
  const frameBounds = exportOpts.trim ? trimBounds : { w: CANVAS_W, h: CANVAS_H };
  const printPx = ((exportOpts.mm / 25.4) * exportOpts.dpi) / 1;
  const wantedScale = exportOpts.print ? printPx / Math.max(1, frameBounds.w) : exportOpts.scale;
  /* a print size describes the trimmed stamp tile; a pane is always a full frame */
  const paneWanted = exportOpts.print ? exportOpts.scale : wantedScale;
  const exportScale = Math.min(wantedScale, MAX_EXPORT_PX / Math.max(frameBounds.w, frameBounds.h));
  /* the cutout is always the whole photo frame, so it is capped against that */
  const cutoutScale = Math.min(paneWanted, MAX_EXPORT_PX / Math.max(CANVAS_W, CANVAS_H));
  const cutoutSides = {
    w: Math.max(1, Math.round(CANVAS_W * cutoutScale)),
    h: Math.max(1, Math.round(CANVAS_H * cutoutScale)),
  };
  /*
   * The pair defaults to a shareable 1080 px wide image: two panes at 2× is a
   * 4.7 MB PNG, which most chat apps refuse. "Full" follows the resolution above.
   */
  const pairGap = Math.max(0, exportOpts.pairGap);
  const pairWanted = exportOpts.pairSize === "share" ? Math.min(1, paneWanted) : paneWanted;
  const bothScale = Math.min(Math.max(0.05, pairWanted), MAX_EXPORT_PX / (CANVAS_H * 2 + pairGap));
  const bothSides = pairLayout({ scale: bothScale, gap: pairGap });
  const exportSides = {
    w: Math.max(1, Math.round(frameBounds.w * exportScale)),
    h: Math.max(1, Math.round(frameBounds.h * exportScale)),
  };
  const printHeightMm = (exportOpts.mm * frameBounds.h) / Math.max(1, frameBounds.w);
  const printCapped = exportOpts.print && wantedScale > exportScale + 0.001;
  const cutoutCapped = paneWanted > cutoutScale + 0.001;
  const bothCapped = pairWanted > bothScale + 0.001;

  /* the batch keeps decoded bitmaps, so its memory is the sum of their pixels */
  const batchPx = batch.reduce((sum, item) => sum + photoPixels(item.el), 0);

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
    const { ok, halved } = await saveBuilt("stamp", `${baseName()}-stamp.png`);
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

  /* ---------------------------------------------------------------- batch -- */

  const batchPairName = (item) =>
    `${(item.name || "photo").replace(/\.[^.]+$/, "")}-stamp-and-cutout.png`;

  /* the same look, rendered for another photo: the batch never touches the look */
  const pairBlobFor = (el) =>
    canvasPng(
      renderExportCanvas({
        state: stamp,
        image: el,
        kind: "both",
        scale: bothScale,
        gap: pairGap,
        pierce: exportOpts.pierce,
      }),
      { quiet: true },
    );

  const addBatchFiles = async (files) => {
    const list = Array.from(files || []).filter((file) => file.type.startsWith("image/"));
    if (!list.length) {
      showToast("Those files aren’t images the browser can open.", true);
      return;
    }
    const room = Math.max(0, BATCH_MAX - batch.length);
    if (!room) {
      showToast(`The batch holds ${BATCH_MAX} photos — remove one to add another.`, true);
      return;
    }
    const loaded = [];
    let used = batchPx;
    let outOfMemory = false;
    for (const file of list.slice(0, room)) {
      const prepared = await preparePhoto(file);
      if (!prepared?.el) continue;
      const px = photoPixels(prepared.el);
      if (used + px > BATCH_PIXEL_BUDGET) {
        /* refuse before the queue holds more bitmaps than the tab can keep */
        prepared.el.close?.();
        outOfMemory = true;
        continue;
      }
      used += px;
      loaded.push({ id: makeId(), name: file.name, el: prepared.el });
    }
    if (!loaded.length) {
      showToast(
        outOfMemory
          ? "The batch is already holding its full share of memory — remove a photo first."
          : "Those photos couldn’t be decoded. JPEG, PNG or WebP work best.",
        true,
      );
      return;
    }
    setBatch((prev) => [...prev, ...loaded]);
    const skipped = list.length - loaded.length;
    showToast(
      `Added ${loaded.length} photo${loaded.length === 1 ? "" : "s"} to the batch.` +
        (outOfMemory
          ? ` Skipped ${skipped} — the batch is full on memory.`
          : skipped > 0
            ? ` Skipped ${skipped}.`
            : ""),
    );
  };

  const removeBatchPhoto = (id) => {
    setBatch((prev) => {
      const gone = prev.find((item) => item.id === id);
      if (gone && typeof gone.el.close === "function") gone.el.close();
      return prev.filter((item) => item.id !== id);
    });
  };

  const downloadBatchOne = async (item) => {
    const blob = await pairBlobFor(item.el);
    if (!blob) {
      showToast("That pair couldn’t be encoded — try a smaller pair size.", true);
      return;
    }
    saveBlob(blob, batchPairName(item));
    showToast(`Saved ${batchPairName(item)} — ${bothSides.width} × ${bothSides.height} px.`);
  };

  /* one click per file: a burst of downloads in one tick is what browsers drop */
  const downloadBatch = async () => {
    if (!batch.length || batchBusy) return;
    setBatchBusy(true);
    let saved = 0;
    for (const item of batch) {
      const blob = await pairBlobFor(item.el);
      if (blob) {
        saveBlob(blob, batchPairName(item));
        saved++;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 600));
    }
    setBatchBusy(false);
    showToast(
      saved
        ? `Saved ${saved} pair${saved === 1 ? "" : "s"} at ${bothSides.width} × ${bothSides.height} px.`
        : "None of those pairs could be encoded.",
      !saved,
    );
  };

  const downloadSheet = async () => {
    const { canvas, plan } = renderSheet({
      state: stamp,
      image: await exportImage(),
      page: sheetOpts.page,
      mm: sheetOpts.mm,
      bleedMm: sheetOpts.bleed,
    });
    const saved = await saveCanvas(canvas, `${baseName()}-sheet-${plan.page}.png`);
    if (saved) {
      showToast(
        `Saved ${plan.label} sheet — ${plan.cols} × ${plan.rows} tiles at ${plan.tileMm} mm, ${plan.dpi} dpi.`,
      );
    }
  };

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

  /* a scale card to print, so a shrinking printer is caught before the cut */
  const downloadCalibration = async () => {
    const { canvas, plan } = renderCalibration({ state: stamp, mm: exportOpts.mm });
    const saved = await saveCanvas(canvas, `${baseName()}-scale-check.png`);
    if (!saved) return;
    showToast(
      `Saved the scale check at ${plan.dpi} dpi — print it at 100% and measure the 100 mm line.`,
    );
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
  const tone = { ...DEFAULT_TONE, ...(stamp.tone || {}) };
  const historySteps = historyRef.current;
  const touchHint =
    "On touch: drag sideways (or from a postmark) to move, swipe to scroll, pinch the photo to zoom.";
  const closeSheet = () => setSheetOpen(false);

  /*
   * The panel is rebuilt with the rest of the app. A hand-maintained version
   * string used to memoise it, but a drag changes the position readouts the
   * panel shows, so it re-rendered on every drag frame regardless: the memo
   * only skipped unrelated updates and could silently freeze a missed field.
   */
  const panel = (
    <section className={canvasClass("panel", sheetOpen && "open")} aria-label="Controls">
      <div className="sheet-head">
        <span>Controls</span>
        <button type="button" aria-label="Close controls" onClick={closeSheet}>
          ×
        </button>
      </div>

      <Group id="photo" title="Photo" open={openGroups.photo} onToggle={() => toggleGroup("photo")}>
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
        <p className="hint">Or paste a screenshot with Ctrl+V (⌘V on a Mac).</p>

        <div className="grp">
          <label className="lab" htmlFor="toneBright">
            Brightness: <span>{tone.brightness}%</span>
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
          <label className="lab" htmlFor="toneContrast" style={{ marginTop: "0.3rem" }}>
            Contrast: <span>{tone.contrast}%</span>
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
          <label className="lab" htmlFor="toneSaturation" style={{ marginTop: "0.3rem" }}>
            Saturation: <span>{tone.saturation}%</span>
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
            onClick={() => commit((prev) => ({ ...prev, tone: { ...DEFAULT_TONE } }))}
          >
            Reset Photo Tone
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
                onClick={() => {
                  commit({ shape: shape.value });
                  setRatio(null);
                }}
              >
                {shape.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grp">
          <span className="lab">Cut Window Ratio</span>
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
          <p className="hint">
            Drag a corner grip on the photo to resize the cut window. A locked ratio holds its
            proportions; the aspect buttons above unlock it.
          </p>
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

        <span className="lab">Pair File</span>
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
          Pair Gap: <span>{pairGap} px</span>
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

        <span className="lab">Cut Window</span>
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

        <p className="hint">
          Stamp PNG: {exportSides.w} × {exportSides.h} px
          {exportOpts.trim ? " (cropped)" : ""}
          {exportOpts.print
            ? ` · ${exportOpts.mm} × ${printHeightMm.toFixed(1)} mm at ${exportOpts.dpi} dpi`
            : ""}
        </p>
        <p className="hint">
          Cutout PNG: {cutoutSides.w} × {cutoutSides.h} px — the whole photo with the stamp window
          cut into it.
        </p>
        <p className="hint">
          Pair PNG: {bothSides.width} × {bothSides.height} px — the stamp above the photo, as one
          image.
        </p>
        <PairThumb
          state={stamp}
          image={image.el}
          gap={pairGap}
          pierce={exportOpts.pierce}
          sides={bothSides}
        />
        {printCapped && (
          <p className="hint warn">
            Stamp capped at {MAX_EXPORT_PX} px — lower the width or DPI for the size you asked for.
          </p>
        )}
        {cutoutCapped && (
          <p className="hint warn">
            Cutout capped at {MAX_EXPORT_PX} px tall — it is always the whole photo frame.
          </p>
        )}
        {bothCapped && (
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
        <div className="row export-actions">
          <button className="btn ghost" type="button" onClick={downloadPair}>
            Download Pair
          </button>
          <button className="btn ghost mini" type="button" onClick={copyPair}>
            Copy
          </button>
        </div>
        <p className="hint">
          One file with the stamp above the photo — the pair, not two downloads. Copy pastes it
          straight into a chat or a design app.
        </p>

        <button className="btn ghost" type="button" onClick={downloadCalibration}>
          Download Scale Check
        </button>
        <p className="hint">
          300 dpi card with a 100 mm ruler and the stamp at {exportOpts.mm} mm. Print it at 100% and
          measure — if the line is short, the printer is shrinking your stamp.
        </p>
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

        <label className="lab" htmlFor="sheetBleed">
          Bleed: <span>{sheetOpts.bleed} mm</span>
        </label>
        <input
          id="sheetBleed"
          type="range"
          min="0"
          max="3"
          step="0.5"
          value={sheetOpts.bleed}
          aria-valuetext={`${sheetOpts.bleed} millimetres of bleed`}
          onChange={(event) =>
            setSheetOpts((opts) => ({ ...opts, bleed: Number(event.target.value) }))
          }
        />

        <p className="hint">
          {sheetPlanNow.label} · 300 dpi · {sheetPlanNow.cols} × {sheetPlanNow.rows} ={" "}
          {sheetPlanNow.count} tiles · {sheetPlanNow.tileMm} × {sheetPlanNow.tileMmH} mm · cut marks
          {sheetOpts.bleed > 0 ? ` · ${sheetOpts.bleed} mm bleed` : ""}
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
        id="batch"
        title="Batch"
        meta={batch.length ? `${batch.length} photo${batch.length === 1 ? "" : "s"}` : "none"}
        open={openGroups.batch}
        onToggle={() => toggleGroup("batch")}
      >
        <input
          ref={batchFileRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(event) => {
            addBatchFiles(event.target.files);
            event.target.value = "";
          }}
        />
        <button className="btn ghost" type="button" onClick={() => batchFileRef.current?.click()}>
          Add Photos
        </button>

        {batch.length > 0 ? (
          <div className="pm-list">
            {batch.map((item) => (
              <div className="pm-item" key={item.id}>
                <span className="dot" style={{ background: "#68c3a5" }} />
                <span className="pm-name" title={item.name}>
                  {item.name}
                </span>
                <button
                  type="button"
                  className="pm-del"
                  aria-label={`Save the pair for ${item.name}`}
                  title="Save this pair"
                  onClick={() => downloadBatchOne(item)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="pm-del"
                  aria-label={`Remove ${item.name} from the batch`}
                  onClick={() => removeBatchPhoto(item.id)}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="hint">
            Add a few photos and each one gets this look at the pair size above — no re-setup per
            file.
          </p>
        )}

        {batch.length > 0 && (
          <button className="btn ghost" type="button" onClick={downloadBatch} disabled={batchBusy}>
            {batchBusy
              ? "Saving pairs…"
              : `Download ${batch.length} Pair${batch.length === 1 ? "" : "s"}`}
          </button>
        )}
        <p className="hint">
          One download per photo, {bothSides.width} × {bothSides.height} px each. Chrome may ask
          once to allow multiple downloads.
        </p>
        {batchPx > BATCH_PIXEL_BUDGET * 0.8 && (
          <p className="hint warn">
            Batch memory: {Math.round(batchPx / 1e6)} of {Math.round(BATCH_PIXEL_BUDGET / 1e6)} MP
            held open — remove a photo before adding more.
          </p>
        )}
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

        <input
          ref={presetFileRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(event) => {
            importPresets(event.target.files[0]);
            event.target.value = "";
          }}
        />
        <div className="row">
          <button className="btn ghost mini" type="button" onClick={exportPresets}>
            Export File
          </button>
          <button
            className="btn ghost mini"
            type="button"
            onClick={() => presetFileRef.current?.click()}
          >
            Import File
          </button>
        </div>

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
        ) : (
          <p className="hint">Edits show up here, newest first.</p>
        )}

        <button className="btn ghost mini" type="button" onClick={shareLook}>
          Copy Share Link
        </button>
        <p className="hint">
          The link carries this look once; after it loads, changes are saved to your own browser.
        </p>
      </Group>
    </section>
  );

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
              strokeWidth="2.2"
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
              strokeWidth="2.2"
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
              aria-label="Photo with cutout preview. Drag the cut window to move it, pinch to zoom and straighten, or use the arrow keys."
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

      {panel}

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

      {/* the cut window moves with the arrow keys, so say where it is */}
      <p className="sr-only" role="status" aria-live="polite">
        {nudgeNote}
      </p>

      {toast && (
        <div className={canvasClass("toast", toast.bad && "bad")} role="status">
          {toast.text}
        </div>
      )}
    </main>
  );
}
